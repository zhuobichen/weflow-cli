/**
 * B3 评测用 MCP 探针：起一个 stdio MCP server（真实入口 `mcp-server/index.ts`），
 * 调一个工具并把结果 JSON 打到 stdout。
 *
 *   node test/fixtures/ask_boundary/mcp_probe.mjs wechat.export_messages '{"contact":"wxid_b3_a"}'
 *
 * 环境变量 `B3_EGRESS_BLOCK=1` 时给子进程也加 `--import block_egress.mjs`，
 * 这样 CLI/MCP 的离线用例是「阻断出网仍通过」，不是靠「没跑到网络代码」。
 */
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..', '..')
const [, , toolName, argsJson] = process.argv
if (!toolName) {
  console.error('用法: node mcp_probe.mjs <tool> [json-args]')
  process.exit(2)
}

const args = ['--import', 'tsx']
if (process.env.B3_EGRESS_BLOCK === '1') {
  // Windows 上 --import 只认 file:// URL；直接给 D:\... 会被 ESM loader 拒绝。
  args.push('--import', pathToFileURL(join(HERE, 'block_egress.mjs')).href)
}
args.push(join(REPO, 'mcp-server', 'index.ts'))

const transport = new StdioClientTransport({
  command: process.execPath,
  args,
  cwd: process.env.B3_CWD || REPO,
  stderr: 'pipe',
  env: { ...process.env },
})
const client = new Client({ name: 'b3-mcp-probe', version: '1.0.0' })
try {
  await client.connect(transport)
  const result = await client.callTool({
    name: toolName,
    arguments: argsJson ? JSON.parse(argsJson) : {},
  })
  console.log(JSON.stringify(result))
} catch (error) {
  console.log(JSON.stringify({ __probeError: String(error && error.message ? error.message : error) }))
  process.exitCode = 1
} finally {
  try { await client.close() } catch { /* 已经断开 */ }
}
