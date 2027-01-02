import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SyncStateStore, emptySyncState } from '../src/services/syncState.js'
import {
  SyncRangeRequiredError,
  computeWindow,
  dedupeMessages,
  deriveCoverage,
  messageIdentity,
  messageTimeBounds,
  runSync,
} from '../src/services/syncService.js'
import type { ShardReport } from '../src/core/ntCore.js'
import type { Message } from '../src/types.js'

const TALKER = 'wxid_synthetic_contact'
const SOURCE = 'wechat-nt'

function message(localId: number, createTime: number, serverId = ''): Message {
  return {
    localId,
    serverId,
    localType: 1,
    createTime,
    isSend: 0,
    senderUsername: 'synthetic-sender',
    senderDisplay: 'synthetic-sender',
    content: 'synthetic content',
    rawContent: 'synthetic content',
    parsedContent: 'synthetic content',
  }
}

function report(overrides: Partial<ShardReport> = {}): ShardReport {
  return {
    scanned: 2,
    opened: 2,
    failed: 0,
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 10, reason: null },
      { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 5, reason: null },
    ],
    ...overrides,
  }
}

function withStore(run: (store: SyncStateStore) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-syncsvc-'))
  return run(new SyncStateStore(join(dir, 'sync'), join(dir, 'jobs')))
    .finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('a nonzero serverId is the identity, and localId alone never is', () => {
  const withServer = messageIdentity(SOURCE, TALKER, message(7, 100, '999'))
  const sameIdOtherTime = messageIdentity(SOURCE, TALKER, message(7, 200, '999'))
  assert.equal(withServer, sameIdOtherTime, 'serverId wins regardless of localId/time')

  // A bare localId restarts in every shard, so it must not be the identity.
  const a = messageIdentity(SOURCE, TALKER, message(7, 100, '0'))
  const b = messageIdentity(SOURCE, TALKER, message(7, 200, '0'))
  assert.notEqual(a, b)
  assert.ok(a.includes('t:100'))
})

test('the same localId in two conversations is not the same identity', () => {
  const here = messageIdentity(SOURCE, TALKER, message(7, 100))
  const there = messageIdentity(SOURCE, 'wxid_synthetic_other', message(7, 100))
  assert.notEqual(here, there)
})

test('150k 条消息：时间极值用循环求（不再因 Math.max(...arr) 栈溢出），同步可完成', async () => {
  const N = 150_000
  const messages: Message[] = []
  for (let i = 0; i < N; i++) messages.push(message(i + 1, 1_700_000_000 + i, String(i + 1)))
  // 旧实现 `Math.max(...inWindow.map(...))` 在这个规模会抛 RangeError: Maximum call stack size exceeded。
  const bounds = messageTimeBounds(messages)
  assert.equal(bounds.newest, 1_700_000_000 + N - 1)
  assert.equal(bounds.oldest, 1_700_000_000)
  assert.deepEqual(messageTimeBounds([]), { newest: null, oldest: null })
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      full: true, now: 1_700_200_000, write: false, store,
      read: async () => ({ messages, shards: report() }),
    })
    assert.equal(result.success, true, result.code)
    assert.equal(result.recordsRead, N)
    assert.equal(result.recordsReturned, N)
    assert.equal(result.coverage, 'complete')
    assert.equal(result.state?.checkpoint.newestCreateTime, 1_700_000_000 + N - 1)
    assert.equal(result.state?.checkpoint.overlapSeconds, 300)
  })
})

test('dedupe keeps the first of each identity and counts the rest', () => {
  const overlap = [
    message(1, 100, 's1'),
    message(2, 200, 's2'),
    message(1, 100, 's1'),  // re-read by the overlap window
    message(3, 300, 's3'),
    message(2, 200, 's2'),  // re-read again
  ]
  const { unique, duplicateCount } = dedupeMessages(overlap, SOURCE, TALKER)
  assert.equal(unique.length, 3)
  assert.equal(duplicateCount, 2)
})

