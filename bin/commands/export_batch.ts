/**
 * export_batch 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { configService } from '../../src/services/configService.js'
import { summarizeExportBatch } from '../outputReceipts.js'
import { chatService } from '../../src/services/chatService.js'
import { safeSubprocessError } from '../../src/utils/pythonProcessEnv.js'
import { DateRangeError, resolveExportDateRange } from '../../src/utils/dateRange.js'
import { parseCliInteger } from '../cliHelpers.js'
import { resolveTalkerQuiet, runOneExport } from '../cliShared.js'

export function registerExportBatchCommands(program: Command): void {
// ==================== export-batch（批量导出）====================
program
  .command('export-batch <format>')
  .description('批量导出多个会话（失败隔离；可逐项打包）')
  .option('--batch <spec>', '会话列表：逗号分隔的 序号 / wxid / 昵称')
  .option('--all', '导出全部会话（受 --max 限制）')
  .option('--max <number>', '--all 时最多导出多少个会话', '20')
  .option('-o, --output <dir>', '输出目录 (default: "./output")')
  .option('-n, --limit <number>', '每个会话最大消息数（0=全量）', '0')
  .option('-d, --date <YYYY-MM-DD>', '仅导出指定日期的消息')
  .option('--from <date>', '起始日期')
  .option('--to <date>', '结束日期')
  .option('--contract <name>', 'JSON 数据契约：raw 或 weflow-v1', 'raw')
  .option('--media', 'json/txt/excel 导出时一并抽出图片与文档')
  .option('--full-images', '使用原图而非缩略图')
  .option('--zip', '每个会话单独打成一个 ZIP')
  .option('--password <pw>', '与 --zip 一起用：Win32 AES-256 加密')
  .option('--non-interactive', '禁止交互选择')
  .option('--json', '输出 JSON 格式')
  .action(async (format: string, opts) => {
    const validFormats = ['json', 'txt', 'html', 'md', 'excel']
    if (!validFormats.includes(format)) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_FORMAT', error: '导出格式无效', supported: validFormats }))
      else console.log(chalk.red(`导出格式无效，可用: ${validFormats.join(', ')}`))
      process.exit(1)
    }
    if (!configService.isConfigured()) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' }))
      else { console.log(chalk.red('\n❌ 还没配置')); console.log(chalk.gray('  运行: weflow-cli init\n')) }
      process.exit(1)
    }

    const limit = parseCliInteger(opts.limit, 'limit', 0, 100000, !!opts.json)
    const maxSessions = parseCliInteger(opts.max, 'max', 1, 500, !!opts.json)

    // 目标列表：--batch 显式给，或 --all 取前 N 个
    let targets: string[] = []
    if (opts.batch) {
      targets = String(opts.batch).split(',').map((x: string) => x.trim()).filter(Boolean)
    } else if (opts.all) {
      // 用详细读取：`listSessions` 在库连不上/查询失败时返回 []，会把"读取失败"伪装成
      // "确实没有会话"并成功退出。详细读取把 failure 带出来，失败必须非零退出。
      const detailed = await chatService.listSessionsDetailed(undefined, maxSessions)
      if (detailed.failure) {
        const msg = `读取会话列表失败：${detailed.failure.message}`
        if (opts.json) {
          console.log(JSON.stringify({
            success: false, code: 'READ_FAILED', error: msg,
            ...(detailed.failure.next ? { next: detailed.failure.next } : {}),
          }))
        } else {
          console.log(chalk.red(`✗ ${msg}`))
          if (detailed.failure.next) console.log(chalk.gray(`  下一步：${detailed.failure.next}`))
        }
        process.exit(1)
      }
      // 详细读取不替调用方截断；`--max` 的语义仍在这里保留。
      const sessions = (detailed.sessions || []).slice(0, maxSessions)
      targets = sessions.map((x) => x.username).filter(Boolean)
    } else {
      const msg = '要给 --batch <序号/wxid/昵称>，或者 --all'
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'NO_TARGET', error: msg }))
      else console.log(chalk.red(msg))
      process.exit(1)
    }
    if (targets.length === 0) {
      if (opts.json) console.log(JSON.stringify({ success: true, total: 0, succeeded: 0, failed: 0, items: [] }))
      else console.log(chalk.gray('没有可导出的会话'))
      return
    }

    let from: number | undefined
    let to: number | undefined
    try {
      const range = resolveExportDateRange({
        date: opts.date, from: opts.from, to: opts.to,
        preserveDateForRichHtml: format === 'html' || format === 'md',
      })
      from = range.from
      to = range.to
    } catch (error) {
      const dateError = error instanceof DateRangeError ? error : new DateRangeError('INVALID_DATE', '导出日期无效')
      if (opts.json) console.log(JSON.stringify({ success: false, code: dateError.code, error: dateError.message }))
      else console.log(chalk.red(dateError.message))
      process.exit(1)
    }

    const items: any[] = []
    let ok = 0
    for (let i = 0; i < targets.length; i++) {
      const raw = targets[i]
      const label = `[${i + 1}/${targets.length}]`
      try {
        const resolved = await resolveTalkerQuiet(raw)
        if (!resolved.ok) {
          items.push({ talker: raw, success: false, path: null, count: null, zip: null, error: resolved.error })
          if (!opts.json) console.error(chalk.red(`${label} ✗ ${raw}: ${resolved.error}`))
          continue
        }
        const talker = resolved.talker as string
        if (!opts.json) console.error(chalk.gray(`${label} 导出 ${talker} ...`))
        const one = await runOneExport(talker, format, opts, limit, from, to)
        const success = !!one.result?.success && !one.error
        if (success) ok++
        items.push({
          talker, success,
          path: one.result?.path ?? null,
          count: one.result?.count ?? null,
          zip: one.zip ?? null,
          error: success ? null : (one.error || one.result?.error || '导出失败'),
          // A2：逐项保留覆盖回执/具体错误码，不在批量汇总里吞掉警告。
          meta: one.result?.meta ?? null,
          code: success ? null : (one.result?.code || null),
          next: success ? (one.result?.meta?.next ?? null) : (one.result?.next ?? null),
        })
        if (!opts.json) {
          if (success) {
            console.error(chalk.green(`${label} ✓ ${one.result?.count ?? 0} 条`))
            if (one.result?.meta && one.result.meta.coverage !== 'complete') {
              console.error(chalk.yellow(`${label} ⚠ 覆盖未确认：${one.result.meta.warnings.join(', ')}（已导出可读部分）`))
            }
          } else {
            console.error(chalk.red(`${label} ✗ ${one.error || one.result?.error || '失败'}`))
            if (one.result?.meta && one.result.meta.coverage !== 'complete') {
              console.error(chalk.yellow(`${label} ⚠ 覆盖未确认：${one.result.meta.warnings.join(', ')}`))
            }
          }
        }
      } catch (e: any) {
        // 失败隔离：一个会话出错不中断整批
        items.push({ talker: raw, success: false, path: null, count: null, zip: null, error: safeSubprocessError(e, '失败') })
        if (!opts.json) console.error(chalk.red(`${label} ✗ ${safeSubprocessError(e, '失败')}`))
      }
    }

    const summary = summarizeExportBatch(items, format, targets.length)
    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2))
    } else {
      console.log('')
      const pendingNote = summary.pendingCoverage > 0 ? `（其中 ${summary.pendingCoverage} 项覆盖待核）` : ''
      const failedNote = summary.failed > 0 ? `，失败 ${summary.failed}` : ''
      console.log(chalk.cyan(`批量导出完成：成功 ${summary.succeeded} / ${summary.total}${pendingNote}${failedNote}`))
      for (const it of items) {
        if (!it.success) console.log(chalk.red(`  ✗ ${it.talker}: ${it.error}`))
        else if (it.meta && it.meta.coverage && it.meta.coverage !== 'complete') {
          console.log(chalk.yellow(`  ⚠ ${it.talker}: 覆盖未确认（${(it.meta.warnings || []).join(', ')}）；已导出可读部分`))
        }
      }
    }
    if (summary.succeeded === 0) process.exit(1)
  })
}
