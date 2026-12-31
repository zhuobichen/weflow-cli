import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import { delimiter, join } from 'path'
import { accessSync, constants, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { homedir } from 'os'

/**
 * 支持的最低 Python 版本（WF27-22 / D-296）。
 *
 * 2027-09 复核：3.12 为主力推荐；3.13 已测 Windows 原生依赖；3.11 为旧环境
 * （上游 2027-10 结束维护后退出）；3.10 自 2026-10-01 已结束上游维护，且当前
 * 锁文件里的 `numpy==2.3.5` 要求 Python >=3.11，已无法安装完整依赖。
 *
 * **3.11 退出步骤**：把 MINOR 从 11 改成 12，同步 install.sh / install.ps1 的
 * `(3, 11)`、CI 的 `python311-legacy` job、REQUIRES.python 与文档；步骤见
 * `docs/ops/2027-22-python-support-review.md`。
 */
export const MIN_PYTHON = { major: 3, minor: 11 } as const
export const MIN_PYTHON_LABEL = `${MIN_PYTHON.major}.${MIN_PYTHON.minor}+`

/** 从 `Python 3.12.13` / `3.13.14` / `py 3.11` 里取主次版本；取不到返回 null。 */
export function pythonVersionFromText(text: string): { major: number; minor: number } | null {
  const m = /(\d+)\.(\d+)/.exec(String(text ?? ''))
  if (!m) return null
  return { major: Number(m[1]), minor: Number(m[2]) }
}

/** 版本文本是否达到当前最低支持版本（MIN_PYTHON）。 */
export function pythonVersionSupported(text: string): boolean {
  const v = pythonVersionFromText(text)
  if (!v) return false
  return v.major > MIN_PYTHON.major || (v.major === MIN_PYTHON.major && v.minor >= MIN_PYTHON.minor)
}

/**
 * Python 解释器探测与缓存（B1 旧解释器/缓存场景）。
 *
 * 原来的缓存只记 “路径 + 时间”，读回时只确认路径还可执行：
 *  - 环境切换（PATH 变了、`setup` 建的 venv 出现了）后，旧解释器只要还在磁盘上就被永远钉住；
 *  - 旧解释器还能跑 `--version` 但缺 `sqlcipher3/zstandard` 时，check/daemon 只看到“缺依赖”，
 *    即使 PATH 上已有装好依赖的新解释器也不会改用。
 *
 * 现在的规则：
 *  1. 缓存记录里带一个**环境指纹**（平台 + home + PATH + 自管 venv 是否存在）。指纹一致时直接用
 *     缓存，不 spawn 任何进程 —— 不给所有命令增加启动开销；指纹变了或旧格式缓存（无指纹）
 *     才重新探测一次。
 *  2. 依赖失败时由调用方显式调用 `reprobePythonCommand()`：同一环境状态最多强制重探测一次，
 *     第二次直接返回 `skipped: true`，避免每个失败命令都重新扫一遍 PATH。
 *  3. 进程内按环境状态记住结果，长驻进程（MCP/daemon 客户端）里 PATH 变了也能发现并只重探一次。
 */

export interface PythonCommandOptions {
  env?: NodeJS.ProcessEnv
  /** 测试/隔离用；缺省按 env 解析（Windows: USERPROFILE，POSIX: HOME） */
  home?: string
  platform?: NodeJS.Platform
  /** 测试注入：判断解释器能否运行 / 能否 import sqlcipher3；省略时真实 spawn */
  probe?: (cmd: string, args: string[]) => boolean
}

interface ResolvedOptions {
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
  probe: (cmd: string, args: string[]) => boolean
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name]
  const lower = name.toLowerCase()
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === lower) return env[key]
  }
  return undefined
}

function homeFromEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  const home = platform === 'win32'
    ? (envValue(env, 'USERPROFILE') || envValue(env, 'HOME'))
    : (envValue(env, 'HOME') || envValue(env, 'USERPROFILE'))
  return home || homedir()
}

