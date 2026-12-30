/**
 * insights 命令域（方向 3）：只读的关系/内容洞察，全部走本地 Python 脚本。
 *
 * bonds / today / network / promises / ask / leads / media / replay / timeline。
 * 它们的共同点：不写数据、不发消息，失败统一走 `runPythonCli` 的信封。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { parseCliInteger, runPythonCli } from '../cliHelpers.js'

export function registerInsightCommands(program: Command): void {
  // ==================== bonds ====================
  program
    .command('bonds')
    .description('关系温度：谁在冷却、谁在变热、谁只有微信这一条线（只读本地库，不联网、不调模型）')
    .option('--days <number>', '看最近多少天', '365')
    .option('--limit <number>', '最多扫几个会话', '400')
    .option('--top <number>', '每组列几条', '12')
    .option('--skip <name>', '排除某个名字或 id（可重复）', (value: string, acc: string[]) => {
      acc.push(value)
      return acc
    }, [] as string[])
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const days = parseCliInteger(opts.days, 'days', 1, 3650, opts.json)
      const limit = parseCliInteger(opts.limit, 'limit', 1, 5000, opts.json)
      const top = parseCliInteger(opts.top, 'top', 1, 200, opts.json)
      const args = ['--days', String(days), '--limit', String(limit), '--top', String(top)]
      for (const name of (opts.skip as string[]) || []) args.push('--skip', name)
      if (opts.json) args.push('--json')

      await runPythonCli('bonds.py', args, {
        json: !!opts.json,
        code: 'BONDS_FAILED',
        humanLabel: '统计失败',
        jsonMessage: '关系温度不可用，请运行 check --json 检查配置和依赖',
        env: undefined,
      })
    })


  // ==================== today（那年今日）====================
  program
    .command('today')
    .description('那年今日：几年前的今天你在聊什么（只读本地库，不联网）')
    .option('--years <list>', '往前看几年，逗号分隔', '1,3,5')
    .option('--talker <name>', '只看某个会话（wxid 或昵称）')
    .option('--limit <number>', '每天最多列几条', '6')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 200, opts.json)
      const args = ['--years', String(opts.years || '1,3,5'), '--limit', String(limit)]
      if (opts.json) args.push('--json')
      // D-020：会话标识不进子进程 argv（进程列表里看得见），走 WEFLOW_TALKER。

      await runPythonCli('on_this_day.py', args, {
        json: !!opts.json,
        code: 'TODAY_FAILED',
        humanLabel: '回溯失败',
        jsonMessage: '那年今日不可用，请运行 check --json 检查配置和依赖',
        env: opts.talker ? { WEFLOW_TALKER: String(opts.talker) } : {},
      })
    })


  // ==================== network（人脉图谱）====================
  program
    .command('network')
    .description('人脉图谱：共同群、谁能做引荐人（只读 contact.db，不碰聊天内容）')
    .option('--groups', '列群概览（成员数）')
    .option('--with <name>', '我和他共同在哪些群')
    .option('--intro <name>', '谁适合把我介绍给他')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const args: string[] = []
      if (opts.groups) args.push('--groups')
      if (opts.with) args.push('--with', String(opts.with))
      if (opts.intro) args.push('--intro', String(opts.intro))
      if (opts.json) args.push('--json')
      if (args.length === 0) {
        console.error(chalk.yellow('\n用法：network --groups | --with <名字> | --intro <名字>'))
        process.exit(1)
      }
      await runPythonCli('network.py', args, {
        json: !!opts.json,
        code: 'NETWORK_FAILED',
        humanLabel: '查询失败',
        jsonMessage: '人脉图谱不可用，请运行 check --json 检查配置和依赖',
      })
    })

  // ==================== promises（欠账清单）====================
  program
    .command('promises')
    .description('欠账清单：我说过要给谁做什么、后来做了没有（规则判定，带原话与后续证据）')
    .option('--days <number>', '看最近多少天', '60')
    .option('--talker <name>', '只看某个会话')
    .option('--limit <number>', '最多列几条', '30')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const days = parseCliInteger(opts.days, 'days', 1, 3650, opts.json)
      const limit = parseCliInteger(opts.limit, 'limit', 1, 500, opts.json)
      const args = ['--days', String(days), '--limit', String(limit)]
      if (opts.json) args.push('--json')
      // D-020：同 today——会话标识走 WEFLOW_TALKER，不进 argv。

      await runPythonCli('promises.py', args, {
        json: !!opts.json,
        code: 'PROMISES_FAILED',
        humanLabel: '统计失败',
        jsonMessage: '欠账清单不可用，请运行 check --json 检查配置和依赖',
        env: opts.talker ? { WEFLOW_TALKER: String(opts.talker) } : {},
      })
    })


  // ==================== ask（带引用的问答）====================
  program
    .command('ask <question>')
    .description('离线取证轻路径：路由 → 取证据 → 判定 → 组句 → 校验，每条结论都挂原话；不共享助手记忆/配额，连续对话与工具用 agent / assistant')
    .option('--profile <name>', '出网档位：balanced（默认）| offline | cloud', 'balanced')
    .option('--thread <id>', '线程 id：让"那后来呢"接上上一轮')
    .option('--fresh', '不复用上次的阶段产物，全部重算')
    .option('--json', '输出 JSON 格式')
    .action(async (question: string, opts) => {
      const args = [String(question), '--profile', String(opts.profile)]
      if (opts.thread) args.push('--thread', String(opts.thread))
      if (opts.fresh) args.push('--fresh')
      if (opts.json) args.push('--json')

      // 与 ask.py 自己的契约一致：读不出来就说读不出来，不编一个空答案。
      await runPythonCli('ask.py', args, {
        json: !!opts.json,
        code: 'ASK_FAILED',
        humanLabel: '问答失败',
        jsonMessage: '问答不可用，请先运行 weflow-cli check --report 检查配置与依赖',
        timeoutMs: 600_000,
      })
    })

  // ==================== leads（线索雷达）====================
  program
    .command('leads')
    .description('线索雷达：聊天里的报价/采购/合作/需求信号，带原话与跟进状态（规则判定，不调模型）')
    .option('--days <number>', '看最近多少天', '30')
    .option('--min-score <number>', '最低分，4 分以上更接近真实生意', '2')
    .option('--limit <number>', '最多列几条', '20')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const days = parseCliInteger(opts.days, 'days', 1, 3650, opts.json)
      const minScore = parseCliInteger(opts.minScore, 'min-score', 1, 50, opts.json)
      const limit = parseCliInteger(opts.limit, 'limit', 1, 500, opts.json)
      const args = ['--days', String(days), '--min-score', String(minScore),
      '--limit', String(limit)]
      if (opts.json) args.push('--json')

      await runPythonCli('leads.py', args, {
        json: !!opts.json,
        code: 'LEADS_FAILED',
        humanLabel: '统计失败',
        jsonMessage: '线索雷达不可用，请运行 check --json 检查配置和依赖',
        env: undefined,
      })
    })


  // ==================== media（媒体精确匹配）====================
  program
    .command('media')
    .description('媒体精确匹配：用 hardlink.db 把 md5 直接对到本地文件（图片/文件/视频；本地只读）')
    .option('--md5 <prefix>', '按 md5 前缀查')
    .option('--type <kind>', 'image | file | video | all', 'all')
    .option('--limit <n>', '最多列几条', '20')
    .option('--missing-only', '只列文件已不在本地的（微信会清理）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 5000, opts.json)
      const args = ['--type', String(opts.type || 'all'), '--limit', String(limit)]
      if (opts.md5) args.push('--md5', String(opts.md5))
      if (opts.missingOnly) args.push('--missing-only')
      if (opts.json) args.push('--json')

      await runPythonCli('media_index.py', args, {
        json: !!opts.json,
        code: 'MEDIA_FAILED',
        humanLabel: '查询失败',
        jsonMessage: '媒体索引不可用，请运行 check --json 检查配置和依赖',
        env: undefined,
      })
    })


  // ==================== replay（关系时间重放）====================
  program
    .command('replay')
    .description('关系网络时间重放：按月展开，生成可播放的单文件 HTML（本地、离线、不调模型）')
    .option('--out <file>', '输出路径', 'output/replay.html')
    .option('--min-weight <number>', '当月互动量门槛，低于此不计入', '10')
    .option('--json', '只输出聚合结果（验收用）')
    .action(async (opts) => {
      const minWeight = parseCliInteger(opts.minWeight, 'min-weight', 1, 10000, opts.json)
      const args = ['--min-weight', String(minWeight), '--out', String(opts.out)]
      if (opts.json) args.push('--json')

      await runPythonCli('replay.py', args, {
        json: !!opts.json,
        code: 'REPLAY_FAILED',
        humanLabel: '生成失败',
        jsonMessage: '时间重放不可用，请运行 check --json 检查配置和依赖',
        env: undefined,
      })
    })


  // ==================== timeline（某号观点演变）====================
  program
    .command('timeline')
    .description('观点时间线：某个公众号历次文章与要点，可按时间看它说法的变化')
    .option('--source <name>', '公众号名（子串匹配）')
    .option('--list', '列出存了哪些号、各多少篇')
    .option('--limit <number>', '最多列几篇（最近的在前）', '30')
    .option('--ai', '让模型总结观点变化（需要 API key）')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const limit = parseCliInteger(opts.limit, 'limit', 1, 2000, opts.json)
      const args = ['--limit', String(limit)]
      if (opts.list) args.push('--list')
      if (opts.source) args.push('--source', String(opts.source))
      if (opts.ai) args.push('--ai')
      if (opts.json) args.push('--json')
      if (!opts.list && !opts.source) {
        console.error(chalk.yellow('\n用法：timeline --list | --source <公众号名>'))
        process.exit(1)
      }

      await runPythonCli('opinion_timeline.py', args, {
        json: !!opts.json,
        code: 'TIMELINE_FAILED',
        humanLabel: '读取失败',
        timeoutMs: 300_000,
      })
    })
}
