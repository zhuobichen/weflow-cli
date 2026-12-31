/**
 * blacklist 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { resolveListTarget } from '../cliShared.js'
import { whitelistService } from '../../src/services/whitelistService.js'

export function registerBlacklistCommands(program: Command): void {
// ==================== blacklist ====================
const blacklistCmd = program
  .command('blacklist')
  .description('黑名单管理 (绝对禁止收发, 优先级高于白名单; 不传参数显示列表)')

blacklistCmd
  .action(() => {
    const entries = whitelistService.getBlacklistEntries()
    if (entries.length === 0) {
      console.log(chalk.gray('黑名单为空'))
      console.log(chalk.gray('使用 weflow-cli blacklist add <昵称/wxid> 添加'))
      return
    }
    console.log(chalk.red(`黑名单 (${entries.length}):\n`))
    console.log(chalk.gray('序号  wxid                          昵称              添加时间'))
    console.log(chalk.gray('─'.repeat(80)))
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]
      const num = String(i + 1).padStart(2)
      const id = (e.wxid || '').padEnd(28)
      const name = (e.displayName || '').slice(0, 16).padEnd(16)
      const ts = e.addedAt ? new Date(e.addedAt).toLocaleString('zh-CN') : '-'
      console.log(`${num}  ${id} ${name} ${ts}`)
    }
  })

blacklistCmd
  .command('add <target>')
  .description('添加到黑名单 (自动从白名单移除)')
  .option('-r, --reason <text>', '拉黑原因 (可选)')
  .option('--dry-run', '仅预览，不修改黑名单')
  .option('--yes', '确认执行')
  .option('--json', '输出 JSON 格式')
  .action(async (target: string, opts) => {
    const { wxid, displayName } = await resolveListTarget(target, !!opts.json, !!opts.json)

    if (whitelistService.hasBlacklistEntry(wxid)) {
      if (opts.json) console.log(JSON.stringify({ success: true, action: 'blacklist.add', changed: false, target: { wxid, displayName } }))
      else console.log(chalk.yellow(`"${displayName}" (${wxid}) 已在黑名单中`))
      return
    }

    const preview = { action: 'blacklist.add', target: { wxid, displayName }, reason: opts.reason || null }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...preview }))
      else console.log(chalk.cyan(`将添加 "${displayName}" (${wxid}) 到黑名单`))
      return
    }
    if (opts.json && !opts.yes) {
      console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认添加黑名单', ...preview }))
      process.exit(1)
    }

    if (!opts.yes) {
      console.log(chalk.cyan(`\n⚠️  即将拉黑以下联系人:`))
      console.log(chalk.white(`  昵称: ${displayName}`))
      console.log(chalk.gray(`  wxid: ${wxid}`))
      if (opts.reason) console.log(chalk.gray(`  原因: ${opts.reason}`))
      console.log(chalk.yellow(`  拉黑后, 该联系人绝对禁止收发消息 (即使误加白名单也拦截)\n`))

      const { q1 } = await prompt([{
        type: 'confirm',
        name: 'q1',
        message: `确认拉黑 "${displayName}"？`,
        default: false,
      }])
      if (!q1) { console.log(chalk.gray('已取消')); return }
    }

    whitelistService.blockDirect(wxid, displayName, opts.reason)
    if (opts.json) console.log(JSON.stringify({ success: true, changed: true, ...preview }))
    else console.log(chalk.green(`\n✓ 已拉黑 "${displayName}" (${wxid})`))
  })

blacklistCmd
  .command('rm <wxid>')
  .description('从黑名单移除')
  .option('--dry-run', '仅预览，不修改黑名单')
  .option('--yes', '确认执行')
  .option('--json', '输出 JSON 格式')
  .action(async (wxid: string, opts) => {
    const name = whitelistService.lookupName(wxid)
    const exists = whitelistService.hasBlacklistEntry(wxid)
    const preview = { action: 'blacklist.remove', target: { wxid, displayName: name } }
    if (!exists) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'NOT_FOUND', error: '目标不在黑名单中', ...preview }))
      else console.log(chalk.yellow(`未在黑名单中找到: ${wxid}`))
      if (opts.json) process.exit(1)
      return
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...preview }))
      else console.log(chalk.cyan(`将从黑名单移除: ${name} (${wxid})`))
      return
    }
    if (opts.json && !opts.yes) {
      console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认移除黑名单', ...preview }))
      process.exit(1)
    }
    if (!opts.yes) {
      const { confirmed } = await prompt([{
        type: 'confirm', name: 'confirmed', message: `确认从黑名单移除 "${name}"？`, default: false,
      }])
      if (!confirmed) { console.log(chalk.gray('已取消')); return }
    }
    if (whitelistService.unblock(wxid)) {
      if (opts.json) console.log(JSON.stringify({ success: true, changed: true, ...preview }))
      else console.log(chalk.green(`✓ 已从黑名单移除: ${name} (${wxid})`))
    }
  })

blacklistCmd
  .command('clear')
  .description('清空黑名单')
  .option('--dry-run', '仅预览，不清空黑名单')
  .option('--yes', '确认清空黑名单')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    if (opts.dryRun) {
      const preview = { success: true, dryRun: true, action: 'blacklist.clear', entryCount: whitelistService.getBlacklistEntries().length }
      if (opts.json) console.log(JSON.stringify(preview))
      else console.log(chalk.cyan(`黑名单清空预览：将移除 ${preview.entryCount} 项。`))
      return
    }
    if (!opts.yes) {
      if (opts.json) {
        console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认清空黑名单' }))
        process.exit(1)
      }
      const { confirm } = await prompt([{
        type: 'confirm',
        name: 'confirm',
        message: '确定要清空所有黑名单吗？',
        default: false,
      }])
      if (!confirm) return
    }
    whitelistService.clearBlacklist()
    if (opts.json) console.log(JSON.stringify({ success: true, action: 'blacklist.clear' }))
    else console.log(chalk.green('✓ 黑名单已清空'))
  })

blacklistCmd
  .command('list')
  .description('以机器可读格式显示黑名单')
  .option('--json', '输出 JSON 格式，包含本地敏感标识')
  .action((opts) => {
    const entries = whitelistService.getBlacklistEntries()
    if (opts.json) console.log(JSON.stringify({ success: true, entries }, null, 2))
    else console.log(entries.map(entry => `${entry.wxid}\t${entry.displayName || ''}`).join('\n'))
  })
}
