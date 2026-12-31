/**
 * MCP 工具的 `annotations`（协议提示，**只是提示**，不是安全边界）。
 *
 * 参考 wx-cli-again（30 tools + annotations）与 MCP 规范：
 * - `readOnlyHint`：工具不改动环境（本地缓存写入算实现细节，不改用户数据/微信库的标 true）；
 * - `destructiveHint`：可能删除/覆盖用户数据；
 * - `idempotentHint`：重复调用结果一致（联网/LLM 生成的标 false）；
 * - `openWorldHint`：会与外部世界交互（发到云端模型、访问网络）。
 *
 * 键是**去掉 `wechat.` 前缀的短名**；`annotationsForTool()` 兼容规范名（`wechat.xxx`）与
 * `plugin.*`（返回 undefined，让调用方不写 annotations）。新增工具时同步这里，
 * `test/mcp-protocol.test.ts` 会检查覆盖。
 */
import type { ToolAnnotations } from "@modelcontextprotocol/server";

const LOCAL_READ: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}
const NETWORK_READ: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
}
const NON_IDEMPOTENT_NETWORK: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
}
const LOCAL_WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
}

const ANNOTATIONS: Record<string, ToolAnnotations> = {
  // ---- 手写 MCP 工具（mcp-server/index.ts 的 ListTools 表） ----
  search_articles: LOCAL_READ,
  get_daily: LOCAL_READ,
  get_concept: LOCAL_READ,
  export_messages: LOCAL_READ,
  // 只读本机微信库；返回 image content block；内部缓存写到 output/.cache，不改用户数据
  read_image: LOCAL_READ,
  read_attachment: LOCAL_READ,
  storage_overview: LOCAL_READ,
  bonds: LOCAL_READ,
  promises: LOCAL_READ,
  leads: LOCAL_READ,
  get_new_messages: LOCAL_READ,
  annual_report: LOCAL_READ,

  // ---- 派生自 assistant 工具表（MCP_TOOL_DEFS）的本地只读 ----
  list_sessions: LOCAL_READ,
  get_messages: LOCAL_READ,
  search_favorites: LOCAL_READ,
  get_daily_report: LOCAL_READ,
  read_article: LOCAL_READ,
  trace_concepts: LOCAL_READ,
  concept_bridges: LOCAL_READ,
  get_sns: LOCAL_READ,
  get_todos: LOCAL_READ,
  search_messages: LOCAL_READ,
  // 本地无命中且配置了 dashscopeApiKey 时，会把查询词发给 dashscope 做语义检索（assistantTools 的兜底）；
  // 自 WF27-14 / D-291 起 MCP 路径还需 confirm:true 才会发起（annotations 只是提示，门在 executeTool）
  search_knowledge: NETWORK_READ,
  get_stats: LOCAL_READ,
  get_reading_stats: LOCAL_READ,
  search_memory: LOCAL_READ,
  list_skills: LOCAL_READ,
  read_skill: LOCAL_READ,
  list_contacts: LOCAL_READ,
  get_review: LOCAL_READ,
  get_concepts: LOCAL_READ,
  format_article: LOCAL_READ,
  list_themes: LOCAL_READ,
  lint_wiki: LOCAL_READ,
  check_skills: LOCAL_READ,
  list_topics: LOCAL_READ,
  get_topic: LOCAL_READ,

  // ---- 会访问网络 / 把文字发给云端模型的（MCP 下部分还需 confirm:true） ----
  fetch_article: NETWORK_READ,
  search_public: NETWORK_READ,
  read_favorite: NETWORK_READ,
  get_weread: NETWORK_READ,
  search_chats: NETWORK_READ,
  who_owes_reply: NETWORK_READ,
  search_semantic: NETWORK_READ,
  draft_reply: NON_IDEMPOTENT_NETWORK,

  // ---- 会写本地文件的 ----
  // 目前 `readOnlyHint=false` 的 MCP 工具就是这两个本地写文件工具；`capabilities.safety.mcpSurface.writesFiles`
  // 通过 `fileWriteToolNames()` 从同一份注解派生，不再手写单项清单（2026-12-28 审阅 B 卡）。
  export_chat: LOCAL_WRITE,
  topic_scan: LOCAL_WRITE,
}

/**
 * 业务上会写本地文件的 MCP 工具短名（`wechat.` 前缀已去掉），按字典序返回。
 *
 * 单一事实源就是本文件的 `ANNOTATIONS`：`export_chat`、`topic_scan` 标了
 * `readOnlyHint: false`。以后新增非只读工具时，注解与 `capabilities` 会一起变，
 * 不会出现“机器清单只列了一项”的漂移。
 */
export function fileWriteToolNames(): string[] {
  return Object.entries(ANNOTATIONS)
    .filter(([, a]) => a.readOnlyHint === false)
    .map(([name]) => name)
    .sort()
}

function shortToolName(name: string): string {
  return name.startsWith('wechat.') ? name.slice('wechat.'.length) : name
}

/** 返回该工具的 annotations；未知工具（含插件工具）返回 undefined（调用方不写该字段）。 */
export function annotationsForTool(name: string): ToolAnnotations | undefined {
  const hit = ANNOTATIONS[shortToolName(name)]
  return hit ? { ...hit } : undefined
}

/** 测试/文档用：已登记的短名清单。 */
export function annotatedToolNames(): string[] {
  return Object.keys(ANNOTATIONS)
}
