/**
 * 调本仓 Python 脚本的**唯一入口**：拿 JSON 回来，或者把失败说清楚。
 *
 * 为什么要有这一层：此前有两份实现——`get_todos` 用 `execFile`（参数走 argv），路由用
 * `spawn`（请求走 stdin）。两份各有一套超时、错误、stdout 解析的写法，正是"同一件事两处
 * 实现"的老毛病；而工具只会越加越多。
 *
 * 三条约定：
 * 1. **只有 JSON 出口**：脚本要么给出可解析的 JSON，要么给出错误——不解析人类可读文本
 *    （那种解析在脚本改一行格式时就悄悄失效）。
 * 2. **JSON 可以在最后一行**：有些脚本（如 route_cards）前面会打印给人看的进度行。
 *    所以先试整份 stdout，再退一步取"最后一行能解析成 JSON 的"。
 * 3. **失败要说清是什么失败**：退出码、还是没有 JSON、还是超时——三者分开报，别都变成
 *    "执行失败"。
 */
import { spawn, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { resolvePackageRoot } from '../utils/packageRoot.js'
import { createPythonProcessEnv } from '../utils/pythonProcessEnv.js'
import { getPythonCommand } from '../utils/python.js'

export interface ScriptRun {
  stdout: string
  stderr: string
  /** 进程退出码；被信号杀死时为 null */
  code: number | null
}

/** 注入点：测试用假 runner 驱动，不 spawn 真进程 */
export type ScriptRunner = (scriptPath: string, args: string[],
                            options: { timeoutMs: number; stdin?: string; env?: Record<string, string> }) => Promise<ScriptRun>

export interface JsonResult<T> {
  ok: boolean
  data?: T
  /** 失败原因（已分类：超时 / 退出码 / 没有 JSON） */
  error?: string
  /** 失败时的 stderr 尾巴，便于定位 */
  stderr?: string
}

const DEFAULT_TIMEOUT_MS = 30_000

/**
 * 超时/取消时连**整棵子进程树**一起收掉（WP5）。
 *
 * 只 `child.kill()` 在 Windows 上只杀直接子进程；若 Python 脚本又起了子进程
 * （例如检索/语音的转码子进程），它们会继续占着文件句柄或管道，让宿主的 timeout
 * 形同虚设。`taskkill /T /F` 按 PID 杀整棵树；其余平台退化为 SIGKILL。
 */
function killChildTree(child: any): void {
  if (process.platform !== 'win32' && child?.pid) {
    // POSIX：子进程以 detached 启动（自成进程组），负 PID 可一次性收掉整组孙进程。
    try { process.kill(-child.pid, 'SIGKILL') } catch { /* 组不存在时退回单进程 kill */ }
  }
  if (process.platform === 'win32' && child?.pid) {
    try {
      // 同步跑完再杀父进程：taskkill 需要父还活着才能枚举子进程树；先 child.kill 会让
      // 孙进程变孤儿（实测：异步 taskkill + 立即 kill 后孙进程仍活着）。
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore', timeout: 5000,
      })
    } catch { /* taskkill 不可用时仍兜底 child.kill */ }
  }
  try { child?.kill?.('SIGKILL') } catch { /* 进程已退出 */ }
}

function realRunner(scriptPath: string, args: string[],
                    options: { timeoutMs: number; stdin?: string; env?: Record<string, string> }): Promise<ScriptRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(getPythonCommand(), [scriptPath, ...args], {
      windowsHide: true,
      // 用户输入走**环境变量**而不是 argv：这是仓库写进测试的隐私纪律（进程列表里看不到正文）
      env: createPythonProcessEnv(options.env ?? {}),
      // 没有 stdin 输入时直接用 'ignore'（等价 /dev/null）：脚本在管道模式下读 stdin 不会挂死，
      // 也少一条由父进程持有的管道句柄（WP5 统一桥接约定）。
      stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      // POSIX 上自建进程组，超时能连孙进程一起收掉；Windows 用 taskkill /T。
      detached: process.platform !== 'win32',
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      killChildTree(child)
      reject(new Error(`脚本超时（${options.timeoutMs}ms）`))
    }, options.timeoutMs)

    // stdio 的 stdout/stderr 恒为 pipe（只有 stdin 可能为 ignore），非空断言即可
    child.stdout!.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr!.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, code })
    })
    if (options.stdin !== undefined && child.stdin) child.stdin.end(options.stdin)
  })
}

let runner: ScriptRunner = realRunner

/** 换掉 runner（测试用）。传 null 恢复真实实现。 */
export function setScriptRunner(next: ScriptRunner | null): void {
  runner = next ?? realRunner
}

/**
 * 跑脚本并**原样**给出 stdout —— CLI 命令用的是这条路。
 *
 * 与 `runPythonJson` 的分工：那个给工具用（要解析 JSON 判断成败），这个给人读的命令用
 * （脚本自己打印的表格/提示要一字不改地转发）。两者共用同一个 runner 与同一套超时/env，
 * 所以「调 Python」在仓库里只有一条实现——这正是 pythonBridge 存在的理由。
 *
 * 失败**不抛异常**：超时与退出码分开报，由调用方决定怎么呈现。
 */
export interface ScriptOutput {
  ok: boolean
  stdout: string
  stderr: string
  code: number | null
  error?: string
}

