/**
 * MCP 结构化结果试点（WF27-13 / D-290）：`wechat.get_daily` 与 `wechat.get_topic`。
 *
 * 约束：
 *  - 旧客户端仍读 `content[0].text`，文本逐字不变（同一次读取、不额外起子进程）；
 *  - 两个工具在 `tools/list` 声明 `outputSchema`，结果带 `structuredContent`，字段必须通过
 *    **schema 自身** 的校验（这里用一个离线最小校验器按声明的 schema 检查每个结果）；
 *  - 成功 / 空 / 失败 / 来源 / 分页 语义明确，且结构化结果不含本机路径 / wxid / ref。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

function envWith(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return { ...out, WEFLOW_DAEMON: '0', WEFLOW_WARMUP: '0', ...extra }
}

/** 离线最小 JSON Schema 校验（只覆盖本文件 schema 用到的关键字：type/const/enum/required/properties/items）。 */
function validate(schema: any, value: any, path = '$'): string[] {
  const errs: string[] = []
  if (!schema || typeof schema !== 'object') return errs
  const t = schema.type
  if (t === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return [`${path}: 期望 object，实得 ${JSON.stringify(value)}`]
    for (const req of schema.required ?? []) {
      if (!(req in value)) errs.push(`${path}: 缺少必填字段 ${req}`)
    }
    for (const [k, sub] of Object.entries(schema.properties ?? {})) {
      if (k in value) errs.push(...validate(sub, value[k], `${path}.${k}`))
    }
  } else if (t === 'array') {
    if (!Array.isArray(value)) return [`${path}: 期望 array`]
    if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)))
  } else if (t === 'string') {
    if (typeof value !== 'string') errs.push(`${path}: 期望 string，实得 ${typeof value}`)
  } else if (t === 'integer') {
    if (!Number.isInteger(value)) errs.push(`${path}: 期望 integer，实得 ${JSON.stringify(value)}`)
  } else if (t === 'number') {
    if (typeof value !== 'number') errs.push(`${path}: 期望 number`)
  } else if (t === 'boolean') {
    if (typeof value !== 'boolean') errs.push(`${path}: 期望 boolean`)
  }
  if ('const' in schema && value !== schema.const) errs.push(`${path}: 期望常量 ${JSON.stringify(schema.const)}`)
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errs.push(`${path}: ${JSON.stringify(value)} 不在枚举 ${JSON.stringify(schema.enum)} 内`)
  return errs
}

function makeTopic(id: string, name: string, items: any[]): any {
  return {
    schema: 'weflow-topic/v1', id, name, status: 'active', keywords: ['测试'],
    talkers: [], createdAt: '2026-12-01T00:00:00+08:00', updatedAt: '2026-12-30T00:00:00+08:00',
    lastScanAt: '2026-12-30T08:00:00+08:00', items, dismissed: [],
  }
}

