/**
 * `weflow-cli agent` 的输出契约（`weflow-agent/v1`）。
 *
 * 这条命令的价值不在"又一个聊天界面"，而在**给调试与自动化一个落点**：
 * 微信那条路一轮几十秒、还要登录；CLI 一条命令就能问、能拿到结构化结果、能看轨迹。
 * 所以信封的字段口径必须钉死——下游脚本按 `status` 分支，不按 `success` 猜。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENT_SCHEMA, FAILURE_CODES, buildAgentEnvelope, describeAgentOutcome } from '../src/services/agentCli.js'

const META = {
  bucket: 'wxid_test', bucketNote: '测试桶', scene: null,
  elapsedMs: 12, quota: { used: 1, limit: 100, scope: 'process' as const },
  channelActive: false, channelConfigured: true,
  shared: { memory: true, scenes: true, quota: false as const, queue: false as const },
}

test('replied → success=true，reply 原样带出', () => {
  const env = buildAgentEnvelope({ status: 'replied', text: '好的' }, META)
  assert.equal(env.schema, AGENT_SCHEMA)
  assert.equal(env.success, true)
  assert.equal(env.status, 'replied')
  assert.equal(env.reply, '好的')
  assert.equal(env.error, undefined)
})

test('quota-exceeded 不是 success，但也不当异常吞掉（reply 保留额度提示）', () => {
  const env = buildAgentEnvelope({ status: 'quota-exceeded', text: '今日额度已用完' }, META)
  assert.equal(env.success, false)
  assert.equal(env.status, 'quota-exceeded')
  assert.equal(env.reply, '今日额度已用完')
  assert.equal(env.code, 'QUOTA_EXCEEDED')
  assert.match(String(env.error), /本进程/)
})

test('每个失败 status 都带 code（契约要求，审核 P1）', () => {
  const cases = [
    { status: 'quota-exceeded', text: 'x' }, { status: 'denied', reason: 'r' },
    { status: 'ignored', reason: 'r' }, { status: 'not-running' },
    { status: 'error', message: 'm' },
  ] as const
  for (const outcome of cases) {
    const env = buildAgentEnvelope(outcome, META)
    assert.equal(env.code, FAILURE_CODES[outcome.status],
      `${outcome.status} 的 code 不对或缺失（下游按 code 分支）`)
  }
  assert.equal(buildAgentEnvelope({ status: 'replied', text: 'ok' }, META).code, undefined,
    'replied 不该有 code')
})

test('信封如实标注哪些状态是跨进程共享的：配额与队列不是（审核 P1）', () => {
  const env = buildAgentEnvelope({ status: 'replied', text: 'ok' }, META)
  assert.deepEqual(env.shared, { memory: true, scenes: true, quota: false, queue: false })
  assert.equal(env.quota.scope, 'process')
})

test('denied / ignored / not-running / error 各自带得走的原因', () => {
  const denied = buildAgentEnvelope({ status: 'denied', reason: 'not-whitelisted' }, META)
  assert.equal(denied.success, false)
  assert.match(String(denied.error), /not-whitelisted/)

  const ignored = buildAgentEnvelope({ status: 'ignored', reason: 'empty' }, META)
  assert.match(String(ignored.error), /empty/)

  const notRunning = buildAgentEnvelope({ status: 'not-running' }, META)
  assert.match(String(notRunning.error), /运行态/)

  const failed = buildAgentEnvelope({ status: 'error', message: 'boom' }, META)
  assert.equal(failed.error, 'boom')
})

test('信封不带 trace 也不带 userId（轨迹走 stderr，避免把会话 id 写进下游日志）', () => {
  const env = buildAgentEnvelope({ status: 'replied', text: 'x' }, META)
  const keys = Object.keys(env)
  assert.ok(!keys.includes('trace'), 'trace 不该进信封')
  assert.ok(!keys.includes('userId'), 'userId 不该进信封')
})

test('人读模式对每种状态都有一句话', () => {
  for (const outcome of [
    { status: 'replied', text: 'A' }, { status: 'quota-exceeded', text: 'B' },
    { status: 'denied', reason: 'C' }, { status: 'ignored', reason: 'D' },
    { status: 'not-running' }, { status: 'error', message: 'E' },
  ] as const) {
    assert.ok(describeAgentOutcome(outcome).length > 0, `${outcome.status} 没有可读文案`)
  }
})

test('agent --dry-run --json 不提问也能给出桶/引擎/通道', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cli = join(root, 'cli.cjs')
  if (!existsSync(cli)) return
  const r = spawnSync(process.execPath, [cli, 'agent', '--dry-run', '--json'], {
    encoding: 'utf-8', timeout: 60_000,
  })
  const payload = JSON.parse(String(r.stdout).trim())
  assert.equal(payload.schema, AGENT_SCHEMA)
  assert.equal(payload.dryRun, true)
  assert.ok(payload.bucket, '记忆桶必须解析出来')
  assert.equal(typeof payload.channelConfigured, 'boolean', '要能判断"登没登录微信"（channelActive 恒 false）')
  assert.ok(['cloud', 'local', 'none'].includes(payload.engine))
})

async function fakeModelServer(status: number, content = '收到') {
  const { createServer } = await import('node:http')
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c })
    req.on('end', () => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      if (status !== 200) { res.end(JSON.stringify({ error: 'synthetic failure' })); return }
      res.end(JSON.stringify({
        choices: [{ message: { role: 'assistant', content } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as any).port
  return {
    env: {
      WEFLOW_AI_BASE_URL: `http://127.0.0.1:${port}/v1`, WEFLOW_AI_KEY: 'test-key',
      WEFLOW_AI_MODEL: 'fake-model', WEFLOW_LEXICON_ROUTE: 'off', WEFLOW_HARNESS_GUARDS: 'off',
    } as Record<string, string>,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

function runCliAsync(
  args: string[], env: Record<string, string>, input?: string,
): Promise<{ status: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cli = join(root, 'cli.cjs')
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [cli, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill() }, 60_000)
    child.stdout.on('data', d => { stdout += String(d) })
    child.stderr.on('data', d => { stderr += String(d) })
    child.on('close', status => { clearTimeout(timer); resolvePromise({ status, stdout, stderr, timedOut }) })
    if (input !== undefined) child.stdin.write(input)
    child.stdin.end()
  })
}

test('agent 一次性失败：非零退出、单行 JSON TURN_FAILED、--trace 走 stderr', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cli = join(root, 'cli.cjs')
  if (!existsSync(cli)) return
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const home = mkdtempSync(join(tmpdir(), 'weflow-agent-cli-fail-'))
  const fake = await fakeModelServer(400)
  try {
    const r = await runCliAsync(['agent', '--json', '--trace', '你好'],
      { ...process.env as Record<string, string>, HOME: home, USERPROFILE: home, ...fake.env })
    assert.equal(r.timedOut, false, `CLI 超时未退出；stderr=${r.stderr}`)
    assert.equal(r.status, 1, `模型失败必须非零退出；stdout=${r.stdout} stderr=${r.stderr}`)
    const lines = String(r.stdout).trim().split(/\r?\n/).filter(Boolean)
    assert.equal(lines.length, 1, '一次性 JSON 应该只有一行信封')
    const body = JSON.parse(lines[0])
    assert.equal(body.schema, AGENT_SCHEMA)
    assert.equal(body.success, false)
    assert.equal(body.status, 'error')
    assert.equal(body.code, 'TURN_FAILED')
    assert.equal(body.reply, '')
    assert.ok(body.error && /没有取得有效回复/.test(body.error), '错误应是安全提示而不是原始异常')
    assert.doesNotMatch(String(r.stdout), /LLM 400|synthetic failure/, '信封不得带原始异常')
    assert.match(String(r.stderr), /\[trace\]/, '轨迹仍然只走 stderr')
  } finally { await fake.close(); rmSync(home, { recursive: true, force: true }) }
})

test('agent 交互 --json：每轮一行可解析 JSON，正常回复 success=true', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cli = join(root, 'cli.cjs')
  if (!existsSync(cli)) return
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const home = mkdtempSync(join(tmpdir(), 'weflow-agent-cli-ndjson-'))
  const fake = await fakeModelServer(200, '收到')
  try {
    const r = await runCliAsync(['agent', '--json'],
      { ...process.env as Record<string, string>, HOME: home, USERPROFILE: home, ...fake.env },
      '第一问\n第二问\n')
    assert.equal(r.timedOut, false, `CLI 超时未退出；stderr=${r.stderr}`)
    assert.equal(r.status, 0, `交互模式应正常退出；stderr=${r.stderr}`)
    const lines = String(r.stdout).trim().split(/\r?\n/).filter(Boolean)
    assert.equal(lines.length, 2, `交互 JSON 应每轮一行，实际：${lines.length} 行`)
    for (const line of lines) {
      const body = JSON.parse(line)
      assert.equal(body.schema, AGENT_SCHEMA)
      assert.equal(body.success, true)
      assert.equal(body.status, 'replied')
      assert.equal(body.reply, '收到')
    }
  } finally { await fake.close(); rmSync(home, { recursive: true, force: true }) }
})
