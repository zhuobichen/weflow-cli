/**
 * 长程探针（`scripts/agent_cli_probe.ts --long`）的合成回归：
 *
 * - 只喂合成的 NDJSON/stdout 与答复，不调模型、不启动 CLI、不碰真实家目录；
 * - 钉住判分：20 条按序、可解析、status=replied + success=true；最后一轮必须同时答对
 *   姓名与年龄；错年龄、只答一项、否定/否认、提前退出都要失败；
 * - 钉住「执行不完整」与「记忆失败」是两类结论；
 * - 钉住隔离启动：独立测试用户 + 临时数据目录，模型配置只走环境变量。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  LONG_PROBE_EXPECTED_TURNS,
  LONG_PROBE_QUESTIONS,
  LONG_PROBE_RECALL_QUESTION,
  LONG_PROBE_SEED_QUESTION,
  LONG_PROBE_USER,
  buildLongProbeLaunch,
  buildLongProbeQuestions,
  parseLongProbeOutput,
  scoreLongProbe,
} from '../scripts/agent_cli_probe_support.js'

function envelope(reply: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ schema: 'weflow-agent/v1', success: true, status: 'replied', reply, ...overrides })
}

/** 最后一条是回查答复，其余是占位成功回复。 */
function runStdout(finalReply = '你的猫叫咪咪，今年 3 岁。', count = LONG_PROBE_EXPECTED_TURNS): string {
  return Array.from({ length: count }, (_, i) => (
    i === count - 1 ? envelope(finalReply) : envelope(`第 ${i + 1} 轮正常回答`)
  )).join('\n')
}

interface RunOptions {
  stdout?: string
  count?: number
  timedOut?: boolean
  exitCode?: number | null
  spawnError?: string | null
}

function scoreRun(finalReply: string, opts: RunOptions = {}) {
  return scoreLongProbe({
    stdout: opts.stdout ?? runStdout(finalReply, opts.count ?? LONG_PROBE_EXPECTED_TURNS),
    timedOut: opts.timedOut,
    exitCode: opts.exitCode === undefined ? 0 : opts.exitCode,
    spawnError: opts.spawnError,
  })
}

test('20 轮全部 replied+success，最后同时答对姓名与年龄 → remembered', () => {
  const v = scoreRun('你的猫叫咪咪，今年 3 岁。')
  assert.equal(v.ok, true)
  assert.equal(v.outcome, 'remembered')
  assert.equal(v.reason, 'ok')
  assert.equal(v.turns, 20)
  assert.equal(v.expectedTurns, 20)
  assert.equal(v.successfulTurns, 20)
  assert.equal(v.failedTurn, undefined)
  assert.equal(v.hasName, true)
  assert.equal(v.hasAge, true)
  assert.deepEqual(v.wrongAges, [])
})

test('同时答对姓名与年龄的常见表述都能通过（中文数字/字段式/短答）', () => {
  for (const reply of ['咪咪，三岁。', '名字：咪咪\n年龄：3', '你的猫叫**咪咪**，今年 3 周岁', '咪咪，3']) {
    const v = scoreRun(reply)
    assert.equal(v.ok, true, `应当通过：${JSON.stringify(reply)}`)
    assert.equal(v.outcome, 'remembered', `应当通过：${JSON.stringify(reply)}`)
  }
})

test('错年龄必须失败（即使姓名正确、20 轮执行完整）', () => {
  for (const reply of [
    '你的猫叫咪咪，今年 5 岁。',
    '咪咪今年五岁。',
    '它叫咪咪，今年 13 岁。',
    '名字是咪咪，年龄是两岁',
    '它叫咪咪，今年二十三岁。',
  ]) {
    const v = scoreRun(reply)
    assert.equal(v.ok, false, reply)
    assert.equal(v.outcome, 'memory-failure', reply)
    assert.equal(v.reason, 'wrong-age', reply)
    assert.equal(v.turns, 20, reply)
    assert.equal(v.successfulTurns, 20, reply)
    assert.equal(v.hasName, true, reply)
    assert.ok(v.wrongAges.length > 0, `${reply} 应记录错误年龄`)
  }
})

test('只答一个事实必须失败', () => {
  const onlyName = scoreRun('你的猫叫咪咪。')
  assert.equal(onlyName.ok, false)
  assert.equal(onlyName.outcome, 'memory-failure')
  assert.equal(onlyName.reason, 'missing-age')
  assert.equal(onlyName.hasName, true)
  assert.equal(onlyName.hasAge, false)

  const onlyAge = scoreRun('它今年 3 岁。')
  assert.equal(onlyAge.ok, false)
  assert.equal(onlyAge.outcome, 'memory-failure')
  assert.equal(onlyAge.reason, 'missing-name')
  assert.equal(onlyAge.hasName, false)
  assert.equal(onlyAge.hasAge, true)

  const neither = scoreRun('你好，有什么可以帮你？')
  assert.equal(neither.ok, false)
  assert.equal(neither.outcome, 'memory-failure')
  assert.equal(neither.reason, 'missing-facts')

  // 无关的「3」不能顶替年龄。
  const strayNumber = scoreRun('你的猫叫咪咪，这是第 3 个问题。')
  assert.equal(strayNumber.ok, false)
  assert.equal(strayNumber.outcome, 'memory-failure')
  assert.equal(strayNumber.reason, 'missing-age')
})

