/**
 * Read-side coverage: did this read actually cover the requested range?
 *
 * Pure functions only, no filesystem/database imports, so both the message
 * service and the export/sync paths can share one answer without circular
 * imports. The structured report is deliberately aggregate-only for callers:
 * shard basenames, raw exceptions, paths and chat identities stay out of the
 * outer JSON `meta` (they belong to sync state/diagnostics, which have their
 * own contracts).
 */
import type { ShardReport } from '../core/ntCore.js'

export type ReadCoverage = 'complete' | 'unverified' | 'partial'

export interface ReadPagination {
  limit: number
  offset: number
  returned: number
  mayHaveMore: boolean
}

/** Outer JSON receipt shape (additive: existing top-level fields stay). */
export interface ReadMeta {
  coverage: ReadCoverage
  shards: { scanned: number; opened: number; failed: number }
  warnings: string[]
  next?: string
  pagination?: ReadPagination
}

/** 分页是否读完：只有明确 `mayHaveMore === false` 才算读完。 */
export type PaginationCompleteness = 'complete' | 'limited' | 'unknown'

/**
 * 分页完整性单独判断，不与分片覆盖混为一谈。
 *
 * - `complete`：明确的 `mayHaveMore === false`（范围内已读到头）
 * - `limited`：明确的 `mayHaveMore === true`（达到条数上限/提前截断，可能还有）
 * - `unknown`：没拿到分页信息，不能宣称整段已读完
 *
 * 分片覆盖 `complete` 只说明分片可读，推不出"这段消息已全部读完"。
 */
export function paginationCompleteness(meta: ReadMeta | undefined): PaginationCompleteness {
  const pagination = meta?.pagination
  if (!pagination || typeof pagination.mayHaveMore !== 'boolean') return 'unknown'
  return pagination.mayHaveMore ? 'limited' : 'complete'
}

export const COVERAGE_NEXT = 'weflow-cli check --deep --json'

function normalizeReport(report: ShardReport | null | undefined): ShardReport | undefined {
  if (!report || !Array.isArray(report.items)) return undefined
  return report
}

/**
 * Merge per-page shard reports, deduplicated by shard basename.
 *
 * A shard read across several pages is only as good as its worst page: one
 * failed page keeps the failure, and missing columns are unioned. This is why
 * a later healthy page can never hide an earlier page's failure.
 */
export function mergeShardReports(
  reports: Array<ShardReport | null | undefined>,
): ShardReport | undefined {
  const valid = reports.map(normalizeReport).filter((r): r is ShardReport => !!r)
  if (!valid.length) return undefined
  const byName = new Map<string, ShardReport['items'][number]>()
  let scanned = 0
  let openedFallback = 0
  let failedFallback = 0
  for (const report of valid) {
    scanned = Math.max(scanned, Number(report.scanned) || 0)
    openedFallback = Math.max(openedFallback, Number(report.opened) || 0)
    failedFallback = Math.max(failedFallback, Number(report.failed) || 0)
    for (const item of report.items) {
      const key = String(item.name || '')
      if (!key) continue
      const prev = byName.get(key)
      if (!prev) {
        byName.set(key, {
          ...item,
          missingColumns: item.missingColumns ? [...item.missingColumns] : undefined,
        })
        continue
      }
      const missing = new Set<string>([...(prev.missingColumns || []), ...(item.missingColumns || [])])
      const prevOpened = prev.opened
      const opened = prevOpened && item.opened
      // Prefer the failure from a page that did not open; otherwise keep any
      // opened-page reason (READ_FAILED / SCHEMA_MISMATCH / window refusal).
      const reason = !prevOpened
        ? (prev.reason || item.reason || null)
        : (!item.opened ? (item.reason || prev.reason || null) : (prev.reason || item.reason || null))
      byName.set(key, {
        ...prev,
        opened,
        reason,
        hasTalkerTable: prev.hasTalkerTable === false || item.hasTalkerTable === false
          ? false
          : (item.hasTalkerTable ?? prev.hasTalkerTable ?? null),
        rowsForTalker: Math.max(Number(prev.rowsForTalker) || 0, Number(item.rowsForTalker) || 0) || null,
        ...(missing.size ? { missingColumns: [...missing] } : {}),
      })
    }
  }
  const items = [...byName.values()]
  if (!items.length) {
    return { scanned, opened: openedFallback, failed: failedFallback, items: [] }
  }
  return {
    scanned: Math.max(scanned, items.length),
    opened: items.filter(i => i.opened).length,
    failed: items.filter(i => !i.opened).length,
    items,
  }
}

export interface BuildReadMetaInput {
  shards?: ShardReport | null
  pagination?: ReadPagination
  /** A page/query read failure occurred (even if earlier pages returned rows). */
  failure?: boolean
  /** A short page before the requested lower bound: range read is incomplete. */
  truncatedEarly?: boolean
}

/**
 * Conservative coverage for one read.
 *
 * - no shard capability / zero shards reported -> unverified (never "0 of 0 OK")
 * - a shard that never opened -> unverified (readable shards still trusted)
 * - a shard that opened and then failed/had missing columns, or truncated range
 *   paging -> partial
 * - pagination is informational: a user-requested page limit is not corruption
 */
export function buildReadMeta(input: BuildReadMetaInput): ReadMeta {
  const shards = normalizeReport(input.shards)
  const warnings: string[] = []
  let coverage: ReadCoverage = 'complete'

  if (!shards) {
    coverage = 'unverified'
    warnings.push('SHARD_REPORT_UNAVAILABLE')
  } else {
    if (shards.scanned <= 0) {
      coverage = 'unverified'
      warnings.push('SHARD_REPORT_UNAVAILABLE')
    }
    const openedWithReason = shards.items.filter(i => i.opened && i.reason)
    const failed = shards.items.filter(i => !i.opened)
    const reportedFailed = Math.max(Number(shards.failed) || 0, failed.length)
    if (openedWithReason.length) {
      coverage = 'partial'
      warnings.push('SHARD_READ_FAILED')
    }
    if (reportedFailed > 0 || failed.length > 0) {
      if (coverage === 'complete') coverage = 'unverified'
      warnings.push('SHARD_UNREADABLE')
    }
    // Missing columns mean rows came back with fewer fields, not that rows
    // were missed. Keep coverage complete (same rule as sync's deriveCoverage)
    // but still warn; only an opened shard's reason makes the read partial.
    if (shards.items.some(i => i.opened && (i.missingColumns?.length || 0) > 0)) {
      warnings.push('SHARD_COLUMNS_MISSING')
    }
  }

  if (input.failure) {
    coverage = 'partial'
    warnings.push('READ_FAILED')
  }
  if (input.truncatedEarly) {
    coverage = 'partial'
    warnings.push('RANGE_TRUNCATED_EARLY')
  }

  const meta: ReadMeta = {
    coverage,
    shards: {
      scanned: shards?.scanned ?? 0,
      opened: shards?.opened ?? 0,
      failed: shards?.failed ?? 0,
    },
    warnings: [...new Set(warnings)],
  }
  if (coverage !== 'complete') meta.next = COVERAGE_NEXT
  if (input.pagination) meta.pagination = input.pagination
  return meta
}

/** Cumulative view used by sync status/verify: a pending gap outranks a clean last run. */
export function effectiveCoverage(
  lastRun: ReadCoverage,
  pending: { coverage: ReadCoverage } | null | undefined,
): ReadCoverage {
  if (!pending) return lastRun
  if (lastRun === 'partial' || pending.coverage === 'partial') return 'partial'
  return 'unverified'
}
