/**
 * extras 命令域：**补齐"可导出的内容类型"**（2026-12-09 调研结论）。
 *
 * 调研里最扎眼的一条：本仓命令面（160 个）远多于同类 CLI（11 个），但"能导出的内容类型"
 * 比 GUI 类工具窄——转账/红包、小程序、视频号直播、好友验证这几类此前只有一行 `[转账]` 标签，
 * 没有可查询的汇总。
 *
 * 这个域按内容类型一件件补，全部只读本地库、不联网、不调模型。
 */
import type { Command } from 'commander'
import { parseCliInteger, runPythonCli } from '../cliHelpers.js'

export function registerExtrasCommands(program: Command): void {
  const extras = program
    .command('extras')
    .description('按内容类型汇总（只读本地库，不联网）。当前：转账与红包、小程序、文件；后续：视频号')

  // ==================== extras money（转账 / 红包）====================
  extras
    .command('money')
    .description('转账与红包：收了几笔、给了谁、一共多少（红包金额不在消息体里，会单列）')
    .option('--days <number>', '只看最近 N 天（默认全部）', '0')
    .option('--top <number>', '榜单与最近记录各列几条', '5')
    .option('--json', '输出 JSON 格式（weflow-money/v1）')
    .action(async (opts) => {
      const days = parseCliInteger(opts.days, 'days', 0, 36500, opts.json)
      const top = parseCliInteger(opts.top, 'top', 1, 200, opts.json)
      const args = ['--top', String(top)]
      if (days > 0) args.push('--days', String(days))
      if (opts.json) args.push('--json')

      await runPythonCli('money.py', args, {
        json: !!opts.json,
        code: 'MONEY_FAILED',
        humanLabel: '转账统计失败',
        jsonMessage: '转账/红包汇总不可用，请运行 check --json 检查数据源',
      })
    })

  // ==================== extras mini（小程序）====================
  extras
    .command('mini')
    .description('小程序分享：谁在发、哪些小程序最多（只读本地库；本机实测 1,604 条）')
    .option('--days <number>', '只看最近 N 天（默认全部）', '0')
    .option('--top <number>', '榜单与最近记录各列几条', '8')
    .option('--json', '输出 JSON 格式（weflow-mini/v1）')
    .action(async (opts) => {
      const days = parseCliInteger(opts.days, 'days', 0, 36500, opts.json)
      const top = parseCliInteger(opts.top, 'top', 1, 200, opts.json)
      const args = ['--top', String(top)]
      if (days > 0) args.push('--days', String(days))
      if (opts.json) args.push('--json')

      await runPythonCli('mini.py', args, {
        json: !!opts.json,
        code: 'MINI_FAILED',
        humanLabel: '小程序统计失败',
        jsonMessage: '小程序汇总不可用，请运行 check --json 检查数据源',
      })
    })

  // ==================== extras files（文件与聊天记录卡片）====================
  extras
    .command('files')
    .description('文件分享：最多的后缀、谁在发、聊天记录卡片（只读本地库；本机实测 2,673 条）')
    .option('--days <number>', '只看最近 N 天（默认全部）', '0')
    .option('--top <number>', '榜单与最近记录各列几条', '8')
    .option('--json', '输出 JSON 格式（weflow-files/v1）')
    .action(async (opts) => {
      const days = parseCliInteger(opts.days, 'days', 0, 36500, opts.json)
      const top = parseCliInteger(opts.top, 'top', 1, 200, opts.json)
      const args = ['--top', String(top)]
      if (days > 0) args.push('--days', String(days))
      if (opts.json) args.push('--json')

      await runPythonCli('files.py', args, {
        json: !!opts.json,
        code: 'FILES_FAILED',
        humanLabel: '文件统计失败',
        jsonMessage: '文件汇总不可用，请运行 check --json 检查数据源',
      })
    })
}
