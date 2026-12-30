/**
 * WP6：多入口助手编排一致性（agent/CLI、守护进程面板、微信通道、MCP 工具面）。
 *
 * 同一句测试问句走三条助手入口，结果/配额/trace/错误语义必须一致；入口差异收在
 * `src/services/assistantOrchestration.ts` 的策略表里。MCP 没有"问助手"入口——它只暴露
 * 同一批工具（`MCP_TOOL_DEFS`）并复用 `executeTool`，所以这里验证策略表给它的工具面、
 * confirm 门与可用性判据（`unavailableToolReason`）和助手侧同源，而不是伪造一个 MCP 问答。
 */
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'weflow-orch-parity-'))
after(() => rmSync(home, { recursive: true, force: true }))
for (const key of Object.keys(process.env)) {
  if (key.startsWith('WEFLOW_') || key.endsWith('_API_KEY')) delete process.env[key]
}
Object.assign(process.env, {
  HOME: home, USERPROFILE: home, TZ: 'Asia/Shanghai', WEFLOW_AUDIT_DIR: home,
  WEFLOW_LEXICON_ROUTE: 'off', WEFLOW_HARNESS_GUARDS: 'off',
})

const { AssistantService } = await import('../src/services/assistantService.js')
const {
  entryPolicy, entrySharedFor, lastTurnTraceFor, toolsForEntry, unavailableToolsForEntry,
  ASSISTANT_ENTRIES,
} = await import('../src/services/assistantOrchestration.js')
const { TOOL_DEFS, MCP_TOOL_DEFS, availableToolDefs, unavailableToolReason } =
  await import('../src/services/assistantTools.js')
const { SAFE_TURN_ERROR } = await import('../src/services/assistantTurn.js')
const { buildAgentEnvelope } = await import('../src/services/agentCli.js')
const { configService } = await import('../src/services/configService.js')
const { startPanelServer } = await import('../src/panel/server.js')

const originalGet = configService.get.bind(configService)
let cfg: Record<string, string> = {}
beforeEach(t => {
  t.mock.method(configService, 'get', (k: string) => (k in cfg ? cfg[k] : originalGet(k)))
})

let seq = 0
const user = () => 'parity-user-' + (++seq)

// ---------------------------------------------------------------- 策略表与工具面

test('入口策略表：四个入口的差异只在策略里；记忆/场景共享、配额与队列为进程内', () => {
  assert.deepEqual([...ASSISTANT_ENTRIES].sort(), ['cli', 'mcp', 'panel', 'wechat'])
  for (const entry of ['cli', 'panel', 'wechat', 'mcp'] as const) {
    const p = entryPolicy(entry)
    assert.equal(p.entry, entry)
    assert.equal(p.quotaScope, 'process')
  }
  // 助手三条入口共享记忆/场景；MCP 不经过助手运行态、不写助手记忆（save_memory 被排除），
  // 策略表标 false，避免被误读成 MCP 也读写助手记忆桶。
  for (const entry of ['cli', 'panel', 'wechat'] as const) {
    assert.equal(entryPolicy(entry).sharesMemory, true)
    assert.equal(entryPolicy(entry).sharesScenes, true)
  }
  assert.equal(entryPolicy('mcp').sharesMemory, false)
  assert.equal(entryPolicy('mcp').sharesScenes, false)
  // 白名单只套微信来的消息；本机入口的门是端点 token
  assert.equal(entryPolicy('cli').applyWhitelist, false)
  assert.equal(entryPolicy('panel').applyWhitelist, false)
  assert.equal(entryPolicy('wechat').applyWhitelist, true)
  // MCP 客户端没有上下文：把数据送出去/写操作的工具要显式 confirm，且工具面是 MCP 暴露面
  assert.equal(entryPolicy('mcp').requiresConfirm, true)
  assert.equal(entryPolicy('mcp').toolSurface, 'mcp')
  for (const entry of ['cli', 'panel', 'wechat'] as const) {
    assert.equal(entryPolicy(entry).requiresConfirm, false)
    assert.equal(entryPolicy(entry).toolSurface, 'assistant')
  }
  assert.deepEqual(entrySharedFor('cli'), { memory: true, scenes: true, quota: false, queue: false })
  assert.deepEqual(entrySharedFor('panel'), entrySharedFor('cli'))
  assert.deepEqual(entrySharedFor('wechat'), entrySharedFor('cli'))
  assert.deepEqual(entrySharedFor('mcp'), { memory: false, scenes: false, quota: false, queue: false })
})

