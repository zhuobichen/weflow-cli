// Node 24. In a built checkout or unpacked npm installation: node examples/verify-mcp.mjs
// Only synthetic inputs. No client config is loaded. Run with a trusted Node/Python and package.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const args = new Set(process.argv.slice(2))
for (const arg of args) assert.ok(['--path', '--catalog', '--text-only'].includes(arg), 'Usage: [--path] [--catalog] [--text-only]')
const cli = fileURLToPath(new URL('../cli.cjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'weflow-synthetic-'))
const out = join(dir, 'output')
const day = join(out, 'biz-daily', '2026-01-01')
const file = join(out, 'topics', 'demo.json')
const env = {
  HOME: dir, USERPROFILE: dir, LOCALAPPDATA: dir, APPDATA: dir, TMPDIR: dir, TEMP: dir, TMP: dir,
  LANG: 'C.UTF-8', WEFLOW_OUTPUT_DIR: out, WEFLOW_CONFIG_DIR: join(dir, 'config'),
  PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', WEFLOW_DAEMON: '0', WEFLOW_WARMUP: '0',
}
for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'ComSpec']) {
  if (process.env[key]) env[key] = process.env[key]
}
let server, closed, timer
try {
  mkdirSync(day, { recursive: true })
  mkdirSync(join(out, 'topics'), { recursive: true })
  writeFileSync(join(day, 'README.md'), '# Synthetic digest\n\nOne article.\n')
  writeFileSync(join(day, '.articles.json'), JSON.stringify({ sourceStatus: {
    summary: { gap: true, keptArticles: 1 },
    sources: [{ label: 'RSS', state: 'failed', error: 'timeout' }, { label: 'Demo', state: 'ok', added: 1 }],
  } }))
  const before = JSON.stringify({
    schema: 'weflow-topic/v1', id: 'demo', name: 'Demo', status: 'active', keywords: ['Demo'],
    talkers: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z',
    lastScanAt: '2026-01-02T00:00:00Z', dismissed: [],
    items: [true, false].map((read, i) => ({
      key: 'demo-' + i, source: 'daily', title: 'Demo ' + i, text: 'Synthetic', when: 1767225600 + i, why: '', read,
    })),
  })
  writeFileSync(file, before)
  server = spawn(args.has('--path') ? 'weflow-cli' : process.execPath,
    args.has('--path') ? ['mcp'] : [cli, 'mcp'], { env, cwd: dir, stdio: ['pipe', 'pipe', 'ignore'] })
  closed = new Promise(resolve => server.once('close', resolve))
  let failure
  server.on('error', err => { failure = err })
  server.stdin.on('error', err => { failure = err })
  timer = setTimeout(() => { failure = new Error('MCP timeout (45s)'); server.kill('SIGKILL') }, 45_000)
  const lines = createInterface({ input: server.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  let id = 0
  const send = message => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  async function rpc(method, params) {
    send({ id: ++id, method, params })
    while (true) {
      const line = await lines.next()
      if (line.done) throw failure || new Error('Unexpected EOF during ' + method + '. Check build and PATH.')
      const msg = JSON.parse(line.value)
      if (msg.id === undefined) continue
      assert.equal(msg.id, id)
      assert.ok(msg.result && !msg.result.isError, method + ' failed. Check dependencies including Python.')
      return msg.result
    }
  }
  const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {},
    clientInfo: { name: 'weflow-synthetic', version: '1' } })
  assert.equal(hello.serverInfo.name, 'weflow-mcp')
  assert.ok(hello.capabilities.tools)
  send({ method: 'notifications/initialized' })
  const tools = []
  let cursor
  do {
    const page = await rpc('tools/list', cursor ? { cursor } : {})
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  const names = new Set(tools.map(t => t.name))
  assert.equal(names.size, tools.length)
  for (const name of ['wechat.get_daily', 'wechat.get_topic']) assert.ok(names.has(name))
  const daily = await rpc('tools/call', { name: 'wechat.get_daily', arguments: { date: '2026-01-01' } })
  const topic = await rpc('tools/call', { name: 'wechat.get_topic', arguments: { topic: 'demo', new_only: true } })
  const textOnly = args.has('--text-only')
  assert.match(daily.content[0].text, /Synthetic digest/)
  assert.match(daily.content[0].text, /来源缺口/)
  assert.match(topic.content[0].text, /Demo 1/)
  assert.doesNotMatch(topic.content[0].text, /Demo 0/)
  const result = { synthetic: true, protocol: hello.protocolVersion, tools: tools.length,
    textGapWarning: true, unreadPreviewOnly: true, structuredChecked: !textOnly }
  if (!textOnly) {
    assert.equal(daily.structuredContent?.status, 'ok', 'Expected structured results. For 1.40.2 use --text-only')
    assert.equal(daily.structuredContent.hasSourceGap, true)
    assert.equal(topic.structuredContent?.status, 'ok')
    assert.equal(topic.structuredContent.returned, 1)
    assert.equal(topic.structuredContent.items[0].title, 'Demo 1')
    result.hasSourceGap = daily.structuredContent.hasSourceGap
    result.unreadReturned = topic.structuredContent.returned
  }
  assert.equal(readFileSync(file, 'utf8'), before)
  result.topicFileUnchanged = true
  if (args.has('--catalog')) result.catalog = tools.sort((a, b) => a.name.localeCompare(b.name))
  console.log(JSON.stringify(result, null, 2))
} finally {
  clearTimeout(timer)
  if (server) {
    server.stdin.end()
    const stop = setTimeout(() => server.kill('SIGKILL'), 2000)
    await closed
    clearTimeout(stop)
  }
  rmSync(dir, { recursive: true, force: true })
}