function defaultProbe(cmd: string, args: string[], env: NodeJS.ProcessEnv): boolean {
  try {
    execFileSync(cmd, args, {
      windowsHide: true,
      stdio: 'ignore',
      timeout: args[0] === '--version' ? 5000 : 10000,
      env,
    })
    return true
  } catch {
    return false
  }
}

function resolveOptions(options: PythonCommandOptions): ResolvedOptions {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home = options.home ?? homeFromEnv(env, platform)
  // 显式传进来的 env（daemon/测试里可能改过 PATH）必须也用于探测子进程；
  // 否则“给了一份受限 PATH”的调用仍会按当前进程 PATH 找到别的解释器。
  const probe = options.probe ?? ((cmd: string, args: string[]) => defaultProbe(cmd, args, env))
  return { env, home, platform, probe }
}

function exeNames(platform: NodeJS.Platform): string[] {
  return platform === 'win32'
    ? ['python.exe', 'python3.exe', 'py.exe']
    : ['python3', 'python']
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** `weflow-cli setup` 建的自管 venv 的解释器路径；没建过就是 null。 */
export function managedVenvPython(home: string = homedir(), platform: NodeJS.Platform = process.platform): string | null {
  const exe = platform === 'win32'
    ? join(home, '.weflow-cli', 'venv', 'Scripts', 'python.exe')
    : join(home, '.weflow-cli', 'venv', 'bin', 'python')
  return existsSync(exe) ? exe : null
}

/**
 * 候选序：自管 venv 永远排最前，其余按调用方给的序。纯函数，供测试钉住
 * "建了 venv 就该优先用它"这件事——它坏了的表现是 setup 装好了包、
 * 运行时却仍在用 PATH 上的解释器，两边各自"正常"。
 */
export function orderCandidates(
  managed: string | null,
  rest: string[],
): string[] {
  return managed ? [managed, ...rest.filter(c => c !== managed)] : [...rest]
}

/** 按顺序返回 PATH 中所有可用的 Python 解释器（含命令名候选） */
function candidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const found: string[] = []
  const dirs = (envValue(env, 'PATH') || '').split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    for (const name of exeNames(platform)) {
      const full = join(dir, name)
      if (isExecutable(full) && !found.includes(full)) {
        found.push(full)
      }
    }
  }
  // 兜底：直接用命令名（依赖 PATH 解析，可能命中与上面相同的解释器）
  for (const name of platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python']) {
    if (!found.includes(name)) found.push(name)
  }
  return found
}

function canRun(cmd: string, probe: (cmd: string, args: string[]) => boolean): boolean {
  return probe(cmd, ['--version'])
}

function hasSqlcipher(cmd: string, probe: (cmd: string, args: string[]) => boolean): boolean {
  return probe(cmd, ['-c', 'import sqlcipher3'])
}

function detect(options: ResolvedOptions): { command: string; hasDeps: boolean } {
  // 自管 venv（`weflow-cli setup`）优先：它就是为了"这台机器有一个能
  // import sqlcipher3 的 Python"而存在的。venv 坏了（装完又被卸了包）会
  // 自然落到下面的 PATH 候选——行为退回 setup 之前，而不是更糟。
  const ordered = orderCandidates(
    managedVenvPython(options.home, options.platform),
    candidates(options.env, options.platform),
  )
  // 优先选择能 import sqlcipher3 的解释器（NT 解密核心依赖），
  // 避免命中 PATH 中仅有基础库的裸 Python 环境（如被 IDE 注入的 VM Python 抢占）。
  let firstRunnable: string | null = null
  for (const cmd of ordered) {
    if (!canRun(cmd, options.probe)) continue
    if (firstRunnable === null) firstRunnable = cmd
    if (hasSqlcipher(cmd, options.probe)) return { command: cmd, hasDeps: true }
  }
  if (firstRunnable) return { command: firstRunnable, hasDeps: false }
  return { command: 'python', hasDeps: false }
}

