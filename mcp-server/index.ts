#!/usr/bin/env npx tsx
/**
 * WeFlow MCP Server — 让 Claude Code 等 AI Agent 直接查询知识库。
 *
 * 启动: npx tsx mcp-server/index.ts                          （stdio，默认）
 *      npx tsx mcp-server/index.ts --http --token=<随机串>    （HTTP，只绑回环）
 *
 * 两条传输的工具集**完全一样**（同一张 `TOOL_DEFS` 派生表），变的只是搬运动作的方式。
 * HTTP 那条的边界（必须带令牌、只绑回环、DNS 重绑定防护）在 `httpConfig.ts` / `http.ts`，
 * 理由与用法写在 docs/MCP.md 的「HTTP 传输」一节。
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js'
import { readFileSync, readdirSync, existsSync, statSync } from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { safeChildPath, safeDate } from '../src/utils/mcpSecurity.js'
import { resolveOutputRoot } from '../src/utils/outputRoot.js'
import { chatService } from '../src/services/chatService.js'
import { createWeFlowEnvelope } from '../src/services/messageContract.js'
import { buildReadMeta } from '../src/services/readCoverage.js'
import { resolveHttpOptions } from './httpConfig.js'
import { startHttpServer } from './http.js'
import { installGracefulShutdown } from '../src/core/localHttp.js'
import {
  canonicalizeExposedToolName,
  exposeCanonicalToolName,
  resolveToolNaming,
} from './toolNaming.js'
import { readImageForMcp } from './readImageTool.js'
import { readAttachmentForMcp } from './readAttachmentTool.js'
import { runPythonJson } from '../src/services/pythonBridge.js'
import { warmupForMcp } from '../src/services/localDaemon.js'
import { annotationsForTool } from './toolAnnotations.js'
import { MCP_SERVER_INSTRUCTIONS } from './instructions.js'
import {
  listResourceTemplates,
  listStaticResources,
  readStaticResource,
} from './resources.js'
import { getStaticPrompt, listStaticPrompts } from './prompts.js'
import { redactWxidStrings, sanitizeStorageOverview } from './redact.js'
import { collectNewMessages, normalizeNewMessagesBoundary } from '../src/services/newMessagesService.js'
import { resolveSince } from '../src/utils/dateRange.js'

// ---- 微信公众号文章抓取 ----


/** 简单的 HTML → Markdown 转换（处理微信文章常见结构） */
import { boundedToolInteger, dailySourceGapNote, executeTool } from '../src/services/assistantTools.js'
import { entryPolicy, toolsForEntry } from '../src/services/assistantOrchestration.js'
import { AssistantMemory } from '../src/services/assistantMemory.js'
import { PLUGIN_TOOL_PREFIX, callPluginTool, closePlugins, listPluginTools } from '../src/services/pluginService.js'

// ---- 本地微信数据工具 (复用 assistant 工具层, 微信 bot / MCP server 同源) ----
// MCP 无微信用户身份, 记忆固定挂 'mcp' 用户下; 与 assistant 守护进程共用同一持久化文件
//
// `requiresConfirm` 是**这条路独有的边界**：MCP 客户端是别人家的进程，它那边谁也看不到
// 这一轮是在什么上下文里决定调用的。所以凡是"会把用户数据送出去"的工具（目前是
// `draft_reply`：把一段对话发给两个云端模型），机器调用默认只给预览，要显式带
// `confirm: true` 才真出境。面板/微信那条路不置这一位。
const mcpMemory = new AssistantMemory()
const MCP_TOOL_CTX = { userId: 'mcp', memory: mcpMemory, requiresConfirm: entryPolicy('mcp').requiresConfirm }

/** assistant 工具 (OpenAI function 格式) → MCP 工具格式; get_stats 并入现有 wechat.get_stats */
// 手写表曾经有一份 `get_stats`（把知识库统计与本地数据拼起来），它由助手那边的同名工具
// 一并承担了，所以这里不再排除派生项——两处各报一半正是"同一个名字两个答案"的来源。
const ASSISTANT_TOOLS = toolsForEntry('mcp')
  .map(t => ({
    name: `wechat.${t.function.name}`,
    description: t.function.description,
    inputSchema: t.function.parameters,
  }))

