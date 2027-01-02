/**
 * One sync pass: pick a window, read it, dedupe, decide coverage, record state.
 *
 * Deliberately not a general job runner - it is the single caller of the sync
 * state contract for now (docs/SYNC_CONTRACT.md, D-029).
 */
import type { Message } from '../types.js'
import type { ShardReport } from '../core/ntCore.js'
import { effectiveCoverage } from './readCoverage.js'
import type { ReadFailure } from './readFailure.js'
import {
  DEFAULT_OVERLAP_SECONDS,
  SYNC_SOURCE,
  JOB_SCHEMA,
  emptySyncState,
  makeJobId,
  syncStateStore,
  type JobRecord,
  type PendingCoverage,
  type SyncCoverage,
  type SyncState,
  type SyncStateStore,
} from './syncState.js'

/** A window wider than this is worth warning about: the read is not bounded. */
export const WIDE_WINDOW_SECONDS = 90 * 24 * 3600

export class SyncRangeRequiredError extends Error {
  readonly code = 'SYNC_RANGE_REQUIRED'
  constructor() {
    super('首次同步需要 --since <日期> 或 --full')
    this.name = 'SyncRangeRequiredError'
  }
}

/**
 * Stable identity for one message.
 *
 * `serverId` wins when nonzero; otherwise `localId` is paired with
 * `createTime`. A bare `localId` is never an identity - it restarts in every
 * shard, which is the whole reason D-014 exists.
 *
 * `shard` is intentionally absent: messages do not carry it, adding one would
 * touch the fenced export contract, and overlap dedup does not need it (the
 * same message read twice yields the same serverId or the same pair).
 */
export function messageIdentity(source: string, talker: string, message: Message): string {
  const serverId = String(message.serverId ?? '').trim()
  if (serverId && serverId !== '0') return `${source}|${talker}|s:${serverId}`
  return `${source}|${talker}|l:${message.localId}|t:${message.createTime}`
}

export interface WindowOptions {
  since?: number
  full?: boolean
  overlapSeconds?: number
  now?: number
}

export interface SyncWindow {
  from: number | null
  to: number
  overlapSeconds: number
  full: boolean
}

/**
 * Work out what to read.
 *
 * Without a prior checkpoint there is nothing to resume from, so the caller
 * must say how far back to go - guessing "everything" would silently turn a
 * routine sync into a full-history read.
 */
export function computeWindow(prior: SyncState | null, options: WindowOptions): SyncWindow {
  const overlapSeconds = options.overlapSeconds ?? prior?.checkpoint.overlapSeconds
    ?? DEFAULT_OVERLAP_SECONDS
  const to = options.now ?? Math.floor(Date.now() / 1000)

  if (options.full) {
    return { from: null, to, overlapSeconds, full: true }
  }
  if (options.since !== undefined) {
    return { from: options.since, to, overlapSeconds, full: false }
  }
  const newest = prior?.checkpoint.newestCreateTime
  if (prior && typeof newest === 'number') {
    // Back up by the overlap: a second-resolution timestamp is not a cursor,
    // so the boundary messages have to be read again and deduplicated.
    return { from: Math.max(0, newest - overlapSeconds), to, overlapSeconds, full: false }
  }
  throw new SyncRangeRequiredError()
}

/** Drop repeats the overlap window re-read. */
export function dedupeMessages(
  messages: Message[], source: string, talker: string,
): { unique: Message[]; duplicateCount: number } {
  const seen = new Set<string>()
  const unique: Message[] = []
  for (const message of messages) {
    const identity = messageIdentity(source, talker, message)
    if (seen.has(identity)) continue
    seen.add(identity)
    unique.push(message)
  }
  return { unique, duplicateCount: messages.length - unique.length }
}

/**
 * 时间极值用循环求，不用 `Math.max(...arr)`：十几万条消息时展开成实参会栈溢出
 * （`RangeError: Maximum call stack size exceeded`），同步与 `sync verify` 都会挂。
 */
export function messageTimeBounds(
  messages: Array<{ createTime?: unknown }>,
): { newest: number | null; oldest: number | null } {
  let newest: number | null = null
  let oldest: number | null = null
  for (const message of messages) {
    const t = Number(message.createTime) || 0
    if (newest === null || t > newest) newest = t
    if (oldest === null || t < oldest) oldest = t
  }
  return { newest, oldest }
}

