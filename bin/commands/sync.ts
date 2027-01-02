/**
 * sync 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { chatService } from '../../src/services/chatService.js'
import { effectiveCoverage } from '../../src/services/readCoverage.js'
import { configService } from '../../src/services/configService.js'
import { probeCursorReadiness } from '../../src/services/cursorProbe.js'
import { SyncRangeRequiredError, messageTimeBounds, runSync } from '../../src/services/syncService.js'
import { SYNC_SCHEMA, SYNC_SOURCE, syncStateStore } from '../../src/services/syncState.js'
import { DateRangeError, parseLocalDateOrIso } from '../../src/utils/dateRange.js'
import { resolveTalker as resolveTalkerCore } from '../../src/utils/talkerUtils.js'
import { parseCliInteger } from '../cliHelpers.js'

export type SyncRunOutcomeKind = 'complete' | 'pending' | 'partial' | 'failed'

export interface SyncRunOutcome {
  kind: SyncRunOutcomeKind
  mark: '✓' | '!' | '✗'
  label: string
  tone: 'green' | 'yellow' | 'red'
  /** 人读标题（不含前导换行）。 */
  line: string
  /** 标题下方的唯一一条人读指引；机器输出不包含这些文案。 */
  note?: string
}

export interface SyncRunOutcomeInput {
  success?: boolean
  code?: string
  partial?: boolean
  coverage?: string
  cumulativeCoverage?: string | null
  pendingCoverage?: { coverage?: string } | null
  failure?: { message?: string; next?: string } | null
  recordsReturned: number
  recordsRead: number
  recordsDeduplicated: number
}

/**
 * 同步结果的人读标题与指引（纯函数，不读文件、不联网）。
 *
 * 标题、符号、颜色和明细必须来自同一份状态：
 * - 读取失败：`✗`，不宣称完成，也不出现重放指引；
 * - 本次 partial：`✗`，部分完成，明细提示未推进成功时间；
 * - 本次已读完但累计有 pending 缺口：`!`（待确认）或 `✗`（累计 partial），
 *   标题不再说“同步完成”，指引只指向 `sync status` 与既有重放口径；
 * - 完整成功：`✓ 同步完成`。
 */
export function syncRunOutcome(result: SyncRunOutcomeInput): SyncRunOutcome {
  const counts = `${result.recordsReturned}/${result.recordsRead} 条（去重 ${result.recordsDeduplicated}）`

  if (result.code === 'SYNC_READ_FAILED') {
    return {
      kind: 'failed',
      mark: '✗',
      label: '同步读取失败',
      tone: 'red',
      line: `✗ 同步读取失败，本次未更新检查点与成功时间（${result.failure?.message || '读取失败'}）`,
      ...(result.failure?.next ? { note: `下一步：${result.failure.next}` } : {}),
    }
  }
  if (result.success === false && !result.partial) {
    return {
      kind: 'failed',
      mark: '✗',
      label: '同步未成功',
      tone: 'red',
      line: `✗ 同步未成功 · ${counts}`,
    }
  }

  const hasPending = !!result.pendingCoverage
  let cumulative = String(result.cumulativeCoverage || 'unverified')
  // pending 存在时累计覆盖不可能是 complete；不一致的输入按 pending 自身档位降级，
  // 避免出现 `✓` 配“累计覆盖待确认”这种自相矛盾的标题。
  if (hasPending && cumulative === 'complete') {
    cumulative = result.pendingCoverage?.coverage === 'partial' ? 'partial' : 'unverified'
  }

  if (result.partial) {
    return {
      kind: 'partial',
      mark: '✗',
      label: '同步部分完成',
      tone: 'yellow',
      line: `✗ 同步部分完成 · ${counts}`,
      note: '本次为部分完成，未推进成功时间；用 sync status 查看详情。',
    }
  }

  if (hasPending || cumulative !== 'complete') {
    const partialGap = cumulative === 'partial'
    const mark = partialGap ? '✗' : '!'
    const label = partialGap ? '本次已处理，累计覆盖仍不完整' : '本次已处理，累计覆盖待确认'
    return {
      kind: 'pending',
      mark,
      label,
      tone: 'yellow',
      line: `${mark} ${label} · ${counts}`,
      note: '本次窗口已读，但累计仍有未确认历史；用 sync status 查看待补范围，按原 --since（或 --full）重放。',
    }
  }

  return {
    kind: 'complete',
    mark: '✓',
    label: '同步完成',
    tone: 'green',
    line: `✓ 同步完成 · ${counts}`,
  }
}

