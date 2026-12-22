/**
 * 本地只读 HTTP API + SSE（P1-2）：令牌/Host/Origin 边界、只读 GET、sessions/messages/search
 * 的响应形状与 wxid 脱敏、SSE 的 ready/message 事件与 ?token=、CLI dry-run 不回显令牌。
 * 用注入的 stub 服务/搜索，不读真实微信库。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { startApiServer } from '../src/services/httpApi.js'

const TOKEN = 't'.repeat(32)

function makeFixture() {
  const now = Math.floor(Date.now() / 1000)
  const sessions = [
    { username: 'wxid_a', displayName: '联系人A', summary: '你好', lastTimestamp: now, unreadCount: 2, type: 1 },
    { username: 'wxid_b', displayName: '', summary: 'x', lastTimestamp: now - 10, unreadCount: 0, type: 1 },
  ]
  const messages = [{
    localId: 1, serverId: '1', localType: 1, createTime: now, isSend: 0,
    senderUsername: 'wxid_sender', senderDisplay: '老王',
    content: '你好', rawContent: '你好', parsedContent: '你好',
  }]
  const svc = {
    async listSessions(_keyword?: string, limit = 30) { return sessions.slice(0, limit) },
    async getMessagesInRange(_talker: string, limit = 50, from?: number, to?: number) {
      return messages
        .filter(m => (from === undefined || m.createTime >= from) && (to === undefined || m.createTime <= to))
        .slice(0, limit > 0 ? limit : 50)
    },
  }
  const calls: any[] = []
  const runPython = async (script: string, args: string[]) => {
    calls.push({ script, args })
    return { ok: true, data: { success: true, hits: [{ talker: 'wxid_hit', displayName: '甲', snippet: 'hi' }], coverage: { percent: 74 } } }
  }
  const resolveTalker = async (contact: string) => {
    if (contact === '联系人A' || contact === 'wxid_a') return 'wxid_a'
    throw new Error('not found')
  }
  return { svc: svc as any, runPython: runPython as any, resolveTalker, calls, now }
}

async function jsonFetch(url: string, init: RequestInit = {}) {
  const res = await fetch(url, init)
  const text = await res.text()
  let body: any
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}

test('startApiServer：非回环 host / 短令牌在启动前拒绝', async () => {
  await assert.rejects(() => startApiServer({ host: '0.0.0.0', port: 0, token: TOKEN }), /回环/)
  await assert.rejects(() => startApiServer({ host: '127.0.0.1', port: 0, token: 'short' }), /令牌/)
})

test('HTTP API：边界、端点响应形状、wxid 脱敏、参数校验', async () => {
  const fixture = makeFixture()
  const logs: string[] = []
  const server = await startApiServer(
    { host: '127.0.0.1', port: 0, token: TOKEN },
    { svc: fixture.svc, runPython: fixture.runPython, resolveTalker: fixture.resolveTalker, sseIntervalMs: 40, version: '9.9.9', log: l => logs.push(l) },
  )
  try {
    const auth = { authorization: `Bearer ${TOKEN}` }
    let r = await jsonFetch(`${server.url}/api/v1/health`)
    assert.equal(r.status, 401)
    assert.equal(r.body.code, 'UNAUTHORIZED')

    r = await jsonFetch(`${server.url}/api/v1/health`, { headers: { ...auth, origin: 'https://evil.example' } })
    assert.equal(r.status, 403)
    assert.equal(r.body.code, 'BAD_ORIGIN')

    r = await jsonFetch(`${server.url}/api/v1/health`, { headers: auth })
    assert.equal(r.status, 200)
    assert.equal(r.body.service, 'weflow-cli-api')
    assert.equal(r.body.version, '9.9.9')
    assert.ok(r.body.routes.some((x: any) => x.path === '/api/v1/events'))

    r = await jsonFetch(`${server.url}/api/v1/nope`, { headers: auth })
    assert.equal(r.status, 404)
    assert.equal(r.body.code, 'NOT_FOUND')

    r = await jsonFetch(`${server.url}/api/v1/health`, { method: 'POST', headers: auth })
    assert.equal(r.status, 405)
    assert.equal(r.body.code, 'METHOD_NOT_ALLOWED')

    r = await jsonFetch(`${server.url}/api/v1/sessions?limit=1`, { headers: auth })
    assert.equal(r.status, 200)
    assert.equal(r.body.sessions.length, 1)
    assert.equal(r.body.sessions[0].name, '联系人A')
    assert.equal(r.body.truncated, true)
    r = await jsonFetch(`${server.url}/api/v1/sessions?limit=5`, { headers: auth })
    assert.equal(r.body.sessions[1].name, '[redacted]')
    assert.equal(JSON.stringify(r.body).includes('wxid_'), false)

    r = await jsonFetch(`${server.url}/api/v1/messages?contact=${encodeURIComponent('联系人A')}&limit=5`, { headers: auth })
    assert.equal(r.status, 200)
    assert.equal(r.body.messages.length, 1)
    assert.equal(r.body.messages[0].localId, 1)
    assert.equal(JSON.stringify(r.body).includes('wxid_'), false)

    r = await jsonFetch(`${server.url}/api/v1/messages`, { headers: auth })
    assert.equal(r.status, 400)
    assert.equal(r.body.code, 'INVALID_ARGUMENT')
    assert.equal(r.body.field, 'contact')
    r = await jsonFetch(`${server.url}/api/v1/messages?contact=${encodeURIComponent('不存在')}`, { headers: auth })
    assert.equal(r.status, 404)
    assert.equal(r.body.code, 'TALKER_NOT_FOUND')

    r = await jsonFetch(`${server.url}/api/v1/search?query=${encodeURIComponent('家')}&limit=3`, { headers: auth })
    assert.equal(r.status, 200)
    assert.equal(r.body.hits[0].displayName, '甲')
    assert.equal(JSON.stringify(r.body).includes('wxid_'), false)
    assert.deepEqual(fixture.calls[0], {
      script: 'search_messages.py',
      args: ['--query', '家', '--limit', '3', '--scope', 'all', '--json'],
    })
    r = await jsonFetch(`${server.url}/api/v1/search?query=x&scope=bad`, { headers: auth })
    assert.equal(r.status, 400)
    assert.equal(r.body.field, 'scope')
    r = await jsonFetch(`${server.url}/api/v1/search`, { headers: auth })
    assert.equal(r.status, 400)
    assert.equal(r.body.field, 'query')
  } finally {
    await server.close()
  }
})

test('SSE：/events 先 ready 再 message，支持 ?token=，输出无 wxid', async () => {
  const fixture = makeFixture()
  const server = await startApiServer(
    { host: '127.0.0.1', port: 0, token: TOKEN },
    { svc: fixture.svc, runPython: fixture.runPython, resolveTalker: fixture.resolveTalker, sseIntervalMs: 40, version: '9.9.9' },
  )
  try {
    let r = await jsonFetch(`${server.url}/api/v1/events?since=1h`)
    assert.equal(r.status, 401)

    const controller = new AbortController()
    const res = await fetch(`${server.url}/api/v1/events?since=1h&token=${TOKEN}`, { signal: controller.signal })
    assert.equal(res.status, 200)
    assert.match(String(res.headers.get('content-type')), /text\/event-stream/)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    const deadline = Date.now() + 5000
    while (Date.now() < deadline && !(buf.includes('event: ready') && buf.includes('event: message'))) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<any>(resolve => setTimeout(() => resolve({ done: true, value: undefined }), 300)),
      ])
      if (chunk.value) buf += decoder.decode(chunk.value, { stream: true })
      else if (chunk.done) break
    }
    assert.match(buf, /event: ready/)
    assert.match(buf, /event: message/)
    assert.ok(buf.split('\n').some(line => line.startsWith('data: ') && line.includes('联系人A')))
    assert.equal(buf.includes('wxid_'), false)
    controller.abort()
  } finally {
    await server.close()
  }
})

test('CLI：serve --dry-run 输出路由且不回显令牌；缺令牌/非回环被拒', () => {
  const env = { ...process.env }
  delete env.WEFLOW_API_TOKEN
  const token = '12345678901234567890123456'
  const ok = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'bin/weflow-cli.ts', 'serve', '--dry-run', '--token', token, '--json'],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 30_000, env },
  )
  assert.equal(ok.status, 0, ok.stderr || ok.stdout)
  const data = JSON.parse(ok.stdout.trim().split('\n').pop() || '{}')
  assert.equal(data.success, true)
  assert.equal(data.dryRun, true)
  assert.ok(data.routes.includes('/api/v1/events'))
  assert.equal(ok.stdout.includes(token), false, '输出不能回显令牌')

  const missing = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', 'serve', '--dry-run', '--json'], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30_000, env,
  })
  assert.equal(missing.status, 1)
  assert.equal(JSON.parse(missing.stdout.trim()).code, 'API_TOKEN_REQUIRED')

  const badHost = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'bin/weflow-cli.ts', 'serve', '--dry-run', '--token', token, '--host', '0.0.0.0', '--json'],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 30_000, env },
  )
  assert.equal(badHost.status, 1)
  assert.equal(JSON.parse(badHost.stdout.trim()).code, 'NON_LOOPBACK_HOST')
})