// **与 CLI 写数据用同一个根**：全局安装时包目录属于 root、不可写，CLI 会退回
// `~/.weflow-cli/output`；MCP 若仍读 `<包>/output` 就会读不到任何用户数据。
// `resolveOutputRoot()` 的顺序是：WEFLOW_OUTPUT_DIR > 包内 output（可写时）> home 回退，
// 所以源码用户的路径完全不变，只有全局安装时才纠正到与 CLI 一致的位置。
const OUTPUT_ROOT = resolveOutputRoot()
const BIZ_DAILY = join(OUTPUT_ROOT, 'biz-daily')
// **两个概念目录**：`Wiki/Concepts` 是公众号文章线的，`Chat/Concepts` 是聊天线的
// （用户要求两条线分开）。这里必须两个都带上——只留一个的话，另一半概念页会**静默地查不到**，
// 工具照样返回"未找到概念"。与 `src/services/assistantTools.ts` 的 `VAULT_WIKI_DIRS`、
// 以及 `scripts/_utils.py` 的 `CONCEPT_DIRS` 是同一份清单，`test/concept-dirs-agreement.test.ts` 钉住。
const VAULT_WIKI_DIRS = [
  join(OUTPUT_ROOT, 'wechat-vault', 'Wiki', 'Concepts'),
  join(OUTPUT_ROOT, 'wechat-vault', 'Chat', 'Concepts'),
]
const VAULT_WIKI = VAULT_WIKI_DIRS[0]
const VAULT_INDEX = join(OUTPUT_ROOT, 'wechat-vault', 'Wiki', '00-Overview.md')
const VAULT_CHAT_INDEX = join(OUTPUT_ROOT, 'wechat-vault', 'Chat', '00-Overview.md')
const REVIEWS = join(OUTPUT_ROOT, 'reviews', 'Daily')
const MCP_MESSAGE_LIMIT_DEFAULT = 100
const MCP_MESSAGE_LIMIT_MAX = 1000

function parseMessageDate(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const date = safeDate(value)
  if (!date) throw new Error(`${label} 必须是有效的 YYYY-MM-DD 日期`)
  const [year, month, day] = date.split('-').map(Number)
  const start = new Date(year, month - 1, day)
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) {
    throw new Error(`${label} 必须是有效的日历日期`)
  }
  return Math.floor(start.getTime() / 1000)
}

async function resolveMcpTalker(input: unknown): Promise<string> {
  const contact = String(input || '').trim()
  if (!contact) throw new Error('contact 不能为空')
  // Resolve every input (including wxid / @chatroom) through the read-filtered
  // session list. A hidden chat and a nonexistent chat then fail with the exact
  // same error; an explicit wxid cannot bypass readVisibility.
  const sessions = await chatService.listSessions(contact, 50)
  const exact = sessions.filter(session => session.username === contact || session.displayName === contact)
  if (exact.length === 1) return exact[0].username
  if (exact.length > 1 || sessions.length > 1) throw new Error('contact 匹配到多个会话，请使用会话 ID')
  if (sessions.length === 1) return sessions[0].username
  throw new Error('未找到对应会话，请使用会话 ID 或准确的会话名称')
}

