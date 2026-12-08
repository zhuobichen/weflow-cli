/**
 * 时间窗参数的**放行/报错边界**（2026-12-08 审核纠正过一次）。
 *
 * 背景：我在实机测试里看到模型给 `get_messages` 传了 `since=最近`，就把它当成「接受但不生效」
 * 改成了报错。审核指出这是**回归**：`dateRange.ts` 里 `VAGUE_RECENT`（最近/近期/这几天…）
 * 是被**故意**当"没给窗口"的 —— 2026-11-20 的事故（用户说"最近"，助手回"请给个具体时间范围"）
 * 之后定下的行为，`test/date-range.test.ts` 还钉着它。
 *
 * 所以边界是两层：
 * - 模糊词 → 当没给（默认最近 N 条），**不报错**；
 * - 真正看不懂的（会走进 `parseLocalDateOrIso` 抛错的，如「随便」「上周三」）→ 报"时间看不懂"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-timewindow-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME

const { executeTool } = await import('../src/services/assistantTools.js')
const { resolveTimeWindow } = await import('../src/utils/dateRange.js')
const ctx = { userId: 'x', memory: null } as any

test('模糊词（最近/近期/这几天）当"没给窗口"放行，不报错', () => {
  for (const vague of ['最近', '近期', '这几天', '这两天', '前阵子', '最近一段']) {
    const w = resolveTimeWindow(vague, undefined)
    assert.equal(w.ok, true, `${vague} 不该被拦：它是"没给窗口"，不是"看不懂"`)
    assert.equal(w.ok && w.from, undefined, `${vague} 不该落成具体时间`)
  }
})

test('真正看不懂的写法才报错，并把收到的原样回显', () => {
  for (const bad of ['随便', '上周三']) {
    const w = resolveTimeWindow(bad, undefined)
    assert.equal(w.ok, false, `${bad} 应当报"时间看不懂"`)
    assert.ok(w.ok === false && w.message.includes(JSON.stringify(bad)),
      `要把收到的原样回显，实际：${w.ok === false ? w.message : ''}`)
  }
})

test('合法写法都放行：3d / 昨天 / 具体日期 / 空', () => {
  for (const good of ['3d', '2w', '12h', '昨天', '2026-12-01', '']) {
    const w = resolveTimeWindow(good, undefined)
    assert.equal(w.ok, true, `${good} 应当放行`)
  }
})

test('工具层同样遵守这条边界：模糊词不报错、非法写法报错', async () => {
  const vague = String(await executeTool('get_messages', { contact: '甲', since: '最近' }, ctx))
  assert.doesNotMatch(vague, /时间看不懂/, `模糊词不该被拦，实际：${vague.slice(0, 100)}`)

  const bad = String(await executeTool('get_messages', { contact: '甲', since: '随便' }, ctx))
  assert.match(bad, /时间看不懂/)
  assert.match(bad, /since="随便"/)
})
