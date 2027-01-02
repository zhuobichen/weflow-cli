/**
 * CLI 与命令域**共用的小工具**（方向 3 第二批拆域前先把它们挪出来）。
 *
 * 为什么单独一个文件而不是继续塞 `cliHelpers.ts`：那里装的是「调 Python / 校验参数 /
 * 格式化失败」这类**约定**；这里装的是「这个 CLI 自己的小动作」——包根、开浏览器、
 * 日报阅读器的进程管理。两者变更理由不同，混在一起会让人不敢动其中一边。
 *
 * 抽出来的直接原因：抽取器有条安全前提——域段里不许依赖 bin 本地的函数/常量。
 * `daily-server` 那一域就是因为要这五个才被拦下的（硬搬会产出语法坏代码，实测 tsc TS1128）。
 */
import chalk from 'chalk'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { getPythonCommand } from '../src/utils/python.js'
import { createPythonProcessEnv, safeSubprocessError } from '../src/utils/pythonProcessEnv.js'
import { resolvePackageRoot as resolvePackageRootFrom } from '../src/utils/packageRoot.js'
import { resolveOutputRoot } from '../src/utils/outputRoot.js'
import { exportService } from '../src/services/exportService.js'

/** 包根（含 package.json 与 scripts/ 的那一层）。域文件在 bin/commands/ 下也能用。 */
export function resolvePackageRoot(): string {
  return resolvePackageRootFrom(import.meta.url)
}

/** 用系统默认浏览器/查看器打开一个本地 URL 或文件。不等待、不接管子进程。 */
export async function openLocalUrl(url: string): Promise<void> {
  const { spawn } = await import('child_process')
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url]
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
}

/**
 * Python 子进程的环境（在 `createPythonProcessEnv` 之上补一个 API key）。
 *
 * 留在 CLI 侧而不是 utils 侧：这里要的是「命令行的 `--api-key` 该塞进哪个变量」这种
 * 命令行语义，utils 那份只管编码与密钥纪律。
 */
export function pythonProcessEnv(apiKey?: string, variable = 'DEEPSEEK_API_KEY'): NodeJS.ProcessEnv {
  return createPythonProcessEnv(apiKey ? { [variable]: apiKey } : {})
}

/** 日报阅读器（`daily-server`）在本机是否已在跑，跑的是哪一天。 */
export async function getDailyReaderStatus(port: number): Promise<{ running: boolean; date: string | null }> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(500) })
    const status = await response.json() as { ok?: boolean; service?: string; date?: string }
    const running = response.ok && status.ok === true && status.service === 'weflow-daily-reader'
    return { running, date: running && status.date ? status.date : null }
  } catch {
    return { running: false, date: null }
  }
}

/**
 * 后台拉起日报阅读器并等它就绪（最多约 3 秒）。
 *
 * 返回码是给命令行看的：`DAILY_READER_PORT_IN_USE` / `DAILY_READER_DATE_NOT_FOUND` /
 * `DAILY_READER_START_FAILED` 三种失败分得很细——它们在 `check` 与 `daily-server` 里
 * 各自对应不同的下一步动作，混成一个 "failed" 用户就不知道该重试还是改日期。
 */
export async function startDetachedDailyReader(script: string, date: string, port: number): Promise<{
  success: boolean
  started: boolean
  alreadyRunning?: boolean
  code?: string
}> {
  const existing = await getDailyReaderStatus(port)
  if (existing.running) {
    if (existing.date === date) return { success: true, started: false, alreadyRunning: true }
    return { success: false, started: false, code: 'DAILY_READER_PORT_IN_USE' }
  }

  const dateDir = join(resolveOutputRoot(), 'biz-daily', date)
  if (!existsSync(dateDir)) return { success: false, started: false, code: 'DAILY_READER_DATE_NOT_FOUND' }

  const { spawn } = await import('child_process')
  const child = spawn(getPythonCommand(), [script, '--date', date, '--port', String(port)], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: pythonProcessEnv(),
  })
  let spawnFailed = false
  child.once('error', () => { spawnFailed = true })

  for (let attempt = 0; attempt < 30; attempt++) {
    if (spawnFailed || child.exitCode !== null) break
    const status = await getDailyReaderStatus(port)
    if (status.running && status.date === date) {
      child.unref()
      return { success: true, started: true }
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }

  if (child.exitCode === null && !child.killed) child.kill()
  return { success: false, started: false, code: 'DAILY_READER_START_FAILED' }
}

