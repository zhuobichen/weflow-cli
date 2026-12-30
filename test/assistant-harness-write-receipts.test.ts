/**
 * C（D-272）：写入确认与落盘失败——待办歧义拒绝模型自选 id、确认后只改目标；
 * `save_memory` 与「记住：…」直接路径在落盘失败时不承诺持久化。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'weflow-write-receipts-'))
after(() => rmSync(home, { recursive: true, force: true }))
for (const key of Object.keys(process.env)) {
  if (key.startsWith('WEFLOW_') || key.endsWith('_API_KEY')) delete process.env[key]
}
Object.assign(process.env, {
  HOME: home, USERPROFILE: home, TZ: 'Asia/Shanghai', WEFLOW_AUDIT_DIR: home,
  WEFLOW_LEXICON_ROUTE: 'off', WEFLOW_HARNESS_GUARDS: 'off',
})

const { executeTool } = await import('../src/services/assistantTools.js')
const { setScriptRunner } = await import('../src/services/pythonBridge.js')
const { AssistantService } = await import('../src/services/assistantService.js')
const { configService } = await import('../src/services/configService.js')

// 脚本桩：有状态待办文件（t1/t2 都含"牛奶"）
let todos = [
  { id: 't1', task: '买牛奶', status: 'pending' },
  { id: 't2', task: '订牛奶', status: 'pending' },
]
let mutations: string[] = []
const resetTodos = () => {
  todos = [
    { id: 't1', task: '买牛奶', status: 'pending' },
    { id: 't2', task: '订牛奶', status: 'pending' },
  ]
  mutations = []
}
setScriptRunner(async (script: string, args: string[]) => {
  if (!script.split(/[\\/]/).pop()!.endsWith('extract_todos.py')) throw new Error('unexpected script: ' + script)
  const action = args[0]
  if (action === 'list') {
    return { stdout: JSON.stringify({ success: true, extracted: true, count: todos.length, items: todos.map(t => ({ ...t })) }), stderr: '', code: 0 }
  }
  if (action === 'done' || action === 'undone') {
    const id = args[1]
    const item = todos.find(t => t.id === id)
    if (!item) return { stdout: JSON.stringify({ success: false }), stderr: 'not found', code: 1 }
    const next = action === 'done' ? 'done' : 'pending'
    const changed = item.status !== next
    item.status = next
    mutations.push(id)
    return { stdout: JSON.stringify({ success: true, id, task: item.task, status: item.status, changed }), stderr: '', code: 0 }
  }
  return { stdout: '{}', stderr: 'unknown action', code: 2 }
})

function todoCtx(userText: string, turnState: any = {}) {
  return {
    userId: 'todo-user', memory: {} as any, cwd: process.cwd(),
    receipts: [], userText, turnState,
  } as any
}

test('待办：两条同名候选先拒绝；同轮模型自行挑 id 仍拒绝；用户确认后只改目标', async () => {
  resetTodos()
  const turnState: any = {}
  const userText = '把「牛奶」那条待办标记成已完成。'
  // ① 按 task 调：命中多条 → 拒绝并记下歧义
  const ctx1 = todoCtx(userText, turnState)
  const out1 = await executeTool('set_todo_status', { task: '牛奶', status: 'done' }, ctx1)
  assert.match(out1, /匹配到 2 条待办/)
  assert.equal(turnState.todoAmbiguous.ids.includes('t1') && turnState.todoAmbiguous.ids.includes('t2'), true)
  assert.equal((ctx1.receipts[0] as any).effect, 'refused')
  assert.deepEqual(mutations, [], '拒绝时不能发生任何写入')
  // ② 同轮模型改按 id 调：用户尚未确认 → 仍拒绝
  const ctx2 = todoCtx(userText, turnState)
  const out2 = await executeTool('set_todo_status', { id: 't1', status: 'done' }, ctx2)
  assert.match(out2, /不能自行挑选 id|还没有确认/)
  assert.equal((ctx2.receipts[0] as any).effect, 'refused')
  assert.deepEqual(mutations, [], '模型自行挑 id 也不能写入')
  // ③ 新回合：用户明确说"改 t2 那条" → 允许，且只改 t2
  const ctx3 = todoCtx('把 t2 那条牛奶待办标完成。', {})
  const out3 = await executeTool('set_todo_status', { id: 't2', status: 'done' }, ctx3)
  assert.match(out3, /已标记完成: t2/)
  assert.equal((ctx3.receipts[0] as any).effect, 'changed')
  assert.deepEqual(mutations, ['t2'])
  assert.equal(todos.find(t => t.id === 't1')!.status, 'pending', 't1 不能被顺手改掉')
  assert.equal(todos.find(t => t.id === 't2')!.status, 'done')
  // ④ 重复执行同一目标：回执 unchanged，明确区分"已改"与"本来就是"
  const ctx4 = todoCtx('把 t2 那条牛奶待办标完成。', {})
  const out4 = await executeTool('set_todo_status', { id: 't2', status: 'done' }, ctx4)
  assert.match(out4, /已标记完成: t2/)
  assert.equal((ctx4.receipts[0] as any).effect, 'unchanged')
})

test('待办：没有先按 task 调，模型直接按 id 自行挑多条候选之一 → 也拒绝', async () => {
  resetTodos()
  const ctx = todoCtx('把「牛奶」那条待办标记成已完成。', {})
  const out = await executeTool('set_todo_status', { id: 't1', status: 'done' }, ctx)
  assert.match(out, /不能自行挑选 id/)
  assert.equal((ctx.receipts[0] as any).effect, 'refused')
  assert.deepEqual(mutations, [])
  // 用户明确给出 id（即便同名多条）时继续有效
  const ctx2 = todoCtx('把 t1 标记完成', {})
  const out2 = await executeTool('set_todo_status', { id: 't1', status: 'done' }, ctx2)
  assert.match(out2, /已标记完成: t1/)
  assert.equal((ctx2.receipts[0] as any).effect, 'changed')
  assert.deepEqual(mutations, ['t1'])
})

test('save_memory：落盘失败回执 unknown 且不承诺持久化；成功/重复分别 changed/unchanged', async () => {
  const failing: any = {
    lastSaveError: null,
    addFact() { this.lastSaveError = 'EIO: read-only file system'; return true },
  }
  const ctx1: any = { userId: 'u', memory: failing, receipts: [], turnState: {} }
  const out1 = await executeTool('save_memory', { content: '用户喜欢先看结论' }, ctx1)
  assert.match(out1, /没有保存成功/)
  assert.match(out1, /重启后可能丢失/)
  assert.doesNotMatch(out1, /^\(已存入长期记忆\)$/)
  assert.equal((ctx1.receipts[0] as any).effect, 'unknown')
  assert.equal(ctx1.turnState.memorySaveFailed, true)

  const ok: any = { lastSaveError: null, addFact() { this.lastSaveError = null; return true } }
  const ctx2: any = { userId: 'u', memory: ok, receipts: [], turnState: {} }
  assert.equal(await executeTool('save_memory', { content: '新事实' }, ctx2), '(已存入长期记忆)')
  assert.equal((ctx2.receipts[0] as any).effect, 'changed')

  const dup: any = { lastSaveError: null, addFact() { this.lastSaveError = null; return false } }
  const ctx3: any = { userId: 'u', memory: dup, receipts: [], turnState: {} }
  assert.equal(await executeTool('save_memory', { content: '新事实' }, ctx3), '(与已有记忆重复, 未保存)')
  assert.equal((ctx3.receipts[0] as any).effect, 'unchanged')
})

test('「记住：…」直接路径落盘失败：不告诉模型"已写进长期记忆"，答复附确定性提醒', async () => {
  const cfg = {
    assistantPrivacy: 'open', assistantFastRoute: 'off', assistantJevDoubleCheck: 'off',
    assistantLexiconRoute: 'off',
  }
  const originalGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k in cfg ? (cfg as any)[k] : originalGet(k))
  try {
    const svc: any = new AssistantService()
    const mem: any = svc.memory
    // 模拟永久只读：addFact 改内存但落盘失败；save() 也保持失败状态
    mem.addFact = (_uid: string, content: string) => {
      ;(mem as any).saveIssue = 'EIO: read-only file system'
      mem.__lastExplicit = content
      return true
    }
    mem.save = () => { ;(mem as any).saveIssue = 'EIO: read-only file system' }
    let seen: any[] = []
    svc.callLLM = async (messages: any[]) => {
      seen = structuredClone(messages)
      return { choices: [{ message: { content: '好的。' } }] }
    }
    const reply = await svc.handleMessage('explicit-u', '记住：我对花生过敏', 'text')
    assert.match(reply, /没能把记忆保存到磁盘/)
    assert.match(reply, /重启后不一定还在/)
    const systemText = seen.filter((m: any) => m.role === 'system').map((m: any) => String(m.content)).join('\n')
    assert.doesNotMatch(systemText, /已经写进长期记忆了/, '落盘失败时不能对模型说已写入长期记忆')
    assert.match(systemText, /没能保存到磁盘|重启后可能丢失/)
    assert.equal(mem.__lastExplicit, '我对花生过敏')
  } finally {
    ;(configService as any).get = originalGet
    setScriptRunner(null)
  }
})
