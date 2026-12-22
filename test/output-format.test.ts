/**
 * 全局输出格式（P1-6）：--format json|text / WEFLOW_OUTPUT_FORMAT。
 * 纯函数归一化：json 翻译成 --json（不改命令默认行为）、text 覆盖 env、mcp 不注入、yaml 明确报错；
 * 再走真实 CLI（capabilities）验证 json/env/text/坏格式四条路径。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { normalizeOutputFormatArgs } from '../bin/cliHelpers.js'

test('normalizeOutputFormatArgs：json 翻译为 --json，text/坏格式/mcp/无命令', () => {
  assert.deepEqual(normalizeOutputFormatArgs(['export', 'X', 'json', '--format', 'json']),
    { argv: ['export', 'X', 'json', '--json'] })
  assert.deepEqual(normalizeOutputFormatArgs(['capabilities', '--format=JSON']),
    { argv: ['capabilities', '--json'] })
  assert.deepEqual(normalizeOutputFormatArgs(['sessions', '--format', 'text'], 'json'),
    { argv: ['sessions'] }, 'argv 的 text 覆盖 env 的 json')
  assert.deepEqual(normalizeOutputFormatArgs(['sessions'], 'json'),
    { argv: ['sessions', '--json'] })
  assert.deepEqual(normalizeOutputFormatArgs(['sessions', '--json', '--format', 'json']),
    { argv: ['sessions', '--json'] }, '不重复加 --json')
  assert.deepEqual(normalizeOutputFormatArgs(['mcp', '--format', 'json']),
    { argv: ['mcp'] }, 'mcp 没有 --json，不注入')
  assert.deepEqual(normalizeOutputFormatArgs(['--help'], 'json'),
    { argv: ['--help'] }, '无子命令不注入')
  const bad = normalizeOutputFormatArgs(['exec', '--format', 'yaml'])
  assert.equal(bad.code, 'INVALID_FORMAT')
  assert.match(String(bad.error), /yaml/)
  const missing = normalizeOutputFormatArgs(['exec', '--format'])
  assert.equal(missing.code, 'INVALID_FORMAT')
})

test('CLI：--format json / WEFLOW_OUTPUT_FORMAT=json 输出 JSON；--format text 回到文本；yaml 报错', () => {
  const env = { ...process.env }
  delete env.WEFLOW_OUTPUT_FORMAT
  const run = (args: string[], extraEnv: Record<string, string | undefined> = {}) => spawnSync(
    process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', ...args],
    { cwd: process.cwd(), encoding: 'utf8', timeout: 30_000, env: { ...env, ...extraEnv } },
  )

  const viaFlag = run(['capabilities', '--format', 'json'])
  assert.equal(viaFlag.status, 0, viaFlag.stderr || viaFlag.stdout)
  const parsed = JSON.parse(viaFlag.stdout)
  assert.equal(parsed.schema, 'weflow-capabilities/v1')

  const viaEnv = run(['capabilities'], { WEFLOW_OUTPUT_FORMAT: 'json' })
  assert.equal(viaEnv.status, 0, viaEnv.stderr || viaEnv.stdout)
  assert.equal(JSON.parse(viaEnv.stdout).schema, 'weflow-capabilities/v1')

  // capabilities 本身无论模式都输出 JSON；这里只验证 --format text 作为合法参数被接受
  const text = run(['capabilities', '--format', 'text'], { WEFLOW_OUTPUT_FORMAT: 'json' })
  assert.equal(text.status, 0, text.stderr || text.stdout)
  assert.equal(JSON.parse(text.stdout).schema, 'weflow-capabilities/v1')

  const yaml = run(['capabilities', '--format', 'yaml'])
  assert.equal(yaml.status, 1)
  const err = JSON.parse(yaml.stdout.trim())
  assert.equal(err.success, false)
  assert.equal(err.code, 'INVALID_FORMAT')
  assert.match(String(err.error), /yaml/)
})
