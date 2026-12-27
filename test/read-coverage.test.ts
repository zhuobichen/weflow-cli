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

test('A1 acceptance table: the six read conditions map to the documented receipt', () => {
  const cases = [
    { name: 'complete read, no messages', input: { shards: report(), pagination: { limit: 50, offset: 0, returned: 0, mayHaveMore: false } }, coverage: 'complete', warnings: [] },
    { name: 'one shard unreadable, readable rows kept', input: { shards: report({ scanned: 3, opened: 2, failed: 1, items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
      { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
    ] }) }, coverage: 'unverified', warnings: ['SHARD_UNREADABLE'] },
    { name: 'opened shard failed mid-read', input: { shards: report({ items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: 'READ_FAILED' },
    ] }) }, coverage: 'partial', warnings: ['SHARD_READ_FAILED'] },
    { name: 'backend cannot report shards', input: {}, coverage: 'unverified', warnings: ['SHARD_REPORT_UNAVAILABLE'] },
    { name: 'explicit read failure with earlier rows', input: { shards: report(), failure: true }, coverage: 'partial', warnings: ['READ_FAILED'] },
    { name: 'short page before the lower bound', input: { shards: report(), truncatedEarly: true }, coverage: 'partial', warnings: ['RANGE_TRUNCATED_EARLY'] },
  ]
  for (const c of cases) {
    const meta = buildReadMeta(c.input as any)
    assert.equal(meta.coverage, c.coverage, c.name)
    assert.deepEqual(meta.warnings, c.warnings, c.name)
    // The aggregate receipt must never carry shard names, paths or identities.
    assert.ok(!/message_\d|wxid_|chatroom/i.test(JSON.stringify(meta)), c.name)
  }
})

test('A1/M1: a later page failure keeps earlier rows and never reports complete', async () => {
  const { chatService } = await import('../src/services/chatService.js')
  const { configService } = await import('../src/services/configService.js')
  const origGet = (configService as any).get
  const origRead = (chatService as any).getMessagesWithShards
  ;(configService as any).get = (key: string) => key === 'readVisibility' ? 'off' : origGet(key)
  const rows = Array.from({ length: 500 }, (_, i) => ({
    localId: i + 1, serverId: `s${i}`, localType: 1, createTime: 1_700_000_000 + i,
    isSend: 0, senderUsername: 'synthetic-sender', content: 'x', rawContent: 'x', parsedContent: 'x',
  }))
  let calls = 0
  ;(chatService as any).getMessagesWithShards = async () => {
    calls += 1
    if (calls === 1) {
      return { messages: rows, shards: {
        scanned: 2, opened: 2, failed: 0,
        items: [
          { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 500, reason: null },
          { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 0, reason: null },
        ],
      } }
    }
    return { messages: [], failure: { code: 'query-failed', message: 'synthetic page failure', next: 'check' } }
  }
  try {
    const res = await chatService.getMessagesInRangeDetailed('wxid_synthetic', 2000, 0, 1_800_000_000)
    assert.equal(res.messages.length, 500, 'usable rows from the healthy page are kept')
    assert.ok(res.failure, 'failure is carried')
    const meta = buildReadMeta({ shards: res.shards, failure: !!res.failure })
    assert.equal(meta.coverage, 'partial')
    assert.ok(meta.warnings.includes('READ_FAILED'))
  } finally {
    ;(chatService as any).getMessagesWithShards = origRead
    ;(configService as any).get = origGet
  }
})

test('P1 #3: same-second rows across a page boundary stay complete; a genuine short page probe is conservative', async () => {
  const { chatService } = await import('../src/services/chatService.js')
  const { configService } = await import('../src/services/configService.js')
  const origGet = (configService as any).get
  const origRead = (chatService as any).getMessagesWithShards
  ;(configService as any).get = (key: string) => key === 'readVisibility' ? 'off' : origGet(key)
  const make = (n: number) => Array.from({ length: n }, (_, i) => ({
    localId: i + 1, serverId: `s${i}`,
    localType: 1,
    // 499 and 500 share a second across the 500-row boundary; the rest differ.
    createTime: 1_700_000_000 + (i >= 499 ? 500 : i),
    isSend: 0, senderUsername: 'synthetic-sender', content: `m${i}`, rawContent: `m${i}`, parsedContent: `m${i}`,
  }))
  const shards = {
    scanned: 1, opened: 1, failed: 0,
    items: [{ name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 0, reason: null }],
  }

  try {
    // Healthy 501 rows: page 2 is short; the one-row probe at 501 is empty -> exhausted.
    const rows = make(501)
    let sawProbe = false
    ;(chatService as any).getMessagesWithShards = async (_talker: string, limit: number, offset: number) => {
      if (limit === 1 && offset === 501) { sawProbe = true; return { messages: [], shards } }
      return { messages: rows.slice(offset, offset + limit), shards }
    }
    const healthy = await chatService.getMessagesInRangeDetailed('wxid_synthetic', 2000, 1_699_999_999)
    assert.equal(healthy.messages.length, 501)
    assert.equal(sawProbe, true, 'later short page must be confirmed with one bounded probe')
    assert.equal(healthy.truncatedEarly, false)
    assert.equal(healthy.pagination?.mayHaveMore, false)
    const sameSecond = healthy.messages.filter((m: any) => m.createTime === 1_700_000_500)
    assert.equal(sameSecond.length, 2, 'same-second rows across the boundary are both kept')
    assert.equal(buildReadMeta({ shards: healthy.shards, truncatedEarly: healthy.truncatedEarly }).coverage, 'complete')

    // Genuine premature short page: page 2 returns just 1 row although row
    // 501 exists; the probe finds it -> keep the warning/refusal.
    const rowsExtra = make(502)
    let shortExtra = false
    ;(chatService as any).getMessagesWithShards = async (_talker: string, limit: number, offset: number) => {
      if (limit === 500 && offset === 500) return { messages: rowsExtra.slice(500, 501), shards }
      if (limit === 1 && offset === 501) {
        shortExtra = true
        return { messages: rowsExtra.slice(501, 502), shards }
      }
      return { messages: rowsExtra.slice(offset, offset + limit), shards }
    }
    const short = await chatService.getMessagesInRangeDetailed('wxid_synthetic', 2000, 1_699_999_999)
    assert.equal(shortExtra, true)
    assert.equal(short.messages.length, 501, 'probe row is not appended; the short page is flagged instead')
    assert.equal(short.truncatedEarly, true)
    assert.equal(short.pagination?.mayHaveMore, true)
    assert.equal(buildReadMeta({ shards: short.shards, truncatedEarly: short.truncatedEarly }).coverage, 'partial')

    // Probe read failure: carry the failure, never report complete.
    ;(chatService as any).getMessagesWithShards = async (_talker: string, limit: number, offset: number) => {
      if (limit === 1 && offset === 501) {
        return { messages: [], failure: { code: 'query-failed', message: 'synthetic probe failure', next: 'check' } }
      }
      return { messages: rows.slice(offset, offset + limit), shards }
    }
    const failed = await chatService.getMessagesInRangeDetailed('wxid_synthetic', 2000, 1_699_999_999)
    assert.equal(failed.messages.length, 501)
    assert.ok(failed.failure, 'probe failure carried')
    const meta = buildReadMeta({ shards: failed.shards, failure: !!failed.failure })
    assert.equal(meta.coverage, 'partial')
    assert.ok(meta.warnings.includes('READ_FAILED'))
  } finally {
    ;(chatService as any).getMessagesWithShards = origRead
    ;(configService as any).get = origGet
  }
})
