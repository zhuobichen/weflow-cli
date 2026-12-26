/**
 * A1 end-to-end: messages coverage against a synthetic encrypted NT store.
 *
 * Covers control (range / limit / offset / zero-hit), degraded (one unreadable
 * shard), hidden-vs-nonexistent same shape, and total-failure READ_FAILED.
 * No real WeChat data is used; the store is built from the synthetic fixture.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const TALKER = 'wxid_synthetic_contact'
const NEVER = 'wxid_never_seen_12345'
const SENTINEL = '__weflow_hidden_nonexistent_conversation__'

const SKIP_REASON: string | false = (() => {
  const probe = spawnSync('python', ['-c', 'import sqlcipher3'], { encoding: 'utf8' })
  if (probe.status === 0) return false
  return 'python + sqlcipher3 unavailable, so the synthetic NT store cannot be built'
})()
const skip = SKIP_REASON ? { skip: SKIP_REASON } : {}

interface Fixture { home: string }

function withFixture(run: (fixture: Fixture) => void): void {
  const home = mkdtempSync(join(tmpdir(), 'weflow-readcov-'))
  const built = spawnSync('python', [
    join(process.cwd(), 'test', 'fixtures', 'make_synthetic_nt.py'),
    '--out', home, '--talker', TALKER, '--per-shard', '2', '--shards', '2', '--json',
  ], { cwd: process.cwd(), encoding: 'utf8' })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  try {
    run({ home })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function runCli(fixture: Fixture, args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], {
    cwd: process.cwd(), encoding: 'utf8',
    env: { ...process.env, HOME: fixture.home, USERPROFILE: fixture.home },
    timeout: 180_000,
  })
}

function payload(stdout: string): any {
  const start = stdout.indexOf('{')
  assert.ok(start >= 0, `no JSON payload: ${stdout.slice(0, 200)}`)
  return JSON.parse(stdout.slice(start))
}

function shardPath(home: string, index: number): string {
  return join(home, 'db_storage', 'message', `message_${index}.db`)
}

function withCorrupt(home: string, indexes: number[], run: () => void): void {
  const originals = indexes.map(i => readFileSync(shardPath(home, i)))
  for (const i of indexes) writeFileSync(shardPath(home, i), Buffer.from('deliberately unreadable synthetic fixture'))
  try {
    run()
  } finally {
    indexes.forEach((i, n) => writeFileSync(shardPath(home, i), originals[n]))
  }
}

function setBlacklist(home: string, talker: string): void {
  const path = join(home, '.weflow-cli', 'config.json')
  const cfg = JSON.parse(readFileSync(path, 'utf8'))
  cfg.readVisibility = 'blacklist'
  cfg.blacklistEntries = [{ wxid: talker }]
  cfg.blacklist = [talker]
  writeFileSync(path, JSON.stringify(cfg, null, 2), 'utf8')
}

test('A1 control: range, pagination, limit 1 and zero-hit all report complete', skip, () => {
  withFixture((fixture) => {
    const all = payload(runCli(fixture, ['messages', TALKER, '--json']).stdout)
    assert.equal(all.success, true)
    assert.equal(all.messages.length, 4)
    assert.equal(all.meta.coverage, 'complete')
    assert.deepEqual(all.meta.shards, { scanned: 2, opened: 2, failed: 0 })
    assert.deepEqual(all.meta.warnings, [])

    const ranged = payload(runCli(fixture, ['messages', TALKER, '--start', '1699999999', '--end', '1700003000', '--json']).stdout)
    assert.equal(ranged.success, true)
    assert.equal(ranged.messages.length, 4)
    assert.equal(ranged.meta.coverage, 'complete')
    assert.deepEqual(ranged.meta.pagination, { limit: 50, offset: 0, returned: 4, mayHaveMore: false })

    const one = payload(runCli(fixture, ['messages', TALKER, '-n', '1', '--json']).stdout)
    assert.equal(one.messages.length, 1)
    assert.equal(one.meta.coverage, 'complete', 'a caller page limit is pagination, not corruption')
    assert.equal(one.meta.pagination.returned, 1)
    assert.equal(one.meta.pagination.mayHaveMore, true)

    const page2 = payload(runCli(fixture, ['messages', TALKER, '-n', '1', '-o', '1', '--json']).stdout)
    assert.equal(page2.messages.length, 1)
    assert.equal(page2.meta.coverage, 'complete')
    assert.equal(page2.meta.pagination.offset, 1)
    assert.notEqual(page2.messages[0].localId, one.messages[0].localId, 'offset pages cross safely')

    const zero = payload(runCli(fixture, ['messages', TALKER, '--start', '1800000000', '--end', '1800000100', '--json']).stdout)
    assert.equal(zero.success, true)
    assert.deepEqual(zero.messages, [])
    assert.equal(zero.meta.coverage, 'complete')
    assert.deepEqual(zero.meta.warnings, [])

    const human = runCli(fixture, ['messages', TALKER, '-n', '1'])
    assert.equal(human.status, 0)
    assert.ok(!human.stdout.includes('覆盖未确认'), 'complete read makes no warning noise')
  })
})

test('A1 degraded: one unreadable shard keeps readable rows, reports unverified, human and JSON agree', skip, () => {
  withFixture((fixture) => {
    withCorrupt(fixture.home, [1], () => {
      for (const args of [
        ['messages', TALKER, '--json'],
        ['messages', TALKER, '--start', '1699999999', '--end', '1700003000', '--json'],
      ]) {
        const r = runCli(fixture, args)
        assert.equal(r.status, 0, r.stderr.slice(-200))
        const d = payload(r.stdout)
        assert.equal(d.success, true)
        assert.equal(d.messages.length, 2, `${args.join(' ')} keeps the readable shard`)
        assert.equal(d.meta.coverage, 'unverified')
        assert.deepEqual(d.meta.shards, { scanned: 2, opened: 1, failed: 1 })
        assert.ok(d.meta.warnings.includes('SHARD_UNREADABLE'))
        assert.equal(d.meta.next, 'weflow-cli check --deep --json')
      }

      const one = payload(runCli(fixture, ['messages', TALKER, '-n', '1', '--json']).stdout)
      assert.equal(one.messages.length, 1)
      assert.equal(one.meta.coverage, 'unverified', 'a page limit does not make a missing shard complete')
      assert.equal(one.meta.pagination.mayHaveMore, true)

      const human = runCli(fixture, ['messages', TALKER])
      assert.equal(human.status, 0)
      assert.ok(human.stdout.includes('覆盖未确认'), human.stdout.slice(-300))
      assert.ok(human.stdout.includes('SHARD_UNREADABLE'))
      assert.ok(human.stdout.includes('消息记录'), 'human output still shows readable rows')
    })
  })
})

test('A1 hidden: a hidden talker is indistinguishable from a nonexistent one and never reveals the sentinel', skip, () => {
  withFixture((fixture) => {
    setBlacklist(fixture.home, TALKER)
    const hidden = runCli(fixture, ['messages', TALKER, '--json'])
    const missing = runCli(fixture, ['messages', NEVER, '--json'])
    assert.equal(hidden.status, 1)
    assert.equal(missing.status, 1)
    const h = payload(hidden.stdout)
    const m = payload(missing.stdout)
    assert.equal(h.success, false)
    assert.equal(m.success, false)
    assert.equal(h.code, 'READ_FAILED')
    assert.equal(m.code, 'READ_FAILED')
    assert.deepEqual(h.meta, m.meta, 'meta/counts do not reveal whether the hidden chat exists')
    assert.deepEqual(h.messages, [])
    assert.deepEqual(m.messages, [])
    assert.equal(h.failure.code, m.failure.code)
    assert.equal(h.failure.message, m.failure.message)
    assert.ok(String(h.failure.detail).includes(TALKER), 'hidden failure echoes the caller input, not the sentinel')
    assert.ok(!hidden.stdout.includes(SENTINEL) && !hidden.stderr.includes(SENTINEL), 'sentinel must not leak')
    assert.ok(String(h.failure.detail).includes(TALKER))
    assert.ok(String(m.failure.detail).includes(NEVER))

    const sessions = payload(runCli(fixture, ['sessions', '--json']).stdout)
    assert.equal(sessions.success, true)
    assert.ok(!sessions.sessions.some((s: any) => s.username === TALKER), 'hidden chat is absent from sessions')
  })
})

test('A1 total failure: all shards unreadable is a non-zero READ_FAILED, never a silent empty success', skip, () => {
  withFixture((fixture) => {
    withCorrupt(fixture.home, [0, 1], () => {
      const r = runCli(fixture, ['messages', TALKER, '--json'])
      assert.notEqual(r.status, 0)
      const d = payload(r.stdout)
      assert.equal(d.success, false)
      assert.equal(d.code, 'READ_FAILED')
      assert.ok(d.failure?.message)
      assert.equal(d.messages.length, 0)
      assert.equal(d.meta.coverage, 'partial')
      assert.ok(d.meta.warnings.includes('READ_FAILED'))
    })
  })
})

test('A2: every single export format keeps readable rows + meta on a degraded read; batch keeps per-item meta', skip, () => {
  withFixture((fixture) => {
    withCorrupt(fixture.home, [1], () => {
      const formats: Array<[string, string]> = [
        ['json', 'json'], ['jsonl', 'jsonl'], ['html', 'html'], ['md', 'md'],
        ['txt', 'txt'], ['csv', 'csv'], ['excel', 'xlsx'],
      ]
      for (const [format, ext] of formats) {
        const out = join(fixture.home, `export-${format}`)
        const r = runCli(fixture, ['export', TALKER, format, '--non-interactive', '-o', out, '--json'])
        assert.equal(r.status, 0, `${format}: ${r.stderr.slice(-300)} ${r.stdout.slice(-200)}`)
        const d = payload(r.stdout)
        assert.equal(d.success, true, format)
        assert.equal(d.count, 2, `${format} exports only the readable rows`)
        assert.ok(d.meta, `${format} has meta`)
        assert.ok(['unverified', 'partial'].includes(d.meta.coverage), `${format} coverage=${d.meta.coverage}`)
        assert.ok(d.meta.warnings.length > 0, `${format} warnings not swallowed`)
        const path = String(d.path || '')
        assert.ok(path.endsWith('.' + ext), `${format} path=${path}`)
      }

      // Batch export must not drop the per-item warning/meta.
      const batchOut = join(fixture.home, 'batch')
      const b = runCli(fixture, ['export-batch', 'json', '--batch', TALKER, '--non-interactive', '-o', batchOut, '--json'])
      assert.equal(b.status, 0, b.stderr.slice(-300))
      const bj = payload(b.stdout)
      assert.equal(bj.success, true)
      assert.equal(bj.succeeded, 1)
      assert.equal(bj.items.length, 1)
      assert.equal(bj.items[0].count, 2)
      assert.equal(bj.items[0].meta.coverage, 'unverified')
      assert.ok(bj.items[0].meta.warnings.includes('SHARD_UNREADABLE'))
    })
  })
})