/**
 * 探测结果落盘：PATH 上常有多个 python，逐候选 spawn 两次（--version + import sqlcipher3）
 * 在慢机器上要一两秒，而 CLI 每次调用都是新进程——只在内存里缓存等于没缓存。
 *
 * 缓存只存"路径 + 时间 + 环境指纹"，读回时仍要过 `isExecutable` 且指纹一致。
 * 解释器被卸载/移动、PATH 变化或自管 venv 出现时，第一次调用就会重新探测一次，
 * 不会把旧选择钉死；指纹一致时零 spawn，不增加常规命令的启动开销。
 */
/** 带分隔符才说明是具体路径（裸命令名交给 detect 重新确认）。 */
function isPathLike(cmd: string): boolean {
  return cmd.includes('/') || cmd.includes(String.fromCharCode(92))
}

function cacheFileFor(home: string): string {
  return join(home, '.weflow-cli', 'python-cmd.json')
}

interface CacheRecord {
  cmd?: string
  at?: string
  env?: string
}

function readCacheRecord(home: string): CacheRecord | null {
  try {
    const raw = JSON.parse(readFileSync(cacheFileFor(home), 'utf8')) as CacheRecord
    return raw && typeof raw === 'object' ? raw : null
  } catch {
    return null
  }
}

/** 缓存键：平台 + home + PATH + 自管 venv 的状态。 */
export function pythonEnvFingerprint(
  env: NodeJS.ProcessEnv = process.env,
  home?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const resolvedHome = home ?? homeFromEnv(env, platform)
  const managed = managedVenvPython(resolvedHome, platform) || ''
  return createHash('sha256')
    .update(JSON.stringify([platform, resolvedHome, envValue(env, 'PATH') || '', managed]))
    .digest('hex')
    .slice(0, 16)
}

function loadFromDisk(home: string, expectedFingerprint: string): string | null {
  const raw = readCacheRecord(home)
  const cmd = String(raw?.cmd || '')
  if (!cmd) return null
  // 命令名（不带分隔符）没法直接判存在性，交给 detect 重新确认
  if (!isPathLike(cmd)) return null
  if (!isExecutable(cmd)) return null
  // 旧格式缓存（无指纹）或环境已切换：不在读回时直接信任，重探一次并把新指纹写回去。
  if (!raw?.env || raw.env !== expectedFingerprint) return null
  return cmd
}

function saveToDisk(cmd: string, fingerprint: string, home: string): void {
  try {
    const dir = join(home, '.weflow-cli')
    mkdirSync(dir, { recursive: true })
    writeFileSync(cacheFileFor(home), JSON.stringify({ cmd, at: new Date().toISOString(), env: fingerprint }), 'utf8')
  } catch { /* 缓存写不进去不影响功能（只读沙箱里就是这样） */ }
}

export interface PythonResolution {
  command: string
  /** cache：命中磁盘缓存；detected：本次重新探测；fallback：探测不到只能退回裸名 */
  source: 'cache' | 'detected' | 'fallback'
  envFingerprint: string
  reprobed: boolean
}

interface MemoEntry {
  command: string
  fingerprint: string
  source: 'cache' | 'detected' | 'fallback'
}

/** 进程内按 (home, platform) 记住结果；环境指纹变了才重探。 */
const memo = new Map<string, MemoEntry>()
/** 上次“依赖失败强制重探测”时的环境状态：同一状态最多一次。 */
let lastForcedReprobe: { key: string; fingerprint: string } | null = null

function memoKey(home: string, platform: NodeJS.Platform): string {
  return `${platform}\0${home}`
}

function toResolution(entry: MemoEntry, fingerprint: string, reprobed: boolean): PythonResolution {
  return { command: entry.command, source: entry.source, envFingerprint: fingerprint, reprobed }
}