/**
 * 与 `runPythonScript` 同一条路，但收**绝对路径**。
 *
 * 存在理由：CLI 里有两个内部 helper 手里已经是 `join(pkgRoot, 'scripts', x)`，
 * 硬把它们改成裸文件名要动调用点；而"按路径跑"本身也是有意义的能力（仓库外脚本）。
 */
export async function runPythonScriptAt(
  scriptAbsPath: string, args: string[],
  options: { timeoutMs?: number; stdin?: string; env?: Record<string, string> } = {},
): Promise<ScriptOutput> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let run: ScriptRun
  try {
    run = await runner(scriptAbsPath, args, { timeoutMs, stdin: options.stdin, env: options.env })
  } catch (error: any) {
    return { ok: false, stdout: '', stderr: '', code: null,
             error: String(error?.message ?? error).slice(0, 200) }
  }
  return {
    ok: run.code === 0,
    stdout: run.stdout,
    stderr: run.stderr,
    code: run.code,
    error: run.code === 0 ? undefined : `脚本退出码 ${run.code}`,
  }
}

export async function runPythonScript(
  script: string, args: string[],
  options: { timeoutMs?: number; stdin?: string; env?: Record<string, string> } = {},
): Promise<ScriptOutput> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let run: ScriptRun
  try {
    run = await runner(scriptPath(script), args, { timeoutMs, stdin: options.stdin, env: options.env })
  } catch (error: any) {
    return { ok: false, stdout: '', stderr: '', code: null,
             error: String(error?.message ?? error).slice(0, 200) }
  }
  return {
    ok: run.code === 0,
    stdout: run.stdout,
    stderr: run.stderr,
    code: run.code,
    error: run.code === 0 ? undefined : `脚本退出码 ${run.code}`,
  }
}

/** 脚本路径：一律相对包根下的 `scripts/`，不给调用方自己拼路径的自由 */
export function scriptPath(name: string): string {
  return join(resolvePackageRoot(import.meta.url), 'scripts', name)
}

/** 从 stdout 里取 JSON：先试整份，再取最后一行能解析的 */
export function parseJsonFrom(stdout: string): { ok: boolean; data?: any } {
  const whole = stdout.trim()
  if (whole) {
    try { return { ok: true, data: JSON.parse(whole) } } catch { /* 落下去取最后一行 */ }
  }
  const lines = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].startsWith('{') && !lines[i].startsWith('[')) continue
    try { return { ok: true, data: JSON.parse(lines[i]) } } catch { /* 继续往前找 */ }
  }
  return { ok: false }
}

/**
 * 跑一个脚本并解析它给的 JSON。
 *
 * **不抛异常**：调用方（工具分支）要的是"这次调用成不成功"，而不是一层 try/catch。
 * 失败的三种情形分开报——超时、退出码非 0、退出码 0 但没有 JSON。
 */
export async function runPythonJson<T = any>(
  script: string, args: string[],
  options: { timeoutMs?: number; stdin?: string; env?: Record<string, string> } = {},
): Promise<JsonResult<T>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  // P1-1：真实的 runner 才优先走常驻 daemon（测试注入的假 runner 不走，避免碰本机 daemon）；
  // 只对白名单只读脚本（read_image.py）、且没有 stdin/env 覆盖时尝试；daemon 不可用/超时/传输失败
  // 返回 null → 继续走原来的 spawn，行为逐字不变。
  if (runner === realRunner && !options.stdin && !options.env) {
    try {
      const { tryDaemonRun } = await import('./localDaemon.js')
      const via = await tryDaemonRun<T>(script, args, { timeoutMs })
      if (via) return via as JsonResult<T>
    } catch {
      /* 回退 spawn */
    }
  }
  let run: ScriptRun
  try {
    run = await runner(scriptPath(script), args, { timeoutMs, stdin: options.stdin, env: options.env })
  } catch (error: any) {
    return { ok: false, error: String(error?.message ?? error).slice(0, 200) }
  }

  const parsed = parseJsonFrom(run.stdout)
  const stderrTail = run.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' | ').slice(0, 300)

  if (run.code !== 0) {
    // 脚本已经按统一信封给了结构化错误（`_cli.fail` 的 `{"success": false, "error": …}`）：
    // 用它，别让调用方只看到"退出码 1"。这是 issue #20 的实际形态 ——
    // `route_cards.py` 把"还没有卡片索引，先跑 …"打到 stderr，而工具层按"stderr 不带异常字样
    // 就不当原因"的规则把它丢了，用户最后看到的是「脚本退出码 1」，无从下手。
    if (parsed.ok && parsed.data && typeof parsed.data === 'object'
        && typeof parsed.data.error === 'string' && parsed.data.error.trim()) {
      return { ok: false, error: String(parsed.data.error).slice(0, 300), stderr: stderrTail }
    }
    return { ok: false, error: `脚本退出码 ${run.code}`, stderr: stderrTail }
  }
  if (!parsed.ok) {
    return { ok: false, error: '脚本没有给出可解析的 JSON', stderr: stderrTail }
  }
  const data: any = parsed.data
  if (data && typeof data === 'object' && 'success' in data && data.success === false) {
    return { ok: false, error: String(data.error ?? '脚本报错').slice(0, 200), stderr: stderrTail }
  }
  return { ok: true, data: data as T }
}