async function exportMessagesForMcp(args: Record<string, any>): Promise<string> {
  const limit = args.limit === undefined ? MCP_MESSAGE_LIMIT_DEFAULT : Number(args.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > MCP_MESSAGE_LIMIT_MAX) {
    throw new Error(`limit 必须是 1-${MCP_MESSAGE_LIMIT_MAX} 的整数`)
  }
  const from = parseMessageDate(args.from, 'from')
  const toStart = parseMessageDate(args.to, 'to')
  const to = toStart === undefined ? undefined : toStart + 24 * 60 * 60 - 1
  if (from !== undefined && to !== undefined && from > to) throw new Error('from 不能晚于 to')

  const talker = await resolveMcpTalker(args.contact)
  // B3：和 CLI/助手读同一条详细读，把分片覆盖回执（可选 meta）附在信封外层；
  // 读失败不再伪装成空消息——原字段不变，只增不改。
  const svc = chatService as any
  let messages: any[]
  let meta
  let failure: { code: string; message: string; next: string } | undefined
  if (typeof svc.getMessagesInRangeDetailed === 'function') {
    const detailed = await svc.getMessagesInRangeDetailed(talker, limit, from, to)
    messages = Array.isArray(detailed?.messages) ? detailed.messages : []
    meta = buildReadMeta({
      shards: detailed?.shards,
      failure: Boolean(detailed?.failure),
      truncatedEarly: detailed?.truncatedEarly === true,
    })
    if (detailed?.failure) {
      failure = {
        code: String(detailed.failure.code || 'query-failed'),
        message: String(detailed.failure.message || '读取失败'),
        next: String(detailed.failure.next || 'weflow-cli check --deep --json'),
      }
    }
  } else {
    messages = await chatService.getMessagesInRange(talker, limit, from, to)
    meta = buildReadMeta({})
  }
  const envelope = createWeFlowEnvelope(messages, new Date().toISOString(), {
    requestedFrom: from,
    requestedTo: to,
    requestedLimit: limit,
  })
  return JSON.stringify({
    ...envelope,
    meta,
    ...(failure ? { failure } : {}),
  }, null, 2)
}

