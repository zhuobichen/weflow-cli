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
import { parseCliInteger } from '../cliHelpers.js'
import { resolveTalker } from '../cliShared.js'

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

      const detailed = start !== undefined || end !== undefined
        ? { messages: (await chatService.getMessagesInRange(talker, limit + offset, start, end)).slice(offset, offset + limit) }
        : await chatService.getMessagesDetailed(talker, limit, offset)
      const messages = detailed.messages

      if (messages.length === 0) {
        // 读失败优先于"没有消息"：这两件事以前都显示"未找到消息"，而前者需要用户去做别的事。
        if (detailed.failure) {
          if (opts.json) {
            console.log(JSON.stringify(
              { success: false, code: 'READ_FAILED', talker, failure: detailed.failure, messages: [] }, null, 2))
          } else {
            console.error(chalk.red(`\n✗ ${detailed.failure.message}\n`))
            console.error(chalk.yellow(`  下一步：${detailed.failure.next}\n`))
            if (detailed.failure.detail) console.error(chalk.gray(`  原始错误：${detailed.failure.detail}\n`))
          }
          process.exit(1)
          return
        }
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
          console.log(JSON.stringify({ success: true, talker, messages: [], ...(note ? { note } : {}) }))
          return
        }
        console.log(chalk.gray('未找到消息'))
        if (note) console.log(chalk.yellow(note))
        return
      }

      if (opts.json) {
        console.log(JSON.stringify({ success: true, talker, messages }, null, 2))
        return
      }
      console.log(chalk.cyan(`消息记录 - ${talker} (${messages.length} 条):\n`))

      for (const m of messages) {
        const time = new Date(m.createTime * 1000).toLocaleString('zh-CN')
        const senderName = m.isSend ? chalk.green('我') : chalk.blue((m as any).senderDisplay || m.senderUsername || talker)
        const content = (m.parsedContent || m.rawContent || '').replace(/\n/g, ' ').slice(0, 80)
        console.log(chalk.gray(`[${time}]`) + ` ${senderName}: ${content}`)
      }
    })
}