/**
 * Decide how much of the read we can stand behind.
 *
 * `partial` is the only value that must not be reported as success.
 *
 * A short-page truncation cannot occur here because this pass reads in one
 * call rather than paging; `collectMessagesInRangeDetailed` detects that case
 * for the paged readers and is where a future revision of this should look.
 */
export function deriveCoverage(input: {
  shards?: ShardReport
  mayHaveMore: boolean
}): SyncCoverage {
  if (input.mayHaveMore) return 'partial'
  // Any per-shard reason means those rows were not read: a fault after opening
  // (READ_FAILED), a table the reader can name nothing in (SCHEMA_MISMATCH), or
  // a window the shard cannot express (WINDOW_UNAVAILABLE). Coverage is about
  // whether the range was read, so all of them make it partial. A shard read
  // with columns missing is *not* one of these - its rows did come back.
  // A shard that never opened is a different answer and stays 'unverified'
  // below: nothing is known about its rows either way, which is not the same
  // claim as knowing they were missed.
  const anyShardUnread = input.shards?.items.some(item => item.opened && item.reason)
  if (anyShardUnread) return 'partial'
  if (!input.shards) return 'unverified'
  // A shard that never opened is not knowable either way; say so rather than
  // claiming completeness or declaring failure.
  if (input.shards.failed > 0) return 'unverified'
  return 'complete'
}

/**
 * Merge a new run's gap into the pending coverage and decide whether a clean
 * run has now re-read everything that was still unconfirmed.
 */
export function mergePendingCoverage(
  prior: PendingCoverage | null | undefined,
  input: {
    window: SyncWindow
    coverage: SyncCoverage
    reasons?: string[]
    shards?: ShardReport
    now: string
  },
): PendingCoverage | null {
  const priorPending = prior ?? null
  let pending: PendingCoverage | null = priorPending

  if (input.coverage !== 'complete') {
    const reasons = [...new Set(input.reasons || [])]
    const failed = failedShardNames(input.shards)
    if (!pending) {
      pending = {
        from: input.window.full ? null : input.window.from,
        to: input.window.to,
        coverage: input.coverage,
        reasons,
        failedShards: failed,
        since: input.now,
      }
    } else {
      pending = {
        from: pending.from === null || input.window.full ? null
          : (input.window.from === null ? pending.from : Math.min(pending.from, input.window.from)),
        to: pending.to === null ? input.window.to : Math.max(pending.to, input.window.to),
        coverage: pending.coverage === 'partial' || input.coverage === 'partial'
          ? 'partial' : 'unverified',
        reasons: [...new Set([...pending.reasons, ...reasons])],
        failedShards: [...new Set([...(pending.failedShards || []), ...failed])],
        since: pending.since ?? input.now,
      }
    }
    return pending
  }

  if (!pending) return null
  // One shared coverage rule for full and dated gaps:
  //  - a --full request (window.from === null) covers any pending lower bound,
  //    including a dated one;
  //  - a dated request can only cover a dated pending lower bound it starts
  //    at/before; it can never stand in for a full-history gap (from: null);
  //  - a full-history gap (from: null) still needs the same failed-shard check
  //    below: a vanished failed shard must not look "covered" just because the
  //    second run was --full.
  let coversLower: boolean
  if (input.window.from === null) {
    coversLower = true
  } else if (pending.from === null) {
    coversLower = false
  } else {
    coversLower = input.window.from <= pending.from
  }
  const reachesEnd = pending.to === null || input.window.to >= pending.to
  if (!coversLower || !reachesEnd) return pending
  // A replay only clears the gap if every shard that failed in the gap is
  // present AND opened cleanly now. A shard removed/renamed since then must
  // not turn "its rows were never read" into "everything is covered".
  const required = pending.failedShards || []
  if (required.length) {
    const current = new Map((input.shards?.items || []).map(i => [String(i.name || ''), i]))
    const missing = required.filter(name => {
      const item = current.get(name)
      return !item || !item.opened || !!item.reason
    })
    if (missing.length) {
      return {
        ...pending,
        coverage: pending.coverage === 'partial' ? 'partial' : 'unverified',
        reasons: [...new Set([...pending.reasons, 'shard-missing'])],
      }
    }
  }
  return null
}

