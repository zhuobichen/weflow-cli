/**
 * 增量新消息（P1-4）：跨会话按时间窗取消息 + 可续传 cursor（since + boundary），
 * 达到 limit 时只推进到已交付的最后一条（不漏/不重）；显示名优先、wxid 形态脱敏；
 * 以及 CLI/MCP 的入口校验。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Client } from "@modelcontextprotocol/client";
import {
  collectNewMessages,
  contactLabel,
  formatNewMessageItem,
} from '../src/services/newMessagesService.js'

function msg(localId: number, createTime: number, serverId = String(localId), text = `m${localId}`): any {
  return {
    localId, serverId, localType: 1, createTime, isSend: 0,
    senderUsername: 'wxid_sender', content: text, rawContent: text, parsedContent: text,
  }
}

function stubService(sessions: any[], byTalker: Record<string, any[]>) {
  const calls: string[] = []
  const svc = {
    async listSessions(_keyword?: string, _limit?: number) { return sessions },
    async getMessagesInRange(talker: string, _limit?: number, from?: number) {
      calls.push(talker)
      return (byTalker[talker] || []).filter(m => from === undefined || m.createTime >= from)
    },
  }
  return { svc: svc as any, calls }
}

test('contactLabel / formatNewMessageItem：显示名优先，wxid 形态脱敏，长文本截断', () => {
  assert.equal(contactLabel('联系人A', 'wxid_a'), '联系人A')
  assert.equal(contactLabel('', 'wxid_a'), '[redacted]')
  assert.equal(contactLabel('wxid_x', 'wxid_x'), '[redacted]')
  assert.equal(contactLabel('', '123@chatroom'), '[redacted]')
  const item = formatNewMessageItem({ username: 'wxid_a', displayName: '联系人A' }, msg(1, 100, '1', 'x'.repeat(1500)))
  assert.equal(item.contact, '联系人A')
  assert.equal(item.text.length, 1000)
  assert.equal(item.textTruncated, true)
  assert.equal(item.isSelf, false)

  // M1：群消息正文的发送者前缀（wxid_…:）与正文里内嵌的 wxid/群 id 不能漏出
  const group = formatNewMessageItem(
    { username: '123@chatroom', displayName: '示例群' },
    msg(2, 100, '2', 'wxid_sender_abc:\n大家好，找 wxid_other 确认 foo@openim'),
  )
  assert.equal(group.text.startsWith('大家好'), true, '发送者前缀应被剥掉')
  assert.equal(group.text.includes('wxid_'), false)
  assert.equal(group.text.includes('openim'), false)
  assert.match(group.text, /\[redacted\]/)
  assert.equal(formatNewMessageItem({ username: 'wxid_a' }, msg(3, 100, '3', 'wxid_x:\n文字')).text, '文字')
})

test('collectNewMessages：跨会话排序/去重、跳过旧会话、按 limit 续传不漏不重', async () => {
  const sessions = [
    { username: 'wxid_a', displayName: '联系人A', lastTimestamp: 1000 },
    { username: '123@chatroom', displayName: '示例群', lastTimestamp: 1000 },
    { username: 'wxid_old', displayName: '旧会话', lastTimestamp: 100 },
  ]
  const s1 = [msg(1, 500, '1'), msg(2, 600, '2')]
  const s2 = [msg(1, 500, '3'), msg(5, 500, '4'), msg(6, 500, '5')]
  const { svc, calls } = stubService(sessions, { wxid_a: s1, '123@chatroom': s2, wxid_old: [msg(1, 100, '9')] })

  const all = await collectNewMessages({ since: 500 }, { svc, now: () => 2000 })
  assert.equal(all.success, true)
  assert.equal(all.count, 5)
  assert.deepEqual(all.messages.map(m => m.contact), ['联系人A', '示例群', '示例群', '示例群', '联系人A'])
  assert.deepEqual(all.messages.map(m => m.time), [500, 500, 500, 500, 600])
  assert.equal(all.coverage.sessionsScanned, 3)
  assert.equal(all.coverage.sessionsMatched, 2)
  assert.equal(all.coverage.limitReached, false)
  assert.equal(calls.includes('wxid_old'), false, '旧会话不应被查询')

  // limit=2：只取最早的 2 条，cursor 停在 500 + 边界 identity；下一次接着取剩下的 3 条
  const first = await collectNewMessages({ since: 500, limit: 2 }, { svc, now: () => 2000 })
  assert.equal(first.count, 2)
  assert.equal(first.coverage.limitReached, true)
  assert.equal(first.cursor.since, 500)
  assert.equal(first.cursor.boundary.length, 2)
  const second = await collectNewMessages(
    { since: first.cursor.since, boundary: first.cursor.boundary, limit: 10 },
    { svc, now: () => 2000 },
  )
  const keys = [...first.messages, ...second.messages].map(m => `${m.contact}|${m.localId}|${m.time}`)
  assert.equal(keys.length, 5)
  assert.equal(new Set(keys).size, 5, '两次合起来不重复')
  assert.equal(second.count, 3)
})

test('collectNewMessages：空窗保持 cursor（晚到消息仍可取）；talker 模式；wxid 回退脱敏', async () => {
  const sessions = [{ username: 'wxid_a', displayName: '联系人A', lastTimestamp: 2500 }]
  const byTalker: Record<string, any[]> = { wxid_a: [msg(1, 500, '1')] }
  const { svc } = stubService(sessions, byTalker)
  const empty = await collectNewMessages({ since: 2000 }, { svc, now: () => 3000 })
  assert.equal(empty.count, 0)
  assert.equal(empty.cursor.since, 2000, '空窗不推进到 now（否则晚到消息会漏）')
  assert.deepEqual(empty.cursor.boundary, [])

  // M2：查询时刻之后才可见、但 createTime 早于 now 的晚到消息，下一轮仍要能取到
  byTalker.wxid_a = [msg(5, 2500, '5')]
  const late = await collectNewMessages(
    { since: empty.cursor.since, boundary: empty.cursor.boundary },
    { svc, now: () => 3000 },
  )
  assert.equal(late.count, 1)
  assert.equal(late.messages[0].localId, 5)

  const one = await collectNewMessages({ since: 400, talker: 'wxid_a' }, { svc, now: () => 3000 })
  assert.equal(one.count, 1)
  assert.equal(one.messages[0].contact, '联系人A')
  assert.equal(one.coverage.sessionsScanned, 1)

  const redacted = await collectNewMessages(
    { since: 400, talker: 'wxid_unknown' },
    { svc: { async listSessions() { return [] }, async getMessagesInRange() { return [msg(2, 500, '2')] } } as any, now: () => 3000 },
  )
  assert.equal(redacted.messages[0].contact, '[redacted]')

  await assert.rejects(() => collectNewMessages({ since: 0, limit: 0 }, { svc }), /limit/)
})

test('collectNewMessages：已知缺片 → READ_INCOMPLETE 不交付不推进；恢复后原游标两条各收到一次', async () => {
  const good = (name: string) => ({ name, opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null })
  const failed = (name: string) => ({ name, opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' })
  const m1 = msg(1, 1000, '1'), m2 = msg(2, 1010, '2')
  let shard0: any = good('message_0.db')
  const shard1: any = good('message_1.db')
  const msgs = [m1, m2]
  const svc = {
    async listSessions() { return [{ username: 'wxid_a', displayName: '联系人A', lastTimestamp: 1010 }] },
    async getMessagesInRange() { return msgs },
    async getMessagesInRangeDetailed() {
      const items = [shard0, shard1]
      return {
        // 与真实后端一致：较早分片不可读时仍返回较新分片里的可读消息，并附带分片报告。
        messages: msgs.filter(m => shard0.opened || m.localId === 2),
        shards: { scanned: items.length, opened: items.filter(i => i.opened).length, failed: items.filter(i => !i.opened).length, items },
        pagination: { limit: 0, offset: 0, returned: 1, mayHaveMore: false },
      }
    },
  }
  // 较早的一片不可读：普通读取会交付较新一条并推进游标；这里必须整轮拒绝、保留原游标。
  shard0 = failed('message_0.db')
  await assert.rejects(
    () => collectNewMessages({ since: 1000, boundary: [] }, { svc: svc as any, now: () => 2000 }),
    (err: any) => err?.code === 'READ_INCOMPLETE' && /覆盖未确认/.test(err.message)
      && /重试/.test(err.message) && err.meta?.coverage === 'unverified',
  )
  // 恢复分片：原样传回原游标 → 两条都在。
  shard0 = good('message_0.db')
  const recovered = await collectNewMessages({ since: 1000, boundary: [] }, { svc: svc as any, now: () => 2000 })
  assert.deepEqual(recovered.messages.map(m => m.localId), [1, 2])
  assert.equal(recovered.coverage.shardReport, 'complete')
  assert.deepEqual(recovered.coverage.warnings, [])
  // 传回恢复后的游标 → 0 条：两条各收到一次。
  const again = await collectNewMessages(
    { since: recovered.cursor.since, boundary: recovered.cursor.boundary },
    { svc: svc as any, now: () => 2000 },
  )
  assert.equal(again.count, 0)
})

test('collectNewMessages：提前截断同缺片一样保留游标；无分片报告的后端仍交付但单独标注', async () => {
  const truncSvc = {
    async listSessions() { return [{ username: 'wxid_a', displayName: 'A', lastTimestamp: 1000 }] },
    async getMessagesInRange() { return [] },
    async getMessagesInRangeDetailed() { return { messages: [msg(1, 1000)], truncatedEarly: true } },
  }
  await assert.rejects(
    () => collectNewMessages({ since: 1000 }, { svc: truncSvc as any, now: () => 2000 }),
    (err: any) => err?.code === 'READ_INCOMPLETE' && /RANGE_TRUNCATED_EARLY/.test(err.message),
  )
  // 旧后端没有分片报告：不因拿不到报告而失败，但结果里单独标注 unavailable。
  const { svc } = stubService([{ username: 'wxid_a', displayName: 'A', lastTimestamp: 1000 }], { wxid_a: [msg(1, 1000)] })
  const legacy = await collectNewMessages({ since: 1000 }, { svc, now: () => 2000 })
  assert.equal(legacy.count, 1)
  assert.equal(legacy.coverage.shardReport, 'unavailable')
  assert.deepEqual(legacy.coverage.warnings, ['SHARD_REPORT_UNAVAILABLE'])
})

test('CLI：--since 解析失败在取数前返回 INVALID_ARGUMENT；help 有 new-messages', () => {
  const bad = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', 'new-messages', '--since', '不是日期', '--json'], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30_000,
  })
  assert.equal(bad.status, 1)
  const data = JSON.parse(bad.stdout.trim().split('\n').pop() || '{}')
  assert.equal(data.success, false)
  assert.equal(data.code, 'INVALID_ARGUMENT')
  assert.equal(data.field, 'since')

  const help = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', '--help'], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30_000,
  })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /^\s+new-messages\b/m)
})

test('live MCP：wechat.get_new_messages 在工具表里，坏 since 返回明确错误', { timeout: 25_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
  })
  const client = new Client({ name: 'weflow-new-messages-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const names = (await client.listTools()).tools.map(t => t.name)
    assert.ok(names.includes('wechat.get_new_messages'))
    const out = await client.callTool({ name: 'wechat.get_new_messages', arguments: { since: '不是日期' } })
    const text = String((out.content[0] as any).text || '')
    assert.match(text, /获取新消息失败/)
  } finally {
    await client.close()
  }
})

test('live MCP：缺片时 get_new_messages 不交付并提示重试；恢复后同一 since 取全、传回游标 0 条', { timeout: 60_000 }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-mcp-newmsg-'))
  const built = spawnSync('python', [
    join(process.cwd(), 'test', 'fixtures', 'make_synthetic_nt.py'),
    '--out', home, '--talker', 'wxid_synthetic_sender', '--per-shard', '2', '--shards', '2', '--json',
  ], { cwd: process.cwd(), encoding: 'utf8' })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  const shard1 = join(home, 'db_storage', 'message', 'message_1.db')
  const original = readFileSync(shard1)
  const d = new Date(1_700_000_000 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const since = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  Object.assign(env, { HOME: home, USERPROFILE: home, WEFLOW_DAEMON: '0', WEFLOW_WARMUP: '0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
    env,
  })
  const client = new Client({ name: 'weflow-new-messages-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    // 较早分片不可读：MCP 不能交付较新一条并让调用方推进游标。
    writeFileSync(shard1, Buffer.from('deliberately unreadable synthetic fixture'))
    const bad = await client.callTool({ name: 'wechat.get_new_messages', arguments: { since } })
    const badText = String((bad.content[0] as any).text || '')
    assert.match(badText, /获取新消息失败/)
    assert.match(badText, /覆盖未确认/)
    assert.match(badText, /重试/)
    assert.equal(badText.includes('"messages"'), false, '缺片这一轮不能交付任何消息')

    // 恢复分片：同一 since（原游标）重取 → 四条全在、分片报告齐全。
    writeFileSync(shard1, original)
    const ok = await client.callTool({ name: 'wechat.get_new_messages', arguments: { since } })
    const parsed = JSON.parse(String((ok.content[0] as any).text || ''))
    assert.equal(parsed.success, true)
    assert.equal(parsed.count, 4)
    assert.equal(parsed.coverage.shardReport, 'complete')
    assert.deepEqual(parsed.messages.map((m: any) => m.localId), [1, 2, 101, 102])
    // 传回游标 → 0 条：四条各收到一次。
    const again = await client.callTool({ name: 'wechat.get_new_messages', arguments: { cursor: parsed.cursor } })
    const againParsed = JSON.parse(String((again.content[0] as any).text || ''))
    assert.equal(againParsed.success, true)
    assert.equal(againParsed.count, 0)
  } finally {
    try { await client.close() } catch {}
    writeFileSync(shard1, original)
    rmSync(home, { recursive: true, force: true })
  }
})
