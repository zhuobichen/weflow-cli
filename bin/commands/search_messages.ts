/**
 * search_messages 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { parseCliInteger, requireCliChoice, runPythonCli } from '../cliHelpers.js'

export function registerSearchMessagesCommands(program: Command): void {
program
  .command('search-messages')
  .description('按关键词检索全部本地聊天记录（纯本地、不出网；可按时间与类型过滤）')
  .option('-q, --query <words>', '关键词，空格分隔表示 OR')
  .option('--since <time>', '起点：2026-01-01 或相对写法 30d / 12h / 2w')
  .option('--until <time>', '终点（含当天）：2026-01-01')
  .option('--scope <kind>', 'all | chatroom | private | official', 'all')
  .option('--talker <words>', '只在这些会话里找（显示名或 id 的子串，多个用逗号分隔）')
  .option('--limit <number>', '最多返回几条', '20')
  .option('--with-text', '返回正文（每条截断到 1500 字），默认只给片段')
  .option('--with-media', '额外判断这条是图片/视频/文件/链接（只报类型）')
  .option('--expand-forward', '合并转发展开成条目（嵌套有深度上限）')
  .option('--build-index', '建立/重建本地补充索引（覆盖纯媒体与文件消息）')
  .option('--index-status', '只看补充索引状态')
  .option('--force', '与 --build-index 一起用：强制重建')
  .option('--all', '所有关键词都要命中（默认任一命中即可）')
  .option('--sort <mode>', 'time=按时间倒序（默认）| relevance=按相关度（命中词数 + 补充索引 FTS5 bm25）', 'time')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    const indexOnly = Boolean(opts.buildIndex || opts.indexStatus)
    if (!indexOnly && (!opts.query || !String(opts.query).trim())) {
      if (opts.json) {
        console.log(JSON.stringify({ success: false, code: 'MISSING_QUERY', error: '缺少 --query' }))
        process.exit(1)
      }
      console.error(chalk.red('缺少 --query（例：weflow-cli search-messages -q "部署 上线"）'))
      process.exit(1)
    }
    const limit = parseCliInteger(opts.limit, 'limit', 1, 100, opts.json)
    const scope = requireCliChoice(opts.scope, ['all', 'chatroom', 'private', 'official'], 'scope', opts.json)

    const args = ['--query', String(opts.query || ''), '--scope', scope, '--limit', String(limit)]
    if (opts.buildIndex) args.push('--build-index')
    if (opts.indexStatus) args.push('--index-status')
    if (opts.force) args.push('--force')
    if (opts.all) args.push('--all')
    args.push('--sort', requireCliChoice(opts.sort, ['time', 'relevance'], 'sort', opts.json))
    if (opts.since) args.push('--since', String(opts.since))
    if (opts.until) args.push('--until', String(opts.until))
    if (opts.withText) args.push('--with-text')
    if (opts.withMedia) args.push('--with-media')
    if (opts.expandForward) args.push('--expand-forward')
    if (opts.json) args.push('--json')
    await runPythonCli('search_messages.py', args, {
      json: !!opts.json,
      code: 'SEARCH_MESSAGES_FAILED',
      humanLabel: '检索失败',
      jsonMessage: '检索不可用：先运行 check --json 检查配置与依赖',
      // 会话标识走环境变量，不进参数列表（privacy-paths 测试钉着这条）
      env: {
        ...(opts.talker ? { WEFLOW_TALKER: String(opts.talker) } : {}),
        // Python 输出由桥捕获，子进程的 isatty() 无法反映外层目标。
        WEFLOW_INTERNAL_HINT_TTY: !opts.json && process.stdout.isTTY ? '1' : '0',
      },
    })
  })

program
  .command('daily-stats')
  .description('统计公众号推送频率与日报处理频率')
  .option('--days <number>', '统计最近多少天', '30')
  .option('--limit <number>', '最多显示多少个公众号', '30')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    const days = parseCliInteger(opts.days, 'days', 1, 3650, opts.json)
    const limit = parseCliInteger(opts.limit, 'limit', 1, 1000, opts.json)
    const args = ['--days', String(days), '--limit', String(limit)]
    if (opts.json) args.push('--json')
    await runPythonCli('daily_stats.py', args, {
      json: !!opts.json,
      code: 'DAILY_STATS_FAILED',
      humanLabel: '统计失败',
      jsonMessage: '公众号统计不可用，请运行 check --json 检查配置和依赖',
    })
  })
}