/** Basenames of shards that had unread rows (open failure or mid-read reason). */
export function failedShardNames(shards?: ShardReport): string[] {
  if (!shards) return []
  return shards.items
    .filter(i => !i.opened || !!i.reason)
    .map(i => String(i.name || ''))
    .filter(Boolean)
}

/** Aggregate reason codes for state (no shard names/paths/raw errors). */
export function pendingReasonCodes(input: {
  shards?: ShardReport
  coverage: SyncCoverage
  mayHaveMore: boolean
}): string[] {
  const reasons: string[] = []
  if (!input.shards) reasons.push('shard-report-unavailable')
  if (input.shards?.failed) reasons.push('shard-unverified')
  if (input.shards?.items?.some(i => i.opened && (i.reason || (i.missingColumns?.length || 0) > 0))) {
    reasons.push('shard-read-failed')
  }
  if (input.shards && input.shards.scanned <= 0) reasons.push('shard-report-unavailable')
  if (input.mayHaveMore) reasons.push('limit-reached')
  if (input.coverage !== 'complete' && !reasons.length) reasons.push('coverage-incomplete')
  return [...new Set(reasons)]
}

export function buildNextState(input: {
  prior: SyncState | null
  talker: string
  scope: string
  source: string
  window: SyncWindow
  recordsRead: number
  recordsDeduplicated: number
  recordsReturned: number
  newestCreateTime: number | null
  oldestCreateTime: number | null
  shards?: ShardReport
  coverage: SyncCoverage
  mayHaveMore: boolean
  warnings: string[]
  pendingCoverage?: PendingCoverage | null
  now?: number
}): SyncState {
  const state = input.prior ?? emptySyncState(input.talker, input.scope, input.source,
    input.window.overlapSeconds)
  // Same form as coveredFrom/coveredTo: an offset, not a bare Z. A file that
  // mixes the two makes "which local day was this?" unanswerable.
  const stamp = isoFromSeconds(input.now ?? Math.floor(Date.now() / 1000))

  const priorFrom = state.coveredFrom
  let coveredFrom: string | null = priorFrom
  if (input.window.full) {
    // The database's true minimum is not knowable without another query, so
    // this is the oldest row we actually saw and says so in `warnings`.
    coveredFrom = input.oldestCreateTime ? isoFromSeconds(input.oldestCreateTime) : priorFrom
  } else if (input.window.from !== null) {
    const candidate = isoFromSeconds(input.window.from)
    coveredFrom = priorFrom && priorFrom < candidate ? priorFrom : candidate
  }

  return {
    ...state,
    scope: input.scope,
    talker: input.talker,
    source: input.source,
    coveredFrom,
    coveredTo: isoFromSeconds(input.window.to),
    checkpoint: {
      newestCreateTime: input.newestCreateTime ?? state.checkpoint.newestCreateTime,
      overlapSeconds: input.window.overlapSeconds,
    },
    recordsRead: input.recordsRead,
    recordsDeduplicated: input.recordsDeduplicated,
    recordsReturned: input.recordsReturned,
    shardsRead: input.shards?.opened ?? 0,
    shardsFailed: input.shards?.failed ?? 0,
    shards: input.shards
      ? { scanned: input.shards.scanned, opened: input.shards.opened,
          failed: input.shards.failed, items: input.shards.items }
      : { scanned: 0, opened: 0, failed: 0, items: [] },
    coverage: input.coverage,
    mayHaveMore: input.mayHaveMore,
    warnings: input.warnings,
    pendingCoverage: input.pendingCoverage !== undefined
      ? input.pendingCoverage
      : (state.pendingCoverage ?? null),
    // The attempt always advances; the success does not, so a partial run is
    // never mistaken for a good one later.
    lastAttempt: stamp,
    lastSuccessfulRun: input.coverage === 'partial' ? state.lastSuccessfulRun : stamp,
    updatedAt: stamp,
  }
}

