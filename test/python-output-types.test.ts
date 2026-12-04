/**
 * 方向 2 的漂移守卫：高频的 Python 输出必须有 TS 类型，且调用点不得再用 `any`。
 *
 * 背景：`runPythonJson<T>` 是泛型，但调用点几乎都填 `any`——Python 改了字段名，TS 侧只会
 * 静默拿到 `undefined`。这条测试盯住"已经建了 interface 的那几处"，新加的先在这里登记。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
// 命令按域搬进 bin/commands/ 之后，只读单文件会漏掉搬家过去的解析点
import { binFiles, binSource } from './binSource.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

const TYPES = read('src/types/pythonOutputs.ts')
const TOOLS = read('src/services/assistantTools.ts')
const BIN = binSource()

test('输出类型文件里声明了这几个 interface', () => {
  for (const name of ['SearchMessagesResult', 'NtSessionsResult', 'NtMessagesResult',
                      'LedgerResult', 'AvatarResult', 'GraphResult']) {
    assert.match(TYPES, new RegExp(`export interface ${name}\\b`), `缺 ${name}`)
  }
})

test('search_messages 的调用不再用 any', () => {
  assert.ok(!TOOLS.includes("runPythonJson<any>('search_messages.py'"),
    'search_messages 仍在用 any：Python 改字段时 TS 不会报错')
  assert.ok(TOOLS.includes("runPythonJson<SearchMessagesResult>('search_messages.py'"),
    'search_messages 没有带 SearchMessagesResult')
})

test('CLI 里解析 JSON 的三处也带类型', () => {
  for (const [file, name] of [['wechat_ledger.py', 'LedgerResult'],
                              ['wechat_avatar.py', 'AvatarResult'],
                              ['graph_2d.py', 'GraphResult']]) {
    assert.ok(!BIN.includes(`runPythonCliJson<any>('${file}'`), `${file} 仍是 any`)
    assert.ok(BIN.includes(`runPythonCliJson<${name}>('${file}'`), `${file} 没带 ${name}`)
  }
})

test('route_cards / reply_debt / extract_todos 已开始带类型', () => {
  // route_cards 与 reply_debt 只有一处调用，所以要求"完全不许 any"；
  // extract_todos 还有别的调用点（list 无 --meta、mutation），只要求"这一处带上"。
  for (const [file, name] of [['route_cards.py', 'RouteCardsResult'],
                              ['reply_debt.py', 'ReplyDebtPreview'],
                              ['extract_todos.py', 'TodoListMeta']]) {
    assert.ok(TOOLS.includes(name), `${file} 没带 ${name}`)
  }
  for (const file of ['route_cards.py', 'reply_debt.py']) {
    assert.ok(!TOOLS.includes(`runPythonJson<any>('${file}'`), `${file} 仍是 any`)
  }
})

test('SearchMessagesResult 必须包含 hits 与 coverage', () => {
  // 字段改名时这条会红——正是"静默漂移"要拦的那一刻
  for (const field of ['hits:', 'coverage:', 'elapsedMs:']) {
    assert.ok(TYPES.includes(field), `SearchMessagesResult 缺 ${field}`)
  }
})

test('全仓不许再出现 `runPythonJson<any>` / `runPythonCliJson<any>`', () => {
  // 这是方向 2 已经清掉的形态；新加的一律要求先建 interface（或至少用 unknown 后收窄）。
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.ts')) files.push(full)
    }
  }
  walk(join(ROOT, 'src'))
  files.push(...binFiles())
  const bad = files.filter(f => /runPython(?:Json|CliJson)<any>/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(bad.map(f => f.replace(ROOT, '')), [], '这些文件又用 any 接 Python 输出')
})