/** 今天的本地日期 `YYYY-MM-DD`（按本机时区，不按 UTC——UTC 会在东八区把日期算前一天）。 */
export const defaultDailyDate = (): string => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/**
 * 会话名（wxid / 群名 / 备注 / 序号）→ talker 的**打印版**：解析结果会顺手回显一行。
 *
 * 两个变体是有区别的，别合并：
 * - 本函数（`resolveTalker`）在失败时**直接退出进程**、并按 `quiet` 决定打 JSON 还是红字，
 *   这是给人手敲的命令用的；
 * - `resolveTalkerQuiet` 只返回 `{ok, error}`，让批量导出能自己收集失败项（它不能退出，
 *   否则一条错的会话名会中断整批）。
 */
export async function resolveTalker(input: string, quiet = false, nonInteractive = false): Promise<string> {
  const { chatService } = await import('../src/services/chatService.js')
  const { resolveTalker: resolveTalkerCore } = await import('../src/utils/talkerUtils.js')
  const chalk = (await import('chalk')).default
  try {
    const result = await resolveTalkerCore(input, { interactive: !nonInteractive })
    if (!quiet && !input.startsWith('wxid_') && !input.includes('@chatroom') && !input.includes('@openim')) {
      const isNum = /^\[?\d+\]?$/.test(input)
      const sessions = await chatService.listSessions(undefined, 50)
      const match = sessions.find(s => s.username === result)
      if (match) {
        const prefix = isNum ? `序号[${input.replace(/[\[\]]/g, '')}] ` : ''
        console.log(chalk.gray(`  → ${prefix}${match.displayName} (${match.username})`))
      }
    }
    return result
  } catch (e: any) {
    if (quiet) {
      console.log(JSON.stringify({ success: false, code: 'TALKER_RESOLUTION_FAILED', error: e.message }))
      process.exit(1)
    }
    console.log(chalk.red(`\n❌ ${e.message}\n`))
    process.exit(1)
  }
}

/**
 * 名单管理（`whitelist add` / `blacklist add`）专用的打印版目标解析。
 *
 * 与 `resolveTalker` 同退出语义（失败按 `quiet` 输出 JSON 或红字并 `exit(1)`），
 * 区别是名称检索走不受 `readVisibility` 过滤的候选列表，并直接带回 `displayName`，
 * 不再额外回查受限的 `chatService.listSessions(undefined, 50)`。
 */
export async function resolveListTarget(
  input: string,
  quiet = false,
  nonInteractive = false,
): Promise<{ wxid: string; displayName: string }> {
  const { isExplicitTalkerId, resolveListTarget: resolveListTargetCore } = await import('../src/utils/talkerUtils.js')
  const chalk = (await import('chalk')).default
  try {
    const trimmed = String(input ?? '').trim()
    const resolved = await resolveListTargetCore(trimmed, { interactive: !nonInteractive })
    const displayName = resolved.displayName
      || (resolved.fromIndex || isExplicitTalkerId(resolved.wxid) ? resolved.wxid : trimmed)
    if (!quiet && !isExplicitTalkerId(resolved.wxid)) {
      const prefix = resolved.fromIndex ? `序号[${trimmed.replace(/^\[|\]$/g, '')}] ` : ''
      console.log(chalk.gray(`  → ${prefix}${displayName} (${resolved.wxid})`))
    }
    return { wxid: resolved.wxid, displayName }
  } catch (e: any) {
    if (quiet) {
      console.log(JSON.stringify({ success: false, code: 'TALKER_RESOLUTION_FAILED', error: e.message }))
      process.exit(1)
    }
    console.log(chalk.red(`\n❌ ${e.message}\n`))
    process.exit(1)
  }
}

/** 同上但**不退出进程**：批量路径要自己收集失败项（`export-batch` 用）。 */
export async function resolveTalkerQuiet(raw: string): Promise<{ ok: boolean; talker?: string; error?: string }> {
  const { resolveTalker: resolveTalkerCore } = await import('../src/utils/talkerUtils.js')
  const text = String(raw || '').trim()
  if (!text) return { ok: false, error: '空的会话名' }
  try {
    const talker = await resolveTalkerCore(text, { interactive: false })
    return { ok: true, talker }
  } catch (e: any) {
    const msg = String(e?.message ?? e)
    return { ok: false, error: msg.length > 120 ? msg.slice(0, 120) : msg }
  }
}

