/**
 * WF27-21 / D-295：偏好与账号隔离回归（2027-08）。
 *
 * 验收面：回放**记忆切换**、**授权变更**和**多入口一致性**；「无跨账号内容，拒绝后不落盘」。
 * 全部合成数据、隔离 HOME 临时目录；不联网、不调真实模型、不写真实配置/记忆。
 *
 * 覆盖：
 *  1. 用户明确拒绝记忆（不要记/别记下来/不用记/别写进记忆/我不想让你记住）→ `save_memory`
 *     拒绝且不写内存/磁盘；「别忘记/不要记错」不算拒绝；自动事实抽取也跳过被拒绝的轮次；
 *  2. 两个账号的记忆桶隔离：facts/working/搜索互不可见；切换桶只注入当前账号事实；
 *     「清空记忆」只清当前账号的事实/指针/提权状态，另一账号不变；面板桶解析随配置切换；
 *  3. 授权变更即时生效：白名单移除后立刻拒（不回复/不调模型/不写记忆/不扣配额/留审计）；
 *     加入后立刻放行；群白名单与 @ 门槛可在运行中改；被拒轮次不落盘；
 *  4. 多入口一致性：同一记忆桶经 CLI 入口（prepareCliEntry 解析）、微信入口与面板
 *     `/api/ask`、`/api/memory` 看到同一份账号记忆；面板桶由服务端决定、不接受 query 指定；
 *     MCP 的 `mcp` 桶读不到微信账号桶，且 MCP 工具面不暴露 `save_memory`。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-isolation-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME
for (const key of Object.keys(process.env)) {
  if (key.startsWith('WEFLOW_')) delete process.env[key]
}
process.env.WEFLOW_PANEL_PORT = '0'
process.env.WEFLOW_HARNESS_GUARDS = 'off'

const {
  AssistantMemory, FACT_EXTRACT_EVERY,
  explicitRememberIntent, memoryWriteRefused,
} = await import('../src/services/assistantMemory.js')
const { executeTool, MCP_TOOL_DEFS } = await import('../src/services/assistantTools.js')
const { AssistantService } = await import('../src/services/assistantService.js')
const { WechatMessageService } = await import('../src/services/wechatMessageService.js')
const { configService } = await import('../src/services/configService.js')
const { startPanelServer } = await import('../src/panel/server.js')
const { resolvePanelUserId } = await import('../src/panel/userId.js')
const { entrySharedFor } = await import('../src/services/assistantOrchestration.js')

const realGet = configService.get.bind(configService)
let cfgOverride: Record<string, string> | null = null
;(configService as any).get = (key: string) =>
  cfgOverride && key in cfgOverride ? cfgOverride[key] : realGet(key)

const boots: any[] = []
const CHANNEL = WechatMessageService.prototype as any
let handler: ((msg: any) => void) | null = null
let sent: { to: string; text: string }[] = []
let llmCalls = 0
let seenPrompts: string[] = []

function installFakeChannel(): void {
  sent = []
  handler = null
  CHANNEL.onMessage = function (cb: (msg: any) => void) { handler = cb }
  CHANNEL.startPolling = async function () { /* no polling */ }
  CHANNEL.sendText = async function (to: string, text: string) { sent.push({ to, text }); return true }
  CHANNEL.stop = async function () { /* no-op */ }
}

function directMessage(text: string, sender = 'wxid_a', conversation = sender) {
  return {
    conversationType: 'direct', conversationId: conversation, senderId: sender,
    mentionedBot: false, messageKind: 'text', messageStr: text,
  }
}

const baseConfig = () => ({
  wechatOcToken: 'fake-token', wechatOcAccountId: 'bot-1',
  assistantPrivacy: 'open', assistantLexiconRoute: 'off', assistantFastRoute: 'off',
  assistantJevDoubleCheck: 'off',
})

