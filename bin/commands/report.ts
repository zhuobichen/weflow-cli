/**
 * report 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { configService } from '../../src/services/configService.js'
import { runPythonCli } from '../cliHelpers.js'
import { resolvePackageRoot } from '../cliShared.js'

export function registerReportCommands(program: Command): void {
// ==================== report ====================
program
  .command('report')
  .description('生成聊天月报（AI 分析任务和回复）')
  .option('--month <YYYY-MM>', '指定月份')
  .option('--talker <昵称>', '指定联系人（可多次使用）', (value: string, previous: string[]) => [...previous, value], [] as string[])
  .option('--from-whitelist', '使用白名单中的联系人')
  .option('--api-key <key>', 'DeepSeek API key')
  .option('--no-ai', '仅统计，不调用 AI')
  .option('-o, --output <dir>', '输出目录', './output')
  .option('--dry-run', '仅预览，不读取聊天、调用 AI 或写入报告')
  .option('--yes', '确认生成报告')
  .option('--json', '输出机器可读结果，不返回联系人或本地路径')
  .action(async (opts) => {
    if (opts.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(opts.month)) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_DATE', field: 'month' }))
      else console.log(chalk.red('month 必须是有效的 YYYY-MM 月份'))
      process.exit(1)
    }
    const talkers = opts.talker as string[]
    const noAi = opts.ai === false
    const preview = {
      success: true,
      dryRun: true,
      action: 'report.generate',
      monthSpecified: !!opts.month,
      talkerCount: talkers.length,
      fromWhitelist: !!opts.fromWhitelist,
      aiEnabled: !noAi,
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify(preview))
      else console.log(chalk.cyan(`月报预览：${talkers.length || (opts.fromWhitelist ? '白名单' : '默认')} 个指定对象，AI ${noAi ? '关闭' : '开启'}`))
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
        message: `确认生成聊天月报？${noAi ? '仅执行本地统计。' : '所选聊天内容将发送到已配置的 AI 服务。'}`,
        default: false,
      }])
      if (!confirmed) {
        console.log(chalk.gray('已取消'))
        return
      }
    }
    if (!configService.isConfigured()) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED' }))
      else console.log(chalk.red('\n❌ 还没配置\n  运行: weflow-cli init\n'))
      process.exit(1)
    }

    const pkgRoot = resolvePackageRoot()
    const script = join(pkgRoot, 'scripts', 'chat_report.py')

    const args: string[] = [script]
    if (opts.month) args.push('--month', opts.month)
    if (opts.fromWhitelist) args.push('--from-whitelist')
    if (noAi) args.push('--no-ai')
    if (opts.output) args.push('--output', opts.output)

    await runPythonCli(script, args.slice(1), {
      json: !!opts.json,
      code: 'REPORT_FAILED',
      humanLabel: '生成失败',
      timeoutMs: 600_000,
      // JSON 模式只回 {success, action}，不把脚本文本塞进机器输出
      suppressStdout: true,
      env: { ...(opts.apiKey ? { DEEPSEEK_API_KEY: String(opts.apiKey) } : {}), ...(talkers.length > 0 ? { WEFLOW_REPORT_TALKERS: JSON.stringify(talkers) } : {}) },
    })
    if (opts.json) console.log(JSON.stringify({ success: true, action: 'report.generate' }))
  })
}
