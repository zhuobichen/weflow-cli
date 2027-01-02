/**
 * messages 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { chatService } from '../../src/services/chatService.js'
import { configService } from '../../src/services/configService.js'
import { emptyMessagesNote, looksLikeTalkerId } from '../../src/services/messageQuery.js'
import { pageHint, windowHint } from '../nextHints.js'
import { buildReadMeta } from '../../src/services/readCoverage.js'
import { parseCliInteger } from '../cliHelpers.js'
import { resolveTalker } from '../cliShared.js'
import {
  collectNewMessages, NewMessagesError, NEW_MESSAGES_LIMIT_MAX, NEW_MESSAGES_SESSIONS_MAX,
} from '../../src/services/newMessagesService.js'
import { resolveSince } from '../../src/utils/dateRange.js'

export function registerMessagesCommands(program: Command): void {
  // ==================== messages ====================
  program
    .command('messages <talker>')
    .description('查看指定会话的消息 (支持 wxid / 昵称 / 备注 / 序号)')
    .option('-n, --limit <number>', '最大数量', '50')
    .option('-o, --offset <number>', '偏移量', '0')
    .option('-s, --start <timestamp>', '开始时间戳')
    .option('-e, --end <timestamp>', '结束时间戳')
    .option('--json', '输出 JSON 格式')
    .option('--non-interactive', '禁止交互选择；匹配不唯一时返回错误')
    .action(async (talkerInput: string, opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 5000, !!opts.json)
      const offset = parseCliInteger(opts.offset, 'offset', 0, 1_000_000, !!opts.json)
      const start = opts.start === undefined ? undefined : parseCliInteger(opts.start, 'start', 0, Number.MAX_SAFE_INTEGER, !!opts.json)
      const end = opts.end === undefined ? undefined : parseCliInteger(opts.end, 'end', 0, Number.MAX_SAFE_INTEGER, !!opts.json)
      if (start !== undefined && end !== undefined && start > end) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field: 'start', error: 'start 不能晚于 end' }))
        else console.log(chalk.red('start 不能晚于 end'))
        process.exit(1)
      }
      if (!configService.isConfigured()) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
        console.log(chalk.red('\n❌ 还没配置'))
        console.log(chalk.gray('  运行: weflow-cli init\n'))
        process.exit(1)
      }

      const talker = await resolveTalker(talkerInput, opts.json, opts.nonInteractive || opts.json)

      const rangeMode = start !== undefined || end !== undefined
      const detailed = rangeMode
        ? await chatService.getMessagesInRangeDetailed(talker, limit + offset, start, end)
        : await chatService.getMessagesDetailed(talker, limit, offset)
      // `--offset` slices the range read exactly as before; pagination is
      // reported on the returned page, not on the internal read.
      const messages = rangeMode
        ? detailed.messages.slice(offset, offset + limit)
        : detailed.messages
      const pagination = rangeMode
        ? { limit, offset, returned: messages.length,
            mayHaveMore: detailed.pagination?.mayHaveMore === true }
        : (detailed.pagination ?? { limit, offset, returned: messages.length,
            mayHaveMore: limit > 0 && messages.length >= limit })
      const meta = buildReadMeta({
        shards: detailed.shards,
        pagination,
        failure: !!detailed.failure,
        truncatedEarly: rangeMode ? detailed.truncatedEarly === true : false,
      })

      // 读失败优先于"没有消息"：这两件事以前都显示"未找到消息"，而前者需要用户去做别的事。
      // 范围读取在中途失败时可能已有前面几页的消息：仍保留可读数，但必须非零退出、
      // 明确 READ_FAILED，且 meta 为 partial（不能 success+complete）。
      if (detailed.failure) {
        if (opts.json) {
          console.log(JSON.stringify({
            success: false, code: 'READ_FAILED', talker,
            failure: detailed.failure, messages, meta,
          }, null, 2))
        } else {
          console.error(chalk.red(`\n✗ ${detailed.failure.message}\n`))
          console.error(chalk.yellow(`  下一步：${detailed.failure.next}\n`))
          if (detailed.failure.detail) console.error(chalk.gray(`  原始错误：${detailed.failure.detail}\n`))
          if (messages.length) {
            console.log(chalk.yellow(`已读取 ${messages.length} 条可读消息，但覆盖不完整（${meta.warnings.join(', ')}）；未读部分无法判断。\n`))
            for (const m of messages) {
              const time = new Date(m.createTime * 1000).toLocaleString('zh-CN')
              const senderName = m.isSend ? chalk.green('我') : chalk.blue((m as any).senderDisplay || m.senderUsername || talker)
              const content = (m.parsedContent || m.rawContent || '').replace(/\n/g, ' ').slice(0, 80)
              console.log(chalk.gray(`[${time}]`) + ` ${senderName}: ${content}`)
            }
          }
        }
        process.exit(1)
        return
      }

      if (messages.length === 0) {
        // 拼错的 ID 会被 resolveTalker 原样放行 ⇒ 取不到消息。这里补一句话把两种情况分开，
        // 但**不改退出码、也不改 success**（"没有消息"不是错误，脚本与 MCP 依赖这一点）。
        let note = ''
        if (looksLikeTalkerId(talkerInput)) {
          const [sessions, contacts] = await Promise.all([
            chatService.listSessions(talkerInput, 5),
            chatService.listContacts(talkerInput, 5),
          ])
          note = emptyMessagesNote(talkerInput, {
            sessionUsernames: sessions.map(s => s.username),
            contactUsernames: contacts.map(c => c.username),
          })
        }
        if (opts.json) {
          console.log(JSON.stringify({
            success: true, talker, messages: [], meta, ...(note ? { note } : {}),
          }))
          return
        }
        console.log(chalk.gray('未找到消息'))
        if (meta.coverage !== 'complete') {
          console.log(chalk.yellow(`⚠️ 覆盖未确认：${meta.warnings.join(', ')}（已读取 0 条；未读分片里是否还有消息无法判断）`))
          if (meta.next) console.log(chalk.gray(`  下一步：${meta.next}`))
        }
        if (note) console.log(chalk.yellow(note))
        return
      }

      if (opts.json) {
        console.log(JSON.stringify({ success: true, talker, messages, meta }, null, 2))
        return
      }
      console.log(chalk.cyan(`消息记录 - ${talker} (${messages.length} 条):\n`))
      if (meta.coverage !== 'complete') {
        console.log(chalk.yellow(`⚠️ 覆盖未确认：${meta.warnings.join(', ')}；已读取 ${messages.length} 条，但缺少的部分无法判断`))
        if (meta.next) console.log(chalk.gray(`  下一步：${meta.next}`))
        console.log('')
      }

      for (const m of messages) {
        const time = new Date(m.createTime * 1000).toLocaleString('zh-CN')
        const senderName = m.isSend ? chalk.green('我') : chalk.blue((m as any).senderDisplay || m.senderUsername || talker)
        const content = (m.parsedContent || m.rawContent || '').replace(/\n/g, ' ').slice(0, 80)
        console.log(chalk.gray(`[${time}]`) + ` ${senderName}: ${content}`)
      }
      const hint = pageHint({ tty: !!process.stdout.isTTY, json: !!opts.json, existingHint: !!meta.next }, meta)
      if (hint) console.log(chalk.gray(`  下一步  ${hint}`))
    })

  // ==================== new-messages ====================
  program
    .command('new-messages')
    .description('按时间窗跨会话取新消息（本地只读；带可续传 cursor；--watch 持续轮询）')
    .option('--since <time>', '起点：相对写法 30m/1h/24h/7d 或 YYYY-MM-DD（默认 1h）', '1h')
    .option('--talker <name>', '只看一个会话（wxid / 昵称 / 备注；非交互解析）')
    .option('--limit <number>', '最多返回几条（1-500，默认 50）', '50')
    .option('--sessions <number>', '最多扫多少会话（1-1000，默认 200）', '200')
    .option('--interval <seconds>', '配合 --watch：轮询间隔秒数（1-300，默认 5）', '5')
    .option('--watch', '持续轮询：只输出新消息（--json 时每行一条 JSON / JSONL）')
    .option('--json', '输出 JSON（非 watch 模式为单个对象；watch 模式每行一条消息）')
    .action(async (opts) => {
      let since: number
      try {
        const parsed = resolveSince(opts.since)
        if (parsed === undefined) throw new Error('since 无法解析')
        since = parsed
      } catch (error) {
        const msg = `--since 无法解析（例：30m / 1h / 24h / 7d / YYYY-MM-DD）：${error instanceof Error ? error.message : String(error)}`
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field: 'since', error: msg }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
      const limit = parseCliInteger(opts.limit, 'limit', 1, NEW_MESSAGES_LIMIT_MAX, !!opts.json)
      const sessionsLimit = parseCliInteger(opts.sessions, 'sessions', 1, NEW_MESSAGES_SESSIONS_MAX, !!opts.json)
      const interval = parseCliInteger(opts.interval, 'interval', 1, 300, !!opts.json)
      if (!configService.isConfigured()) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
        console.log(chalk.red('\n❌ 还没配置\n  运行: weflow-cli init\n'))
        process.exit(1)
      }
      let talker: string | undefined
      if (opts.talker) talker = await resolveTalker(opts.talker, !!opts.json, true)
      let cursor = { since, boundary: [] as string[] }
      let stopped = false
      const stop = () => { stopped = true }
      process.once('SIGINT', stop)
      try {
        do {
          const result = await collectNewMessages({ since: cursor.since, boundary: cursor.boundary, talker, limit, sessionsLimit })
          cursor = result.cursor
          if (opts.watch) {
            for (const item of result.messages) {
              if (opts.json) console.log(JSON.stringify(item))
              else console.log(`${new Date(item.time * 1000).toLocaleString('zh-CN')} ${item.contact}: ${item.text.replace(/\n/g, ' ')}`)
            }
            if (stopped) break
            await new Promise(resolve => setTimeout(resolve, interval * 1000))
          } else {
            if (opts.json) console.log(JSON.stringify(result, null, 2))
            else {
              const view = { tty: !!process.stdout.isTTY, json: !!opts.json, streaming: !!opts.watch }
              const cov = result.coverage
              if (view.tty) {
                const notes = [cov.sessionsLimitReached ? '会话列表达到上限' : '', cov.limitReached ? '消息未列完' : ''].filter(Boolean)
                const scope = talker ? '指定会话' : `检查 ${cov.sessionsScanned} 个会话，候选 ${cov.sessionsMatched} 个`
                console.log([`时间窗内返回 ${result.count} 条`, scope, ...notes].join(' · '))
              } else if (!result.messages.length) console.log('本次扫描未返回新消息')
              for (const item of result.messages) {
                console.log(chalk.gray(`[${new Date(item.time * 1000).toLocaleString('zh-CN')}]`) + ` ${item.contact}: ${item.text.replace(/\n/g, ' ').slice(0, 120)}`)
              }
              const hint = windowHint(view, cov, sessionsLimit, limit)
              if (hint) console.log(chalk.gray(`  下一步  ${hint}`))
            }
            break
          }
        } while (!stopped)
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        // B2/C5：真实读取失败/游标溢出不能伪装成"没有新消息"；沿用既有错误形状，
        // 溢出单独给出可识别 code（JSON 一行，不混文案帧）。
        const code = error instanceof NewMessagesError
          ? (error.code === 'BOUNDARY_OVERFLOW' ? 'BOUNDARY_OVERFLOW'
            : error.code === 'READ_INCOMPLETE' ? 'NEW_MESSAGES_INCOMPLETE' : 'NEW_MESSAGES_FAILED')
          : 'NEW_MESSAGES_FAILED'
        const next = error instanceof NewMessagesError ? error.failure?.next : undefined
        const meta = error instanceof NewMessagesError ? error.meta : undefined
        if (opts.json) {
          console.log(JSON.stringify({
            success: false, code, error: msg.slice(0, 240), ...(next ? { next } : {}),
            ...(meta ? { meta } : {}),
          }))
        } else {
          console.log(chalk.red(`获取新消息失败：${msg.slice(0, 240)}`))
          if (next) console.log(chalk.yellow(`  下一步：${next}`))
        }
        process.exitCode = 1
      } finally {
        process.removeListener('SIGINT', stop)
      }
    })
}
