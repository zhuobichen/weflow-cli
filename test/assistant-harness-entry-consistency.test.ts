/**
 * D（D-272）：同一轮结果在各入口一致（CLI / 面板 / 通道）。
 *
 * 结束原因来自本轮局部状态：正常回答/诚实说明 = replied；模型错误、空答复 =
 * error（`TURN_FAILED`）；耗尽 = error 且保留已核实部分。对外只给安全提示。
 * 额度、内置、拒绝分支没有本轮轨迹，不把旧轨迹挂到这一轮上。
 */
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'weflow-entry-consistency-'))
after(() => rmSync(home, { recursive: true, force: true }))
for (const key of Object.keys(process.env)) {
  if (key.startsWith('WEFLOW_') || key.endsWith('_API_KEY')) delete process.env[key]
}
Object.assign(process.env, {
  HOME: home, USERPROFILE: home, TZ: 'Asia/Shanghai', WEFLOW_AUDIT_DIR: home,
  WEFLOW_LEXICON_ROUTE: 'off', WEFLOW_HARNESS_GUARDS: 'off',
})

const { AssistantService } = await import('../src/services/assistantService.js')
const MAX_TOOL_ROUNDS = 6 // assistantService.ts 的常量（未导出；与实现保持一致）
const { SAFE_TURN_ERROR, settleTurnEnd, failedCorrection } =
  await import('../src/services/assistantTurn.js')
const { buildAgentEnvelope } = await import('../src/services/agentCli.js')
const { configService } = await import('../src/services/configService.js')
const { startPanelServer } = await import('../src/panel/server.js')

const cfg: Record<string, string> = {
  assistantPrivacy: 'open', assistantFastRoute: 'off', assistantJevDoubleCheck: 'off',
  assistantLexiconRoute: 'off',
}
const originalGet = configService.get.bind(configService)
beforeEach(t => {
  t.mock.method(configService, 'get', (k: string) => (k in cfg ? cfg[k] : originalGet(k)))
})

let seq = 0
const user = () => 'entry-user-' + (++seq)

const meta = (bucket: string, svc: any) => ({
  bucket, bucketNote: '模拟', scene: null, elapsedMs: 0, channelActive: false, channelConfigured: false,
  quota: { ...svc.quotaState(), scope: 'process' as const },
  shared: { memory: true, scenes: true, quota: false, queue: false },
})

function serviceWith(replies: any[], routeDecider?: () => Promise<any>) {
  const svc: any = new AssistantService(routeDecider ? { routeDecider } : undefined)
  let i = 0
  svc.callLLM = async () => {
    const item = replies[Math.min(i++, replies.length - 1)]
    if (item instanceof Error) throw item
    return item
  }
  svc.prepareCliEntry()
  return svc
}

test('模型调用失败：ask 给安全 error（TURN_FAILED），handleMessage 外壳仍保留给旧调用者', async () => {
  const u = user()
  const svc = serviceWith([new Error('LLM 500: secret-token /home/private/path')])
  const outcome = await svc.ask(u, '你好')
  assert.equal(outcome.status, 'error')
  assert.equal(outcome.message, SAFE_TURN_ERROR)
  assert.doesNotMatch(outcome.message, /secret-token|private|LLM 500/)
  const env = buildAgentEnvelope(outcome, meta(u, svc))
  assert.equal(env.success, false)
  assert.equal(env.status, 'error')
  assert.equal(env.code, 'TURN_FAILED')
  assert.equal(env.error, SAFE_TURN_ERROR)
  // 旧调用者直接调 handleMessage：仍是人读的兜底文案（本地排障用，不直接进通道）
  const direct = await svc.handleMessage(user(), '在吗', 'text')
  assert.match(direct, /大脑暂时离线/)
})

test('空答复：进入占位文案前先判定，ask 返回 error 而不是把 (空回复) 当回答', async () => {
  const u = user()
  const svc = serviceWith([{ choices: [{ message: { content: '   ' } }] }])
  const outcome = await svc.ask(u, '说点什么')
  assert.equal(outcome.status, 'error')
  assert.equal(outcome.message, SAFE_TURN_ERROR)
  const env = buildAgentEnvelope(outcome, meta(u, svc))
  assert.equal(env.code, 'TURN_FAILED')
  assert.equal(env.success, false)
})

test('耗尽：error/TURN_FAILED，但保留已核实、可展示的脱敏部分', async () => {
  const u = user()
  const tool = {
    choices: [{
      message: {
        content: '',
        tool_calls: [{ id: 'call-x', type: 'function', function: { name: 'search_memory', arguments: '{"keyword":"甲"}' } }],
      },
    }],
  }
  const svc = serviceWith(Array(MAX_TOOL_ROUNDS).fill(tool))
  svc.memory.addFact(u, '用户偏好甲方案')
  const outcome = await svc.ask(u, '查一下甲')
  assert.equal(outcome.status, 'error')
  assert.match(outcome.message, /本轮未完成，已核实的部分如下/)
  assert.match(outcome.message, /用户偏好甲方案/)
  assert.doesNotMatch(outcome.message, /换个问法|处理太复杂/)
  const env = buildAgentEnvelope(outcome, meta(u, svc))
  assert.equal(env.status, 'error')
  assert.equal(env.code, 'TURN_FAILED')
})

