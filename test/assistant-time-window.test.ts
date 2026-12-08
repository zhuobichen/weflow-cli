/**
 * 工具参数"给了但不生效"的守卫（EXP-013 的同类）。
 *
 * 2026-12-08 实机测试抓到：模型给 `get_messages` 传 `since=最近`，`resolveSince('最近')` 返回
 * `undefined`，于是**静默退化成"最近 N 条"** —— 用户问"最近的聊天"拿到的是最近 20 条，
 * 但界面上看不出任何异常。仓里对这类"接受但不生效"的判据很明确：宁可报出来。
 *
 * 这条钉住两件事：
 * 1. 给了但解析不出来的时间参数 → 明确说"时间看不懂"；
 * 2. 真的没给 / 给了空串 → 仍然按老行为（最近 N 条），不许误报。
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
const ctx = { userId: 'x', memory: null } as any

test('since 给了但解析不出来 → 明确报"时间看不懂"，不静默退化', async () => {
  const out = String(await executeTool('get_messages', { contact: '甲', since: '最近' }, ctx))
  assert.match(out, /时间看不懂/, `实际：${out.slice(0, 120)}`)
  assert.match(out, /since="最近"/, '要把收到的原样回显，否则用户不知道是哪句话没懂')
})

test('until 给了但解析不出来 → 同样报出来', async () => {
  const out = String(await executeTool('get_messages', { contact: '甲', until: '随便' }, ctx))
  assert.match(out, /时间看不懂/)
  assert.match(out, /until="随便"/)
})

test('没给 / 空串 → 仍然是老行为（不误报成"看不懂"）', async () => {
  for (const args of [{ contact: '甲' }, { contact: '甲', since: '' }, { contact: '甲', since: '   ' }]) {
    const out = String(await executeTool('get_messages', args, ctx))
    assert.doesNotMatch(out, /时间看不懂/, `${JSON.stringify(args)} 不该被当成非法时间`)
  }
})
