/**
 * 本地 HTTP 双代协议（WF27-15 / D-292，2027-06）：与 stdio 双代（WF27-08）对齐——
 * 同一个 `--http` 端点同时服务旧版 `initialize`（2025 时代）与新版 `server/discover`（2026-07-28）。
 *
 * 约束：
 *  - 旧版请求的 JSON 响应形状、工具清单/命名/annotations 与旧传输逐字同形（`mcp-http.test.ts` 15 项仍全过）；
 *  - 新版请求（带 `_meta` envelope + `MCP-Protocol-Version: 2026-07-28`）走 `createMcpHandler` 的 modern 腿，
 *    能 discover、列 47 工具、做合成只读调用，并拿到 `resultType` / `ttlMs` / `cacheScope`；
 *  - 路由用 SDK 的 `isLegacyRequest`（与 createMcpHandler 同一段分类代码），不自写判据；
 *  - 原有来源/权限约束对两代一视同仁：无令牌 → 401、伪造 Origin/Host → 403、超大 body → 413。
 *
 * 本文件用 WEFLOW_OUTPUT_DIR 指向临时输出根（在动态 import 之前设置），不碰仓库真实 output。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT_ROOT = mkdtempSync(join(tmpdir(), 'weflow-http-dual-out-'))
process.env.WEFLOW_OUTPUT_DIR = OUT_ROOT
process.env.WEFLOW_DAEMON = '0'
process.env.WEFLOW_WARMUP = '0'

const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
const { resolveHttpOptions } = await import('../mcp-server/httpConfig.js')
const { startHttpServer, MCP_HTTP_PATH } = await import('../mcp-server/http.js')
const { buildServer } = await import('../mcp-server/index.js')

const TOKEN = 'c'.repeat(24) + 'dual'
const EXPECTED_TOOLS = 47

async function withServer(fn: (base: string, port: number) => Promise<void>): Promise<void> {
  const opts = resolveHttpOptions({}, ['--http=0', `--token=${TOKEN}`])!
  const running = await startHttpServer(opts, buildServer)
  try {
    await fn(`http://127.0.0.1:${running.port}`, running.port)
  } finally {
    await running.close()
  }
}

/** 一个连接 HTTP 端点的 v2 SDK 客户端（默认 legacy / auto / pin 由 options 决定）。 */
async function connectHttp(
  base: string, options?: ConstructorParameters<typeof Client>[1],
): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(base + MCP_HTTP_PATH), {
    requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
  })
  const client = new Client({ name: 'weflow-http-dual-era-test', version: '1.0.0' }, options)
  await client.connect(transport)
  return client
}

const ENVELOPE_META = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'weflow-http-raw', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
}

function modernHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${TOKEN}`,
    'mcp-protocol-version': '2026-07-28',
    ...extra,
  }
}

async function postJson(base: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(base + MCP_HTTP_PATH, {
    method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const text = await res.text()
  let parsed: any = null
  try { parsed = JSON.parse(text) } catch { /* 保留原文 */ }
  return { status: res.status, contentType: res.headers.get('content-type') || '', text, json: parsed }
}

test('HTTP 双代：旧版默认客户端走 legacy，47 工具 / annotations 不变，合成只读调用可完成', { timeout: 30_000 }, async () => {
  await withServer(async (base) => {
    let client: any = null
    try {
      client = await connectHttp(base)
      assert.equal(client.getProtocolEra(), 'legacy', '默认客户端必须走旧 2025 握手，不得被强制升级')
      const { tools } = await client.listTools()
      assert.equal(tools.length, EXPECTED_TOOLS)
      assert.equal(tools[0]?.name, 'wechat.search_articles')
      const byName = new Map(tools.map((t: any) => [t.name, t]))
      assert.equal(byName.get('wechat.export_chat')?.annotations?.readOnlyHint, false)
      assert.equal(byName.get('wechat.topic_scan')?.annotations?.readOnlyHint, false)
      for (const name of ['wechat.search_chats', 'wechat.who_owes_reply', 'wechat.search_semantic', 'wechat.draft_reply', 'wechat.search_knowledge']) {
        assert.equal(byName.get(name)?.annotations?.openWorldHint, true, `${name} openWorldHint`)
      }
      const r = await client.callTool({ name: 'wechat.list_topics', arguments: {} })
      assert.match(String(r.content?.[0]?.text ?? ''), /专题|还没有/)
    } finally {
      try { await client?.close() } catch {}
    }
  })
})

test('HTTP 双代：auto 与 pin 2026-07-28 客户端走 modern，47 工具与合成只读调用一致', { timeout: 40_000 }, async () => {
  await withServer(async (base) => {
    for (const [label, options] of [
      ['auto', { versionNegotiation: { mode: 'auto' as const } }],
      ['pin', { versionNegotiation: { mode: { pin: '2026-07-28' } } }],
    ] as const) {
      let client: any = null
      try {
        client = await connectHttp(base, options as any)
        assert.equal(client.getProtocolEra(), 'modern', `${label}：应协商到 2026-07-28`)
        const { tools } = await client.listTools()
        assert.equal(tools.length, EXPECTED_TOOLS)
        assert.equal(tools[0]?.name, 'wechat.search_articles')
        assert.equal(client.getServerVersion()?.name, 'weflow-mcp')
        assert.equal(client.getServerVersion()?.version, '1.0.0')
        const r = await client.callTool({ name: 'wechat.list_topics', arguments: {} })
        assert.match(String(r.content?.[0]?.text ?? ''), /专题|还没有/, `${label}：合成只读调用应返回可读结果`)
      } finally {
        try { await client?.close() } catch {}
      }
    }
  })
})

test('HTTP modern 原始请求：server/discover 与 tools/list 带 supportedVersions / resultType / 缓存元数据', { timeout: 30_000 }, async () => {
  await withServer(async (base) => {
    // 裸 discover（无 envelope）没有 modern 声明 → 分类为 legacy，旧传输答 JSON-RPC 错误（对照，防止路由全放行）
    const bare = await postJson(base, { jsonrpc: '2.0', id: 10, method: 'server/discover', params: {} }, {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`,
    })
    assert.equal(bare.json?.result?.supportedVersions, undefined, '无 envelope 的 discover 不应走 modern')

    // 带 envelope + 标准头的 modern discover
    const discover = await postJson(base, {
      jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: ENVELOPE_META },
    }, modernHeaders({ 'mcp-method': 'server/discover' }))
    assert.equal(discover.status, 200, discover.text.slice(0, 200))
    assert.match(discover.contentType, /application\/json/, 'responseMode=json：modern 普通结果也回 JSON')
    const d = discover.json?.result
    assert.ok(Array.isArray(d?.supportedVersions) && d.supportedVersions.includes('2026-07-28'), JSON.stringify(d?.supportedVersions))
    assert.ok(d?.capabilities?.tools && d?.capabilities?.resources && d?.capabilities?.prompts)
    assert.match(String(d?.instructions || ''), /weflow-cli MCP/)
    assert.deepEqual(d?._meta?.['io.modelcontextprotocol/serverInfo'], { name: 'weflow-mcp', version: '1.0.0' })

    // modern tools/list：47 工具 + resultType + cacheHints
    const listed = await postJson(base, {
      jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: ENVELOPE_META },
    }, modernHeaders({ 'mcp-method': 'tools/list' }))
    assert.equal(listed.status, 200, listed.text.slice(0, 200))
    const t = listed.json?.result
    assert.equal(t?.tools?.length, EXPECTED_TOOLS)
    assert.equal(t?.resultType, 'complete', 'modern 结果应带 resultType')
    assert.equal(t?.ttlMs, 60_000, 'tools/list 应带 cacheHints.ttlMs=60000')
    assert.equal(t?.cacheScope, 'public', 'tools/list 应带 cacheHints.cacheScope=public')
    assert.deepEqual(t?._meta?.['io.modelcontextprotocol/serverInfo'], { name: 'weflow-mcp', version: '1.0.0' })

    // modern 合成只读调用：wechat.list_topics
    const called = await postJson(base, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'wechat.list_topics', arguments: {}, _meta: ENVELOPE_META },
    }, modernHeaders({ 'mcp-method': 'tools/call', 'mcp-name': 'wechat.list_topics' }))
    assert.equal(called.status, 200, called.text.slice(0, 200))
    const c = called.json?.result
    assert.match(String(c?.content?.[0]?.text ?? ''), /专题|还没有/)
    assert.equal(c?.resultType, 'complete')
  })
})

