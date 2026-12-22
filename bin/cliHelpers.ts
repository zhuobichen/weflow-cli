/**
 * CLI 的公共 helper（方向 3 第一步：拆命令域之前先有共享层）。
 *
 * 这里放的是**与具体命令无关**的约定：参数校验三件套（整数 / 枚举 / 日期，
 * `--json` 时错误也必须是 JSON）、调 Python 的两条统一入口、以及失败信息格式化。
 * 它们都不依赖 `program`，所以搬出来不需要动任何命令注册。
 */
import chalk from 'chalk'
import { safeSubprocessError } from '../src/utils/pythonProcessEnv.js'
import { DateRangeError, parseLocalDateOrIso } from '../src/utils/dateRange.js'

export const OUTPUT_FORMATS = ['json', 'text'] as const
export type OutputFormat = (typeof OUTPUT_FORMATS)[number]

/**
 * 全局输出格式（生态调研 P1-6）：`--format json|text` 或环境变量 `WEFLOW_OUTPUT_FORMAT`。
 *
 * 不改任何一个命令的默认行为（仍是人类文本）：`json` 会被翻译成命令本来就支持的 `--json`
 * （`test/json-surface.test.ts` 钉住每个叶子命令都声明了它），这样不用改上百个 action；
 * `text` 用来覆盖环境变量里的 json。`--format` 自己在 Commander 解析前被移除。
 * 只有 `mcp` 没有 `--json`（json-surface 白名单），跳过它；没有子命令（如 --help/--version）也不注入。
 * yaml 暂未支持，遇到时给出明确的 JSON 错误。
 */
export function normalizeOutputFormatArgs(
  argv: string[],
  envValue?: string,
): { argv: string[]; error?: string; code?: string } {
  const next: string[] = []
  let requested: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--format') {
      if (i + 1 >= argv.length) {
        return { argv, error: '--format 需要参数（json 或 text）', code: 'INVALID_FORMAT' }
      }
      requested = String(argv[++i]).trim().toLowerCase()
      continue
    }
    if (arg.startsWith('--format=')) {
      requested = arg.slice('--format='.length).trim().toLowerCase()
      continue
    }
    next.push(arg)
  }
  const envFormat = String(envValue ?? '').trim().toLowerCase()
  const format = requested ?? (envFormat || undefined)
  if (format !== undefined && !(OUTPUT_FORMATS as readonly string[]).includes(format)) {
    return {
      argv: next,
      code: 'INVALID_FORMAT',
      error: `不支持的输出格式 '${format}'（支持 json / text；yaml 暂未支持）`,
    }
  }
  if (format === 'json' && !next.includes('--json')) {
    const command = next.find(arg => !arg.startsWith('-'))
    if (command && command !== 'mcp') next.push('--json')
  }
  return { argv: next }
}

export function parseCliInteger(value: unknown, field: string, minimum: number, maximum: number, json = false): number {
  const parsed = Number(value)
  if (Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum) return parsed
  const error = `${field} 必须是 ${minimum}-${maximum} 的整数`
  if (json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field, error }))
  else console.log(chalk.red(error))
  process.exit(1)
}

/** 校验一个"只能是这几个值之一"的参数。与 `parseCliInteger` / `requireCliDate` 同一约定：
 * `--json` 时错误也得是一份 JSON —— 否则机器调用方在 stdout 上拿到的是彩色散文，解析不了。
 *
 * 抽成一个是有理由的：`--line` 的校验原本在四个命令里各写了一遍，其中三处只打散文（`vault rag`、
 * 顶层 `search`、`chat`）—— 同一份判断写四遍，就有三遍漏掉了 `--json` 分支。
 * 错误文案由 choices 生成，保证与原来逐字一致（'line 必须是 wiki、chat 或 all'）。
 */
export function requireCliChoice(value: unknown, choices: readonly string[], field: string, json = false): string {
  const text = String(value)
  if (choices.includes(text)) return text
  const error = `${field} 必须是 ${choices.slice(0, -1).join('、')} 或 ${choices[choices.length - 1]}`
  if (json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field, error }))
  else console.log(chalk.red(error))
  process.exit(1)
}

export function requireCliDate(value: string, json = false): string {
  try {
    parseLocalDateOrIso(value)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DateRangeError('INVALID_DATE', '日期无效')
    return value
  } catch {
    if (json) console.log(JSON.stringify({ success: false, code: 'INVALID_DATE', field: 'date' }))
    else console.log(chalk.red('date 必须是有效的 YYYY-MM-DD 日期'))
    process.exit(1)
  }
}

/** Python 脚本失败时的可读信息：优先用脚本自己给的 error，别再套一层 stdout。 */
export function pythonFailureMessage(e: any, fallback: string): string {
  const stdout = String(e?.stdout ?? '')
  const lines = stdout.split(String.fromCharCode(10)).filter((x) => x.trim())
  const line = lines.length ? lines[lines.length - 1] : ''
  if (line) {
    try {
      const parsed = JSON.parse(line)
      if (parsed && typeof parsed.error === 'string' && parsed.error) return parsed.error
    } catch {
      // 不是 JSON 就退回通用格式化
    }
  }
  return safeSubprocessError(e, fallback)
}