test('settleTurnEnd / failedCorrection 纯函数：正常/空/错误/耗尽与纠错退路', () => {
  assert.deepEqual(settleTurnEnd({ kind: 'answer', text: ' 你好 ' }), { status: 'replied', text: ' 你好 ' })
  assert.deepEqual(settleTurnEnd({ kind: 'error' }), { status: 'error', message: SAFE_TURN_ERROR })
  assert.deepEqual(settleTurnEnd({ kind: 'empty' }), { status: 'error', message: SAFE_TURN_ERROR })
  assert.deepEqual(settleTurnEnd({ kind: 'answer', text: '  ' }), { status: 'error', message: SAFE_TURN_ERROR })
  assert.deepEqual(settleTurnEnd({ kind: 'exhausted' }), {
    status: 'error', message: '本轮达到处理上限，未能完成核实。',
  })
  assert.deepEqual(settleTurnEnd({ kind: 'exhausted', verifiedPartial: '已核实的一句话' }), {
    status: 'error', message: '本轮未完成，已核实的部分如下。\n已核实的一句话',
  })
  assert.equal(failedCorrection('claimed-query-without-tool', '编造 9.6 倍'),
    '当前证据不足，无法核实这项结论。')
  assert.equal(failedCorrection('fabricated-after-not-found', '编造 9.6 倍'),
    '当前证据不足，无法核实这项结论。')
  assert.equal(failedCorrection('single-day-passed-as-range', '原答复'), '原答复')
})

async function bootPanel(outcome: any, opts: { trace?: any; turnTrace?: any } = {}) {
  const calls: any[] = []
  const service: any = {
    isChannelActive: () => false,
    quotaState: () => ({ used: 1, limit: 100 }),
    recentTrace: () => opts.trace,
    memorySnapshot: () => ({ facts: [], summary: '', workingTurns: 0, saveError: '' }),
    ask: async (bucket: string, text: string) => { calls.push({ bucket, text }); return outcome },
  }
  if ('turnTrace' in opts) service.lastTurnTrace = () => opts.turnTrace
  const server = await startPanelServer({ service, memoryBucket: 'wxid_me', channel: 'local', port: 0 })
  const base = `http://127.0.0.1:${server.port}`
  const token = server.endpoint.token
  const ask = () => fetch(`${base}/api/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text: '问题' }),
  })
  return { server, ask, calls }
}

test('面板：error 走既有 500 + TURN_FAILED，但把安全提示交给页面（不是空泛失败）', async () => {
  const p = await bootPanel({ status: 'error', message: '本轮未完成，已核实的部分如下。\n已核实一句' })
  try {
    const res = await p.ask()
    assert.equal(res.status, 500)
    const body: any = await res.json()
    assert.equal(body.ok, false)
    assert.equal(body.code, 'TURN_FAILED')
    assert.equal(body.error, '本轮未完成，已核实的部分如下。\n已核实一句')
    assert.equal(body.trace, undefined, '失败分支不附轨迹')
  } finally { await p.server.close() }
})

test('面板：额度分支不附旧轨迹；本轮没新轨迹（内置等）也不附旧记录', async () => {
  const oldTrace = { at: 'old', steps: [{ kind: 'tool', name: 'get_messages' }], reasoning: '' }
  // 额度：服务只看最近旧轨迹、lastTurnTrace 为 undefined → 不附
  const quota = await bootPanel({ status: 'quota-exceeded', text: '今日额度已用完, 明天再来吧' },
    { trace: oldTrace, turnTrace: undefined })
  try {
    const res = await quota.ask()
    assert.equal(res.status, 200)
    const body: any = await res.json()
    assert.equal(body.status, 'quota-exceeded')
    assert.deepEqual(body.trace, { lines: [], reasoning: '' }, '额度分支不能挂旧轨迹')
  } finally { await quota.server.close() }
  // replied 但本轮无轨迹（如内置指令）：同样不挂旧记录
  const builtin = await bootPanel({ status: 'replied', text: '✓ 对话记忆已清空, 重新开始' },
    { trace: oldTrace, turnTrace: undefined })
  try {
    const res = await builtin.ask()
    assert.equal(res.status, 200)
    const body: any = await res.json()
    assert.equal(body.status, 'replied')
    assert.deepEqual(body.trace, { lines: [], reasoning: '' }, '没有本轮轨迹就不附上一轮旧记录')
  } finally { await builtin.server.close() }
  // replied 且本轮有新轨迹：正常附上
  const fresh = {
    at: new Date().toISOString(), userId: 'wxid_me', questionChars: 2,
    steps: [{ kind: 'tool', name: 'list_sessions', args: '{}', bytes: 10, produced: true }],
    rounds: 1, toolCalls: 1, reasoning: '', reasoningChars: 0, answerChars: 2,
    stop: 'answered', elapsedMs: 5,
  }
  const ok = await bootPanel({ status: 'replied', text: '收到' }, { trace: oldTrace, turnTrace: fresh })
  try {
    const res = await ok.ask()
    assert.equal(res.status, 200)
    const body: any = await res.json()
    assert.ok(body.trace.lines.some((l: string) => l.includes('list_sessions')), '本轮新轨迹要正常显示')
    assert.ok(!JSON.stringify(body.trace).includes('wxid_me'))
  } finally { await ok.server.close() }
})

test('面板：超时不再等这一轮，但不会重复调用 service.ask（不自动重放）', async () => {
  // 直接验证 /api/ask 对 withTimeout 的处理不会二次调用：用一个立即返回的桩即可
  // （真正挂起 180s 会拖慢套件；超时分支行为由 withTimeout 单测与既有面板用例覆盖）。
  const p = await bootPanel({ status: 'replied', text: '只答一次' })
  try {
    const res = await p.ask()
    assert.equal(res.status, 200)
    await res.json()
    assert.equal(p.calls.length, 1, '一次请求只触发一次 ask')
  } finally { await p.server.close() }
})
