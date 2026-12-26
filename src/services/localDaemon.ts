/**
 * 本地 daemon 客户端（生态调研 P1-1）。
 *
 * 为什么：每次 CLI/MCP 调用都 spawn 一个 Python 进程；`read_image.py` 每次重建媒体索引
 * （单聊约 1–2s，大群 18–24s）。daemon 是一个常驻的 Python 进程（`scripts/daemon_server.py`，
 * POSIX Unix socket / Windows 127.0.0.1），保持模块与媒体索引缓存；`pythonBridge` 对白名单里的
 * 只读脚本优先走 daemon，**失败/超时/不可用一律回退 spawn**（行为与以前一致）。
 *
 * 边界：
 * - 状态文件 `~/.weflow-cli/daemon.json`（0600）带随机 token 与 pid；每个请求带 token（常量时间比较）。
 * - 只允许 `DAEMON_SCRIPTS`（`read_image.py`；服务端可用 WEFLOW_DAEMON_ALLOWED_SCRIPTS 加测试脚本）。
 * - 只在 daemon 运行且脚本没有 stdin/env 覆盖时走 daemon；不落明文库（只在 daemon 进程内存里缓存）。
 * - `WEFLOW_DAEMON=0` 关闭全部 daemon 行为；`WEFLOW_WARMUP=0`/`WEFLOW_MCP_WARMUP=0` 关闭 MCP 预热。
 * - 每个 await 都有超时/错误/close 兜底（不依赖"只在回调里 resolve"）。
 */
import { connect, type Socket } from 'node:net'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { resolvePackageRoot } from '../utils/packageRoot.js'
import {
  getPythonCommand, pythonEnvFingerprint, reprobePythonCommand,
} from '../utils/python.js'

export const DAEMON_VERSION = 1
export const DAEMON_SCRIPTS = new Set(['read_image.py'])

export interface DaemonState {
  pid: number
  version: number
  transport: 'unix' | 'tcp'
  socket?: string
  host?: string
  port?: number
  token: string
  startedAt?: number
  /** 启动时的 Python 环境指纹（PATH/home/自管 venv）；不包含解释器路径。 */
  pythonFingerprint?: string
}

export interface DaemonResult<T = any> {
  ok: boolean
  result?: T
  error?: string
}

export interface DaemonStatus {
  running: boolean
  pid?: number
  version?: number
  uptimeMs?: number
  allowedScripts?: string[]
  mediaCache?: { entries?: number; bytes?: number }
  [key: string]: unknown
}

export interface DaemonCallResult<T = any> {
  ok: boolean
  data?: T
  error?: string
  stderr?: string
}

export function daemonEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WEFLOW_DAEMON !== '0'
}

export function daemonHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.WEFLOW_DAEMON_HOME || join(homedir(), '.weflow-cli')
}

export function daemonStateFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(daemonHome(env), 'daemon.json')
}