test('the window backs up by the overlap from the last checkpoint', () => {
  const prior = {
    ...emptySyncState(TALKER),
    checkpoint: { newestCreateTime: 1_700_000_000, overlapSeconds: 300 },
  }
  const window = computeWindow(prior, { now: 1_700_001_000 })
  // A second-resolution timestamp is not a cursor, so the boundary is re-read.
  assert.equal(window.from, 1_700_000_000 - 300)
  assert.equal(window.to, 1_700_001_000)
})

test('a first run without a starting point refuses instead of guessing', () => {
  assert.throws(() => computeWindow(null, {}), SyncRangeRequiredError)
  // Saying either of these explicitly is enough.
  assert.equal(computeWindow(null, { since: 100 }).from, 100)
  assert.equal(computeWindow(null, { full: true }).from, null)
})

test('coverage names the difference between complete, unverified and partial', () => {
  assert.equal(deriveCoverage({ shards: report(), mayHaveMore: false }), 'complete')
  // A shard that never opened: the read is not wrong, but it is not knowable.
  assert.equal(deriveCoverage({
    shards: report({ scanned: 3, opened: 2, failed: 1 }), mayHaveMore: false,
  }), 'unverified')
  // A shard that opened and then faulted: its rows are only partly read.
  assert.equal(deriveCoverage({
    shards: report({
      items: [{ name: 'message_1.db', opened: true, hasTalkerTable: null,
                rowsForTalker: null, reason: 'READ_FAILED' }],
    }),
    mayHaveMore: false,
  }), 'partial')
  assert.equal(deriveCoverage({ shards: report(), mayHaveMore: true }), 'partial')
  // A backend that cannot report shards must not be read as "all read".
  assert.equal(deriveCoverage({ mayHaveMore: false }), 'unverified')
})

test('a completed run advances both timestamps and writes state plus a job', async () => {
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store,
      since: 1_700_000_000,
      now: 1_700_001_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1'), message(2, 1_700_000_200, 's2')],
        shards: report(),
      }),
    })

    assert.equal(result.success, true)
    assert.equal(result.coverage, 'complete')
    assert.equal(result.partial, false)
    assert.equal(result.recordsReturned, 2)
    assert.ok(result.jobId)

    const state = store.read(SOURCE, TALKER)
    assert.equal(state?.lastAttempt, state?.lastSuccessfulRun)
    assert.equal(state?.checkpoint.newestCreateTime, 1_700_000_200)
    assert.equal(state?.shards.opened, 2)

    const job = store.readJob(result.jobId as string)
    assert.equal(job?.state, 'completed')
    assert.equal(job?.error, null)
  })
})

test('every recorded timestamp carries a local offset, not a bare Z', async () => {
  await withStore(async (store) => {
    await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: report() }),
    })
    const state = store.read(SOURCE, TALKER) as any
    // Mixing `...Z` with `...+08:00` in one file makes "which local day was
    // this?" unanswerable, and the contract asks for the offset form.
    for (const field of ['lastAttempt', 'lastSuccessfulRun', 'updatedAt',
                         'coveredFrom', 'coveredTo']) {
      assert.match(String(state[field]), /[+-]\d{2}:\d{2}$/,
        `${field} should carry a local offset, got ${state[field]}`)
    }
  })
})

