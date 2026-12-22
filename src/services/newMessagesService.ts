/**
 * 增量新消息（生态调研 P1-4）：跨会话按时间窗取新消息，返回**可续传的 cursor**
 * （`{ since, boundary }`）。
 *
 * 给 CLI `new-messages` / `--watch`、MCP `wechat.get_new_messages` 与后续 HTTP/SSE 共用。
 * 只读本地库；输出只给显示名/脱敏后的会话名（没有显示名时是 `[redacted]`，不把 wxid 交出去）。
 *
 * 边界处理与导出续传同一套：`since` 是**秒级、含边界**；`boundary` 记录上次已交付的、
 * 时间正好等于 since 的消息 identity（`messageIdentity`，serverId 优先，回退 localId+createTime）。
 * 达到 limit 时有 `limitReached: true`，cursor 只推进到已交付的最后一条，剩下的下次接着取（不漏）。
 */
import { chatService } from './chatService.js'
import { messageIdentity } from './syncService.js'
import type { ChatSession, Message } from '../types.js'

export const NEW_MESSAGES_LIMIT_DEFAULT = 50
export const NEW_MESSAGES_LIMIT_MAX = 500
export const NEW_MESSAGES_SESSIONS_DEFAULT = 200
export const NEW_MESSAGES_SESSIONS_MAX = 1000
const IDENTITY_SOURCE = 'weflow-new-messages'
const TEXT_LIMIT = 1000
const WXID_LIKE = /^(?:wxid_[A-Za-z0-9_-]+|.*@chatroom|.*@openim)$/
const SENDER_PREFIX = /^(?:wxid_[A-Za-z0-9_-]+|[A-Za-z0-9_.-]+@(?:chatroom|openim)):\s*/
const WXID_TOKEN = /wxid_[A-Za-z0-9_-]+/g
const GROUP_ID_TOKEN = /\b[A-Za-z0-9_-]+@(?:chatroom|openim)\b/g

export interface NewMessagesCursor {
  since: number
  boundary: string[]
}

export interface NewMessagesOptions {
  since: number
  /** 已解析的会话 username；给了就只看这个会话 */
  talker?: string
  limit?: number
  sessionsLimit?: number
  /** 从上一轮 cursor 带来的边界 identity */
  boundary?: string[]
  /** 测试/嵌入用：直接给会话表（跳过 listSessions） */
  sessions?: ChatSession[]
}

export interface NewMessageItem {
  contact: string
  time: number
  localId: number
  localType: number
  isSelf: boolean
  text: string
  textTruncated: boolean
}

export interface NewMessagesResult {
  success: true
  since: number
  cursor: NewMessagesCursor
  count: number
  messages: NewMessageItem[]
  coverage: {
    sessionsScanned: number
    sessionsMatched: number
    limitReached: boolean
    sessionsLimitReached: boolean
  }
}