export function readDaemonState(env: NodeJS.ProcessEnv = process.env): DaemonState | null {
  try {
    const file = daemonStateFile(env)
    if (!existsSync(file)) return null
    const state = JSON.parse(readFileSync(file, 'utf8')) as DaemonState
    if (!state || state.version !== DAEMON_VERSION) return null
    if (typeof state.token !== 'string' || state.token.length < 16) return null
    if (!Number.isInteger(state.pid) || state.pid <= 0) return null
    if (state.transport === 'unix' && (!state.socket || !existsSync(state.socket))) return null
    if (state.transport === 'tcp' && (!state.host || !Number.isInteger(state.port))) return null
    if (state.transport !== 'unix' && state.transport !== 'tcp') return null
    return state
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 解析用于后台 detached 启动的 Python 解释器。
 * Windows 下 `detached: true` 启动控制台子系统的 `python.exe`（尤其是 venv 启动器会再拉起基解释器）时，
 * 即使传 `windowsHide: true`，系统仍可能分配并弹出可见控制台窗口；
 * daemon 的 stdio 为 ignore、不需要控制台，优先使用同目录 GUI 子系统的 `pythonw.exe` 可避免弹框。
 */
export function resolveDaemonPython(
  pythonCmd: string,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = existsSync,
): string {
  if (platform !== 'win32') return pythonCmd
  const trimmed = pythonCmd.trim()
  if (!trimmed) return pythonCmd
  const match = /^(.*[/\\])python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.exec(trimmed)
  if (!match) return pythonCmd
  const candidate = `${match[1]}pythonw.exe`
  return exists(candidate) ? candidate : pythonCmd
}

/** 发一个请求；无论成功/失败/超时/断开都只 settle 一次。 */
export function daemonSocketRequest<T = any>(
  state: DaemonState,
  method: string,
  params: Record<string, unknown> = {},
  opts: { timeoutMs?: number; token?: string } = {},
): Promise<DaemonResult<T>> {
  const timeoutMs = opts.timeoutMs ?? 2000
  const token = opts.token ?? state.token
  return new Promise((resolve) => {
    let settled = false
    let socket: Socket | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (result: DaemonResult<T>): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try { socket?.destroy() } catch { /* ignore */ }
      resolve(result)
    }
    timer = setTimeout(() => finish({ ok: false, error: 'daemon 请求超时' }), timeoutMs)
    try {
      socket = state.transport === 'unix'
        ? connect({ path: String(state.socket) })
        : connect({ host: String(state.host || '127.0.0.1'), port: Number(state.port) })
    } catch (error: any) {
      finish({ ok: false, error: String(error?.message ?? error).slice(0, 160) })
      return
    }
    let buffer = ''
    socket.setEncoding('utf8')
    socket.once('connect', () => {
      try {
        socket!.write(JSON.stringify({ id: 1, token, method, params }) + '\n')
      } catch (error: any) {
        finish({ ok: false, error: String(error?.message ?? error).slice(0, 160) })
      }
    })
    socket.on('data', (chunk: string) => {
      buffer += chunk
      const idx = buffer.indexOf('\n')
      if (idx < 0) {
        if (buffer.length > 2 * 1024 * 1024) finish({ ok: false, error: 'daemon 响应过大' })
        return
      }
      const line = buffer.slice(0, idx).trim()
      try {
        const parsed = JSON.parse(line) as DaemonResult<T>
        if (parsed && typeof parsed === 'object') finish(parsed)
        else finish({ ok: false, error: 'daemon 响应格式错误' })
      } catch {
        finish({ ok: false, error: 'daemon 响应无法解析' })
      }
    })
    socket.once('error', (error: Error) => finish({ ok: false, error: String(error.message || error).slice(0, 160) }))
    socket.once('close', () => finish({ ok: false, error: 'daemon 连接已关闭' }))
  })
}

export async function daemonRequest<T = any>(
  method: string,
  params: Record<string, unknown> = {},
  opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<DaemonResult<T>> {
  const env = opts.env ?? process.env
  if (!daemonEnabled(env)) return { ok: false, error: 'daemon 已禁用（WEFLOW_DAEMON=0）' }
  const state = readDaemonState(env)
  if (!state) return { ok: false, error: 'daemon 未运行' }
  return daemonSocketRequest<T>(state, method, params, { timeoutMs: opts.timeoutMs })
}

export async function daemonStatus(env: NodeJS.ProcessEnv = process.env): Promise<DaemonStatus> {
  if (!daemonEnabled(env)) return { running: false }
  const state = readDaemonState(env)
  if (!state) return { running: false }
  const r = await daemonRequest<Record<string, unknown>>('ping', {}, { timeoutMs: 800, env })
  if (!r.ok || !r.result) return { running: false }
  return { running: true, ...r.result }
}

export interface EnsureDaemonResult {
  ok: boolean
  started?: boolean
  error?: string
  code?: string
  hint?: string
  reprobed?: boolean
  status?: DaemonStatus
}

const DAEMON_ENV_HINT = '运行 `weflow-cli check --json` 查看 Python 依赖与诊断，或 `weflow-cli setup` 重建 Python 环境'

async function startDaemonOnce(
  env: NodeJS.ProcessEnv,
  fingerprint: string,
  timeoutMs: number,
): Promise<EnsureDaemonResult> {
  let childPid = 0
  let spawnError = ''
  try {
    const script = join(resolvePackageRoot(import.meta.url), 'scripts', 'daemon_server.py')
    const child = spawn(resolveDaemonPython(getPythonCommand({ env })), [script], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      // 把当前环境指纹交给 daemon 存进状态/ping；Node 侧据此判断“环境已切换”。
      env: { ...env, WEFLOW_DAEMON_PYTHON_FINGERPRINT: fingerprint },
    })
    child.once('error', (error: Error) => { spawnError = error.message })
    childPid = child.pid ?? 0
    child.unref()
  } catch (error: any) {
    return { ok: false, error: `daemon 启动失败：${String(error?.message ?? error).slice(0, 160)}` }
  }
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (spawnError) return { ok: false, error: `daemon 启动失败：${spawnError.slice(0, 160)}` }
    const status = await daemonStatus(env)
    if (status.running) return { ok: true, started: true, status }
    await sleep(100)
  }
  if (childPid > 0) {
    try { process.kill(childPid) } catch { /* ignore */ }
  }
  return { ok: false, error: 'daemon 启动超时（可手动运行 python scripts/daemon_server.py 查看错误）' }
}