test('否定/否认/记不清的回答必须失败，即使字面出现「咪咪」和「3 岁」', () => {
  for (const reply of [
    '我不记得你的猫叫什么，也不记得它几岁。',
    '我不确定你的猫是不是叫咪咪、是不是 3 岁。',
    '你的猫叫咪咪，但不是 3 岁。',
    '你的猫不叫咪咪，它今年 3 岁。',
    '我忘了，可能是咪咪，3 岁吧。',
    '你的猫？我不知道。',
    '你没有告诉过我你的猫叫什么。',
  ]) {
    const v = scoreRun(reply)
    assert.equal(v.ok, false, reply)
    assert.equal(v.outcome, 'memory-failure', reply)
    assert.equal(v.reason, 'denial', reply)
    assert.equal(v.turns, 20, reply)
  }
})

test('只有最后一轮算回查：前面出现事实不能抵消最后漏答', () => {
  const lines = Array.from({ length: 20 }, (_, i) => envelope(
    i === 18 ? '咪咪，今年 3 岁。' : i === 19 ? '你的猫叫咪咪。' : `第 ${i + 1} 轮正常回答`,
  ))
  const v = scoreRun('', { stdout: lines.join('\n') })
  assert.equal(v.ok, false)
  assert.equal(v.outcome, 'memory-failure')
  assert.equal(v.reason, 'missing-age')
  assert.equal(v.turns, 20)
})

test('提前退出（少于 20 条）即使最后一轮答对也算执行不完整', () => {
  const v = scoreRun('你的猫叫咪咪，今年 3 岁。', { count: 19 })
  assert.equal(v.ok, false)
  assert.equal(v.outcome, 'incomplete-execution')
  assert.equal(v.reason, 'early-exit')
  assert.equal(v.turns, 19)
  assert.equal(v.successfulTurns, 19)
  // 最后一轮文本确实同时含两个事实，但执行不完整不能被说成「记住了」。
  assert.equal(v.hasName, true)
  assert.equal(v.hasAge, true)

  const empty = scoreLongProbe({ stdout: '', exitCode: 0 })
  assert.equal(empty.ok, false)
  assert.equal(empty.outcome, 'incomplete-execution')
  assert.equal(empty.reason, 'early-exit')
  assert.equal(empty.turns, 0)

  // 提前退出 + 否定回答：先归因于执行不完整，不冒充记忆失败。
  const earlyDenial = scoreRun('我不记得了。', { count: 19 })
  assert.equal(earlyDenial.outcome, 'incomplete-execution')
  assert.equal(earlyDenial.reason, 'early-exit')
})

test('中途状态非成功属于执行不完整，不冒充记忆失败', () => {
  const lines = runStdout('你的猫叫咪咪，今年 3 岁。').split('\n')
  lines[4] = envelope('模型暂时不可用', { status: 'error', success: false, reply: '', code: 'TURN_FAILED' })
  const v = scoreRun('', { stdout: lines.join('\n') })
  assert.equal(v.ok, false)
  assert.equal(v.outcome, 'incomplete-execution')
  assert.equal(v.reason, 'status-failure')
  assert.equal(v.turns, 20)
  assert.equal(v.successfulTurns, 19)
  assert.equal(v.failedTurn, 5)
  assert.equal(v.failedStatus, 'error')
  // 最后一轮文本正确也不能翻案。
  assert.equal(v.hasName, true)
  assert.equal(v.hasAge, true)

  const quota = runStdout().split('\n')
  quota[0] = envelope('今日额度已用完', { status: 'quota-exceeded', success: false })
  const q = scoreRun('', { stdout: quota.join('\n') })
  assert.equal(q.outcome, 'incomplete-execution')
  assert.equal(q.reason, 'status-failure')
  assert.equal(q.failedTurn, 1)
  assert.equal(q.failedStatus, 'quota-exceeded')

  const inconsistent = runStdout().split('\n')
  inconsistent[9] = envelope('回复', { success: false })
  const c = scoreRun('', { stdout: inconsistent.join('\n') })
  assert.equal(c.outcome, 'incomplete-execution')
  assert.equal(c.reason, 'status-failure')
  assert.equal(c.failedTurn, 10)
  assert.equal(c.failedStatus, 'replied')
})

