/**
 * C1/C2/C4（weflow-output-handoff）：条件式"下一步"提示的纯逻辑与接线。
 *
 * 只生成终端文案：TTY 且非 JSON、非流式、没有已有 meta.next 时才出现；
 * 参数只来自白名单数字与安全书籍 ID，绝不拼查询词/正文/路径。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { canSuggest, pageHint, windowHint, bookId, bookHint } from '../bin/nextHints.js'
import { binSource } from './binSource.js'

const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const tty = { tty: true, json: false }

test('canSuggest：只有交互 JSON 关闭、非流式、且没有已有 meta.next 才允许', () => {
  assert.equal(canSuggest(tty), true)
  assert.equal(canSuggest({ tty: false, json: false }), false, '管道/重定向不加导航')
  assert.equal(canSuggest({ tty: true, json: true }), false, 'JSON 模式不加尾注')
  assert.equal(canSuggest({ tty: true, json: false, streaming: true }), false, 'watch 流式不加提示')
  assert.equal(canSuggest({ tty: true, json: false, existingHint: true }), false, '已有 meta.next 不重复')
  assert.equal(canSuggest({ tty: true, json: false, existingHint: false }), true)
})

const page = (over: Partial<{ limit: number; offset: number; returned: number; mayHaveMore: boolean }> = {}) => ({
  coverage: 'complete',
  pagination: { limit: 20, offset: 40, returned: 20, mayHaveMore: true, ...over },
})

test('C1 分页：偏移 40 返回 20 条且可能还有 → 提示下一个偏移 60', () => {
  const hint = pageHint(tty, page())
  assert.match(hint!, /--offset 设为 60/)
  assert.match(hint!, /保留会话、时间范围和条数/)
})

test('C1 分页：complete+末页 / partial+满页 / 偏移超界 / 覆盖警告 → 不提示', () => {
  assert.equal(pageHint(tty, page({ mayHaveMore: false })), undefined, 'complete 末页')
  assert.equal(pageHint(tty, { ...page(), coverage: 'partial' }), undefined, '覆盖不足只保留诊断')
  assert.equal(pageHint(tty, { ...page(), coverage: 'unverified' }), undefined)
  assert.equal(pageHint(tty, page({ returned: 0 })), undefined, '零条不死循环')
  assert.equal(pageHint(tty, page({ returned: 0, offset: 1000 })), undefined, '偏移超界')
  assert.equal(pageHint(tty, page({ limit: 0, returned: 20 })), undefined, '非法参数')
  assert.equal(pageHint(tty, page({ limit: 20, offset: 0, returned: 20, mayHaveMore: true }), true), undefined, '失败分支不提示')
  assert.equal(pageHint({ tty: false, json: false }, page()), undefined)
  assert.equal(pageHint({ tty: true, json: true }, page()), undefined)
  assert.equal(pageHint({ tty: true, json: false, existingHint: true }, page()), undefined)
})

test('C1 分页：超过可建议上限时退回缩小时间范围，不给出巨大偏移', () => {
  const hint = pageHint(tty, page({ offset: 999_990, returned: 20, limit: 20 }))
  assert.match(hint!, /缩小原命令的时间范围/)
  assert.doesNotMatch(hint!, /--offset/)
})

const cov = (over: Partial<{ sessionsScanned: number; sessionsMatched: number; sessionsLimitReached: boolean; limitReached: boolean }> = {}) => ({
  sessionsScanned: 200, sessionsMatched: 35, sessionsLimitReached: false, limitReached: false, ...over,
})

test('C2 新消息：仅会话上限 / 仅消息上限 / 两项都有 / 无上限', () => {
  const onlySessions = windowHint(tty, cov({ sessionsLimitReached: true }), 200, 50)
  assert.match(onlySessions!, /--sessions 设为 400/)
  assert.doesNotMatch(onlySessions!, /--limit/)
  const onlyLimit = windowHint(tty, cov({ limitReached: true }), 200, 50)
  assert.match(onlyLimit!, /--limit 设为 100/)
  assert.match(onlyLimit!, /可能重叠/, '重查不承诺无重叠续传')
  assert.doesNotMatch(onlyLimit!, /--sessions/)
  const both = windowHint(tty, cov({ sessionsLimitReached: true, limitReached: true }), 200, 50)
  assert.match(both!, /--sessions 设为 400/, '两项都有时只选扫描范围优先')
  assert.doesNotMatch(both!, /--limit/)
  assert.equal(windowHint(tty, cov(), 200, 50), undefined, '无上限不提示')
})

test('C2 新消息：不超过 500 条 / 1000 会话；到达硬上限时改建议缩小范围或指定会话', () => {
  assert.match(windowHint(tty, cov({ sessionsLimitReached: true }), 800, 50)!, /--sessions 设为 1000/)
  const atSessionMax = windowHint(tty, cov({ sessionsLimitReached: true }), 1000, 50)!
  assert.match(atSessionMax, /--talker/)
  assert.doesNotMatch(atSessionMax, /--sessions 设为 2000/)
  assert.match(windowHint(tty, cov({ limitReached: true }), 200, 400)!, /--limit 设为 500/)
  const atLimitMax = windowHint(tty, cov({ limitReached: true }), 200, 500)!
  assert.match(atLimitMax, /--talker|缩小时间窗口/)
  assert.doesNotMatch(atLimitMax, /--limit 设为 1000/)
  // 非 TTY / JSON / watch 流式 / 非法输入
  assert.equal(windowHint({ tty: false, json: false }, cov({ limitReached: true }), 200, 50), undefined)
  assert.equal(windowHint({ tty: true, json: false, streaming: true }, cov({ limitReached: true }), 200, 50), undefined)
  assert.equal(windowHint(tty, cov({ limitReached: true }), 0, 50), undefined)
  assert.equal(windowHint(tty, cov({ limitReached: true }), 200, 0), undefined)
})

test('C4 书籍 ID：只接受单段字母数字/下划线/连字符，排除 wxid_ 与命令字符', () => {
  assert.equal(bookId('B7'), 'B7')
  assert.equal(bookId('book_123-x'), 'book_123-x')
  assert.equal(bookId(12345), '12345')
  for (const bad of ['', 'B 7', 'B7\nrm -rf', 'B7;whoami', '$(id)', '`id`', 'wxid_abc123', 'a'.repeat(65), -1, null, undefined, {}]) {
    assert.equal(bookId(bad), undefined, `非法 ID 不应进入命令：${JSON.stringify(bad)}`)
  }
})

test('C4 下一步：0 条不给；单条安全 ID 给可复制详情命令并标联网；多条不替用户选；非法 ID 不给命令', () => {
  assert.equal(bookHint(tty, []), undefined, '0 条不给建议')
  const one = bookHint(tty, [{ bookId: 'B7' }])!
  assert.match(one, /weflow-cli weread book B7/)
  assert.match(one, /需联网/)
  const multi = bookHint(tty, [{ bookId: 'B7' }, { bookId: 'B8' }])!
  assert.match(multi, /选一本书/)
  assert.doesNotMatch(multi, /weread book B7|weread book B8/, '多条不替用户选')
  assert.equal(bookHint(tty, [{ bookId: 'B7;rm -rf' }]), undefined, '非法 ID 不进入命令')
  assert.equal(bookHint(tty, [{ bookId: 'wxid_abc' }]), undefined, '账号标识不当书籍 ID')
  assert.equal(bookHint({ tty: true, json: true }, [{ bookId: 'B7' }]), undefined, 'JSON 不加提示')
  assert.equal(bookHint({ tty: false, json: false }, [{ bookId: 'B7' }]), undefined, '管道不加提示')
})

test('接线：messages/weflow-cli 使用这些 helper；管道/JSON 分支不打印下一步', () => {
  const messages = read('bin/commands/messages.ts')
  assert.match(messages, /pageHint\(\{ tty: !!process\.stdout\.isTTY, json: !!opts\.json, existingHint: !!meta\.next \}, meta\)/)
  assert.match(messages, /windowHint\(view, cov, sessionsLimit, limit\)/)
  assert.match(messages, /streaming: !!opts\.watch/)
  const cli = binSource()
  assert.match(cli, /import \{ bookId, bookHint \} from '\.\.\/nextHints\.js'/)
  assert.match(cli, /process\.stdout\.isTTY \? bookId\(b\.bookId\) : undefined/)
  assert.match(cli, /bookHint\(\{ tty: !!process\.stdout\.isTTY, json: !!opts\.json \}, d\.books \|\| \[\]\)/)
})