test('MCP 结构化结果试点：get_daily / get_topic 的 outputSchema、structuredContent 与旧文本', { timeout: 90_000 }, async () => {
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-mcp-structured-'))
  const home = mkdtempSync(join(tmpdir(), 'weflow-mcp-structured-home-'))
  // 日报：day1 有来源缺口（.articles.json），day2 无缺口
  mkdirSync(join(outRoot, 'biz-daily', '2026-01-01'), { recursive: true })
  writeFileSync(join(outRoot, 'biz-daily', '2026-01-01', 'README.md'), '# 测试日报\n\n- 条目A\n', 'utf-8')
  writeFileSync(join(outRoot, 'biz-daily', '2026-01-01', '.articles.json'), JSON.stringify({
    sourceStatus: {
      summary: { gap: true, keptArticles: 1 },
      sources: [
        { label: 'RSS', state: 'failed', error: 'timeout' },
        { label: '公众号', state: 'ok', added: 1 },
      ],
    },
  }), 'utf-8')
  mkdirSync(join(outRoot, 'biz-daily', '2026-01-02'), { recursive: true })
  writeFileSync(join(outRoot, 'biz-daily', '2026-01-02', 'README.md'), '# 无缺口日报\n', 'utf-8')
  // 专题：一个 3 条（2 未读，来源 chat×2 + daily×1），一个空专题
  mkdirSync(join(outRoot, 'topics'), { recursive: true })
  writeFileSync(join(outRoot, 'topics', 'topic-test.json'), JSON.stringify(makeTopic('topic-test', '测试专题', [
    { key: 'k1', source: 'chat', title: '聊天条目一', text: '第一段\n第二段', when: 1767000000, why: '命中关键词', read: false },
    { key: 'k2', source: 'daily', title: '日报条目二', text: '来自日报', when: 1767003600, why: '', read: true },
    { key: 'k3', source: 'chat', title: '聊天条目三', text: '另一条聊天', when: 1767007200, why: '', read: false },
  ])), 'utf-8')
  writeFileSync(join(outRoot, 'topics', 'topic-empty.json'), JSON.stringify(makeTopic('topic-empty', '空专题', [])), 'utf-8')

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
    env: envWith({ WEFLOW_OUTPUT_DIR: outRoot, HOME: home, USERPROFILE: home }),
  })
  const client = new Client({ name: 'weflow-structured-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    const dailyTool: any = tools.find((t: any) => t.name === 'wechat.get_daily')
    const topicTool: any = tools.find((t: any) => t.name === 'wechat.get_topic')
    assert.ok(dailyTool?.outputSchema, 'get_daily 应声明 outputSchema')
    assert.ok(topicTool?.outputSchema, 'get_topic 应声明 outputSchema')
    assert.equal(tools.length, 47, '声明 outputSchema 不改变工具数量')
    const dailySchema = dailyTool.outputSchema
    const topicSchema = topicTool.outputSchema

    const call = async (name: string, args: any, schema: any) => {
      const r: any = await client.callTool({ name, arguments: args })
      assert.ok(r.structuredContent, `${name} 应返回 structuredContent`)
      assert.equal(typeof r.content?.[0]?.text, 'string', `${name} 仍应返回文本内容（旧客户端）`)
      assert.deepEqual(validate(schema, r.structuredContent), [], `${name} structuredContent 必须通过声明的 outputSchema`)
      return r
    }

    // ---- get_daily：ok + 来源缺口 ----
    const d1 = await call('wechat.get_daily', { date: '2026-01-01' }, dailySchema)
    assert.match(d1.content[0].text, /# 测试日报/)
    assert.match(d1.content[0].text, /\[来源缺口\]/, '旧文本仍包含缺口提示（B3 行为不变）')
    assert.deepEqual(
      { ...d1.structuredContent, sourceGap: undefined },
      {
        schema: 'weflow-daily/v1', status: 'ok', date: '2026-01-01',
        resourceUri: 'weflow://daily/2026-01-01',
        contentBytes: Buffer.byteLength(d1.content[0].text, 'utf8'),
        hasSourceGap: true, sourceGap: undefined,
      })
    assert.match(d1.structuredContent.sourceGap, /失败 1 个/)
    assert.ok(!JSON.stringify(d1.structuredContent).includes(outRoot), '结构化结果不得含本机输出根路径')

    // ---- get_daily：ok 无缺口；不传 date 取最新一天 ----
    const d2 = await call('wechat.get_daily', {}, dailySchema)
    assert.equal(d2.structuredContent.date, '2026-01-02')
    assert.equal(d2.structuredContent.hasSourceGap, false)
    assert.equal(d2.structuredContent.sourceGap, '')
    assert.equal(d2.structuredContent.resourceUri, 'weflow://daily/2026-01-02')
    assert.match(d2.content[0].text, /# 无缺口日报/)

    // ---- get_daily：未生成 / 非法日期 ----
    const d3 = await call('wechat.get_daily', { date: '1999-01-01' }, dailySchema)
    assert.equal(d3.structuredContent.status, 'not_generated')
    assert.equal(d3.structuredContent.resourceUri, '')
    assert.equal(d3.structuredContent.contentBytes, 0)
    assert.equal(d3.content[0].text, '未找到 1999-01-01 的日报')
    const d4 = await call('wechat.get_daily', { date: '2026/01/01' }, dailySchema)
    assert.equal(d4.structuredContent.status, 'invalid_date')
    assert.equal(d4.structuredContent.date, '2026/01/01')
    assert.equal(d4.content[0].text, '日期无效，请使用 YYYY-MM-DD')
    // 反例对照：非法结果绝不能被标成 ok
    assert.notEqual(d4.structuredContent.status, 'ok')

    // ---- get_topic：ok（摘要 / 来源 / 分页） ----
    const t1 = await call('wechat.get_topic', { topic: '测试专题' }, topicSchema)
    assert.match(t1.content[0].text, /专题「测试专题」（topic-test）\[active\]/)
    assert.match(t1.content[0].text, /为什么关联：命中关键词/)
    assert.equal(t1.structuredContent.status, 'ok')
    assert.equal(t1.structuredContent.topic.id, 'topic-test')
    assert.equal(t1.structuredContent.total, 3)
    assert.equal(t1.structuredContent.newCount, 2)
    assert.equal(t1.structuredContent.returned, 3)
    assert.equal(t1.structuredContent.limit, 30)
    assert.equal(t1.structuredContent.newOnly, false)
    assert.deepEqual(t1.structuredContent.sources, [{ source: 'chat', count: 2 }, { source: 'daily', count: 1 }])
    assert.equal(t1.structuredContent.items.length, 3)
    // topic_space.py 按时间倒序返回；按标题定位断言（不依赖显示顺序）
    const itemByName = (r: any, title: string) => r.structuredContent.items.find((it: any) => it.title === title)
    assert.deepEqual(itemByName(t1, '聊天条目一'), {
      source: 'chat', when: 1767000000, title: '聊天条目一', text: '第一段 第二段', why: '命中关键词', read: false,
    })
    assert.equal(itemByName(t1, '日报条目二').read, true)
    assert.equal(itemByName(t1, '日报条目二').source, 'daily')
    assert.ok(!JSON.stringify(t1.structuredContent).includes('k1'), '结构化结果不含专题条目 ref/key')

    // ---- get_topic：new_only 与 limit（sources 统计基于过滤集、不受 limit 影响） ----
    const t2 = await call('wechat.get_topic', { topic: '测试专题', new_only: true }, topicSchema)
    assert.equal(t2.structuredContent.newOnly, true)
    assert.equal(t2.structuredContent.returned, 2)
    assert.deepEqual(t2.structuredContent.sources, [{ source: 'chat', count: 2 }])
    assert.equal(t2.structuredContent.newCount, 2)
    assert.equal(t2.structuredContent.total, 3)
    assert.ok(t2.structuredContent.items.every((it: any) => it.read === false))
    const t3 = await call('wechat.get_topic', { topic: '测试专题', limit: 1 }, topicSchema)
    assert.equal(t3.structuredContent.limit, 1)
    assert.equal(t3.structuredContent.returned, 1)
    assert.equal(t3.structuredContent.items.length, 1)
    assert.deepEqual(t3.structuredContent.sources, [{ source: 'chat', count: 2 }, { source: 'daily', count: 1 }],
      'sources 反映过滤后的全集计数，不是只数当前页')

    // ---- get_topic：空专题 / 不存在 / 缺参数 ----
    const t4 = await call('wechat.get_topic', { topic: '空专题' }, topicSchema)
    assert.equal(t4.structuredContent.status, 'empty')
    assert.equal(t4.structuredContent.error, '')
    assert.equal(t4.structuredContent.returned, 0)
    assert.equal(t4.structuredContent.total, 0)
    assert.deepEqual(t4.structuredContent.items, [])
    assert.match(t4.content[0].text, /这个专题还没有内容/)
    const t5 = await call('wechat.get_topic', { topic: '不存在的专题' }, topicSchema)
    assert.equal(t5.structuredContent.status, 'not_found')
    assert.equal(t5.structuredContent.error, '找不到专题')
    assert.equal(t5.structuredContent.topic.id, '')
    assert.match(t5.content[0].text, /读取专题失败/)
    const t6 = await call('wechat.get_topic', {}, topicSchema)
    assert.equal(t6.structuredContent.status, 'error')
    assert.equal(t6.structuredContent.error, '缺少 topic 参数')
    assert.equal(t6.content[0].text, '(缺少 topic 参数)')
  } finally {
    try { await client.close() } catch {}
    rmSync(outRoot, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
})
