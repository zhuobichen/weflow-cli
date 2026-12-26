/**
 * logout_wechat 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { configService } from '../../src/services/configService.js'

export function registerLogoutWechatCommands(program: Command): void {
  // ==================== logout-wechat ====================
  program
    .command('logout-wechat')
    .description('退出微信消息通道登录')
    .option('--dry-run', '仅预览，不清除登录状态')
    .option('--yes', '确认退出并清除消息通道状态')
    .option('--json', '输出机器可读结果')
    .action(async (opts) => {
      const loggedIn = !!configService.get('wechatOcToken')
      const preview = {
        success: true,
        dryRun: true,
        action: 'wechat-channel.logout',
        loggedIn,
        clearsContextTokens: true,
      }
      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify(preview))
        else console.log(chalk.cyan(`登出预览：${loggedIn ? '将清除消息通道登录和会话令牌' : '当前未登录，执行后状态不变'}`))
        return
      }
      if (!opts.yes) {
        if (opts.json) {
          console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'CONFIRMATION_REQUIRED' }))
          process.exit(1)
        }
        const { confirmed } = await prompt([{
          type: 'confirm',
          name: 'confirmed',
          message: '确认退出消息通道并清除本地会话令牌？',
          default: false,
        }])
        if (!confirmed) {
          console.log(chalk.gray('已取消'))
          return
        }
      }
      configService.set('wechatOcToken', '')
      configService.set('wechatOcAccountId', '')
      configService.set('wechatOcSyncBuf', '')
      // 登出后历史 context_token 失效, 一并清空
      configService.setContextTokens({})
      if (opts.json) console.log(JSON.stringify({ success: true, action: 'wechat-channel.logout', changed: loggedIn }))
      else console.log(chalk.green('✓ 已退出登录'))
    })
}