test('工具可用性：三条助手入口同一张可用工具表；MCP 暴露面固定，可用性判据同源', () => {
  // 助手侧（cli/panel/wechat）都只摆这台机器跑得了的工具
  const cliTools = toolsForEntry('cli').map(t => t.function.name)
  const panelTools = toolsForEntry('panel').map(t => t.function.name)
  const wechatTools = toolsForEntry('wechat').map(t => t.function.name)
  const available = availableToolDefs().map(t => t.function.name)
  assert.deepEqual(panelTools, cliTools)
  assert.deepEqual(wechatTools, cliTools)
  assert.deepEqual(cliTools, available)

  // 本机没配任何 key（临时 HOME）：需要 key 的工具确实被收起来，而不是摆一个跑不了的
  const blocked = unavailableToolsForEntry('cli')
  assert.ok(blocked.some(item => item.name === 'get_weread'), `应识别出缺 wereadApiKey 的工具：${JSON.stringify(blocked)}`)
  for (const item of blocked) {
    assert.equal(cliTools.includes(item.name), false, `${item.name} 不可用就不该在助手工具表里`)
    assert.ok(item.reason.length > 0)
  }
  // 可用 + 不可用 = 声明表，不重不漏
  assert.deepEqual([...cliTools, ...blocked.map(b => b.name)].sort(), TOOL_DEFS.map(t => t.function.name).sort())

  // MCP 的工具面是协议契约：不随本机配置增减（数量/名称固定），但"这台机器跑不了"的原因同源
  assert.deepEqual(toolsForEntry('mcp').map(t => t.function.name), MCP_TOOL_DEFS.map(t => t.function.name))
  const mcpBlocked = unavailableToolsForEntry('mcp')
  for (const item of mcpBlocked) {
    assert.equal(item.reason, unavailableToolReason(item.name), 'MCP 与助手用同一条 unavailableToolReason')
    assert.equal(blocked.find(b => b.name === item.name)?.reason, item.reason)
  }
  // 对照：换一份"全配好"的配置，两类工具面里的可用性同时翻过来
  const full = (key: string) => (['dashscopeApiKey', 'wereadApiKey', 'deepseekApiKey'].includes(key) ? 'x' : originalGet(key))
  assert.equal(toolsForEntry('cli', full).some(t => t.function.name === 'get_weread'), true)
  assert.equal(unavailableToolsForEntry('mcp', full).some(i => i.name === 'get_weread'), false)
})

test('MCP 源码确实从策略表取工具面与 confirm 门（不是另写一份 true/列表）', () => {
  const src = readFileSync(join(process.cwd(), 'mcp-server', 'index.ts'), 'utf8')
  assert.match(src, /entryPolicy\('mcp'\)\.requiresConfirm/)
  assert.match(src, /toolsForEntry\('mcp'\)/)
})

// ---------------------------------------------------------------- 真跑三条入口

function makeService(callLLM: () => Promise<any>) {
  const svc: any = new AssistantService()
  svc.callLLM = callLLM
  return svc
}

const okReply = { choices: [{ message: { content: '收到' } }] }

function inboundMessage(id: string, text: string) {
  return {
    messageId: 'm-' + id,
    fromUserId: id,
    conversationId: id,
    conversationType: 'direct' as const,
    senderId: id,
    mentionedBot: true,
    senderNickname: '甲',
    timestamp: 1,
    timestampMs: 1,
    components: [{ type: 'plain' as const, text }],
    messageStr: text,
    messageKind: 'text' as const,
    rawMessage: {},
    isReply: false,
  }
}

