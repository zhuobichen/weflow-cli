/**
 * 本地只读 HTTP API + SSE（生态调研 P1-2）。
 *
 * 与 MCP 的 HTTP 传输共用同一套边界判断（`mcp-server/httpConfig.ts` 的 `isAuthorized` /
 * `allowedHostsFor` / `allowedOriginsFor`）：
 * - **必须带令牌**（≥24 字符）；SSE 允许 `?token=`（EventSource 不能设请求头），其余端点只认
 *   `Authorization: Bearer`；令牌不会出现在响应/日志里；
 * - **只绑回环**；Host 头必须在允许列表；带 Origin 的浏览器请求也必须在白名单（DNS 重绑定防护）；
 * - 只支持 GET（本层是只读查询）；所有 JSON 响应递归脱敏 wxid / 群 id 形态字符串。
 *
 * 端点（前缀 `/api/v1`）：
 * - `GET /health` → 服务名、版本、路由表
 * - `GET /sessions?limit=&keyword=` → 最近会话（显示名/摘要/时间/未读；不含 wxid）
 * - `GET /messages?contact=&limit=&from=&to=` → `weflow-message/v1` 信封（与 MCP export_messages 同源）
 * - `GET /search?query=&limit=&since=&until=&scope=&all=&with_text=` → 微信 FTS + 补充索引（同 search_messages.py）
 * - `GET /events?since=&contact=` → SSE：先 `event: ready`，再 `event: message`（新消息，带 cursor 内部续传）
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  allowedHostsFor,
  allowedOriginsFor,
  isAuthorized,
  LOOPBACK_HOSTS,
  MIN_TOKEN_CHARS,
} from '../../mcp-server/httpConfig.js'
import { redactWxidStrings } from '../../mcp-server/redact.js'
import { chatService } from './chatService.js'
import { collectNewMessages, contactLabel, NewMessagesError, type NewMessagesCursor } from './newMessagesService.js'
import { createWeFlowEnvelope } from './messageContract.js'
import { runPythonJson } from './pythonBridge.js'
import { DateRangeError, parseLocalDateOrIso, resolveSince } from '../utils/dateRange.js'
import { resolveTalker as resolveTalkerCore } from '../utils/talkerUtils.js'
import { resolvePackageRoot } from '../utils/packageRoot.js'

export const API_DEFAULT_PORT = 8791
export const API_PREFIX = '/api/v1'

export const API_ROUTES = [
  { method: 'GET', path: `${API_PREFIX}/health`, description: '健康检查（服务名 / 版本 / 路由）' },
  { method: 'GET', path: `${API_PREFIX}/sessions`, description: '最近会话（?limit=&keyword=；显示名/摘要；不含 wxid）' },
  { method: 'GET', path: `${API_PREFIX}/messages`, description: '按会话取消息（?contact=&limit=&from=&to=；weflow-message/v1 信封；wxid 脱敏）' },
  { method: 'GET', path: `${API_PREFIX}/search`, description: '本地消息搜索（?query=&limit=&since=&until=&scope=&all=&with_text=；wxid 脱敏）' },
  { method: 'GET', path: `${API_PREFIX}/events`, description: 'SSE 新消息流（?since=&contact=；cursor 内部续传；支持 ?token=）' },
] as const

export interface ApiOptions {
  host: string
  port: number
  token: string
}

export interface RunningApiServer {
  /** 实际地址（端口传 0 时以这里为准；不包含令牌） */
  url: string
  port: number
  close: () => Promise<void>
}

export interface ApiDeps {
  svc?: Pick<typeof chatService, 'listSessions' | 'getMessagesInRange'> & {
    listSessionsDetailed?: typeof chatService.listSessionsDetailed
    getMessagesInRangeDetailed?: typeof chatService.getMessagesInRangeDetailed
  }
  runPython?: typeof runPythonJson
  resolveTalker?: (contact: string) => Promise<string>
  log?: (line: string) => void
  sseIntervalMs?: number
  version?: string
}

class ApiInputError extends Error {
  constructor(
    public readonly field: string,
    message: string,
    public readonly status = 400,
    public readonly code = 'INVALID_ARGUMENT',
  ) {
    super(message)
  }
}

function readVersion(): string {
  try {
    const root = resolvePackageRoot(import.meta.url)
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }
    return String(pkg.version || 'unknown')
  } catch {
    return 'unknown'
  }
}

