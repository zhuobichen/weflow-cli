/**
 * MCP 的 **HTTP 传输**（Streamable HTTP）。stdio 那条路一个字没动，这是**另一条**路。
 *
 * 为什么要它：stdio 只能被"能起进程"的客户端用（Claude Code、IDE 插件）。HTTP 那条路在
 * 生态里已是常态——chatlog 就是拿 Streamable HTTP / SSE 把同一批查询能力摊出来的，于是浏览器型
 * 客户端、常驻服务、多个客户端同时连都能用。工具集**完全一样**（同一张 `TOOL_DEFS` 派生表），
 * 变的只是搬运动作的方式。
 *
 * 三道边界（判定在 `httpConfig.ts`，纯函数、有测试）：
 * 1. **默认不开**：不给 `--http` 就是 stdio，行为与以前逐字相同。
 * 2. **必须带令牌**，且**只绑回环**（远程走 SSH 隧道，见 docs/MCP.md）。
 * 3. **打开 DNS 重绑定防护**：SDK 的默认是 `false`，而本机 HTTP 服务最现实的攻击面就是
 *    "你正在浏览的某个网页往 127.0.0.1 发请求"。打开后 Host 头必须对得上，带 Origin 的
 *    浏览器请求也必须在白名单里。
 *
 * 采用**无状态**模式（每个请求一套 server 实例）：这一层只有只读查询，没有要跨请求维持的
 * 会话，无状态就没有"会话之间串了"这类问题。
 *
 * 双代协议（WF27-15 / D-292）：按 v2 SDK 迁移指南的 **`isLegacyRequest` 手工路由**模式，
 * 两代各用各的传输，旧版响应形状不变：
 * - **modern（2026-07-28）**：`createMcpHandler(factory, { legacy: 'reject', responseMode: 'json' })`
 *   服务带 `_meta` envelope 的请求（`server/discover`、modern `tools/list` / `tools/call`），
 *   每请求新建一套 `PerRequestHTTPServerTransport`，结果带 `resultType` / 缓存元数据；
 * - **legacy（2025 时代）**：保留原来的 `NodeStreamableHTTPServerTransport`（无状态 +
 *   `enableJsonResponse: true`），`initialize`/2025 请求的 JSON 响应与旧版逐字同形；
 * - 路由判据只用 SDK 导出的 `isLegacyRequest`（与 `createMcpHandler` 内部分类同一段代码），
 *   不自己重写；`toWebRequest` 只读一次 Node 请求体，分类后把同一份 `parsedBody` 交给对应传输；
 * - Host/Origin/令牌/路径四道边界仍在本文件、先于分类与协议处理执行，**与 era 无关**
 *   （modern 请求不会绕过任何一道）。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createMcpHandler, isLegacyRequest, type Server as McpServer } from "@modelcontextprotocol/server";
import { NodeStreamableHTTPServerTransport, toNodeHandler, toWebRequest } from "@modelcontextprotocol/node";
import { type HttpOptions } from './httpConfig.js'
import {
  allowedHostsFor,
  allowedOriginsFor,
  checkLocalRequest,
  closeHttpServer,
  isAuthorized,
  listenOnLoopback,
  writeJson,
} from '../src/core/localHttp.js'

export const MCP_HTTP_PATH = '/mcp'

export interface RunningHttpServer {
  /** 实际绑定的地址（端口传 0 时是内核挑的，所以以这里为准） */
  url: string
  port: number
  close: () => Promise<void>
}

function json(res: ServerResponse, code: number, body: unknown): void {
  writeJson(res, code, body)
}

/**
 * 起 HTTP 传输。`buildServer` 每次调用都必须返回一个**新的** Server（无状态模式每个请求一套）。
 */