async function bootLoop(overrides: Record<string, string> = {}) {
  installFakeChannel()
  cfgOverride = { ...baseConfig(), ...overrides }
  llmCalls = 0
  seenPrompts = []
  const svc: any = new AssistantService()
  boots.push(svc)
  svc.callLLM = async (messages: any[]) => {
    llmCalls++
    seenPrompts.push(messages.filter((m: any) => m.role === 'system').map((m: any) => String(m.content)).join('\n'))
    return { choices: [{ message: { content: '收到' } }] }
  }
  const logs: string[] = []
  await svc.start((line: string) => logs.push(line))
  return {
    svc, logs,
    audit: () => (existsSync(join(HOME, '.weflow-cli', 'assistant_audit.log'))
      ? readFileSync(join(HOME, '.weflow-cli', 'assistant_audit.log'), 'utf8') : ''),
    deliver: async (msg: any) => { handler!(msg); await svc.queue },
  }
}

function memoryFile(): string {
  return join(HOME, '.weflow-cli', 'assistant_memory.json')
}

function diskUsers(): Record<string, any> {
  try { return JSON.parse(readFileSync(memoryFile(), 'utf8')).users || {} } catch { return {} }
}

after(async () => {
  for (const s of boots) { try { await s.stop() } catch { /* ignore */ } }
  ;(configService as any).get = realGet
  await new Promise((r) => setTimeout(r, 100))
  rmSync(HOME, { recursive: true, force: true })
})

// ───────────────────────────── 1. 拒绝后不落盘（记忆） ─────────────────────────────

test('用户拒绝记忆：save_memory 拒绝且内存/磁盘都不写；「别忘记/不要记错」不算拒绝', async () => {
  const mem = new AssistantMemory()
  const uid = 'refuse-' + Date.now()
  const refusedTexts = [
    '不要把我住院的事记下来', '别记了', '不用记这件事', '不要把这件事写进记忆',
    '我不想让你记住我的生日', '别把我住院的事保存下来', '不要在记忆里记下这个',
  ]
  for (const t of refusedTexts) assert.equal(memoryWriteRefused(t), true, `应判为拒绝：${t}`)
  for (const t of ['记住：我喜欢喝茶', '别忘记我的生日', '不要记错我的名字', '别记混了', '不要忘了周末交报告']) {
    assert.equal(memoryWriteRefused(t), false, `不应判为拒绝：${t}`)
  }
  assert.equal(explicitRememberIntent('记住：我喜欢乌龙茶'), '我喜欢乌龙茶')

  // 1) 拒绝：工具不写内存，也不写盘
  const ctx1: any = {
    userId: uid, memory: mem, receipts: [], turnState: {},
    userText: '不要把我住院的事记下来',
  }
  const out1 = await executeTool('save_memory', { content: '用户住院了' }, ctx1)
  assert.match(out1, /用户已明确表示不要记下来，未保存/)
  assert.equal((ctx1.receipts[0] as any).effect, 'refused')
  assert.deepEqual(mem.facts(uid), [], '拒绝后内存里不能有这条事实')
  assert.equal(diskUsers()[uid], undefined, '拒绝后磁盘里不能落这条用户记忆')

  // 2) 阳性对照：正常请求照常保存；「别忘记」「不要记错」不误伤
  const before = memoryFile()
  const mtime = existsSync(before) ? readFileSync(before, 'utf8') : ''
  const ctx2: any = {
    userId: uid, memory: mem, receipts: [], turnState: {},
    userText: '别忘记我的生日，也不要记错我的名字：我喜欢乌龙茶',
  }
  const out2 = await executeTool('save_memory', { content: '用户喜欢乌龙茶' }, ctx2)
  assert.equal(out2, '(已存入长期记忆)')
  assert.equal((ctx2.receipts[0] as any).effect, 'changed')
  assert.deepEqual(mem.facts(uid).map(f => f.content), ['用户喜欢乌龙茶'])
  assert.ok(diskUsers()[uid]?.facts?.some((f: any) => f.content === '用户喜欢乌龙茶'), '正常请求应已落盘')
  assert.notEqual(readFileSync(before, 'utf8'), mtime, '磁盘确实更新')
})

