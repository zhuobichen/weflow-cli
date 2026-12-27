/**
 * connect 探针缓存：`connect4x` 已经调过一次 `ntCore.getSessions()` 验证连通性；
 * 首个 listSessions/listSessionsDetailed 若再 spawn 一次，就是纯重复。
 *
 * 这里钉住三件事：
 * 1. 首次 list 复用探针结果，不再调用 getSessions；
 * 2. keyword 过滤与 Python `sessions --keyword` 同口径（username/displayName/summary）；
 * 3. 缓存只消费一次——第二次 list 仍走真实读取，避免长驻进程拿到旧会话。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { ChatService } from '../src/services/chatService.js'
import { configService } from '../src/services/configService.js'

const sessions = [
  { username: 'wxid_a', type: 1, unreadCount: 0, summary: 'hello', sortTimestamp: 2, lastTimestamp: 2, displayName: '联系人A' },
  { username: 'wxid_b', type: 1, unreadCount: 0, summary: 'world', sortTimestamp: 1, lastTimestamp: 1, displayName: '联系人B' },
]

test('session probe cache: first list reuses connect probe; keyword filter and one-shot consume', async () => {
  const origGet = configService.get.bind(configService)
  const origWl = configService.getWhitelistEntries.bind(configService)
  const origBl = configService.getBlacklistEntries.bind(configService)
  // chatService 走 visibilityService；这里固定 readVisibility=off，不读本机配置。
  ;(configService as any).get = (key: string) => key === 'readVisibility' ? 'off' : origGet(key as any)
  ;(configService as any).getWhitelistEntries = () => []
  ;(configService as any).getBlacklistEntries = () => []
  try {
    const svc: any = new ChatService()
    svc.connected = true
    svc.activeVersion = '4.x'
    let calls = 0
    svc.ntCore = {
      getSessions: async (keyword?: string) => {
        calls += 1
        const kw = String(keyword || '').toLowerCase()
        const rows = kw
          ? sessions.filter(s => (s.username + s.displayName + s.summary).toLowerCase().includes(kw))
          : sessions
        return { success: true, sessions: rows }
      },
    }

    svc.probedSessions = sessions
    const first = await svc.listSessions(undefined, 50)
    assert.equal(calls, 0, 'first list must reuse the connect probe')
    assert.equal(first.length, 2)

    svc.probedSessions = sessions
    const byKeyword = await svc.listSessions('联系人B', 50)
    assert.equal(calls, 0, 'keyword filtering can reuse the probe locally')
    assert.deepEqual(byKeyword.map((s: any) => s.username), ['wxid_b'])

    // cache was consumed by the keyword list; next call must really read.
    const fresh = await svc.listSessions(undefined, 50)
    assert.equal(calls, 1, 'cache is one-shot; long-lived processes must not see stale sessions')
    assert.equal(fresh.length, 2)

    // listSessionsDetailed uses the same probe cache and keyword semantics.
    svc.probedSessions = sessions
    const detailed = await svc.listSessionsDetailed('hello', 50)
    assert.equal(calls, 1, 'detailed list reuses the probe too')
    assert.deepEqual(detailed.sessions.map((s: any) => s.username), ['wxid_a'])

    // listTargetCandidates reuses the probe cache (one-shot), ignores summary-only hits,
    // and leaves subsequent listSessions reading fresh + visibility-filtered data.
    ;(configService as any).get = (key: string) => key === 'readVisibility' ? 'whitelist' : origGet(key as any)
    svc.probedSessions = sessions
    assert.deepEqual(await svc.listTargetCandidates('hello'), [], 'summary-only keyword must not match cached candidates')
    assert.equal(calls, 1, 'listTargetCandidates reuses the connect probe')

    svc.probedSessions = sessions
    assert.deepEqual(await svc.listTargetCandidates('联系人B'), [{ username: 'wxid_b', displayName: '联系人B' }])
    assert.equal(calls, 1, 'candidate lookup consumes probe without extra spawn')

    const afterConsume = await svc.listSessions(undefined, 50)
    assert.equal(calls, 2, 'probe was consumed by listTargetCandidates; next listSessions reads fresh')
    assert.deepEqual(afterConsume, [], 'empty whitelist still hides sessions on read side')
  } finally {
    ;(configService as any).get = origGet
    ;(configService as any).getWhitelistEntries = origWl
    ;(configService as any).getBlacklistEntries = origBl
  }
})
