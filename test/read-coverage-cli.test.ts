/**
 * A1 end-to-end: messages coverage against a synthetic encrypted NT store.
 *
 * Covers control (range / limit / offset / zero-hit), degraded (one unreadable
 * shard), hidden-vs-nonexistent same shape, and total-failure READ_FAILED.
 * No real WeChat data is used; the store is built from the synthetic fixture.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

function withFixtureOpts(
  opts: { talker?: string; perShard?: number; shards?: number },
  run: (fixture: Fixture) => void,
): void {
  const home = mkdtempSync(join(tmpdir(), 'weflow-readcov-'))
  const built = spawnSync('python', [
    join(process.cwd(), 'test', 'fixtures', 'make_synthetic_nt.py'),
    '--out', home, '--talker', opts.talker || TALKER,
    '--per-shard', String(opts.perShard ?? 2), '--shards', String(opts.shards ?? 2), '--json',
  ], { cwd: process.cwd(), encoding: 'utf8' })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  try {
    run({ home })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/** 本地自然日（YYYY-MM-DD）：按运行机器时区算，避免 CI 在 UTC、开发机在 UTC+8 时日期漂移。 */
function localYmd(seconds: number): string {
  const d = new Date(seconds * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 用 Python zipfile 解到空目录并统计每页的 `.msg-row` 数（合成数据，无真实内容）。 */
function extractZip(zipPath: string): { names: string[]; rows: number; perFile: Record<string, number>; dest: string } {
  const dest = `${zipPath}.unzipped`
  mkdirSync(dest, { recursive: true })
  const code = [
    'import sys, zipfile',
    'z = zipfile.ZipFile(sys.argv[1]); z.extractall(sys.argv[2])',
    'print("\\n".join(z.namelist()))',
  ].join('\n')
  const r = spawnSync('python', ['-c', code, zipPath, dest], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  const names = r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const perFile: Record<string, number> = {}
  for (const n of names) {
    if (!n.endsWith('.html')) continue
    const html = readFileSync(join(dest, n), 'utf8')
    perFile[n] = (html.match(/class="msg-row"/g) || []).length
  }
  const rows = Object.values(perFile).reduce((a, b) => a + b, 0)
  return { names, rows, perFile, dest }
}

/** 直接改写合成库的 Name2Id（is_session=1 的行即"会话列表"），构造多会话/真实空列表。 */
function setName2Id(home: string, names: string[]): void {
  const cfg = JSON.parse(readFileSync(join(home, '.weflow-cli', 'config.json'), 'utf8'))
  const code = [
    'import sys',
    'from sqlcipher3 import dbapi2',
    'conn = dbapi2.connect(sys.argv[1])',
    'conn.execute("PRAGMA key = \\"x\'%s\'\\"" % sys.argv[2])',
    'conn.execute("DELETE FROM Name2Id")',
    'for name in sys.argv[3:]: conn.execute("INSERT INTO Name2Id (user_name, is_session) VALUES (?, 1)", (name,))',
    'conn.commit(); conn.close()',
  ].join('\n')
  const r = spawnSync('python', ['-c', code, shardPath(home, 0), cfg.ntKey + cfg.ntSalt, ...names], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr || r.stdout)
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

test('E2E 分页 HTML ZIP：真实 210 条导出，ZIP 含三页（按 --per-page 均分 70/70/70）且不夹带旧页', skip, () => {
  withFixtureOpts({ talker: 'wxid_synthetic_contact', perShard: 70, shards: 3 }, (fixture) => {
    const out = join(fixture.home, 'out-html')
    mkdirSync(out, { recursive: true })
    // 上次遗留的旧页：本次 ZIP 只能含本次 files 清单里的三页。
    writeFileSync(join(out, 'wxid_synthetic_contact_part9.html'), 'STALE PAGE FROM EARLIER RUN', 'utf8')
    const r = runCli(fixture, ['export', 'wxid_synthetic_contact', 'html', '--non-interactive', '-o', out, '--zip', '--json'])
    assert.equal(r.status, 0, `${r.stderr.slice(-300)} ${r.stdout.slice(-200)}`)
    const d = payload(r.stdout)
    assert.equal(d.success, true)
    assert.equal(d.count, 210)
    assert.ok(d.zip, '分页 HTML 的 ZIP 应成功')
    assert.ok(String(d.zip.path).replace(/\\/g, '/').endsWith('/wxid_synthetic_contact.zip'), String(d.zip.path))
    const z = extractZip(String(d.zip.path))
    assert.deepEqual(z.names.sort(), [
      'wxid_synthetic_contact_part1.html',
      'wxid_synthetic_contact_part2.html',
      'wxid_synthetic_contact_part3.html',
    ])
    assert.equal(z.rows, 210, '三页合计 210 条（不是只有第一页的 100 条）')
    // Python 的 --per-page 决定分几页后均分：210 条 → ceil(210/100)=3 页，每页 70 条。
    assert.deepEqual(Object.values(z.perFile).sort((a, b) => a - b), [70, 70, 70], '每页 70 条、共三页')
    const part1 = readFileSync(join(z.dest, 'wxid_synthetic_contact_part1.html'), 'utf8')
    assert.match(part1, /wxid_synthetic_contact_part2\.html/, '页间翻页链接指向本次分页')
    assert.match(part1, /wxid_synthetic_contact_part3\.html/)
  })
})

test('E2E 按日导出 Markdown：--date 保留给 Python，单条与批量都成功', skip, () => {
  withFixtureOpts({ talker: 'wxid_synthetic_sender', perShard: 2, shards: 2 }, (fixture) => {
    const ymd = localYmd(1_700_000_000)
    const out = join(fixture.home, 'out-md')
    const r = runCli(fixture, ['export', 'wxid_synthetic_sender', 'md', '--date', ymd, '--non-interactive', '-o', out, '--json'])
    assert.equal(r.status, 0, `${r.stderr.slice(-300)} ${r.stdout.slice(-300)}`)
    const d = payload(r.stdout)
    assert.equal(d.success, true)
    assert.equal(d.count, 4)
    assert.ok(String(d.path).endsWith('.md'))
    const md = readFileSync(String(d.path), 'utf8')
    assert.equal((md.match(/synthetic message/g) || []).length, 4)

    const batchOut = join(fixture.home, 'out-md-batch')
    const b = runCli(fixture, ['export-batch', 'md', '--batch', 'wxid_synthetic_sender', '--date', ymd, '--non-interactive', '-o', batchOut, '--json'])
    assert.equal(b.status, 0, `${b.stderr.slice(-300)} ${b.stdout.slice(-300)}`)
    const bj = payload(b.stdout)
    assert.equal(bj.success, true)
    assert.equal(bj.succeeded, 1)
    assert.equal(bj.items[0].count, 4)
    assert.ok(existsSync(String(bj.items[0].path)))
  })
})

test('E2E export-batch --all：库读失败非零退出；真实空列表仍成功；--max 仍截断', skip, () => {
  withFixtureOpts({ talker: 'wxid_synthetic_sender', perShard: 2, shards: 2 }, (fixture) => {
    const ok = runCli(fixture, ['export-batch', 'json', '--all', '--non-interactive', '-o', join(fixture.home, 'batch-ok'), '--json'])
    assert.equal(ok.status, 0, ok.stderr.slice(-300))
    const okj = payload(ok.stdout)
    assert.equal(okj.success, true)
    assert.equal(okj.total, 1)
    assert.equal(okj.succeeded, 1)
    // 库坏了：`sessions` 是 READ_FAILED，批量命令不能成功退出并报"0 个会话"。
    withCorrupt(fixture.home, [0, 1], () => {
      const bad = runCli(fixture, ['export-batch', 'json', '--all', '--non-interactive', '-o', join(fixture.home, 'batch-bad'), '--json'])
      assert.equal(bad.status, 1, '读取失败必须非零退出')
      const badj = payload(bad.stdout)
      assert.equal(badj.success, false)
      assert.equal(badj.code, 'READ_FAILED')
      assert.match(String(badj.error), /读取会话列表失败/)
      assert.equal(badj.total, undefined, '不能报告 total:0 装作没有会话')
    })
  })
  withFixtureOpts({ talker: 'wxid_synthetic_sender', perShard: 0, shards: 1 }, (fixture) => {
    // 库能读、确实没有任何会话：真实空列表仍成功。
    setName2Id(fixture.home, [])
    const sess = payload(runCli(fixture, ['sessions', '--json']).stdout)
    assert.equal(sess.success, true)
    assert.deepEqual(sess.sessions, [])
    const empty = runCli(fixture, ['export-batch', 'json', '--all', '--non-interactive', '-o', join(fixture.home, 'batch-empty'), '--json'])
    assert.equal(empty.status, 0, empty.stderr.slice(-300))
    const ej = payload(empty.stdout)
    assert.equal(ej.success, true)
    assert.equal(ej.total, 0)
    assert.equal(ej.succeeded, 0)
    assert.deepEqual(ej.items, [])
    // --max 截断仍生效：3 个会话只取前 1 个。
    setName2Id(fixture.home, ['wxid_synthetic_a', 'wxid_synthetic_b', 'wxid_synthetic_c'])
    const capped = runCli(fixture, ['export-batch', 'json', '--all', '--max', '1', '--non-interactive', '-o', join(fixture.home, 'batch-cap'), '--json'])
    const cj = payload(capped.stdout)
    assert.equal(cj.total, 1, '--max 1 只选 1 个会话')
    assert.equal(cj.items.length, 1)
  })
})

test('E2E sync verify：检查点里读过的分片消失 → 待核（非零/非 complete），恢复后通过', skip, () => {
  withFixtureOpts({ talker: 'wxid_synthetic_sender', perShard: 2, shards: 3 }, (fixture) => {
    const run = runCli(fixture, ['sync', 'run', 'wxid_synthetic_sender', '--full', '--yes', '--json'])
    assert.equal(run.status, 0, `${run.stderr.slice(-300)} ${run.stdout.slice(-300)}`)
    const rj = payload(run.stdout)
    assert.equal(rj.success, true)
    assert.equal(rj.coverage, 'complete')
    const m1 = shardPath(fixture.home, 1)
    const stash = join(fixture.home, 'message_1.db.moved')
    renameSync(m1, stash)
    try {
      const bad = runCli(fixture, ['sync', 'verify', 'wxid_synthetic_sender', '--json'])
      assert.equal(bad.status, 1, '分片消失后核验不能通过')
      const bj = payload(bad.stdout)
      assert.equal(bj.success, false)
      assert.notEqual(bj.coverage, 'complete', '覆盖不能仍标 complete')
      const check = bj.checks.find((c: any) => c.name === 'recorded-shards-readable')
      assert.ok(check, '要有对照检查点分片的检查项')
      assert.equal(check.ok, false)
      assert.deepEqual(check.missing, ['message_1.db'])
      // 这是"最新时间还在、当前发现的分片也都能打开"的场景：旧实现只看这些就会放过。
      assert.equal(bj.checks.find((c: any) => c.name === 'newest-message-present').ok, true)
      assert.equal(bj.checks.find((c: any) => c.name === 'shards-readable').ok, true)
    } finally {
      renameSync(stash, m1)
    }
    const good = runCli(fixture, ['sync', 'verify', 'wxid_synthetic_sender', '--json'])
    assert.equal(good.status, 0, good.stdout.slice(-300))
    const gj = payload(good.stdout)
    assert.equal(gj.success, true)
    assert.equal(gj.coverage, 'complete')
    assert.equal(gj.checks.find((c: any) => c.name === 'recorded-shards-readable').ok, true)
  })
})

test('E2E new-messages：分片不可读时报可重试错误、不交付；恢复后按原起点全部收到', skip, () => {
  withFixtureOpts({ talker: TALKER, perShard: 2, shards: 2 }, (fixture) => {
    const since = localYmd(1_700_000_000)
    const original = readFileSync(shardPath(fixture.home, 1))
    writeFileSync(shardPath(fixture.home, 1), Buffer.from('deliberately unreadable synthetic fixture'))
    let bad!: ReturnType<typeof runCli>
    try {
      bad = runCli(fixture, ['new-messages', '--talker', TALKER, '--since', since, '--json'])
    } finally {
      writeFileSync(shardPath(fixture.home, 1), original)
    }
    assert.equal(bad.status, 1, '缺片不能伪装成成功')
    const bj = payload(bad.stdout)
    assert.equal(bj.success, false)
    assert.equal(bj.code, 'NEW_MESSAGES_INCOMPLETE')
    assert.match(String(bj.error), /覆盖未确认/)
    assert.match(String(bj.error), /重试/)
    assert.equal('messages' in bj, false, '缺片这一轮不交付任何消息')
    const good = runCli(fixture, ['new-messages', '--talker', TALKER, '--since', since, '--json'])
    assert.equal(good.status, 0, `${good.stderr.slice(-300)} ${good.stdout.slice(-300)}`)
    const gj = payload(good.stdout)
    assert.equal(gj.success, true)
    assert.equal(gj.count, 4, '恢复后从原起点重读，两条分片的四条都在')
    assert.deepEqual(gj.messages.map((m: any) => m.localId), [1, 2, 101, 102])
    assert.equal(gj.coverage.shardReport, 'complete')
  })
})

test('E2E 空日期媒体抽取：旧网页逐字节不变、命令仍失败退出；只有显式 HTML 才写空页', skip, () => {
  withFixtureOpts({ talker: 'wxid_synthetic_sender', perShard: 2, shards: 2 }, (fixture) => {
    const out = join(fixture.home, 'out-media')
    mkdirSync(out, { recursive: true })
    const oldPage = join(out, 'wxid_synthetic_sender.html')
    const OLD = '<!DOCTYPE html><title>上次导出的网页</title><p>OLD CONTENT</p>'
    writeFileSync(oldPage, OLD, 'utf8')
    const r = runCli(fixture, ['export', 'wxid_synthetic_sender', 'json', '--media', '--date', '1999-01-01', '--non-interactive', '-o', out, '--json'])
    assert.equal(r.status, 1, '空日期没有消息，命令仍应以失败退出')
    assert.equal(readFileSync(oldPage, 'utf8'), OLD, '旧网页必须逐字节不变')
    const d = payload(r.stdout)
    assert.equal(d.success, false)
    assert.deepEqual(readdirSync(out).filter(n => n.endsWith('.html')), ['wxid_synthetic_sender.html'], '不能多出/改写 HTML')
  })
})