test('自动事实抽取跳过被拒绝的轮次：模型即使输出被拒内容也进不了记忆（对账闸门同步）', async () => {
  const mem = new AssistantMemory()
  const uid = 'extract-refuse-' + Date.now()
  for (let i = 1; i < FACT_EXTRACT_EVERY; i++) mem.addTurn(uid, 'user', `第 ${i} 句：我喜欢喝乌龙茶`)
  mem.addTurn(uid, 'user', '不要记：我明天要去医院')
  assert.equal(mem.workingWindow(uid).length, FACT_EXTRACT_EVERY)

  let prompt = ''
  const llm = async (messages: any[]) => {
    prompt = messages.map(m => String(m.content)).join('\n')
    return '["我明天要去医院", "我喜欢喝乌龙茶"]'
  }
  const added = await mem.extractFactsIfNeeded(uid, llm)
  assert.equal(added, 1, '只应加入未被拒绝的那条事实')
  assert.deepEqual(mem.facts(uid).map(f => f.content), ['我喜欢喝乌龙茶'])
  assert.doesNotMatch(prompt, /医院/, '被拒绝的轮次不应送给抽取模型')
  assert.ok(mem.facts(uid).every(f => f.sourceQuote !== '不要记：我明天要去医院'), '溯源不能指向被拒轮次')
})

// ───────────────────────────── 2. 记忆桶隔离与切换 ─────────────────────────────

test('两个账号的记忆桶互不可见；清空/重置只动当前账号（含提权状态与面板解析）', async () => {
  const mem = new AssistantMemory()
  const a = 'acct-a-' + Date.now()
  const b = 'acct-b-' + Date.now()
  mem.addFact(a, 'A 的偏好：只喝美式')
  mem.addFact(b, 'B 的偏好：只喝拿铁')
  mem.addTurn(a, 'user', 'A 的私房话')
  mem.addTurn(b, 'user', 'B 的私房话')
  mem.save()  // addTurn 是批量的，落盘由回合收尾/显式 save 触发
  assert.deepEqual(mem.searchFacts(a, '拿铁').map(f => f.content), [], 'A 搜不到 B 的事实')
  assert.deepEqual(mem.searchFacts(b, '美式').map(f => f.content), [], 'B 搜不到 A 的事实')
  assert.equal(mem.workingWindow(a).some(t => t.content.includes('B 的')), false)

  // 新实例从磁盘读回：两桶仍在且互不污染
  const reloaded = new AssistantMemory()
  assert.ok(reloaded.facts(a).some(f => f.content.includes('只喝美式')))
  assert.ok(reloaded.facts(b).some(f => f.content.includes('只喝拿铁')))
  assert.equal(reloaded.facts(a).some(f => f.content.includes('拿铁')), false)

  // 清空 A：B 的事实与窗口保持
  reloaded.reset(a)
  assert.deepEqual(reloaded.facts(a), [])
  assert.deepEqual(reloaded.workingWindow(a), [])
  assert.ok(reloaded.facts(b).some(f => f.content.includes('只喝拿铁')))
  assert.ok(reloaded.workingWindow(b).some(t => t.content === 'B 的私房话'))
  const afterReset = new AssistantMemory()
  assert.deepEqual(afterReset.facts(a), [], 'A 的清空已落盘')
  assert.ok(afterReset.facts(b).some(f => f.content.includes('只喝拿铁')), 'B 不受 A 清空影响')
  assert.deepEqual(diskUsers()[a]?.facts || [], [], '磁盘上 A 已清空')
  assert.ok(diskUsers()[b]?.facts?.length >= 1)

  // 面板桶解析随白名单/配置切换：唯一白名单 A→B 时桶跟着换；显式配置优先并如实说是否共用
  assert.equal(resolvePanelUserId({ whitelist: 'wxid_a' }).userId, 'wxid_a')
  assert.equal(resolvePanelUserId({ whitelist: 'wxid_b' }).userId, 'wxid_b')
  const switched = resolvePanelUserId({ whitelist: 'wxid_a', configured: 'wxid_b' })
  assert.equal(switched.userId, 'wxid_b')
  assert.equal(switched.shared, false, '显式桶不在白名单：如实标为分开的记忆')
})