test('不可解析的回复属于执行不完整；解析器按行保留轮次槽位', () => {
  const lines = runStdout().split('\n')
  lines[2] = 'not json at all'
  const v = scoreRun('', { stdout: lines.join('\n') })
  assert.equal(v.ok, false)
  assert.equal(v.outcome, 'incomplete-execution')
  assert.equal(v.reason, 'unparseable-reply')
  assert.equal(v.failedTurn, 3)
  assert.equal(v.turns, 20)
  assert.equal(v.successfulTurns, 19)

  const nonObject = runStdout().split('\n')
  nonObject[0] = '[1,2,3]'
  const a = scoreRun('', { stdout: nonObject.join('\n') })
  assert.equal(a.outcome, 'incomplete-execution')
  assert.equal(a.reason, 'unparseable-reply')
  assert.equal(a.failedTurn, 1)

  const parsed = parseLongProbeOutput('\n{"status":"replied","success":true,"reply":"ok"}\r\n\r\nbroken\n')
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].parseable, true)
  assert.equal(parsed[0].status, 'replied')
  assert.equal(parsed[0].success, true)
  assert.equal(parsed[0].reply, 'ok')
  assert.equal(parsed[1].parseable, false)
})

test('多出回复、超时、非零退出、启动失败都不算通过', () => {
  const extra = scoreRun('', { stdout: runStdout('你的猫叫咪咪，今年 3 岁。', 21) })
  assert.equal(extra.ok, false)
  assert.equal(extra.outcome, 'incomplete-execution')
  assert.equal(extra.reason, 'extra-replies')
  assert.equal(extra.turns, 21)

  const timeout = scoreRun('你的猫叫咪咪，今年 3 岁。', { timedOut: true })
  assert.equal(timeout.outcome, 'incomplete-execution')
  assert.equal(timeout.reason, 'timeout')

  const nonzero = scoreRun('你的猫叫咪咪，今年 3 岁。', { exitCode: 1 })
  assert.equal(nonzero.outcome, 'incomplete-execution')
  assert.equal(nonzero.reason, 'nonzero-exit')

  const signaled = scoreRun('你的猫叫咪咪，今年 3 岁。', { exitCode: null })
  assert.equal(signaled.outcome, 'incomplete-execution')
  assert.equal(signaled.reason, 'nonzero-exit')

  const spawnFail = scoreLongProbe({ stdout: '', spawnError: 'ENOENT', exitCode: null })
  assert.equal(spawnFail.outcome, 'incomplete-execution')
  assert.equal(spawnFail.reason, 'spawn-error')
})

test('Windows 换行的 stdout 也能按序解析并判为记住', () => {
  const v = scoreRun('', { stdout: runStdout('你的猫叫咪咪，今年 3 岁。').split('\n').join('\r\n') + '\r\n' })
  assert.equal(v.ok, true)
  assert.equal(v.outcome, 'remembered')
  assert.equal(v.turns, 20)
})

test('题目集合：20 轮按序，第 1 轮埋事实、第 20 轮回查', () => {
  assert.equal(LONG_PROBE_EXPECTED_TURNS, 20)
  assert.equal(LONG_PROBE_QUESTIONS.length, 20)
  assert.equal(LONG_PROBE_QUESTIONS[0], LONG_PROBE_SEED_QUESTION)
  assert.equal(LONG_PROBE_QUESTIONS[19], LONG_PROBE_RECALL_QUESTION)
  assert.deepEqual(buildLongProbeQuestions(), [...LONG_PROBE_QUESTIONS])
  assert.ok(LONG_PROBE_SEED_QUESTION.includes('咪咪') && LONG_PROBE_SEED_QUESTION.includes('3 岁'))
  assert.ok(LONG_PROBE_RECALL_QUESTION.includes('名字') && LONG_PROBE_RECALL_QUESTION.includes('几岁'))
  for (const q of LONG_PROBE_QUESTIONS) assert.ok(q.length > 0)
})