async function bootPanel(service: any, bucket: string) {
  const server = await startPanelServer({ service, memoryBucket: bucket, channel: 'local', port: 0 })
  const base = `http://127.0.0.1:${server.port}`
  const token = server.endpoint.token
  const ask = (body: unknown) => fetch(`${base}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
  return { server, ask }
}

test('同一句问句走 CLI / 面板 / 微信通道：答复、配额扣减与 trace 一致', async () => {
  const u = user()
  cfg = {
    assistantPrivacy: 'open', assistantFastRoute: 'off', assistantJevDoubleCheck: 'off',
    assistantLexiconRoute: 'off', assistantWhitelist: u,
  }
  const svc = makeService(async () => okReply)
  const entry = svc.prepareCliEntry()
  assert.equal(entry.bucket, u, '唯一白名单 → 与微信同一个桶')

  // 1) CLI 入口（`weflow-cli agent` 走的路径）
  const cliOutcome = await svc.ask(entry.bucket, '同一句')
  assert.deepEqual(cliOutcome, { status: 'replied', text: '收到' })
  assert.equal(svc.quotaState().used, 1)
  const cliTrace = lastTurnTraceFor(svc, entry.bucket)
  assert.ok(cliTrace && cliTrace.stop === 'answered')
  const cliEnvelope = buildAgentEnvelope(cliOutcome, {
    bucket: entry.bucket, bucketNote: entry.bucketNote, scene: null, elapsedMs: 0,
    quota: { ...svc.quotaState(), scope: entryPolicy('cli').quotaScope },
    channelActive: false, channelConfigured: false,
    toolCalls: cliTrace.toolCalls, rounds: cliTrace.rounds,
    shared: entrySharedFor('cli'),
  })
  assert.equal(cliEnvelope.success, true)
  assert.equal(cliEnvelope.reply, '收到')

  // 2) 面板入口（同一个 AssistantService / 同一条队列）
  const panel = await bootPanel(svc, entry.bucket)
  try {
    const res = await panel.ask({ text: '同一句' })
    assert.equal(res.status, 200)
    const body: any = await res.json()
    assert.equal(body.ok, true)
    assert.equal(body.status, 'replied')
    assert.equal(body.reply, '收到')
    assert.equal(svc.quotaState().used, 2)
    assert.ok(body.trace.lines.length > 0, '面板拿到本轮轨迹')
    assert.ok(!JSON.stringify(body.trace).includes(u), '轨迹不含 userId')
    assert.equal(lastTurnTraceFor(svc, entry.bucket)?.stop, 'answered')
  } finally { await panel.server.close() }

  // 3) 微信通道入站（真实 enqueueTurn → runTurn → 白名单 → 同一 handleMessage）
  let delivered: any = null
  await svc.enqueueTurn(
    { sessionId: u, text: '同一句', kind: 'text', origin: 'wechat', message: inboundMessage(u, '同一句') },
    (outcome: any) => { delivered = outcome },
    () => {},
  )
  assert.deepEqual(delivered, { status: 'replied', text: '收到' })
  assert.equal(svc.quotaState().used, 3, '三条入口各扣一次配额，计数只有一份')
  const wechatTrace = svc.recentTrace(u)
  assert.equal(wechatTrace?.stop, 'answered')
})

test('模型失败：CLI 安全 error / 面板 500 TURN_FAILED / 微信通道 error 文案一致；配额同样各扣一次', async () => {
  const u = user()
  cfg = {
    assistantPrivacy: 'open', assistantFastRoute: 'off', assistantJevDoubleCheck: 'off',
    assistantLexiconRoute: 'off', assistantWhitelist: u,
  }
  const svc = makeService(async () => { throw new Error('LLM 500: secret-token /home/private/path') })
  const entry = svc.prepareCliEntry()

  const cliOutcome = await svc.ask(entry.bucket, '失败问句')
  assert.deepEqual(cliOutcome, { status: 'error', message: SAFE_TURN_ERROR })
  assert.equal(svc.quotaState().used, 1)
  const cliEnv = buildAgentEnvelope(cliOutcome, {
    bucket: entry.bucket, bucketNote: entry.bucketNote, scene: null, elapsedMs: 0,
    quota: { ...svc.quotaState(), scope: entryPolicy('cli').quotaScope },
    channelActive: false, channelConfigured: false, shared: entrySharedFor('cli'),
  })
  assert.equal(cliEnv.success, false)
  assert.equal(cliEnv.code, 'TURN_FAILED')
  assert.equal(cliEnv.error, SAFE_TURN_ERROR)

  const panel = await bootPanel(svc, entry.bucket)
  try {
    const res = await panel.ask({ text: '失败问句' })
    assert.equal(res.status, 500)
    const body: any = await res.json()
    assert.equal(body.ok, false)
    assert.equal(body.code, 'TURN_FAILED')
    assert.equal(body.error, SAFE_TURN_ERROR)
    assert.equal(svc.quotaState().used, 2)
    assert.doesNotMatch(JSON.stringify(body), /secret-token|private/)
  } finally { await panel.server.close() }

  let delivered: any = null
  await svc.enqueueTurn(
    { sessionId: u, text: '失败问句', kind: 'text', origin: 'wechat', message: inboundMessage(u, '失败问句') },
    (outcome: any) => { delivered = outcome },
    () => {},
  )
  assert.deepEqual(delivered, { status: 'error', message: SAFE_TURN_ERROR })
  assert.equal(svc.quotaState().used, 3, '失败轮同样计入配额且三条入口一致')
  assert.doesNotMatch(JSON.stringify(delivered), /secret-token|private/)
})

test('额度耗尽轮不复用上一轮轨迹：lastTurnTraceFor 返回 undefined（agent --trace 不带旧记录）', async () => {
  const u = user()
  cfg = {
    assistantPrivacy: 'open', assistantFastRoute: 'off', assistantJevDoubleCheck: 'off',
    assistantLexiconRoute: 'off', assistantWhitelist: u,
  }
  const svc = makeService(async () => okReply)
  const entry = svc.prepareCliEntry()
  const first = await svc.ask(entry.bucket, '第一问')
  assert.equal(first.status, 'replied')
  assert.ok(lastTurnTraceFor(svc, entry.bucket), '成功轮有本轮轨迹')

  // 模拟当日额度用尽（与服务内 DAILY_LIMIT 一致），再问一轮
  ;(svc as any).dailyCount = 100
  const second = await svc.ask(entry.bucket, '第二问')
  assert.equal(second.status, 'quota-exceeded')
  assert.equal(lastTurnTraceFor(svc, entry.bucket), undefined,
    '额度耗尽轮没有本轮轨迹，不能把上一轮的轨迹带给 agent/面板')

  // 未运行态同样不携带上一轮旧轨迹
  ;(svc as any).dailyCount = 0
  ;(svc as any).running = false
  const third = await svc.ask(entry.bucket, '第三问')
  assert.equal(third.status, 'not-running')
  assert.equal(lastTurnTraceFor(svc, entry.bucket), undefined)
})

test('trace 取法单点：lastTurnTrace 优先；没有新轨迹时不挂旧记录；桩服务退回 recentTrace', () => {
  const old = { at: 'old', steps: [], rounds: 0, toolCalls: 0, stop: 'answered', elapsedMs: 1 }
  // 真实服务：额度/内置/拒绝没有新轨迹时 lastTurnTrace 为 undefined，即使 recentTrace 有旧记录
  const svc: any = {
    lastTurnTrace: () => undefined,
    recentTrace: () => old,
  }
  assert.equal(lastTurnTraceFor(svc, 'u'), undefined)
  // 桩服务没有 lastTurnTrace：退回 recentTrace
  assert.equal(lastTurnTraceFor({ recentTrace: () => old }, 'u'), old)
  assert.equal(lastTurnTraceFor({}, 'u'), undefined)
})
