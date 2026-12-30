/**
 * F（D-272）：工具批次的附加消息收尾（预派发 / 模型并行工具）。
 *
 * OpenAI 兼容协议要求 `assistant(tool_calls=N)` 后紧跟 N 条连续 `tool` 消息；
 * 失败提醒、成功提醒与取图等附加消息必须在整批 tool 消息写完后一次性追加。
 * 旧实现里预派发用默认 `deferred=[]`，这些提醒会被直接丢掉；本文件从运行时的
 * `messages` 顺序验证：正常派发、预派发、同批两工具一成一败。
 */
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'weflow-batch-tail-'))
after(() => rmSync(home, { recursive: true, force: true }))
for (const key of Object.keys(process.env)) {
  if (key.startsWith('WEFLOW_') || key.endsWith('_API_KEY')) delete process.env[key]
}
Object.assign(process.env, {
  HOME: home, USERPROFILE: home, TZ: 'Asia/Shanghai',
  WEFLOW_AUDIT_DIR: home, WEFLOW_LEXICON_ROUTE: 'on', WEFLOW_HARNESS_GUARDS: 'on',
})
globalThis.fetch = (async () => { throw new Error('此测试不应联网') }) as any

const { AssistantService } = await import('../src/services/assistantService.js')
const { chatService } = await import('../src/services/chatService.js')
const { configService } = await import('../src/services/configService.js')
const { setScriptRunner } = await import('../src/services/pythonBridge.js')

const cfg = {
  assistantPrivacy: 'open', assistantFastRoute: 'off', assistantJevDoubleCheck: 'off',
  assistantLexiconRoute: 'on',
}
const originalGet = configService.get.bind(configService)
const session = { username: 'synthetic-contact-a', displayName: '联系人A', summary: '示例' }
const at = d => new Date(2026, 11, d, 10).getTime() / 1000
const sample = (d, content) => ({
  localId: d, localType: 1, createTime: at(d), isSend: 1, content, parsedContent: content,
})
const rows = [29, 28, 27, 26, 25, 24, 23, 22].map(d => sample(d, '样本内容' + d))
let seq = 0

function conversation(script: any[]) {
  const service: any = new AssistantService()
  const rounds: any[][] = []
  const user = 'batch-tail-' + (++seq)
  service.callLLM = async (messages: any[]) => {
    const i = rounds.length
    rounds.push(structuredClone(messages))
    const item = script[i]
    if (item instanceof Error) throw item
    return { choices: [{ message: typeof item === 'string' ? { content: item } : item }] }
  }
  const send = (text: string) => service.handleMessage(user, text, 'text')
  return { service, rounds, send }
}

const call = (name: string, args: unknown, id: string) => ({
  content: '',
  tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
})

beforeEach(t => {
  t.mock.method(configService, 'get', (k: string) => Object.hasOwn(cfg, k) ? (cfg as any)[k] : originalGet(k))
  t.mock.method(chatService, 'connect', async () => ({ success: true }))
  t.mock.method(chatService, 'listSessions', async () => [session])
  // 通讯录故意长一些：结果 >60 字才会触发成功提醒（toolSuccessNudge）
  const contacts = ['张三', '李四', '王五', '赵六', '钱七', '孙八', '周九', '吴十',
    '郑一', '王二', '冯三', '陈四', '褚五', '卫六', '蒋七', '沈八', '韩九', '杨十', '朱一', '秦二']
    .map(name => ({ username: 'synthetic-' + name, displayName: name }))
  t.mock.method(chatService, 'listContacts', async () => contacts)
  t.mock.method(chatService, 'getMessagesDetailed', async () => ({ messages: rows }))
  t.mock.method(chatService, 'getMessages', async () => rows)
  t.mock.method(chatService, 'getFavorites', async () => ({ success: true, favorites: [], total: 0 }))
  setScriptRunner(async () => { throw new Error('脚本缺少本地桩') })
  t.after(() => setScriptRunner(null))
})

test('模型同批两个工具：一成一败，两条 tool 消息连续写完后才追加提醒', async () => {
  const script = [
    {
      content: '',
      tool_calls: [
        { id: 'c-1', type: 'function', function: { name: 'list_contacts', arguments: '{}' } },
        { id: 'c-2', type: 'function', function: { name: 'read_favorite', arguments: '{"keyword":"不存在的收藏"}' } },
      ],
    },
    '通讯录里能看到张三和李四，收藏里没找到。',
  ]
  const c = conversation(script)
  await c.send('看看联系人和那条收藏')
  const second = c.rounds[1]
  const at = second.findIndex((m: any) => m.role === 'assistant' && m.tool_calls?.length === 2)
  assert.ok(at >= 0, '第二轮应带上 assistant(tool_calls=2)')
  assert.equal(second[at + 1].role, 'tool', '第一条必须是 tool 消息')
  assert.equal(second[at + 2].role, 'tool', '第二条必须紧跟 tool 消息')
  assert.notEqual(second[at + 3]?.role, 'tool', '不应有第三条 tool 消息')
  const tail = second.slice(at + 3)
  assert.ok(tail.every((m: any) => m.role === 'system' || m.role === 'user'),
    '附加消息只能出现在整批 tool 消息之后')
  assert.ok(tail.some((m: any) => m.role === 'system' && /list_contacts/.test(m.content) && /真实数据/.test(m.content)),
    '成功提醒不能丢')
  assert.ok(tail.some((m: any) => m.role === 'system' && /read_favorite/.test(m.content) && /没能取到内容/.test(m.content)),
    '失败提醒不能丢')
})

test('预派发（词法快路径）：工具结果后的提醒经同一套批次收尾追加，不再被默认空数组丢掉', async () => {
  const c = conversation(['联系人A最近的消息里提到了样本内容27。'])
  await c.send('联系人A最近跟我说了什么？')
  const first = c.rounds[0]
  const at = first.findIndex((m: any) => m.role === 'assistant'
    && m.tool_calls?.some((tc: any) => tc.function?.name === 'get_messages'))
  assert.ok(at >= 0, '词法预派发应写入 assistant(tool_calls)')
  assert.equal(first[at + 1].role, 'tool', 'tool 消息必须紧跟预派发的 assistant')
  const nudge = first.slice(at + 2).find((m: any) =>
    m.role === 'system' && /get_messages/.test(m.content) && /真实数据/.test(m.content))
  assert.ok(nudge, '预派发拿到内容后的提醒必须仍在 messages 里')
  assert.ok(first.slice(at + 2).every((m: any) => m.role !== 'tool' || m.tool_call_id),
    '提醒不得插在 assistant 与 tool 之间')
})
