/**
 * `weflow-cli setup` —— 自管 Python venv。
 *
 * Issues 里最大的两类环境噪音：PowerShell 执行策略拦 `.ps1`（.cmd 包装绕开），
 * 和 PATH 上只有微软商店的 python 占位程序（一跑 exit 9009，`getPythonCommand()`
 * 兜底返回裸名 `python` 时正好交给它）。后者真正的根因是"这台机器没有一个能
 * `import sqlcipher3` 的 Python"——本命令一次性解决：在 `~/.weflow-cli/venv`
 * 建一个 venv、装上 requirements，之后 `getPythonCommand()` 优先用它。
 *
 * Windows 上 `sqlcipher3` 被替换为 `sqlcipher3-wheels`（预编译轮，import 名
 * 相同）：源码包要 OpenSSL 头文件 + MSVC，正是要消掉的那类支持负担。替换会
 * 写进计划与输出，不藏在背后。
 */
import { execFile } from 'child_process'
import { promisify } from 'util'
import { existsSync, readFileSync } from 'fs'
import { removeDirQuietly } from '../utils/quietFs.js'
import { basename, join } from 'path'
import { homedir } from 'os'
import { resolvePackageRoot } from '../utils/packageRoot.js'
import {
  MIN_PYTHON_LABEL, clearPythonCommandCache, getPythonCommand, pythonVersionSupported,
} from '../utils/python.js'

const execFileAsync = promisify(execFile)

export const VENV_DIR = join(homedir(), '.weflow-cli', 'venv')

/**
 * 三平台依赖锁定文件（WP2）。`setup` 与 CI / Release 都读同一份，按平台选；
 * 版本来自已实测组合（见各文件头注释），不再把平台特判散落在代码里。
 */
export const PLATFORM_LOCK_FILES: Record<string, string> = {
  win32: 'requirements-lock-win.txt',
  darwin: 'requirements-lock-macos.txt',
  linux: 'requirements-lock-linux.txt',
}

export function lockFileForPlatform(platform: string): string {
  return PLATFORM_LOCK_FILES[platform] ?? PLATFORM_LOCK_FILES.linux
}

function platformLockNote(platform: string, lockFile: string): string {
  if (platform === 'win32') {
    return `平台锁文件 ${lockFile}：sqlcipher3-wheels（Windows 预编译轮，import 名同为 sqlcipher3）`
  }
  if (platform === 'darwin') {
    return `平台锁文件 ${lockFile}：sqlcipher3==0.6.5 + cryptography==41.0.7（macOS 兼容轮；旧 Python 需 <42）`
  }
  return `平台锁文件 ${lockFile}：sqlcipher3-binary==0.6.0（预编译轮，无需系统 libsqlcipher；x86_64）`
}

export interface SetupPlan {
  venvDir: string
  venvPython: string
  /** 用来建 venv 的解释器；null = 这台机器连可运行的 Python 都没有 */
  creator: string | null
  recreate: boolean
  requirementFiles: string[]
  /** 解析后的安装清单（注释/空行已去掉，win32 的替换已做） */
  packages: string[]
  /** 替换说明，如 `sqlcipher3 -> sqlcipher3-binary (Windows 预编译轮)` */
  substitutions: string[]
  /** 装之前就该知道的事（例如 macOS 上 sqlcipher3 必须先有 brew 的 C 库） */
  warnings: string[]
  createsUnder: '~/.weflow-cli/venv'
  network: true
}

export interface SetupStep {
  name: string
  ok: boolean
  /** 一步的补充事实（版本号、跳过原因等），不放大段日志 */
  detail?: string
}

export interface SetupResult {
  success: boolean
  steps: SetupStep[]
  venvPython: string
  /** 安装完清缓存后 getPythonCommand() 的实际选择——应等于 venvPython */
  effectivePython: string | null
  error?: string
}

/** requirements 文件 → 去注释/空行的依赖列表。 */
export function parseRequirements(text: string): string[] {
  return text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))
}

