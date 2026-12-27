/**
 * 第二轮复查（PATCH-REVIEW.md）的仓库内回归：
 *  - P0 #1 全量/日期重放与失败分片恢复/消失的四种组合（run + 两种 status + verify 两次）
 *  - P0 #2 全部读取失败时 sync 失败且不推进成功时间/不改检查点
 *  - P1 #3 499/500/501/1000/1001 行健康跨页不被误判截断；增量续传 499/500/501
 *  - P1 #4 失败路径 stdout 是整份可直接 JSON.parse 的文档
 *
 * 全部使用临时合成 NT 夹具与临时 HOME；不触碰真实微信数据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const WHO = 'wxid_synthetic_contact'
const SKIP_REASON: string | false = (() => {
  const probe = spawnSync('python', ['-c', 'import sqlcipher3'], { encoding: 'utf8' })
  return probe.status === 0 ? false : 'python + sqlcipher3 unavailable, so the synthetic NT store cannot be built'
})()
const skip = SKIP_REASON ? { skip: SKIP_REASON } : {}

interface Fixture { home: string }

function withFixture(shards: number, rows: number, run: (f: Fixture) => void): void {
  const home = mkdtempSync(join(tmpdir(), 'weflow-recheck-'))
  const built = spawnSync('python', [
    join(process.cwd(), 'test', 'fixtures', 'make_synthetic_nt.py'),
    '--out', home, '--talker', WHO, '--per-shard', String(rows), '--shards', String(shards), '--json',
  ], { cwd: process.cwd(), encoding: 'utf8' })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  try {
    run({ home })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function runCli(f: Fixture, args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], {
    cwd: process.cwd(), encoding: 'utf8',
    env: { ...process.env, HOME: f.home, USERPROFILE: f.home },
    timeout: 180_000,
  })
}

/** Strict: every JSON-mode stdout in this file must be one parseable document. */
function jsonOut(r: { stdout: string; stderr: string; status: number | null }, label: string): any {
  try {
    return JSON.parse(String(r.stdout).trim())
  } catch {
    assert.fail(`${label}: stdout is not one JSON document: ${String(r.stdout).slice(0, 240)} / stderr=${String(r.stderr).slice(0, 160)}`)
  }
}

function stateFile(home: string): string {
  const dir = join(home, '.weflow-cli', 'sync')
  const files = readdirSync(dir).filter(n => n.endsWith('.json'))
  assert.equal(files.length, 1, 'one sync state file expected')
  return join(dir, files[0])
}

function shard(home: string, index: number): string {
  return join(home, 'db_storage', 'message', `message_${index}.db`)
}

function timesOf(r: any): number[] {
  return (r.messages as any[]).map(m => Number(m.createTime)).sort((a, b) => a - b)
}