function isoFromSeconds(seconds: number): string {
  const date = new Date(seconds * 1000)
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const pad = (value: number) => String(Math.floor(Math.abs(value))).padStart(2, '0')
  const local = new Date(date.getTime() + offsetMinutes * 60_000)
  const body = local.toISOString().slice(0, 19)
  return `${body}${sign}${pad(offsetMinutes / 60)}:${pad(offsetMinutes % 60)}`
}

export interface SyncRunOptions extends WindowOptions {
  source?: string
  scope?: string
  limit?: number
  /**
   * Injected for tests; the CLI wires this to chatService.
   *
   * `from` is a hint that a backend may push into SQL. It is never a
   * correctness guarantee: runSync still applies the window itself, because a
   * backend that cannot honour the lower bound reads everything instead.
   */
  read: (
    talker: string,
    limit: number,
    from: number | null
  ) => Promise<{ messages: Message[]; shards?: ShardReport; failure?: ReadFailure }>
  write?: boolean
  /** Defaults to the real store; tests pass one rooted in a temp directory. */
  store?: SyncStateStore
}

export interface SyncRunResult {
  success: boolean
  code?: string
  action: 'sync.messages'
  scope: string
  window: SyncWindow
  recordsRead: number
  recordsDeduplicated: number
  recordsReturned: number
  shards?: ShardReport
  coverage: SyncCoverage
  /** Cumulative coverage: pending older gaps outrank a clean last run. */
  cumulativeCoverage: SyncCoverage
  pendingCoverage: PendingCoverage | null
  mayHaveMore: boolean
  partial: boolean
  warnings: string[]
  jobId: string | null
  state: SyncState | null
  /** Preserved reader failure for an explicitly failed run (code SYNC_READ_FAILED). */
  failure?: ReadFailure
}

/**
 * Run one pass. Writes state and a job record unless `write: false`.
 *
 * A partial run still writes (the spec forbids discarding usable results) but
 * returns `success: false` with `code: 'SYNC_PARTIAL'` so nothing downstream
 * treats it as complete.
 */