export async function runOneExport(
  talker: string,
  format: string,
  opts: any,
  limit: number,
  from: number | undefined,
  to: number | undefined,
): Promise<{ result: any; zip: { path: string; entries: number; encrypted: boolean } | null; error?: string }> {
  const { execFile } = await import('child_process')
  const { promisify } = await import('util')

  let mediaSummary: unknown
  if ((opts.media && (format === 'json' || format === 'txt' || format === 'excel' || format === 'jsonl')) || (format === 'jsonl' && opts.retryMedia)) {
    const media = await exportService.extractMedia(talker, opts.output, !!opts.json, { fullImages: opts.fullImages === true }, limit, opts.date || '')
    if (!media.success) {
      return { result: media, zip: null, error: media.error || '媒体抽取失败' }
    }
    mediaSummary = media.media
  } else if (opts.media && format === 'html' && !opts.json) {
    // HTML 的用法是"单文件可分享"，不写文档本体。静默忽略开关会让人以为它生效了。
    console.error(chalk.gray('  提示：HTML 导出不含文档本体（单文件分享的用法），--media 对它不生效；'))
    console.error(chalk.gray('        要连文档一起导出请用 md，或 json|txt|excel --media。'))
  }

  let result: any
  switch (format) {
    case 'json':
      result = await exportService.exportJson(talker, opts.output, limit, from, to, opts.contract)
      break
    case 'jsonl':
      result = await exportService.exportJsonl(talker, opts.output, {
        limit, from, to,
        incremental: !!opts.incremental,
        append: !!opts.append,
        resume: !!opts.resume,
        retryMedia: !!opts.retryMedia,
      })
      break
    case 'txt':
      result = await exportService.exportTxt(talker, opts.output, limit, from, to)
      break
    case 'html':
      result = await exportService.exportHtml(talker, opts.output, limit, opts.date || '', from, to, !!opts.json, { fullImages: opts.fullImages === true })
      break
    case 'md':
      result = await exportService.exportMarkdown(talker, opts.output, limit, opts.date || '', from, to, !!opts.json, { fullImages: opts.fullImages === true })
      break
    case 'excel':
      result = await exportService.exportExcel(talker, opts.output, limit, from, to)
      break
    case 'csv':
      result = await exportService.exportCsv(talker, opts.output, limit, from, to)
      break
    default:
      return { result: { success: false, code: 'INVALID_FORMAT', error: `不支持的格式: ${format}` }, zip: null, error: 'INVALID_FORMAT' }
  }

  if (result?.success && result.media == null && mediaSummary != null) {
    result = { ...result, media: mediaSummary }
  }
  let zip: { path: string; entries: number; encrypted: boolean } | null = null
  if (opts.zip && result?.success) {
    // 只打包本次产物：本次导出的全部文件（分页 HTML 每一页）+ 同名的 _assets 目录 + 媒体报告。
    // 绝不打整个输出目录——那会把以前导出的别的会话一起带进去。
    // 输出目录一律从实际产物路径推导：批量导出可能没传 -o（默认 ./output），
    // 直接 join(opts.output) 会在 opts.output 为空时抛 TypeError，单会话 ZIP 直接失败。
    const outputFiles: string[] = (Array.isArray(result.files) ? result.files : [])
      .map((f: unknown) => String(f || '')).filter(Boolean)
    const firstPath = String(result.path || outputFiles[0] || '')
    if (!firstPath) return { result, zip: null, error: '没有可打包的产物' }
    const outDir = dirname(firstPath)
    const base = basename(firstPath).replace(/\.[^.]+$/, '')
    // 分页 HTML 的文件名是 `<前缀>_part1..N.html`；同名资产/媒体报告/压缩包共用 `<前缀>`。
    const stem = base.replace(/_part\d+$/, '')
    const includes: string[] = []
    const addInclude = (p: string): void => {
      if (p && existsSync(p) && !includes.includes(p)) includes.push(p)
    }
    addInclude(firstPath)
    for (const f of outputFiles) addInclude(f)
    for (const cand of [
      join(outDir, `${base}_assets`), join(outDir, `${stem}_assets`),
      join(outDir, `${base}_media.json`), join(outDir, `${stem}_media.json`),
    ]) {
      addInclude(cand)
    }
    // md 的资产目录按会话（talker）命名，而 .md 按显示名命名，两者对不上，显式补上。
    if (format === 'md') addInclude(join(outDir, `${talker}_assets`))
    if (includes.length === 0) return { result, zip: null, error: '没有可打包的产物' }
    const zipPath = join(outDir, `${stem}.zip`)
    const argv = [join(resolvePackageRoot(), 'scripts', 'archive_zip.py'), '--out', zipPath]
    for (const inc of includes) argv.push('--src', inc)
    if (opts.password) argv.push('--password', String(opts.password))
    try {
      const { stdout } = await promisify(execFile)(getPythonCommand(), argv, {
        timeout: 300_000, maxBuffer: 4 * 1024 * 1024, env: createPythonProcessEnv({}),
      })
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? '{}'
      const parsed = JSON.parse(line)
      if (!parsed.success) throw new Error(parsed.error || '打包失败')
      zip = { path: parsed.path, entries: parsed.entries, encrypted: parsed.encrypted }
    } catch (e: any) {
      return { result, zip: null, error: safeSubprocessError(e, '打包失败') }
    }
  }
  return { result, zip }
}

