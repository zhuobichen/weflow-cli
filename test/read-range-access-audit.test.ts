/**
 * WF27-14 / D-291：读取范围与接入安全审计（MCP 入口，端到端）。
 *
 * 覆盖计划里点名的四类失败：
 *  - 回放不完整：`wechat.export_messages` 在合成加密 NT 库上——正常 / 分页 / 零命中 / 一个分片坏 / 全坏，
 *    覆盖回执（meta.coverage / warnings / failure）与可读行必须一致，不能把不完整说成完整；
 *  - 零命中：`wechat.search_articles` 区分「还没有日报文章」与「扫了 N 篇没匹配」；
 *  - 分页：`wechat.export_messages` 达到 limit 时 `coverage.mayHaveMore=true` 且带 requestedLimit；
 *    `wechat.search_articles` 命中多于 limit 时说清「共匹配 N 篇，只列前 M 篇」；
 *  - 未获准传输：`wechat.search_knowledge` 本地没命中 + 配了 dashscopeApiKey 时，MCP 调用不传
 *    `confirm:true` 不发起语义兜底（零出境），并说明会发什么、怎么才执行；本地命中照常返回。
 *
 * 不用真实微信数据；合成库由 `test/fixtures/ask_boundary/make_ask_nt.py` 生成（假 wxid / 假密钥 / 临时 HOME），
 * 缺 python+sqlcipher3 时跳过并说明原因。生成器的 `corrupt` 选项用于原位写坏指定分片。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const ROOT = process.cwd()
const BUILDER = join(ROOT, 'test', 'fixtures', 'ask_boundary', 'make_ask_nt.py')
const CONTACT = 'wxid_audit_a'
const SKIP_REASON: string | false = (() => {
  const probe = spawnSync('python', ['-c', 'import sqlcipher3'], { encoding: 'utf8' })
  if (probe.status === 0) return false
  return 'python + sqlcipher3 unavailable, so the synthetic NT store cannot be built'
})()
const skip = SKIP_REASON ? { skip: SKIP_REASON } : {}

function envFor(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return {
    ...out,
    HOME: home,
    USERPROFILE: home,
    TEMP: home,
    TMP: home,
    WEFLOW_DAEMON: '0',
    WEFLOW_WARMUP: '0',
    ...extra,
  }
}

async function withMcp<T>(
  home: string, extraEnv: Record<string, string>,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(ROOT, 'mcp-server', 'index.ts')],
    cwd: ROOT,
    stderr: 'pipe',
    env: envFor(home, extraEnv),
  })
  const client = new Client({ name: 'weflow-read-range-audit', version: '1.0.0' })
  try {
    await client.connect(transport)
    return await run(client)
  } finally {
    try { await client.close() } catch {}
  }
}

async function toolText(client: Client, name: string, args: Record<string, any>): Promise<string> {
  const res: any = await client.callTool({ name, arguments: args })
  return Array.isArray(res?.content) ? res.content.map((c: any) => c?.text || '').join('\n') : ''
}

/** 合成 NT 库：2 个分片各 2 条消息 + 1 个可见联系人；`extra` 可追加 corrupt 等字段。 */
function buildFixture(extra: Record<string, unknown> = {}): string {
  const home = mkdtempSync(join(tmpdir(), 'weflow-readaudit-'))
  const base = 1700000000
  const spec = {
    shards: 2,
    contacts: [{ username: CONTACT, name: '联系人A' }],
    messages: [
      { talker: CONTACT, sender: 'me', ts: base + 10, text: '审计消息一（分片 0）', shard: 0 },
      { talker: CONTACT, sender: 'peer', ts: base + 20, text: '审计消息二（分片 0）', shard: 0 },
      { talker: CONTACT, sender: 'me', ts: base + 30, text: '审计消息三（分片 1）', shard: 1 },
      { talker: CONTACT, sender: 'peer', ts: base + 40, text: '审计消息四（分片 1）', shard: 1 },
    ],
    ...extra,
  }
  const specPath = join(home, 'spec.json')
  writeFileSync(specPath, JSON.stringify(spec), 'utf8')
  const built = spawnSync('python', [BUILDER, '--spec', specPath, '--out', home, '--json'], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: home, TMP: home },
  })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  return home
}

