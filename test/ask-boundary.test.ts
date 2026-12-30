/**
 * B3「问答与日报在缺数据时说清边界」的 TS 侧验收。
 *
 * 四组：
 *  1. 纯函数：消息读取边界说明（完整 / 未确认 / 不完整）与 `searchCoverageNote`
 *     把**索引覆盖率**和**分片覆盖率**分开说；日报来源缺口把「失败」和「未更新」分开计数。
 *  2. 日报工具：`get_daily_report` 与 MCP `wechat.get_daily` 在缺数据时把来源缺口交出去。
 *  3. CLI 可见性 + 离线：隐藏会话不出现在 `sessions`，`messages` 与不存在会话同错；
 *     全程阻断 `fetch`（`block_egress.mjs`）仍通过。
 *  4. MCP 可见性 + 覆盖回执：`wechat.export_messages` 带 `meta.coverage`；隐藏/不存在同错。
 *
 * 合成库由 `test/fixtures/ask_boundary/make_ask_nt.py` 生成（假 wxid / 假密钥 / 临时 HOME），
 * 不碰真实微信库；需要 python + sqlcipher3，缺依赖时显式 skip 并说明原因。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  dailySourceGapNote,
  executeTool,
  renderMessageReadNote,
  searchCoverageNote,
} from '../src/services/assistantTools.js'
import { AssistantMemory } from '../src/services/assistantMemory.js'
import { buildReadMeta } from '../src/services/readCoverage.js'
import { setScriptRunner } from '../src/services/pythonBridge.js'

const ROOT = process.cwd()
const BLOCK_URL = pathToFileURL(join(ROOT, 'test', 'fixtures', 'ask_boundary', 'block_egress.mjs')).href
const BUILDER = join(ROOT, 'test', 'fixtures', 'ask_boundary', 'make_ask_nt.py')

// ── 1. 纯函数 ─────────────────────────────────────────────────────────

test('renderMessageReadNote：完整+零消息才允许说「确实没有」，缺报告时明确保留判断', () => {
  const complete = buildReadMeta({
    shards: { scanned: 2, opened: 2, failed: 0, items: [] },
    pagination: { limit: 20, offset: 0, returned: 1, mayHaveMore: false },
  })
  assert.match(renderMessageReadNote(complete, { empty: true }), /覆盖完整：分片 2\/2 可读/)
  assert.equal(renderMessageReadNote(complete, { empty: false }), '',
    '有消息、覆盖完整且分页明确读完不制造噪声')
  // 分片可读不等于整段读完：没有分页信息时不能宣称全部读完
  const unknownPage = buildReadMeta({ shards: { scanned: 2, opened: 2, failed: 0, items: [] } })
  assert.match(renderMessageReadNote(unknownPage, { empty: false }), /没有拿到分页信息|无法确认/)

  const unverified = renderMessageReadNote(buildReadMeta({}), { empty: true })
  assert.match(unverified, /覆盖未确认/)
  assert.match(unverified, /未取得分片覆盖报告|SHARD_REPORT_UNAVAILABLE/)
  assert.match(unverified, /没有找到不代表不存在/)
  assert.doesNotMatch(unverified, /确实没有/)

  const failed = buildReadMeta({
    shards: { scanned: 2, opened: 1, failed: 1, items: [] },
  })
  const failedNote = renderMessageReadNote(failed, { empty: true })
  assert.match(failedNote, /覆盖未确认：分片可读 1\/2，1 个分片不可读/)
  assert.match(failedNote, /有分片打不开/)
  assert.doesNotMatch(failedNote, /确实没有/)

  const partial = buildReadMeta({
    shards: {
      scanned: 2, opened: 2, failed: 0,
      items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
        { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: 'READ_FAILED' },
      ],
    },
  })
  const partialHits = renderMessageReadNote(partial, { empty: false })
  assert.match(partialHits, /覆盖不完整/)
  assert.match(partialHits, /以上只来自可读部分/)
  assert.match(partialHits, /不能据此断言全部或不存在/)
})

test('searchCoverageNote：索引覆盖率与分片覆盖率分开说，索引 100% 也不替失败分片背书', () => {
  const base = { indexed: 1000, total: 1000, percent: 100, note: '已启用补充索引（FTS5）' }
  const failed = searchCoverageNote({
    ...base,
    shards: { scanned: 3, opened: 2, failed: 1 },
    index: { mode: 'fts5', built: true, stale: false, rows: 1000, updatedAt: '', skippedShards: [] },
  })
  assert.match(failed, /索引覆盖 1000\/1000 条消息（100%）/)
  assert.match(failed, /分片覆盖 2\/3 可读（1 个分片不可读）/)
  assert.match(failed, /索引覆盖率不等于分片覆盖率/)
  assert.match(failed, /未命中不能证明不存在/)
  assert.doesNotMatch(failed, /已完整检索/)

  const unknown = searchCoverageNote({
    ...base,
    shards: null,
    index: { mode: 'fts5', built: true, stale: false, rows: 1000, updatedAt: '', skippedShards: [] },
  })
  assert.match(unknown, /分片覆盖未知（没有拿到分片读取报告）/)
  assert.match(unknown, /索引覆盖率不等于分片覆盖率/)

  const ok = searchCoverageNote({ ...base, shards: { scanned: 2, opened: 2, failed: 0 } })
  assert.match(ok, /分片覆盖 2\/2 可读/)
  assert.match(ok, /分片可读不代表每条消息都被索引/)
})

test('dailySourceGapNote：失败与未更新分别计数、保留成功来源、没有缺口时不制造噪声', () => {
  const gap = dailySourceGapNote({
    sourceStatus: {
      sources: [
        { name: 'rss#1', label: 'RSS 订阅源 #1', state: 'failed', added: 0, error: 'RSS_FETCH_FAILED' },
        { name: 'rss#2', label: 'RSS 订阅源 #2', state: 'empty', added: 0 },
        { name: 'articles-json#1', label: '外部文章 JSON #1', state: 'ok', added: 2 },
      ],
      summary: { ok: 1, empty: 1, failed: 1, skipped: 0, gap: true, keptArticles: 2 },
    },
  })
  assert.match(gap, /失败 1 个（RSS 订阅源 #1：RSS_FETCH_FAILED）/)
  assert.match(gap, /未更新 1 个（RSS 订阅源 #2）/)
  assert.match(gap, /成功 1 个（外部文章 JSON #1：2 篇）/)
  assert.match(gap, /1 个来源失败、1 个来源未更新/)
  assert.match(gap, /成功来源的 2 篇已保留/)
  assert.doesNotMatch(gap, /全部来源成功|所有来源成功|完整无缺口/)

  assert.equal(dailySourceGapNote({
    sourceStatus: {
      sources: [{ name: 'articles-json#1', label: '外部文章 JSON #1', state: 'ok', added: 2 }],
      summary: { ok: 1, empty: 0, failed: 0, gap: false, keptArticles: 2 },
    },
  }), '', '没有缺口时不留噪声')
})

test('search_chats：字面检索也带边界说明（零命中不能说没聊过）', async () => {
  setScriptRunner(async () => ({
    stdout: JSON.stringify({ success: true, terms: ['xyz'], ranked: [], messages: {} }),
    stderr: '', code: 0,
  }))
  try {
    const out = await executeTool('search_chats', { question: 'xyz' },
      { userId: 'u-b3-searchchats', memory: new AssistantMemory() })
    assert.match(out, /没有会话字面命中/)
    assert.match(out, /message_fts/, '要说清这条走的是全文索引的字面匹配')
    assert.match(out, /不能证明没聊过/, '零命中不能证明没聊过')
    assert.match(out, /search_messages|check --deep/, '要给出核对覆盖的下一步')
  } finally {
    setScriptRunner(null)
  }
})

// ── 2. 日报工具（get_daily_report / MCP wechat.get_daily）───────────────

function writeDailyFixture(root: string, date: string, options: { readmeHasStatus?: boolean } = {}) {
  const dir = join(root, 'biz-daily', date)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.articles.json'), JSON.stringify({
    generated_at: '2026-12-26 10:00:00',
    date,
    articles: [
      { title: '成功来源文章', source: '某号', topic: 'AI', summary: '摘要', date },
    ],
    sourceStatus: {
      sources: [
        { name: 'rss#1', kind: 'rss', label: 'RSS 订阅源 #1', state: 'failed', items: 0, added: 0, error: 'RSS_FETCH_FAILED' },
        { name: 'rss#2', kind: 'rss', label: 'RSS 订阅源 #2', state: 'empty', items: 0, added: 0 },
        { name: 'articles-json#1', kind: 'articles-json', label: '外部文章 JSON #1', state: 'ok', items: 1, added: 1 },
      ],
      summary: { total: 3, ok: 1, empty: 1, failed: 1, skipped: 0, gap: true, keptArticles: 1 },
    },
  }), 'utf8')
  writeFileSync(join(dir, 'README.md'),
    `# 公众号日报 — ${date}\n\n共 1 篇推送，按主题分类\n`
      + (options.readmeHasStatus
        ? '\n## 来源状态\n\n- 失败：RSS 订阅源 #1（RSS_FETCH_FAILED）\n- 未更新：RSS 订阅源 #2\n\n> 缺口：1 个来源失败、1 个来源未更新；成功来源的 1 篇已保留，缺口内容未包含在内。\n'
        : '')
      + '\n## AI (1篇)\n', 'utf8')
}

test('get_daily_report：来源缺口随结果交出（失败/未更新分开），没有缺口时不贴', async () => {
  const root = mkdtempSync(join(tmpdir(), 'weflow-b3-daily-'))
  const old = process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR
  try {
    writeDailyFixture(root, '2026-12-26')
    writeDailyFixture(root, '2026-12-25', { readmeHasStatus: true })
    process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR = join(root, 'biz-daily')
    const ctx = { userId: 'u-b3-daily', memory: new AssistantMemory() }

    const listed = await executeTool('get_daily_report', { date: '2026-12-26' }, ctx)
    assert.match(listed, /2026-12-26 日报共 1 篇/)
    assert.match(listed, /来源缺口：/)
    assert.match(listed, /失败 1 个（RSS 订阅源 #1：RSS_FETCH_FAILED）/)
    assert.match(listed, /未更新 1 个（RSS 订阅源 #2）/)
    assert.match(listed, /成功来源的 1 篇已保留/)

    const full = await executeTool('get_daily_report', { date: '2026-12-26', full: true }, ctx)
    assert.match(full, /来源缺口：/, 'README 里没有来源状态时由工具补上缺口')

    const fullWithStatus = await executeTool('get_daily_report', { date: '2026-12-25', full: true }, ctx)
    assert.match(fullWithStatus, /来源状态/)
    assert.equal((fullWithStatus.match(/来源缺口：/g) || []).length, 0,
      'README 已自带来源状态时不重复贴来源缺口')
  } finally {
    if (old === undefined) delete process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR
    else process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR = old
    rmSync(root, { recursive: true, force: true })
  }
})

test('MCP wechat.get_daily：旧 README 没有来源状态时补来源缺口', { timeout: 25_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'weflow-b3-mcp-daily-'))
  const oldHome = process.env.HOME
  const oldProfile = process.env.USERPROFILE
  try {
    writeDailyFixture(root, '2026-12-26')
    process.env.HOME = root
    process.env.USERPROFILE = root
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    env.WEFLOW_OUTPUT_DIR = root
    env.B3_EGRESS_BLOCK = '1'
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', '--import', BLOCK_URL, join(ROOT, 'mcp-server', 'index.ts')],
      cwd: ROOT,
      stderr: 'pipe',
      env,
    })
    const client = new Client({ name: 'b3-daily-mcp', version: '1.0.0' })
    try {
      await client.connect(transport)
      const result = await client.callTool({ name: 'wechat.get_daily', arguments: { date: '2026-12-26' } })
      const text = String((result.content as any)[0]?.text || '')
      assert.match(text, /公众号日报 — 2026-12-26/)
      assert.match(text, /\[来源缺口\]/)
      assert.match(text, /失败 1 个/)
      assert.match(text, /未更新 1 个/)
    } finally {
      await client.close()
    }
  } finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome
    if (oldProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldProfile
    rmSync(root, { recursive: true, force: true })
  }
})

// ── 3/4. CLI 与 MCP 的可见性 + 离线阻断 ─────────────────────────────────

const PY_OK = spawnSync('python', ['-c', 'import sqlcipher3'], { encoding: 'utf8' }).status === 0
const skip = PY_OK ? {} : { skip: 'python + sqlcipher3 不可用，无法构建合成 NT 库' }

interface Fixture { home: string }

function buildFixture(): Fixture {
  const home = mkdtempSync(join(tmpdir(), 'weflow-b3-vis-'))
  const base = Math.floor(Date.now() / 1000) - 5 * 86400
  const spec = {
    shards: 2,
    visibility: { mode: 'blacklist', blocked: ['wxid_b3_h'] },
    contacts: [
      { username: 'wxid_b3_h', name: '隐藏联系人' },
      { username: 'wxid_b3_a', name: '联系人A' },
    ],
    messages: [
      { talker: 'wxid_b3_h', sender: 'me', ts: base, text: '我明天把秘密纪要发你。', shard: 0 },
      { talker: 'wxid_b3_h', sender: 'peer', ts: base + 10, text: '秘密纪要发了吗？', shard: 0 },
      { talker: 'wxid_b3_a', sender: 'me', ts: base + 100, text: '我明天把会议纪要整理好发你。', shard: 0 },
      { talker: 'wxid_b3_a', sender: 'me', ts: base + 200, text: '会议纪要发你了。', shard: 1 },
    ],
  }
  const specPath = join(home, 'spec.json')
  writeFileSync(specPath, JSON.stringify(spec), 'utf8')
  const built = spawnSync('python', [BUILDER, '--spec', specPath, '--out', home, '--json'], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: home, TMP: home },
  })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  return { home }
}

function cliEnv(home: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  env.HOME = home
  env.USERPROFILE = home
  env.TEMP = home
  env.TMP = home
  return env
}

function runCli(home: string, args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', '--import', BLOCK_URL, join(ROOT, 'bin', 'weflow-cli.ts'), ...args,
  ], { cwd: ROOT, encoding: 'utf8', env: cliEnv(home), timeout: 180_000 })
}

function jsonPayload(stdout: string): any {
  const start = stdout.indexOf('{')
  if (start < 0) throw new Error(`no JSON payload: ${stdout.slice(0, 200)}`)
  return JSON.parse(stdout.slice(start))
}

test('CLI 可见性 + 阻断出网：隐藏会话不列出，messages 与不存在会话同错且不回显内容', skip, () => {
  const fixture = buildFixture()
  try {
    const sessions = runCli(fixture.home, ['sessions', '--json'])
    assert.equal(sessions.status, 0, sessions.stderr.slice(-300))
    const listed = jsonPayload(sessions.stdout)
    assert.equal(listed.success, true)
    const usernames = listed.sessions.map((s: any) => s.username)
    assert.ok(usernames.includes('wxid_b3_a'), '可见会话要照常列出（正对照）')
    assert.ok(!usernames.includes('wxid_b3_h'), '隐藏会话不能出现在 sessions 里')
    assert.doesNotMatch(sessions.stdout, /隐藏联系人/)
    assert.doesNotMatch(sessions.stdout, /秘密纪要/)

    const hidden = runCli(fixture.home, ['messages', 'wxid_b3_h', '--json'])
    const missing = runCli(fixture.home, ['messages', 'wxid_nope', '--json'])
    assert.notEqual(hidden.status, 0)
    assert.notEqual(missing.status, 0)
    const hiddenBody = jsonPayload(hidden.stdout)
    const missingBody = jsonPayload(missing.stdout)
    assert.equal(hiddenBody.success, false)
    assert.equal(missingBody.success, false)
    assert.equal(hiddenBody.code, missingBody.code, '隐藏与不存在必须同错')
    // 已知残余（A1 `chatService` 的哨兵实现，不在 B3 可改的文件里）：隐藏会话的
    // `failure.detail` 里会出现哨兵会话名 `__weflow_hidden_nonexistent_conversation__`，
    // 而不存在会话显示的是用户输入的 ID——两者可据此区分。B3 能保证的是：
    // 隐藏会话的**名字与正文**不出现在输出里；这里把已确认行为钉住，残余风险单独回报。
    assert.doesNotMatch(hidden.stdout, /隐藏联系人|秘密纪要/)
    assert.doesNotMatch(hidden.stderr, /隐藏联系人|秘密纪要/)

    // 正对照：可见会话在同样阻断出网的环境下读得出两条消息
    const visible = runCli(fixture.home, ['messages', 'wxid_b3_a', '--json'])
    assert.equal(visible.status, 0, visible.stderr.slice(-300))
    const visibleBody = jsonPayload(visible.stdout)
    assert.equal(visibleBody.success, true)
    assert.equal(visibleBody.messages.length, 2)
    assert.equal(visibleBody.meta.coverage, 'complete')
    assert.equal(visibleBody.meta.shards.failed, 0)
  } finally {
    rmSync(fixture.home, { recursive: true, force: true })
  }
})

test('MCP 可见性 + 覆盖回执 + 阻断出网：export_messages 带 meta，隐藏/不存在同错', { timeout: 40_000, ...skip }, async () => {
  const fixture = buildFixture()
  async function callTool(name: string, args: Record<string, unknown>) {
    const env = cliEnv(fixture.home)
    env.B3_EGRESS_BLOCK = '1'
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', '--import', BLOCK_URL, join(ROOT, 'mcp-server', 'index.ts')],
      cwd: ROOT,
      stderr: 'pipe',
      env,
    })
    const client = new Client({ name: 'b3-vis-mcp', version: '1.0.0' })
    try {
      await client.connect(transport)
      const result = await client.callTool({ name, arguments: args })
      return String((result.content as any)[0]?.text || '')
    } finally {
      await client.close()
    }
  }
  try {
    const visibleText = await callTool('wechat.export_messages', { contact: 'wxid_b3_a' })
    const envelope = JSON.parse(visibleText)
    assert.equal(envelope.schema, 'weflow-message/v1')
    assert.equal(envelope.messages.length, 2)
    assert.equal(envelope.meta.coverage, 'complete', 'NT 正常路径应拿到分片覆盖回执')
    assert.deepEqual(envelope.meta.shards, { scanned: 2, opened: 2, failed: 0 })
    assert.ok(['complete', 'unverified', 'partial'].includes(envelope.meta.coverage))

    const hiddenText = await callTool('wechat.export_messages', { contact: 'wxid_b3_h' })
    const missingText = await callTool('wechat.export_messages', { contact: 'wxid_nope' })
    assert.match(hiddenText, /工具执行失败/)
    assert.equal(hiddenText, missingText, '隐藏会话与不存在会话在 MCP 上必须同错同形')
    assert.doesNotMatch(hiddenText, /隐藏联系人|秘密纪要|wxid_b3_h/)
  } finally {
    rmSync(fixture.home, { recursive: true, force: true })
  }
})
