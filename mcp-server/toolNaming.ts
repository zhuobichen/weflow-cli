/**
 * MCP 工具名的**分隔符样式**（issue #29）。
 *
 * Gemini / Antigravity 这类严格客户端要求工具名满足 `^[a-zA-Z0-9_-]+$`，带点号的
 * `wechat.*` 会被整组禁用或注册失败。默认保持 `wechat.xxx`（对现有客户端零变化）；
 * 需要时由环境变量切到 `wechat_xxx`：
 *
 * - `WEFLOW_MCP_TOOL_SEP=_`
 * - 或 `WEFLOW_MCP_TOOL_STYLE=underscore`
 *
 * 只有 `wechat.` 前缀的工具名会变；插件工具（`plugin.<id>.<tool>`）不在这里动。
 * 纯函数、无副作用，`mcp-server/index.ts` 只做一次 `resolveToolSeparator(process.env)`。
 */
export type ToolSeparator = '.' | '_'

export function resolveToolSeparator(env: Record<string, string | undefined>): ToolSeparator {
  const style = String(env.WEFLOW_MCP_TOOL_STYLE || '').trim().toLowerCase()
  if (style === 'underscore') return '_'
  if (style === 'dot') return '.'
  return String(env.WEFLOW_MCP_TOOL_SEP || '').trim() === '_' ? '_' : '.'
}

/** 内部规范名 `wechat.list_sessions` → 暴露给客户端的名字。 */
export function exposeToolName(canonical: string, sep: ToolSeparator): string {
  if (sep === '.' || !canonical.startsWith('wechat.')) return canonical
  return `wechat${sep}${canonical.slice('wechat.'.length)}`
}

/** 客户端传来的名字 → 内部规范名。只认自己暴露过的 `wechat<sep>` 前缀。 */
export function canonicalToolName(exposed: string, sep: ToolSeparator): string {
  if (sep === '.' || !exposed.startsWith(`wechat${sep}`)) return exposed
  return `wechat.${exposed.slice(`wechat${sep}`.length)}`
}