function parseFrontmatter(text: string): Record<string, any> {
  if (!text.startsWith('---')) return {}
  const end = text.indexOf('---', 3)
  if (end === -1) return {}
  const fm: Record<string, any> = {}
  for (const line of text.slice(3, end).split('\n')) {
    const idx = line.indexOf(':')
    if (idx === -1) continue
    const key = line.slice(0, idx).trim()
    let val = line.slice(idx + 1).trim()
    if (val.startsWith('[') && val.endsWith(']')) {
      fm[key] = val.slice(1, -1).split(',').map(v => v.trim().replace(/['"]/g, ''))
    } else if (val.startsWith('"') && val.endsWith('"')) {
      fm[key] = val.slice(1, -1)
    } else {
      fm[key] = val
    }
  }
  return fm
}

function scanArticles(): any[] {
  const results: any[] = []
  if (!existsSync(BIZ_DAILY)) return results
  for (const dateDir of readdirSync(BIZ_DAILY).sort().reverse()) {
    const dp = join(BIZ_DAILY, dateDir)
    if (!statSync(dp).isDirectory()) continue
    for (const topic of readdirSync(dp)) {
      const tp = join(dp, topic)
      if (!statSync(tp).isDirectory()) continue
      for (const file of readdirSync(tp)) {
        if (!file.endsWith('.md') || file === 'README.md') continue
        const content = readFileSync(join(tp, file), 'utf-8')
        const fm = parseFrontmatter(content)
        results.push({
          ...fm,
          file: join(dateDir, topic, file),
          dateDir,
        })
      }
    }
  }
  return results
}

function searchArticles(args: Record<string, any>): string {
  let articles = scanArticles()
  if (args.keyword) {
    const kw = String(args.keyword).toLowerCase()
    articles = articles.filter(a =>
      (a.title || '').toLowerCase().includes(kw) ||
      (a.source || '').toLowerCase().includes(kw) ||
      (a.tags || []).some((t: string) => t.toLowerCase().includes(kw))
    )
  }
  if (args.topic) {
    articles = articles.filter(a => a.topic === args.topic)
  }
  if (args.date) {
    articles = articles.filter(a => a.dateDir === args.date)
  }
  const limit = boundedToolInteger(args.limit, 20, 100)
  const top = articles.slice(0, limit)
  if (!top.length) return '未找到匹配文章'
  return top.map(a =>
    `- [${a.date}] **${a.title || '(无标题)'}** — ${a.source || ''} [${a.topic || ''}] [${(a.tags || []).join(', ')}]\n  ${(a.description || '').slice(0, 120)}`
  ).join('\n\n')
}

/** 整数参数校验（0 也允许的那种；越界抛错，由调用处转成文本）。 */
function intOption(args: Record<string, any>, name: string, fallback: number, min: number, max: number): number {
  const raw = args?.[name]
  if (raw === undefined || raw === null || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} 必须是 ${min}-${max} 的整数`)
  }
  return value
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 只读脚本工具的通用返回：成功给 JSON 文本，失败给可读原因（不带本机路径/密钥）。 */
async function readonlyScriptTool(
  script: string, argv: string[], label: string, timeoutMs = 120_000,
): Promise<CallToolResult> {
  const r = await runPythonJson<Record<string, unknown>>(script, ['--json', ...argv], { timeoutMs })
  if (!r.ok) {
    return { content: [{ type: 'text', text: `(${label}失败：${String(r.error || '脚本没有给出原因').slice(0, 200)})` }] }
  }
  return { content: [{ type: 'text', text: JSON.stringify(redactWxidStrings(r.data), null, 2) }] }
}

/** 建一个 MCP Server（工具表与处理器）。stdio 与 HTTP 两条传输都用它，**每次都新建**无状态。 */
export function buildServer(): Server {
  const server = new Server(
    { name: 'weflow-mcp', version: '1.0.0' },
    {
      capabilities: { tools: {}, resources: {}, prompts: {} },
      instructions: MCP_SERVER_INSTRUCTIONS,
    }
  )
  // 工具名风格：默认 wechat.*；严格客户端可用 --tool-prefix/--tool-sep 或 WEFLOW_MCP_TOOL_SEP（issue #29 / P0-1）。
  const toolNaming = resolveToolNaming(process.env, process.argv.slice(2))

  // **插件工具是动态的**：`plugin.<id>.<tool>` 由本机已启用的插件决定，没有插件时这一项为空，
  // 所以默认行为与加入插件机制前逐字相同。一个起不来的插件只会让它自己那几条消失，
  // 不会让整张工具表报错（D-137）。
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    let pluginTools: Awaited<ReturnType<typeof listPluginTools>> = []
    try {
      pluginTools = await listPluginTools()
    } catch {
      pluginTools = []
    }
    const tools = [
      {
        name: 'wechat.search_articles',
        description: '搜索知识库文章（可按关键词/主题/日期过滤）',
        inputSchema: {
          type: 'object',
          properties: {
            keyword: { type: 'string', description: '搜索关键词（标题/来源/标签）' },
            topic: { type: 'string', description: '主题: AI | 学术 | 新闻 | 文学 | 投资' },
            date: { type: 'string', description: '日期 YYYY-MM-DD' },
            limit: { type: 'number', description: '返回数量，默认20' },
          },
        },
      },
      {
        name: 'wechat.get_daily',
        description: '获取指定日期的公众号日报',
        inputSchema: {
          type: 'object',
          properties: {
            date: { type: 'string', description: '日期 YYYY-MM-DD，默认最新' },
          },
        },
      },
      {
        name: 'wechat.get_concept',
        description: '获取某个概念的详细 Wiki 页',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '概念名，如 RAG、Agent' },
          },
          required: ['name'],
        },
      },
      {
        name: 'wechat.export_messages',
        description: '以 weflow-message/v1 JSON 返回指定会话的本地消息。只读，不返回数据库路径、密钥或配置。',
        inputSchema: {
          type: 'object',
          properties: {
            contact: { type: 'string', description: '会话 ID，或唯一匹配的会话名称' },
            limit: { type: 'number', description: '返回上限，默认 100，最大 1000' },
            from: { type: 'string', description: '起始日期 YYYY-MM-DD（含当天）' },
            to: { type: 'string', description: '结束日期 YYYY-MM-DD（含当天）' },
          },
          required: ['contact'],
        },
      },
      {
        name: 'wechat.read_image',
        description: '按会话 + 消息 local_id（或磁盘文件名里的 file_id）取一条聊天消息里的图片（只读本机；以 MCP image 内容块直接返回，不导出整段会话）。'
          + 'local_id 与 file_id 二选一；带 verify:true 时先核对 file_id 被本会话的图片消息引用（默认不查消息行）。'
          + '取不到时会说明原因（本机没有副本 / 微信没在运行所以看不到）。',
        inputSchema: {
          type: 'object',
          properties: {
            contact: { type: 'string', description: '会话 ID，或唯一匹配的会话名称' },
            local_id: { type: 'number', description: '消息的 local_id（wechat.export_messages 或助手消息里的编号）；与 file_id 二选一' },
            file_id: { type: 'string', description: '磁盘文件名里的 file_id（32 位十六进制；也可传 <hex>.dat / <hex>_t.dat 或路径，只取文件名里的那串）；与 local_id 二选一' },
            verify: { type: 'boolean', description: '仅用于 file_id：先核对这个 file_id 被本会话的图片消息引用（默认 false，不查消息行）；local_id 本身已定位到消息' },
          },
          required: ['contact'],
        },
      },
      {
        name: 'wechat.read_attachment',
        description: '按会话 + 消息 local_id（或 file_id / 附件 md5）读取一条消息的附件：图片返回 image 块、语音（SILK→WAV）返回 audio 块、文件/视频返回 MCP 嵌入资源（blob，≤8 MiB）。只读本机，不导出整段会话。',
        inputSchema: {
          type: 'object',
          properties: {
            contact: { type: 'string', description: '会话 ID，或唯一匹配的会话名称' },
            local_id: { type: 'number', description: '消息的 local_id；与 file_id 二选一' },
            file_id: { type: 'string', description: '磁盘文件名里的 file_id / 附件 md5（32 位十六进制）；与 local_id 二选一' },
          },
          required: ['contact'],
        },
      },
      {
        name: 'wechat.storage_overview',
        description: '微信数据目录磁盘占用盘点（只读，按类别汇总；可选 top 列图片缓存最大的会话）。返回 weflow-storage/v1 JSON。',
        inputSchema: {
          type: 'object',
          properties: {
            top: { type: 'number', description: '列图片缓存最大的 N 个会话（0-100，默认 0）' },
          },
        },
      },
      {
        name: 'wechat.bonds',
        description: '关系温度：谁在冷却、谁在变热、谁只有微信这一条线（只读本地库，不联网、不调模型）。',
        inputSchema: {
          type: 'object',
          properties: {
            days: { type: 'number', description: '看最近多少天（1-3650，默认 30）' },
            top: { type: 'number', description: '每组列几条（1-50，默认 12）' },
          },
        },
      },
      {
        name: 'wechat.promises',
        description: '欠账清单：我说过要给谁做什么、后来做了没有（规则判定，带原话与后续证据；只读本地库）。',
        inputSchema: {
          type: 'object',
          properties: {
            days: { type: 'number', description: '最近多少天（1-3650，默认 60）' },
            limit: { type: 'number', description: '最多列几条（1-200，默认 30）' },
            talker: { type: 'string', description: '只看某个会话（wxid 或昵称子串）' },
          },
        },
      },
      {
        name: 'wechat.leads',
        description: '线索雷达：聊天里的报价/采购/合作/需求信号，带原话与跟进状态（规则判定，不调模型；只读本地库）。',
        inputSchema: {
          type: 'object',
          properties: {
            days: { type: 'number', description: '最近多少天（1-3650，默认 30）' },
            min_score: { type: 'number', description: '最低分（0-100，默认 2）' },
            limit: { type: 'number', description: '最多列几条（1-200，默认 20）' },
          },
        },
      },
      {
        name: 'wechat.annual_report',
        description: '某年的本地年度报告结构化统计（只读、不调用 AI、不写文件、不返回路径）：活跃天数/最长连续/夜猫比例/高峰日/时/星期/月/月度/小时/热力/类型/表情/回复时长（找不到自己 id 时为 null）/最常聊的私聊与群/跳过的分片。默认今年。',
        inputSchema: {
          type: 'object',
          properties: {
            year: { type: 'number', description: '年份（1970-2100，默认今年）' },
          },
        },
      },
      {
        name: 'wechat.get_new_messages',
        description: '按时间窗跨会话取新消息（本地只读）。返回可续传 cursor{since,boundary}；把 cursor 原样传回可避免重复/漏。可选 contact 只看一个会话。',
        inputSchema: {
          type: 'object',
          properties: {
            since: { type: 'string', description: '相对时间 30m/1h/24h/7d 或 YYYY-MM-DD（默认 1h）' },
            contact: { type: 'string', description: '只看某个会话（会话 ID 或唯一匹配的名称）' },
            limit: { type: 'number', description: '最多返回几条（1-500，默认 50）' },
            cursor: {
              type: 'object',
              description: '上次返回的 cursor（可选；给了就优先于 since）',
              properties: {
                since: { type: 'number' },
                boundary: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      },
      // ---- 本地微信数据 (与 weflow-cli assistant / 微信 bot 共享工具层) ----
      ...ASSISTANT_TOOLS,
      ...pluginTools.map(tool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema as any,
      })),
    ].map(tool => {
      const annotations = annotationsForTool(tool.name)
      return {
        ...tool,
        ...(annotations ? { annotations } : {}),
        name: exposeCanonicalToolName(tool.name, toolNaming),
      }
    })
    return { tools }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name: requestedName, arguments: args = {} } = request.params
    const name = canonicalizeExposedToolName(requestedName, toolNaming)

    try {
      switch (name) {
        case 'wechat.search_articles':
          return { content: [{ type: 'text', text: searchArticles(args) }] }

        case 'wechat.get_daily': {
          const dates = existsSync(BIZ_DAILY) ? readdirSync(BIZ_DAILY).sort().reverse() : []
          if (args.date && !safeDate(args.date)) return { content: [{ type: 'text', text: '日期无效，请使用 YYYY-MM-DD' }] }
          const date = safeDate(args.date) || dates.find(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) || ''
          const readme = safeChildPath(BIZ_DAILY, join(date, 'README.md'))
          if (!readme || !existsSync(readme)) return { content: [{ type: 'text', text: `未找到 ${date} 的日报` }] }
          let text = readFileSync(readme, 'utf-8')
          // B3：旧日报的 README 里没有来源状态时，从结构化文件补一句「失败/未更新」缺口；
          // 新日报已由 README 自带来源状态，不重复贴。
          const articlesPath = safeChildPath(BIZ_DAILY, join(date, '.articles.json'))
          if (articlesPath && existsSync(articlesPath) && !text.includes('来源状态')) {
            try {
              const gap = dailySourceGapNote(JSON.parse(readFileSync(articlesPath, 'utf-8')))
              if (gap) text += `\n\n[来源缺口] ${gap}`
            } catch { /* 结构化文件坏了：正文照旧返回，不编造来源状态 */ }
          }
          return { content: [{ type: 'text', text }] }
        }


        case 'wechat.get_concept': {
          const name = String(args.name)
          if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
            return { content: [{ type: 'text', text: '概念名无效' }] }
          }
          // **两条线各留一张同名页是设计**（用户要求两个概念命名空间分开）。只回第一条
          // 会让人以为另一条没有这个概念 —— 所以同名的都要说出来，并指明回的是哪一张。
          const found: string[] = []
          for (const dir of VAULT_WIKI_DIRS) {
            for (const ext of ['', '.md']) {
              const path = safeChildPath(dir, name + ext)
              if (path && existsSync(path)) { found.push(path); break }
            }
          }
          if (found.length) {
            const text = readFileSync(found[0], 'utf-8')
            if (found.length === 1) return { content: [{ type: 'text', text }] }
            // 用**目录名**说清是哪条线（`Wiki/Concepts` / `Chat/Concepts`）：这里不再自己
            // 写一份"文章线/聊天线"的名单 —— 那份在 `_utils.LINE_LABELS` 与助手里各有一份，
            // 已经有测试钉着两边一致，再来第三份就是三处要一起改。
            const rel = (p: string): string => {
              const dir = VAULT_WIKI_DIRS.find(d => p.startsWith(d))
              return dir ? dir.split(/[\\/]/).slice(-2).join('/') : p
            }
            const where = found.map(rel)
            return { content: [{ type: 'text', text:
              `（这个概念两条线都有：${where.join('、')}；下面是第一条 ${where[0]}）\n\n${text}` }] }
          }
          // Fuzzy search
          for (const dir of VAULT_WIKI_DIRS) {
            if (!existsSync(dir)) continue
            for (const f of readdirSync(dir)) {
              if (f.includes(name)) {
                const path = safeChildPath(dir, f)
                if (path) return { content: [{ type: 'text', text: readFileSync(path, 'utf-8') }] }
              }
            }
          }
          return { content: [{ type: 'text', text: `未找到概念: ${name}` }] }
        }







        case 'wechat.export_messages': {
          return { content: [{ type: 'text', text: await exportMessagesForMcp(args) }] }
        }

        case 'wechat.read_image': {
          return await readImageForMcp(args, resolveMcpTalker)
        }

        case 'wechat.read_attachment': {
          return await readAttachmentForMcp(args, resolveMcpTalker)
        }

        case 'wechat.storage_overview': {
          try {
            const top = intOption(args, 'top', 0, 0, 100)
            const argv = top > 0 ? ['--top', String(top)] : []
            const r = await runPythonJson<Record<string, any>>('storage.py', ['--json', ...argv], { timeoutMs: 300_000 })
            if (!r.ok) return { content: [{ type: 'text', text: `(存储盘点失败：${String(r.error || '脚本没有给出原因').slice(0, 200)})` }] }
            const data = sanitizeStorageOverview(r.data || {})   // 去掉 accountDir / raw wxid
            return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] }
          } catch (error) {
            return { content: [{ type: 'text', text: `参数错误：${errorText(error)}` }] }
          }
        }

        case 'wechat.bonds': {
          try {
            const days = intOption(args, 'days', 30, 1, 3650)
            const top = intOption(args, 'top', 12, 1, 50)
            return await readonlyScriptTool('bonds.py', ['--days', String(days), '--top', String(top)], '关系温度')
          } catch (error) {
            return { content: [{ type: 'text', text: `参数错误：${errorText(error)}` }] }
          }
        }

        case 'wechat.promises': {
          try {
            const days = intOption(args, 'days', 60, 1, 3650)
            const limit = intOption(args, 'limit', 30, 1, 200)
            const argv = ['--days', String(days), '--limit', String(limit)]
            const talker = String(args.talker ?? '').trim().slice(0, 100)
            if (talker) argv.push('--talker', talker)
            return await readonlyScriptTool('promises.py', argv, '欠账清单')
          } catch (error) {
            return { content: [{ type: 'text', text: `参数错误：${errorText(error)}` }] }
          }
        }

        case 'wechat.leads': {
          try {
            const days = intOption(args, 'days', 30, 1, 3650)
            const minScore = intOption(args, 'min_score', 2, 0, 100)
            const limit = intOption(args, 'limit', 20, 1, 200)
            return await readonlyScriptTool(
              'leads.py', ['--days', String(days), '--min-score', String(minScore), '--limit', String(limit)], '线索雷达')
          } catch (error) {
            return { content: [{ type: 'text', text: `参数错误：${errorText(error)}` }] }
          }
        }

        case 'wechat.annual_report': {
          try {
            const year = intOption(args, 'year', new Date().getFullYear(), 1970, 2100)
            const r = await runPythonJson<Record<string, any>>(
              'annual_report.py', [String(year), '--format', 'json', '--skip-ai'], { timeoutMs: 180_000 })
            if (!r.ok) {
              return { content: [{ type: 'text', text: `(年度报告失败：${String(r.error || '脚本没有给出原因').slice(0, 200)})` }] }
            }
            return { content: [{ type: 'text', text: JSON.stringify(redactWxidStrings(r.data), null, 2) }] }
          } catch (error) {
            return { content: [{ type: 'text', text: `参数错误：${errorText(error)}` }] }
          }
        }

        case 'wechat.get_new_messages': {
          try {
            let talker = ''
            if (args.contact) talker = await resolveMcpTalker(args.contact)
            const cursor = args.cursor && typeof args.cursor === 'object' ? args.cursor as any : undefined
            const since = cursor && Number.isFinite(Number(cursor.since))
              ? Number(cursor.since)
              : (resolveSince(args.since ?? '1h') ?? resolveSince('1h')!)
            const limit = intOption(args, 'limit', 50, 1, 500)
            // B3：不静默截断边界（旧实现 .slice(0,500) 会丢同一秒后续已交付 identity，
            // 造成重复投递/原地打转）。规范化去重后保留全部；超过安全上限显式失败。
            const boundary = normalizeNewMessagesBoundary(cursor?.boundary)
            const r = await collectNewMessages({ since, talker: talker || undefined, limit, boundary })
            return { content: [{ type: 'text', text: JSON.stringify(redactWxidStrings(r), null, 2) }] }
          } catch (error) {
            return { content: [{ type: 'text', text: `(获取新消息失败：${errorText(error)})` }] }
          }
        }

        default: {
          // 插件工具先分流：确认门与转发都在 `pluginService`，这里不要自己再判一遍。
          if (name.startsWith(PLUGIN_TOOL_PREFIX)) {
            return { content: [{ type: 'text', text: await callPluginTool(name, args as Record<string, unknown>) }] }
          }
          // assistant 工具层统一分发 (wechat.list_sessions / wechat.get_messages / ...)
          if (name.startsWith('wechat.')) {
            const text = await executeTool(name.slice('wechat.'.length), args, MCP_TOOL_CTX)
            return { content: [{ type: 'text', text }] }
          }
          return { content: [{ type: 'text', text: `未知工具: ${name}` }] }
        }
      }
    } catch {
      return { content: [{ type: 'text', text: '工具执行失败，请检查输入、本地配置或运行状态' }] }
    }
  })

  // ---- Resources（只读文档入口；成品在 output 根下，不返回本机路径） ----
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: listStaticResources(),
  }))

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: listResourceTemplates(),
  }))

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri
    return { contents: [readStaticResource(uri, OUTPUT_ROOT)] }
  })

  // ---- Prompts（提示词模板；只返回文本，不执行工具） ----
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: listStaticPrompts(),
  }))

  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    return getStaticPrompt(
      request.params.name,
      request.params.arguments as Record<string, string> | undefined,
    )
  })

  return server
}

/**
 * 传输在这里选。**默认 stdio**（与以前逐字相同）；给 `--http` 或 `WEFLOW_MCP_HTTP` 才走 HTTP。
 * 判定的规则在 `httpConfig.ts`（纯函数、有测试）：必须带令牌、只绑回环、默认不开。
 */
/** 显式启动入口：给 `mcp-entry.mjs` 这类薄包装用（它们不是"被当脚本跑"，下面的 guard 不成立）。 */
export async function startServer() {
  // P1-1：后台预热 daemon（不阻塞、不写 stdout；WEFLOW_DAEMON=0 / WEFLOW_WARMUP=0 可关）。
  void warmupForMcp().catch(() => {})
  // 插件是**子进程**：本服务退出时不关，它们会留在后台。所以两条传输都在这里收尾。
  let closing = false
  let runningHttp: Awaited<ReturnType<typeof startHttpServer>> | null = null
  const shutdown = async (code: number) => {
    if (closing) return
    closing = true
    try { await runningHttp?.close() } catch { /* HTTP 连接收尾失败也要退出 */ }
    try { await closePlugins() } catch { /* 关不掉也要退出 */ }
    process.exit(code)
  }
  // 与 `serve` / `assistant run` 共用同一套信号钩子（WP6）：只处理第一次信号。
  // 收尾期间再次 Ctrl+C 直接退出（130），避免任何未预期阻塞让用户只能强杀。
  installGracefulShutdown(async () => shutdown(0), { onRepeat: () => process.exit(130) })

  const opts = resolveHttpOptions(process.env, process.argv.slice(2))
  if (!opts) {
    await buildServer().connect(new StdioServerTransport())
    return
  }
  const running = await startHttpServer(opts, buildServer, (line) => process.stderr.write(line + '\n'))
  runningHttp = running
  const { url } = running
  // **令牌一个字符都不打印**：日志会被翻、会被贴进 issue。只报地址与"用什么连"。
  process.stderr.write(
    `WeFlow MCP 已监听 ${url}\n`
    + `  只绑 ${opts.host}（回环），需要 Authorization: Bearer <令牌>\n`
    + '  客户端配置见 docs/MCP.md 的「HTTP 传输」一节\n',
  )
}

// 只在**被当脚本跑**时启动。被 `import`（测试要 `buildServer`）就只拿工厂，别顺手起一个服务 ——
// 否则 `npm test` 会挂在一个等 stdin 的 stdio 服务上。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((error) => {
    process.stderr.write(`启动失败: ${error?.message ?? error}\n`)
    process.exit(1)
  })
}
