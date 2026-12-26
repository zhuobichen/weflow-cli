/**
 * A1 read coverage (pure): shared by `messages`, exports and sync.
 *
 * The outer meta must be conservative and aggregate-only: no shard names,
 * paths or chat identities; user pagination is not corruption; a backend that
 * cannot report shards is unverified (never "0/0 complete").
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReadMeta,
  effectiveCoverage,
  mergeShardReports,
} from '../src/services/readCoverage.js'
import type { ShardReport } from '../src/core/ntCore.js'

function report(partial: Partial<ShardReport> = {}): ShardReport {
  return {
    scanned: 2,
    opened: 2,
    failed: 0,
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
    ],
    ...partial,
  }
}

test('complete / unverified / partial map to distinct coverage and warnings', () => {
  const complete = buildReadMeta({ shards: report() })
  assert.equal(complete.coverage, 'complete')
  assert.deepEqual(complete.shards, { scanned: 2, opened: 2, failed: 0 })
  assert.deepEqual(complete.warnings, [])
  assert.equal(complete.next, undefined)

  const unreadable = buildReadMeta({
    shards: report({
      scanned: 3, opened: 2, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
        { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      ],
    }),
  })
  assert.equal(unreadable.coverage, 'unverified')
  assert.deepEqual(unreadable.warnings, ['SHARD_UNREADABLE'])
  assert.equal(unreadable.shards.failed, 1)
  assert.match(String(unreadable.next), /check --deep/)

  const openedThenFailed = buildReadMeta({
    shards: report({
      opened: 1, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: 'READ_FAILED' },
      ],
    }),
  })
  assert.equal(openedThenFailed.coverage, 'partial')
  assert.ok(openedThenFailed.warnings.includes('SHARD_READ_FAILED'))
})

test('a backend without shard reports is unverified, never 0/0 complete', () => {
  const meta = buildReadMeta({})
  assert.equal(meta.coverage, 'unverified')
  assert.deepEqual(meta.shards, { scanned: 0, opened: 0, failed: 0 })
  assert.ok(meta.warnings.includes('SHARD_REPORT_UNAVAILABLE'))

  const zero = buildReadMeta({ shards: { scanned: 0, opened: 0, failed: 0, items: [] } })
  assert.equal(zero.coverage, 'unverified')
})

test('user pagination is informational, not corruption; early range truncation is partial', () => {
  const paged = buildReadMeta({
    shards: report(),
    pagination: { limit: 1, offset: 0, returned: 1, mayHaveMore: true },
  })
  assert.equal(paged.coverage, 'complete', 'limit is the caller page size, not a read failure')
  assert.deepEqual(paged.warnings, [])
  assert.deepEqual(paged.pagination, { limit: 1, offset: 0, returned: 1, mayHaveMore: true })

  const early = buildReadMeta({ shards: report(), truncatedEarly: true })
  assert.equal(early.coverage, 'partial')
  assert.ok(early.warnings.includes('RANGE_TRUNCATED_EARLY'))
})

test('mergeShardReports keeps a failure from any page and dedupes by shard name', () => {
  const first = report({
    scanned: 2, opened: 2, failed: 0,
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
    ],
  })
  const second = report({
    scanned: 2, opened: 1, failed: 1,
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: 'READ_FAILED' },
      { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
    ],
  })
  const merged = mergeShardReports([first, second])!
  assert.equal(merged.scanned, 2)
  assert.equal(merged.items.length, 2, 'same shard on two pages is one item')
  assert.equal(merged.failed, 1)
  assert.equal(merged.opened, 1)
  assert.equal(merged.items.find(i => i.name === 'message_0.db')?.reason, 'READ_FAILED')
  assert.equal(merged.items.find(i => i.name === 'message_1.db')?.opened, false)
  const meta = buildReadMeta({ shards: merged })
  assert.equal(meta.coverage, 'partial', 'a later healthy page cannot hide an earlier failure')
  // Outer meta never leaks shard basenames.
  assert.ok(!JSON.stringify(meta).includes('message_0.db'))
})

test('cumulative coverage keeps a pending gap over a clean last run', () => {
  assert.equal(effectiveCoverage('complete', null), 'complete')
  assert.equal(effectiveCoverage('complete', { coverage: 'unverified' }), 'unverified')
  assert.equal(effectiveCoverage('complete', { coverage: 'partial' }), 'partial')
  assert.equal(effectiveCoverage('unverified', null), 'unverified')
})

test('A1/M1: a read failure (even with usable earlier rows) is never complete; missing columns stays complete + warning', () => {
  const failed = buildReadMeta({ shards: report(), failure: true, pagination: { limit: 0, offset: 0, returned: 1, mayHaveMore: false } })
  assert.equal(failed.coverage, 'partial')
  assert.ok(failed.warnings.includes('READ_FAILED'))
  assert.match(String(failed.next), /check --deep/)

  const cols = buildReadMeta({ shards: report({
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null, missingColumns: ['server_id'] },
      { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
    ],
  }) })
  assert.equal(cols.coverage, 'complete', 'rows came back; only fields were missing')
  assert.ok(cols.warnings.includes('SHARD_COLUMNS_MISSING'))
})
