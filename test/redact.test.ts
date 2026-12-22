/**
 * MCP 脚本输出脱敏（审核 M2）：wxid / 群 id 替换成 [redacted]；storage_overview 去掉 accountDir、
 * topTalkers[].talker 与回退成 wxid 的 name。纯函数测试。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { redactWxidStrings, sanitizeStorageOverview } from '../mcp-server/redact.js'

test('redactWxidStrings：只替换 wxid/群/开放 IM id，普通名字与正文保留', () => {
  const out = redactWxidStrings({
    keep: 'hello 世界',
    id: 'wxid_abc123',
    group: '123456@chatroom',
    openim: 'foo@openim',
    list: ['wxid_y', '联系人A', 42],
  }) as any
  assert.equal(out.keep, 'hello 世界')
  assert.equal(out.id, '[redacted]')
  assert.equal(out.group, '[redacted]')
  assert.equal(out.openim, '[redacted]')
  assert.deepEqual(out.list, ['[redacted]', '联系人A', 42])
  assert.equal(JSON.stringify(out).includes('wxid_'), false)
})

test('sanitizeStorageOverview：去掉 accountDir / talker，name 回退 wxid 也去掉', () => {
  const raw = {
    schema: 'weflow-storage/v1',
    accountDir: 'C:/private/wechat',
    totalBytes: 10,
    topTalkers: [
      { hash: 'h1', talker: 'wxid_abc', name: 'wxid_abc', bytes: 5, files: 1 },
      { hash: 'h2', talker: 'wxid_def', name: '联系人A', bytes: 5, files: 1 },
    ],
    detail: { people: [{ name: 'Bob', talker: 'wxid_bob' }] },
  }
  const out = sanitizeStorageOverview(raw) as any
  assert.equal('accountDir' in out, false)
  assert.equal(out.topTalkers[0].name, undefined)
  assert.equal('talker' in out.topTalkers[0], false)
  assert.equal(out.topTalkers[1].name, '联系人A')
  assert.equal('talker' in out.topTalkers[1], false)
  assert.equal(out.detail.people[0].talker, '[redacted]')
  assert.equal(JSON.stringify(out).includes('wxid_'), false)
  assert.equal(JSON.stringify(out).includes('C:/private'), false)
})