export function registerSyncCommands(program: Command): void {
  // ==================== sync ====================
  // 增量同步检查点。契约见 docs/SYNC_CONTRACT.md, 边界见 D-029。
  // 不宣称「稳定游标」: D-027 要求它在所有后端支持前不得对外宣称,
  // 这里只做重叠时间窗 + 本地去重。
  const syncCmd = program.command('sync').description('本地消息同步检查点（重叠窗口读取与覆盖报告）')

  syncCmd
    .command('run <talker>')
    .description('执行一次同步并写入检查点')
    .option('--since <date>', '起始日期或 ISO 时间（首次运行需要）')
    .option('--full', '读取全部历史（首次运行需要；耗时可能较长）')
    .option('--overlap <seconds>', '重叠窗口秒数', '300')
    .option('-n, --limit <number>', '本次最多读取条数（0=不限）', '0')
    .option('--dry-run', '仅预览，不读取消息、不写状态')
    .option('--yes', '确认执行')
    .option('--json', '输出机器可读结果')
    .option('--non-interactive', '禁止交互确认')
    .action(async (talker: string, opts) => {
      const overlap = parseCliInteger(opts.overlap, 'overlap', 0, 86400, !!opts.json)
      const limit = parseCliInteger(opts.limit, 'limit', 0, 1_000_000, !!opts.json)

      let since: number | undefined
      if (opts.since) {
        try {
          since = parseLocalDateOrIso(opts.since)
        } catch (error) {
          const message = error instanceof DateRangeError ? error.message : '日期格式无效'
          if (opts.json) { console.log(JSON.stringify({ success: false, code: 'INVALID_DATE', error: message })); process.exit(1) }
          console.error(chalk.red(`✗ ${message}`))
          process.exit(1)
        }
      }
      if (opts.full && since !== undefined) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', error: '--since 与 --full 不能同时使用' })); process.exit(1) }
        console.error(chalk.red('✗ --since 与 --full 不能同时使用'))
        process.exit(1)
      }

      // Preview deliberately does not resolve the talker: that reads the
      // database, and a preview must not touch local data (D-025).
      const prior = (() => {
        try { return syncStateStore.read(SYNC_SOURCE, talker) } catch { return null }
      })()
      const preview = {
        success: true,
        dryRun: true,
        action: 'sync.run',
        schema: SYNC_SCHEMA,
        source: SYNC_SOURCE,
        talkerResolved: false,
        hasCheckpoint: !!prior,
        window: {
          from: since ?? prior?.checkpoint.newestCreateTime ?? null,
          overlapSeconds: overlap,
          full: !!opts.full,
        },
        estimatedRecords: prior?.recordsRead ?? null,
        readsLocalChat: true,
        writesLocalState: true,
        stableCursor: false,
      }

      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify(preview))
        else {
          console.log(chalk.cyan('\n同步预览'))
          console.log(chalk.gray(`  范围: ${opts.full ? '全部历史' : since ? new Date(since * 1000).toLocaleString() : '上次检查点'}`))
          console.log(chalk.gray(`  重叠窗口: ${overlap} 秒`))
          console.log(chalk.gray('  将读取本地聊天记录并写入同步检查点，不调用 AI。\n'))
        }
        return
      }

      if (!opts.yes) {
        if (opts.json) {
          console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'CONFIRMATION_REQUIRED' }))
          process.exit(1)
        }
        if (opts.nonInteractive) {
          console.error(chalk.red('✗ 非交互模式需要 --yes'))
          process.exit(1)
        }
        const { confirmed } = await prompt([{
          type: 'confirm',
          name: 'confirmed',
          message: opts.full
            ? '将读取该会话的全部历史消息，可能耗时数分钟。继续吗？'
            : '将读取指定范围内的消息并写入本地同步检查点。继续吗？',
          default: false,
        }])
        if (!confirmed) {
          console.log(chalk.gray('已取消'))
          return
        }
      }

      if (!configService.isConfigured()) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
        console.error(chalk.red('✗ 未完成初始化，请先运行 weflow-cli init'))
        process.exit(1)
      }

      let resolvedTalker = ''
      try {
        resolvedTalker = await resolveTalkerCore(talker, { interactive: !opts.nonInteractive })
      } catch {
        resolvedTalker = ''
      }
      if (!resolvedTalker) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', error: '未找到该会话' })); process.exit(1) }
        console.error(chalk.red('✗ 未找到该会话'))
        process.exit(1)
      }
      // A display name is nicety only; the state is keyed by the resolved id.
      let displayName = resolvedTalker
      try {
        const match = (await chatService.listSessions()).find(s => s.username === resolvedTalker)
        if (match?.displayName && match.displayName !== resolvedTalker) displayName = match.displayName
      } catch { /* keep the id */ }

      try {
        const result = await runSync(resolvedTalker, {
          since, full: !!opts.full, overlapSeconds: overlap, limit,
          scope: displayName,
          read: (who, howMany, from) => chatService.getMessagesWithShards(who, howMany, 0, from),
        })
        if (opts.json) {
          console.log(JSON.stringify({
            success: result.success,
            ...(result.code ? { code: result.code } : {}),
            action: result.action,
            schema: SYNC_SCHEMA,
            source: SYNC_SOURCE,
            scope: result.scope,
            talker: resolvedTalker,
            window: result.window,
            recordsRead: result.recordsRead,
            recordsDeduplicated: result.recordsDeduplicated,
            recordsReturned: result.recordsReturned,
            shards: result.shards,
            coverage: result.coverage,
            cumulativeCoverage: result.cumulativeCoverage,
            pendingCoverage: result.pendingCoverage,
            mayHaveMore: result.mayHaveMore,
            partial: result.partial,
            warnings: result.warnings,
            ...(result.failure ? { failure: result.failure } : {}),
            jobId: result.jobId,
          }))
          if (!result.success) process.exit(1)
          return
        }
        const outcome = syncRunOutcome(result)
        if (result.code === 'SYNC_READ_FAILED') {
          console.error(chalk.red(`\n${outcome.line}`))
          if (outcome.note) console.error(chalk.yellow(`  ${outcome.note}`))
          for (const warning of result.warnings) console.log(chalk.yellow(`  ⚠ ${warning}`))
          console.log('')
          process.exit(1)
          return
        }
        const paint = outcome.tone === 'green' ? chalk.green : outcome.tone === 'red' ? chalk.red : chalk.yellow
        console.log(paint(`\n${outcome.line}`))
        console.log(chalk.gray(`  覆盖: 本次 ${result.coverage} · 累计 ${result.cumulativeCoverage}  ·  分片: ${result.shards?.opened ?? '?'} 读 / ${result.shards?.failed ?? 0} 失败`))
        for (const warning of result.warnings) console.log(chalk.yellow(`  ⚠ ${warning}`))
        if (outcome.note) console.log(chalk.yellow(`  ${outcome.note}`))
        console.log('')
        if (!result.success) process.exit(1)
      } catch (error: any) {
        if (error instanceof SyncRangeRequiredError) {
          if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SYNC_RANGE_REQUIRED', error: error.message })); process.exit(1) }
          console.error(chalk.red(`✗ ${error.message}`))
          process.exit(1)
        }
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SYNC_FAILED', error: '同步失败' })); process.exit(1) }
        console.error(chalk.red(`✗ 同步失败: ${error?.message || error}`))
        process.exit(1)
      }
    })

  syncCmd
    .command('status [talker]')
    .description('查看同步检查点与最近任务')
    .option('--json', '输出 JSON 格式')
    .action(async (talker: string | undefined, opts) => {
      // No database access: this has to work while the database is locked.
      let states: any[] = []
      try { states = syncStateStore.list() } catch { states = [] }
      const lastJob = syncStateStore.recentJobs(1)[0] ?? null

      if (talker) {
        const match = states.find(s => s.talker === talker || s.scope === talker)
        if (!match) {
          if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SYNC_STATE_NOT_FOUND', error: '没有该会话的同步记录' })); process.exit(1) }
          console.error(chalk.red('✗ 没有该会话的同步记录'))
          process.exit(1)
        }
        const cumulative = effectiveCoverage(match.coverage, match.pendingCoverage ?? null)
        const pending = match.pendingCoverage ?? null
        if (opts.json) {
          console.log(JSON.stringify({
            success: true, schema: SYNC_SCHEMA,
            coverage: cumulative, lastRunCoverage: match.coverage, pendingCoverage: pending,
            state: {
              ...match,
              coverage: cumulative,
              lastRunCoverage: match.coverage,
              pendingCoverage: pending,
            },
            lastJob,
          }))
          return
        }
        console.log(chalk.cyan(`\n同步记录 — ${match.scope}`))
        console.log(chalk.gray(`  覆盖: ${match.coveredFrom || '—'} ~ ${match.coveredTo || '—'}`))
        console.log(chalk.gray(`  可信度: ${cumulative}  ·  本次: ${match.coverage}  ·  分片 ${match.shardsRead} 读 / ${match.shardsFailed} 失败`))
        if (pending) {
          console.log(chalk.yellow(`  待补齐: ${pending.from === null ? '全历史' : pending.from} ~ ${pending.to ?? '—'}（${pending.reasons.join(', ')}）；请按原 --since 重放，全历史需 --full`))
        }
        console.log(chalk.gray(`  上次成功: ${match.lastSuccessfulRun || '—'}  ·  上次尝试: ${match.lastAttempt || '—'}\n`))
        return
      }

      if (opts.json) {
        console.log(JSON.stringify({
          success: true,
          schema: SYNC_SCHEMA,
          stableCursor: false,
          scopes: states.map(s => ({
            source: s.source, scope: s.scope, talker: s.talker,
            lastSuccessfulRun: s.lastSuccessfulRun, lastAttempt: s.lastAttempt,
            coveredFrom: s.coveredFrom, coveredTo: s.coveredTo,
            recordsRead: s.recordsRead, recordsDeduplicated: s.recordsDeduplicated,
            // `coverage` is cumulative (a pending old gap outranks a clean last
            // run); `lastRunCoverage` preserves the run's own result.
            coverage: effectiveCoverage(s.coverage, s.pendingCoverage ?? null),
            lastRunCoverage: s.coverage,
            pendingCoverage: s.pendingCoverage ?? null,
            shardsRead: s.shardsRead, shardsFailed: s.shardsFailed,
            mayHaveMore: s.mayHaveMore, warnings: s.warnings,
          })),
          lastJob,
        }))
        return
      }
      if (!states.length) {
        console.log(chalk.gray('\n还没有任何同步记录。首次运行: weflow-cli sync run <会话> --since <日期>\n'))
        return
      }
      console.log(chalk.cyan(`\n同步记录 (${states.length} 个会话):\n`))
      for (const s of states) {
        const cov = effectiveCoverage(s.coverage, s.pendingCoverage ?? null)
        const mark = cov === 'complete' ? '✓' : cov === 'unverified' ? '!' : '✗'
        const pending = s.pendingCoverage
          ? chalk.yellow(`  未补齐: ${s.pendingCoverage.from === null ? '全历史' : s.pendingCoverage.from} ~ ${s.pendingCoverage.to ?? '—'}（需重放覆盖）`)
          : ''
        console.log(`  ${mark} ${s.scope}  ${chalk.gray(`${s.coveredFrom || '—'} ~ ${s.coveredTo || '—'}  分片 ${s.shardsRead}/${s.shardsFailed} 失败`)}${pending}`)
      }
      console.log('')
    })

  syncCmd
    .command('verify <talker>')
    .description('核对检查点与当前数据的边界')
    .option('--json', '输出 JSON 格式')
    .action(async (talker: string, opts) => {
      // Read-only: it writes nothing, so it needs no confirmation - the same
      // posture as `messages`.
      if (!configService.isConfigured()) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
        console.error(chalk.red('✗ 未完成初始化'))
        process.exit(1)
      }
      let state: any = null
      try { state = syncStateStore.read(SYNC_SOURCE, talker) } catch { state = null }
      if (!state) state = syncStateStore.list().find(s => s.scope === talker) ?? null
      if (!state) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SYNC_STATE_NOT_FOUND', error: '没有该会话的同步记录' })); process.exit(1) }
        console.error(chalk.red('✗ 没有该会话的同步记录'))
        process.exit(1)
      }

      const checks: Array<Record<string, unknown>> = [{ name: 'checkpoint-present', ok: true }]

      // Re-read and compare. This is the count summary of §4.4 in the absence
      // of a local index.
      const read = await chatService.getMessagesWithShards(state.talker, 0, 0)
      checks.push({ name: 'read-ok', ok: !read.failure, ...(read.failure ? { code: read.failure.code } : {}) })
      const fromSeconds = state.coveredFrom ? Math.floor(Date.parse(state.coveredFrom) / 1000) : null
      const inWindow = fromSeconds === null
        ? read.messages
        : read.messages.filter(m => Number(m.createTime) >= fromSeconds)
      checks.push({ name: 'window-re-readable', ok: inWindow.length > 0, returned: inWindow.length })

      const { newest } = messageTimeBounds(read.messages)
      checks.push({
        name: 'newest-message-present',
        ok: newest !== null && newest >= (state.checkpoint?.newestCreateTime ?? 0),
        recorded: state.checkpoint?.newestCreateTime ?? null,
        observed: newest,
      })

      if (read.shards) {
        checks.push({ name: 'shards-readable', ok: read.shards.failed === 0,
                      scanned: read.shards.scanned, failed: read.shards.failed })
      } else {
        // Neither a pass nor a failure: this backend simply cannot say.
        checks.push({ name: 'shards-readable', ok: true, skipped: true,
                      reason: 'backend-does-not-report-shards' })
      }

      // 对照检查点里曾读到本会话的分片：消失、打不开、读失败或行数变少都算"待核"，
      // 恢复后再通过。verify 只读、不改状态文件；但返回的 coverage 不能仍是 complete。
      const recordedContributors = ((state.shards?.items ?? []) as Array<Record<string, any>>).filter(i =>
        i && i.opened && !i.reason &&
        ((typeof i.rowsForTalker === 'number' && i.rowsForTalker > 0) ||
         (i.rowsForTalker == null && i.hasTalkerTable === true)))
      let recordedShardGap = false
      if (recordedContributors.length) {
        if (!read.shards) {
          checks.push({ name: 'recorded-shards-readable', ok: true, skipped: true,
                        reason: 'backend-does-not-report-shards' })
        } else {
          const current = new Map((read.shards.items || []).map(i => [String(i.name || ''), i]))
          const missing: string[] = []
          const unreadable: string[] = []
          const rowsDropped: string[] = []
          for (const recorded of recordedContributors) {
            const name = String(recorded.name || '')
            const now = current.get(name)
            if (!now) { missing.push(name); continue }
            if (!now.opened || !!now.reason) { unreadable.push(name); continue }
            if (typeof recorded.rowsForTalker === 'number' && typeof now.rowsForTalker === 'number'
                && now.rowsForTalker < recorded.rowsForTalker) rowsDropped.push(name)
          }
          const ok = missing.length === 0 && unreadable.length === 0 && rowsDropped.length === 0
          if (!ok) recordedShardGap = true
          checks.push({
            name: 'recorded-shards-readable', ok,
            recorded: recordedContributors.length,
            ...(missing.length ? { missing } : {}),
            ...(unreadable.length ? { unreadable } : {}),
            ...(rowsDropped.length ? { rowsDropped } : {}),
          })
        }
      }

      const pending = state.pendingCoverage ?? null
      checks.push({
        name: 'pending-coverage', ok: !pending,
        ...(pending ? {
          coverage: pending.coverage,
          from: pending.from, to: pending.to, reasons: pending.reasons,
        } : {}),
      })
      const cumulative = recordedShardGap ? 'unverified' : effectiveCoverage(state.coverage, pending)
      const success = checks.every(c => c.ok || c.skipped)
      if (opts.json) {
        console.log(JSON.stringify({
          success, schema: SYNC_SCHEMA, scope: state.scope,
          coverage: cumulative, lastRunCoverage: state.coverage,
          pendingCoverage: pending, checks,
        }))
        if (!success) process.exit(1)
        return
      }
      console.log(chalk.cyan(`\n核对 — ${state.scope}\n`))
      for (const check of checks) {
        const mark = check.skipped ? '–' : check.ok ? '✓' : '✗'
        const gapParts: string[] = []
        if (check.name === 'recorded-shards-readable' && !check.ok) {
          if ((check.missing as string[] | undefined)?.length) gapParts.push(`消失：${(check.missing as string[]).join('、')}`)
          if ((check.unreadable as string[] | undefined)?.length) gapParts.push(`读不出：${(check.unreadable as string[]).join('、')}`)
          if ((check.rowsDropped as string[] | undefined)?.length) gapParts.push(`行数变少：${(check.rowsDropped as string[]).join('、')}`)
        }
        console.log(`  ${mark} ${check.name}${check.skipped ? chalk.gray(` (跳过: ${check.reason})`) : ''}`
          + (gapParts.length ? chalk.gray(`（${gapParts.join('；')}）`) : ''))
      }
      console.log('')
      if (!success) process.exit(1)
    })

  // 稳定游标的"路径可见"探针（D-027）。只读、本地、无确认门——与 `check` 同一副姿态：
  // 它是诊断，不是副作用。`stableCursor` 的结论**不会**因为它翻 true；它做的是把
  // "还差什么"逐条摊开给下游（she-love-me、MCP 客户端）看。
  syncCmd
    .command('cursor-probe')
    .description('探测当前消息后端离稳定增量游标还差什么（只读，NT 后端带实测采样）')
    .option('--json', '输出 JSON 格式')
    .option('--tables-per-shard <n>', '每分片采样的会话表数量（schema 检查始终全量）', '5')
    .option('--rows-per-table <n>', '每张表两端各采样的行数', '500')
    .action(async (opts) => {
      const parseBound = (raw: string, label: string): number | undefined => {
        const n = Number(raw)
        if (!Number.isInteger(n) || n < 1 || n > 10_000) {
          if (opts.json) { console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', error: `${label} 必须是 1-10000 的整数` })); process.exit(1) }
          console.error(chalk.red(`✗ ${label} 必须是 1-10000 的整数`))
          process.exit(1)
        }
        return n
      }
      let report
      try {
        report = await probeCursorReadiness({
          tablesPerShard: parseBound(opts.tablesPerShard, '--tables-per-shard'),
          rowsPerTable: parseBound(opts.rowsPerTable, '--rows-per-table'),
        })
      } catch (error: any) {
        if (opts.json) { console.log(JSON.stringify({ success: false, code: 'CURSOR_PROBE_FAILED', error: error?.message || '探测失败' })); process.exit(1) }
        console.error(chalk.red(`✗ 探测失败: ${error?.message || error}`))
        process.exit(1)
      }
      if (opts.json) { console.log(JSON.stringify(report)); return }

      console.log(chalk.cyan('\n稳定游标探针（结论不变：stableCursor = false，D-027）'))
      console.log(chalk.gray(`  后端: ${report.backend ?? '（未配置）'} — ${report.backendNote}`))
      console.log(chalk.gray(`  实测: ${report.probedLive ? `已采样（exhaustive=false）` : '未运行（该后端无实测探针或未初始化）'}`))
      for (const c of report.criteria) {
        const mark = c.met === null ? '?' : c.met ? '✓' : '✗'
        console.log(`  ${mark} ${c.id}`)
        console.log(chalk.gray(`      ${c.detail}`))
      }
      if (report.sample) {
        const sm = report.sample
        console.log(chalk.gray(`  采样: ${sm.rowsSampled} 行 / ${sm.tablesSampled} 表（共 ${sm.tablesTotal} 表，每表两端各 ${sm.rowsPerTable} 行）`))
      }
      console.log('')
    })
}
