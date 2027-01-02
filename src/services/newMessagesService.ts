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
import { chatService, type MessagesDetailedResult } from './chatService.js'
import { messageIdentity } from './syncService.js'
import { classifyReadError, type ReadFailure } from './readFailure.js'
import { buildReadMeta, mergeShardReports, type ReadMeta } from './readCoverage.js'
import type { ShardReport } from '../core/ntCore.js'
import type { ChatSession, Message } from '../types.js'

export const NEW_MESSAGES_LIMIT_DEFAULT = 50
export const NEW_MESSAGES_LIMIT_MAX = 500
export const NEW_MESSAGES_SESSIONS_DEFAULT = 200
export const NEW_MESSAGES_SESSIONS_MAX = 1000
/**
 * `cursor.boundary` 的安全上限。同一秒内累计已交付的 identity 超过它时，
 * 单个 `{since, boundary}` 游标已无法在不丢边界的前提下续传：显式报错，不静默截断。
 */
export const NEW_MESSAGES_BOUNDARY_MAX = 5000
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
    /**
     * 分片覆盖是否齐全：`complete` = 读到的分片报告齐全且无失败/截断；
     * `unavailable` = 后端不提供分片报告（旧实现或无分片能力的后端）——单独标注，
     * 不把它当作"完整"（这些后端仍按旧行为交付，不因拿不到报告而失败）。
     */
    shardReport: 'complete' | 'unavailable'
    /** 分片报告不可用时的提示码（`SHARD_REPORT_UNAVAILABLE`）；齐全时为空数组。 */
    warnings: string[]
  }
}

export type NewMessagesErrorCode = 'READ_FAILED' | 'BOUNDARY_OVERFLOW' | 'READ_INCOMPLETE'

/**
 * 整轮失败：抛出表示**本轮没有交付任何消息**，调用方必须保留输入 cursor。
 *
 * 读取失败（会话枚举 / 某一会话正文）与游标边界溢出都走这里。之所以整轮报错而不是
 * 交付前几个会话再推进 cursor：失败会话里可能还有早于已交付时间的消息，部分提交会把
 * 它们永久跳过；没有跨会话一致的已交付集合时，最稳妥的做法是整轮失败、游标不动。
 */
export class NewMessagesError extends Error {
  readonly code: NewMessagesErrorCode
  readonly failure?: ReadFailure
  readonly meta?: ReadMeta
  constructor(code: NewMessagesErrorCode, message: string, failure?: ReadFailure, meta?: ReadMeta) {
    super(message)
    this.name = 'NewMessagesError'
    this.code = code
    this.failure = failure
    this.meta = meta
  }
}

/**
 * 供 CLI / MCP / HTTP 共用的读取接口。详细读取是可选的：旧测试桩或旧实现只有普通接口时
 * 仍按原行为工作（拿不到 failure 信息），生产 `chatService` 两者都提供，失败因此可见。
 */
export interface NewMessagesReader {
  listSessions(keyword?: string, limit?: number): Promise<ChatSession[]>
  listSessionsDetailed?(keyword?: string, limit?: number): Promise<{ sessions: ChatSession[]; failure?: ReadFailure }>
  getMessagesInRange(talker: string, limit?: number, from?: number, to?: number): Promise<Message[]>
  getMessagesInRangeDetailed?(talker: string, limit?: number, from?: number, to?: number): Promise<MessagesDetailedResult>
}

/**
 * 规范化外部传入的 `cursor.boundary`：去空、去重、**不截断**。
 *
 * MCP 过去对边界做 `.slice(0, 500)`：同一秒累计超过 500 个 identity 时会静默丢掉
 * 后交付的边界，导致重复投递，甚至在每轮都截断同一批新 identity 时原地打转。
 * 现在保留全部边界；只有超过安全上限才抛 `BOUNDARY_OVERFLOW`（显式失败，不丢数据）。
 */