export function resolvePythonCommand(options: PythonCommandOptions = {}): PythonResolution {
  const resolved = resolveOptions(options)
  const fingerprint = pythonEnvFingerprint(resolved.env, resolved.home, resolved.platform)
  const key = memoKey(resolved.home, resolved.platform)
  const cached = memo.get(key)
  if (cached && cached.fingerprint === fingerprint) {
    return toResolution(cached, fingerprint, false)
  }
  // 先看磁盘缓存：CLI 每次调用都是新进程，只靠模块级变量等于没缓存。
  const fromDisk = loadFromDisk(resolved.home, fingerprint)
  if (fromDisk) {
    const entry: MemoEntry = { command: fromDisk, fingerprint, source: 'cache' }
    memo.set(key, entry)
    return toResolution(entry, fingerprint, false)
  }
  const detected = detect(resolved)
  const source = detected.hasDeps ? 'detected' : (detected.command === 'python' ? 'fallback' : 'detected')
  const entry: MemoEntry = { command: detected.command, fingerprint, source }
  memo.set(key, entry)
  if (isPathLike(detected.command)) saveToDisk(detected.command, fingerprint, resolved.home)
  return toResolution(entry, fingerprint, false)
}

export function getPythonCommand(options: PythonCommandOptions = {}): string {
  return resolvePythonCommand(options).command
}

export interface PythonReprobeResult {
  command: string
  previous: string | null
  changed: boolean
  /** 同一环境状态已经强制重探过一次：本次没有重新探测 */
  skipped: boolean
  envFingerprint: string
}

/**
 * 依赖失败时强制重探测一次（不信任缓存里的旧解释器）。
 *
 * 同一环境指纹下最多执行一次：第二次返回 `skipped: true`，直接给当前命令。
 * 环境切换（PATH/自管 venv 变了）会形成新的指纹，允许对新环境再探测一次。
 */
export function reprobePythonCommand(options: PythonCommandOptions = {}): PythonReprobeResult {
  const resolved = resolveOptions(options)
  const fingerprint = pythonEnvFingerprint(resolved.env, resolved.home, resolved.platform)
  const key = memoKey(resolved.home, resolved.platform)
  const memoEntry = memo.get(key)
  const current = memoEntry && memoEntry.fingerprint === fingerprint
    ? memoEntry.command
    : loadFromDisk(resolved.home, fingerprint)
  if (lastForcedReprobe && lastForcedReprobe.key === key && lastForcedReprobe.fingerprint === fingerprint) {
    return {
      command: current ?? getPythonCommand(options),
      previous: current,
      changed: false,
      skipped: true,
      envFingerprint: fingerprint,
    }
  }
  lastForcedReprobe = { key, fingerprint }
  const detected = detect(resolved)
  const entry: MemoEntry = {
    command: detected.command,
    fingerprint,
    source: detected.hasDeps ? 'detected' : (detected.command === 'python' ? 'fallback' : 'detected'),
  }
  memo.set(key, entry)
  if (isPathLike(detected.command)) saveToDisk(detected.command, fingerprint, resolved.home)
  return {
    command: detected.command,
    previous: current,
    changed: current !== detected.command,
    skipped: false,
    envFingerprint: fingerprint,
  }
}

/** setup 装完后清缓存，让同一进程里后续的 getPythonCommand 看见新 venv。 */
export function clearPythonCommandCache(options: PythonCommandOptions = {}): void {
  const resolved = resolveOptions(options)
  // 内存里记住的旧选择与环境指纹一起清掉；否则同一进程内还会命中 memo。
  memo.clear()
  lastForcedReprobe = null
  // 文件也删掉：setup 建好 venv 后必须让下一次调用重新探测，
  // 否则磁盘缓存会把建 venv 之前的选择一直钉住。
  try { unlinkSync(cacheFileFor(resolved.home)) } catch { /* 没有缓存文件是正常情况 */ }
}
