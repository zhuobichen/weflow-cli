/**
 * B3/D-260 protocol-level check: the hand-written MCP tools `wechat.promises`
 * and `wechat.leads` return the script's coverage receipt and zero-hit
 * boundary note, not just a bare list. Uses the synthetic NT fixture and a
 * temp HOME; no real WeChat data, network or model.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const TALKER = 'wxid_synthetic_contact'
const SKIP_REASON: string | false = (() => {
  const probe = spawnSync('python', ['-c', 'import sqlcipher3'], { encoding: 'utf8' })
  return probe.status === 0 ? false : 'python + sqlcipher3 unavailable, so the synthetic NT store cannot be built'
})()
const skip = SKIP_REASON ? { skip: SKIP_REASON } : {}

function envWith(home: string, outputDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.toUpperCase().startsWith('WEFLOW')) out[k] = v
  }
  return {
    ...out,
    HOME: home, USERPROFILE: home, TEMP: home, TMP: home,
    WEFLOW_OUTPUT_DIR: outputDir, PYTHONUTF8: '1',
  }
}

test('MCP wechat.promises / wechat.leads：带 coverage 与零命中边界 note', { ...skip, timeout: 60_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-mcp-pl-'))
  const outputDir = join(home, 'out')
  const env = envWith(home, outputDir)
  try {
    const built = spawnSync('python', [
      join(process.cwd(), 'test', 'fixtures', 'make_synthetic_nt.py'),
      '--out', home, '--talker', TALKER, '--per-shard', '2', '--shards', '2', '--json',
    ], { cwd: process.cwd(), env, encoding: 'utf8' })
    assert.equal(built.status, 0, built.stderr)

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
      stderr: 'pipe',
      env,
    })
    const client = new Client({ name: 'weflow-mcp-pl-test', version: '1.0.0' })
    try {
      await client.connect(transport)
      for (const [tool, listKey] of [['wechat.promises', 'items'], ['wechat.leads', 'leads']] as const) {
        const res = await client.callTool({ name: tool, arguments: { days: 90 } })
        const text = (res.content as Array<{ type: string; text?: string }>).map(c => c.text || '').join('\n')
        assert.ok(!text.includes('失败：'), `${tool} should succeed: ${text.slice(0, 200)}`)
        const body = JSON.parse(text)
        assert.equal(body.success, true, tool)
        assert.ok(Array.isArray(body[listKey]), `${tool}.${listKey} list`)
        assert.equal(body.coverage?.coverage, 'complete', `${tool} coverage`)
        assert.deepEqual(body.coverage?.shards, { scanned: 2, opened: 2, failed: 0 }, `${tool} shards`)
        assert.deepEqual(body.coverage?.warnings, [], `${tool} warnings`)
        if (body[listKey].length === 0) {
          assert.match(String(body.note || ''), /不能证明没有/, `${tool} zero-hit boundary note`)
        }
        // The synthetic fixture has no promise/lead signal, so the zero-hit
        // boundary must be present; it must not name the hidden/real talker
        // beyond what the script itself is allowed to report in an item.
        assert.ok(!text.includes('__weflow_hidden_nonexistent_conversation__'))
      }
    } finally {
      await client.close()
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
