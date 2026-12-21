/**
 * MCP 工具名分隔符（issue #29）：默认 `wechat.*`，严格客户端（Gemini / Antigravity 等要求
 * `^[a-zA-Z0-9_-]+$`）可用 `WEFLOW_MCP_TOOL_SEP=_` 或 `WEFLOW_MCP_TOOL_STYLE=underscore`
 * 切成 `wechat_*`。这里测纯映射 + 真起一个 stdio server 的 tools/list 与一次调用路由。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { canonicalToolName, exposeToolName, resolveToolSeparator } from '../mcp-server/toolNaming.js'

test('resolveToolSeparator：默认点号；环境变量可切下划线', () => {
  assert.equal(resolveToolSeparator({}), '.')
  assert.equal(resolveToolSeparator({ WEFLOW_MCP_TOOL_SEP: '_' }), '_')
  assert.equal(resolveToolSeparator({ WEFLOW_MCP_TOOL_STYLE: 'underscore' }), '_')
  assert.equal(resolveToolSeparator({ WEFLOW_MCP_TOOL_STYLE: 'dot', WEFLOW_MCP_TOOL_SEP: '_' }), '.')
})

test('expose/canonical 只动 wechat. 前缀，往返一致', () => {
  assert.equal(exposeToolName('wechat.list_sessions', '.'), 'wechat.list_sessions')
  assert.equal(exposeToolName('wechat.list_sessions', '_'), 'wechat_list_sessions')
  assert.equal(exposeToolName('plugin.x.y', '_'), 'plugin.x.y', '插件工具不归这条改')
  assert.equal(canonicalToolName('wechat_list_sessions', '_'), 'wechat.list_sessions')
  assert.equal(canonicalToolName('wechat.list_sessions', '_'), 'wechat.list_sessions')
  assert.equal(canonicalToolName('wechat_list_sessions', '.'), 'wechat_list_sessions')
})

function envWith(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return { ...out, ...extra }
}

test('live：WEFLOW_MCP_TOOL_SEP=_ 时工具名全部合规，调用也能路由', { timeout: 20_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
    env: envWith({ WEFLOW_MCP_TOOL_SEP: '_' }),
  })
  const client = new Client({ name: 'weflow-naming-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    const names = tools.map(tool => tool.name)
    assert.ok(names.length >= 30, `工具太少：${names.length}`)
    for (const n of names.filter(n => !n.startsWith('plugin.'))) {
      assert.match(n, /^[a-zA-Z0-9_-]+$/, `不合规的名字：${n}`)
    }
    assert.equal(names.includes('wechat_list_sessions'), true)
    assert.equal(names.some(n => n.startsWith('wechat.')), false, '下划线模式下不该再暴露点号名')

    const ok = await client.callTool({ name: 'wechat_list_themes', arguments: {} })
    const text = String((ok.content[0] as { text?: string }).text || '')
    assert.ok(text.length > 0 && !text.startsWith('(未知工具'), `调用应被路由：${text.slice(0, 60)}`)
  } finally {
    await client.close()
  }
})
