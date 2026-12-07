/**
 * sessions 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { chatService } from '../../src/services/chatService.js'
import { configService } from '../../src/services/configService.js'
import { parseCliInteger } from '../cliHelpers.js'

export function registerSessionsCommands(program: Command): void {
  // ==================== sessions ====================
  program
    .command('sessions')
    .description('查看会话列表')
    .option('-k, --keyword <keyword>', '搜索关键词')
    .option('-n, --limit <number>', '最大数量', '30')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 1000, !!opts.json)
      if (!configService.isConfigured()) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
        {
          const { unconfiguredHint } = await import('../../src/utils/unconfiguredHint.js')
          console.log(chalk.red(unconfiguredHint()))
        }
        process.exit(1)
      }

      // 用 `listSessionsDetailed` 而不是 `listSessions`：后者失败时返回 []，调用方分不清
      // 「读取没成功」和「确实没有会话」。issue #16 的现场就是踩在这上面——报错只在
      // 日志深处（SQLITE_NOTADB 26），用户看到的是"空"。
      const detailed = await chatService.listSessionsDetailed(opts.keyword, limit)
      const sessions = detailed.sessions
      if (sessions.length === 0) {
        if (opts.json) {
          // 失败时不再谎报 success:true —— 这正是 issue #16 建议的那条。
          console.log(JSON.stringify(detailed.failure
            ? { success: false, code: 'READ_FAILED', failure: detailed.failure, sessions: [] }
            : { success: true, sessions: [] }, null, 2))
          // JSON 模式也要有非 0 退出码：脚本用 `success` 判断是它的事，
          // 但 shell 层面 `if weflow-cli sessions --json` 同样应当能看出失败。
          if (detailed.failure) process.exit(1)
          return
        }
        if (detailed.failure) {
          // 有确切失败原因时，直接说清楚，而不是让用户去猜"是不是没会话"。
          console.error(chalk.red(`
  ✗ ${detailed.failure.message}
  `))
          console.error(chalk.yellow(`  下一步：${detailed.failure.next}
  `))
          if (detailed.failure.detail) console.error(chalk.gray(`  原始错误：${detailed.failure.detail}
  `))
          process.exit(1)
          return
        }
        console.log(chalk.gray('未找到会话'))
        // "0 条"有两种完全不同的原因：真的没有会话，和**初始化/密钥坏了读不出来**。
        // 后者以前只显示这一句，用户就去猜"是不是我微信坏了 / 版本太新"（issue #3/#9/#10 的老路：
        // 同一个根因被描述成三种现象）。给一条能立刻分清的动作，比让他猜有用。
        console.log(chalk.yellow('\n如果微信里明明有聊天记录，那多半是读取这一步没成功。运行这条看结论：'))
        console.log(chalk.cyan('  weflow-cli check --report'))
        console.log(chalk.gray('  它会指出卡在哪一步（Python / sqlcipher3 / 密钥 / 数据目录），那段文字可直接复制给 AI 或贴到 issue。'))
        return
      }

      if (opts.json) {
        console.log(JSON.stringify({ success: true, sessions }, null, 2))
        return
      }
      console.log(chalk.cyan(`会话列表 (${sessions.length} 条):\n`))
      console.log(chalk.gray('序号  会话ID                昵称            最后消息'))
      console.log(chalk.gray('─'.repeat(70)))

      for (let i = 0; i < sessions.length; i++) {
        const s = sessions[i]
        const num = String(i + 1).padStart(3)
        const id = (s.username || '').padEnd(20)
        const name = (s.displayName || '').slice(0, 12).padEnd(12)
        const summary = (s.summary || '').slice(0, 30)
        console.log(`${num}  ${id} ${name} ${summary}`)
      }
    })
}