test('服务级记忆切换：system prompt 只注入当前账号事实；清空记忆只清当前账号与提权状态', async () => {
  cfgOverride = {
    ...baseConfig(), assistantWhitelist: 'wxid_a',
  }
  const svc: any = new AssistantService()
  const a = 'wxid_a', b = 'wxid_b'
  // 用独立用户 id 避免与前面测试的持久文件冲突：先确认文件是隔离 HOME
  svc.memory.reset(a)
  svc.memory.reset(b)
  svc.memory.addFact(a, 'A 的偏好：美式咖啡')
  svc.memory.addFact(b, 'B 的偏好：拿铁')
  svc.privileges.set(a, { level: 1 })
  svc.privileges.set(b, { level: 1 })
  seenPrompts = []
  svc.callLLM = async (messages: any[]) => {
    seenPrompts.push(messages.filter((m: any) => m.role === 'system').map((m: any) => String(m.content)).join('\n'))
    return { choices: [{ message: { content: '好的' } }] }
  }
  // 两个账号先后问（同一服务、同一进程）：各自只看到自己的事实
  await svc.handleMessage(a, '我有什么偏好？', 'text')
  await svc.handleMessage(b, '我有什么偏好？', 'text')
  assert.equal(seenPrompts.length, 2)
  assert.match(seenPrompts[0], /美式咖啡/)
  assert.doesNotMatch(seenPrompts[0], /拿铁/)
  assert.match(seenPrompts[1], /拿铁/)
  assert.doesNotMatch(seenPrompts[1], /美式咖啡/)

  // 清空 A：A 的事实/窗口/提权清掉，B 的事实/窗口/提权都保留
  const cleared = await svc.handleMessage(a, '清空记忆', 'text')
  assert.match(cleared, /已清空/)
  assert.deepEqual(svc.memory.facts(a), [])
  assert.equal(svc.privileges.has(a), false, '清空记忆同时收回该账号的会话提权')
  assert.ok(svc.memory.facts(b).some((f: any) => f.content.includes('拿铁')), 'B 的事实不能被顺手清掉')
  assert.equal(svc.privileges.has(b), true, 'B 的提权状态不能受 A 影响')
  assert.equal(svc.privileges.get(b).level, 1)
  assert.deepEqual(svc.memorySnapshot(a).facts, [])
  assert.ok(svc.memorySnapshot(b).facts.some((f: any) => f.content.includes('拿铁')))
})

// ───────────────────────────── 3. 授权变更即时生效 ─────────────────────────────

test('授权变更：白名单移除后立刻拒（不回复/不调模型/不写记忆/不扣配额/留审计），加入后立刻放行', async () => {
  const s = await bootLoop({ assistantWhitelist: 'wxid_a' })
  await s.deliver(directMessage('你好', 'wxid_a'))
  assert.equal(sent.length, 1)
  assert.equal(s.svc.dailyCount, 1)
  assert.equal(llmCalls, 1)
  const winBefore = s.svc.memory.workingWindow('wxid_a').length
  const factsBefore = s.svc.memory.facts('wxid_a').length

  // 运行中把白名单换成 wxid_b：wxid_a 立即被拒
  cfgOverride = { ...cfgOverride!, assistantWhitelist: 'wxid_b' }
  await s.deliver(directMessage('再问一句，记住：A 的新秘密', 'wxid_a'))
  assert.equal(sent.length, 1, '被拒消息不回复')
  assert.equal(llmCalls, 1, '被拒消息不调模型')
  assert.equal(s.svc.dailyCount, 1, '被拒不扣配额')
  assert.equal(s.svc.memory.workingWindow('wxid_a').length, winBefore, '被拒轮次不写记忆窗口')
  assert.equal(s.svc.memory.facts('wxid_a').length, factsBefore, '被拒轮次不写事实')
  assert.equal(s.svc.memory.facts('wxid_a').some((f: any) => String(f.content).includes('秘密')), false)
  assert.match(s.audit(), /DENY_DIRECT_NOT_WHITELISTED/)

  // 新加入的 wxid_b 立即可用；与 wxid_a 的记忆互不可见
  await s.deliver(directMessage('你好', 'wxid_b'))
  assert.equal(sent.length, 2)
  assert.equal(sent[1].to, 'wxid_b')
  assert.equal(llmCalls, 2)
  assert.equal(s.svc.dailyCount, 2)
  const lastPrompt = seenPrompts[seenPrompts.length - 1]
  assert.doesNotMatch(lastPrompt, /A 的/, 'wxid_b 的提示里不能出现 wxid_a 的记忆')
})

