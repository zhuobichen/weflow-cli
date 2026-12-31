/**
 * annual 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { parseCliInteger, requireCliChoice, runPythonCli } from '../cliHelpers.js'
import { resolvePackageRoot } from '../cliShared.js'
import { runPython } from '../cliRuntime.js'

export function registerAnnualCommands(program: Command): void {
// annual-report
  program
    .command('annual-report')
    .description('生成年度数字生活报告')
    .argument('[year]', '年份（默认今年）')
    .option('--share', '分享模式（紧凑卡片）')
    .option('--api-key <key>', 'DeepSeek API key')
    .option('--skip-ai', '跳过 AI 总结')
    .option('--template <name>', 'HTML 主题模板：默认 rich 交互年报（可用 rich-letter/rich-press/rich-orbit/rich-atlas/rich-ink/rich-pop 指定首屏）；旧 CSS 模板 classic/minimal/dark/warm-editorial/swiss-mono/linear-bento/precision-data/song-block/tanaka 仍可显式指定', 'rich')
    .option('--report-format <format>', '报告格式：html（默认）| json（纯本地结构化统计，不写文件/不调用 AI）', 'html')
    .option('--output <file>', '输出文件')
    .option('--since <date>', '起始日期 YYYY-MM-DD（含当天）')
    .option('--until <date>', '截止日期 YYYY-MM-DD（含当天）')
    .option('--tz <offset>', '时区偏移，如 +08:00 / -05:30 / Z（默认 +08:00）')
    .option('--chat <name>', '只统计一个会话（username 或显示名）')
    .option('--top <n>', '榜单条数 1-50（默认 15）', '15')
    .option('--no-word-cloud', '不自动抽取正文生成词云（默认自动生成；仅本地词频）')
    .option('--no-ad-filter', '不自动过滤广告群（默认自动识别并跳过）')
    .option('--hide-names', 'HTML 隐藏姓名（默认显示真实姓名；分享/截图前用）')
    .option('--show-names', '（兼容）默认已显示真实姓名；保留此参数不改变行为')
    .option('--stats-json <file>', '从已有 --format json 统计文件渲染 HTML（不重新读库）')
    .option('--dry-run', '仅预览，不读取数据、调用 AI 或写入报告')
    .option('--yes', '确认生成年度报告')
    .option('--json', '输出机器可读结果，不返回本地路径（年度报告 = 结构化统计 JSON）')
    .action(async (year, opts) => {
      const reportYear = parseCliInteger(year || String(new Date().getFullYear()), 'year', 1970, 2100, opts.json)
      const reportFormat = requireCliChoice(opts.reportFormat, ['html', 'json'], 'report-format', !!opts.json)
      const reportTop = parseCliInteger(opts.top || '15', 'top', 1, 50, !!opts.json)
      if (!/^[A-Za-z0-9_-]+$/.test(String(opts.template || 'rich'))) {
        const msg = 'template 只能包含字母/数字/下划线/连字符'
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field: 'template', error: msg }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
      const wantsJson = !!opts.json || reportFormat === 'json'
      const preview = {
        success: true,
        dryRun: true,
        action: 'annual-report.generate',
        year: reportYear,
        shareMode: !!opts.share,
        aiEnabled: !opts.skipAi && !wantsJson,
        format: wantsJson ? 'json' : 'html',
        template: opts.template || 'rich',
        since: opts.since || null,
        until: opts.until || null,
        tz: opts.tz || '+08:00',
        chat: opts.chat || null,
        top: reportTop,
        hideNames: !!opts.hideNames,
        showNames: !opts.hideNames,
        wordCloud: opts.wordCloud !== false,
        adFilter: opts.adFilter !== false,
        statsJson: opts.statsJson || null,
        readsLocalData: !opts.statsJson,
      }
      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify(preview))
        else console.log(chalk.cyan(`${reportYear} 年度报告预览：AI ${opts.skipAi ? '关闭' : '开启'}`))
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
          message: `确认生成 ${reportYear} 年度报告？${opts.skipAi || reportFormat === 'json' ? '仅执行本地统计。' : '统计摘要可能发送到已配置的 AI 服务。'}`,
          default: false,
        }])
        if (!confirmed) {
          console.log(chalk.gray('已取消'))
          return
        }
      }
      const a = [String(reportYear)]
      if (opts.share) a.push('--share')
      if (opts.skipAi) a.push('--skip-ai')
      if (opts.template) a.push('--template', String(opts.template))
      if (opts.output) a.push('--output', opts.output)
      if (opts.since) a.push('--since', String(opts.since))
      if (opts.until) a.push('--until', String(opts.until))
      if (opts.tz) a.push('--tz', String(opts.tz))
      if (opts.chat) a.push('--chat', String(opts.chat))
      a.push('--top', String(reportTop))
      if (opts.wordCloud === false) a.push('--no-word-cloud')
      if (opts.adFilter === false) a.push('--no-ad-filter')
      if (opts.hideNames) a.push('--hide-names')
      if (opts.statsJson) a.push('--stats-json', String(opts.statsJson))
      if (wantsJson) a.push('--format', 'json', '--skip-ai')
      if (wantsJson) {
        // 脚本输出 {success, schema:'weflow-annual-report/v1', year, ...统计}，原样转发给调用方
        await runPythonCli(join(resolvePackageRoot(), 'scripts/annual_report.py'), a, {
          json: true,
          code: 'ANNUAL_REPORT_FAILED',
          humanLabel: '生成失败',
          timeoutMs: 180_000,
          env: opts.apiKey ? { DEEPSEEK_API_KEY: String(opts.apiKey) } : undefined,
        })
      } else {
        await runPython('scripts/annual_report.py', a, opts.apiKey)
      }
    })
}
