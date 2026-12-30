/**
 * 本地 HTTP 服务公共治理基线（WP6）。
 *
 * 仓库里有三条 Node 回环 HTTP 链路：助手面板（`src/panel/server.ts`）、只读 API
 * （`src/services/httpApi.ts`）与 MCP HTTP（`mcp-server/http.ts`）。它们各自的信任模型
 * **不同**（面板是 token/cookie + 一次性口令；只读 API 与 MCP 是 Bearer；面板允许
 * 无 Origin 的 Electron/curl），但"只绑回环、Host/Origin 防 DNS 重绑定、端口占用可读报错、
 * 优雅关闭、统一健康载荷"这些**判断与生命周期**只该有一份实现。
 *
 * 这里**不放**任何会削弱既有边界的"统一"：
 * - 面板的 token、HttpOnly cookie、一次性口令、POST JSON 门仍由 `panel/server.ts` 自己守；
 * - 只读 API 的 `?token=`（仅 SSE）与只读限制仍在 `httpApi.ts`；
 * - MCP 的 Bearer 与 SDK 自带的重绑定防护仍保留（这里加的是更早一层的显式拒绝）。
 *
 * 纯判断（Host/Origin）与监听/关闭分开导出，便于离线测试与直接复用。
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import {
  allowedHostsFor,
  allowedOriginsFor,
  isAuthorized,
  LOOPBACK_HOSTS,
  MIN_TOKEN_CHARS,
} from '../../mcp-server/httpConfig.js'

export {
  allowedHostsFor,
  allowedOriginsFor,
  isAuthorized,
  LOOPBACK_HOSTS,
  MIN_TOKEN_CHARS,
}

/** Host/Origin 校验失败时的稳定错误码（与只读 API 既有响应字段一致） */
export type BoundaryCode = 'BAD_HOST' | 'BAD_ORIGIN'

export type BoundaryResult =
  | { ok: true; host: string; origin?: string }
  | { ok: false; status: 403; code: BoundaryCode; error: string }

export interface LocalRequestBoundary {
  /** 允许的原始 Host 头（含端口） */
  allowedHosts: readonly string[]
  /** 允许的 Origin（浏览器带 Origin 时必须命中；不带 Origin 留给非浏览器客户端） */
  allowedOrigins: readonly string[]
}

/** 绑定的地址是不是回环（`127.0.0.1` / `localhost` / `::1`） */
export function isLoopbackBindHost(host: string): boolean {
  return LOOPBACK_HOSTS.includes(String(host).trim())
}

/** fail closed：不是回环就抛，绝不让调用方"顺手"绑到局域网 */
export function assertLoopbackBindHost(host: string, message?: string): void {
  if (isLoopbackBindHost(host)) return
  throw new Error(message ?? `只允许绑定回环地址（${LOOPBACK_HOSTS.join(' / ')}），收到 ${host}`)
}

/**
 * 面板可接受的 Host 列表：它固定绑 `127.0.0.1`，但用户可能在浏览器里用 `localhost`
 * 或 `[::1]` 打开。三者都指向本机，不改变"只绑回环"的边界。
 */
export function allowedLoopbackHostsFor(port: number): string[] {
  const out = new Set<string>()
  for (const host of LOOPBACK_HOSTS) {
    for (const form of allowedHostsFor(host, port)) out.add(form)
  }
  return [...out]
}

/** 与 `allowedLoopbackHostsFor` 一一对应的 `http://` Origin 列表 */
export function allowedLoopbackOriginsFor(port: number): string[] {
  return allowedLoopbackHostsFor(port).map((host) => `http://${host}`)
}

/**
 * 请求边界：Host 必须是白名单里的原始 Host 头（含端口）；带了 Origin 就必须在白名单里。
 *
 * **不带 Origin 要放行**：`curl`、`file://` 加载的 Electron 渲染进程都不带 Origin，
 * 硬要求会把面板自己与命令行客户端挡在门外。DNS 重绑定防御真正卡死的是 **Host**：
 * 攻击者页面即使让 `rebind.attacker.example` 解析到 `127.0.0.1`，浏览器发出的 Host
 * 仍是 `rebind.attacker.example:8765`，不在白名单里。
 */
export function checkLocalRequest(
  req: Pick<IncomingMessage, 'headers'>,
  boundary: LocalRequestBoundary,
): BoundaryResult {
  // Host 头按 RFC 7230 大小写不敏感（浏览器一般小写，但手写客户端可能发 LOCALHOST:8766）。
  // 返回归一化后的 host，供调用方拼 base URL；Origin 仍按原值精确比对。
  const host = String(req.headers.host ?? '').trim().toLowerCase()
  const hostAllowed = host !== '' && boundary.allowedHosts.some((item) => item.toLowerCase() === host)
  if (!hostAllowed) {
    return { ok: false, status: 403, code: 'BAD_HOST', error: 'Host 不在允许列表内（只允许回环地址）' }
  }
  const rawOrigin = req.headers.origin
  const origin = rawOrigin === undefined ? '' : String(rawOrigin)
  if (origin && !boundary.allowedOrigins.includes(origin)) {
    return { ok: false, status: 403, code: 'BAD_ORIGIN', error: 'Origin 不在允许列表内' }
  }
  return origin ? { ok: true, host, origin } : { ok: true, host }
}

/** 从 `Authorization` 头取 Bearer 令牌（方案名大小写不敏感）；没有就 undefined */
export function bearerToken(req: Pick<IncomingMessage, 'headers'>): string | undefined {
  const header = req.headers.authorization
  if (typeof header !== 'string') return undefined
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1].trim() : undefined
}