test('授权变更：群白名单与 @ 门槛运行中切换即时生效；改回后重新拒绝', async () => {
  const s = await bootLoop({
    assistantWhitelist: 'wxid_a', assistantGroupWhitelist: 'room@chatroom',
    assistantGroupRequireMention: 'true',
  })
  const group = {
    conversationType: 'group', conversationId: 'room@chatroom', senderId: 'wxid_a',
    mentionedBot: false, messageKind: 'text', messageStr: '群里问一句',
  }
  await s.deliver(group)
  assert.equal(sent.length, 0)
  assert.match(s.audit(), /DENY_GROUP_MENTION_REQUIRED/)

  // 关闭 @ 门槛：同一条群消息立刻放行
  cfgOverride = { ...cfgOverride!, assistantGroupRequireMention: 'false' }
  await s.deliver(group)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, 'room@chatroom')

  // 撤销群白名单：即使 sender 在白名单、无需 @，也立刻拒绝
  cfgOverride = { ...cfgOverride!, assistantGroupWhitelist: '' }
  await s.deliver({ ...group, mentionedBot: true })
  assert.equal(sent.length, 1)
  assert.match(s.audit(), /DENY_GROUP_NOT_WHITELISTED/)
})

// ───────────────────────────── 4. 多入口一致性（CLI / 面板 / 微信 / MCP） ─────────────────────────────

