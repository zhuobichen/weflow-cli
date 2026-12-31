/**
 * 双代 MCP stdio（WF27-08 / D-288 试验分支）：旧 `initialize`（2025-11-25）与新 `2026-07-28`
 * 发现共存。旧客户端工具清单/命名/权限不得回退；新客户端能拿到 `server/discover` 与缓存元数据。
 *
 * 事实来源（SDK 2.6.0）：`serveStdio` 按首个请求判代——带 `_meta` envelope 声明的请求走 modern，
 * `initialize` 走 legacy；无 `_meta` 的裸 `server/discover` 被判 legacy（返回 -32601，符合 SDK 规则）。
 * 测试用环境变量隔离输出根与 daemon 预热，避免碰真实用户目录。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const EXPECTED_TOOLS = 47
const EXPECTED_FIRST = 'wechat.search_articles'

function envWith(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return { ...out, WEFLOW_DAEMON: '0', WEFLOW_WARMUP: '0', ...extra }
}

function transportFor(outRoot: string): StdioClientTransport {
  return new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
    env: envWith({ WEFLOW_OUTPUT_DIR: outRoot }),
  })
}

async function connect(outRoot: string, options?: ConstructorParameters<typeof Client>[1]): Promise<Client> {
  const client = new Client({ name: 'weflow-dual-era-test', version: '1.0.0' }, options)
  await client.connect(transportFor(outRoot))
  return client
}

test('双代 stdio：legacy 默认客户端仍拿到 47 工具 / 命名 / annotations，并能完成只读调用', { timeout: 40_000 }, async () => {
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-dual-legacy-'))
  let client: Client | null = null
  try {
    client = await connect(outRoot)
    assert.equal(client.getProtocolEra(), 'legacy', '旧客户端默认走 2025 握手（不得被强制升级）')
    const { tools } = await client.listTools()
    assert.equal(tools.length, EXPECTED_TOOLS, '旧客户端工具数量不得回退')
    assert.equal(tools[0]?.name, EXPECTED_FIRST)
    const byName = new Map(tools.map(t => [t.name, t]))
    // 权限/annotations 的关键语义与 docs/MCP.md 权限矩阵一致（2/4/9）
    assert.equal(byName.get('wechat.export_chat')?.annotations?.readOnlyHint, false)
    assert.equal(byName.get('wechat.topic_scan')?.annotations?.readOnlyHint, false)
    for (const name of ['wechat.search_chats', 'wechat.who_owes_reply', 'wechat.search_semantic', 'wechat.draft_reply']) {
      assert.equal(byName.get(name)?.annotations?.openWorldHint, true, `${name} 仍应 openWorldHint`)
    }
    assert.equal(byName.get('wechat.search_knowledge')?.annotations?.openWorldHint, true)
    // 合成只读任务：空输出根下 list_topics 返回可读文本而非报错
    const r = await client.callTool({ name: 'wechat.list_topics', arguments: {} })
    const text = String((r.content as any[])[0]?.text ?? '')
    assert.match(text, /专题|还没有/, '旧客户端合成只读调用应返回可读结果')
  } finally {
    try { await client?.close() } catch {}
    rmSync(outRoot, { recursive: true, force: true })
  }
})

test('双代 stdio：auto 与 pin 2026-07-28 客户端走 modern，工具清单与只读任务一致', { timeout: 45_000 }, async () => {
  for (const [label, options] of [
    ['auto', { versionNegotiation: { mode: 'auto' as const } }],
    ['pin', { versionNegotiation: { mode: { pin: '2026-07-28' } } }],
  ] as const) {
    const outRoot = mkdtempSync(join(tmpdir(), `weflow-dual-${label}-`))
    let client: Client | null = null
    try {
      client = await connect(outRoot, options as any)
      assert.equal(client.getProtocolEra(), 'modern', `${label}：应协商到 2026-07-28（不得静默回落 legacy）`)
      const { tools } = await client.listTools()
      assert.equal(tools.length, EXPECTED_TOOLS, `${label}：modern 客户端工具数量应与旧客户端一致`)
      assert.equal(tools[0]?.name, EXPECTED_FIRST)
      const version = client.getServerVersion()
      assert.equal(version?.name, 'weflow-mcp')
      assert.equal(version?.version, '1.0.0', 'serverInfo.version 是实现版本（与包版本分开），见 docs/MCP.md')
      const r = await client.callTool({ name: 'wechat.list_topics', arguments: {} })
      assert.match(String((r.content as any[])[0]?.text ?? ''), /专题|还没有/, `${label}：合成只读调用应返回可读结果`)
    } finally {
      try { await client?.close() } catch {}
      rmSync(outRoot, { recursive: true, force: true })
    }
  }
})

test('现代 server/discover 与 tools/list：supportedVersions、instructions、serverInfo 与缓存元数据', { timeout: 30_000 }, async () => {
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-dual-raw-'))
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'weflow-dual-raw', version: '1.0.0' },
    'io.modelcontextprotocol/clientCapabilities': {},
  }
  const child = spawn(process.execPath, ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: envWith({ WEFLOW_OUTPUT_DIR: outRoot }),
  })
  try {
    const responses = new Map<number, any>()
    const waiters: Array<() => void> = []
    let buf = ''
    child.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString()
      let idx: number
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim()
        buf = buf.slice(idx + 1)
        if (!line) continue
        try {
          const msg = JSON.parse(line)
          if (typeof msg.id === 'number') responses.set(msg.id, msg)
        } catch { /* 忽略非 JSON 行 */ }
        for (const w of waiters.splice(0)) w()
      }
    })
    const waitFor = (id: number, ms = 15_000): Promise<any> => new Promise((resolve, reject) => {
      const started = Date.now()
      const tick = () => {
        if (responses.has(id)) return resolve(responses.get(id))
        if (Date.now() - started > ms) return reject(new Error(`等待响应 ${id} 超时`))
        setTimeout(tick, 50)
      }
      tick()
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } }) + '\n')
    const discover = await waitFor(1)
    assert.equal(discover.error, undefined, `discover 不应报错：${JSON.stringify(discover.error)}`)
    const d = discover.result
    assert.ok(Array.isArray(d.supportedVersions) && d.supportedVersions.includes('2026-07-28'),
      `discover 应列出 2026-07-28：${JSON.stringify(d.supportedVersions)}`)
    assert.ok(d.capabilities?.tools && d.capabilities?.resources && d.capabilities?.prompts,
      'discover 应声明 tools/resources/prompts 能力')
    assert.match(String(d.instructions || ''), /weflow-cli MCP/)
    assert.deepEqual(d._meta?.['io.modelcontextprotocol/serverInfo'], { name: 'weflow-mcp', version: '1.0.0' })

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: meta } }) + '\n')
    const listed = await waitFor(2)
    assert.equal(listed.error, undefined, `tools/list 不应报错：${JSON.stringify(listed.error)}`)
    const t = listed.result
    assert.equal(t.tools.length, EXPECTED_TOOLS)
    assert.equal(t.resultType, 'complete', 'modern 结果应带 resultType')
    assert.equal(t.ttlMs, 60_000, 'tools/list 应带 cacheHints.ttlMs=60000')
    assert.equal(t.cacheScope, 'public', 'tools/list 应带 cacheHints.cacheScope=public')
    assert.deepEqual(t._meta?.['io.modelcontextprotocol/serverInfo'], { name: 'weflow-mcp', version: '1.0.0' })
  } finally {
    child.kill()
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    rmSync(outRoot, { recursive: true, force: true })
  }
})
