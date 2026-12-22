/**
 * index 命令（P1-3）：status/build/clear 子命令、--json 与全局 --format json 的衔接，
 * 以及空的 WEFLOW_INDEX_DIR 下 status/clear 的 JSON 信封（不碰真实微信库）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { searchCoverageNote } from '../src/services/assistantTools.js'

function run(args: string[], env: Record<string, string | undefined> = {}) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', ...args], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30_000, env: { ...process.env, ...env },
  })
}

test('index：help 有三个子命令；status/clear 输出 JSON 信封', () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-index-cli-'))
  try {
    const help = run(['index', '--help'])
    assert.equal(help.status, 0, help.stderr)
    for (const sub of ['status', 'build', 'clear']) assert.match(help.stdout, new RegExp(`\\b${sub}\\b`))

    const env = { WEFLOW_INDEX_DIR: dir }
    const status = run(['index', 'status', '--json'], env)
    assert.equal(status.status, 0, status.stderr || status.stdout)
    const st = JSON.parse(status.stdout.trim().split('\n').pop() || '{}')
    assert.equal(st.success, true)
    assert.equal(st.action, 'index.status')
    assert.equal(st.built, false)
    assert.equal(st.mode, 'fts5')

    const viaFormat = run(['index', 'status', '--format', 'json'], env)
    assert.equal(viaFormat.status, 0, viaFormat.stderr || viaFormat.stdout)
    assert.equal(JSON.parse(viaFormat.stdout.trim().split('\n').pop() || '{}').action, 'index.status')

    const clear = run(['index', 'clear', '--json'], env)
    assert.equal(clear.status, 0, clear.stderr || clear.stdout)
    const cl = JSON.parse(clear.stdout.trim().split('\n').pop() || '{}')
    assert.equal(cl.success, true)
    assert.equal(cl.removed, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('searchCoverageNote：补充索引状态写进 coverage 文案', () => {
  const base = { indexed: 740, total: 1000, percent: 74, note: '已启用补充索引（FTS5）' }
  const built = searchCoverageNote({
    ...base,
    index: { mode: 'fts5', built: true, stale: false, rows: 260, updatedAt: '2026-01-01 00:00:00', skippedShards: [] },
  })
  assert.match(built, /本地补充索引（fts5）：生效，260 条，更新于 2026-01-01 00:00:00/)
  const skipped = searchCoverageNote({
    ...base,
    index: { mode: 'fts5', built: true, stale: false, rows: 260, updatedAt: '2026-01-01 00:00:00', skippedShards: [{ name: 'message_1.db', reason: 'KEY_REJECTED' }] },
  })
  assert.match(skipped, /跳过 1 个分片/)
  const stale = searchCoverageNote({
    ...base,
    index: { mode: 'fts5', built: true, stale: true, rows: 260, updatedAt: '', skippedShards: [] },
  })
  assert.match(stale, /本地补充索引（fts5）：已过期/)
  const none = searchCoverageNote({ ...base, index: { mode: 'fts5', built: false, stale: false, rows: null, updatedAt: '', skippedShards: [] } })
  assert.match(none, /本地补充索引（fts5）：未建立，0 条/)
})