test('审计·回放不完整/零命中/分页：MCP export_messages 覆盖回执与信封一致（控制组 + 一个分片坏 + 全坏）', skip, async () => {
  // ---- 控制组：正常读 / 分页 / 零命中
  const healthy = buildFixture()
  try {
    await withMcp(healthy, {}, async (client) => {
      const full = JSON.parse(await toolText(client, 'wechat.export_messages', { contact: CONTACT, limit: 10 }))
      assert.equal(full.schema, 'weflow-message/v1')
      assert.equal(full.messages.length, 4, '两个健康分片各 2 条')
      assert.equal(full.meta.coverage, 'complete')
      assert.deepEqual(full.meta.shards, { scanned: 2, opened: 2, failed: 0 })
      assert.deepEqual(full.meta.warnings, [])
      assert.equal(full.meta.failure, undefined)
      assert.equal(full.coverage.returned, 4)
      assert.equal(full.coverage.requestedLimit, 10)
      assert.equal(full.coverage.mayHaveMore, false, '没到 limit 就不能说还有更多')

      // 分页：limit=2 正好等于返回数 → mayHaveMore=true（保守），覆盖仍是 complete
      const page = JSON.parse(await toolText(client, 'wechat.export_messages', { contact: CONTACT, limit: 2 }))
      assert.equal(page.messages.length, 2)
      assert.equal(page.meta.coverage, 'complete', '调用方分页不是读坏了')
      assert.equal(page.coverage.requestedLimit, 2)
      assert.equal(page.coverage.mayHaveMore, true, '达到 limit 要提示可能还有更多')

      // 零命中：范围里确实没有 → complete + returned 0 + mayHaveMore false
      const zero = JSON.parse(await toolText(client, 'wechat.export_messages', {
        contact: CONTACT, from: '2030-01-01', to: '2030-01-02',
      }))
      assert.equal(zero.messages.length, 0)
      assert.equal(zero.meta.coverage, 'complete')
      assert.equal(zero.coverage.returned, 0)
      assert.equal(zero.coverage.mayHaveMore, false)
    })
  } finally {
    rmSync(healthy, { recursive: true, force: true })
  }

  // ---- 一个分片坏：可读分片的行照给，但永远不报 complete
  const degradedHome = buildFixture({ corrupt: ['message_1.db'] })
  try {
    await withMcp(degradedHome, {}, async (client) => {
      const degradedText = await toolText(client, 'wechat.export_messages', { contact: CONTACT, limit: 10 })
      const degraded = JSON.parse(degradedText)
      assert.equal(degraded.messages.length, 2, '可读分片（message_0）的 2 条仍返回')
      assert.ok(degraded.messages.every((m: any) => /分片 0/.test(JSON.stringify(m))), '只来自可读分片')
      assert.equal(degraded.meta.coverage, 'unverified', '有分片打不开时不能报 complete')
      assert.deepEqual(degraded.meta.shards, { scanned: 2, opened: 1, failed: 1 })
      assert.ok(degraded.meta.warnings.includes('SHARD_UNREADABLE'))
      assert.equal(degraded.meta.next, 'weflow-cli check --deep --json')
      assert.equal(degraded.failure, undefined, '可读行还在时不是整次失败')
      // 回执不得携带分片文件名 / 本机路径 / 身份标识
      assert.ok(!/message_\d|db_storage|ask_boundary|message\.db/i.test(degradedText), degradedText.slice(0, 300))
    })
  } finally {
    rmSync(degradedHome, { recursive: true, force: true })
  }

  // ---- 全部分片坏：空消息 + partial + 脱敏 failure（不是"零命中"）
  const brokenHome = buildFixture({ corrupt: ['message_0.db', 'message_1.db'] })
  try {
    await withMcp(brokenHome, {}, async (client) => {
      const failed = JSON.parse(await toolText(client, 'wechat.export_messages', { contact: CONTACT, limit: 10 }))
      assert.equal(failed.messages.length, 0)
      assert.equal(failed.meta.coverage, 'partial')
      assert.ok(failed.meta.warnings.includes('READ_FAILED'))
      assert.equal(failed.meta.next, 'weflow-cli check --deep --json')
      assert.ok(failed.failure, '读失败必须带 failure，不能伪装成空结果')
      assert.equal(typeof failed.failure.code, 'string')
      assert.ok(failed.failure.message)
      assert.match(String(failed.failure.next), /check --(deep|report)/)
      assert.equal(failed.coverage.returned, 0)
    })
  } finally {
    rmSync(brokenHome, { recursive: true, force: true })
  }
})

