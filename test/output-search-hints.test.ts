/**
 * C3：search-messages 的「下一步」只在交互式文本模式出现。
 *
 * Python 子进程的输出被桥捕获，子进程自己 `isatty()` 永远为假，所以由父进程用
 * `WEFLOW_INTERNAL_HINT_TTY` 显式告诉脚本；这些测试钉住父进程侧的三件事：
 * 1. 用户环境里的同名变量不能覆盖父进程判定（JSON/管道一律为 `0`）；
 * 2. `runPythonCli` 确实把该覆盖传给 Python 桥；
 * 3. `bin/weflow-cli.ts` 的 search-messages 动作按 `!opts.json && stdout.isTTY` 传值，
 *    且 `--format json` / `WEFLOW_OUTPUT_FORMAT=json` 归一化后 opts.json 为真。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPythonProcessEnv } from '../src/utils/pythonProcessEnv.js'
import { normalizeOutputFormatArgs, runPythonCli } from '../bin/cliHelpers.js'
import { setScriptRunner } from '../src/services/pythonBridge.js'

const ROOT = process.cwd()

test('父进程覆盖优先：用户导出的 WEFLOW_INTERNAL_HINT_TTY 不能打开 JSON/管道提示', () => {
  const saved = process.env.WEFLOW_INTERNAL_HINT_TTY
  try {
    process.env.WEFLOW_INTERNAL_HINT_TTY = '1'
    // 管道 / JSON：CLI 传 '0'（非空字符串，覆盖后仍为 '0'）。
    assert.equal(createPythonProcessEnv({ WEFLOW_INTERNAL_HINT_TTY: '0' }).WEFLOW_INTERNAL_HINT_TTY, '0')
    // 交互文本：CLI 传 '1'。
    assert.equal(createPythonProcessEnv({ WEFLOW_INTERNAL_HINT_TTY: '1' }).WEFLOW_INTERNAL_HINT_TTY, '1')
    delete process.env.WEFLOW_INTERNAL_HINT_TTY
    assert.equal(createPythonProcessEnv({ WEFLOW_INTERNAL_HINT_TTY: '1' }).WEFLOW_INTERNAL_HINT_TTY, '1')
    assert.equal(createPythonProcessEnv({}).WEFLOW_INTERNAL_HINT_TTY, undefined)
  } finally {
    if (saved === undefined) delete process.env.WEFLOW_INTERNAL_HINT_TTY
    else process.env.WEFLOW_INTERNAL_HINT_TTY = saved
  }
})

test('runPythonCli 把 WEFLOW_INTERNAL_HINT_TTY / WEFLOW_TALKER 原样传给桥', async () => {
  let seen: any = null
  setScriptRunner(async (scriptPath, args, options) => {
    seen = { scriptPath, args, options }
    return { code: 0, stdout: '', stderr: '' }
  })
  try {
    await runPythonCli('search_messages.py', ['--query', '部署', '--scope', 'all', '--limit', '20', '--sort', 'time'], {
      json: false,
      code: 'SEARCH_MESSAGES_FAILED',
      env: { WEFLOW_TALKER: 'wxid_demo', WEFLOW_INTERNAL_HINT_TTY: '1' },
    })
    assert.ok(seen, '桥的 runner 必须被调用')
    assert.match(String(seen.scriptPath).replace(/\\/g, '/'), /scripts\/search_messages\.py$/)
    assert.equal(seen.options.env.WEFLOW_INTERNAL_HINT_TTY, '1')
    assert.equal(seen.options.env.WEFLOW_TALKER, 'wxid_demo')
    assert.ok(seen.args.includes('--query'))
    assert.ok(!seen.args.includes('WEFLOW_INTERNAL_HINT_TTY'), '内部标记不进 argv')

    await runPythonCli('search_messages.py', ['--query', '部署', '--json'], {
      json: true,
      code: 'SEARCH_MESSAGES_FAILED',
      env: { WEFLOW_INTERNAL_HINT_TTY: '0' },
    })
    assert.equal(seen.options.env.WEFLOW_INTERNAL_HINT_TTY, '0')
  } finally {
    setScriptRunner(null)
  }
})

test('search-messages 动作按 交互文本 传 1，JSON/管道 传 0（源码守卫）', () => {
  const source = readFileSync(join(ROOT, 'bin', 'weflow-cli.ts'), 'utf8')
  const start = source.indexOf(".command('search-messages')")
  assert.ok(start > 0, 'search-messages 命令必须存在')
  const next = source.indexOf('\nprogram\n', start)
  const block = source.slice(start, next > 0 ? next : undefined)
  assert.match(
    block,
    /WEFLOW_INTERNAL_HINT_TTY:\s*!opts\.json\s*&&\s*process\.stdout\.isTTY\s*\?\s*'1'\s*:\s*'0'/,
    '必须由父进程按 !opts.json && stdout.isTTY 显式传内部标记',
  )
  assert.match(block, /runPythonCli\('search_messages\.py'/, '必须走统一的 Python 桥')
  assert.match(block, /WEFLOW_TALKER:\s*String\(opts\.talker\)/, '会话标识仍走环境变量而非 argv')
  assert.doesNotMatch(block, /args\.push\([^)]*WEFLOW_INTERNAL_HINT_TTY/, '内部标记不能进 argv')
})

test('全局格式别名会让 search-messages 进入 JSON 分支（从而关掉提示）', () => {
  const explicit = normalizeOutputFormatArgs(['search-messages', '-q', '部署', '--format', 'json'], undefined)
  assert.ok(explicit.argv.includes('--json'))
  assert.equal(explicit.error, undefined)
  const env = normalizeOutputFormatArgs(['search-messages', '-q', '部署'], 'json')
  assert.ok(env.argv.includes('--json'))
  const textWins = normalizeOutputFormatArgs(['search-messages', '-q', '部署', '--format', 'text'], 'json')
  assert.ok(!textWins.argv.includes('--json'), '--format text 覆盖环境变量里的 json')
  assert.ok(!textWins.argv.some(arg => arg.includes('WEFLOW_INTERNAL_HINT_TTY')), '内部标记不进 argv')
})