test('多入口一致性：CLI/面板/微信共享同桶账号记忆；面板桶由服务端决定；MCP 独立桶读不到且不暴露写入', async () => {
  cfgOverride = { ...baseConfig(), assistantWhitelist: 'wxid_a' }
  const svc: any = new AssistantService()
  const entry = svc.prepareCliEntry()
  assert.equal(entry.bucket, 'wxid_a', '唯一白名单 → CLI 入口解析到同一账号桶')
  svc.callLLM = async (messages: any[]) => {
    seenPrompts.push(messages.filter((m: any) => m.role === 'system').map((m: any) => String(m.content)).join('\n'))
    return { choices: [{ message: { content: '收到' } }] }
  }
  // 通过微信/助手统一路径写一条偏好（显式「记住：」直接落盘）
  svc.memory.reset('wxid_a'); svc.memory.reset('wxid_b'); svc.memory.reset('mcp')
  await svc.handleMessage('wxid_a', '记住：我喜欢先看结论', 'text')
  assert.ok(svc.memory.facts('wxid_a').some((f: any) => f.content.includes('先看结论')))

  // 面板入口：/api/memory 与 /api/ask 都用服务端桶 wxid_a；query 改不了桶
  const panel = await startPanelServer({
    service: svc, memoryBucket: entry.bucket, memoryNote: entry.bucketNote, channel: 'local', port: 0,
  })
  try {
    const base = `http://127.0.0.1:${panel.port}`
    const token = panel.endpoint.token
    const memRes = await fetch(`${base}/api/memory?bucket=wxid_b`, { headers: { Authorization: `Bearer ${token}` } })
    assert.equal(memRes.status, 200)
    const memBody: any = await memRes.json()
    assert.equal(memBody.bucket, 'wxid_a', '面板桶由服务端决定，query 指定无效')
    assert.ok(memBody.facts.some((f: any) => f.content.includes('先看结论')))
    assert.equal(memBody.facts.some((f: any) => f.content.includes('拿铁')), false)

    // 另一账号的偏好写进同一记忆文件，但面板入口看不到
    svc.memory.addFact('wxid_b', 'B 的偏好：拿铁')
    seenPrompts = []
    const askRes = await fetch(`${base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: '我有什么偏好？' }),
    })
    assert.equal(askRes.status, 200)
    const askBody: any = await askRes.json()
    assert.equal(askBody.memoryBucket, 'wxid_a')
    assert.match(seenPrompts.join('\n'), /先看结论/, '面板入口看到当前账号的事实')
    assert.doesNotMatch(seenPrompts.join('\n'), /拿铁/, '面板入口不能看到另一账号的事实')
  } finally {
    await panel.close()
  }

  // CLI 入口（同一服务另起一次 prepareCliEntry）：同桶可见同一份事实
  const cliSvc: any = new AssistantService()
  cliSvc.callLLM = async (messages: any[]) => {
    seenPrompts.push(messages.filter((m: any) => m.role === 'system').map((m: any) => String(m.content)).join('\n'))
    return { choices: [{ message: { content: '收到' } }] }
  }
  const cliEntry = cliSvc.prepareCliEntry()
  assert.equal(cliEntry.bucket, 'wxid_a')
  const cliOutcome = await cliSvc.ask(cliEntry.bucket, '我有什么偏好？')
  assert.equal(cliOutcome.status, 'replied')
  assert.match(seenPrompts[seenPrompts.length - 1], /先看结论/)
  assert.doesNotMatch(seenPrompts[seenPrompts.length - 1], /拿铁/)
  cliSvc.stop()

  // MCP：工具面不暴露 save_memory；mcp 桶读不到微信账号桶（即使同一份记忆文件）
  const mcpNames = MCP_TOOL_DEFS.map((t: any) => t.function.name)
  assert.equal(mcpNames.includes('save_memory'), false, 'MCP 不暴露长期记忆写入')
  assert.equal(mcpNames.includes('search_memory'), true, 'MCP 仍可查自己那份 mcp 桶')
  const shared = new AssistantMemory()
  shared.addFact('mcp', 'mcp 桶里的事实：只在 MCP 可见')
  const ctxMcp: any = { userId: 'mcp', memory: shared, receipts: [], turnState: {} }
  const ctxA: any = { userId: 'wxid_a', memory: shared, receipts: [], turnState: {} }
  const mcpHit = await executeTool('search_memory', { keyword: '先看结论' }, ctxMcp)
  assert.equal(mcpHit, '(长期记忆中无相关内容)', 'MCP 的 mcp 桶不能读到微信账号 wxid_a 的记忆')
  const aHit = await executeTool('search_memory', { keyword: '先看结论' }, ctxA)
  assert.match(aHit, /先看结论/)
  const aOnMcp = await executeTool('search_memory', { keyword: '只在 MCP 可见' }, ctxA)
  assert.equal(aOnMcp, '(长期记忆中无相关内容)', '微信账号也读不到 mcp 桶的事实')
  const mcpOnMcp = await executeTool('search_memory', { keyword: '只在 MCP 可见' }, ctxMcp)
  assert.match(mcpOnMcp, /只在 MCP 可见/)

  // 入口共享策略：助手三条入口共享记忆/场景；MCP 不共享（与策略表一致）
  for (const e of ['cli', 'panel', 'wechat'] as const) {
    assert.deepEqual(entrySharedFor(e), { memory: true, scenes: true, quota: false, queue: false })
  }
  assert.deepEqual(entrySharedFor('mcp'), { memory: false, scenes: false, quota: false, queue: false })
})
