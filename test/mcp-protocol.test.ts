/**
 * MCP 协议深度（生态调研 P0-1）：tool annotations / server instructions / Resources / Prompts。
 *
 * 纯函数部分钉住"每个服务出去的工具都有 annotations、联网与写文件工具的语义别标反"；
 * live 部分真起一个 stdio server，确认 initialize/instructions、tools/list 的 annotations、
 * resources / resourceTemplates 列表与读取、prompts 列表与取模板、缺参报错。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { MCP_TOOL_DEFS } from '../src/services/assistantTools.js'
import { annotationsForTool, annotatedToolNames } from '../mcp-server/toolAnnotations.js'
import { MCP_SERVER_INSTRUCTIONS } from '../mcp-server/instructions.js'

const HAND_WRITTEN = [
  'wechat.search_articles',
  'wechat.get_daily',
  'wechat.get_concept',
  'wechat.export_messages',
  'wechat.read_image',
  'wechat.read_attachment',
  'wechat.storage_overview',
  'wechat.bonds',
  'wechat.promises',
  'wechat.leads',
  'wechat.get_new_messages',
  'wechat.annual_report',
]

test('annotations：覆盖全部派生 + 手写工具，语义方向正确', () => {
  const derived = MCP_TOOL_DEFS.map(t => `wechat.${t.function.name}`)
  const all = [...derived, ...HAND_WRITTEN]
  for (const name of all) {
    const a = annotationsForTool(name)
    assert.ok(a, `缺 annotations: ${name}`)
    assert.equal(typeof a!.readOnlyHint, 'boolean', `${name} readOnlyHint`)
    assert.equal(typeof a!.destructiveHint, 'boolean', `${name} destructiveHint`)
    assert.equal(typeof a!.idempotentHint, 'boolean', `${name} idempotentHint`)
    assert.equal(typeof a!.openWorldHint, 'boolean', `${name} openWorldHint`)
  }
  assert.equal(annotationsForTool('wechat.search_messages')!.openWorldHint, false)
  assert.equal(annotationsForTool('wechat.search_messages')!.readOnlyHint, true)
  assert.equal(annotationsForTool('wechat.list_sessions')!.readOnlyHint, true)
  assert.equal(annotationsForTool('wechat.read_image')!.readOnlyHint, true)
  assert.equal(annotationsForTool('wechat.export_messages')!.readOnlyHint, true)
  for (const net of ['wechat.who_owes_reply', 'wechat.search_chats', 'wechat.search_semantic', 'wechat.draft_reply', 'wechat.fetch_article', 'wechat.search_public', 'wechat.read_favorite', 'wechat.get_weread']) {
    assert.equal(annotationsForTool(net)!.openWorldHint, true, `${net} 要标 openWorldHint`)
    assert.equal(annotationsForTool(net)!.readOnlyHint, true, `${net} 不写本地`)
  }
  assert.equal(annotationsForTool('wechat.draft_reply')!.idempotentHint, false)
  // 本地无命中的兜底会发查询词给 dashscope → 必须标 openWorld（审查 M1）
  assert.equal(annotationsForTool('wechat.search_knowledge')!.openWorldHint, true)
  assert.equal(annotationsForTool('wechat.search_knowledge')!.readOnlyHint, true)
  assert.equal(annotationsForTool('wechat.export_chat')!.readOnlyHint, false)
  assert.equal(annotationsForTool('wechat.topic_scan')!.readOnlyHint, false)
  // 只读对照（写文件工具不止 export_chat 一个；专题预览/搜索不写盘）
  assert.equal(annotationsForTool('wechat.get_topic')!.readOnlyHint, true)
  assert.equal(annotationsForTool('wechat.search_messages')!.readOnlyHint, true)
  assert.equal(annotationsForTool('plugin.anything'), undefined, '插件工具不写 annotations')
  assert.equal(annotatedToolNames().length, all.length, '新工具要同步 toolAnnotations.ts（否则这个测试会指出缺谁）')
  assert.match(MCP_SERVER_INSTRUCTIONS, /confirm:true/)
  assert.match(MCP_SERVER_INSTRUCTIONS, /search_knowledge/)
  assert.match(MCP_SERVER_INSTRUCTIONS, /dashscope/)
  assert.match(MCP_SERVER_INSTRUCTIONS, /--tool-prefix/)
})

function envWith(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return { ...out, ...extra }
}

test('live：instructions / annotations / Resources / Prompts', { timeout: 25_000 }, async () => {
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-mcp-resources-'))
  try {
    mkdirSync(join(outRoot, 'biz-daily', '2026-01-01'), { recursive: true })
    writeFileSync(join(outRoot, 'biz-daily', '2026-01-01', 'README.md'), '# 测试日报\n\n- 条目A\n', 'utf-8')
    mkdirSync(join(outRoot, 'wechat-vault', 'Wiki'), { recursive: true })
    writeFileSync(join(outRoot, 'wechat-vault', 'Wiki', '00-Overview.md'), '# 知识库总览\n\n测试内容\n', 'utf-8')

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
      stderr: 'pipe',
      env: envWith({ WEFLOW_OUTPUT_DIR: outRoot }),
    })
    const client = new Client({ name: 'weflow-protocol-test', version: '1.0.0' })
    try {
      await client.connect(transport)
      assert.match(String(client.getInstructions() || ''), /weflow-cli MCP/)

      const { tools } = await client.listTools()
      const byName = new Map(tools.map(t => [t.name, t]))
      assert.equal(byName.get('wechat.search_messages')?.annotations?.readOnlyHint, true)
      assert.equal(byName.get('wechat.search_messages')?.annotations?.openWorldHint, false)
      assert.equal(byName.get('wechat.who_owes_reply')?.annotations?.openWorldHint, true)
      assert.equal(byName.get('wechat.export_chat')?.annotations?.readOnlyHint, false)
      assert.equal(byName.get('wechat.topic_scan')?.annotations?.readOnlyHint, false)
      assert.equal(byName.get('wechat.get_topic')?.annotations?.readOnlyHint, true)
      for (const tool of tools) {
        assert.ok(tool.annotations, `${tool.name} 缺 annotations`)
      }

      const resources = await client.listResources()
      const uris = resources.resources.map(r => r.uri)
      assert.ok(uris.includes('weflow://vault/overview'))
      assert.ok(uris.includes('weflow://daily/latest'))
      const templates = await client.listResourceTemplates()
      assert.ok(templates.resourceTemplates.some(t => t.uriTemplate === 'weflow://daily/{date}'))

      const overview = await client.readResource({ uri: 'weflow://vault/overview' })
      assert.match(String((overview.contents[0] as any).text), /知识库总览/)
      const latest = await client.readResource({ uri: 'weflow://daily/latest' })
      assert.match(String((latest.contents[0] as any).text), /测试日报/)
      const day = await client.readResource({ uri: 'weflow://daily/2026-01-01' })
      assert.match(String((day.contents[0] as any).text), /测试日报/)
      await assert.rejects(() => client.readResource({ uri: 'weflow://daily/1999-01-01' }))
      await assert.rejects(() => client.readResource({ uri: 'weflow://nope' }))

      const prompts = await client.listPrompts()
      const names = prompts.prompts.map(p => p.name)
      for (const name of ['daily_brief', 'chat_brief', 'concept_lesson', 'who_owes_reply', 'annual_report']) {
        assert.ok(names.includes(name), `缺 prompt: ${name}`)
      }
      const got = await client.getPrompt({ name: 'chat_brief', arguments: { contact: '示例群', since: '30d' } })
      const text = String((got.messages[0] as any).content.text)
      assert.match(text, /示例群/)
      assert.match(text, /30d/)
      const owes = await client.getPrompt({ name: 'who_owes_reply', arguments: {} })
      assert.match(String((owes.messages[0] as any).content.text), /confirm:true/)
      await assert.rejects(() => client.getPrompt({ name: 'chat_brief', arguments: {} }), '缺必填参数要报错')
      await assert.rejects(() => client.getPrompt({ name: 'chat_brief', arguments: { contact: '示例群', since: '不是时间' } }), 'since 要校验格式')
      await assert.rejects(() => client.getPrompt({ name: 'daily_brief', arguments: { date: '不是日期' } }))
    } finally {
      await client.close()
    }
  } finally {
    rmSync(outRoot, { recursive: true, force: true })
  }
})
