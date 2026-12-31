/**
 * 文档与代码同源：`docs/DOWNSTREAM.md` 是给外部看的，`src/services/cliContract.ts` 是实际值。
 *
 * 这两边最容易"各写各的"——文档说退出码只分三档，代码某天加了 `exit(4)`，
 * 下游按文档写分支就会漏。这里把表抽出来逐项比对，改一边不改另一边会红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTRACTS, EXIT_CODES, REQUIRES } from '../src/services/cliContract.js'
import { WECHAT_VERIFIED } from '../src/services/wechatCompat.js'

const DOC = readFileSync(new URL('../docs/DOWNSTREAM.md', import.meta.url), 'utf8')

test('DOWNSTREAM.md 的退出码表与 EXIT_CODES 完全一致', () => {
  const rows = [...DOC.matchAll(/^\|\s*`(\d)`\s*\|\s*([^|]+)\|/gm)].map(m => m[1])
  const fromDoc = new Set(rows)
  const fromCode = new Set(Object.keys(EXIT_CODES))
  assert.deepEqual([...fromDoc].sort(), [...fromCode].sort(),
    `文档写的退出码 ${[...fromDoc].sort().join(',')} 与代码 ${[...fromCode].sort().join(',')} 不一致`)
})

test('DOWNSTREAM.md 列出的 schema 都在 CONTRACTS 里', () => {
  const schemas = new Set([...DOC.matchAll(/`(weflow-[a-z-]+\/v\d+)`/g)].map(m => m[1]))
  const known = new Set(Object.values(CONTRACTS).map(c => c.schema))
  for (const s of schemas) {
    assert.ok(known.has(s), `文档提到 ${s}，但 cliContract.ts 里没有这条契约`)
  }
})

test('CONTRACTS 的每个 schema 都在 DOWNSTREAM.md 里出现过', () => {
  for (const [name, entry] of Object.entries(CONTRACTS)) {
    assert.ok(DOC.includes(entry.schema),
      `cliContract.ts 的 ${name}（${entry.schema}）没写进 DOWNSTREAM.md，下游看不到`)
  }
})

test('DOWNSTREAM.md 的要求与 REQUIRES 一致', () => {
  assert.ok(DOC.includes(REQUIRES.node), `文档没写 Node 要求 ${REQUIRES.node}`)
  assert.ok(DOC.includes('>= 3.11'), '文档没写 Python 要求（>= 3.11）')
  assert.ok(REQUIRES.python.startsWith('>=3.11'), `REQUIRES.python 最低版本应为 >=3.11，实际：${REQUIRES.python}`)
  assert.ok(DOC.includes(REQUIRES.wechat.windowsVerified), '文档没写验证过的微信版本')
})

test('DOWNSTREAM.md 明确区分了同名 GUI 项目 WeFlow', () => {
  assert.match(DOC, /hicccc77\/WeFlow/, '缺少"不是那个 WeFlow GUI"的区分说明（调研里的头号混淆风险）')
})

test('REQUIRES 的微信版本来自 WECHAT_VERIFIED，不是手写的第二份', () => {
  assert.equal(REQUIRES.wechat.windowsVerified, WECHAT_VERIFIED.version,
    'cliContract 与 wechatCompat 漂了：REQUIRES 必须引用 WECHAT_VERIFIED.version（D-130 单一事实源）')
})

test('CONTRACTS 里的每个 schema 串都能在源码/脚本里找到（契约 ↔ 输出）', () => {
  // 2026-12-08 审核 P2-2：文档↔常量有守卫，但常量↔真实输出没有。
  // 这里扫 src/ 与 scripts/ 的源码文本：schema 串是**写死在产出代码里**的，
  // 改了输出却没改 cliContract 时这条会红。
  const root = fileURLToPath(new URL('..', import.meta.url))
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|py)$/.test(entry.name)) files.push(full)
    }
  }
  walk(join(root, 'src'))
  walk(join(root, 'scripts'))
  const corpus = files.map(f => readFileSync(f, 'utf8')).join(String.fromCharCode(10))
  for (const [name, entry] of Object.entries(CONTRACTS)) {
    assert.ok(corpus.includes(entry.schema),
      `${name} 的 schema（${entry.schema}）在 src/ 或 scripts/ 的源码里找不到：契约与实际输出脱节`)
  }
})

test('未初始化时 messages 的失败信封带 code，且退出码是 1（不是 2）', () => {
  // 2026-12-08 审核 P1-1/P1-2：契约曾写"2=缺前置"、"code 恒在"，实测两者都不成立。
  // 这条把**真实行为**钉住：未初始化 → exit 1 + code=NOT_INITIALIZED。
  const root = fileURLToPath(new URL('..', import.meta.url))
  const cli = join(root, 'cli.cjs')
  if (!existsSync(cli)) return   // 未 build 的仓库跳过（CI 在 build 之后跑）
  const home = mkdtempSync(join(tmpdir(), 'weflow-noconf-'))
  try {
    const r = spawnSync(process.execPath, [cli, 'messages', 'x', '--json'], {
      encoding: 'utf-8',
      env: { ...process.env, HOME: home, USERPROFILE: home },
      timeout: 60_000,
    })
    assert.equal(r.status, 1, `未初始化应退 1（契约里 2 是"命令没执行"，不是"缺前置"）；实际 ${r.status}`)
    const payload = JSON.parse(String(r.stdout).trim().split(String.fromCharCode(10)).filter(l => l.trim().startsWith('{')).pop() || '{}')
    assert.equal(payload.success, false)
    assert.equal(payload.code, 'NOT_INITIALIZED', '失败信封必须有 code，下游按它分支')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('bin 里每个失败信封（JSON.stringify 的 success:false 对象）都带 code', () => {
  // 2026-12-08 审核 P1-2：契约承诺"按 code 分支"，那就不能有只有 error 的失败信封。
  // 这条扫的是 CLI 真正会打到 stdout 的那些对象（内部返回结构不在此列）。
  const root = fileURLToPath(new URL('..', import.meta.url))
  const offenders: string[] = []
  const scan = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { scan(full); continue }
      if (!entry.name.endsWith('.ts')) continue
      const src = readFileSync(full, 'utf8')
      for (const m of src.matchAll(/JSON\.stringify\(\s*\{/g)) {
        const start = (m.index as number) + m[0].length - 1
        let depth = 0
        let j = start
        while (j < src.length) {
          if (src[j] === '{') depth += 1
          else if (src[j] === '}') {
            depth -= 1
            if (depth === 0) break
          }
          j += 1
        }
        const block = src.slice(start, j + 1)
        if (block.includes('success: false') && !block.includes('code')) {
          offenders.push(`${full.slice(root.length + 1)}:${src.slice(0, start).split(String.fromCharCode(10)).length}`)
        }
      }
    }
  }
  scan(join(root, 'bin'))
  assert.deepEqual(offenders, [], `这些失败信封没有 code：${offenders.join(', ')}`)
})
