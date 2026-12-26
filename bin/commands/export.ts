/**
 * export 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { configService } from '../../src/services/configService.js'
import { ExportResult } from '../../src/services/exportService.js'
import { DateRangeError, resolveExportDateRange } from '../../src/utils/dateRange.js'
import { parseCliInteger } from '../cliHelpers.js'
import { resolveTalker, runOneExport } from '../cliShared.js'
import { join } from 'path'

export function registerExportCommands(program: Command): void {
  // ==================== export ====================

  /** 一次导出：媒体抽取 + 格式分派 + 可选打包。批量与单条都走它，规则只有一份。 */

  program
    .command('export <talker> <format>')
    .description('导出聊天记录 (支持 wxid / 昵称 / 备注 / 序号)')
    .option('-o, --output <dir>', '输出目录', './output')
    .option('-n, --limit <number>', '最大数量（0=全量导出）', '0')
    .option('-d, --date <YYYY-MM-DD>', '仅导出指定日期的消息（本地时间）')
    .option('--from <date>', '起始日期或 ISO 时间')
    .option('--to <date>', '结束日期或 ISO 时间')
    .option('--contract <name>', 'JSON 数据契约：raw 或 weflow-v1', 'raw')
    .option('--json', '输出机器可读的导出结果，不改变导出文件格式')
    .option('--non-interactive', '禁止交互选择；匹配不唯一时返回错误')
    .option('--full-images', '使用原图而非微信缓存缩略图（更清晰，但导出慢数倍）')
    .option('--media', 'json/txt/excel/md 导出时一并抽出图片、文档与语音原音频（SILK→WAV），落盘到 <输出>/<会话>_assets 并在导出物里给出相对路径')
    .option('--zip', '导出完成后打成一个 ZIP（只含本次产物，不含输出目录里其它会话）')
    .option('--password <pw>', '与 --zip 一起用：WinZip AES-256 加密（需要 Python 包 pyzipper）')
    .option('--incremental', '（仅 jsonl）写检查点，首次导出用；配合 --resume 续传')
    .option('--append', '（仅 jsonl）把新消息追加到已有文件末尾（无检查点、不去重；重复跑同范围会重复行）')
    .option('--resume', '（仅 jsonl）从上次 --incremental 的检查点续传（要求文件与检查点未被改动）')
    .option('--retry-media', '（仅 jsonl）用媒体清单给已有行补齐缺失的 media 字段（可配合 --media）')
    .action(async (talkerInput: string, format: string, opts) => {
      const validFormats = ['json', 'txt', 'html', 'md', 'excel', 'csv', 'jsonl']
      if (!validFormats.includes(format)) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_FORMAT', error: '导出格式无效', supported: validFormats }))
        else {
          console.log(chalk.red(`无效格式: ${format}`))
          console.log(chalk.gray(`可用: ${validFormats.join(', ')}`))
        }
        process.exit(1)
      }
      if (format !== 'jsonl' && (opts.incremental || opts.append || opts.resume || opts.retryMedia)) {
        const msg = '--incremental / --append / --resume / --retry-media 只支持 jsonl 格式'
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_OPTION', error: msg }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
      const limit = parseCliInteger(opts.limit, 'limit', 0, 1_000_000, !!opts.json)
      if (format === 'jsonl' && limit > 0 && (opts.incremental || opts.resume)) {
        const msg = '--incremental/--resume 不能与 --limit 一起用（会跳过检查点之后的中间消息）'
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_OPTION', error: msg }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
      if (format === 'jsonl' && opts.contract !== 'raw') {
        const msg = '--contract 只支持 json 格式（jsonl 每行是 raw 消息对象）'
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_OPTION', error: msg }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
      if (!configService.isConfigured()) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' }))
        else {
          console.log(chalk.red('\n❌ 还没配置'))
          console.log(chalk.gray('  运行: weflow-cli init\n'))
        }
        process.exit(1)
      }

      const talker = await resolveTalker(talkerInput, !!opts.json, opts.nonInteractive || opts.json)

      if (!opts.json) console.log(chalk.cyan(`正在导出 ${talker} 的聊天记录 (${format})...\n`))

      let result
      let from: number | undefined
      let to: number | undefined
      try {
        const range = resolveExportDateRange({
          date: opts.date,
          from: opts.from,
          to: opts.to,
          preserveDateForRichHtml: format === 'html',
        })
        from = range.from
        to = range.to
      } catch (error) {
        const dateError = error instanceof DateRangeError ? error : new DateRangeError('INVALID_DATE', '导出日期无效')
        if (opts.json) console.log(JSON.stringify({ success: false, code: dateError.code, error: dateError.message }))
        else console.log(chalk.red(dateError.message))
        process.exit(1)
      }
      if (!['raw', 'weflow-v1'].includes(opts.contract)) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_CONTRACT', error: '数据契约无效', supported: ['raw', 'weflow-v1'] }))
        else {
          console.log(chalk.red(`不支持的数据契约: ${opts.contract}`))
          console.log(chalk.gray('可用: raw, weflow-v1'))
        }
        process.exit(1)
      }
      // 图片要靠 Python 那条路匹配（缓存缩略图、资源 md5、原图那档）。`--media` 就是"先抽一次"，
      // 抽完 json/txt/excel 各自消费同一份清单 —— 匹配只跑一遍，也不会在 TS 里重写一遍。
      // 抽取那一步的媒体摘要留在这里：`--media` 的调用者（机器调用）应当能从结果里直接读到
      // "各状态多少条、报告叫什么"，而不必去翻 Python 的 stdout。
      let extracted: ExportResult | undefined
      let zipInfo: { path: string; entries: number; encrypted: boolean } | null = null
      const one = await runOneExport(talker, format, opts, limit, from, to)
      result = one.result
      zipInfo = one.zip
      if (one.error && !one.result?.success) {
        if (opts.json) {
          console.log(JSON.stringify({
            success: false,
            code: result?.code || 'EXPORT_FAILED',
            error: result?.error || one.error,
            ...(result?.meta ? { meta: result.meta } : {}),
            ...(result?.next ? { next: result.next } : {}),
          }))
        } else {
          console.log(chalk.red(`✗ ${result?.error || one.error}`))
          if (result?.meta && result.meta.coverage !== 'complete') {
            console.log(chalk.yellow(`⚠️ 覆盖未确认：${result.meta.warnings.join(', ')}`))
            if (result.meta.next) console.log(chalk.gray(`  下一步：${result.meta.next}`))
          }
        }
        process.exit(1)
      }

      if (result?.success) {
        if (opts.json) console.log(JSON.stringify({
          success: true,
          format,
          contract: format === 'json' ? opts.contract : null,
          path: result.path,
          count: result.count ?? null,
          // 媒体摘要：html/md 那条由导出自己产出（Python 的 media_json_summary），
          // json/txt/excel 的 `--media` 则由上面那次抽取产出 —— 两条都是同一份词汇。
          media: result.media ?? extracted?.media ?? null,
          ...(result.meta ? { meta: result.meta } : {}),
          ...(format === 'jsonl' ? {
            jsonl: {
              appended: result.appended ?? result.count ?? null,
              total: result.total ?? null,
              fileSha256: result.fileSha256 ?? null,
              retryMediaUpdated: result.retryMediaUpdated ?? 0,
            },
          } : {}),
          ...(zipInfo ? { zip: zipInfo } : {}),
        }, null, 2))
        else {
          console.log(chalk.green(`✓ 导出成功: ${result.path}`))
          if (result.meta && result.meta.coverage !== 'complete') {
            console.log(chalk.yellow(`⚠️ 覆盖未确认：${result.meta.warnings.join(', ')}；已导出可读部分，缺口无法判断`))
            if (result.meta.next) console.log(chalk.gray(`  下一步：${result.meta.next}`))
          }
          if (zipInfo) {
            console.log(chalk.green(`✓ 已打包: ${zipInfo.path}（${zipInfo.entries} 个条目${zipInfo.encrypted ? '，AES-256 加密' : ''}）`))
          }
        }
      } else {
        if (opts.json) {
          console.log(JSON.stringify({
            success: false,
            code: result?.code || 'EXPORT_FAILED',
            error: result?.error || '导出失败',
            ...(result?.meta ? { meta: result.meta } : {}),
            ...(result?.next ? { next: result.next } : {}),
          }))
        } else {
          console.log(chalk.red(`✗ 导出失败: ${result?.error}`))
          if (result?.meta && result.meta.coverage !== 'complete') {
            console.log(chalk.yellow(`⚠️ 覆盖未确认：${result.meta.warnings.join(', ')}`))
          }
        }
        process.exit(1)
      }
    })

  /**
   * 批量导出用的会话解析：**绝不 `process.exit`**。
   *
   * `resolveTalker` 在失败/歧义时直接退出进程——单条命令里合理，批量里会让整批
   * 死在一个拼错的名字上。这里返回 `{ok, talker, error}`，由调用方决定怎么记。
   */
}