test('P0 #1: full/since × restored/vanished share one clear rule; verify is repeatable', { ...skip, timeout: 240_000 }, () => {
  const combos: Array<{ full: boolean; restore: boolean; label: string; cleared: boolean; returned: number }> = [
    { full: true, restore: true, label: 'full_restored', cleared: true, returned: 6 },
    { full: false, restore: false, label: 'since_vanished', cleared: false, returned: 4 },
    { full: false, restore: true, label: 'since_restored', cleared: true, returned: 6 },
    { full: true, restore: false, label: 'full_vanished', cleared: false, returned: 4 },
  ]
  for (const c of combos) {
    withFixture(3, 2, (f) => {
      const good = jsonOut(runCli(f, ['messages', WHO, '--json']), `${c.label} control`)
      assert.equal(good.success, true)
      assert.equal(good.messages.length, 6)
      assert.equal(good.meta.coverage, 'complete')

      const target = shard(f.home, 1)
      const raw = readFileSync(target)
      writeFileSync(target, Buffer.from('invalid synthetic fixture'))
      let first: any
      try {
        const flags = c.full ? ['--full'] : ['--since', '2023-01-01']
        const r1 = runCli(f, ['sync', 'run', WHO, '--yes', ...flags, '--json'])
        first = jsonOut(r1, `${c.label} first run`)
        assert.equal(first.recordsReturned, 4, `${c.label} first read`)
        assert.equal(first.shards.failed, 1)
        assert.ok(first.pendingCoverage, `${c.label} first pending`)
      } finally {
        if (c.restore) writeFileSync(target, raw)
        else renameSync(target, join(f.home, 'offline.synthetic')) // rename away; keep the temp fixture's shard count discovery honest
      }

      // Second run is always --full. A full run covers a dated gap and a
      // full-history gap; a vanished failed shard still blocks clearing.
      const r2 = runCli(f, ['sync', 'run', WHO, '--yes', '--full', '--json'])
      const after = jsonOut(r2, `${c.label} second run`)
      assert.equal(after.recordsReturned, c.returned, `${c.label} second read`)
      assert.equal(r2.status, 0, `${c.label} second run should succeed as a read`)

      const statePath = stateFile(f.home)
      const beforeVerify = readFileSync(statePath)
      const one = jsonOut(runCli(f, ['sync', 'status', WHO, '--json']), `${c.label} status single`)
      const list = jsonOut(runCli(f, ['sync', 'status', '--json']), `${c.label} status list`)
      const singlePending = Boolean(one.state?.pendingCoverage)
      assert.equal(singlePending, !c.cleared, `${c.label} single pending`)
      assert.equal(one.state?.coverage, c.cleared ? 'complete' : 'unverified', `${c.label} single cumulative`)
      assert.equal(one.state?.lastRunCoverage, 'complete', `${c.label} last run complete: ` + JSON.stringify(one.state))
      assert.equal(list.scopes[0]?.coverage, c.cleared ? 'complete' : 'unverified', `${c.label} list cumulative`)
      assert.equal(list.scopes[0]?.pendingCoverage ? true : false, !c.cleared, `${c.label} list pending`)

      const v1 = runCli(f, ['sync', 'verify', WHO, '--json'])
      const verify1 = jsonOut(v1, `${c.label} verify1`)
      assert.equal(verify1.success, c.cleared, `${c.label} verify result`)
      assert.equal(v1.status, c.cleared ? 0 : 1, `${c.label} verify exit`)
      const v2 = runCli(f, ['sync', 'verify', WHO, '--json'])
      const verify2 = jsonOut(v2, `${c.label} verify2`)
      assert.equal(verify2.success, c.cleared, `${c.label} verify repeat result`)
      assert.deepEqual(readFileSync(statePath), beforeVerify, `${c.label}: verify must not rewrite state`)
    })
  }
})

test('P0 #2 + P1 #4: all-unreadable sync fails cleanly, keeps success time/state, stdout is one JSON', { ...skip, timeout: 180_000 }, () => {
  withFixture(2, 2, (f) => {
    const healthy = jsonOut(runCli(f, ['sync', 'run', WHO, '--full', '--yes', '--json']), 'healthy sync')
    assert.equal(healthy.success, true)
    assert.equal(healthy.coverage, 'complete')
    assert.equal(healthy.recordsReturned, 4)
    const before = readFileSync(stateFile(f.home))
    const prior = jsonOut(runCli(f, ['sync', 'status', WHO, '--json']), 'prior status')
    const priorSuccess = prior.state.lastSuccessfulRun

    for (const i of [0, 1]) writeFileSync(shard(f.home, i), Buffer.from('invalid synthetic fixture'))

    const mr = runCli(f, ['messages', WHO, '--json'])
    assert.notEqual(mr.status, 0)
    const m = jsonOut(mr, 'all-unreadable messages') // P1 #4: direct parse, no slice
    assert.equal(m.success, false)
    assert.equal(m.code, 'READ_FAILED')

    const sr = runCli(f, ['sync', 'run', WHO, '--full', '--yes', '--json'])
    assert.notEqual(sr.status, 0, 'failed read must exit non-zero')
    const s = jsonOut(sr, 'all-unreadable sync') // P1 #4: direct parse
    assert.equal(s.success, false)
    assert.equal(s.code, 'SYNC_READ_FAILED')
    assert.ok(s.failure?.message, 'reader failure is preserved')
    assert.equal(s.recordsReturned, 0)
    assert.equal(s.coverage, 'unverified')

    assert.deepEqual(readFileSync(stateFile(f.home)), before, 'failed read must not rewrite the checkpoint')
    const status = jsonOut(runCli(f, ['sync', 'status', WHO, '--json']), 'status after failure')
    assert.equal(status.state.lastSuccessfulRun, priorSuccess, 'lastSuccessfulRun must not advance')
    assert.equal(status.state.coverage, 'complete', 'prior cumulative coverage stays as it was')
    // A failed attempt is recorded as a failed job (the latest-job pointer is
    // sort-by-id in this contract; assert the job itself, not which one wins).
    const jobsDir = join(f.home, '.weflow-cli', 'jobs')
    const jobs = readdirSync(jobsDir).filter(n => n.endsWith('.json'))
      .map(n => JSON.parse(readFileSync(join(jobsDir, n), 'utf8')))
    assert.ok(jobs.some(j => j.state === 'failed' && j.error === 'SYNC_READ_FAILED'), 'failed attempt is recorded')
  })
})