test('HTTP 双代：来源/权限边界对 modern 与 legacy 一视同仁（401 / 403 / 404）', { timeout: 30_000 }, async () => {
  const { request } = await import('node:http')
  await withServer(async (_base, port) => {
    const modernBody = JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: ENVELOPE_META },
    })
    // 无令牌：modern 请求也 401（不因带 envelope 而免鉴权）
    const noAuth = await postJson(`http://127.0.0.1:${port}`, modernBody, {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover',
    })
    assert.equal(noAuth.status, 401)
    assert.equal(noAuth.json?.result, undefined)

    // 伪造 Origin：modern 请求也 403 BAD_ORIGIN
    const badOrigin = await new Promise<{ status: number; body: string }>((resolve) => {
      const req = request({
        host: '127.0.0.1', port, path: MCP_HTTP_PATH, method: 'POST',
        headers: {
          host: `127.0.0.1:${port}`, origin: 'https://evil.example',
          'content-type': 'application/json', accept: 'application/json, text/event-stream',
          authorization: `Bearer ${TOKEN}`, 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover',
        },
      }, (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c) => { body += c })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      })
      req.end(modernBody)
    })
    assert.equal(badOrigin.status, 403)
    assert.equal(JSON.parse(badOrigin.body).code, 'BAD_ORIGIN')

    // 伪造 Host：modern 请求也 403 BAD_HOST
    const badHost = await new Promise<number>((resolve) => {
      const req = request({
        host: '127.0.0.1', port, path: MCP_HTTP_PATH, method: 'POST',
        headers: {
          host: 'evil.example.com',
          'content-type': 'application/json', accept: 'application/json, text/event-stream',
          authorization: `Bearer ${TOKEN}`, 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'server/discover',
        },
      }, (res) => { res.resume(); resolve(res.statusCode ?? 0) })
      req.end(modernBody)
    })
    assert.equal(badHost, 403)

    // 别的路径 + modern 请求：仍 404
    const otherPath = await fetch(`http://127.0.0.1:${port}/healthz`, {
      method: 'POST', headers: modernHeaders({ 'mcp-method': 'server/discover' }), body: modernBody,
    })
    assert.equal(otherPath.status, 404)
  })
})

test('HTTP 双代：非法 JSON 与超限 body 不挂起（legacy 400 解析错误 / 超限有界拒绝）', { timeout: 30_000 }, async () => {
  await withServer(async (base) => {
    // 非法 JSON：分类为 legacy，旧传输给 -32700 Parse error 400（不是挂起/500 通用失败）
    const badJson = await postJson(base, '{not-json', {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`,
    })
    assert.equal(badJson.status, 400, badJson.text.slice(0, 200))
    assert.equal(badJson.json?.error?.code, -32700)
    assert.match(String(badJson.json?.error?.message || ''), /Parse error/)

    // 超过 4 MiB 的 body：服务端在协议处理前拒绝（未读完就回 413，客户端可能看到连接被重置）；
    // 两种表现都必须是"很快结束"——不挂起、不进入工具处理。
    const huge = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad: 'x'.repeat(4 * 1024 * 1024 + 100) } })
    const started = Date.now()
    let status: number | null = null
    let errCode = ''
    try {
      const r = await postJson(base, huge, modernHeaders({ 'mcp-method': 'tools/list' }))
      status = r.status
    } catch (error: any) {
      errCode = String(error?.cause?.code || error?.code || error?.message || '')
    }
    const elapsed = Date.now() - started
    assert.ok(elapsed < 10_000, `超限 body 不应挂起（耗时 ${elapsed}ms）`)
    if (status !== null) assert.equal(status, 413)
    else assert.match(errCode, /ECONNRESET|EPIPE|socket|reset/i, `未拿到 413 时也应是连接被重置，收到 ${errCode}`)
  })
})
