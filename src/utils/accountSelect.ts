/**
 * 多账号时"到底用哪个账号"的选择规则（纯函数，便于单测）。
 *
 * 为什么单独抽出来：2026-12-06 之前 `init` 是 `wxids[0]` —— **静默选第一个**。
 * 单账号的机器上看不出问题，多账号（同一台电脑登过两个微信）时会直接读错人：
 * issue #23 的诉求正是"先确认最终选中哪个账号，再授予读取权限"。
 * 目录顺序来自 readdir，本身没有语义，所以"第一个"既不稳定也不可解释。
 */

export type AccountPick =
  | { kind: 'one'; wxid: string }
  | { kind: 'chosen'; wxid: string }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'unknown-account'; candidates: string[] }

/**
 * @param candidates 扫到的账号目录名（顺序即 readdir 顺序，不可当作优先级）
 * @param requested  用户显式指定的账号（`--account`），可给目录名或其中的 wxid 前缀
 */
export function pickAccount(candidates: string[], requested?: string | null): AccountPick {
  if (candidates.length === 0) return { kind: 'ambiguous', candidates }
  if (candidates.length === 1) return { kind: 'one', wxid: candidates[0] }

  const want = (requested || '').trim()
  if (!want) return { kind: 'ambiguous', candidates }

  // 允许三种写法：完整目录名、大小写不同的完整名、以及"前缀能唯一确定"的 wxid
  const lower = candidates.map(c => c.toLowerCase())
  const exact = lower.indexOf(want.toLowerCase())
  if (exact >= 0) return { kind: 'chosen', wxid: candidates[exact] }
  const prefixed = candidates.filter(c => c.toLowerCase().startsWith(want.toLowerCase()))
  if (prefixed.length === 1) return { kind: 'chosen', wxid: prefixed[0] }
  return { kind: 'unknown-account', candidates }
}