/**
 * 按平台调整安装清单：
 * - win32：把 `sqlcipher3` 换成预编译轮 `sqlcipher3-wheels`（import 名相同）；
 * - 非 win32：**去掉 Windows 专用包**（`pymem` 是读进程内存的 Windows 库，
 *   PyPI 上没有 darwin/linux 轮，留着会让整条 `setup` 直接失败）。
 *
 * 为什么这条必须显式做、不能"装的时候自然失败"：`setup` 是一次性的环境修复命令，
 * 它失败时用户的处境比之前更差（venv 建了一半、包没装上）。真机（2026-12-05，
 * macOS Ventura）上 `setup --dry-run` 的清单里确实带着 pymem。
 */
export function resolvePackages(names: string[], platform: string): { packages: string[]; substitutions: string[] } {
  const WINDOWS_ONLY = ['pymem']
  const dropped = platform === 'win32' ? [] : names.filter(n => WINDOWS_ONLY.includes(n))
  const kept = names.filter(n => !dropped.includes(n))
  const dropNotes = dropped.map(n => `${n} 已省略（Windows 专用：读进程内存，本平台用不到）`)
  if (platform === 'darwin') {
    // 2026-12-05 真机（Ventura 13.7.8 + 系统 Python 3.9.6）实测：**最新版 cryptography
    // 在这个平台上没有可装的轮子**——升级到 pip 26.0.1 也照样去编译 Rust 然后失败
    // （`Failed to build installable wheels ... cryptography`）。而 41.0.7 有 abi3 轮子，
    // 装上即用。`setup` 是一次性环境修复命令，装到一半失败比"固定一个能用的版本"糟得多。
    const pinned = kept.map(n => (n === 'cryptography' ? 'cryptography<42' : n))
    const notes = [...dropNotes]
    if (kept.includes('cryptography')) {
      notes.push('cryptography -> cryptography<42（macOS 上最新版要 Rust 编译且无 cp39 轮子；41.x 有 abi3 轮子）')
    }
    return { packages: pinned, substitutions: notes }
  }
  if (platform !== 'win32') return { packages: kept, substitutions: dropNotes }
  // Windows 上的预编译轮是 `sqlcipher3-wheels`（cp310+ 的 win32/amd64/arm64 都有）。
  // `sqlcipher3-binary` 只有 Linux/macOS 轮——CI 的 ubuntu 能装它，Windows 上
  // pip 直接报 "No matching distribution"（2026-10-23 实测）。
  const packages = names.map(n => (n === 'sqlcipher3' ? 'sqlcipher3-wheels' : n))
  const substitutions = packages.some(p => p === 'sqlcipher3-wheels') && names.some(n => n === 'sqlcipher3')
    ? ['sqlcipher3 -> sqlcipher3-wheels (Windows 预编译轮，import 名相同；源码包要 OpenSSL 头文件 + MSVC)']
    : []
  return { packages, substitutions: [...dropNotes, ...substitutions] }
}

/**
 * 建一个"能用来创建 venv"的解释器探测：PATH 上的 python/py 逐个 `--version`。
 * 商店占位程序在这一步就会被排掉（`--version` 以 9009 退出）。
 */
async function findCreator(): Promise<{ creator: string | null; version: string | null }> {
  const names = process.platform === 'win32'
    ? ['python', 'python3', 'py']
    : ['python3', 'python']
  for (const name of names) {
    try {
      const { stdout } = await execFileAsync(name, ['--version'], { windowsHide: true, timeout: 10_000 })
      const version = stdout.trim().split('\n')[0] || null
      // WF27-22：低于最低支持版本（当前 3.11）的解释器不能当安装者——锁文件里的
      // numpy==2.3.5 要求 >=3.11；选它会在 pip 安装阶段失败，留下一半的 venv。
      if (!version || !pythonVersionSupported(version)) continue
      return { creator: name, version }
    } catch {
      // 这个名字跑不起来（商店占位程序 9009 也会落到这里），试下一个
    }
  }
  return { creator: null, version: null }
}

