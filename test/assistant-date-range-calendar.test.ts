/**
 * 工单 A：自然日期与实际取数。
 *
 * 覆盖：
 *  - `calendarBounds` / `resolveSince` / `resolveUntil` 的本地日历运算（跨年、闰年、月末、夏令时）；
 *  - 明确滚动范围（7d / 12h / N天前）、显式 since/until 与"最近"保持原意；
 *  - 词法意图 `routeWithArgs` 对单一日历词/从某天起/两端区间/歧义说法的区分与实际命中的消息日；
 *  - `pagination.mayHaveMore` 透传到工具边界：达到上限/未知时不能宣称整段读完。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-date-calendar-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME

after(() => rmSync(HOME, { recursive: true, force: true }))

const {
  calendarBounds, resolveSince, resolveUntil, resolveTimeWindow,
} = await import('../src/utils/dateRange.js')
const { routeWithArgs } = await import('../src/services/assistantIntent.js')
const { buildReadMeta, paginationCompleteness } = await import('../src/services/readCoverage.js')
const { renderMessageReadNote, readMessagesView } = await import('../src/services/assistantToolBoundary.js')
const { chatService } = await import('../src/services/chatService.js')

const seconds = (date: Date) => Math.floor(date.getTime() / 1000)
const startOf = (y: number, m: number, d: number) => seconds(new Date(y, m - 1, d, 0, 0, 0, 0))
const endOf = (y: number, m: number, d: number) => seconds(new Date(y, m - 1, d, 23, 59, 59, 999))

// ---------------------------------------------------------------- calendarBounds

test('calendarBounds：自然周从周一起、首尾含当天，以本地日期为准', () => {
  const cases: Array<[string, Date, string, string]> = [
    ['今天', new Date(2026, 11, 29, 12), '2026-12-29', '2026-12-29'],
    ['昨天', new Date(2026, 11, 29, 0, 10), '2026-12-28', '2026-12-28'],
    ['前天', new Date(2026, 11, 29, 23, 59, 59), '2026-12-27', '2026-12-27'],
    ['大前天', new Date(2026, 11, 29, 12), '2026-12-26', '2026-12-26'],
    ['上周', new Date(2026, 11, 29, 12), '2026-12-21', '2026-12-27'],
    ['上周', new Date(2027, 0, 3, 12), '2026-12-21', '2026-12-27'],
    ['上周', new Date(2027, 0, 4, 0, 0), '2026-12-28', '2027-01-03'],
    ['上个月', new Date(2027, 0, 1, 9), '2026-12-01', '2026-12-31'],
    ['上月', new Date(2027, 0, 1, 9), '2026-12-01', '2026-12-31'],
    ['上个月', new Date(2024, 2, 31, 9), '2024-02-01', '2024-02-29'],
    ['上个月', new Date(2025, 2, 31, 9), '2025-02-01', '2025-02-28'],
    ['昨天', new Date(2024, 2, 1, 9), '2024-02-29', '2024-02-29'],
    ['昨天', new Date(2025, 2, 1, 9), '2025-02-28', '2025-02-28'],
  ]
  for (const [word, now, since, until] of cases) {
    const before = now.getTime()
    assert.deepEqual(calendarBounds(word, now), { since, until }, `${word} @ ${now.toLocaleString()}`)
    assert.equal(now.getTime(), before, 'calendarBounds 不得改动传入的 now')
  }
  // 非单一日历词不进入这一档
  for (const word of ['最近', '7d', '12h', '昨天到今天', '从昨天起', '', '上周三', '2026-12-31', '这周']) {
    assert.equal(calendarBounds(word), undefined, `「${word}」不该被当成单一日历词`)
  }
})

test('夏令时切换日按本地日历运算（子进程 TZ=America/Los_Angeles）', () => {
  const script = [
    "import assert from 'node:assert/strict'",
    'const { calendarBounds, resolveSince, resolveUntil } = await import(process.env.DATERANGE_URL)',
    "const sec = d => Math.floor(d.getTime() / 1000)",
    // 2026-03-08 是洛杉矶春季夏令时切换日（当天只有 23 小时）
    "const springNow = new Date(2026, 2, 9, 0, 30)",
    "assert.deepEqual(calendarBounds('昨天', springNow), { since: '2026-03-08', until: '2026-03-08' })",
    "assert.equal(resolveSince('昨天', springNow.getTime()), sec(new Date(2026, 2, 8, 0, 0, 0, 0)))",
    "assert.equal(resolveUntil('昨天', springNow.getTime()), sec(new Date(2026, 2, 8, 23, 59, 59, 999)))",
    // 不能让"昨天"落到 3 月 7 日（now - 24h 再取零点会错）
    "assert.notEqual(resolveSince('昨天', springNow.getTime()), sec(new Date(2026, 2, 7, 0, 0, 0, 0)))",
    // 3 天前同样按日历日往回数（清晨时刻用 24h 相减会偏到 3 月 5 日）
    "assert.equal(resolveSince('3d', springNow.getTime()), sec(new Date(2026, 2, 6, 0, 0, 0, 0)))",
    // 跨过切换日的上周仍是周一至周日
    "assert.deepEqual(calendarBounds('上周', new Date(2026, 2, 11, 12)), { since: '2026-03-02', until: '2026-03-08' })",
    // 2026-11-01 秋季回拨，昨天仍是 10-31
    "assert.deepEqual(calendarBounds('昨天', new Date(2026, 10, 1, 23, 30)), { since: '2026-10-31', until: '2026-10-31' })",
    "assert.equal(resolveSince('昨天', new Date(2026, 10, 1, 23, 30).getTime()), sec(new Date(2026, 9, 31, 0, 0, 0, 0)))",
    "console.log('DST_OK')",
  ].join('\n')
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      TZ: 'America/Los_Angeles',
      DATERANGE_URL: pathToFileURL(join(process.cwd(), 'src/utils/dateRange.ts')).href,
    },
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /DST_OK/)
})

// ---------------------------------------------------------------- resolveSince/Until/Window

test('resolveSince/resolveUntil：单日与自然周月成对，upper 含当天', () => {
  const now = new Date(2026, 11, 29, 12).getTime()
  assert.equal(resolveSince('昨天', now), startOf(2026, 12, 28))
  assert.equal(resolveUntil('昨天', now), endOf(2026, 12, 28))
  assert.equal(resolveSince('昨天下午', now), startOf(2026, 12, 28))
  assert.equal(resolveUntil('昨天下午', now), endOf(2026, 12, 28))
  assert.equal(resolveSince('上周', now), startOf(2026, 12, 21))
  assert.equal(resolveUntil('上周', now), endOf(2026, 12, 27))
  assert.equal(resolveSince('上月', now), startOf(2026, 11, 1))
  assert.equal(resolveUntil('上月', now), endOf(2026, 11, 30))
})

test('明确滚动范围、显式日期与"最近"保持原意', () => {
  const now = new Date(2026, 11, 29, 12).getTime()
  // 7d / 12h / N天前 仍是滚动窗口（7d 从 7 天前零点起，仍开放上界）
  const rolling = resolveTimeWindow('7d', undefined, now)
  assert.equal(rolling.ok, true)
  assert.equal(rolling.ok && rolling.from, startOf(2026, 12, 22))
  assert.equal(rolling.ok && rolling.to, undefined)
  const hourly = resolveTimeWindow('12h', undefined, now)
  assert.equal(hourly.ok && hourly.from, Math.floor((now - 12 * 3_600_000) / 1000))
  assert.equal(resolveSince('3d', now), startOf(2026, 12, 26))
  assert.equal(resolveSince('5天前', now), startOf(2026, 12, 24))
  // 显式 since/until 仍是本地零点/含当天
  const explicit = resolveTimeWindow('2026-12-01', '2026-12-15', now)
  assert.equal(explicit.ok && explicit.from, startOf(2026, 12, 1))
  assert.equal(explicit.ok && explicit.to, endOf(2026, 12, 15))
  // "最近"当没给窗口，不报错
  const vague = resolveTimeWindow('最近', undefined, now)
  assert.equal(vague.ok, true)
  assert.equal(vague.ok && vague.from, undefined)
  assert.equal(vague.ok && vague.to, undefined)
  // "从昨日到现在"：只给下界（昨天零点），上界开放
  const fromYesterday = resolveTimeWindow('昨日', undefined, now)
  assert.equal(fromYesterday.ok && fromYesterday.from, startOf(2026, 12, 28))
  assert.equal(fromYesterday.ok && fromYesterday.to, undefined)
  // 单日显式 until 也接受自然日历词
  const singleDay = resolveTimeWindow('昨天', '昨天', now)
  assert.equal(singleDay.ok && singleDay.from, startOf(2026, 12, 28))
  assert.equal(singleDay.ok && singleDay.to, endOf(2026, 12, 28))
})

// ---------------------------------------------------------------- intent extraction

const at10 = (y: number, m: number, d: number) => seconds(new Date(y, m - 1, d, 10))
const SAMPLE_ROWS = [
  ['11-30', at10(2026, 11, 30)],
  ['12-01', at10(2026, 12, 1)],
  ['12-20', at10(2026, 12, 20)],
  ['12-21', at10(2026, 12, 21)],
  ['12-26', at10(2026, 12, 26)],
  ['12-27', at10(2026, 12, 27)],
  ['12-28', at10(2026, 12, 28)],
  ['12-29', at10(2026, 12, 29)],
] as Array<[string, number]>

function queriedLabels(since: unknown, until: unknown): string[] {
  const window = resolveTimeWindow(since, until)
  assert.equal(window.ok, true, `时间窗应当可解析：since=${String(since)} until=${String(until)}`)
  if (!window.ok) return []
  return SAMPLE_ROWS
    .filter(([, createTime]) =>
      (window.from === undefined || createTime >= window.from)
      && (window.to === undefined || createTime <= window.to))
    .map(([label]) => label)
}

test('词法日期对：今天/昨天/前天/大前天/上周/上个月给出明确起止，实际只命中对应日历日', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 29, 12).getTime() })
  const cases: Array<[string, string, string[]]> = [
    ['今天', '2026-12-29', ['12-29']],
    ['昨天', '2026-12-28', ['12-28']],
    ['前天', '2026-12-27', ['12-27']],
    ['大前天', '2026-12-26', ['12-26']],
    ['上周', '2026-12-27', ['12-21', '12-26', '12-27']],
    ['上个月', '2026-11-30', ['11-30']],
  ]
  for (const [word, expectedUntil, expectedDays] of cases) {
    const hit = routeWithArgs(`联系人A${word}跟我说了什么？`)
    assert.ok(hit, `${word} 应当命中词法抽参数`)
    assert.equal(hit!.capability.tool, 'get_messages')
    assert.equal(hit!.capability.args.contact, '联系人A')
    assert.equal(hit!.capability.args.since, word, '保留 since 原词约定')
    assert.equal(hit!.capability.args.until, expectedUntil, `${word} 必须同时限定上界`)
    assert.deepEqual(queriedLabels(hit!.capability.args.since, hit!.capability.args.until), expectedDays,
      `${word} 实际查询到的消息日`)
  }
})

test('词法范围：从昨天起/从昨日到现在只给下界；昨天到今天两端限定；歧义交回循环', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 29, 12).getTime() })
  const fromOnly = routeWithArgs('联系人A从昨天起跟我说了什么？')
  assert.equal(fromOnly?.capability.args.contact, '联系人A')
  assert.equal(fromOnly?.capability.args.since, '昨天')
  assert.equal('until' in fromOnly!.capability.args, false, '从昨天起不能加上界')
  assert.deepEqual(queriedLabels(fromOnly!.capability.args.since, fromOnly!.capability.args.until),
    ['12-28', '12-29'])

  const fromYesterdayToNow = routeWithArgs('联系人A从昨日到现在跟我说了什么？')
  assert.equal(fromYesterdayToNow?.capability.args.contact, '联系人A')
  assert.equal(fromYesterdayToNow?.capability.args.since, '昨日')
  assert.equal('until' in fromYesterdayToNow!.capability.args, false)
  assert.deepEqual(
    queriedLabels(fromYesterdayToNow!.capability.args.since, fromYesterdayToNow!.capability.args.until),
    ['12-28', '12-29'])

  const twoBounds = routeWithArgs('联系人A昨天到今天跟我说了什么？')
  assert.equal(twoBounds?.capability.args.contact, '联系人A')
  assert.equal(twoBounds?.capability.args.since, '昨天')
  assert.equal(twoBounds?.capability.args.until, '2026-12-29')
  assert.deepEqual(queriedLabels(twoBounds!.capability.args.since, twoBounds!.capability.args.until),
    ['12-28', '12-29'])

  // 多段/配不出两端的范围不猜，交回已有循环
  assert.equal(routeWithArgs('联系人A昨天和前天跟我说了什么？'), null)
  assert.equal(routeWithArgs('联系人A昨天到31号跟我说了什么？'), null)
})

test('词法兼容：时段修饰、具体日期与原有滚动词保持原路径', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 29, 12).getTime() })
  const afternoon = routeWithArgs('联系人A昨天下午跟我说了什么？')
  assert.equal(afternoon?.capability.args.contact, '联系人A')
  assert.equal(afternoon?.capability.args.since, '昨天')
  assert.equal(afternoon?.capability.args.until, '2026-12-28')

  // 上周三不是"上一整周"的单一日历词：不给整周上界，保留原有的宽下界路径
  const wednesday = routeWithArgs('联系人A上周三跟我说了什么？')
  assert.equal(wednesday?.capability.args.contact, '联系人A')
  assert.equal(wednesday?.capability.args.since, '上周')
  assert.equal('until' in wednesday!.capability.args, false)

  const rolling = routeWithArgs('联系人A3天前跟我说了什么？')
  assert.equal(rolling?.capability.args.contact, '联系人A')
  assert.equal(rolling?.capability.args.since, '3d')
  assert.equal('until' in rolling!.capability.args, false)

  const week = routeWithArgs('联系人A这周跟我说了什么？')
  assert.equal(week?.capability.args.since, '这周')
  assert.equal('until' in week!.capability.args, false)
  assert.equal(routeWithArgs('联系人A最近跟我说了什么？')?.capability.args.since, '最近')
})

// ---------------------------------------------------------------- pagination / coverage boundary

const okShards = {
  scanned: 1, opened: 1, failed: 0,
  items: [{ name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null }],
}
const failedShards = {
  scanned: 2, opened: 2, failed: 0,
  items: [
    { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 2, reason: null },
    { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: 'READ_FAILED' },
  ],
}

test('分页完整性独立于分片覆盖：mayHaveMore 语义与 meta 保留', () => {
  const limited = buildReadMeta({
    shards: okShards,
    pagination: { limit: 20, offset: 0, returned: 20, mayHaveMore: true },
  })
  assert.equal(limited.coverage, 'complete', '分片可读仍是 complete，分页限制不冒充分片损坏')
  assert.equal(limited.pagination?.mayHaveMore, true)
  assert.equal(paginationCompleteness(limited), 'limited')

  const done = buildReadMeta({
    shards: okShards,
    pagination: { limit: 20, offset: 0, returned: 3, mayHaveMore: false },
  })
  assert.equal(paginationCompleteness(done), 'complete')
  assert.equal(paginationCompleteness(buildReadMeta({ shards: okShards })), 'unknown',
    '没拿到分页信息不能当作读完')
})

test('renderMessageReadNote：达到上限/分页未知都不能宣称整段读完', () => {
  // 完整 + 明确读完 + 有消息：不制造噪声
  const done = buildReadMeta({
    shards: okShards,
    pagination: { limit: 20, offset: 0, returned: 3, mayHaveMore: false },
  })
  assert.equal(renderMessageReadNote(done, { empty: false }), '')
  // 完整 + 明确读完 + 零消息：才允许说"确实没有"
  assert.match(renderMessageReadNote(done, { empty: true }), /覆盖完整：分片 1\/1 可读.*确实没有/)

  // 达到 limit：即使分片覆盖完整也必须说明只读了前 N 条
  const limited = buildReadMeta({
    shards: okShards,
    pagination: { limit: 20, offset: 0, returned: 20, mayHaveMore: true },
  })
  const limitedNote = renderMessageReadNote(limited, { empty: false })
  assert.match(limitedNote, /只读了前 20 条/)
  assert.match(limitedNote, /可能还有更多/)
  assert.match(limitedNote, /不能据此断言全部/)
  assert.match(limitedNote, /不存在/)
  assert.doesNotMatch(limitedNote, /确实没有/)

  // 分页信息缺失（未知）：有消息也不能宣称读完
  const unknown = buildReadMeta({ shards: okShards })
  const unknownNote = renderMessageReadNote(unknown, { empty: false })
  assert.match(unknownNote, /没有拿到分页信息|无法确认/)
  assert.match(unknownNote, /不能据此断言全部/)

  // 覆盖不完整 + 达到上限：两件事实都在
  const partialLimited = buildReadMeta({
    shards: failedShards,
    pagination: { limit: 20, offset: 0, returned: 20, mayHaveMore: true },
  })
  const partialNote = renderMessageReadNote(partialLimited, { empty: false })
  assert.match(partialNote, /覆盖不完整/)
  assert.match(partialNote, /以上只来自可读部分/)
  assert.match(partialNote, /只读了前 20 条/)
})

test('readMessagesView 透传 pagination.mayHaveMore 并给出可做回执的字段', async () => {
  const svc = chatService as any
  const original = svc.getMessagesInRangeDetailed
  const sample = [
    { localId: 1, localType: 1, createTime: at10(2026, 12, 28), isSend: false, content: '样本一' },
    { localId: 2, localType: 1, createTime: at10(2026, 12, 29), isSend: false, content: '样本二' },
  ]
  try {
    svc.getMessagesInRangeDetailed = async () => ({
      messages: sample,
      shards: okShards,
      pagination: { limit: 2, offset: 0, returned: 2, mayHaveMore: true },
    })
    const hit = await readMessagesView('甲', 'wxid_synthetic', 2, true, 1, 2, '窗口')
    assert.equal(hit.state, 'hit')
    assert.equal(hit.coverage, 'complete')
    assert.equal(hit.mayHaveMore, true)
    assert.equal(hit.meta.pagination?.mayHaveMore, true)
    assert.equal(hit.messages?.length, 2)
    assert.match(hit.coverageNote ?? '', /只读了前 2 条/)
    assert.match(hit.coverageNote ?? '', /可能还有更多/)

    svc.getMessagesInRangeDetailed = async () => ({
      messages: [],
      shards: okShards,
      pagination: { limit: 2, offset: 0, returned: 0, mayHaveMore: false },
    })
    const miss = await readMessagesView('甲', 'wxid_synthetic', 2, true, 1, 2, '窗口')
    assert.equal(miss.state, 'miss')
    assert.equal(miss.coverage, 'complete')
    assert.equal(miss.mayHaveMore, false)
    assert.match(miss.error ?? '', /没有「甲」的消息/)

    svc.getMessagesInRangeDetailed = async () => ({
      messages: [],
      shards: okShards,
      failure: { code: 'query-failed', message: '模拟读取失败', next: 'weflow-cli check --deep --json' },
      pagination: { limit: 2, offset: 0, returned: 0, mayHaveMore: false },
    })
    const failed = await readMessagesView('甲', 'wxid_synthetic', 2, true, 1, 2, '窗口')
    assert.equal(failed.state, 'failed')
    assert.equal(failed.coverage, 'partial')
    assert.ok(failed.failure, '失败原因要交给调用级回执')
    assert.match(failed.error ?? '', /读取失败/)

    // 详细读没有 pagination（旧桩/旧后端）：mayHaveMore 未知，不宣称整段读完
    svc.getMessagesInRangeDetailed = async () => ({ messages: sample, shards: okShards })
    const unknown = await readMessagesView('甲', 'wxid_synthetic', 20, true, 1, 2, '窗口')
    assert.equal(unknown.state, 'hit')
    assert.equal(unknown.coverage, 'complete')
    assert.equal(unknown.mayHaveMore, undefined)
    assert.match(unknown.coverageNote ?? '', /没有拿到分页信息|无法确认/)
  } finally {
    if (original === undefined) delete svc.getMessagesInRangeDetailed
    else svc.getMessagesInRangeDetailed = original
  }
})

test('readMessagesView：旧数组接口达到 limit 也合成 mayHaveMore，范围读未满保持未知', async () => {
  const svc = chatService as any
  const originalDetailed = svc.getMessagesInRangeDetailed
  const originalRange = svc.getMessagesInRange
  const sample = [
    { localId: 1, localType: 1, createTime: at10(2026, 12, 28), isSend: false, content: '样本一' },
    { localId: 2, localType: 1, createTime: at10(2026, 12, 29), isSend: false, content: '样本二' },
  ]
  try {
    svc.getMessagesInRangeDetailed = undefined
    svc.getMessagesInRange = async () => sample
    const reached = await readMessagesView('甲', 'wxid_synthetic', 2, true, 1, 2, '窗口')
    assert.equal(reached.state, 'hit')
    assert.equal(reached.coverage, 'unverified', '旧接口拿不到分片报告')
    assert.equal(reached.mayHaveMore, true, '返回条数达到 limit 即可确定可能还有')
    assert.match(reached.coverageNote ?? '', /只读了前 2 条/)
    assert.match(reached.coverageNote ?? '', /覆盖未确认/)

    svc.getMessagesInRange = async () => sample.slice(0, 1)
    const short = await readMessagesView('甲', 'wxid_synthetic', 5, true, 1, 2, '窗口')
    assert.equal(short.state, 'hit')
    assert.equal(short.mayHaveMore, undefined, '范围读未达上限时结束原因未知，不冒充读完')
    assert.equal(short.coverage, 'unverified')
  } finally {
    if (originalDetailed === undefined) delete svc.getMessagesInRangeDetailed
    else svc.getMessagesInRangeDetailed = originalDetailed
    svc.getMessagesInRange = originalRange
  }
})