function clampInt(value: unknown, fallback: number, min: number, max: number, field: string): number {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${field} 必须是 ${min}-${max} 的整数`)
  return n
}

/** 群消息正文的隐私处理：剥掉 `wxid_发送者:` / `*@chatroom:` 前缀，并把正文里任何 wxid/群 id 片段脱敏。 */
export function sanitizeNewMessageText(raw: string): string {
  let text = String(raw || '')
  text = text.replace(SENDER_PREFIX, '')
  text = text.replace(WXID_TOKEN, '[redacted]').replace(GROUP_ID_TOKEN, '[redacted]')
  return text
}

/** 显示名优先；没有（或显示名本身是 wxid）时用非 wxid 的 username；否则 `[redacted]`。 */
export function contactLabel(displayName: string | undefined, username: string): string {
  const name = String(displayName || '').trim()
  if (name && !WXID_LIKE.test(name)) return name
  if (username && !WXID_LIKE.test(username)) return String(username)
  return '[redacted]'
}

export function formatNewMessageItem(
  session: { displayName?: string; username: string } | undefined,
  message: Message,
): NewMessageItem {
  const raw = sanitizeNewMessageText(
    String(message.parsedContent || message.rawContent || message.content || '').replace(/\r\n/g, '\n'))
  const truncated = raw.length > TEXT_LIMIT
  return {
    contact: contactLabel(session?.displayName, session?.username || ''),
    time: Number(message.createTime) || 0,
    localId: Number(message.localId) || 0,
    localType: Number(message.localType) || 0,
    isSelf: message.isSend === 1,
    text: truncated ? raw.slice(0, TEXT_LIMIT) : raw,
    textTruncated: truncated,
  }
}

export async function collectNewMessages(
  options: NewMessagesOptions,
  deps: {
    svc?: Pick<typeof chatService, 'listSessions' | 'getMessagesInRange'>
    now?: () => number
  } = {},
): Promise<NewMessagesResult> {
  const svc = deps.svc || chatService
  const now = deps.now ? deps.now() : Math.floor(Date.now() / 1000)
  const since = Number(options.since)
  if (!Number.isFinite(since) || since < 0) throw new Error('since 必须是 >= 0 的秒级时间戳')
  const limit = clampInt(options.limit, NEW_MESSAGES_LIMIT_DEFAULT, 1, NEW_MESSAGES_LIMIT_MAX, 'limit')
  const sessionsLimit = clampInt(options.sessionsLimit, NEW_MESSAGES_SESSIONS_DEFAULT, 1, NEW_MESSAGES_SESSIONS_MAX, 'sessions')
  const boundary = new Set((options.boundary || []).map(String))
  const collected: Array<{ session?: ChatSession; talker: string; message: Message }> = []
  let sessionsScanned = 0
  let sessionsMatched = 0
  let sessionsLimitReached = false

  if (options.talker) {
    const talker = options.talker
    let session: ChatSession | undefined
    try {
      const rows = await svc.listSessions(talker, 20)
      session = rows.find(s => s.username === talker) || rows[0]
    } catch { /* 取不到会话信息不影响取消息 */ }
    const msgs = await svc.getMessagesInRange(talker, 0, since, undefined)
    sessionsScanned = 1
    sessionsMatched = 1
    for (const message of msgs) collected.push({ session: session || { username: talker } as ChatSession, talker, message })
  } else {
    const list = options.sessions || await svc.listSessions(undefined, sessionsLimit)
    sessionsScanned = list.length
    sessionsLimitReached = list.length >= sessionsLimit
    const candidates = list.filter((s) => {
      const last = Number(s.lastTimestamp || 0)
      // 依赖会话表的 lastTimestamp 是最新的（未知=0 也扫）；列表时间戳滞后时可能漏旧会话（见 DATA_CONTRACT 注）
      return !last || last >= since
    })
    sessionsMatched = candidates.length
    for (const session of candidates) {
      const msgs = await svc.getMessagesInRange(session.username, 0, since, undefined)
      for (const message of msgs) collected.push({ session, talker: session.username, message })
    }
  }

  const seen = new Set<string>()
  const filtered = collected.filter(({ talker, message }) => {
    const t = Number(message.createTime)
    if (!Number.isFinite(t) || t < since) return false
    const identity = messageIdentity(IDENTITY_SOURCE, talker, message)
    if (t === since && boundary.has(identity)) return false
    if (seen.has(identity)) return false
    seen.add(identity)
    return true
  })
  filtered.sort((a, b) =>
    (Number(a.message.createTime) - Number(b.message.createTime))
    || (Number(a.message.localId) - Number(b.message.localId)))
  const limitReached = filtered.length > limit
  const picked = filtered.slice(0, limit)
  const lastTime = picked.length ? Number(picked[picked.length - 1].message.createTime) : 0
  const priorBoundary = picked.length && lastTime === since ? [...boundary] : []
  const nextBoundary = picked.length
    ? [...new Set([
      ...priorBoundary,
      ...picked
        .filter(p => Number(p.message.createTime) === lastTime)
        .map(p => messageIdentity(IDENTITY_SOURCE, p.talker, p.message)),
    ])]
    : []
  // 空窗时保持 cursor 不变（**不推到 now**）：查询时刻之后才可见、但 createTime < now 的晚到消息
  // 仍会被下一轮取到；重复交付靠 boundary（identity）挡住。代价只是空闲时重扫同一时间窗。
  const nextSince = picked.length ? lastTime : since
  const keptBoundary = picked.length ? nextBoundary : [...boundary]
  return {
    success: true,
    since,
    cursor: { since: nextSince, boundary: keptBoundary },
    count: picked.length,
    messages: picked.map(p => formatNewMessageItem(p.session, p.message)),
    coverage: { sessionsScanned, sessionsMatched, limitReached, sessionsLimitReached },
  }
}