test('a partial run records the attempt but never claims success', async () => {
  await withStore(async (store) => {
    // Establish a known-good baseline first.
    await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: report() }),
    })
    const baseline = store.read(SOURCE, TALKER)

    const result = await runSync(TALKER, {
      store, now: 1_700_002_000, limit: 1,
      read: async () => ({
        messages: [message(2, 1_700_000_200, 's2'), message(3, 1_700_000_300, 's3')],
        shards: report({
          items: [{ name: 'message_1.db', opened: true, hasTalkerTable: null,
                    rowsForTalker: null, reason: 'READ_FAILED' }],
        }),
      }),
    })

    assert.equal(result.success, false)
    assert.equal(result.code, 'SYNC_PARTIAL')
    assert.equal(result.partial, true)
    assert.equal(result.coverage, 'partial')

    const after = store.read(SOURCE, TALKER)
    // The attempt moved; the success did not. That separation is the whole
    // point - otherwise a partial run looks like a good one later.
    assert.notEqual(after?.lastAttempt, baseline?.lastAttempt)
    assert.equal(after?.lastSuccessfulRun, baseline?.lastSuccessfulRun)

    const job = store.readJob(result.jobId as string)
    assert.equal(job?.state, 'partial')
    assert.equal(job?.error, 'SYNC_PARTIAL')
    assert.equal(job?.resumeable, true)
    // Usable results are kept, not discarded, when a run is incomplete.
    assert.ok(after)
  })
})

test('a failed shard is surfaced as a warning naming the shard', async () => {
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1')],
        shards: report({
          scanned: 3, opened: 2, failed: 1,
          items: [
            { name: 'message_0.db', opened: false, hasTalkerTable: null,
              rowsForTalker: null, reason: 'KEY_REJECTED' },
            { name: 'message_1.db', opened: true, hasTalkerTable: true,
              rowsForTalker: 1, reason: null },
          ],
        }),
      }),
    })
    assert.equal(result.coverage, 'unverified')
    assert.ok(result.warnings.includes('shard-unverified:message_0.db'))
    assert.equal(result.shards?.failed, 1)
  })
})

test('a shard the reader could not name anything in makes coverage partial', async () => {
  // SCHEMA_MISMATCH is not a fault after opening in the READ_FAILED sense, but
  // the rows are just as unread, so "complete" would be a false claim.
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1')],
        shards: report({
          items: [
            { name: 'message_0.db', opened: true, hasTalkerTable: true,
              rowsForTalker: 1, reason: null },
            { name: 'message_1.db', opened: true, hasTalkerTable: true,
              rowsForTalker: 4, reason: 'SCHEMA_MISMATCH', missingColumns: ['local_id'] },
          ],
        }),
      }),
    })
    assert.equal(result.coverage, 'partial')
    assert.equal(result.success, false)
    assert.ok(result.warnings.includes('shard-not-read:message_1.db:SCHEMA_MISMATCH'))
  })
})

test('a shard that lost an unread window makes coverage partial too', async () => {
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1')],
        shards: report({
          items: [
            { name: 'message_0.db', opened: true, hasTalkerTable: true,
              rowsForTalker: 1, reason: 'WINDOW_UNAVAILABLE' },
          ],
        }),
      }),
    })
    assert.equal(result.coverage, 'partial')
    assert.ok(result.warnings.includes('shard-not-read:message_0.db:WINDOW_UNAVAILABLE'))
  })
})

test('a shard read with columns missing still counts as complete, and says so', async () => {
  // The rows did come back; only fields were lost. That is a fidelity warning,
  // not a coverage failure, and conflating the two would make every sync on
  // such a database report itself as partial forever.
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1')],
        shards: report({
          items: [
            { name: 'message_0.db', opened: true, hasTalkerTable: true,
              rowsForTalker: 1, reason: null, missingColumns: ['server_id'] },
          ],
        }),
      }),
    })
    assert.equal(result.coverage, 'complete')
    assert.equal(result.success, true)
    assert.ok(result.warnings.includes('shard-columns-missing:message_0.db:server_id'))
  })
})

test('the window lower bound is offered to the reader as a pushdown hint', async () => {
  await withStore(async (store) => {
    const seen: Array<number | null> = []
    await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async (_who, _limit, from) => {
        seen.push(from)
        return { messages: [message(1, 1_700_000_100, 's1')] }
      },
    })
    assert.deepEqual(seen, [1_700_000_000])
  })
})