function intParam(raw: string | null, fallback: number, min: number, max: number, field: string): number {
  if (raw === null || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ApiInputError(field, `${field} 必须是 ${min}-${max} 的整数`)
  }
  return n
}

function parseTimeParam(raw: string | null, endOfDay: boolean, field: string): number | undefined {
  if (raw === null || raw === '') return undefined
  const text = raw.trim()
  if (/^\d{1,12}$/.test(text)) return Number(text)
  try {
    return parseLocalDateOrIso(text, endOfDay)
  } catch {
    throw new ApiInputError(field, `${field} 需要 YYYY-MM-DD 或秒级时间戳`)
  }
}

function boolParam(raw: string | null): boolean {
  return raw === '1' || raw === 'true' || raw === 'yes'
}

function shortError(error: unknown): string {
  return String(error instanceof Error ? error.message : error).slice(0, 200)
}

export async function startApiServer(opts: ApiOptions, deps: ApiDeps = {}): Promise<RunningApiServer> {
  if (!LOOPBACK_HOSTS.includes(opts.host)) {
    throw new Error('只允许绑定回环地址（127.0.0.1 / localhost / ::1）')
  }
  if (!opts.token || opts.token.length < MIN_TOKEN_CHARS) {
    throw new Error(`令牌至少 ${MIN_TOKEN_CHARS} 个字符（--token 或 WEFLOW_API_TOKEN）`)
  }
  const svc = deps.svc || chatService
  const runPython = deps.runPython || runPythonJson
  const resolveContact = deps.resolveTalker || ((contact: string) => resolveTalkerCore(contact, { interactive: false }))
  const log = deps.log || (() => {})
  const sseIntervalMs = deps.sseIntervalMs ?? 5000
  const version = deps.version || readVersion()
  let allowedHosts: string[] = []
  let allowedOrigins: string[] = []
  const sseClients = new Set<ServerResponse>()

  const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
    if (res.headersSent || res.writableEnded) return
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(redactWxidStrings(body)))
  }

  const handleSessions = async (res: ServerResponse, url: URL): Promise<void> => {
    const limit = intParam(url.searchParams.get('limit'), 30, 1, 200, 'limit')
    const keyword = String(url.searchParams.get('keyword') || '').slice(0, 100)
    let sessions: any[]
    if (typeof (svc as any).listSessionsDetailed === 'function') {
      const detailed = await (svc as any).listSessionsDetailed(keyword || undefined, limit)
      if (detailed?.failure) {
        log(`[api] sessions 读取失败: ${shortError(detailed.failure.message || 'read failed')}`)
        sendJson(res, 502, { success: false, code: 'READ_FAILED', error: '会话读取失败（详情见 weflow-cli serve 的本机日志）' })
        return
      }
      sessions = Array.isArray(detailed?.sessions) ? detailed.sessions : []
    } else {
      sessions = await svc.listSessions(keyword || undefined, limit)
    }
    const out = sessions.slice(0, limit).map(s => ({
      name: contactLabel(s.displayName, s.username),
      summary: String(s.summary || '').replace(/\n/g, ' ').slice(0, 120),
      lastTimestamp: Number(s.lastTimestamp) || 0,
      unreadCount: Number(s.unreadCount) || 0,
      type: Number(s.type) || 0,
    }))
    sendJson(res, 200, {
      success: true,
      sessions: out,
      count: out.length,
      truncated: sessions.length >= limit,
    })
  }

  const handleMessages = async (res: ServerResponse, url: URL): Promise<void> => {
    const contact = String(url.searchParams.get('contact') || '').trim()
    if (!contact) throw new ApiInputError('contact', '缺少 contact（会话名或会话 ID）')
    const limit = intParam(url.searchParams.get('limit'), 50, 1, 1000, 'limit')
    const from = parseTimeParam(url.searchParams.get('from'), false, 'from')
    const to = parseTimeParam(url.searchParams.get('to'), true, 'to')
    if (from !== undefined && to !== undefined && from > to) {
      throw new ApiInputError('from', 'from 不能晚于 to')
    }
    let talker: string
    try {
      talker = await resolveContact(contact)
    } catch {
      throw new ApiInputError('contact', '未找到对应会话（请用会话名或会话 ID）', 404, 'TALKER_NOT_FOUND')
    }
    let messages: any[]
    if (typeof (svc as any).getMessagesInRangeDetailed === 'function') {
      const detailed = await (svc as any).getMessagesInRangeDetailed(talker, limit, from, to)
      if (detailed?.failure) {
        log(`[api] messages 读取失败: ${shortError(detailed.failure.message || 'read failed')}`)
        sendJson(res, 502, { success: false, code: 'READ_FAILED', error: '消息读取失败（详情见 weflow-cli serve 的本机日志）' })
        return
      }
      messages = Array.isArray(detailed?.messages) ? detailed.messages : []
    } else {
      messages = await svc.getMessagesInRange(talker, limit, from, to)
    }
    const envelope = createWeFlowEnvelope(messages, new Date().toISOString(), {
      requestedFrom: from,
      requestedTo: to,
      requestedLimit: limit,
    })
    sendJson(res, 200, envelope)
  }

  const handleSearch = async (res: ServerResponse, url: URL): Promise<void> => {
    const query = String(url.searchParams.get('query') || '').trim()
    if (!query) throw new ApiInputError('query', '缺少 query')
    if (query.length > 200) throw new ApiInputError('query', 'query 最长 200 个字符')
    const limit = intParam(url.searchParams.get('limit'), 20, 1, 50, 'limit')
    const scope = String(url.searchParams.get('scope') || 'all')
    if (!['all', 'chatroom', 'private', 'official'].includes(scope)) {
      throw new ApiInputError('scope', 'scope 只能是 all / chatroom / private / official')
    }
    const timePattern = /^[A-Za-z0-9_-]{1,40}$/
    const since = String(url.searchParams.get('since') || '')
    const until = String(url.searchParams.get('until') || '')
    if (since && !timePattern.test(since)) throw new ApiInputError('since', 'since 需要 30d/12h/2w 或 YYYY-MM-DD')
    if (until && !timePattern.test(until)) throw new ApiInputError('until', 'until 需要 YYYY-MM-DD')
    const argv = ['--query', query, '--limit', String(limit), '--scope', scope, '--json']
    if (since) argv.push('--since', since)
    if (until) argv.push('--until', until)
    if (boolParam(url.searchParams.get('all'))) argv.push('--all')
    if (boolParam(url.searchParams.get('with_text'))) argv.push('--with-text')
    const r = await runPython<Record<string, unknown>>('search_messages.py', argv, { timeoutMs: 120_000 })
    if (!r.ok) {
      log(`[api] search 失败: ${shortError(r.error || '搜索失败')}`)
      sendJson(res, 502, { success: false, code: 'SEARCH_FAILED', error: '搜索失败（详情见 weflow-cli serve 的本机日志）' })
      return
    }
    // B4：ok 只说明进程退出 0；空载荷或脚本自带 success:false 不能当成功 200。
    if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data) || (r.data as any).success === false) {
      log('[api] search 失败: 搜索脚本返回空载荷或 success=false')
      sendJson(res, 502, { success: false, code: 'SEARCH_FAILED', error: '搜索失败（详情见 weflow-cli serve 的本机日志）' })
      return
    }
    sendJson(res, 200, r.data)
  }

  const handleEvents = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> => {
    const sinceRaw = String(url.searchParams.get('since') || '1h')
    let since: number
    try {
      const parsed = resolveSince(sinceRaw)
      if (parsed === undefined) throw new Error('empty since')
      since = parsed
    } catch {
      throw new ApiInputError('since', 'since 无法解析（例：1h / 24h / 7d / YYYY-MM-DD）')
    }
    const contact = String(url.searchParams.get('contact') || '').trim()
    let talker: string | undefined
    if (contact) {
      try {
        talker = await resolveContact(contact)
      } catch {
        throw new ApiInputError('contact', '未找到对应会话（请用会话名或会话 ID）', 404, 'TALKER_NOT_FOUND')
      }
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    sseClients.add(res)
    let cursor: NewMessagesCursor = { since, boundary: [] }
    let closed = false
    let polling = false
    const write = (chunk: string): void => {
      if (closed || res.writableEnded) return
      try { res.write(chunk) } catch { /* 客户端断开 */ }
    }
    const cleanup = (): void => {
      if (closed) return
      closed = true
      clearInterval(pollTimer)
      clearInterval(pingTimer)
      sseClients.delete(res)
    }
    res.write(`event: ready\ndata: ${JSON.stringify({ success: true, since })}\n\n`)
    const poll = async (): Promise<void> => {
      if (closed || polling) return
      polling = true
      try {
        const result = await collectNewMessages(
          { since: cursor.since, boundary: cursor.boundary, talker, limit: 100 },
          { svc: svc as any },
        )
        cursor = result.cursor
        for (const item of result.messages) {
          write(`event: message\ndata: ${JSON.stringify(item)}\n\n`)
        }
      } catch (error) {
        // B4：轮询失败走既有 error 事件；本轮结果未返回，cursor 不前进；不把原始异常/路径推给客户端。
        log(`[api] events 轮询失败: ${shortError(error)}`)
        const safeMessage = error instanceof NewMessagesError
          ? String(error.failure?.message || error.message || '新消息轮询失败')
          : '新消息轮询失败'
        write(`event: error\ndata: ${JSON.stringify({ success: false, code: 'EVENT_POLL_FAILED', error: safeMessage })}\n\n`)
      } finally {
        polling = false
      }
    }
    const pollTimer = setInterval(() => { void poll() }, sseIntervalMs)
    const pingTimer = setInterval(() => { write(': ping\n\n') }, Math.max(sseIntervalMs, 15_000))
    req.on('close', cleanup)
    res.on('close', cleanup)
    res.on('error', cleanup)
    void poll()   // 立即推一次，不等第一个 interval
  }

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const hostHeader = String(req.headers.host || '')
      if (!allowedHosts.includes(hostHeader)) {
        sendJson(res, 403, { success: false, code: 'BAD_HOST', error: 'Host 不在允许列表内（只允许回环地址）' })
        return
      }
      const origin = req.headers.origin
      if (origin && !allowedOrigins.includes(String(origin))) {
        sendJson(res, 403, { success: false, code: 'BAD_ORIGIN', error: 'Origin 不在允许列表内' })
        return
      }
      const base = `http://${hostHeader || `${opts.host}:${opts.port}`}`
      const url = new URL(req.url || '/', base)
      const isEvents = url.pathname === `${API_PREFIX}/events`
      // 令牌先判：没令牌的请求连"有哪些路由"都不该知道。
      let authorized = isAuthorized(req.headers.authorization, opts.token)
      if (!authorized && isEvents) {
        const queryToken = String(url.searchParams.get('token') || '')
        authorized = queryToken !== '' && isAuthorized(`Bearer ${queryToken}`, opts.token)
      }
      if (!authorized) {
        sendJson(res, 401, { success: false, code: 'UNAUTHORIZED', error: '未授权：缺少或不对的令牌' })
        return
      }
      if (req.method !== 'GET') {
        sendJson(res, 405, { success: false, code: 'METHOD_NOT_ALLOWED', error: '只支持 GET' })
        return
      }
      if (url.pathname === `${API_PREFIX}/health`) {
        sendJson(res, 200, {
          success: true,
          service: 'weflow-cli-api',
          version,
          routes: API_ROUTES.map(r => ({ method: r.method, path: r.path })),
        })
        return
      }
      if (url.pathname === `${API_PREFIX}/sessions`) { await handleSessions(res, url); return }
      if (url.pathname === `${API_PREFIX}/messages`) { await handleMessages(res, url); return }
      if (url.pathname === `${API_PREFIX}/search`) { await handleSearch(res, url); return }
      if (isEvents) { await handleEvents(req, res, url); return }
      sendJson(res, 404, {
        success: false,
        code: 'NOT_FOUND',
        error: '接口不存在',
        routes: API_ROUTES.map(r => r.path),
      })
    } catch (error) {
      if (error instanceof ApiInputError) {
        sendJson(res, error.status, { success: false, code: error.code, field: error.field, error: error.message })
        return
      }
      log(`[api] 请求处理失败: ${shortError(error)}`)
      if (res.headersSent) {
        try { res.end() } catch { /* ignore */ }
      } else {
        sendJson(res, 500, { success: false, code: 'API_ERROR', error: '服务器内部错误（详情见 weflow-cli serve 的本机日志）' })
      }
    }
  }

  const httpServer: Server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(opts.port, opts.host, () => {
      httpServer.removeListener('error', reject)
      resolve()
    })
  })
  const address = httpServer.address()
  const port = typeof address === 'object' && address ? address.port : opts.port
  allowedHosts = allowedHostsFor(opts.host, port)
  allowedOrigins = allowedOriginsFor(opts.host, port)
  const shownHost = opts.host === '::1' ? '[::1]' : opts.host
  return {
    url: `http://${shownHost}:${port}`,
    port,
    close: () => new Promise<void>((resolve) => {
      for (const client of sseClients) {
        try { client.end() } catch { /* ignore */ }
      }
      sseClients.clear()
      try { (httpServer as any).closeAllConnections?.() } catch { /* ignore */ }
      httpServer.close(() => resolve())
    }),
  }
}
