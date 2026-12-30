/**
 * A1（weflow-output-handoff）：setup 安装进度不能污染 `--json` 机器输出。
 *
 * 用替身 `planSetup` / `runSetup` 走真实 `runSetupCommand`：
 *  - 安装器先回调两行进度，再返回成功/失败；
 *  - JSON 模式 stdout 必须整段可直接 `JSON.parse`，无 ANSI、无进度；
 *  - 文本模式人能看到进度与步骤结果；
 *  - 真正失败（`--yes` 执行后 runSetup 返回 success:false）退出码 1，不是只测 dry-run。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runSetupCommand } from '../bin/commands/setup.js'

const ANSI = /\u001b\[[0-9;]*m/

const plan = {
  venvDir: join('demo', '.weflow-cli', 'venv'),
  venvPython: join('demo', '.weflow-cli', 'venv', 'bin', 'python'),
  creator: 'python',
  recreate: false,
  requirementFiles: ['requirements.txt'],
  packages: ['a', 'b', 'c'],
  substitutions: [],
  warnings: [],
  createsUnder: '~/.weflow-cli/venv',
  network: true,
} as const

const successResult = {
  success: true,
  steps: [
    { name: 'create-venv', ok: true, detail: '由 python 创建' },
    { name: 'pip-install', ok: true, detail: '3 个包' },
  ],
  venvPython: plan.venvPython,
  effectivePython: plan.venvPython,
}

const failureResult = {
  success: false,
  steps: [
    { name: 'create-venv', ok: true },
    { name: 'pip-install', ok: false, detail: 'network error' },
  ],
  venvPython: plan.venvPython,
  effectivePython: null,
  error: 'PIP_INSTALL_FAILED',
}

function harness(result: typeof successResult | typeof failureResult) {
  const log: string[] = []
  const errorLog: string[] = []
  let onLineProvided: boolean | null = null
  const deps = {
    planSetup: async () => plan as any,
    runSetup: async (_plan: any, onLine?: (line: string) => void) => {
      // 模拟安装器：先回调两次进度，再返回成败对象。
      onLineProvided = typeof onLine === 'function'
      onLine?.('安装 3 个包（来自 requirements.txt）...')
      onLine?.('已创建 venv: demo/.weflow-cli/venv')
      return result as any
    },
    prompt: async () => ({ confirmed: true }),
    existsSync: () => false,
    log: (line: string) => log.push(line),
    errorLog: (line: string) => errorLog.push(line),
    isNonInteractiveEnv: () => false,
  }
  return { log, errorLog, deps, onLineProvided: () => onLineProvided }
}

test('A1 JSON 成功：进度回调不注册，整段 stdout 可直接 JSON.parse，无 ANSI/进度', async () => {
  const h = harness(successResult)
  const outcome = await runSetupCommand({ yes: true, json: true }, h.deps)
  assert.equal(outcome.exitCode, 0)
  assert.equal(h.onLineProvided(), false, 'JSON 模式不应注册安装进度回调')
  assert.equal(h.log.length, 1, `JSON 模式 stdout 只能有一行结果，实际：${JSON.stringify(h.log)}`)
  const stdout = h.log.join('\n')
  const parsed = JSON.parse(stdout)
  assert.deepEqual(parsed, successResult)
  assert.doesNotMatch(stdout, ANSI, '机器输出不能带 ANSI')
  assert.doesNotMatch(stdout, /安装 3 个包|已创建 venv/, '安装进度不能进入 JSON 输出')
  assert.equal(h.errorLog.length, 0)
})

test('A1 JSON 失败：真实 runSetup 失败退出 1，仍只有一份可解析 JSON', async () => {
  const h = harness(failureResult)
  const outcome = await runSetupCommand({ yes: true, json: true }, h.deps)
  assert.equal(outcome.exitCode, 1)
  assert.equal(h.onLineProvided(), false)
  assert.equal(h.log.length, 1, `失败时 stdout 也只能有一份 JSON，实际：${JSON.stringify(h.log)}`)
  const stdout = h.log.join('\n')
  const parsed = JSON.parse(stdout)
  assert.equal(parsed.success, false)
  assert.equal(parsed.error, 'PIP_INSTALL_FAILED')
  assert.deepEqual(parsed.steps, failureResult.steps)
  assert.doesNotMatch(stdout, ANSI)
  assert.doesNotMatch(stdout, /安装 3 个包|已创建 venv/, '失败也不能把安装进度泄漏到 JSON')
  assert.equal(h.errorLog.length, 0)
})

test('A1 文本成功：人能看到两行进度与步骤结果', async () => {
  const h = harness(successResult)
  const outcome = await runSetupCommand({ yes: true }, h.deps)
  assert.equal(outcome.exitCode, 0)
  assert.equal(h.onLineProvided(), true, '文本模式应注册进度回调')
  const text = h.log.join('\n')
  assert.match(text, /安装 3 个包/)
  assert.match(text, /已创建 venv: demo\/\.weflow-cli\/venv/)
  assert.match(text, /✓ create-venv/)
  assert.match(text, /✓ pip-install/)
  assert.match(text, /完成/)
})

test('A1 文本失败：进度与失败步骤可见，退出码 1', async () => {
  const h = harness(failureResult)
  const outcome = await runSetupCommand({ yes: true }, h.deps)
  assert.equal(outcome.exitCode, 1)
  assert.equal(h.onLineProvided(), true)
  const text = h.log.join('\n')
  assert.match(text, /安装 3 个包/)
  assert.match(text, /✗ pip-install/)
  assert.match(text, /失败（PIP_INSTALL_FAILED/)
})

test('A1 真实子进程退出码：JSON 失败进程退出 1 且 stdout 整段可解析', () => {
  const setupModule = pathToFileURL(join(process.cwd(), 'bin', 'commands', 'setup.ts')).href
  const script = [
    `import { runSetupCommand } from ${JSON.stringify(setupModule)}`,
    'const plan = { venvDir: "demo", venvPython: "demo/python", creator: "python", recreate: false, requirementFiles: [], packages: [], substitutions: [], warnings: [], createsUnder: "~/.weflow-cli/venv", network: true }',
    'const r = await runSetupCommand({ yes: true, json: true }, {',
    '  planSetup: async () => plan,',
    '  runSetup: async (_plan, onLine) => { onLine?.("progress one"); onLine?.("progress two"); return { success: false, error: "PIP_INSTALL_FAILED", steps: [], venvPython: "demo/python", effectivePython: null } },',
    '  prompt: async () => ({ confirmed: true }),',
    '  existsSync: () => false,',
    '  isNonInteractiveEnv: () => false,',
    '})',
    'process.exitCode = r.exitCode',
  ].join('\n')
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 60_000,
  })
  assert.equal(run.status, 1, run.stderr || run.stdout)
  assert.equal(run.stderr.trim(), '', `不应该有 stderr 噪音：${run.stderr}`)
  assert.doesNotMatch(run.stdout, ANSI)
  assert.doesNotMatch(run.stdout, /progress one|progress two/)
  const body = JSON.parse(run.stdout)
  assert.equal(body.success, false)
  assert.equal(body.error, 'PIP_INSTALL_FAILED')
})

test('A1 dry-run JSON 也保持单一对象（但它不替代上面的真实执行覆盖）', async () => {
  const h = harness(successResult)
  const outcome = await runSetupCommand({ dryRun: true, json: true }, h.deps)
  assert.equal(outcome.exitCode, 0)
  assert.equal(h.onLineProvided(), null, 'dry-run 不调用 runSetup')
  assert.equal(h.log.length, 1)
  const body = JSON.parse(h.log[0])
  assert.equal(body.dryRun, true)
  assert.equal(body.action, 'setup.venv')
})