export async function startHttpServer(
  opts: HttpOptions,
  buildServer: () => McpServer,
  log: (line: string) => void = () => {},
): Promise<RunningHttpServer> {
  let allowedHosts: string[] = []
  let allowedOrigins: string[] = []

  // modern 腿：只服务 2026-07-28 请求（legacy 请求由 isLegacyRequest 分流走旧传输，不进这里）。
  const modernHandler = createMcpHandler(() => buildServer(), {
    legacy: 'reject',
    // 普通调用回单个 JSON 响应（SSE 订阅流仍为 SSE），与旧版 HTTP 端点的响应形态一致。
    responseMode: 'json',
    onerror: (error) => log(`[mcp-http] 请求处理失败: ${error?.message ?? error}`),
  })
  const modernNode = toNodeHandler(modernHandler, {
    onerror: (error) => log(`[mcp-http] 请求处理失败: ${error?.message ?? error}`),
  })

  /** legacy 腿：与 WF27-15 之前逐字相同的有状态注入方式——无状态 Node 传输 + JSON 响应。 */
  const handleLegacy = async (
    req: IncomingMessage, res: ServerResponse, parsedBody?: unknown,
  ): Promise<void> => {
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,          // 无状态
      enableJsonResponse: true,               // 不强制 SSE：普通客户端拿 JSON 就好
      enableDnsRebindingProtection: true,     // SDK 默认 false，必须显式开（与上面 checkLocalRequest 双保险）
      allowedHosts,
      allowedOrigins,
    })
    const server = buildServer()
    res.on('close', () => { void transport.close(); void server.close().catch(() => {}) })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, parsedBody)
    } catch (error: any) {
      log(`[mcp-http] 请求处理失败: ${error?.message ?? error}`)
      if (!res.headersSent) {
        json(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: '内部错误' }, id: null })
      } else if (!res.writableEnded) {
        res.end()
      }
    }
  }

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // 先过统一的本地请求边界（WP6）：Host/Origin 不对的请求在鉴权与路径判断之前就拒掉。
    // SDK 自己也开着 DNS 重绑定防护，这里多一道是**同一套判据**，保证三条 Node 服务行为一致。
    const boundary = checkLocalRequest(req, { allowedHosts, allowedOrigins })
    if (!boundary.ok) {
      json(res, boundary.status, { error: boundary.error, code: boundary.code })
      return
    }
    const url = req.url ?? '/'
    if (url !== MCP_HTTP_PATH && !url.startsWith(MCP_HTTP_PATH + '?')) {
      json(res, 404, { error: 'not found', hint: `MCP 端点在 ${MCP_HTTP_PATH}` })
      return
    }
    // 令牌先判、再谈别的：没令牌的请求连"MCP 认不认识这个方法"都不该知道。
    if (!isAuthorized(req.headers.authorization, opts.token)) {
      json(res, 401, { jsonrpc: '2.0', error: { code: -32001, message: '未授权：缺少或不对的 Bearer 令牌' }, id: null })
      return
    }

    try {
      // 只读一次 Node 请求体（toWebRequest 会消费 req 流），分类与 dispatch 都用这一份：
      // - legacy 传输走 `parsedBody` 第三参（req 流已读，传输不再读它）；
      // - modern 侧 `toNodeHandler(req, res, parsedBody)` 用同一份重建 Web Request。
      const webReq = await toWebRequest(req)
      const legacy = await isLegacyRequest(webReq)
      let parsedBody: unknown
      if (req.method === 'POST') {
        try {
          const text = await webReq.clone().text()
          if (text.length > 0) parsedBody = JSON.parse(text)
        } catch { parsedBody = undefined }
      }
      if (legacy) await handleLegacy(req, res, parsedBody)
      else await modernNode(req, res, parsedBody)
    } catch (error: any) {
      if (error?.name === 'RequestBodyTooLargeError' || error?.status === 413) {
        if (!res.headersSent) {
          res.setHeader('connection', 'close')
          json(res, 413, {
            jsonrpc: '2.0',
            error: { code: -32000, message: String(error?.message || 'Payload Too Large') },
            id: null,
          })
        }
        return
      }
      log(`[mcp-http] 请求处理失败: ${error?.message ?? error}`)
      if (!res.headersSent) {
        json(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: '内部错误' }, id: null })
      } else if (!res.writableEnded) {
        res.end()
      }
    }
  }

  const httpServer: Server = createServer((req, res) => { void handler(req, res) })

  const port = await listenOnLoopback(httpServer, { host: opts.host, port: opts.port, label: 'MCP HTTP ' })
  // **绑定之后**才算白名单：端口传 0 时真实端口此刻才知道，而白名单必须用真实端口。
  allowedHosts = allowedHostsFor(opts.host, port)
  allowedOrigins = allowedOriginsFor(opts.host, port)

  const shownHost = opts.host === '::1' ? '[::1]' : opts.host
  return {
    url: `http://${shownHost}:${port}${MCP_HTTP_PATH}`,
    port,
    // `close()` 必须保证返回：MCP 的 `GET /mcp` SSE 流与 keep-alive 连接会让裸 `server.close()`
    // 永不回调；`closeHttpServer` 主动关闭连接并有超时兜底，避免 SIGINT/SIGTERM 退出挂死。
    close: async () => {
      // 关掉 modern 路径的在途交换（有界：1s 兜底），同时断开 keep-alive/SSE 连接。
      const boundedModernClose = (async () => {
        try {
          const wait = new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 1000)
            timer.unref?.()
          })
          await Promise.race([modernHandler.close().catch(() => {}), wait])
        } catch { /* 关不掉也要继续收尾 */ }
      })()
      await Promise.allSettled([closeHttpServer(httpServer), boundedModernClose])
    },
  }
}