export async function planSetup(opts: {
  recreate?: boolean
  withVoice?: boolean
  with3x?: boolean
} = {}): Promise<SetupPlan> {
  const pkgRoot = resolvePackageRoot(import.meta.url)
  // WP2：安装清单来自平台锁文件（不再从 requirements.txt 现推 + 代码里做名称替换）。
  // requirements.txt 仍保留为“依赖总表/说明”，三份 lock 是 setup/CI 的共同事实源。
  const lockFile = lockFileForPlatform(process.platform)
  const files = [lockFile]
  if (opts.with3x) files.push('requirements-3x.txt')
  if (opts.withVoice) files.push('requirements-voice.txt')

  const names: string[] = []
  for (const f of files) {
    names.push(...parseRequirements(readFileSync(join(pkgRoot, f), 'utf-8')))
  }
  const packages = [...new Set(names)]
  const substitutions = [platformLockNote(process.platform, lockFile)]
  const { creator } = await findCreator()
  const venvPython = process.platform === 'win32'
    ? join(VENV_DIR, 'Scripts', 'python.exe')
    : join(VENV_DIR, 'bin', 'python')

  const warnings: string[] = []
  if (process.platform === 'darwin') {
    warnings.push('macOS 锁文件把 `cryptography` 钉在 41.0.7（<42；最新版在旧 Python 上没有轮子、要 Rust 编译），其余照常')
  } else if (process.platform === 'linux') {
    warnings.push('Linux 锁文件使用 `sqlcipher3-binary==0.6.0`（x86_64 预编译轮，无需系统 libsqlcipher）；非 x86_64 请先自行安装 sqlcipher3 或改锁文件')
  }

  return {
    venvDir: VENV_DIR,
    venvPython,
    warnings,
    creator,
    recreate: !!opts.recreate,
    requirementFiles: files,
    packages,
    substitutions,
    createsUnder: '~/.weflow-cli/venv',
    network: true,
  }
}