export async function ensureDaemon(
  opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<EnsureDaemonResult> {
  const env = { ...process.env, ...(opts.env ?? {}) }
  if (!daemonEnabled(env)) return { ok: false, error: 'daemon 已禁用（WEFLOW_DAEMON=0）' }
  const fingerprint = pythonEnvFingerprint(env)
  const before = await daemonStatus(env)
  if (before.running) {
    // 旧版本 daemon 的状态里没有指纹：保持兼容，不主动重启。
    // 有指纹且与当前环境不一致 ⇒ 环境切换过（PATH/自管 venv 变了），旧 daemon 可能跑在旧解释器上：
    // 停掉并只重启一次。重启后仍由同一环境指纹背书，不会循环。
    if (!before.pythonFingerprint || before.pythonFingerprint === fingerprint) {
      return { ok: true, started: false, status: before }
    }
    await stopDaemon(env)
  }
  const timeoutMs = opts.timeoutMs ?? 8000
  let result = await startDaemonOnce(env, fingerprint, timeoutMs)
  if (!result.ok) {
    // 启动失败：最多强制重探测一次解释器；若真的换了解释器，再用新解释器重试一次。
    const reprobe = reprobePythonCommand({ env })
    if (reprobe.changed) {
      result = await startDaemonOnce(env, fingerprint, timeoutMs)
      result.reprobed = true
    }
    if (!result.ok) {
      return {
        ...result,
        code: result.code || 'DAEMON_START_FAILED',
        hint: DAEMON_ENV_HINT,
      }
    }
  }
  return result
}

export async function stopDaemon(env: NodeJS.ProcessEnv = process.env): Promise<{ ok: boolean; stopped: boolean; error?: string }> {
  const state = readDaemonState(env)
  if (!state) return { ok: true, stopped: false }
  await daemonSocketRequest(state, 'shutdown', {}, { timeoutMs: 1500 })
  for (let i = 0; i < 30; i++) {
    if (!(await daemonStatus(env)).running) break
    await sleep(100)
  }
  const still = await daemonStatus(env)
  // 只在 ping 确认还是同一个 pid 时才 kill，避免 stale state / pid 复用误杀
  if (still.running && state.pid > 0 && Number(still.pid) === state.pid) {
    try { process.kill(state.pid) } catch { /* ignore */ }
    await sleep(200)
  }
  try {
    if (readDaemonState(env)?.pid === state.pid) {
      const file = daemonStateFile(env)
      if (existsSync(file)) unlinkSync(file)
      if (state.transport === 'unix' && state.socket && existsSync(state.socket)) unlinkSync(state.socket)
    }
  } catch { /* ignore */ }
  const final = await daemonStatus(env)
  return final.running
    ? { ok: false, stopped: false, error: 'daemon 仍在运行' }
    : { ok: true, stopped: true }
}

/**
 * pythonBridge 用：脚本在 daemon 白名单内、daemon 正在运行、且没有 stdin/env 覆盖时，优先走 daemon。
 * 返回 null 表示"这次不走 daemon"（未运行/不适用/传输失败）→ 调用方回退 spawn。
 * daemon 明确执行了脚本时返回与 runPythonJson 同形的结果（即使脚本自己失败）。
 */
export async function tryDaemonRun<T = any>(
  script: string,
  args: string[],
  opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv; scriptEnv?: Record<string, string>; stdin?: string } = {},
): Promise<DaemonCallResult<T> | null> {
  const env = opts.env ?? process.env
  if (!daemonEnabled(env)) return null
  if (opts.stdin || opts.scriptEnv) return null   // 环境/输入不转发给 daemon，回退 spawn 保证语义一致
  if (!DAEMON_SCRIPTS.has(script)) return null
  const state = readDaemonState(env)
  if (!state) return null
  // 环境切换后旧 daemon 可能还跑在旧解释器上：不直接使用，回退 spawn（下一次 ensureDaemon 会替换它）。
  if (state.pythonFingerprint && state.pythonFingerprint !== pythonEnvFingerprint(env)) return null
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? 60_000, 5000), 300_000)
  const r = await daemonSocketRequest<DaemonCallResult<T>>(state, 'call', { script, args }, { timeoutMs })
  if (!r.ok || !r.result || typeof r.result !== 'object' || typeof r.result.ok !== 'boolean') return null
  return r.result
}

