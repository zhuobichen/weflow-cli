/**
 * C6：`sync run` 人读标题必须和明细、退出状态一致。
 *
 * 直接测纯函数 `syncRunOutcome`（bin/commands/sync.ts）：不读库、不写状态文件。
 * 覆盖：本次完整成功；本次读完但累计有历史 pending（unverified / partial）；
 * 本次 partial；读取失败；以及符号/标签/颜色/指引之间的一致性。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { syncRunOutcome } from '../bin/commands/sync.js'

const base = {
  success: true,
  partial: false,
  coverage: 'complete',
  cumulativeCoverage: 'complete',
  pendingCoverage: null,
  recordsReturned: 12,
  recordsRead: 12,
  recordsDeduplicated: 0,
  warnings: [],
}

test('完整成功：绿色 ✓ 同步完成，无尾巴', () => {
  const out = syncRunOutcome({ ...base })
  assert.equal(out.kind, 'complete')
  assert.equal(out.mark, '✓')
  assert.equal(out.label, '同步完成')
  assert.equal(out.tone, 'green')
  assert.equal(out.line, '✓ 同步完成 · 12/12 条（去重 0）')
  assert.equal(out.note, undefined)
  assert.doesNotMatch(out.line, /部分|待确认|失败|不完整/)
})

test('本次已读完但历史有 pending（累计 unverified）：标题不再说同步完成', () => {
  const out = syncRunOutcome({
    ...base,
    cumulativeCoverage: 'unverified',
    pendingCoverage: { coverage: 'unverified' },
    warnings: ['pending-coverage'],
  })
  assert.equal(out.kind, 'pending')
  assert.equal(out.mark, '!', '累计 unverified 的符号是 !，不能是 ✓')
  assert.equal(out.tone, 'yellow')
  assert.equal(out.label, '本次已处理，累计覆盖待确认')
  assert.equal(out.line, '! 本次已处理，累计覆盖待确认 · 12/12 条（去重 0）')
  assert.doesNotMatch(out.line, /同步完成/)
  assert.match(out.line, /待确认/)
  // 已有 sync status 指引只出现一次，且不新增自动重放。
  assert.ok(out.note)
  assert.equal((out.note!.match(/sync status/g) || []).length, 1)
  assert.match(out.note!, /按原 --since（或 --full）/)
  assert.doesNotMatch(out.note!, /自动重放/)
})

test('本次已读完但历史 pending 是 partial：✗ + 累计仍不完整', () => {
  const out = syncRunOutcome({
    ...base,
    cumulativeCoverage: 'partial',
    pendingCoverage: { coverage: 'partial' },
    warnings: ['pending-coverage'],
  })
  assert.equal(out.kind, 'pending')
  assert.equal(out.mark, '✗', '累计 partial 的符号是 ✗')
  assert.equal(out.tone, 'yellow')
  assert.equal(out.label, '本次已处理，累计覆盖仍不完整')
  assert.equal(out.line, '✗ 本次已处理，累计覆盖仍不完整 · 12/12 条（去重 0）')
  assert.doesNotMatch(out.line, /同步完成|待确认/)
  assert.match(out.line, /仍不完整/)
  assert.equal((out.note!.match(/sync status/g) || []).length, 1)
})

test('本次 partial：黄色 ✗ 部分完成，明确未推进成功时间、不宣称成功', () => {
  const out = syncRunOutcome({
    ...base,
    success: false,
    code: 'SYNC_PARTIAL',
    partial: true,
    coverage: 'partial',
    cumulativeCoverage: 'partial',
    pendingCoverage: { coverage: 'partial' },
    warnings: ['pending-coverage'],
  })
  assert.equal(out.kind, 'partial')
  assert.equal(out.mark, '✗')
  assert.equal(out.tone, 'yellow')
  assert.equal(out.label, '同步部分完成')
  assert.equal(out.line, '✗ 同步部分完成 · 12/12 条（去重 0）')
  assert.doesNotMatch(out.line, /同步完成/)
  assert.match(out.line, /部分完成/)
  assert.ok(out.note)
  assert.match(out.note!, /未推进成功时间/)
  assert.match(out.note!, /sync status/)
  assert.doesNotMatch(out.note!, /自动/)
})

test('读取失败：红色 ✗，不宣称完成，保留 failure.next，不给重放/完成指引', () => {
  const out = syncRunOutcome({
    ...base,
    success: false,
    code: 'SYNC_READ_FAILED',
    coverage: 'unverified',
    cumulativeCoverage: 'unverified',
    pendingCoverage: null,
    recordsReturned: 0,
    recordsRead: 0,
    recordsDeduplicated: 0,
    failure: { message: '分片读取失败', next: 'weflow-cli check --deep --json' },
    warnings: ['read-failed'],
  })
  assert.equal(out.kind, 'failed')
  assert.equal(out.mark, '✗')
  assert.equal(out.label, '同步读取失败')
  assert.equal(out.tone, 'red')
  assert.equal(out.line, '✗ 同步读取失败，本次未更新检查点与成功时间（分片读取失败）')
  assert.match(out.line!, /本次未更新检查点与成功时间/)
  assert.doesNotMatch(out.line, /同步完成|部分完成/)
  assert.equal(out.note, '下一步：weflow-cli check --deep --json')
  assert.doesNotMatch(out.note!, /sync status|重放|--since|--full/)
})

test('读取失败但历史上曾有 pending：仍按失败处理，不显示成功标题', () => {
  const out = syncRunOutcome({
    ...base,
    success: false,
    code: 'SYNC_READ_FAILED',
    coverage: 'unverified',
    cumulativeCoverage: 'unverified',
    pendingCoverage: { coverage: 'unverified' },
    recordsReturned: 0,
    recordsRead: 0,
    recordsDeduplicated: 0,
    failure: { message: '', next: '' },
  })
  assert.equal(out.kind, 'failed')
  assert.equal(out.tone, 'red')
  assert.equal(out.mark, '✗')
  assert.match(out.line, /（读取失败）/)
  assert.doesNotMatch(out.line, /同步完成/)
  assert.equal(out.note, undefined, '没有 next 时不留空指引')
})

test('符号、标签、颜色与明细一致（含不一致输入的保守降级）', () => {
  const cases = [
    { ...base },
    { ...base, cumulativeCoverage: 'unverified', pendingCoverage: { coverage: 'unverified' } },
    { ...base, cumulativeCoverage: 'partial', pendingCoverage: { coverage: 'partial' } },
    { ...base, success: false, code: 'SYNC_PARTIAL', partial: true, coverage: 'partial', cumulativeCoverage: 'partial', pendingCoverage: { coverage: 'partial' } },
    { ...base, success: false, code: 'SYNC_READ_FAILED', failure: { message: 'x', next: 'y' } },
    // 不一致输入：pending 存在却声称累计 complete —— 不能出现 ✓ 配“待确认”。
    { ...base, cumulativeCoverage: 'complete', pendingCoverage: { coverage: 'unverified' } },
    { ...base, cumulativeCoverage: 'complete', pendingCoverage: { coverage: 'partial' } },
    // 不一致输入：partial 却声称累计 complete —— 不能出现 ✓ 配“部分完成”。
    { ...base, success: false, code: 'SYNC_PARTIAL', partial: true, coverage: 'partial', cumulativeCoverage: 'complete', pendingCoverage: null },
  ]
  for (const input of cases) {
    const snapshot = JSON.stringify(input)
    const out = syncRunOutcome(input as any)
    assert.equal(JSON.stringify(input), snapshot, '纯函数不得改写传入结果')
    assert.ok(out.line.startsWith(`${out.mark} `), `标题行必须以符号开头: ${out.line}`)
    assert.ok(out.line.includes(out.label), `标题行必须含标签: ${out.line}`)
    if (out.kind !== 'failed') {
      assert.ok(out.line.includes(`${input.recordsReturned}/${input.recordsRead} 条（去重 ${input.recordsDeduplicated}）`), '标题保留条数明细')
    }
    if (out.tone === 'green') {
      assert.deepEqual([out.kind, out.mark, out.label], ['complete', '✓', '同步完成'])
      assert.equal(out.note, undefined)
    } else if (out.tone === 'red') {
      assert.equal(out.kind, 'failed')
      assert.equal(out.mark, '✗')
      assert.match(out.label, /失败|未成功/)
    } else {
      assert.equal(out.tone, 'yellow')
      assert.ok(['pending', 'partial'].includes(out.kind))
      assert.ok(out.note)
    }
    if (out.kind === 'complete') assert.equal(input.success === false || input.partial === true || !!input.pendingCoverage || (input.cumulativeCoverage && input.cumulativeCoverage !== 'complete'), false)
    if (out.kind === 'partial') assert.doesNotMatch(out.line, /同步完成/)
    if (out.kind === 'pending') assert.doesNotMatch(out.line, /同步完成/)
  }
})

test('完整成功没有额外指引；待确认/部分完成不重复 sync status 指引', () => {
  assert.equal(syncRunOutcome({ ...base }).note, undefined)
  const pending = syncRunOutcome({ ...base, cumulativeCoverage: 'unverified', pendingCoverage: { coverage: 'unverified' } })
  const partial = syncRunOutcome({ ...base, success: false, partial: true, coverage: 'partial', cumulativeCoverage: 'partial', pendingCoverage: { coverage: 'partial' } })
  for (const out of [pending, partial]) {
    assert.equal((out.note!.match(/sync status/g) || []).length, 1)
    assert.equal((out.note!.match(/下一步/g) || []).length, 0)
  }
})