test('P1 #3: 499/500/501/1000/1001 healthy rows are complete (no false RANGE_TRUNCATED_EARLY) and export', { ...skip, timeout: 300_000 }, () => {
  for (const n of [499, 500, 501, 1000, 1001]) {
    withFixture(1, n, (f) => {
      const expected = Array.from({ length: n }, (_, i) => 1700000000 + i * 10).sort((a, b) => a - b)
      const plain = jsonOut(runCli(f, ['messages', WHO, '-n', '2000', '--json']), `rows ${n} plain`)
      assert.equal(plain.success, true)
      assert.deepEqual(timesOf(plain), expected, `rows ${n}: plain read control`)

      const ranged = jsonOut(runCli(f, ['messages', WHO, '-n', '2000', '--start', '1699999999', '--json']), `rows ${n} range`)
      assert.deepEqual(timesOf(ranged), expected, `rows ${n}: range read differs from control`)
      assert.equal(ranged.meta.coverage, 'complete', `rows ${n}: healthy range must be complete`)
      assert.ok(!ranged.meta.warnings.includes('RANGE_TRUNCATED_EARLY'), `rows ${n}: no false early-truncation warning`)
      assert.equal(ranged.meta.pagination.mayHaveMore, false, `rows ${n}: no more rows`)

      const out = join(f.home, `out-${n}`)
      const er = runCli(f, ['export', WHO, 'jsonl', '-o', out, '--incremental', '--from', '2023-01-01', '--json'])
      const exp = jsonOut(er, `rows ${n} export`)
      assert.equal(er.status, 0, `rows ${n}: export should not be refused (${exp.code || exp.error || ''})`)
      assert.equal(exp.success, true)
      assert.equal(exp.count, n)
      assert.equal(exp.meta?.coverage, 'complete')
      const files = readdirSync(out).filter(x => x.endsWith('.jsonl'))
      assert.equal(files.length, 1)
      const got = readFileSync(join(out, files[0]), 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l).createTime).sort((a, b) => a - b)
      assert.deepEqual(got, expected, `rows ${n}: file content`)
    })
  }
})

test('P1 #3: incremental resume after growth to 499/500/501 succeeds, dedupes boundary and repeats 0', { ...skip, timeout: 240_000 }, () => {
  for (const added of [499, 500, 501]) {
    withFixture(1, 2, (f) => {
      const out = join(f.home, 'out')
      const first = jsonOut(runCli(f, ['export', WHO, 'jsonl', '-o', out, '--incremental', '--json']), `resume ${added} first`)
      assert.equal(first.success, true)
      assert.equal(first.count, 2)

      // Grow the same single shard in place (same path, more rows).
      const grown = mkdtempSync(join(tmpdir(), 'weflow-recheck-grow-'))
      const built = spawnSync('python', [
        join(process.cwd(), 'test', 'fixtures', 'make_synthetic_nt.py'),
        '--out', grown, '--talker', WHO, '--per-shard', String(2 + added), '--shards', '1', '--json',
      ], { cwd: process.cwd(), encoding: 'utf8' })
      assert.equal(built.status, 0, grown)
      try {
        writeFileSync(shard(f.home, 0), readFileSync(join(grown, 'db_storage', 'message', 'message_0.db')))
      } finally {
        rmSync(grown, { recursive: true, force: true })
      }
      const expected = Array.from({ length: added + 2 }, (_, i) => 1700000000 + i * 10).sort((a, b) => a - b)
      const control = jsonOut(runCli(f, ['messages', WHO, '-n', '2000', '--json']), `resume ${added} control`)
      assert.deepEqual(timesOf(control), expected)
      assert.equal(control.meta.coverage, 'complete')

      const r = runCli(f, ['export', WHO, 'jsonl', '-o', out, '--resume', '--json'])
      const after = jsonOut(r, `resume ${added}`)
      assert.equal(r.status, 0, `resume ${added}: should append (${after.code || after.error || ''})`)
      assert.equal(after.success, true)
      assert.equal(after.count, added, `resume ${added}: only new rows appended`)
      const file = join(out, readdirSync(out).find(x => x.endsWith('.jsonl'))!)
      const times = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l).createTime).sort((a, b) => a - b)
      assert.deepEqual(times, expected, `resume ${added}: file exactly the source identities`)

      const again = jsonOut(runCli(f, ['export', WHO, 'jsonl', '-o', out, '--resume', '--json']), `resume ${added} repeat`)
      assert.equal(again.success, true)
      assert.equal(again.count, 0, `resume ${added}: repeated resume appends 0`)
    })
  }
})