export async function runSetup(plan: SetupPlan, onLine?: (line: string) => void): Promise<SetupResult> {
  const steps: SetupStep[] = []
  const say = (line: string) => onLine?.(line)

  if (!plan.creator) {
    return {
      success: false,
      steps: [{ name: 'find-python', ok: false, detail: `PATH 上没有可运行的 Python ${MIN_PYTHON_LABEL}（商店占位程序与过低版本不算）——先装一个真正的 Python ${MIN_PYTHON_LABEL}（推荐 3.12）再运行 setup` }],
      venvPython: plan.venvPython,
      effectivePython: null,
      error: 'NO_USABLE_PYTHON',
    }
  }

  // 1. 重建或创建 venv
  if (plan.recreate && existsSync(plan.venvDir)) {
    // 用 removeDirQuietly 而不是 rmSync：本机（Windows + 沙箱）下
    // `rmSync(dir, { recursive: true, force: true })` 不抛错、目录还在，于是紧接着的
    // `existsSync(venvDir)` 仍然为真、直接跳过创建——`--recreate` 静默失效，
    // 用户以为换了新 venv，实际还是旧的。见 src/utils/quietFs.ts 的实测表。
    removeDirQuietly(plan.venvDir)
    if (existsSync(plan.venvDir)) {
      // 删不干净就明确失败：继续说"已存在，跳过"只会让用户拿到 VENV_INCOMPLETE
      // 或（更糟）复用半个旧环境。Linux 上 venv 的 `lib64` 符号链接曾触发这条
      // （removeDirQuietly 已修，见 src/utils/quietFs.ts）。
      return {
        success: false,
        steps: [...steps, {
          name: 'remove-existing-venv', ok: false,
          detail: `无法完整删除旧 venv：${plan.venvDir}（可能被占用；关闭占用它的进程后重试 --recreate）`,
        }],
        venvPython: plan.venvPython,
        effectivePython: null,
        error: 'VENV_REMOVE_FAILED',
      }
    }
    steps.push({ name: 'remove-existing-venv', ok: true, detail: basename(plan.venvDir) })
    say(`已删除旧 venv: ${plan.venvDir}`)
  }
  if (!existsSync(plan.venvDir)) {
    try {
      await execFileAsync(plan.creator, ['-m', 'venv', plan.venvDir], { windowsHide: true, timeout: 180_000 })
      steps.push({ name: 'create-venv', ok: true, detail: `由 ${plan.creator} 创建` })
      say(`已创建 venv: ${plan.venvDir}`)
    } catch (e: any) {
      return {
        success: false,
        steps: [...steps, { name: 'create-venv', ok: false, detail: String(e?.message || e).slice(0, 200) }],
        venvPython: plan.venvPython,
        effectivePython: null,
        error: 'VENV_CREATE_FAILED',
      }
    }
  } else {
    steps.push({ name: 'create-venv', ok: true, detail: '已存在，跳过（--recreate 可重建）' })
  }

  // 1.2 **目录在 ≠ venv 能用**。真机（macOS，2026-12-05）实测过一幕：
  // 上一个 setup 还在跑时执行 `--recreate`，目录被删了一部分（`bin/python` 没了、目录还在），
  // 于是后面每一步都拿到 `spawn .../venv/bin/python ENOENT`，而计划里写的是"已存在，跳过"。
  // 这里显式验一次解释器在不在，并给出能照做的下一步。
  if (!existsSync(plan.venvPython)) {
    const detail = `venv 目录在，但解释器不存在：${plan.venvPython}`
      + '（常见于上一次安装被打断，或目录正被另一个 weflow-cli 进程占用）'
    return {
      success: false,
      steps: [...steps, { name: 'check-venv-python', ok: false, detail }],
      venvPython: plan.venvPython,
      effectivePython: null,
      error: 'VENV_INCOMPLETE',
    }
  }

  // 1.5 先把 venv 里的 pip 升到最新（best-effort）。
  // 为什么值得单独一步：`python -m venv` 带的是 ensurepip 里那份老 pip，旧 pip 认不出
  // 新平台的轮子标签就会退回源码编译——而编译失败的原因（缺 Rust/缺头文件）与"这个包
  // 在这个平台上根本没有轮子"完全不是一回事，用户很难分辨。真机（macOS）实测：
  // 老 pip 上连纯 Python 包都可能白等一次编译。失败不致命，继续用旧 pip。
  try {
    await execFileAsync(plan.venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', '--upgrade', 'pip'],
      { windowsHide: true, timeout: 180_000 })
    steps.push({ name: 'upgrade-pip', ok: true, detail: 'venv 内 pip 已更新' })
    say('已更新 venv 内的 pip')
  } catch (e: any) {
    steps.push({ name: 'upgrade-pip', ok: false, detail: String(e?.message || e).slice(0, 160) })
    // 这里是**软失败**：venv 自带的 pip 通常还能用，只是认不出新轮子标签。
    // 真机（macOS）上见到的硬失败（解释器都不在）已经在上面 VENV_INCOMPLETE 拦掉了。
    say('pip 自升级失败，继续用 venv 自带的 pip 安装（若随后报"认不出轮子"，可 `--recreate` 重来）')
  }

  // 2. 装依赖（走 venv 自己的 pip；PyPI 网络请求就是这一步）。
  // 失败重试一次：PyPI 的瞬时网络错误（本机 2026-10-23 实测过一次整批失败、
  // 逐包重装全过）不值得让用户从头再来——重试前说一声。
  const pipDetail = (e: unknown): string => {
    const err = e as { stderr?: string; message?: string }
    const tail = (err?.stderr || '').split('\n').map(l => l.trim()).filter(Boolean).slice(-3).join(' | ')
    return (tail || String(err?.message || e)).slice(0, 300)
  }

  // **分包安装**：pip 是"全部解析成功才安装"的——一个装不上的包（macOS 上没有预编译轮子的
  // `sqlcipher3` 就是典型）会让整批一个都不装。真机（macOS 2026-12-05）上表现成
  // "等十几分钟，然后 venv 里只有 pip/setuptools，其余 9 个包全没装"。
  // 所以把 sqlcipher3 单独放最后一批：它失败时，其余依赖已经装好了。
  const installBatch = async (packages: string[], label: string): Promise<{ ok: boolean; detail?: string }> => {
    if (!packages.length) return { ok: true }
    let lastError: unknown = null
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        say(attempt === 1 ? label : `重试（第 1 次失败：${pipDetail(lastError)}）...`)
        await execFileAsync(plan.venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', ...packages], {
          windowsHide: true,
          timeout: 600_000,
          maxBuffer: 10 * 1024 * 1024,
        })
        return { ok: true }
      } catch (e) {
        lastError = e
      }
    }
    return { ok: false, detail: pipDetail(lastError) }
  }

  const SQLCIPHER = 'sqlcipher3'
  const corePackages = plan.packages.filter(p => p !== SQLCIPHER)
  const core = await installBatch(corePackages,
    `安装 ${corePackages.length} 个包（来自 ${plan.requirementFiles.join('、')}，sqlcipher3 单独装）...`)
  if (!core.ok) {
    return {
      success: false,
      steps: [...steps, { name: 'pip-install', ok: false, detail: core.detail }],
      venvPython: plan.venvPython,
      effectivePython: null,
      error: 'PIP_INSTALL_FAILED',
    }
  }
  steps.push({ name: 'pip-install', ok: true, detail: `${corePackages.length} 个包` })

  let sqlcipherFailed: string | undefined
  if (plan.packages.includes(SQLCIPHER)) {
    const r = await installBatch([SQLCIPHER], '单独安装 sqlcipher3（其余依赖已装好）...')
    if (!r.ok) sqlcipherFailed = r.detail
    steps.push({ name: 'pip-install-sqlcipher3', ok: r.ok, detail: r.detail })
  }

  for (const s of plan.substitutions) say(`  替换: ${s}`)

  // 3. 验收：venv 里真能 import sqlcipher3（NT 解密的核心依赖）
  let verified = false
  try {
    await execFileAsync(plan.venvPython, ['-c', 'import sqlcipher3'], { windowsHide: true, timeout: 30_000 })
    verified = true
  } catch {
    verified = false
  }
  steps.push({
    name: 'verify-sqlcipher3',
    ok: verified,
    // 三种情况要分开说，混成一句"pip 报成功但模块不可用"会误导：
    // ① 装上了也能 import；② sqlcipher3 那一步本身就失败了（其余依赖已装好）；
    // ③ pip 说成功但 import 不过（真的少见，才需要贴日志）。
    detail: verified
      ? 'import sqlcipher3 通过'
      : sqlcipherFailed
        ? `sqlcipher3 安装失败（其余依赖已装好）：${sqlcipherFailed}`
        : 'import sqlcipher3 失败——pip 报成功但模块不可用，把上面 pip 的完整输出贴到 issue',
  })

  // 4. 确认运行时真的会选它（清掉模块级缓存再看选择）
  clearPythonCommandCache()
  const effective = getPythonCommand()
  const wiringOk = existsSync(plan.venvPython) && effective === plan.venvPython
  steps.push({
    name: 'runtime-prefers-venv',
    ok: wiringOk,
    detail: wiringOk ? 'getPythonCommand() 已指向自管 venv' : `getPythonCommand() 选了 ${effective}——venv 未通过探测（sqlcipher3 不可用时按原顺序回退 PATH）`,
  })

  return {
    success: steps.every(s => s.ok),
    steps,
    venvPython: plan.venvPython,
    effectivePython: effective,
    ...(verified && !wiringOk ? { error: 'VENV_NOT_PREFERRED' } : {}),
  }
}
