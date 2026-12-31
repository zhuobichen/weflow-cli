/**
 * WP5：`--json` 运行时失败场景分批回归 —— 五类都要 **stdout 整份可直接 JSON.parse**。
 *
 * 覆盖：未初始化（NOT_INITIALIZED）、库不可读（READ_FAILED）、外部服务不可用（WEREAD_FAILED）、
 * 输出不可写（OUTPUT_UNWRITABLE，机器模式兜底）、交互不可用/取消（INTERACTIVE_REQUIRED；
 * 交互菜单的真实取消退出码 130 由 test/cli-menu.test.ts 覆盖）。
 *
 * 用编译产物 dist/bin/weflow-cli.js 另起真实进程：失败路径的错误输出格式只有真进程能证明。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CLI = join(process.cwd(), 'dist', 'bin', 'weflow-cli.js')

function run(args: string[], home: string, extraEnv: Record<string, string> = {}): { stdout: string; stderr: string; status: number } {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    timeout: 90_000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      WEFLOW_DAEMON: '0',
      WEFLOW_WARMUP: '0',
      NO_COLOR: '1',
      ...extraEnv,
    },
  })
  return { stdout: r.stdout || '', stderr: r.stderr || '', status: r.status ?? -1 }
}

function parseWhole(stdout: string, label: string): any {
  assert.ok(stdout.trim().startsWith('{'), `${label}: stdout 应以单个 JSON 对象开头，实际：${stdout.slice(0, 120)}`)
  try {
    return JSON.parse(stdout.trim())
  } catch {
    assert.fail(`${label}: stdout 不是可直接 JSON.parse 的整份 JSON：${stdout.slice(0, 300)}`)
  }
}

function withHome(fn: (home: string) => void): void {
  const home = mkdtempSync(join(tmpdir(), 'weflow-jsonfail-'))
  try {
    fn(home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test('未初始化：sessions --json 输出整份 NOT_INITIALIZED JSON，退出码非 0', () => {
  withHome((home) => {
    const r = run(['sessions', '--json'], home)
    assert.notEqual(r.status, 0)
    const json = parseWhole(r.stdout, '未初始化')
    assert.equal(json.success, false)
    assert.equal(json.code, 'NOT_INITIALIZED')
  })
})

test('库不可读：已配置但库连不上时输出整份 READ_FAILED JSON（不是空列表/空 stdout）', () => {
  withHome((home) => {
    const dir = join(home, '.weflow-cli')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      version: 1,
      dbPath: join(home, 'missing-data-dir'),
      decryptKey: 'a'.repeat(64),
      dataDir: join(home, 'missing-data-dir'),
    }), 'utf8')
    const r = run(['sessions', '--json'], home)
    assert.notEqual(r.status, 0)
    const json = parseWhole(r.stdout, '库不可读')
    assert.equal(json.success, false)
    assert.equal(json.code, 'READ_FAILED')
    assert.ok(json.failure?.message, '要给出可读原因')
    assert.ok(json.failure?.next, '要给出下一步动作')
  })
})

test('外部服务不可用：weread 缺凭据时输出整份 WEREAD_FAILED JSON', () => {
  withHome((home) => {
    const r = run(['weread', 'shelf', '--json'], home)
    assert.notEqual(r.status, 0)
    const json = parseWhole(r.stdout, '外部服务不可用')
    assert.equal(json.success, false)
    assert.equal(json.code, 'WEREAD_FAILED')
    assert.match(String(json.error), /WEREAD_API_KEY/)
  })
})

test('输出不可写：WEFLOW_OUTPUT_DIR 指向文件时机器模式仍输出整份 OUTPUT_UNWRITABLE JSON（不泄露路径）', () => {
  withHome((home) => {
    const blocker = join(home, 'output-is-a-file')
    writeFileSync(blocker, 'not a directory', 'utf8')
    const r = run(['daily', '--date', '2026-01-01', '--dry-run', '--no-ai', '--json'], home, {
      WEFLOW_OUTPUT_DIR: blocker,
    })
    assert.notEqual(r.status, 0)
    const json = parseWhole(r.stdout, '输出不可写')
    assert.equal(json.success, false)
    assert.equal(json.code, 'OUTPUT_UNWRITABLE')
    assert.ok(typeof json.error === 'string' && json.error.length > 0)
    assert.equal(json.error.includes(home), false, '错误信封不得回显本机绝对路径')
    assert.equal(json.error.includes(blocker), false)
  })
})

test('交互不可用/取消：init --json 在非交互环境输出整份 INTERACTIVE_REQUIRED JSON', () => {
  withHome((home) => {
    const r = run(['init', '--json'], home)
    assert.notEqual(r.status, 0)
    const json = parseWhole(r.stdout, '交互不可用')
    assert.equal(json.success, false)
    assert.equal(json.code, 'INTERACTIVE_REQUIRED')
    assert.equal(json.interactiveRequired, true)
  })
})

test('正对照：输出目录可写时 daily --dry-run --json 也保持整份 JSON（不是只有失败才 JSON）', () => {
  withHome((home) => {
    const dir = join(home, 'out')
    mkdirSync(dir, { recursive: true })
    assert.ok(existsSync(dir))
    const r = run(['daily', '--date', '2026-01-01', '--dry-run', '--no-ai', '--json'], home, {
      WEFLOW_OUTPUT_DIR: dir,
    })
    // 空 HOME 未初始化：dry-run 也应给一份可解析 JSON（成功或失败都行，但不能是散文）
    const json = parseWhole(r.stdout, '对照')
    assert.equal(typeof json.success, 'boolean')
  })
})
