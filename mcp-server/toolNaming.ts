/**
 * MCP 工具的**名字风格**（issue #29 + 2026-12 生态调研 P0-1）。
 *
 * 默认 `wechat.xxx`（对现有客户端零变化）。严格客户端（Gemini / Antigravity 等要求
 * `^[a-zA-Z0-9_-]+$`）可用环境变量或启动参数切换：
 *
 * - 环境变量：`WEFLOW_MCP_TOOL_SEP=_`（或 `WEFLOW_MCP_TOOL_STYLE=underscore`）、`WEFLOW_MCP_TOOL_PREFIX=<前缀>`
 * - 启动参数：`--tool-prefix <前缀>`、`--tool-sep <. | _>`（与 wx-cli-again 的同名旗标对齐）
 *
 * 只有 `wechat.` 前缀的规范名会变；插件工具（`plugin.<id>.<tool>`）不在这里动。
 * 内部仍以规范名 `wechat.*` 分发；`exposeCanonicalToolName` / `canonicalizeExposedToolName`
 * 负责暴露名 ↔ 规范名的双向映射。纯函数，无副作用。
 */
export type ToolSeparator = '.' | '_'

export interface ToolNaming {
  /** 暴露给客户端的工具名前缀（默认 `wechat`；必须匹配 `[a-zA-Z0-9][a-zA-Z0-9_-]*`） */
  prefix: string
  /** 前缀与工具名之间、以及工具名内部的分隔符（`.` 或 `_`） */
  sep: ToolSeparator
}

function argvFlag(argv: string[] | undefined, name: string): string | undefined {
  if (!argv) return undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === name) {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) return next
      return undefined
    }
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1)
  }
  return undefined
}

export function resolveToolSeparator(env: Record<string, string | undefined>): ToolSeparator {
  const style = String(env.WEFLOW_MCP_TOOL_STYLE || '').trim().toLowerCase()
  if (style === 'underscore') return '_'
  if (style === 'dot') return '.'
  return String(env.WEFLOW_MCP_TOOL_SEP || '').trim() === '_' ? '_' : '.'
}

/** CLI 旗标 > 环境变量 > 默认（prefix=`wechat`，sep 由 `resolveToolSeparator` 定）。非法值直接抛错。 */
export function resolveToolNaming(
  env: Record<string, string | undefined>,
  argv: string[] = [],
): ToolNaming {
  const rawPrefix = argvFlag(argv, '--tool-prefix') ?? env.WEFLOW_MCP_TOOL_PREFIX ?? 'wechat'
  const prefix = String(rawPrefix || 'wechat').trim() || 'wechat'
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(prefix)) {
    throw new Error(`工具名前缀不合法（只允许字母、数字、下划线、连字符，且不能以符号开头）：${prefix}`)
  }
  const rawSep = argvFlag(argv, '--tool-sep')
  let sep: ToolSeparator
  if (rawSep !== undefined) {
    const value = String(rawSep).trim().toLowerCase()
    if (value === '_' || value === 'underscore') sep = '_'
    else if (value === '.' || value === 'dot') sep = '.'
    else throw new Error(`--tool-sep 只能是 . 或 _（或 dot / underscore）：${rawSep}`)
  } else {
    sep = resolveToolSeparator(env)
  }
  return { prefix, sep }
}

/** 内部规范名 `wechat.list_sessions` → 暴露给客户端的名字（按命名配置）。 */
export function exposeCanonicalToolName(canonical: string, naming: ToolNaming): string {
  if (!canonical.startsWith('wechat.')) return canonical
  return `${naming.prefix}${naming.sep}${canonical.slice('wechat.'.length)}`
}

/** 客户端传来的名字 → 内部规范名。只认自己暴露过的 `${prefix}${sep}` 前缀；规范点号名也兼容。 */
export function canonicalizeExposedToolName(exposed: string, naming: ToolNaming): string {
  const marker = `${naming.prefix}${naming.sep}`
  if (exposed.startsWith(marker)) return `wechat.${exposed.slice(marker.length)}`
  if (exposed.startsWith('wechat.')) return exposed
  return exposed
}

/** 旧 API（保留给已有调用/测试）：只切 `.` / `_`，前缀固定 `wechat`。 */
export function exposeToolName(canonical: string, sep: ToolSeparator): string {
  return exposeCanonicalToolName(canonical, { prefix: 'wechat', sep })
}

/** 旧 API（保留）：只切 `.` / `_`，前缀固定 `wechat`。 */
export function canonicalToolName(exposed: string, sep: ToolSeparator): string {
  const marker = `wechat${sep}`
  if (exposed.startsWith(marker)) return `wechat.${exposed.slice(marker.length)}`
  return exposed
}
