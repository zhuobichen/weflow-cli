/**
 * A7（weflow-output-handoff）：收藏列表成功为空 vs 明确数据库失败。
 *
 * 用真实 CLI 子进程 + 临时 HOME + 真实 sqlcipher3 合成库（不读真实微信数据）：
 *  - 成功且为空：退出 0，JSON 保持原形状 `{success:true,favorites:[],total:0,error:null}`，
 *    文本只说本次范围内未找到；
 *  - 成功有值：原有 favorites 字段/条目原样；
 *  - 明确 DB 失败（缺 fav_db_item 表 / 收藏密钥不对）：退出非零，保留服务返回的 error
 *    原文与字段形状，文本不写成普通"未找到"；
 *  - fav export 的失败分支同样保留原始错误，空导出仍为成功 0 条。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const KEY = '11'.repeat(32)
const SALT = '22'.repeat(16)
const BAD_KEY = 'ff'.repeat(32)

function findPython(): string | null {
  for (const cmd of ['python', 'python3']) {
    const r = spawnSync(cmd, ['-c', 'import sqlcipher3'], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    if (r.status === 0) return cmd
  }
  return null
}

const PYTHON = findPython()

const FIXTURE_SCRIPT = [
  'import sys, os',
  'import sqlcipher3',
  'msg_path, fav_path, key_hex, salt_hex, mode = sys.argv[1:6]',
  "raw = \"x'%s%s'\" % (key_hex, salt_hex)",
  'def make(path, statements):',
  '    if os.path.exists(path): os.remove(path)',
  '    conn = sqlcipher3.connect(path)',
  '    conn.execute(\'PRAGMA key = "%s";\' % raw)',
  '    for stmt in statements: conn.execute(stmt)',
  '    conn.commit(); conn.close()',
  'make(msg_path, ["CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)", "INSERT INTO Name2Id VALUES (\'wxid_demo\', 1)"])',
  'fav_schema = "CREATE TABLE fav_db_item (local_id INTEGER, server_id INTEGER, type INTEGER, update_time INTEGER, fromusr TEXT, realchatname TEXT, content TEXT)"',
  "if mode == 'empty':",
  '    make(fav_path, [fav_schema])',
  "elif mode == 'value':",
  "    make(fav_path, [fav_schema, \"INSERT INTO fav_db_item VALUES (1, 100, 1, 1700000000, 'wxid_demo', NULL, '<favitem><title>示例收藏</title></favitem>')\"])",
  "elif mode == 'notable':",
  "    make(fav_path, ['CREATE TABLE other (x TEXT)'])",
  "elif mode == 'wrongkey':",
  '    make(fav_path, [fav_schema])',
  'else:',
  '    raise SystemExit("unknown mode: " + mode)',
].join('\n')

interface Fixture {
  home: string
  dir: string
  msgPath: string
  favPath: string
  cleanup: () => void
}

function makeFixture(mode: 'empty' | 'value' | 'notable' | 'wrongkey', favKey?: string): Fixture | null {
  if (!PYTHON) return null
  const dir = mkdtempSync(join(tmpdir(), `weflow-fav-${mode}-`))
  const home = join(dir, 'home')
  const msgPath = join(dir, 'data', 'db_storage', 'message', 'message_0.db')
  const favPath = join(dir, 'data', 'favorite.db')
  mkdirSync(dirname(msgPath), { recursive: true })
  mkdirSync(home, { recursive: true })
  const made = spawnSync(PYTHON, ['-c', FIXTURE_SCRIPT, msgPath, favPath, KEY, SALT, mode], {
    encoding: 'utf8', windowsHide: true, timeout: 60_000,
  })
  if (made.status !== 0) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error(`fixture failed: ${made.stderr || made.stdout}`)
  }
  mkdirSync(join(home, '.weflow-cli'), { recursive: true })
  writeFileSync(join(home, '.weflow-cli', 'config.json'), JSON.stringify({
    version: 1,
    dataVersion: '4.x',
    dbPath: join(dir, 'data'),
    wxid: 'wxid_demo',
    ntDbPath: msgPath,
    ntKey: KEY,
    ntSalt: SALT,
    favDbPath: favPath,
    favKey: favKey || KEY,
  }, null, 2), 'utf8')
  return {
    home, dir, msgPath, favPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

function runCli(home: string, args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 120_000,
    env: { ...process.env, HOME: home, USERPROFILE: home },
  })
}

const ANSI = /\u001b\[[0-9;]*m/

test('A7 fav list 成功为空：退出 0，JSON 形状不变，文本不报读取失败', (t) => {
  const fx = makeFixture('empty')
  if (!fx) return t.skip('本机没有带 sqlcipher3 的 Python，跳过真实库用例')
  try {
    const json = runCli(fx.home, ['fav', 'list', '--json'])
    assert.equal(json.status, 0, json.stderr || json.stdout)
    assert.equal(json.stderr.trim(), '')
    const body = JSON.parse(json.stdout)
    assert.deepEqual(body, { success: true, favorites: [], total: 0, error: null })
    assert.doesNotMatch(json.stdout, ANSI)

    const text = runCli(fx.home, ['fav', 'list'])
    assert.equal(text.status, 0, text.stderr || text.stdout)
    assert.match(text.stdout, /本次范围内未找到收藏内容/)
    assert.doesNotMatch(text.stdout + text.stderr, /读取失败/)
  } finally {
    fx.cleanup()
  }
})

test('A7 fav list 成功有值：原 JSON 条目与 schema 保留', (t) => {
  const fx = makeFixture('value')
  if (!fx) return t.skip('本机没有带 sqlcipher3 的 Python，跳过真实库用例')
  try {
    const json = runCli(fx.home, ['fav', 'list', '--json'])
    assert.equal(json.status, 0, json.stderr || json.stdout)
    const body = JSON.parse(json.stdout)
    assert.equal(body.success, true)
    assert.equal(body.total, 1)
    assert.equal(Array.isArray(body.favorites), true)
    assert.equal(body.favorites.length, 1)
    assert.equal(body.favorites[0].local_id, 1)
    assert.equal(body.favorites[0].type_name, 'text')
    assert.equal(body.favorites[0].title, '示例收藏')
    assert.equal('error' in body, false, '成功分支保持原有字段，不额外加 error')

    const text = runCli(fx.home, ['fav', 'list'])
    assert.equal(text.status, 0, text.stderr || text.stdout)
    assert.match(text.stdout, /收藏列表 \(共 1 条, 显示 1 条\)/)
    assert.match(text.stdout, /示例收藏/)
  } finally {
    fx.cleanup()
  }
})

test('A7 fav list 明确 DB 失败（缺少收藏表）：退出非零，保留原始 error，不写成普通未命中', (t) => {
  const fx = makeFixture('notable')
  if (!fx) return t.skip('本机没有带 sqlcipher3 的 Python，跳过真实库用例')
  try {
    const json = runCli(fx.home, ['fav', 'list', '--json'])
    assert.equal(json.status, 1, `DB 失败必须非零退出；stdout=${json.stdout} stderr=${json.stderr}`)
    const body = JSON.parse(json.stdout)
    assert.equal(body.success, false)
    assert.deepEqual(body.favorites, [])
    assert.equal(body.total, 0)
    assert.equal(typeof body.error, 'string')
    assert.match(body.error, /未找到 fav_db_item 表/, `必须保留服务返回的原始错误：${body.error}`)

    const text = runCli(fx.home, ['fav', 'list'])
    assert.equal(text.status, 1, `文本失败也必须非零；stdout=${text.stdout} stderr=${text.stderr}`)
    const combined = text.stdout + '\n' + text.stderr
    assert.match(combined, /收藏读取失败/)
    assert.match(combined, /未找到 fav_db_item 表/, '文本也要给出原始错误')
    assert.doesNotMatch(combined, /未找到收藏内容|本次范围内未找到收藏内容/)
  } finally {
    fx.cleanup()
  }
})

test('A7 fav list 明确 DB 失败（收藏密钥错误）：非零退出且 error 非空', (t) => {
  const fx = makeFixture('wrongkey', BAD_KEY)
  if (!fx) return t.skip('本机没有带 sqlcipher3 的 Python，跳过真实库用例')
  try {
    const json = runCli(fx.home, ['fav', 'list', '--json'])
    assert.equal(json.status, 1, `密钥错误必须非零退出；stdout=${json.stdout} stderr=${json.stderr}`)
    const body = JSON.parse(json.stdout)
    assert.equal(body.success, false)
    assert.deepEqual(body.favorites, [])
    assert.equal(typeof body.error, 'string')
    assert.ok(body.error.length > 0, '错误原文不能为空')
    assert.doesNotMatch(body.error, /未找到收藏内容/)

    const text = runCli(fx.home, ['fav', 'list'])
    assert.equal(text.status, 1)
    const combined = text.stdout + '\n' + text.stderr
    assert.match(combined, /收藏读取失败/)
    assert.doesNotMatch(combined, /本次范围内未找到收藏内容/)
  } finally {
    fx.cleanup()
  }
})

test('A7 fav export：空导出成功 0 条；DB 失败保留原始 error 且不产出文件', (t) => {
  const emptyFx = makeFixture('empty')
  if (!emptyFx) return t.skip('本机没有带 sqlcipher3 的 Python，跳过真实库用例')
  try {
    const out = join(emptyFx.dir, 'favorites.json')
    const ok = runCli(emptyFx.home, ['fav', 'export', 'json', '--json-result', '-o', out])
    assert.equal(ok.status, 0, ok.stderr || ok.stdout)
    const okBody = JSON.parse(ok.stdout)
    assert.equal(okBody.success, true)
    assert.equal(okBody.format, 'json')
    assert.equal(okBody.count, 0)
    assert.equal(okBody.path, out)
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), [])
  } finally {
    emptyFx.cleanup()
  }

  const badFx = makeFixture('notable')
  if (!badFx) return
  try {
    const out = join(badFx.dir, 'favorites-fail.json')
    const failed = runCli(badFx.home, ['fav', 'export', 'json', '--json-result', '-o', out])
    assert.equal(failed.status, 1, `DB 失败必须非零退出；stdout=${failed.stdout} stderr=${failed.stderr}`)
    const body = JSON.parse(failed.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'EXPORT_FAILED')
    assert.match(String(body.error), /未找到 fav_db_item 表/)
    assert.equal(existsSync(out), false, '失败时不应写出导出文件')
  } finally {
    badFx.cleanup()
  }
})
