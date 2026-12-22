/**
 * README 的工具计数必须与代码一致。
 *
 * 为什么单独钉 README：architecture-counts 守的是 ARCHITECTURE.md，但用户第一眼看的是
 * README。2026-12-07 审核发现 README 写"39 个工具"而代码已是 40，且 MCP 数把"派生 32"
 * 当成了"MCP 总数"（实际服务面 36 = 32 派生 + 4 手写）——计数漂了没有任何东西会红（历史例子）。
 *
 * 现在的口径：助手 43 个；MCP 服务面 40 = 35 派生 + 5 手写。
 *
 * 口径：
 *   助手工具 = TOOL_DEFS.length（40）
 *   MCP 派生 = MCP_TOOL_DEFS.length（40 − MCP_EXCLUDED 8 = 32）
 *   MCP 服务面 = 派生 + 手写 wechat.*（4，由 test/tool-registry.test.ts 钉住 handWritten.length===4）= 36
 * 改写 README 时若换了措辞，守卫找不到模式会**报错**（不是静默放过），逼着同步更新。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { TOOL_DEFS, MCP_TOOL_DEFS } from '../src/services/assistantTools.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (name: string) => readFileSync(join(ROOT, name), 'utf8')

// 手写 wechat.* 工具数：tool-registry.test.ts 断言 handWritten.length === 12。
// 那几条工具没有助手 counterpart，不在 MCP_TOOL_DEFS 里，但确实经 MCP 服务。
const HAND_WRITTEN = 12
const SERVED = MCP_TOOL_DEFS.length + HAND_WRITTEN

function claim(text: string, re: RegExp, what: string): number {
  const m = text.match(re)
  if (!m) throw new Error(`README 里找不到「${what}」的计数（改写了？守卫要跟着改，别让它静默失效）`)
  return Number(m[1])
}

test('README.md 的助手工具数 = TOOL_DEFS 长度', () => {
  const claimed = claim(read('README.md'), /(\d+)\s*个助手工具/, '中文助手工具数')
  assert.equal(claimed, TOOL_DEFS.length,
    `README.md 说 ${claimed} 个助手工具，代码里是 ${TOOL_DEFS.length} 个`)
})

test('README.md 的 MCP 服务面数 = 派生 + 手写', () => {
  const claimed = claim(read('README.md'), /MCP 接口共\s*(\d+)\s*个工具/, '中文 MCP 服务面数')
  assert.equal(claimed, SERVED,
    `README.md 说 MCP ${claimed} 个工具，服务面是 ${SERVED}（派生 ${MCP_TOOL_DEFS.length} + 手写 ${HAND_WRITTEN}）`)
})

test('README.en.md 的助手工具数 = TOOL_DEFS 长度', () => {
  const claimed = claim(read('README.en.md'), /(\d+)\s*assistant tools/, '英文助手工具数')
  assert.equal(claimed, TOOL_DEFS.length,
    `README.en.md says ${claimed} assistant tools, code has ${TOOL_DEFS.length}`)
})

test('README.en.md 的 MCP 服务面数 = 派生 + 手写', () => {
  const claimed = claim(read('README.en.md'), /MCP interface serves\s*(\d+)\s*tools/, '英文 MCP 服务面数')
  assert.equal(claimed, SERVED,
    `README.en.md says MCP ${claimed} tools, served is ${SERVED}`)
})

test('README 对比表的 MCP 工具数与服务面一致（中英）', () => {
  const zh = claim(read('README.md'), /MCP[^|]*\|\s*✅\s*(\d+)\s*个工具/, '中文对比表 MCP 数')
  const en = claim(read('README.en.md'), /MCP[^|]*\|\s*✅\s*(\d+)\s*tools/, '英文对比表 MCP 数')
  assert.equal(zh, SERVED, `中文对比表说 ${zh}，服务面 ${SERVED}`)
  assert.equal(en, SERVED, `英文对比表说 ${en}，服务面 ${SERVED}`)
})