/**
 * 交互提示被"取消"时的统一处理。
 *
 * 真机上（macOS，2026-12-05）撞到过：在 `vault init` 的 `(y/N)` 上按 **Ctrl+C**，
 * 屏幕上是**一整段 Node 堆栈**——
 *
 *     ExitPromptError: User force closed the prompt with SIGINT
 *         at .../@inquirer/core/dist/lib/create-prompt.js:113
 *
 * 而不是一句"已取消"。原因：`inquirer` 把 Ctrl+C 当成一个 rejected promise，
 * 而大多数命令没有接这个 rejection。同一类问题在"stdin 不是终端"时也会出现
 * （管道 / 计划任务）：`login_wechat` 早前单独处理过，其余命令没有。
 *
 * 这里把判定收敛成一个函数，并在 CLI 入口装一道全局兜底：**只**接管提示取消，
 * 其它异常照旧打印完整堆栈后退出（与 Node 默认行为一致，不吞真实崩溃）。
 */
export function isPromptCancel(error: unknown): boolean {
  const err = error as { name?: string; message?: string; code?: string } | null | undefined
  if (!err) return false
  if (err.name === 'ExitPromptError') return true
  if (err.code === 'ERR_USE_AFTER_CLOSE') return true
  const msg = String(err.message ?? '')
  // 三种都见过：Ctrl+C（SIGINT）、stdin 关闭（EOF）、以及 `close` 事件
  return /force closed the prompt/i.test(msg) || /prompt (?:was )?closed/i.test(msg)
}

/** 取消时的退出码：130 = 被 SIGINT 中止，是 shell 惯例 */
export const PROMPT_CANCEL_EXIT_CODE = 130

/** 取消时给用户的那句话（不含堆栈） */
export function promptCancelNotice(): string {
  return '已取消，未做任何改动。'
}

/**
 * 装一道全局兜底：提示被取消 → 一句"已取消" + 退出码 130；其它异常 → 原样打印堆栈后退出 1。
 *
 * 幂等：重复调用只装一次（测试里会多次 import 同一个入口）。
 */
let promptGuardInstalled = false
export function installPromptCancelGuard(): void {
  if (promptGuardInstalled) return
  promptGuardInstalled = true
  const handle = (error: unknown): void => {
    if (isPromptCancel(error)) {
      process.stdout.write(`\n${promptCancelNotice()}\n`)
      process.exit(PROMPT_CANCEL_EXIT_CODE)
    }
    // 不是取消：把真实错误完整交出去，**不要**在这里包装或吞掉
    const err = error as Error | undefined
    if (err?.stack) process.stderr.write(`${err.stack}\n`)
    else process.stderr.write(`${String(error)}\n`)
    process.exit(1)
  }
  process.on('uncaughtException', handle)
  process.on('unhandledRejection', handle)
}