test('a resumed run offers the overlapped checkpoint, not the caller window', async () => {
  // Second run: the checkpoint from the first has to come back as the lower
  // bound, pulled back by the overlap so boundary messages are read again.
  await withStore(async (store) => {
    const first = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_900, 's1')] }),
    })
    assert.equal(first.recordsReturned, 1)

    const seen: Array<number | null> = []
    await runSync(TALKER, {
      store, now: 1_700_002_000, overlapSeconds: 300,
      read: async (_who, _limit, from) => {
        seen.push(from)
        return { messages: [message(1, 1_700_000_900, 's1')] }
      },
    })
    assert.deepEqual(seen, [1_700_000_600])
  })
})

test('a backend without shard reporting is marked unverified, not complete', async () => {
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')] }),
    })
    assert.equal(result.coverage, 'unverified')
    assert.ok(result.warnings.includes('shard-report-unavailable'))
  })
})

test('only messages inside the window are counted as returned', async () => {
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_200, now: 1_700_001_000,
      read: async () => ({
        messages: [
          message(1, 1_700_000_100, 's1'),  // before the window
          message(2, 1_700_000_300, 's2'),
        ],
        shards: report(),
      }),
    })
    assert.equal(result.recordsRead, 2)
    assert.equal(result.recordsReturned, 1)
  })
})

test('write: false leaves no state behind', async () => {
  await withStore(async (store) => {
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000, write: false,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: report() }),
    })
    assert.equal(result.jobId, null)
    assert.equal(store.read(SOURCE, TALKER), null)
  })
})

test('A3: an unverified first run records a pending gap; a clean default resume cannot clear it', async () => {
  await withStore(async (store) => {
    const failed = report({
      scanned: 3, opened: 2, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
        { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      ],
    })
    const first = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1'), message(2, 1_700_000_900, 's2')],
        shards: failed,
      }),
    })
    assert.equal(first.coverage, 'unverified')
    assert.equal(first.cumulativeCoverage, 'unverified')
    assert.equal(first.pendingCoverage?.from, 1_700_000_000)
    assert.equal(first.pendingCoverage?.to, 1_700_001_000)
    assert.ok(first.pendingCoverage?.reasons.includes('shard-unverified'))
    const stored = store.read(SOURCE, TALKER)
    assert.equal(stored?.pendingCoverage?.from, 1_700_000_000)
    assert.ok(stored?.warnings.includes('pending-coverage'))

    // Default resume starts at newest - overlap, later than the pending lower
    // bound. It reads cleanly, but the old gap is still unconfirmed.
    const resume = await runSync(TALKER, {
      store, now: 1_700_002_000,
      read: async () => ({
        messages: [message(2, 1_700_000_900, 's2'), message(3, 1_700_001_500, 's3')],
        shards: report(),
      }),
    })
    assert.equal(resume.success, true)
    assert.equal(resume.coverage, 'complete', 'last-run coverage stays complete')
    assert.equal(resume.cumulativeCoverage, 'unverified', 'cumulative state keeps the gap')
    assert.equal(resume.pendingCoverage?.from, 1_700_000_000)
    const afterResume = store.read(SOURCE, TALKER)
    assert.equal(afterResume?.coverage, 'complete')
    assert.equal(afterResume?.pendingCoverage?.from, 1_700_000_000)

    // Explicitly replaying from the original --since covers [from, to] -> clear.
    const replay = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_003_000,
      read: async () => ({
        messages: [message(1, 1_700_000_100, 's1'), message(2, 1_700_000_900, 's2'),
                   message(3, 1_700_001_500, 's3')],
        shards: report(),
      }),
    })
    assert.equal(replay.coverage, 'complete')
    assert.equal(replay.cumulativeCoverage, 'complete')
    assert.equal(replay.pendingCoverage, null)
    assert.equal(store.read(SOURCE, TALKER)?.pendingCoverage, null)
  })
})