export async function runSync(talker: string, options: SyncRunOptions): Promise<SyncRunResult> {
  const source = options.source ?? SYNC_SOURCE
  const scope = options.scope ?? talker
  const store = options.store ?? syncStateStore
  const prior = store.read(source, talker)
  const window = computeWindow(prior, options)

  const warnings: string[] = []
  if (window.full) warnings.push('full-scan')
  if (window.from !== null && window.to - window.from > WIDE_WINDOW_SECONDS) {
    warnings.push('wide-window')
  }

  const limit = options.limit ?? 0
  const read = await options.read(talker, limit, window.from)

  // An explicit read failure (all shards unreadable / connection or query
  // failure) is not "unverified data": do not derive coverage, advance
  // lastSuccessfulRun, rewrite the checkpoint or touch the pending gap.
  // Record a failed job attempt only; the prior state file stays untouched.
  if (read.failure) {
    const nowStamp = isoFromSeconds(options.now ?? Math.floor(Date.now() / 1000))
    const priorPending = prior?.pendingCoverage ?? null
    const failWarnings = ['read-failed']
    if (priorPending) failWarnings.push('pending-coverage')
    let jobId: string | null = null
    if (options.write !== false) {
      jobId = makeJobId()
      const job: JobRecord = {
        schema: JOB_SCHEMA,
        jobId,
        kind: 'sync.messages',
        state: 'failed',
        createdAt: nowStamp,
        updatedAt: nowStamp,
        window: { from: window.from, to: window.to },
        progress: { completed: 0, total: 0 },
        resumeable: false,
        result: {
          records: 0,
          recordsDeduplicated: 0,
          shardsFailed: read.shards?.failed ?? 0,
          coverage: 'unverified',
          failure: read.failure.code,
        },
        error: 'SYNC_READ_FAILED',
      }
      store.writeJob(job)
    }
    return {
      success: false,
      code: 'SYNC_READ_FAILED',
      action: 'sync.messages',
      scope,
      window,
      recordsRead: 0,
      recordsDeduplicated: 0,
      recordsReturned: 0,
      ...(read.shards ? { shards: read.shards } : {}),
      coverage: 'unverified',
      cumulativeCoverage: prior
        ? effectiveCoverage(prior.coverage, prior.pendingCoverage ?? null)
        : 'unverified',
      pendingCoverage: priorPending,
      mayHaveMore: false,
      partial: false,
      warnings: failWarnings,
      failure: read.failure,
      jobId,
      state: prior,
    }
  }

  const { unique, duplicateCount } = dedupeMessages(read.messages, source, talker)

  // The window is applied here as well as being pushed down, and this filter -
  // not the pushdown - is what makes the result correct: a backend without
  // range support returns the whole conversation, and one that cannot express
  // the lower bound says so per shard rather than quietly dropping the bound.
  const inWindow = window.from === null
    ? unique
    : unique.filter(m => Number(m.createTime) >= (window.from as number))

  const { newest: newestCreateTime, oldest: oldestCreateTime } = messageTimeBounds(inWindow)

  const mayHaveMore = limit > 0 && read.messages.length >= limit
  const coverage = deriveCoverage({ shards: read.shards, mayHaveMore })
  const nowStamp = isoFromSeconds(options.now ?? Math.floor(Date.now() / 1000))
  // A backend with no shard capability stays 'unverified' (unknown), but must
  // not create an unclearable pending gap or retry loop. Preserve any older
  // real gap from a shard-capable run instead of dropping it.
  const pendingCoverage = read.shards
    ? mergePendingCoverage(prior?.pendingCoverage ?? null, {
        window, coverage, now: nowStamp,
        reasons: pendingReasonCodes({ shards: read.shards, coverage, mayHaveMore }),
        shards: read.shards,
      })
    : (prior?.pendingCoverage ?? null)
  if (pendingCoverage) warnings.push('pending-coverage')
  if (!read.shards) warnings.push('shard-report-unavailable')
  if (read.shards) {
    for (const item of read.shards.items) {
      if (!item.opened) warnings.push(`shard-unverified:${item.name}`)
      else if (item.reason === 'READ_FAILED') warnings.push(`shard-read-failed:${item.name}`)
      // A shard the reader could not name anything in, or could not apply the
      // window to. Both mean "this range was not read here", which must not
      // pass as covered - hence a warning rather than a silent skip.
      else if (item.reason) warnings.push(`shard-not-read:${item.name}:${item.reason}`)
      // Read, but with fields missing. Column names are schema, not content,
      // so this stays safe to record in the state file.
      else if (item.missingColumns?.length) {
        warnings.push(`shard-columns-missing:${item.name}:${item.missingColumns.join('+')}`)
      }
    }
  }

  const next = buildNextState({
    prior, talker, scope, source, window,
    recordsRead: read.messages.length,
    recordsDeduplicated: duplicateCount,
    recordsReturned: inWindow.length,
    newestCreateTime, oldestCreateTime,
    shards: read.shards, coverage, mayHaveMore, warnings,
    pendingCoverage,
    // Same clock as the window: without this the recorded attempt would come
    // from Date.now() while window.to came from the caller's `now`.
    now: options.now,
  })

  const partial = coverage === 'partial'
  let jobId: string | null = null
  if (options.write !== false) {
    jobId = makeJobId()
    const job: JobRecord = {
      schema: 'weflow-job/v1',
      jobId,
      kind: 'sync.messages',
      state: partial ? 'partial' : 'completed',
      createdAt: next.lastAttempt as string,
      updatedAt: next.lastAttempt as string,
      window: { from: window.from, to: window.to },
      progress: { completed: inWindow.length, total: read.messages.length },
      resumeable: partial,
      result: {
        records: inWindow.length,
        recordsDeduplicated: duplicateCount,
        shardsFailed: read.shards?.failed ?? 0,
        coverage,
      },
      error: partial ? 'SYNC_PARTIAL' : null,
    }
    store.write(next)
    store.writeJob(job)
  }

  return {
    success: !partial,
    code: partial ? 'SYNC_PARTIAL' : undefined,
    action: 'sync.messages',
    scope,
    window,
    recordsRead: read.messages.length,
    recordsDeduplicated: duplicateCount,
    recordsReturned: inWindow.length,
    shards: read.shards,
    coverage,
    cumulativeCoverage: effectiveCoverage(coverage, pendingCoverage),
    pendingCoverage,
    mayHaveMore,
    partial,
    warnings,
    jobId,
    state: next,
  }
}
