/**
 * B1–B4 / C5（weflow-output-handoff）：读取失败不得压成空结果；游标只覆盖成功交付的数据；
 * HTTP/SSE 用既有错误形状/错误事件；MCP 不静默截断边界。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-output-b-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME
after(() => rmSync(HOME, { recursive: true, force: true }))

const { ChatService } = await import('../src/services/chatService.js')
const {
  collectNewMessages, NewMessagesError, normalizeNewMessagesBoundary, NEW_MESSAGES_BOUNDARY_MAX,
} = await import('../src/services/newMessagesService.js')
const { startApiServer } = await import('../src/services/httpApi.js')

const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const msg = (localId: number, createTime: number, serverId = String(localId), text = `m${localId}`): any => ({
  localId, serverId, localType: 1, createTime, isSend: 0,
  senderUsername: 'wxid_sender', content: text, rawContent: text, parsedContent: text,
})

test('B1 contacts：连接失败/查询失败返回 failure，合法空集合与正常匹配仍为成功', async () => {
  const svc: any = new ChatService()
  // 连接失败
  svc.connect = async () => ({ success: false, error: 'database locked' })
  const down = await svc.listContactsDetailed()
  assert.equal(down.contacts.length, 0)
  assert.ok(down.failure, '连接失败必须有 failure，不能只是空数组')
  assert.match(down.failure.message, /没能连上|连接|database|locked|失败/i)
  assert.deepEqual(await svc.listContacts(), [], '旧数组接口保持兼容')
  // 查询失败
  svc.connect = async () => ({ success: true })
  svc.ntCore = { getContacts: async () => ({ success: false, error: 'query failed' }) }
  const queryFail = await svc.listContactsDetailed('甲')
  assert.equal(queryFail.contacts.length, 0)
  assert.ok(queryFail.failure, '查询失败必须有 failure')
  // 合法空
  svc.ntCore = { getContacts: async () => ({ success: true, contacts: [] }) }
  const empty = await svc.listContactsDetailed('不存在')
  assert.deepEqual(empty.contacts, [])
  assert.equal(empty.failure, undefined, '合法空查询不是失败')
  // 有值
  svc.ntCore = { getContacts: async () => ({ success: true, contacts: [
    { username: 'u1', displayName: '甲', remark: '', nickname: '甲' },
  ] }) }
  const hit = await svc.listContactsDetailed('甲')
  assert.equal(hit.contacts.length, 1)
  assert.equal(hit.failure, undefined)
})

test('B1 contacts CLI 接线：使用详细结果；失败时非零退出与既有 JSON 错误形状，不写成普通空列表', () => {
  const src = read('bin/commands/contacts.ts')
  assert.match(src, /listContactsDetailed\(opts\.keyword, limit\)/)
  assert.match(src, /if \(detailed\?\.failure\)/)
  assert.match(src, /code: 'CONTACTS_FAILED'/)
  assert.match(src, /process\.exit\(1\)/)
  assert.match(src, /本次范围内未找到联系人/)
  // 失败分支在空列表分支之前，不能先打印 success:true contacts:[]
  assert.ok(src.indexOf('if (detailed?.failure)') < src.indexOf("success: true, contacts: []"))
})

test('B2 单会话：名称查找失败仍可读正文；正文读取失败整轮报错、不报告空窗', async () => {
  const goodSvc = {
    listSessionsDetailed: async () => ({ sessions: [], failure: { code: 'NAME_LOOKUP', message: '名称查不到', next: 'x' } }),
    listSessions: async () => { throw new Error('name lookup down') },
    getMessagesInRangeDetailed: async () => ({ messages: [msg(1, 600, '1')] }),
    getMessagesInRange: async () => [msg(1, 600, '1')],
  }
  const got = await collectNewMessages({ since: 500, talker: 'wxid_a' }, { svc: goodSvc as any })
  assert.equal(got.count, 1)
  assert.equal(got.messages[0].localId, 1)

  const badSvc = {
    listSessions: async () => [{ username: 'wxid_a', displayName: '联系人A' }],
    getMessagesInRangeDetailed: async () => ({
      messages: [], failure: { code: 'READ_FAILED', message: '分片读不到', next: 'weflow-cli check --deep --json' },
    }),
    getMessagesInRange: async () => [],
  }
  await assert.rejects(() => collectNewMessages({ since: 500, talker: 'wxid_a' }, { svc: badSvc as any }),
    (e: any) => e instanceof NewMessagesError && e.code === 'READ_FAILED' && /分片读不到/.test(e.message))
})

test('B2 跨会话：会话枚举失败/任一会话正文失败 → 整轮报错，不交付部分结果', async () => {
  await assert.rejects(() => collectNewMessages({ since: 500 }, { svc: {
    listSessionsDetailed: async () => ({ sessions: [], failure: { code: 'READ_FAILED', message: '会话表读失败', next: '' } }),
    listSessions: async () => [],
    getMessagesInRange: async () => [],
  } as any }), (e: any) => e instanceof NewMessagesError && e.code === 'READ_FAILED')

  const sessions = [
    { username: 'wxid_a', displayName: '联系人A', lastTimestamp: 1000 },
    { username: 'wxid_b', displayName: '联系人B', lastTimestamp: 1000 },
  ]
  await assert.rejects(() => collectNewMessages({ since: 500 }, { svc: {
    listSessions: async () => sessions,
    getMessagesInRange: async () => [],
    getMessagesInRangeDetailed: async (talker: string) => talker === 'wxid_a'
      ? { messages: [msg(1, 600, '1')] }
      : { messages: [], failure: { code: 'READ_FAILED', message: 'B 的库打不开', next: '' } },
  } as any }), (e: any) => e instanceof NewMessagesError && e.code === 'READ_FAILED' && /B/.test(e.message))
})

test('B3 同秒多页连续轮询：三轮合起来不漏不重；空窗保持 cursor 已被既有用例覆盖', async () => {
  const sessions = [{ username: 'wxid_a', displayName: '联系人A', lastTimestamp: 1000 }]
  const byTalker = { wxid_a: Array.from({ length: 7 }, (_, i) => msg(i + 1, 500, String(i + 1))) }
  const svc = {
    listSessions: async () => sessions,
    getMessagesInRange: async () => byTalker.wxid_a,
  }
  let cursor = { since: 500, boundary: [] as string[] }
  const seen: string[] = []
  for (let round = 0; round < 3; round++) {
    const r = await collectNewMessages({ since: cursor.since, boundary: cursor.boundary, limit: 3 }, { svc: svc as any })
    seen.push(...r.messages.map(m => String(m.localId)))
    cursor = r.cursor
  }
  assert.deepEqual(seen, ['1', '2', '3', '4', '5', '6', '7'], '三轮合起来按序、不重不漏')
  assert.equal(cursor.boundary.length >= 0, true)
})

test('B3 中段失败后恢复：失败轮不交付；重试按原 cursor 补全，同轮重复 identity 只交付一次', async () => {
  const sessions = [{ username: 'wxid_a', displayName: '联系人A', lastTimestamp: 1000 }]
  let failNext = true
  const svc = {
    listSessionsDetailed: async () => ({ sessions }),
    getMessagesInRangeDetailed: async () => {
      if (failNext) {
        failNext = false
        return { messages: [], failure: { code: 'READ_FAILED', message: '读取中断', next: 'weflow-cli check --deep --json' } }
      }
      return {
        messages: [
          msg(3, 500, '3'), msg(1, 500, '1'), msg(2, 500, '2'),
          msg(2, 500, '2'), msg(3, 500, '3'),
        ],
      }
    },
  }
  const inputCursor = { since: 500, boundary: [] as string[] }
  await assert.rejects(
    () => collectNewMessages({ since: inputCursor.since, boundary: inputCursor.boundary, limit: 2 }, { svc: svc as any }),
    (e: any) => e instanceof NewMessagesError && e.code === 'READ_FAILED',
  )
  assert.deepEqual(inputCursor, { since: 500, boundary: [] }, '失败轮不能改动调用方输入 cursor')

  const first = await collectNewMessages({ since: inputCursor.since, boundary: inputCursor.boundary, limit: 2 }, { svc: svc as any })
  assert.deepEqual(first.messages.map(m => String(m.localId)), ['1', '2'])
  assert.equal(first.coverage.limitReached, true)
  const second = await collectNewMessages({ since: first.cursor.since, boundary: first.cursor.boundary, limit: 2 }, { svc: svc as any })
  assert.deepEqual(second.messages.map(m => String(m.localId)), ['3'], '已交付的同秒 identity 不再重复，剩余的同秒消息仍能补出')
  assert.equal(second.count, 1)
})

test('B3 边界超过安全上限显式失败；MCP 不再静默 slice(0,500)', () => {
  assert.deepEqual(normalizeNewMessagesBoundary(['a', 'a', 'b']), ['a', 'b'], '去重保留顺序')
  const many = Array.from({ length: NEW_MESSAGES_BOUNDARY_MAX + 1 }, (_, i) => 'id' + i)
  assert.throws(() => normalizeNewMessagesBoundary(many),
    (e: any) => e instanceof NewMessagesError && e.code === 'BOUNDARY_OVERFLOW')
  const mcp = read('mcp-server/index.ts')
  assert.match(mcp, /normalizeNewMessagesBoundary\(cursor\?\.boundary\)/)
  assert.doesNotMatch(mcp, /cursor\.boundary\.map\(String\)\.slice\(0,\s*500\)/, '旧截断写法不得回来')
})

const TOKEN = 't'.repeat(32)
const auth = { Authorization: `Bearer ${TOKEN}` }
const jsonFetch = async (url: string, init: RequestInit = {}) => {
  const res = await fetch(url, init)
  return { status: res.status, body: await res.json() as any }
}

test('B4 HTTP：sessions/messages 读取失败走既有错误对象（非空成功）；search 空载荷/success=false 不当 200', async () => {
  const failure = { code: 'READ_FAILED', message: '数据库连不上', next: 'weflow-cli check --deep --json' }
  const svc = {
    listSessions: async () => [],
    getMessagesInRange: async () => [],
    listSessionsDetailed: async () => ({ sessions: [], failure }),
    getMessagesInRangeDetailed: async () => ({ messages: [], failure }),
  }
  let searchData: any = { success: false, error: 'index down' }
  const server = await startApiServer({ host: '127.0.0.1', port: 0, token: TOKEN }, {
    svc: svc as any,
    runPython: (async () => ({ ok: true, data: searchData })) as any,
    resolveTalker: async () => 'wxid_a',
    version: 'test',
  })
  try {
    const s = await jsonFetch(`${server.url}/api/v1/sessions`, { headers: auth })
    assert.equal(s.status, 502)
    assert.equal(s.body.success, false)
    assert.equal(s.body.code, 'READ_FAILED')
    assert.equal(s.body.sessions, undefined, '失败不能伪装成空 sessions 列表')
    const m = await jsonFetch(`${server.url}/api/v1/messages?contact=${encodeURIComponent('联系人A')}`, { headers: auth })
    assert.equal(m.status, 502)
    assert.equal(m.body.code, 'READ_FAILED')
    assert.equal(m.body.messages, undefined)
    const badSearch = await jsonFetch(`${server.url}/api/v1/search?query=x`, { headers: auth })
    assert.equal(badSearch.status, 502)
    assert.equal(badSearch.body.code, 'SEARCH_FAILED')
    searchData = undefined
    const emptySearch = await jsonFetch(`${server.url}/api/v1/search?query=x`, { headers: auth })
    assert.equal(emptySearch.status, 502)
    assert.equal(emptySearch.body.code, 'SEARCH_FAILED')
    searchData = { success: true, hits: [{ displayName: '甲' }], coverage: {} }
    const okSearch = await jsonFetch(`${server.url}/api/v1/search?query=x`, { headers: auth })
    assert.equal(okSearch.status, 200)
    assert.equal(okSearch.body.success, true)
    // 无效参数仍是 400，不是 502
    const invalid = await jsonFetch(`${server.url}/api/v1/search?query=x&scope=bad`, { headers: auth })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.body.code, 'INVALID_ARGUMENT')
  } finally { await server.close() }
})

test('B4/C5 SSE 轮询异常：发既有 event: error、cursor 不前进、无 message 帧、无 wxid/路径', async () => {
  const svc = {
    listSessions: async () => [{ username: 'wxid_a', displayName: '联系人A', lastTimestamp: 9_999_999_999 }],
    getMessagesInRange: async () => [],
    getMessagesInRangeDetailed: async () => ({
      messages: [], failure: { code: 'READ_FAILED', message: '分片读取失败', next: 'check' },
    }),
  }
  const server = await startApiServer({ host: '127.0.0.1', port: 0, token: TOKEN }, {
    svc: svc as any, sseIntervalMs: 40, version: 'test',
  })
  try {
    const controller = new AbortController()
    const res = await fetch(`${server.url}/api/v1/events?since=1h&token=${TOKEN}`, { signal: controller.signal })
    assert.equal(res.status, 200)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    const deadline = Date.now() + 5000
    while (Date.now() < deadline && !(buf.includes('event: ready') && buf.includes('event: error'))) {
      const chunk: any = await Promise.race([
        reader.read(), new Promise(resolve => setTimeout(() => resolve({ done: true, value: undefined }), 300)),
      ])
      if (chunk.value) buf += decoder.decode(chunk.value, { stream: true })
      else if (chunk.done) break
    }
    assert.match(buf, /event: ready/)
    assert.match(buf, /event: error/)
    assert.match(buf, /EVENT_POLL_FAILED/)
    assert.equal(buf.includes('event: message'), false, '读取失败不能发空白/伪造消息帧')
    assert.equal(buf.includes('wxid_'), false, '错误帧不泄露 wxid')
    assert.equal(/(?:[A-Za-z]:[\\/]|\/home\/|stack|at \S+:\d+)/.test(buf), false, '错误帧不泄露本机路径或堆栈')
    controller.abort()
  } finally { await server.close() }
})

test('C5 watch/CLI 接线：读取失败保持既有错误形状，JSON 模式无文案帧/交互提问', () => {
  const src = read('bin/commands/messages.ts')
  assert.match(src, /code, error: msg\.slice\(0, 240\)/)
  assert.match(src, /'NEW_MESSAGES_FAILED'/)
  assert.match(src, /BOUNDARY_OVERFLOW/)
  // watch 的错误分支在循环外统一 JSON 一行；消息循环里不打印"下一步"等导航
  const watch = src.slice(src.indexOf('if (opts.watch) {'), src.indexOf('} else {', src.indexOf('if (opts.watch) {')))
  assert.doesNotMatch(watch, /下一步|windowHint|pageHint/, 'watch 流不输出导航尾注')
})