export function normalizeNewMessagesBoundary(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const id = String(item ?? '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  if (out.length > NEW_MESSAGES_BOUNDARY_MAX) {
    throw new NewMessagesError(
      'BOUNDARY_OVERFLOW',
      `同一秒内的新消息超过游标边界上限（${NEW_MESSAGES_BOUNDARY_MAX} 条），无法用单个 cursor 安全续传；请缩小时间范围或指定单个会话（--talker / contact）后重新开始。`,
    )
  }
  return out
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function readSessions(
  svc: NewMessagesReader,
  keyword: string | undefined,
  limit: number,
): Promise<{ sessions: ChatSession[]; failure?: ReadFailure }> {
  try {
    if (typeof svc.listSessionsDetailed === 'function') {
      const detailed = await svc.listSessionsDetailed(keyword, limit)
      const sessions = Array.isArray(detailed?.sessions) ? detailed.sessions.slice(0, limit) : []
      return { sessions, ...(detailed?.failure ? { failure: detailed.failure } : {}) }
    }
    const sessions = await svc.listSessions(keyword, limit)
    return { sessions: Array.isArray(sessions) ? sessions.slice(0, limit) : [] }
  } catch (error) {
    return { sessions: [], failure: classifyReadError(errorText(error)) }
  }
}

async function readMessages(
  svc: NewMessagesReader,
  talker: string,
  since: number,
): Promise<{ messages: Message[]; failure?: ReadFailure; shards?: ShardReport; truncatedEarly?: boolean; detailed: boolean }> {
  try {
    if (typeof svc.getMessagesInRangeDetailed === 'function') {
      const detailed = await svc.getMessagesInRangeDetailed(talker, 0, since, undefined)
      return {
        messages: Array.isArray(detailed?.messages) ? detailed.messages : [],
        ...(detailed?.failure ? { failure: detailed.failure } : {}),
        ...(detailed?.shards ? { shards: detailed.shards } : {}),
        ...(detailed?.truncatedEarly === true ? { truncatedEarly: true } : {}),
        detailed: true,
      }
    }
    const messages = await svc.getMessagesInRange(talker, 0, since, undefined)
    return { messages: Array.isArray(messages) ? messages : [], detailed: false }
  } catch (error) {
    return { messages: [], failure: classifyReadError(errorText(error)), detailed: true }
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
    svc?: NewMessagesReader
    now?: () => number
  } = {},
): Promise<NewMessagesResult> {
  const svc = deps.svc || chatService
  const now = deps.now ? deps.now() : Math.floor(Date.now() / 1000)
  const since = Number(options.since)
  if (!Number.isFinite(since) || since < 0) throw new Error('since 必须是 >= 0 的秒级时间戳')
  const limit = clampInt(options.limit, NEW_MESSAGES_LIMIT_DEFAULT, 1, NEW_MESSAGES_LIMIT_MAX, 'limit')
  const sessionsLimit = clampInt(options.sessionsLimit, NEW_MESSAGES_SESSIONS_DEFAULT, 1, NEW_MESSAGES_SESSIONS_MAX, 'sessions')
  const inputBoundary = normalizeNewMessagesBoundary(options.boundary)
  const boundary = new Set(inputBoundary)
  const collected: Array<{ session?: ChatSession; talker: string; message: Message }> = []
  let sessionsScanned = 0
  let sessionsMatched = 0
  let sessionsLimitReached = false
  const shardReports: Array<ShardReport | undefined> = []
  let reads = 0
  let truncatedEarly = false
  const noteRead = (body: { shards?: ShardReport; truncatedEarly?: boolean }): void => {
    reads += 1
    shardReports.push(body.shards)
    if (body.truncatedEarly === true) truncatedEarly = true
  }

  if (options.talker) {
    const talker = options.talker
    let session: ChatSession | undefined
    // 会话名只用于展示与旧接口形状；查找失败（或查不到）允许降级为按 talker id 读正文。
    const lookup = await readSessions(svc, talker, 20)
    if (lookup.sessions.length) session = lookup.sessions.find(s => s.username === talker) || lookup.sessions[0]
    // 正文读取是真实数据路径：失败必须整轮报错，不能返回「没有新消息」。
    const body = await readMessages(svc, talker, since)
    if (body.failure) {
      throw new NewMessagesError(
        'READ_FAILED',
        `读取会话 ${contactLabel(session?.displayName, talker)} 的消息失败：${body.failure.message}`,
        body.failure,
      )
    }
    sessionsScanned = 1
    sessionsMatched = 1
    noteRead(body)
    for (const message of body.messages) collected.push({ session: session || { username: talker } as ChatSession, talker, message })
  } else {
    let list: ChatSession[]
    if (options.sessions) {
      list = options.sessions
    } else {
      const enumerated = await readSessions(svc, undefined, sessionsLimit)
      if (enumerated.failure) {
        throw new NewMessagesError(
          'READ_FAILED',
          `读取会话列表失败：${enumerated.failure.message}`,
          enumerated.failure,
        )
      }
      list = enumerated.sessions
    }
    sessionsScanned = list.length
    sessionsLimitReached = list.length >= sessionsLimit
    const candidates = list.filter((s) => {
      const last = Number(s.lastTimestamp || 0)
      // 依赖会话表的 lastTimestamp 是最新的（未知=0 也扫）；列表时间戳滞后时可能漏旧会话（见 DATA_CONTRACT 注）
      return !last || last >= since
    })
    sessionsMatched = candidates.length
    for (const session of candidates) {
      const body = await readMessages(svc, session.username, since)
      if (body.failure) {
        // 整轮失败、不部分提交：否则失败会话中早于已交付时间的消息会被游标跳过。
        throw new NewMessagesError(
          'READ_FAILED',
          `读取会话 ${contactLabel(session.displayName, session.username)} 的消息失败：${body.failure.message}`,
          body.failure,
        )
      }
      noteRead(body)
      for (const message of body.messages) collected.push({ session, talker: session.username, message })
    }
  }

  // 已知缺片（分片报告失败/打不开）或读取提前截断时，**本轮不交付、不推进游标**：
  // 交付较新的可读分片再推进游标，会把缺失分片里更早的消息永久跳过。调用方保留原
  // cursor，待分片恢复后原样重试即可两条各收到一次。
  // 拿不到分片报告的后端（旧实现/无分片能力）不在这里失败，而是在结果里单独标注。
  const mergedShards = mergeShardReports(shardReports)
  const hasShardReport = mergedShards !== undefined
  const meta = buildReadMeta({ shards: mergedShards, failure: false, truncatedEarly })
  if (reads > 0 && (truncatedEarly || (hasShardReport && meta.coverage !== 'complete'))) {
    const why = meta.warnings.length ? meta.warnings.join(', ') : 'RANGE_TRUNCATED_EARLY'
    throw new NewMessagesError(
      'READ_INCOMPLETE',
      `读取覆盖未确认（${why}）：可能缺少分片或读取提前截断；本轮不交付消息、不推进游标，待恢复后从原游标重试`,
      undefined,
      meta,
    )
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
  const priorBoundary = picked.length && lastTime === since ? [...inputBoundary] : []
  const nextBoundary = picked.length
    ? [...new Set([
      ...priorBoundary,
      ...picked
        .filter(p => Number(p.message.createTime) === lastTime)
        .map(p => messageIdentity(IDENTITY_SOURCE, p.talker, p.message)),
    ])]
    : []
  // 边界只覆盖本轮成功交付的数据，且绝不静默截断：同一秒累计的 identity 超过安全上限时，
  // 用显式错误代替不完整的边界（否则调用方会重复收到消息，甚至永远无法前进）。
  if (nextBoundary.length > NEW_MESSAGES_BOUNDARY_MAX) {
    throw new NewMessagesError(
      'BOUNDARY_OVERFLOW',
      `同一秒内的新消息超过游标边界上限（${NEW_MESSAGES_BOUNDARY_MAX} 条），本轮未返回消息；请缩小时间范围或指定单个会话（--talker / contact）后重新开始。`,
    )
  }
  // 停止条件：达到上限且同秒边界相比输入没有增长时，宁可报错也不让下一轮重取同一页。
  if (limitReached && picked.length > 0 && lastTime === since && nextBoundary.length <= inputBoundary.length) {
    throw new NewMessagesError(
      'BOUNDARY_OVERFLOW',
      '游标边界未能前进：同一秒内的消息过多或 boundary 不完整，本轮未返回消息；请缩小时间范围或指定单个会话后重新开始。',
    )
  }
  // 空窗时保持 cursor 不变（**不推到 now**）：查询时刻之后才可见、但 createTime < now 的晚到消息
  // 仍会被下一轮取到；重复交付靠 boundary（identity）挡住。代价只是空闲时重扫同一时间窗。
  const nextSince = picked.length ? lastTime : since
  const keptBoundary = picked.length ? nextBoundary : [...inputBoundary]
  return {
    success: true,
    since,
    cursor: { since: nextSince, boundary: keptBoundary },
    count: picked.length,
    messages: picked.map(p => formatNewMessageItem(p.session, p.message)),
    coverage: {
      sessionsScanned, sessionsMatched, limitReached, sessionsLimitReached,
      shardReport: hasShardReport ? 'complete' : 'unavailable',
      warnings: hasShardReport ? [] : ['SHARD_REPORT_UNAVAILABLE'],
    },
  }
}
