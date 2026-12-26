/**
 * send 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { chatService } from '../../src/services/chatService.js'
import { configService } from '../../src/services/configService.js'
import { authorizeOutbound, parseOutboundPolicy, performOutbound } from '../../src/services/outboundSend.js'
import { MAX_TEXT_LENGTH, whitelistService } from '../../src/services/whitelistService.js'
import { resolveTalker } from '../cliShared.js'
import { statSync } from 'fs'
import { basename } from 'path'

export function registerSendCommands(program: Command): void {
  // ==================== send ====================
  program
    .command('send <target> <message>')
    .description('发送文本消息给指定联系人（Bot 会话用 xxx@im.wechat；需先 login-wechat 且对方已发过消息）')
    .option('--image <path>', '发图片')
    .option('--file <path>', '发文件')
    .option('--dry-run', '仅预览不实际发送')
    .option('--yes', '确认实际发送')
    .option('--json', '输出 JSON 格式；实际发送仍需 --yes')
    .option('--rate-window <ms>', '速率窗口毫秒', '60000')
    .option('--rate-max <n>', '窗口内最大发送条数', '10')
    .action(async (target: string, message: string, opts) => {
      if (opts.image && opts.file) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'CONFLICTING_MEDIA', error: '--image 与 --file 不能同时使用' }))
        else console.log(chalk.red('--image 与 --file 不能同时使用'))
        process.exit(1)
      }

      // Resolve target
      let wxid: string
      try {
        wxid = await resolveTalker(target, !!opts.json, !!opts.json)
      } catch (e: any) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'TALKER_RESOLUTION_FAILED', error: e.message }))
        else console.log(chalk.red(`${e.message}`))
        process.exit(1)
      }

      // 解析 displayName 用于二次确认 (优先用名单里存的)
      let displayName = whitelistService.lookupName(wxid)
      if (displayName === wxid) {
        try {
          const sessions = await chatService.listSessions(undefined, 200)
          const match = sessions.find(s => s.username === wxid)
          if (match?.displayName) displayName = match.displayName
        } catch {}
      }

      // 类型与预览
      const kind: 'text' | 'image' | 'file' = opts.image ? 'image' : opts.file ? 'file' : 'text'
      let preview = message.slice(0, 80) + (message.length > 80 ? '...' : '')
      if (kind !== 'text') {
        const mediaPath = String(opts.image || opts.file)
        try {
          const mediaStat = statSync(mediaPath)
          if (!mediaStat.isFile() || mediaStat.size === 0) throw new Error('invalid media')
          preview = `[${kind}] ${basename(mediaPath)} (${mediaStat.size} bytes)`
        } catch {
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_MEDIA_FILE', kind }))
          else console.log(chalk.red('媒体路径必须指向可读取的非空文件'))
          process.exit(1)
        }
      }

      // 文本长度限制 (仅文本)
      if (kind === 'text' && message.length > MAX_TEXT_LENGTH) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'MESSAGE_TOO_LONG', error: `文本上限为 ${MAX_TEXT_LENGTH} 字符` }))
        else {
          console.log(chalk.red(`\n❌ 文本过长 (${message.length} 字符), 上限 ${MAX_TEXT_LENGTH}`))
          console.log(chalk.gray('  过长内容请拆分多条或使用 --file 发送文件\n'))
        }
        whitelistService.auditSend({
          timestamp: Date.now(), action: 'send', targetWxid: wxid, targetName: displayName,
          kind, success: false, preview, error: `text too long (${message.length})`,
        })
        process.exit(1)
      }

      // 三道闸（黑名单 → 白名单 → 限速）与"每次尝试都写审计"在 `src/services/outboundSend.ts`
      // 里**只有一份**，因为 2026-10-01 起有了第二条发送路（`draft --pick N --send`，见 D-063）。
      // 两份写同一件事，分叉的后果具体是"某一条路绕过了白名单"。
      const policy = parseOutboundPolicy(Number(opts.rateWindow), Number(opts.rateMax))
      if ('code' in policy) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: policy.code, error: policy.error }))
        else console.log(chalk.red('速率参数无效：rate-window 必须为 1000-3600000，rate-max 必须为 1-100'))
        process.exit(1)
      }
      const attempt = {
        wxid, displayName, kind, preview, text: message,
        mediaPath: kind === 'text' ? undefined : String(opts.image || opts.file),
      }
      const decision = authorizeOutbound(attempt, policy)
      if (!decision.ok) {
        const { refusal } = decision
        if (opts.json) {
          console.log(JSON.stringify({
            success: false, code: refusal.code, error: refusal.error,
            ...(refusal.code === 'TARGET_BLOCKED' || refusal.code === 'TARGET_NOT_ALLOWED'
              ? { target: { wxid, displayName } } : {}),
            ...(refusal.rateLimit ? { rateLimit: refusal.rateLimit } : {}),
          }))
        } else if (refusal.code === 'TARGET_BLOCKED') {
          console.log(chalk.red('\n❌ 目标在黑名单中，绝对禁止发送'))
          console.log(chalk.gray(`  wxid: ${wxid}`))
          console.log(chalk.gray(`  解除: weflow-cli blacklist rm ${wxid}\n`))
        } else if (refusal.code === 'TARGET_NOT_ALLOWED') {
          console.log(chalk.red('\n❌ 目标不在白名单中，拒绝发送'))
          console.log(chalk.gray(`  先运行: weflow-cli whitelist add ${target}`))
          console.log(chalk.gray(`  查看名单: weflow-cli whitelist\n`))
        } else {
          const rate = refusal.rateLimit!
          console.log(chalk.red(`\n❌ 触发速率限制: 最近 ${rate.windowMs / 1000}s 内已发送 ${rate.count} 条 (上限 ${rate.max})`))
          console.log(chalk.gray('  请稍后再试, 或调整 --rate-window / --rate-max\n'))
        }
        process.exit(1)
      }
      const rate = decision.rate

      // 二次确认 — 同时显示 wxid + displayName + 消息预览
      const actionPreview = {
        action: 'send',
        target: { wxid, displayName },
        kind,
        preview,
        rateLimit: { count: rate.count, max: rate.max, windowMs: rate.windowMs },
      }
      if (!opts.json) {
        console.log(chalk.cyan('\n⚠️  即将发送:'))
        console.log(chalk.white(`  目标: ${displayName}`))
        console.log(chalk.gray(`  wxid: ${wxid}`))
        console.log(chalk.gray(`  类型: ${kind}`))
        console.log(chalk.gray(`  预览: ${preview}`))
        console.log(chalk.gray(`  速率: ${rate.count}/${rate.max} (窗口 ${rate.windowMs / 1000}s)\n`))
      }

      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...actionPreview }))
        else console.log(chalk.yellow('⚠️  --dry-run 模式, 不实际发送'))
        return
      }

      if (opts.json && !opts.yes) {
        console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认发送', ...actionPreview }))
        process.exit(1)
      }

      if (!opts.yes) {
        const { confirm } = await prompt([{
          type: 'confirm',
          name: 'confirm',
          message: `确认发送给 ${chalk.cyan(displayName)} (${wxid})？`,
          default: false,
        }])
        if (!confirm) {
          console.log(chalk.gray('已取消'))
          return
        }
      }

      // Login check
      const token = configService.get('wechatOcToken')
      if (!token) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'MESSAGE_CHANNEL_NOT_LOGGED_IN', error: '消息通道未登录' }))
        else {
          console.log(chalk.red('\n❌ 未登录消息通道'))
          console.log(chalk.gray('  先运行: weflow-cli login-wechat\n'))
        }
        process.exit(1)
      }

      // 真的发 + 按结果写审计，都在共享模块里（与 `draft --send` 同一份）
      const { success, error: errorMsg } = await performOutbound(attempt)

      if (success) {
        if (opts.json) console.log(JSON.stringify({ success: true, ...actionPreview }))
        else console.log(chalk.green('✓ 发送成功'))
      } else {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'SEND_FAILED', error: errorMsg, ...actionPreview }))
        else console.log(chalk.red(`✗ 发送失败 — ${errorMsg}`))
        if (opts.json) process.exit(1)
      }
    })
}