/**
 * `pythonBridge` 那次失败该给人看的一句话。
 *
 * 为什么不能只调 `safeSubprocessError(new Error(detail))`：那个函数认的是 **execFile 的形状**
 * （`code` / `killed` / `signal` / `stderr`），而我们手上是桥归纳过的 `{ ok:false, error, stderr }`——
 * 把 `error` 塞进 `new Error(...)` 之后它一个分支都命中不了，只剩人给的 label。2026-12-04 实测到
 * 后果：`vault search` 撞上 120 秒超时，屏幕上就一行光秃秃的「执行失败」，`脚本超时（120000ms）`
 * 这个真正有用的信息被丢在半路（换机器上 58,905 篇文章才复现，见 `test/vault-search-cli.test.ts`）。
 *
 * 优先级：脚本自己说的 > 超时 > 退出码。脚本的 stderr 尾巴最具体；超时那次退出码是 null、
 * stderr 通常也空，只有 `result.error` 里带着毫秒数；两者都没有时才是光秃秃的 label。
 */
export function pythonFailureText(
  result: { error?: string; stderr?: string }, label = '执行失败', fallback = '执行失败',
): string {
  const error = (result.error || '').trim()
  const code = /脚本退出码\s*(-?\d+)/.exec(error)
  // 退出码那条走原函数：它会掩掉 stderr 里的长 hex 并截断到 200 字
  if (code) return safeSubprocessError({ code: Number(code[1]), stderr: result.stderr ?? '' }, label)
  if (error) return `${label}：${error}`
  return pythonFailureMessage({ stderr: result.stderr ?? '' }, fallback)
}

/**
 * CLI 的 Python 调用统一入口（方向 1）：脚本原始 stdout 原样转发，失败按 `--json` 给
 * 统一错误信封、否则打印 red 提示并 exit 1。
 *
 * 为什么要有它：bin 里曾有 48 个命令各自 `import('child_process')` → `promisify(execFile)`
 * → 拼 argv → try/catch → JSON 信封 → exit，同一件事写了 48 遍。pythonBridge 早就把这些
 * 做好了（可注入 runner、统一超时/env），只是 CLI 没用。
 */
export async function runPythonCli(
  script: string, args: string[],
  opts: { json?: boolean; code: string; timeoutMs?: number; env?: Record<string, string>;
          humanLabel?: string; jsonMessage?: string; detailStdout?: boolean;
          suppressStdout?: boolean; passthroughOnFailure?: boolean },
): Promise<void> {
  const { runPythonScript, runPythonScriptAt } = await import('../src/services/pythonBridge.js')
  // 含路径分隔符 = 调用方已经算好绝对路径（内部 helper 就是这种）；否则按 scripts/ 下的文件名
  const byPath = /[\\/]/.test(script)
  const result = byPath
    ? await runPythonScriptAt(script, args, { timeoutMs: opts.timeoutMs ?? 300_000, env: opts.env })
    : await runPythonScript(script, args, { timeoutMs: opts.timeoutMs ?? 300_000, env: opts.env })
  if (result.ok) {
    if (!opts.suppressStdout && result.stdout) {
      process.stdout.write(result.stdout.endsWith('\n') ? result.stdout : result.stdout + '\n')
    }
    return
  }
  // 有的脚本在失败时**自己**打一份结构化 JSON（decide 就是这样）：原样透传比自己编一个有用
  if (opts.passthroughOnFailure && result.stdout.trim()) {
    process.stdout.write(result.stdout.endsWith('\n') ? result.stdout : result.stdout + '\n')
    process.exit(1)
  }
  if (opts.json) {
    console.log(JSON.stringify({
      success: false,
      code: opts.code,
      error: opts.jsonMessage ?? pythonFailureText(result, '执行失败'),
      ...(opts.detailStdout ? { detail: String(result.stdout || '').slice(0, 2000) } : {}),
    }))
    process.exit(1)
  }
  console.error(chalk.red(`\n${pythonFailureText(result, opts.humanLabel ?? '执行失败')}`))
  process.exit(1)
}

/**
 * 与 `runPythonCli` 同一套错误语义，但把脚本 JSON 解析出来交给调用方排版。
 *
 * 为什么需要两条：多数命令只要原样转发 stdout；但 `ledger`/`avatar`/`status` 这类
 * 要拿 `payload.rows` 自己画表格。它们原来各自 `JSON.parse(stdout.slice(indexOf('{')))`
 * 再手写一遍错误信封——正是方向 1 要消掉的那种重复。
 *
 * 返回 `null` 表示失败（已按 `--json` 输出信封或打印提示并 exit 1），调用方直接 return。
 */
export async function runPythonCliJson<T = any>(
  script: string, args: string[],
  opts: { json?: boolean; code: string; timeoutMs?: number; env?: Record<string, string>;
          humanLabel?: string; jsonMessage?: string; startAtObject?: boolean },
): Promise<T | null> {
  const { runPythonScript } = await import('../src/services/pythonBridge.js')
  const result = await runPythonScript(script, args, {
    timeoutMs: opts.timeoutMs ?? 300_000,
    env: opts.env,
  })
  let data: any = null
  if (result.ok && result.stdout) {
    const raw = opts.startAtObject === false ? result.stdout.trim() : result.stdout.slice(result.stdout.indexOf('{'))
    try {
      data = JSON.parse(raw)
    } catch {
      data = null
    }
  }
  const failed = !result.ok || data === null || (data && typeof data === 'object' && data.success === false)
  if (!failed) return data as T

  const message = (data && typeof data === 'object' && data.error) ? String(data.error)
    : (opts.jsonMessage ?? pythonFailureText(result, opts.humanLabel ?? '执行失败', '执行失败'))
  if (opts.json) {
    console.log(JSON.stringify({ success: false, code: opts.code, error: message }))
  } else {
    console.error(chalk.red(`\n✗ ${opts.humanLabel ?? '执行失败'}：${message}`))
  }
  process.exit(1)
}
