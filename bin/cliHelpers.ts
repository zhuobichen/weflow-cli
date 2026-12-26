/**
 * CLI 的公共 helper（方向 3 第一步：拆命令域之前先有共享层）。
 *
 * 这里放的是**与具体命令无关**的约定：参数校验三件套（整数 / 枚举 / 日期，
 * `--json` 时错误也必须是 JSON）、调 Python 的两条统一入口、以及失败信息格式化。
 * 它们都不依赖 `program`，所以搬出来不需要动任何命令注册。
 */
import chalk from 'chalk'
import { writeSync } from 'fs'
import { safeSubprocessError } from '../src/utils/pythonProcessEnv.js'
import { DateRangeError, parseLocalDateOrIso } from '../src/utils/dateRange.js'
import { redactForReport } from '../src/services/diagnosticReport.js'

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
    // 不回显用户原始输入：`--format` 后面若误跟了密钥/令牌，报错不能把它打到 stdout/stderr。
    // 只有短、像格式名的值才展示（`yaml` 这类提示仍有信息量）。
    const shown = /^[a-z][a-z0-9_-]{0,15}$/.test(format) && redactForReport(format) === format ? format : ''
    return {
      argv: next,
      code: 'INVALID_FORMAT',
      error: shown
        ? `不支持的输出格式 '${shown}'（支持 json / text；yaml 暂未支持）`
        : '不支持的输出格式（支持 json / text；yaml 暂未支持）',
    }
  }
  if (format === 'json' && !next.includes('--json')) {
    const command = next.find(arg => !arg.startsWith('-'))
    if (command && command !== 'mcp') next.push('--json')
  }
  return { argv: next }
}

/**
 * 归一化之后的参数是否要机器可读输出。`--json-result` 也是同一族（fav export / mcp-config）。
 * 只认归一化 **之后** 的 argv：`--format text` 覆盖 env、`mcp` 不注入 --json，
 * 所以 `WEFLOW_OUTPUT_FORMAT=json weflow-cli mcp` 仍按 MCP stdio 走，不会被当成 JSON 模式。
 */
export function wantsMachineJson(argv: string[]): boolean {
  return argv.includes('--json') || argv.includes('--json-result')
}

export interface CliParseErrorEnvelope {
  success: false
  /** 与全库约定一致：参数层面的失败统一用 INVALID_ARGUMENT，下游按它分支 */
  code: 'INVALID_ARGUMENT'
  /** 稳定的机器可读细分原因（MISSING_ARGUMENT / UNKNOWN_OPTION / ...），只由 Commander 错误码映射 */
  reason: string
  field?: string
  error: string
  hint?: string
}

const PARSE_HINT = '运行 `weflow-cli <命令> --help` 查看该命令可用的参数'

/** 只回显“像参数名”的东西；带 `=` 的值先剥掉，脱敏规则命中或形态不像参数名就整个不回显。 */
function safeEcho(raw: string | undefined, kind: 'name' | 'option' | 'command'): string | null {
  if (!raw) return null
  const base = raw.split('=')[0].trim()
  if (!base || base.length > 64) return null
  if (redactForReport(base) !== base) return null
  if (kind === 'option' && !/^--?[A-Za-z][A-Za-z0-9-]{0,40}$/.test(base)) return null
  if (kind === 'command' && !/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(base)) return null
  if (kind === 'name' && !/^[A-Za-z0-9_<>\[\].-]{1,64}$/.test(base)) return null
  return base
}

/** 从 `--limit <number>` 这类 flags 里取一个安全的选项名。 */
function optionNameFromFlags(flags: string | undefined): string | null {
  const found = flags?.match(/--[A-Za-z][A-Za-z0-9-]*/)?.[0] || flags?.match(/^-[A-Za-z]/)?.[0]
  return safeEcho(found, 'option')
}

/**
 * Commander 解析错误 → 统一 JSON 信封。
 *
 * **绝不把 Commander 的原始 message 写进输出**：未知选项那条会回显用户敲的整个 token
 * （`--token=...` 就会把令牌带出去），未知命令那条会回显命令 token。这里只按错误码映射，
 * 再从 message 里取“参数名/选项名”这种静态、可安全回显的部分。
 */
