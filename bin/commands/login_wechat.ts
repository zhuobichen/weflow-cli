/**
 * login_wechat 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { configService } from '../../src/services/configService.js'
import { WechatMessageService } from '../../src/services/wechatMessageService.js'

export function registerLoginWechatCommands(program: Command): void {
  // ==================== login-wechat ====================
  program
    .command('login-wechat')
    .description('微信扫码登录，获取消息收发权限')
    .option('--base-url <url>', 'ilink 服务地址')
    .option('--dry-run', '仅预览，不请求二维码或修改登录状态')
    .option('--yes', '确认启动人工扫码登录流程')
    .option('--json', '输出机器可读预览；实际登录必须在交互终端执行')
    .action(async (opts) => {
      const token = configService.get('wechatOcToken')
      const preview = {
        success: true,
        dryRun: true,
        action: 'wechat-channel.login',
        interactiveRequired: true,
        replacesExistingSession: !!token,
      }
      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify(preview))
        else console.log(chalk.cyan(`登录预览：需要人工扫码${token ? '，成功后将替换现有消息通道登录' : ''}`))
        return
      }
      if (opts.json) {
        console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'INTERACTIVE_REQUIRED' }))
        process.exit(1)
      }
      if (!opts.yes) {
        // stdin 不是终端时（管道、计划任务、会话里的 `!` 前缀执行）inquirer 会抛 ExitPromptError——
        // 屏幕上是一条堆栈而不是一句话。这里把它变成解释：扫码登录必须在真实终端里跑。
        // 与守护进程那条 `--yes` 是同一类毛病：交互确认被塞进一个没人能回答的 stdin。
        let confirmed = false
        try {
          const answer = await prompt([{
            type: 'confirm',
            name: 'confirmed',
            message: token ? '已有登录状态，确认启动重新登录吗？' : '确认启动人工扫码登录吗？',
            default: false,
          }])
          confirmed = !!answer.confirmed
        } catch (error: any) {
          if (error?.name === 'ExitPromptError' || /force closed the prompt/.test(String(error?.message))) {
            console.log(chalk.yellow('当前环境没有可交互的终端。扫码登录必须在真实终端窗口里执行，'))
            console.log(chalk.yellow('或者加 --yes 跳过这个确认（扫码那一步仍然要人来做）。'))
            process.exit(1)
          }
          throw error
        }
        if (!confirmed) {
          console.log(chalk.gray(token ? '保持当前登录状态' : '已取消'))
          return
        }
      }

      console.log(chalk.cyan('正在获取登录二维码...\n'))
      const service = new WechatMessageService({ baseUrl: opts.baseUrl })

      try {
        const { qrcodeContent } = await service.startLogin()
        console.log(chalk.green('请用微信扫描以下二维码:\n'))

        // Print QR in terminal
        try {
          const QRCode = (await import('qrcode-terminal')).default
          QRCode.generate(qrcodeContent, { small: true })
        } catch {
          console.log(chalk.yellow('(终端二维码显示失败，请安装: npm install qrcode-terminal)'))
        }

        console.log(chalk.cyan('\n等待扫码 (约2分钟有效)...'))
        const session = await service.waitForLogin()

        if (session.status === 'confirmed') {
          console.log(chalk.green('\n✓ 登录成功!'))
          console.log(chalk.gray('  消息通道登录状态已安全保存'))
          // 助手的白名单为空时**拒绝所有人**：登录完对着自己的机器人说话，什么都不会回来。
          // 所以这里必须说清"下一步该干什么"。
          // 只打在人看的这条路上——`--json` 那条路照旧不返回账号标识。
          console.log('')
          console.log(chalk.cyan('  助手默认拒绝所有人（白名单为空）。'))
          // 这里**不**替用户写白名单：登录响应给的是 ilink_user_id，而白名单要的是入站消息里
          // 那个 from_user_id（文档里写成 <@im.wechat ID>），两者是不是同一个值**没有被验证过**
          // ——猜错的后果是"白名单非空、看着配好了、却仍然拒你"。真值在第一条被拒的消息里，
          // 所以让它自己现形（见 assistant log 的 [首次配置] 那行）。
          console.log(chalk.gray('  启用方式：先 assistant start，从你的微信给机器人发一条消息，'))
          console.log(chalk.gray('  日志里会出现一行 ' + chalk.cyan('[首次配置]')
            + chalk.gray(' 带着你自己的发送者 ID 和该执行的命令。')))
          console.log(chalk.gray('  只想先看它「本来会怎么答」而不改行为：')
            + chalk.cyan('weflow-cli config set assistantFastRoute log'))
        } else {
          console.log(chalk.red(`\n✗ 登录失败: ${session.error || '超时'}`))
        }
      } catch (e: any) {
        console.log(chalk.red(`\n✗ 登录失败: ${e.message}`))
      }
    })
}
