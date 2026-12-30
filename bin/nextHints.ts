// 只生成终端文案。无读库、联网、调用工具、shell 拼接或 IO。
// 配套补丁以相同内容放到 bin/nextHints.ts。
export type View = { tty: boolean; json: boolean; streaming?: boolean; existingHint?: boolean }

export function canSuggest(view: View): boolean {
  return view.tty === true && view.json === false && !view.streaming && !view.existingHint
}

function natural(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0
}

export function pageHint(view: View, meta: {
  coverage?: string
  pagination?: { limit: number; offset: number; returned: number; mayHaveMore: boolean }
}, failed = false): string | undefined {
  const page = meta.pagination
  if (!canSuggest(view) || failed || meta.coverage !== 'complete' || !page?.mayHaveMore) return
  const { limit, offset, returned } = page
  if (![limit, offset, returned].every(natural) || !returned || returned > limit || limit > 5_000 || offset > 1_000_000) return
  const next = offset + returned
  if (next > 1_000_000) return '可能还有记录。请缩小原命令的时间范围。'
  return `可能还有记录。保留会话、时间范围和条数，把 --offset 设为 ${next}。`
}

type WindowInfo = {
  sessionsScanned: number
  sessionsMatched: number
  sessionsLimitReached: boolean
  limitReached: boolean
}

export function windowHint(view: View, coverage: WindowInfo, sessions: number, limit: number): string | undefined {
  if (!canSuggest(view) || !natural(sessions) || !natural(limit) ||
      !sessions || !limit || sessions > 1000 || limit > 500) return
  if (coverage.sessionsLimitReached) {
    if (sessions === 1000) return '已到会话扫描上限。要核对某个会话，可用 --talker 指定。'
    return `会话列表可能还有更多。可将原命令的 --sessions 设为 ${Math.min(sessions * 2, 1000)}。`
  }
  if (coverage.limitReached) {
    if (limit === 500) return '本次未列完。可缩小时间窗口或用 --talker 指定会话。'
    return `本次未列完。可将原命令的 --limit 设为 ${Math.min(limit * 2, 500)}，重查时结果可能重叠。`
  }
}

// 搜索服务返回的标识只允许单个短字母数字参数。显示用，永不执行。
export function bookId(value: unknown): string | undefined {
  const id = typeof value === 'string' ? value
    : typeof value === 'number' && natural(value) ? String(value) : ''
  if (/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id) && !/^wxid_/i.test(id)) return id
}

export function bookHint(view: View, rows: ReadonlyArray<{ bookId?: unknown }>): string | undefined {
  if (!canSuggest(view) || !rows.length) return
  const ids = rows.map(row => bookId(row.bookId)).filter(Boolean)
  if (!ids.length) return
  if (rows.length === 1) return `查看这本书的详情（需联网）  weflow-cli weread book ${ids[0]}`
  return '选一本书，将该行的书籍 ID 传给 weflow-cli weread book 查看详情（需联网）。'
}
