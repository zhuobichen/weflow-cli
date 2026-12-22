/**
 * MCP 年度报告（P2-2）：手写工具 wechat.annual_report + 提示词 annual_report 的 live 行为。
 * 只测参数校验/路由/提示词，不触发真实库的年度统计（Python 侧 test/annual_report_test.py 覆盖统计口径）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

test('live MCP：wechat.annual_report 工具与 annual_report 提示词', { timeout: 25_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
  })
  const client = new Client({ name: 'weflow-annual-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const tools = (await client.listTools()).tools
    const tool = tools.find(t => t.name === 'wechat.annual_report')
    assert.ok(tool, '缺 wechat.annual_report')
    assert.equal(tool!.annotations?.readOnlyHint, true)

    const bad = await client.callTool({ name: 'wechat.annual_report', arguments: { year: 1800 } })
    assert.match(String((bad.content[0] as any).text), /参数错误/)

    const prompts = (await client.listPrompts()).prompts
    assert.ok(prompts.some(p => p.name === 'annual_report'))
    const prompt = await client.getPrompt({ name: 'annual_report', arguments: { year: '2026' } })
    const text = String((prompt.messages[0] as any).content?.text || '')
    assert.match(text, /wechat\.annual_report（year: 2026）/)

    await assert.rejects(() => client.getPrompt({ name: 'annual_report', arguments: { year: '9999' } }), /1970-2100/)
  } finally {
    await client.close()
  }
})