test('A3: a full-history gap is only cleared by a full run; multiple gaps merge conservatively', async () => {
  await withStore(async (store) => {
    const failed = report({
      scanned: 2, opened: 1, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
        { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
      ],
    })
    const first = await runSync(TALKER, {
      store, full: true, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: failed }),
    })
    assert.equal(first.pendingCoverage?.from, null, 'full history unknown is marked as null')
    const cleanSince = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_002_000,
      read: async () => ({ messages: [message(2, 1_700_001_500, 's2')], shards: report() }),
    })
    assert.equal(cleanSince.coverage, 'complete')
    assert.equal(cleanSince.pendingCoverage?.from, null, 'a bounded clean run cannot clear full-history uncertainty')
    const cleanFull = await runSync(TALKER, {
      store, full: true, now: 1_700_003_000,
      read: async () => ({ messages: [message(2, 1_700_001_500, 's2')], shards: report() }),
    })
    assert.equal(cleanFull.cumulativeCoverage, 'complete')
    assert.equal(cleanFull.pendingCoverage, null)

    // Two gaps: merge takes the earliest lower bound and the latest upper bound.
    const gapA = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [], shards: failed }),
    })
    const gapB = await runSync(TALKER, {
      store, since: 1_600_000_000, now: 1_700_004_000,
      read: async () => ({ messages: [], shards: failed }),
    })
    assert.equal(gapA.pendingCoverage?.from, 1_700_000_000)
    assert.equal(gapB.pendingCoverage?.from, 1_600_000_000)
    assert.equal(gapB.pendingCoverage?.to, 1_700_004_000)
  })
})

test('A3: a previously failed shard that vanished on replay keeps the pending gap', async () => {
  await withStore(async (store) => {
    const failed = report({
      scanned: 3, opened: 2, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
        { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      ],
    })
    const first = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: failed }),
    })
    assert.deepEqual(first.pendingCoverage?.failedShards, ['message_1.db'])

    // The failed shard is now gone from the directory; the remaining report is
    // clean, but its rows were never read -> must not clear the gap.
    const nowOnlyTwo = report({
      scanned: 2, opened: 2, failed: 0,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      ],
    })
    const replay = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_002_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: nowOnlyTwo }),
    })
    assert.equal(replay.coverage, 'complete', 'remaining shards are clean')
    assert.equal(replay.cumulativeCoverage, 'unverified')
    assert.equal(replay.pendingCoverage?.from, 1_700_000_000)
    assert.ok(replay.pendingCoverage?.reasons.includes('shard-missing'))
    assert.deepEqual(replay.pendingCoverage?.failedShards, ['message_1.db'])

    // The shard is back and clean -> the same replay window clears the gap.
    const back = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_003_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: report({
        scanned: 3, opened: 3, failed: 0,
        items: [
          { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
          { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
          { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        ],
      }) }),
    })
    assert.equal(back.cumulativeCoverage, 'complete')
    assert.equal(back.pendingCoverage, null)
  })
})

test('A3: a backend without shard reporting stays unknown without an unclearable pending gap', async () => {
  await withStore(async (store) => {
    const first = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')] }),
    })
    assert.equal(first.coverage, 'unverified')
    assert.equal(first.cumulativeCoverage, 'unverified')
    assert.equal(first.pendingCoverage, null, 'no-report backend must not create a retry-forever gap')
    assert.ok(first.warnings.includes('shard-report-unavailable'))
    const state = store.read(SOURCE, TALKER)
    assert.equal(state?.pendingCoverage, null)

    // A second clean (still unverified) run does not invent a pending gap either.
    const second = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_002_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')] }),
    })
    assert.equal(second.pendingCoverage, null)
    assert.equal(second.cumulativeCoverage, 'unverified')
  })
})

