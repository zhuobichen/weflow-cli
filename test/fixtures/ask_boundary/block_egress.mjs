/**
 * B3 离线/阻断出网测试用的 Node 侧护栏。
 *
 * 用 `node --import <本文件>` 加载：任何 `fetch` 调用都会立刻抛错，并（若设置了
 * `B3_EGRESS_LOG`）把尝试的 URL 追加到该文件——这样 runner 能区分
 * 「没有出网代码」和「有出网代码但失败了」，不会靠沉默通过。
 */
import { appendFileSync } from 'node:fs'

const attempts = []
globalThis.__B3_EGRESS_ATTEMPTS = attempts
globalThis.fetch = async (input, init) => {
  const url = String(input && input.url ? input.url : input)
  attempts.push(url)
  if (process.env.B3_EGRESS_LOG) {
    try { appendFileSync(process.env.B3_EGRESS_LOG, `fetch ${url}\n`, 'utf8') } catch { /* 日志失败不掩盖主错误 */ }
  }
  throw new Error('B3_EGRESS_BLOCKED: 离线测试里不允许出网')
}
