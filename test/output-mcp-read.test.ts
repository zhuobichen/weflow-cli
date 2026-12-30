/**
 * A8（weflow-output-handoff）：MCP 导出在前页分片报告干净、后页失败时，
 * 必须把失败位交给 buildReadMeta，得到 partial + READ_FAILED，保留已有消息，不传 detail。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildReadMeta } from '../src/services/readCoverage.js'

const ROOT = process.cwd()
const mcp = readFileSync(join(ROOT, 'mcp-server', 'index.ts'), 'utf8')

test('A8 MCP 导出把 detailed.failure 交给 buildReadMeta（接线检查）', () => {
  assert.match(mcp, /failure:\s*Boolean\(detailed\?\.failure\)/,
    'MCP 的 meta 计算必须传 failure 位，否则前页干净报告会让后页失败变成 complete')
  const start = mcp.indexOf('async function exportMessagesForMcp')
  const end = mcp.indexOf('function parseFrontmatter', start)
  const fn = mcp.slice(start, end)
  assert.match(fn, /detailed\.failure\.code/, 'failure 对象保留 code')
  assert.match(fn, /detailed\.failure\.message/, 'failure 对象保留 message')
  assert.match(fn, /detailed\.failure\.next/, 'failure 对象保留 next')
  assert.doesNotMatch(fn, /detail\s*:/, 'MCP 不把原始 detail 传给调用方')
})

test('A8 前页分片报告干净 + 后页失败 → meta.coverage=partial 且 READ_FAILED，不发 detail', () => {
  const cleanShards = {
    scanned: 2, opened: 2, failed: 0, items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
      { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
    ],
  }
  const meta = buildReadMeta({
    shards: cleanShards,
    failure: true,
    pagination: { limit: 20, offset: 0, returned: 12, mayHaveMore: false },
  })
  assert.equal(meta.coverage, 'partial')
  assert.ok(meta.warnings.includes('READ_FAILED'))
  assert.ok(!JSON.stringify(meta).includes('detail'))
  // 对照：报告缺失且无明确失败 → unverified，不能当完整
  const unverified = buildReadMeta({})
  assert.equal(unverified.coverage, 'unverified')
})