test('审计·零命中与分页：MCP search_articles 区分「没有日报」/「扫了没匹配」/「只列前 N 篇」', async () => {
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-readaudit-out-'))
  const home = mkdtempSync(join(tmpdir(), 'weflow-readaudit-home-'))
  try {
    const env = { WEFLOW_OUTPUT_DIR: outRoot }
    await withMcp(home, env, async (client) => {
      // 还没有任何日报：不能说成「未找到匹配文章」（那是把"没东西可搜"说成"搜了没有"）
      const empty = await toolText(client, 'wechat.search_articles', { keyword: '扩散' })
      assert.match(empty, /还没有日报文章可搜/)
      assert.match(empty, /不是关键词没命中/)

      // 放进两篇同日文章（都含「扩散」）
      const dir = join(outRoot, 'biz-daily', '2026-01-01', 'AI')
      mkdirSync(dir, { recursive: true })
      const article = (title: string, tags: string) => [
        '---', `title: ${title}`, 'source: 某号', 'topic: AI', `tags: [${tags}]`, 'date: 2026-01-01',
        'description: 测试摘要', '---', '', '正文', '',
      ].join('\n')
      writeFileSync(join(dir, '扩散模型综述.md'), article('扩散模型综述', 'AI, 扩散'), 'utf8')
      writeFileSync(join(dir, '扩散模型训练.md'), article('扩散模型训练', 'AI, 训练'), 'utf8')

      // 有文章但关键词不命中：带扫描数，且注明不是"库里没有文章"
      const miss = await toolText(client, 'wechat.search_articles', { keyword: '绝不存在的关键词xyzzy' })
      assert.match(miss, /未找到匹配文章/)
      assert.match(miss, /已扫描 2 篇已有日报文章/)
      assert.match(miss, /不是"库里没有文章"/)

      // 命中 2 篇但 limit=1：必须说清只列了前 1 篇
      const page = await toolText(client, 'wechat.search_articles', { keyword: '扩散', limit: 1 })
      assert.match(page, /匹配 2 篇，列出 1 篇/)
      assert.match(page, /共匹配 2 篇，这里只列前 1 篇/)
      assert.match(page, /扩散模型/)

      // limit 足够时不制造分页噪声
      const all = await toolText(client, 'wechat.search_articles', { keyword: '扩散', limit: 20 })
      assert.match(all, /匹配 2 篇，列出 2 篇/)
      assert.doesNotMatch(all, /只列前/)
    })
  } finally {
    rmSync(outRoot, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})

test('审计·未获准传输：MCP search_knowledge 本地无命中且配了 key，无 confirm 时不发起 dashscope 兜底', async () => {
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-readaudit-vault-out-'))
  const home = mkdtempSync(join(tmpdir(), 'weflow-readaudit-vault-home-'))
  try {
    // 隔离 HOME 的配置：给一个假 dashscopeApiKey，确认 MCP 的默认调用不会真的发出去。
    mkdirSync(join(home, '.weflow-cli'), { recursive: true })
    writeFileSync(join(home, '.weflow-cli', 'config.json'), JSON.stringify({ dashscopeApiKey: 'synthetic-audit-key' }), 'utf8')
    // 知识库：一页与查询无关的概念，确保「本地未命中」走到语义兜底分支。
    const concepts = join(outRoot, 'wechat-vault', 'Wiki', 'Concepts')
    mkdirSync(concepts, { recursive: true })
    writeFileSync(join(concepts, '测试概念.md'), '# 测试概念\n\n这是本地概念页正文。\n', 'utf8')

    await withMcp(home, { WEFLOW_OUTPUT_DIR: outRoot }, async (client) => {
      // 本地命中：不需要 confirm，也不该走到语义兜底
      const local = await toolText(client, 'wechat.search_knowledge', { keyword: '测试概念' })
      assert.match(local, /测试概念/)
      assert.match(local, /本地概念页正文/)
      assert.doesNotMatch(local, /语义索引未查询/)

      // 本地未命中 + 配了 key + MCP 没传 confirm → 不发 dashscope，只回本地结果与确认说明
      const gated = await toolText(client, 'wechat.search_knowledge', { keyword: '绝不存在的概念xyzzy' })
      assert.match(gated, /文章线没收录「绝不存在的概念xyzzy」/)
      assert.match(gated, /语义索引未查询（需要确认）/)
      assert.match(gated, /confirm: true/)
      assert.match(gated, /dashscope/)
      assert.match(gated, /只发查询词，不发本地正文/)
      assert.match(gated, /未查询不等于“也没有”/)
      assert.doesNotMatch(gated, /语义检索已执行|0 命中|语义检索执行失败/)

      // 工具描述把这条边界写出来了（调用方模型的说明来源）
      const listed: any = await (client as any).listTools()
      const def = (listed?.tools || []).find((t: any) => t.name === 'wechat.search_knowledge')
      assert.ok(def, 'wechat.search_knowledge 应在 tools/list 里')
      assert.match(String(def.description || ''), /confirm: true/)
      assert.equal(def.annotations?.openWorldHint, true)
      const confirmProp = def.inputSchema?.properties?.confirm
      assert.ok(confirmProp, 'inputSchema 应声明 confirm 参数')
      assert.match(String(confirmProp.description || ''), /明确同意/)
    })
  } finally {
    rmSync(outRoot, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})
