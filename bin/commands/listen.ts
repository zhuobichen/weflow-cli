/**
 * listen 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { configService } from '../../src/services/configService.js'
import { WechatMessageService } from '../../src/services/wechatMessageService.js'
import { whitelistService } from '../../src/services/whitelistService.js'

export function registerListenCommands(program: Command): void {
  // ==================== listen ====================
  program
    .command('listen')
    .description('监听微信消息 (Ctrl+C 退出)')
    .option('--target <wxid>', '只显示指定用户的消息')
    .option('--dry-run', '仅预览，不连接消息通道或输出消息')
    .option('--yes', '确认启动人工前台监听')
    .option('--json', '输出机器可读预览；实际监听必须在交互终端执行')
    .action(async (opts) => {
      const preview = {
        success: true,
        dryRun: true,
        action: 'wechat-channel.listen',
        interactiveRequired: true,
        outputsMessageContent: true,
        targetRestricted: !!opts.target,
      }
      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify(preview))
        else console.log(chalk.cyan('监听预览：将前台持续接收并显示白名单消息，需 Ctrl+C 退出'))
        return
      }
      if (opts.json) {
        console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'INTERACTIVE_REQUIRED' }))
        process.exit(1)
      }
      if (!opts.yes) {
        const { confirmed } = await prompt([{
          type: 'confirm',
          name: 'confirmed',
          message: '确认在当前终端持续监听并显示白名单消息？',
          default: false,
        }])
        if (!confirmed) {
          console.log(chalk.gray('已取消'))
          return
        }
      }
      const token = configService.get('wechatOcToken')
      if (!token) {
        console.log(chalk.red('\n❌ 未登录消息通道'))
        console.log(chalk.gray('  先运行: weflow-cli login-wechat\n'))
        process.exit(1)
      }

      // Whitelist must be non-empty before listening
      const wl = whitelistService.getList()
      if (wl.length === 0) {
        console.log(chalk.red('\n❌ 白名单为空，拒绝监听'))
        console.log(chalk.gray('  为了防止收到非预期消息，必须先配置白名单'))
        console.log(chalk.gray('  运行: weflow-cli whitelist add <昵称>\n'))
        process.exit(1)
      }
      console.log(chalk.gray(`当前白名单: ${wl.length} 项`))
      const bl = whitelistService.getBlacklist()
      if (bl.length > 0) {
        console.log(chalk.gray(`当前黑名单: ${bl.length} 项 (绝对拦截)`))
      }

      const service = new WechatMessageService({ token })
      console.log(chalk.cyan('\n开始监听消息... (Ctrl+C 退出)\n'))

      service.onMessage((msg) => {
        // Whitelist filter (strict)
        if (!whitelistService.isAllowed(msg.fromUserId)) {
          return
        }
        // Target filter
        if (opts.target && msg.fromUserId !== opts.target) {
          return
        }

        const time = new Date(msg.timestampMs).toLocaleString('zh-CN')
        const kind = msg.messageKind !== 'text' ? ` [${msg.messageKind}]` : ''
        console.log(chalk.gray(`[${time}]`) + ` ${chalk.blue(msg.senderNickname || '未知发送者')}:${kind} ${msg.messageStr}`)
      })

      // Graceful shutdown：Linux 上 systemd/`kill` 用 SIGTERM，Ctrl+C 才是 SIGINT，
      // 两个都要处理，否则被 systemctl stop 时既没日志也不清理。
      for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        process.on(sig, async () => {
          console.log(chalk.gray(`\n收到 ${sig}，正在停止监听...`))
          await service.stop()
          process.exit(0)
        })
      }

      await service.startPolling()
    })
}
