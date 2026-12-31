/**
 * daily 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { existsSync, readFileSync, statSync } from 'fs'
import { configService } from '../../src/services/configService.js'
import { evaluateDailyArtifacts, formatDailySourceSummary, hasFailedCleanup, runMailStep, type PipelineStepResult } from '../outputReceipts.js'
import { getPythonCommand } from '../../src/utils/python.js'
import { parseCliInteger, requireCliDate } from '../cliHelpers.js'
import { resolvePackageRoot, pythonProcessEnv, defaultDailyDate } from '../cliShared.js'
import { resolveOutputRoot } from '../../src/utils/outputRoot.js'
import { resolveAiKey, makePipelineResultFile, readPipelinePayload, removeTempFile, runConfirmedPythonMutation } from '../cliRuntime.js'

export function registerDailyCommands(program: Command): void {
// ==================== daily ====================
program
  .command('daily')
  .option('--source <name>', '仅处理指定公众号，可重复或用逗号分隔', (value, previous: string[] = []) => [...previous, value], [])
  .description('一键生成公众号日报（抓取 + AI 摘要 + HTML 阅读器 + 行动建议）')
  .option('-d, --date <YYYY-MM-DD>', '日期')
  .option('--yesterday', '跑昨天（等价于 --date 昨天）。公众号发到 24:00 才停，所以当晚跑的那一天永远不全；"跑昨天"与时刻无关，计划任务用这个')
  .option('--api-key <key>', 'DeepSeek API key（或设环境变量 DEEPSEEK_API_KEY）')
  .option('--skip-classify', '跳过后处理')
  .option('--dry-run', '仅预览文章，不调用 AI 或写入日报')
  .option('--yes', '确认执行日报生成；JSON 模式需要此选项')
  .option('--no-ai', '关闭本次日报的所有 AI 处理')
  .option('--no-summary', '只判断不生成：不调 LLM 写摘要/标签/简报（主题与相关度仍由 Jev 判断），无需 DeepSeek key')
  .option('--keep-images', '生成后保留当天 images/ 原图以便离线阅读。默认清理原图，列表保留已生成的小图。等价配置 dailyKeepImages=true')
  .option('--skip-images', '跳过正文图片下载。没有可用缓存时列表为纯文字，打开文章仍可能按需联网。等价配置 dailySkipImages=true')
  .option('--prefetch-bodies [n]', '抓取之前先并发把当天正文抓进缓存（n=并发数，默认 8）：抓取阶段于是全部命中缓存、不再逐篇 sleep 8-12 秒（450 篇约 75 分钟 → 秒级）。对上游的请求次数不变，只是压进更短的时间窗')
  .option('--no-prefetch-bodies', '关闭并发预取正文（默认开启）')
  .option('--json', '输出机器可读的最终结果；运行日志写入 stderr')
  .option('--email', '生成后把日报按主题（AI / 文学 / 学术）发到邮箱（每个主题附一段 AI 综述，逐篇给要点）')
  .option('--mail-to <address>', '邮件收件人；缺省用配置 dailyMailTo，再缺省发给自己')
  // Linux 上拿不到本地库密钥时，**外部订阅源是唯一的日报来源**——
  // 之前这些旗标只存在于 `scripts/pipeline.py`，主命令 `weflow-cli daily` 用不了
  // （2026-11-01 实测：`daily --articles-json` 报 unknown option）。
  .option('--articles-json <file>', '外部文章 JSON（无需本地库；可重复）', (v, prev: string[] = []) => [...prev, v], [])
  .option('--rss-feed <url>', 'RSS/Atom 订阅源地址（可重复）', (v, prev: string[] = []) => [...prev, v], [])
  .option('--rss-opml <file>', 'OPML 订阅列表文件')
  .action(async (opts) => {
    const { spawn } = await import('child_process')
    const { existsSync, statSync } = await import('fs')
    const pkgRoot = resolvePackageRoot()
    const pipeline = join(pkgRoot, 'scripts', 'pipeline.py')
    const bizDaily = join(pkgRoot, 'scripts', 'biz_daily.py')
    const dailyMail = join(pkgRoot, 'scripts', 'daily_mail.py')

    const now = new Date()
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const isoDate = (when: Date) => `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`
    if (opts.date && opts.yesterday) {
      const error = '--date 与 --yesterday 不能同时给（前者是明确的一天，后者是"昨天"）'
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', field: 'date', error }))
      else console.log(chalk.red(error))
      process.exit(1)
    }
    const date = opts.date || (opts.yesterday
      ? isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
      : localDate)
    const apiKey = resolveAiKey(opts.apiKey)
    const noAi = opts.ai === false || String(configService.get('dailyAiEnabled')).toLowerCase().trim() === 'false'
    const dailyLog = (...values: any[]) => opts.json ? console.error(...values) : console.log(...values)

    const artifactStatus = (targetDate: string) => {
      const outputDir = join(resolveOutputRoot(), 'biz-daily', targetDate)
      const hasFile = (file: string) => {
        const path = join(outputDir, file)
        try { return existsSync(path) && statSync(path).size > 0 } catch { return false }
      }
      return {
        readme: hasFile('README.md'),
        articleIndex: hasFile('.articles.json'),
        reader: hasFile('index.html'),
      }
    }
    const isComplete = (targetDate: string): boolean => Object.values(artifactStatus(targetDate)).every(Boolean)
    const sourceSummary = (targetDate: string): Record<string, unknown> | undefined => {
      try {
        const data = JSON.parse(readFileSync(join(resolveOutputRoot(), 'biz-daily', targetDate, '.articles.json'), 'utf8'))
        const summary = data?.sourceStatus?.summary
        return summary && typeof summary === 'object' ? summary : undefined
      } catch { return undefined }
    }

    const runPipeline = (targetDate: string): Promise<{
      code: number; steps: PipelineStepResult[] | undefined; cleanup?: unknown
    }> => new Promise((resolve) => {
      const args = [pipeline, '--date', targetDate, '--engine', noAi ? 'local' : 'deepseek', '--interest', 'AI']
      if (noAi) args.push('--no-ai')
      // 与 --no-ai 不同：这一条保留判断（Jev），只关掉 LLM 的文字生成。
      if (opts.summary === false && !noAi) args.push('--no-summary')
      // 默认由 pipeline 在收尾时删掉当天的 images/；这条是"别删"的开关。
      if (opts.keepImages) args.push('--keep-images')
      if (opts.skipImages) args.push('--skip-images')
      for (const source of opts.source || []) args.push('--source', source)
      // 外部源直通 pipeline：无本地库时也能出完整日报（Linux 的主要路径）
      for (const file of opts.articlesJson || []) args.push('--articles-json', file)
      for (const url of opts.rssFeed || []) args.push('--rss-feed', url)
      if (opts.rssOpml) args.push('--rss-opml', opts.rssOpml)
      if (opts.skipClassify) args.push('--skip-classify')
      // 只在**给了**这个旗标时才解析数字：`--prefetch-bodies`（不带数字）是合法的，
      // 而默认并发数只在 python 侧写一份（这里再写一份迟早漂移）。
      if (opts.prefetchBodies === false) {
        args.push('--no-prefetch-bodies')
      } else if (opts.prefetchBodies !== undefined) {
        args.push('--prefetch-bodies')
        if (opts.prefetchBodies !== true) {
          args.push(String(parseCliInteger(opts.prefetchBodies, 'prefetch-bodies', 1, 64, !!opts.json)))
        }
      }

      dailyLog(chalk.cyan(`\n📰 正在生成 ${targetDate} 公众号日报${noAi ? '（AI 已关闭）' : ''}...\n`))
      const resultFile = makePipelineResultFile()
      const child = spawn(getPythonCommand(), args, {
        windowsHide: true,
        stdio: opts.json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        env: { ...pythonProcessEnv(apiKey), WEFLOW_PIPELINE_RESULT_FILE: resultFile },
      })
      if (opts.json) {
        child.stdout?.pipe(process.stderr)
        child.stderr?.pipe(process.stderr)
      }
      const done = (code: number) => {
        const payload = readPipelinePayload(resultFile)
        const steps = payload?.steps
        const cleanup = payload?.cleanup
        removeTempFile(resultFile)
        resolve({ code, steps, ...(cleanup !== undefined ? { cleanup } : {}) })
      }
      child.on('error', () => done(1))
      child.on('close', (code) => done(code === 0 ? 0 : (code && code > 0 ? code : 1)))
    })

    if (opts.dryRun) {
      const dryRunArgs = [bizDaily, '--date', date, '--engine', 'local', '--dry-run']
      for (const source of opts.source || []) dryRunArgs.push('--source', source)
      for (const file of opts.articlesJson || []) dryRunArgs.push('--articles-json', file)
      for (const url of opts.rssFeed || []) dryRunArgs.push('--rss-feed', url)
      if (opts.rssOpml) dryRunArgs.push('--rss-opml', opts.rssOpml)
      const child = spawn(getPythonCommand(), dryRunArgs, {
        windowsHide: true,
        stdio: opts.json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        env: pythonProcessEnv(),
      })
      if (opts.json) {
        child.stdout?.pipe(process.stderr)
        child.stderr?.pipe(process.stderr)
      }
      let failedToSpawn = false
      child.once('error', () => { failedToSpawn = true })
      child.once('close', (code) => {
        const ok = !failedToSpawn && code === 0
        if (opts.json) console.log(JSON.stringify({ success: ok, dryRun: true, date, aiEnabled: false }))
        else if (!ok) console.error(chalk.red('日报预览未完成'))
        if (!ok) process.exitCode = code && code > 0 ? code : 1
      })
      return
    }

    if (opts.json && !opts.yes) {
      console.log(JSON.stringify({
        success: false,
        code: 'CONFIRMATION_REQUIRED',
        action: 'daily.generate',
        date,
        aiEnabled: !noAi,
      }))
      process.exit(1)
    }

    if (!apiKey && !noAi && (opts.summary !== false || !opts.skipClassify)) {
      if (opts.json) {
        console.log(JSON.stringify({ success: false, code: 'AI_KEY_REQUIRED', error: 'AI 已启用但未配置 API key' }))
        process.exit(1)
      }
      console.log(chalk.red('\n❌ 缺少 DeepSeek API key'))
      console.log(chalk.gray('  用法: weflow-cli daily --api-key <key>'))
      console.log(chalk.gray('  或设环境变量: set DEEPSEEK_API_KEY=<key>\n'))
      process.exit(1)
    }

    if (!opts.date && !opts.yesterday) {
      const previous = new Date(now)
      previous.setDate(previous.getDate() - 1)
      const previousDate = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}-${String(previous.getDate()).padStart(2, '0')}`
      if (!opts.dryRun && !isComplete(previousDate)) {
        dailyLog(chalk.yellow(`\n⚠️ 昨日报不完整，先补生成 ${previousDate}...`))
        const previous = await runPipeline(previousDate)
        const previousCode = previous.code
        const previousArtifacts = evaluateDailyArtifacts(artifactStatus(previousDate), previous.steps ?? [])
        const previousComplete = previousArtifacts.readme && previousArtifacts.articleIndex && previousArtifacts.reader
        if (previousCode !== 0 || !previousComplete) {
          if (opts.json) {
            console.log(JSON.stringify({ success: false, code: 'PREVIOUS_DAILY_INCOMPLETE', date, previousDate }))
            process.exit(previousCode || 1)
          }
          console.log(chalk.red(`\n✗ 昨日报补生成失败或仍不完整，已停止当天日报生成。`))
          process.exit(previousCode || 1)
        }
        if (hasFailedCleanup(previous.cleanup)) {
          dailyLog(chalk.yellow(`\n⚠️ 昨日报补生成的图片清理未成功，原图可能仍保留在 output/biz-daily/${previousDate}/images/`))
        }
        dailyLog(chalk.green(`\n✓ 昨日报已补齐: output/biz-daily/${previousDate}/`))
      }
    }

    const run = await runPipeline(date)
    const code = run.code
    if (code === 0) {
      // A5：产物必须由**本次**运行生成；旧 HTML 仍在也不能把本次 HTML 失败当成功。
      const artifactsFull = evaluateDailyArtifacts(artifactStatus(date), run.steps ?? [])
      const artifacts = {
        readme: artifactsFull.readme, articleIndex: artifactsFull.articleIndex, reader: artifactsFull.reader,
      }
      const complete = artifacts.readme && artifacts.articleIndex && artifacts.reader
      const cleanupFailed = hasFailedCleanup(run.cleanup)
      // 邮件只依赖 `.articles.json`（逐篇摘要已经由 biz_daily 写好），所以放在生成之后、
      // 与"是否完整"无关：不完整时也先把已有的发出去，用户不至于什么都收不到。
      let mail: { ok: boolean; code: number } | null = null
      if (opts.email) {
        const mailArgs = [dailyMail, '--date', date]
        if (opts.mailTo) mailArgs.push('--to', String(opts.mailTo))
        dailyLog(chalk.cyan('\n📧 正在按主题整理并发邮件...'))
        mail = await runMailStep({
          spawn, python: getPythonCommand(), script: dailyMail, args: mailArgs, env: pythonProcessEnv(apiKey),
          json: !!opts.json,
        })
        if (mail && !mail.ok) dailyLog(chalk.yellow('邮件步骤未成功，发送结果未确认。请先核对记录，避免重复发送。'))
      }
      if (opts.json) {
        console.log(JSON.stringify({
          success: complete,
          code: complete ? null : 'DAILY_OUTPUT_INCOMPLETE',
          date,
          aiEnabled: !noAi,
          output: `output/biz-daily/${date}`,
          artifacts,
          ...(run.steps ? { steps: run.steps } : {}),
          ...(run.cleanup !== undefined ? { cleanup: run.cleanup } : {}),
          ...(sourceSummary(date) ? { sourceSummary: sourceSummary(date) } : {}),
          mail,
        }, null, 2))
        if (!complete) process.exit(1)
        return
      }
      if (!complete) {
        const missing = Object.entries(artifacts).filter(([, ok]) => !ok).map(([name]) => name)
        console.error(chalk.yellow(`日报产物不完整，缺少或为空 · ${missing.join(' / ')}`))
        const sourceLine = formatDailySourceSummary(sourceSummary(date))
        if (sourceLine) console.error(chalk.gray(`  ${sourceLine}`))
        if (cleanupFailed) console.error(chalk.yellow('  ⚠️ 图片清理未成功：原图可能仍保留在当天 images/（详见本机 pipeline 结果或日志）'))
        process.exitCode = 1
        return
      }
      console.log(chalk.green(`\n✓ 日报文件已就绪 · output/biz-daily/${date}/`))
      const sourceLine = formatDailySourceSummary(sourceSummary(date))
      if (sourceLine) console.log(chalk.gray(`  ${sourceLine}`))
      if (cleanupFailed) console.error(chalk.yellow('  ⚠️ 图片清理未成功：原图可能仍保留在当天 images/（详见本机 pipeline 结果或日志）'))
      // 邮件脚本已在交互终端说明发送或同日跳过。退出 0 本身不能证明新发了邮件。
      if (process.stdout.isTTY && !mail) {
        console.log(chalk.gray(`  下一步  预览本地阅读器的启动设置  weflow-cli daily-server --date ${date} --dry-run`))
      }
    } else {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'DAILY_PIPELINE_FAILED', date, aiEnabled: !noAi }))
      process.exit(code || 1)
    }
  })

const dailyFavoritesCmd = new Command('favorites')
  .description('同步或调整日报阅读器中的本地收藏')

const runDailyFavorites = async (
  date: string,
  root: string,
  changes: string[],
  action: string,
  opts: { dryRun?: boolean; yes?: boolean; json?: boolean },
) => {
  requireCliDate(date, opts.json)
  const script = join(resolvePackageRoot(), 'scripts', 'sync_fav.py')
  const itemCount = changes.length > 0 ? Math.max(0, changes.length - 1) : 0
  await runConfirmedPythonMutation({
    action,
    script,
    args: ['--date', date, '--root', root, ...changes],
    cliOptions: opts,
    preview: { dateSpecified: true, itemCount, modifiesFavoriteState: true },
    confirmationMessage: `确认更新当日日报收藏${itemCount ? `（${itemCount} 项）` : ''}？`,
  })
}

const dailyFavoriteOptions = (command: Command, opts: Record<string, any>): Record<string, any> => {
  const dailyOpts = command.parent?.parent?.opts() || {}
  return {
    ...opts,
    date: opts.date || dailyOpts.date,
    dryRun: !!(opts.dryRun || dailyOpts.dryRun),
    json: !!(opts.json || dailyOpts.json),
  }
}

dailyFavoritesCmd
  .command('sync')
  .description('按阅读器保存的收藏状态同步本地收藏目录')
  .option('-d, --date <YYYY-MM-DD>', '日报日期')
  .option('--root <dir>', '日报输出根目录', './output/biz-daily')
  .option('--dry-run', '仅预览，不读取状态或修改收藏目录')
  .option('--yes', '确认同步收藏目录')
  .option('--json', '输出机器可读结果，不返回文章或本地路径')
  .action(async (opts, command) => {
    const merged = dailyFavoriteOptions(command, opts)
    await runDailyFavorites(merged.date || defaultDailyDate(), merged.root, [], 'daily.favorites.sync', merged)
  })

dailyFavoritesCmd
  .command('add <article>')
  .description('添加日报文章到本地收藏')
  .option('--article <path>', '额外添加一篇文章，可重复使用', (value: string, previous: string[]) => [...previous, value], [] as string[])
  .option('-d, --date <YYYY-MM-DD>', '日报日期')
  .option('--root <dir>', '日报输出根目录', './output/biz-daily')
  .option('--dry-run', '仅预览，不修改收藏')
  .option('--yes', '确认添加收藏')
  .option('--json', '输出机器可读结果，不返回文章或本地路径')
  .action(async (article, opts, command) => {
    const merged = dailyFavoriteOptions(command, opts)
    const articles = [article, ...(merged.article as string[])]
    await runDailyFavorites(merged.date || defaultDailyDate(), merged.root, ['--add', ...articles], 'daily.favorites.add', merged)
  })

dailyFavoritesCmd
  .command('remove <article>')
  .description('从本地收藏中移除日报文章')
  .option('--article <path>', '额外移除一篇文章，可重复使用', (value: string, previous: string[]) => [...previous, value], [] as string[])
  .option('-d, --date <YYYY-MM-DD>', '日报日期')
  .option('--root <dir>', '日报输出根目录', './output/biz-daily')
  .option('--dry-run', '仅预览，不修改收藏')
  .option('--yes', '确认移除收藏')
  .option('--json', '输出机器可读结果，不返回文章或本地路径')
  .action(async (article, opts, command) => {
    const merged = dailyFavoriteOptions(command, opts)
    const articles = [article, ...(merged.article as string[])]
    await runDailyFavorites(merged.date || defaultDailyDate(), merged.root, ['--remove', ...articles], 'daily.favorites.remove', merged)
  })

program.commands.find(c => c.name() === 'daily')?.addCommand(dailyFavoritesCmd)
}