/**
 * 常量时间比较令牌。先各做一次 SHA-256，长度就固定了——不会因为"长度不等提前返回"
 * 把令牌长度漏出去。
 */
export function timingSafeTokenMatches(expected: string, presented: unknown): boolean {
  if (typeof presented !== 'string' || !expected || !presented) return false
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest()
  return timingSafeEqual(digest(presented), digest(expected))
}

/** 统一的 JSON 响应头：禁用缓存、禁止 MIME 嗅探 */
export function writeJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  if (res.headersSent || res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  })
  res.end(JSON.stringify(body))
}

/** 统一健康载荷：`ok` + `service`，其余字段由各服务按既有形状补充 */
export function healthPayload(service: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ok: true, service, ...extra }
}

export interface ListenOnLoopbackOptions {
  /** 必须是回环地址（`assertLoopbackBindHost` 会复核） */
  host: string
  /** 0 = 让内核挑空闲端口 */
  port: number
  /** 报错里的人读服务名（例如 `本机端点` / `本地 HTTP API` / `MCP HTTP`） */
  label?: string
}

/**
 * 只监听回环地址；返回**实际**端口（`port: 0` 时是内核挑的）。
 *
 * 端口被占是最常见的启动失败：这里把 Node 原始的 `EADDRINUSE` 换成可操作的说明，
 * 不让用户对着一行 errno 猜。`EACCES`（低端口/权限）同样给出下一步。
 */
export function listenOnLoopback(server: Server, options: ListenOnLoopbackOptions): Promise<number> {
  const { host, port, label } = options
  assertLoopbackBindHost(host)
  const prefix = label ? `${label}端口` : '端口'
  return new Promise<number>((resolve, reject) => {
    const onError = (error: any): void => {
      server.removeListener('listening', onListening)
      if (error?.code === 'EADDRINUSE') {
        reject(new Error(`${prefix} ${port} 已被占用（换一个：--port，或先停掉占用的程序）`))
        return
      }
      if (error?.code === 'EACCES') {
        reject(new Error(`${prefix} ${port} 无法绑定（权限不足；请换一个大于 1024 的端口）`))
        return
      }
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    const onListening = (): void => {
      server.removeListener('error', onError)
      const address = server.address()
      resolve(typeof address === 'object' && address ? address.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

export interface GracefulShutdownOptions {
  signals?: NodeJS.Signals[]
  /** 收到信号时的附加动作（日志/提示）；真正的收尾在 `stop` 里 */
  onSignal?: (signal: NodeJS.Signals) => void
  /** 收尾期间再次收到信号时的动作（例如 `process.exit(130)` 强制退出）；不传则忽略重复信号 */
  onRepeat?: (signal: NodeJS.Signals) => void
}

/**
 * 安装 SIGINT/SIGTERM 优雅关闭钩子，返回卸载函数。
 *
 * 只处理**第一次**信号：重复 Ctrl+C 不会让 `stop` 并发跑两遍；若调用方希望"再按一次强制退出"，
 * 传 `onRepeat`。`stop` 完成后自动摘掉监听器，避免测试里反复安装把 `process` 的 listener
 * 越堆越多（`MaxListenersExceededWarning`）。退出码/是否 `process.exit` 由调用方决定——
 * 库层不替它决定进程生死。
 */
export function installGracefulShutdown(
  stop: (signal: NodeJS.Signals) => Promise<void> | void,
  options: GracefulShutdownOptions = {},
): () => void {
  const signals = options.signals ?? ['SIGINT', 'SIGTERM']
  let stopping = false
  const handlers = new Map<NodeJS.Signals, () => void>()
  const dispose = (): void => {
    for (const [signal, handler] of handlers) process.removeListener(signal, handler)
    handlers.clear()
  }
  for (const signal of signals) {
    const handler = (): void => {
      if (stopping) {
        try { options.onRepeat?.(signal) } catch { /* 强制退出回调失败不阻塞 */ }
        return
      }
      stopping = true
      try { options.onSignal?.(signal) } catch { /* 提示失败不影响收尾 */ }
      Promise.resolve()
        .then(() => stop(signal))
        .catch(() => { /* 收尾失败由调用方自己的日志承担 */ })
        .finally(dispose)
    }
    handlers.set(signal, handler)
    process.on(signal, handler)
  }
  return dispose
}

/**
 * 关闭本地 HTTP 服务，**保证在 `timeoutMs` 内返回**。
 *
 * 为什么不能只 `server.close()`：它等待所有已有连接自然结束。MCP Streamable HTTP 的
 * `GET /mcp` SSE 流、keep-alive 连接、半开请求都会让 `close` 永不回调——于是
 * SIGINT/SIGTERM 的 `await close()` 把退出卡死（WP6 审核实测的回归）。这里主动关掉
 * 空闲/活动连接，并加超时兜底；超时只是不再等待（调用方仍可退出），不会泄漏监听器。
 */
export function closeHttpServer(server: Server, timeoutMs = 500): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve()
    }
    timer = setTimeout(finish, timeoutMs)
    timer.unref?.()
    try {
      server.close(() => finish())
    } catch {
      finish()
    }
    try { (server as any).closeIdleConnections?.() } catch { /* 忽略：最老版本 Node 没有 */ }
    try { (server as any).closeAllConnections?.() } catch { /* 忽略：最老版本 Node 没有 */ }
  })
}