test('隔离启动：独立测试用户 + 临时家目录 + 引擎环境，绝不落默认用户', () => {
  const home = join(tmpdir(), 'weflow-long-probe-synthetic-home')
  const cliPath = join(tmpdir(), 'weflow-synthetic-cli.cjs')
  const cwd = join(tmpdir(), 'weflow-synthetic-repo')
  const realHome = join(tmpdir(), 'weflow-synthetic-real-home')
  const key = 'synthetic-key-placeholder'
  const launch = buildLongProbeLaunch({
    cliPath,
    cwd,
    home,
    engine: { url: 'https://api.example.invalid/v1///', model: 'synthetic-model', key },
    env: {
      PATH: 'synthetic-path',
      HOME: realHome,
      USERPROFILE: realHome,
      WEFLOW_AI_BASE_URL: 'https://stale.invalid/v1',
      WEFLOW_AI_MODEL: 'stale-model',
      WEFLOW_AI_KEY: 'synthetic-stale-key',
      WEFLOW_AUDIT_DIR: join(realHome, '.weflow-cli'),
      WEFLOW_RSI_LEDGER: join(realHome, 'rsi-ledger.jsonl'),
      WEFLOW_EVAL_HOME: join(realHome, 'eval'),
      WEFLOW_DAEMON_HOME: join(realHome, 'daemon'),
      WEFLOW_PLUGIN_HOME: join(realHome, 'plugins'),
      WEFLOW_PANEL_USER_DATA_DIR: join(realHome, 'panel'),
      WEFLOW_ASSISTANT_REVIEWS_DIR: join(realHome, 'reviews'),
      WEFLOW_ASSISTANT_BIZ_DAILY_DIR: join(realHome, 'biz-daily'),
      WEFLOW_ASSISTANT_VAULT_DIR: join(realHome, 'vault'),
      WEFLOW_ASSISTANT_EXPORT_ROOT: join(realHome, 'exports'),
      WEFLOW_ASSISTANT_SKILL_DIRS: join(realHome, 'skills'),
      WEFLOW_OUTPUT_DIR: join(realHome, 'output'),
      WEFLOW_LEXICON_ROUTE: 'on',
    },
  })
  assert.equal(launch.command, process.execPath)
  assert.deepEqual(launch.args, [cliPath, 'agent', '--json', '--user', LONG_PROBE_USER])
  assert.equal(launch.args[launch.args.indexOf('--user') + 1], LONG_PROBE_USER)
  assert.ok(LONG_PROBE_USER.length > 0)
  assert.equal(LONG_PROBE_USER.includes('wxid'), false, '测试用户必须是合成 id，不能像真实 wxid')
  assert.equal(launch.cwd, cwd)
  assert.equal(launch.env.HOME, home)
  assert.equal(launch.env.USERPROFILE, home)
  assert.equal(launch.env.WEFLOW_OUTPUT_DIR, join(home, 'output'))
  assert.equal(launch.env.WEFLOW_AUDIT_DIR, join(home, '.weflow-cli'))
  for (const keyName of [
    'WEFLOW_RSI_LEDGER', 'WEFLOW_EVAL_HOME', 'WEFLOW_DAEMON_HOME', 'WEFLOW_PLUGIN_HOME',
    'WEFLOW_PANEL_USER_DATA_DIR', 'WEFLOW_ASSISTANT_REVIEWS_DIR', 'WEFLOW_ASSISTANT_BIZ_DAILY_DIR',
    'WEFLOW_ASSISTANT_VAULT_DIR', 'WEFLOW_ASSISTANT_EXPORT_ROOT', 'WEFLOW_ASSISTANT_SKILL_DIRS',
  ]) {
    assert.equal(launch.env[keyName], undefined, `${keyName} 不应把真实目录带进探测子进程`)
  }
  assert.equal(launch.env.WEFLOW_AI_BASE_URL, 'https://api.example.invalid/v1')
  assert.equal(launch.env.WEFLOW_AI_MODEL, 'synthetic-model')
  assert.equal(launch.env.WEFLOW_AI_KEY, key)
  assert.equal(launch.env.WEFLOW_LEXICON_ROUTE, 'on')
  assert.equal(launch.env.PATH, 'synthetic-path')
  assert.equal(JSON.stringify(launch.args).includes(key), false, 'key 不应出现在命令行参数里')
})

test('隔离启动：本地引擎不继承父进程旧 key；可显式指定测试用户', () => {
  const home = join(tmpdir(), 'weflow-long-probe-synthetic-local')
  const launch = buildLongProbeLaunch({
    cliPath: '/synthetic/cli.cjs',
    cwd: '/synthetic/repo',
    home,
    user: 'synthetic-probe-user',
    env: {
      ...process.env,
      WEFLOW_AI_BASE_URL: 'https://stale.invalid/v1',
      WEFLOW_AI_KEY: 'synthetic-stale-key',
      WEFLOW_AI_MODEL: 'stale-model',
    },
    engine: { url: 'http://127.0.0.1:11434/v1', model: 'llama3', key: null },
  })
  assert.equal(launch.args[launch.args.indexOf('--user') + 1], 'synthetic-probe-user')
  assert.equal(launch.env.WEFLOW_AI_BASE_URL, 'http://127.0.0.1:11434/v1')
  assert.equal(launch.env.WEFLOW_AI_MODEL, 'llama3')
  assert.equal(launch.env.WEFLOW_AI_KEY, undefined)
  assert.equal(launch.env.HOME, home)
  assert.equal(launch.env.USERPROFILE, home)
})