test('A3: an explicitly later --since is clean for its own window but cannot clear the older gap', async () => {
  await withStore(async (store) => {
    const failed = report({
      scanned: 3, opened: 2, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
        { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
        { name: 'message_2.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      ],
    })
    const first = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: failed }),
    })
    assert.equal(first.pendingCoverage?.from, 1_700_000_000)

    // Deliberately start later than the pending lower bound: the run is
    // complete for [1700000500, now], but [1700000000, 1700000500) stays unknown.
    const later = await runSync(TALKER, {
      store, since: 1_700_000_500, now: 1_700_002_000,
      read: async () => ({ messages: [message(2, 1_700_000_600, 's2')], shards: report() }),
    })
    assert.equal(later.coverage, 'complete')
    assert.equal(later.cumulativeCoverage, 'unverified')
    assert.equal(later.pendingCoverage?.from, 1_700_000_000)
    assert.equal(later.pendingCoverage?.to, 1_700_001_000)

    // Replaying the original range clears it.
    const replay = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_003_000,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1'), message(2, 1_700_000_600, 's2')], shards: report() }),
    })
    assert.equal(replay.cumulativeCoverage, 'complete')
    assert.equal(replay.pendingCoverage, null)
  })
})

test('A3: a limit-only partial run records a pending gap until the full range is replayed', async () => {
  await withStore(async (store) => {
    const limited = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000, limit: 1,
      read: async () => ({
        messages: [message(2, 1_700_000_900, 's2'), message(1, 1_700_000_100, 's1')],
        shards: report(),
      }),
    })
    assert.equal(limited.coverage, 'partial')
    assert.equal(limited.partial, true)
    assert.equal(limited.mayHaveMore, true)
    assert.equal(limited.pendingCoverage?.from, 1_700_000_000)
    assert.equal(limited.pendingCoverage?.to, 1_700_001_000)
    assert.equal(limited.pendingCoverage?.coverage, 'partial')
    assert.ok(limited.pendingCoverage?.reasons.includes('limit-reached'))
    assert.equal(limited.cumulativeCoverage, 'partial')

    const replay = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_002_000,
      read: async () => ({
        messages: [message(2, 1_700_000_900, 's2'), message(1, 1_700_000_100, 's1')],
        shards: report(),
      }),
    })
    assert.equal(replay.coverage, 'complete')
    assert.equal(replay.cumulativeCoverage, 'complete')
    assert.equal(replay.pendingCoverage, null)
  })
})

test('A3: same-second messages across shards stay distinct by serverId (or localId+time when serverId is 0)', () => {
  const sameSecondDifferentServer = [message(1, 1_700_000_000, 's1'), message(1, 1_700_000_000, 's2')]
  assert.equal(dedupeMessages(sameSecondDifferentServer, SOURCE, TALKER).unique.length, 2)
  // Identical identity (same serverId) is still deduped.
  assert.equal(dedupeMessages([message(1, 1_700_000_000, 's1'), message(9, 1_700_000_000, 's1')], SOURCE, TALKER).unique.length, 1)
  // No serverId: localId + createTime is the identity; same localId+same second collapses,
  // a different localId in the same second stays.
  const zeroA = message(1, 1_700_000_000, '0')
  const zeroB = message(2, 1_700_000_000, '0')
  assert.equal(dedupeMessages([zeroA, { ...zeroA }], SOURCE, TALKER).unique.length, 1)
  assert.equal(dedupeMessages([zeroA, zeroB], SOURCE, TALKER).unique.length, 2)
})

test('A3: dry-run (write:false) with a failed shard reports pending but writes no state', async () => {
  await withStore(async (store) => {
    const failed = report({
      scanned: 2, opened: 1, failed: 1,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
        { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
      ],
    })
    const result = await runSync(TALKER, {
      store, since: 1_700_000_000, now: 1_700_001_000, write: false,
      read: async () => ({ messages: [message(1, 1_700_000_100, 's1')], shards: failed }),
    })
    assert.equal(result.pendingCoverage?.from, 1_700_000_000)
    assert.equal(result.cumulativeCoverage, 'unverified')
    assert.equal(result.jobId, null)
    assert.equal(store.read(SOURCE, TALKER), null, 'dry run must not write state or jobs')
  })
})
