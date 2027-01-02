/**
 * Agent 分发三件套（生态调研 P0-2）：Official MCP Registry 清单 `server.json`、
 * `docs/llms.txt`、`skills/weflow-cli/SKILL.md` 与 README 首屏接入段。
 *
 * 这些文件的漂移不会让运行时失败，却会让用户/Agent 照着旧名字装不上：
 * 版本号要和 package.json 一致、npm 包必须真能起 MCP（`weflow-cli mcp`）、
 * Skill 要被项目自己的 frontmatter 解析器认出来。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Client } from "@modelcontextprotocol/client";
import { parseFrontmatter, scanSkills } from '../src/services/assistantSkills.js'

const ROOT = process.cwd()
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8')) as {
  name: string
  version: string
  files?: string[]
}

test('server.json：名称/版本/npm 包/启动参数与仓库一致', () => {
  const manifestPath = join(ROOT, 'server.json')
  assert.ok(existsSync(manifestPath), '缺 server.json（Official MCP Registry 清单）')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as any
  assert.match(String(manifest.$schema || ''), /modelcontextprotocol\.io\/schemas\/.*server\.schema\.json/)
  assert.equal(manifest.name, 'io.github.zhuobichen/weflow-cli')
  assert.equal(manifest.repository?.url, 'https://github.com/zhuobichen/weflow-cli')
  assert.equal(manifest.repository?.source, 'github')
  assert.equal(manifest.version, pkg.version, 'server.json 的 version 必须跟 package.json 一致')
  const p = manifest.packages?.[0]
  assert.ok(p, 'packages 不能为空')
  assert.equal(p.registryType, 'npm')
  assert.equal(p.identifier, pkg.name)
  assert.equal(p.version, pkg.version, 'packages[].version 必须跟 package.json 一致')
  assert.equal(p.transport?.type, 'stdio')
  const positional = (p.packageArguments || []).find((a: any) => a?.type === 'positional')
  assert.equal(positional?.value, 'mcp', 'npm 包要用 `weflow-cli mcp` 起 MCP（packageArguments positional=mcp）')
})

test('package.json 的 files 白名单包含 server.json / docs/llms.txt / skills/，且包内不缺', () => {
  const files = pkg.files || []
  for (const need of ['server.json', 'docs/llms.txt', 'skills/']) {
    assert.ok(files.includes(need), `package.json files 缺 ${need}`)
  }
  assert.ok(existsSync(join(ROOT, 'docs', 'llms.txt')))
  assert.ok(existsSync(join(ROOT, 'skills', 'weflow-cli', 'SKILL.md')))
})

test('weflow-cli mcp 子命令存在（registry 清单依赖它起 stdio 服务）', () => {
  const help = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', '--help'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30_000,
  })
  assert.equal(help.status, 0, help.stderr || help.stdout)
  assert.match(help.stdout, /^\s+mcp\b/m, 'CLI help 里应有 mcp 命令')
})

test('docs/llms.txt：给 LLM 的索引覆盖安装/MCP/工具数/Skill', () => {
  const text = readFileSync(join(ROOT, 'docs', 'llms.txt'), 'utf-8')
  assert.ok(text.length > 300, 'llms.txt 太短，像是占位')
  assert.match(text, /npm install -g weflow-cli/)
  assert.match(text, /weflow-cli mcp-config/)
  assert.match(text, /weflow-mcp/)
  assert.match(text, /47 tools/)
  assert.match(text, /skills\/weflow-cli\/SKILL\.md/)
  assert.match(text, /server\.json/)
})

test('skills/weflow-cli/SKILL.md：frontmatter 可被项目解析器识别，id 规范', () => {
  const skillDir = join(ROOT, 'skills')
  const text = readFileSync(join(ROOT, 'skills', 'weflow-cli', 'SKILL.md'), 'utf-8')
  const fm = parseFrontmatter(text)
  assert.ok(fm, 'SKILL.md 缺 frontmatter 或没闭合')
  assert.equal(fm!.fields.name, 'weflow-cli')
  assert.match(fm!.fields.description, /weflow-cli/i)
  assert.ok((fm!.lists.triggers || []).includes('weflow-cli'))
  const scan = scanSkills([skillDir])
  const hit = scan.skills.find(s => s.id === 'weflow-cli')
  assert.ok(hit, `扫描器没认出 skills/weflow-cli：${JSON.stringify(scan.unreadable)}`)
  assert.equal(hit!.name, 'weflow-cli')
  assert.ok(hit!.description.length > 20)
})

test('两份 README 首屏都有"发给 Agent"接入段，且没有把 weflow-cli 无参写法教给用户', () => {
  for (const file of ['README.md', 'README.en.md']) {
    const text = readFileSync(join(ROOT, file), 'utf-8')
    assert.match(text, /把这段发给 Agent（两步接入）|Hand this to an agent \(two steps\)/, `${file} 缺 Agent 接入段`)
    assert.match(text, /weflow-cli mcp-config/) // 接入段 & MCP 段
    assert.match(text, /skills\/weflow-cli\/SKILL\.md/)
    assert.match(text, /docs\/llms\.txt/)
    assert.match(text, /server\.json/)
  }
})

test('weflow-cli mcp 子命令真能起 stdio MCP 服务（registry 清单依赖它）', { timeout: 25_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(ROOT, 'bin', 'weflow-cli.ts'), 'mcp'],
    stderr: 'pipe',
  })
  const client = new Client({ name: 'weflow-mcp-entry-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const caps = client.getServerCapabilities()
    assert.ok(caps?.tools, '缺 tools capability')
    assert.ok(caps?.resources, '缺 resources capability')
    assert.ok(caps?.prompts, '缺 prompts capability')
    assert.match(String(client.getInstructions() || ''), /weflow-cli MCP/)
    const { tools } = await client.listTools()
    assert.ok(tools.length >= 30, `工具太少：${tools.length}`)
    const proc = spawnSync(process.execPath, [
      '--import', 'tsx', join(ROOT, 'bin', 'weflow-cli.ts'), 'mcp-config',
    ], { encoding: 'utf8', timeout: 15_000, env: { ...process.env, FORCE_COLOR: '0' } })
    assert.equal(proc.status, 0, proc.stderr)
    const names = Array.from(proc.stdout.matchAll(/^  (wechat\.[a-z0-9_]+)\s/gm), m => m[1])
    assert.equal(names.length, new Set(names).size, '内置工具不得重复')
    assert.deepEqual(names.sort(), tools.map(t => t.name).sort())
  } finally {
    await client.close()
  }
})

test('mcp-config 输出本包入口，保留源码模式', () => {
  for (const source of [false, true]) {
    const proc = spawnSync(process.execPath, [
      '--import', 'tsx', join(ROOT, 'bin', 'weflow-cli.ts'), 'mcp-config',
      '--json-result', ...(source ? ['--source'] : []),
    ], { encoding: 'utf8', timeout: 15_000 })
    assert.equal(proc.status, 0, proc.stderr)
    assert.deepEqual(JSON.parse(proc.stdout).mcpServers.weflow, source
      ? { command: 'npx', args: ['tsx', 'mcp-server/index.ts'], cwd: '${workspaceFolder}' }
      : { command: 'weflow-cli', args: ['mcp'] })
  }
})

test('README 与客户端 JSON 均启动本机 weflow-cli mcp，VS Code 单独使用 servers', () => {
  const entry = { command: 'weflow-cli', args: ['mcp'] }
  const standard = { mcpServers: { weflow: entry } }
  const vscode = { servers: { weflow: { type: 'stdio', ...entry } } }
  const blocks = (file: string) => Array.from(
    readFileSync(join(ROOT, file), 'utf8').matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g),
    m => m[1],
  )
  for (const file of ['README.md', 'README.en.md']) {
    const snippets = blocks(file).filter(raw => raw.includes('"mcpServers"'))
    assert.ok(snippets.length, file)
    for (const raw of snippets) assert.deepEqual(JSON.parse(raw), standard)
  }
  const guide = 'docs/MCP-CLIENTS.md'
  assert.deepEqual(blocks(guide).map(raw => JSON.parse(raw)), [standard, standard, vscode])
  const text = readFileSync(join(ROOT, guide), 'utf8')
  assert.match(text, /codex mcp add weflow -- weflow-cli mcp/)
  assert.match(text, /claude mcp add --transport stdio --scope local weflow -- weflow-cli mcp/)
  assert.match(text, /\[mcp_servers\.weflow\]\r?\ncommand = "weflow-cli"\r?\nargs = \["mcp"\]/)
})