export function buildCommanderErrorEnvelope(err: { code?: string; message?: string }): CliParseErrorEnvelope {
  const code = String(err?.code || '')
  const message = String(err?.message || '')
  const base = { success: false as const, code: 'INVALID_ARGUMENT' as const, hint: PARSE_HINT }

  if (code === 'commander.missingArgument') {
    const name = safeEcho(/missing required argument '([^']*)'/.exec(message)?.[1], 'name')
    return { ...base, reason: 'MISSING_ARGUMENT', ...(name ? { field: name } : {}),
             error: name ? `缺少必需参数：${name}` : '缺少必需参数' }
  }
  if (code === 'commander.unknownOption') {
    const option = safeEcho(/unknown option '([^']*)'/.exec(message)?.[1], 'option')
    return { ...base, reason: 'UNKNOWN_OPTION', ...(option ? { field: option } : {}),
             error: option ? `未知选项：${option}` : '存在无法识别的选项或参数' }
  }
  if (code === 'commander.optionMissingArgument') {
    const option = optionNameFromFlags(/option '([^']*)' argument missing/.exec(message)?.[1])
    return { ...base, reason: 'MISSING_OPTION_VALUE', ...(option ? { field: option } : {}),
             error: option ? `选项缺少取值：${option}` : '选项缺少取值' }
  }
  if (code === 'commander.missingMandatoryOptionValue') {
    const option = optionNameFromFlags(/required option '([^']*)' not specified/.exec(message)?.[1])
    return { ...base, reason: 'MISSING_OPTION', ...(option ? { field: option } : {}),
             error: option ? `缺少必需选项：${option}` : '缺少必需选项' }
  }
  if (code === 'commander.conflictingOption') {
    const first = /option '([^']*)'/.exec(message)?.[1]
    const option = optionNameFromFlags(first)
    return { ...base, reason: 'CONFLICTING_OPTION', ...(option ? { field: option } : {}),
             error: '选项冲突，不能同时使用' }
  }
  if (code === 'commander.excessArguments') {
    const command = safeEcho(/for '([^']*)'/.exec(message)?.[1], 'command')
    return { ...base, reason: 'EXCESS_ARGUMENTS', ...(command ? { field: command } : {}),
             error: '参数过多，超出该命令接受的参数个数' }
  }
  if (code === 'commander.unknownCommand') {
    const command = safeEcho(/unknown command '([^']*)'/.exec(message)?.[1], 'command')
    return { ...base, reason: 'UNKNOWN_COMMAND', ...(command ? { field: command } : {}),
             error: command ? `未知命令：${command}` : '未知命令' }
  }
  if (code === 'commander.invalidArgument') {
    return { ...base, reason: 'INVALID_ARGUMENT_VALUE', error: '参数取值不合法' }
  }
  return { ...base, reason: 'PARSE_ERROR', error: '命令行参数无效' }
}

/**
 * 失败信封唯一出口：同步写到 fd 1（保证管道下不丢），再以非零退出。
 * 用 `writeSync` 而不是 `console.log`：紧跟着的 `process.exit` 在管道场景下可能截断异步 stdout。
 */
export function emitCliJsonError(payload: unknown, exitCode = 1): never {
  const line = JSON.stringify(payload) + '\n'
  try {
    writeSync(1, line)
  } catch {
    console.log(JSON.stringify(payload))
  }
  process.exit(exitCode || 1)
}

/**
 * 给整棵命令树装上 `exitOverride` 并静音 Commander 的 stderr 散文。
 *
 * 为什么走整棵树：子命令在创建时 `copyInheritedSettings` 只是**拷贝引用**，等所有命令注册完
 * 再对根 `program` 调 `exitOverride()/configureOutput()` 不会传给已经创建好的子命令；
 * 而 `missingArgument` / `unknownOption` 恰恰发生在子命令自己身上。
 *
 * 只改 `writeErr`，`help` / `version` 仍走默认 stdout —— 帮助与版本保持纯文本、退出 0。
 */
export function installJsonParseSurface(root: unknown): void {
  const seen = new Set<unknown>()
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (typeof node.exitOverride === 'function') node.exitOverride()
    if (typeof node.configureOutput === 'function') node.configureOutput({ writeErr: () => {} })
    const children = Array.isArray(node.commands) ? node.commands : []
    for (const child of children) walk(child)
  }
  walk(root)
}

/**
 * 运行 Commander：普通模式完全沿用默认行为；机器模式捕获解析错误并输出一份 JSON。
 * 帮助/版本（`commander.helpDisplayed` / `commander.help` / `commander.version`）已由 Commander
 * 写到 stdout，这里只把退出码定为 0，不追加任何 JSON，避免破坏纯文本帮助与脚本解析。
 */
export function parseCommander(program: { parse: () => unknown }, machineMode: boolean): void {
  if (!machineMode) {
    program.parse()
    return
  }
  installJsonParseSurface(program)
  try {
    program.parse()
  } catch (error: any) {
    const code = String(error?.code || '')
    if (code === 'commander.helpDisplayed' || code === 'commander.help' || code === 'commander.version') {
      process.exitCode = typeof error?.exitCode === 'number' ? error.exitCode : 0
      return
    }
    emitCliJsonError(buildCommanderErrorEnvelope(error))
  }
}

/** `opts.json` 之外再看一眼 argv：像 `sessions -n --json` 这种 `--json` 被当成取值吃掉时，
 * 命令里的 opts.json 会是 false，但调用方明明要的是机器输出；参数校验失败仍应给 JSON。 */
function wantsJsonError(json: boolean): boolean {
  return json || wantsMachineJson(process.argv.slice(2))
}

export function parseCliInteger(value: unknown, field: string, minimum: number, maximum: number, json = false): number {
  const parsed = Number(value)
  if (Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum) return parsed
  const error = `${field} 必须是 ${minimum}-${maximum} 的整数`
  if (wantsJsonError(json)) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field, error }))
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
  if (wantsJsonError(json)) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field, error }))
  else console.log(chalk.red(error))
  process.exit(1)
}

export function requireCliDate(value: string, json = false): string {
  try {
    parseLocalDateOrIso(value)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DateRangeError('INVALID_DATE', '日期无效')
    return value
  } catch {
    if (wantsJsonError(json)) console.log(JSON.stringify({ success: false, code: 'INVALID_DATE', field: 'date' }))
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
