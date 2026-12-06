/**
 * `dbKeyMap`（salt → key）的**合并**写入规则。
 *
 * 为什么需要：每台电脑上，多账号的库是完全独立的两整套（各自的 `db_storage/`），
 * 但每个库的 16 字节 salt 不同 ⇒ 同一个 `dbKeyMap` 天生能装下所有账号的密钥。
 * 而原来的写入是整体覆盖：给账号 B 扫完密钥，账号 A 的就没了，切回去得重扫。
 *
 * 规则：**新值优先**（同一个 salt 扫到新密钥就用新的），旧的其他条目保留。
 * 旧值解析不出来时退回"只用新的"，不要让一条坏 JSON 把功能堵死。
 */
export type KeyMap = Record<string, string>

export function mergeKeyMap(rawOld: unknown, next: KeyMap | null | undefined): KeyMap {
  const oldMap: KeyMap = {}
  if (typeof rawOld === 'string' && rawOld.trim()) {
    try {
      const parsed = JSON.parse(rawOld)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string' && v) oldMap[k] = v
        }
      }
    } catch { /* 坏 JSON 当作没有旧值 */ }
  }
  const merged: KeyMap = { ...oldMap }
  for (const [k, v] of Object.entries(next || {})) {
    if (typeof v === 'string' && v) merged[k] = v
  }
  return merged
}