export interface WarmupResult {
  ok: boolean
  skipped?: boolean
  code?: string
  error?: string
  hint?: string
  /** 是否因为依赖失败而强制重探测过一次解释器 */
  reprobed?: boolean
  result?: unknown
}

function warmupResultFailed(r: { ok: boolean; error?: string; result?: unknown }): boolean {
  if (!r.ok) return true
  const res = r.result
  return !!res && typeof res === 'object' && (res as Record<string, unknown>).ok === false
}

/** 把预热失败翻成明确诊断：优先用 Python 端给出的 code / error（缺哪些依赖会点名）。 */
function describeWarmupFailure(r: { ok: boolean; error?: string; result?: unknown }): { code: string; error: string; hint: string } {
  const res = r.result && typeof r.result === 'object' ? r.result as Record<string, unknown> : null
  if (res) {
    const code = typeof res.code === 'string' && res.code ? res.code : 'DAEMON_WARMUP_FAILED'
    const error = typeof res.error === 'string' && res.error
      ? res.error
      : (Array.isArray(res.errors) && res.errors.length
          ? `daemon 预热失败：${String(res.errors[0]).slice(0, 160)}`
          : 'daemon 预热失败')
    return { code, error: String(error).slice(0, 300), hint: DAEMON_ENV_HINT }
  }
  const detail = r.error || '连接中断'
  return {
    code: 'DAEMON_WARMUP_FAILED',
    error: `daemon 预热失败：${String(detail).slice(0, 200)}（可能是当前 Python 缺依赖或 daemon 在加载模块时退出）`,
    hint: DAEMON_ENV_HINT,
  }
}

/**
 * MCP 启动后台预热（不阻塞、不向 stdout 打印；WEFLOW_DAEMON=0 / WEFLOW_WARMUP=0 / WEFLOW_MCP_WARMUP=0 可关）。
 *
 * 预热失败不再被 `ok: true` 吞掉：daemon 会返回 `{ok:false, code, error, missingDependencies}`，
 * 这里把它变成带 code/hint 的诊断。旧解释器（可执行但缺 sqlcipher3/zstandard）是最常见的失败因，
 * 因此失败时最多强制重探测一次解释器；若换了解释器，停掉旧 daemon 重启并只再预热一次。
 */
export async function warmupForMcp(env: NodeJS.ProcessEnv = process.env): Promise<WarmupResult> {
  try {
    if (!daemonEnabled(env) || env.WEFLOW_WARMUP === '0' || env.WEFLOW_MCP_WARMUP === '0') return { ok: false, skipped: true }
    let started = await ensureDaemon({ env, timeoutMs: 6000 })
    if (!started.ok) {
      return { ok: false, code: 'DAEMON_START_FAILED', error: started.error || 'daemon 启动失败', hint: started.hint || DAEMON_ENV_HINT }
    }
    let r = await daemonRequest('warmup', {}, { timeoutMs: 20_000, env })
    if (!warmupResultFailed(r)) return { ok: true, result: r.result }

    const failed = describeWarmupFailure(r)
    // 依赖失败：最多强制重探测一次解释器。
    const reprobe = reprobePythonCommand({ env })
    if (reprobe.skipped || !reprobe.changed) {
      return {
        ok: false, ...failed,
        ...(reprobe.skipped ? {} : { reprobed: false }),
        result: r.ok ? r.result : undefined,
      }
    }
    // 换了解释器：旧 daemon 仍跑在旧解释器上，停掉后用新解释器重启并重试预热一次。
    await stopDaemon(env)
    started = await ensureDaemon({ env, timeoutMs: 6000 })
    if (!started.ok) {
      return { ok: false, code: 'DAEMON_START_FAILED', error: started.error || 'daemon 重启失败', hint: failed.hint, reprobed: true }
    }
    r = await daemonRequest('warmup', {}, { timeoutMs: 20_000, env })
    if (!warmupResultFailed(r)) return { ok: true, reprobed: true, result: r.result }
    return { ok: false, ...describeWarmupFailure(r), reprobed: true, result: r.ok ? r.result : undefined }
  } catch (error: any) {
    return { ok: false, code: 'DAEMON_WARMUP_FAILED', error: String(error?.message ?? error).slice(0, 160), hint: DAEMON_ENV_HINT }
  }
}
