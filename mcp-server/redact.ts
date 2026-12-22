/**
 * MCP 工具输出的脱敏（P0-6 审核 M2）：
 * - `redactWxidStrings`：递归把形如 wxid_xxx / xxx@chatroom / xxx@openim 的字符串替换成 `[redacted]`；
 * - `sanitizeStorageOverview`：storage_overview 额外去掉 `accountDir` 与 topTalkers[].talker（wxid），
 *   回退成 wxid 的 `name` 也去掉（保留 hash 与字节数）。
 *
 * 只做字符串层脱敏，不改字段结构（除上面两处删除）；纯函数，可单测。
 */
const WXID_LIKE = /^(?:wxid_[A-Za-z0-9_-]+|.*@chatroom|.*@openim)$/

export function redactWxidStrings(value: unknown): unknown {
  if (typeof value === 'string') return WXID_LIKE.test(value) ? '[redacted]' : value
  if (Array.isArray(value)) return value.map(redactWxidStrings)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactWxidStrings(item)
    }
    return out
  }
  return value
}

export function sanitizeStorageOverview(data: Record<string, any> | undefined): Record<string, any> {
  const out: Record<string, any> = { ...(data || {}) }
  delete out.accountDir
  if (Array.isArray(out.topTalkers)) {
    out.topTalkers = out.topTalkers.map((row: any) => {
      const next = { ...(row || {}) }
      delete next.talker
      if (typeof next.name === 'string' && WXID_LIKE.test(next.name)) delete next.name
      return next
    })
  }
  return redactWxidStrings(out) as Record<string, any>
}
