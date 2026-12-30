/**
 * 助手多入口编排策略（WP6）。
 *
 * 背景：`agent`（CLI）、本机面板、微信通道与 MCP 各自从不同入口进入同一套助手能力。
 * 真正的编排循环（配额、工具可用性裁剪、判断层开关、强制工具回炉、trace 记录）已经
 * 单点在 `AssistantService` 里；这个文件把**各入口的差异**也收成一张纯策略表，
 * 避免"某个入口多过一道白名单/忘了 confirm 门/用了另一套工具表"这种漂移：
 *
 * | 入口 | 来源 | 过白名单 | 配额口径 | confirm 门 | 工具面 |
 * | --- | --- | --- | --- | --- | --- |
 * | cli | `weflow-cli agent` | 否（本机 token 不是白名单） | 进程内 | 否 | 助手可用工具 |
 * | panel | 本机面板端点 | 否（端点是 token/cookie） | 进程内 | 否 | 助手可用工具 |
 * | wechat | 微信 Bot 入站 | 是（访问控制） | 进程内 | 否 | 助手可用工具 |
 * | mcp | MCP HTTP/stdio 工具调用 | 不适用（无助手问答入口） | 无（不经过助手循环） | 是 | MCP 暴露的工具 |
 *
 * **MCP 没有"问助手"入口**：它只把同一批 `wechat.*` 工具（`MCP_TOOL_DEFS`）与服务
 * 同源的 `executeTool` 交给外部客户端；因此它不消耗助手配额、也不产生助手 trace。
 * 工具可用性判据 `unavailableToolReason` 对两条路是同一条，区别只在"助手把跑不了的
 * 工具从模型工具表里藏起来，MCP 仍列出工具面但调用时会得到同一原因"。
 */
import {
  MCP_TOOL_DEFS,
  TOOL_DEFS,
  availableToolDefs,
  unavailableToolReason,
  type ToolDef,
} from './assistantTools.js'
import type { TurnTrace } from './assistantTrace.js'

export const ASSISTANT_ENTRIES = ['cli', 'panel', 'wechat', 'mcp'] as const
export type AssistantEntry = (typeof ASSISTANT_ENTRIES)[number]

export interface EntryPolicy {
  entry: AssistantEntry
  /** 进入 `AssistantService.runTurn` 时的来源；MCP 不经过 runTurn，这里只是同形占位 */
  origin: 'panel' | 'wechat'
  /** 是否要过微信白名单（只有微信来的消息要；本机入口的门是端点 token） */
  applyWhitelist: boolean
  /** 配额是进程内计数器（重启归零；CLI 每次调用都是新进程） */
  quotaScope: 'process'
  /** 记忆与场景经磁盘文件跨入口共享 */
  sharesMemory: boolean
  sharesScenes: boolean
  /** MCP 客户端看不到上下文，所有把数据送出去的工具要显式 `confirm:true` */
  requiresConfirm: boolean
  /** `assistant` = 本机模型可见的可用工具；`mcp` = MCP 暴露面（含被排除的写/提权工具之外的全部） */
  toolSurface: 'assistant' | 'mcp'
}

const POLICIES: Record<AssistantEntry, EntryPolicy> = {
  cli: {
    entry: 'cli', origin: 'panel', applyWhitelist: false, quotaScope: 'process',
    sharesMemory: true, sharesScenes: true, requiresConfirm: false, toolSurface: 'assistant',
  },
  panel: {
    entry: 'panel', origin: 'panel', applyWhitelist: false, quotaScope: 'process',
    sharesMemory: true, sharesScenes: true, requiresConfirm: false, toolSurface: 'assistant',
  },
  wechat: {
    entry: 'wechat', origin: 'wechat', applyWhitelist: true, quotaScope: 'process',
    sharesMemory: true, sharesScenes: true, requiresConfirm: false, toolSurface: 'assistant',
  },
  mcp: {
    entry: 'mcp', origin: 'panel', applyWhitelist: false, quotaScope: 'process',
    // MCP 不经过助手问答/运行态，不写助手记忆（save_memory 被排除）、不读取助手场景；
    // 这里标 false 以免"共享记忆/场景"被误读成 MCP 也会写/读助手记忆桶。
    sharesMemory: false, sharesScenes: false, requiresConfirm: true, toolSurface: 'mcp',
  },
}

/** 取入口策略（返回同一份只读常量；不要改它） */
export function entryPolicy(entry: AssistantEntry): EntryPolicy {
  return POLICIES[entry]
}

/**
 * 入口之间**共享什么**（给 `weflow-agent/v1` 的 `shared` 字段与文档用）。
 * 配额与串行队列都是进程内状态：CLI 每次调用独立、面板与微信在同一个守护进程里共享。
 */
export function entrySharedFor(entry: AssistantEntry): { memory: boolean; scenes: boolean; quota: false; queue: false } {
  const policy = entryPolicy(entry)
  return { memory: policy.sharesMemory, scenes: policy.sharesScenes, quota: false, queue: false }
}

/**
 * 该入口的**工具面**：
 * - 助手循环（cli/panel/wechat）只摆这台机器跑得了的工具（`availableToolDefs`）；
 * - MCP 列它自己的暴露面 `MCP_TOOL_DEFS`（数量/名称是外部协议契约，不随本机配置漂移）。
 */
export function toolsForEntry(entry: AssistantEntry, config?: (key: any) => any): ToolDef[] {
  return entryPolicy(entry).toolSurface === 'mcp' ? MCP_TOOL_DEFS : availableToolDefs(config)
}

/** 该入口工具面里"这台机器跑不了"的工具及原因（同一条 `unavailableToolReason` 判据） */
export function unavailableToolsForEntry(
  entry: AssistantEntry,
  config?: (key: any) => any,
): { name: string; reason: string }[] {
  const surface = entryPolicy(entry).toolSurface === 'mcp' ? MCP_TOOL_DEFS : TOOL_DEFS
  const out: { name: string; reason: string }[] = []
  for (const def of surface) {
    const reason = unavailableToolReason(def.function.name, config)
    if (reason) out.push({ name: def.function.name, reason })
  }
  return out
}

export interface TraceSource {
  lastTurnTrace?: () => TurnTrace | undefined
  recentTrace?: (bucket: string) => TurnTrace | undefined
}

/**
 * 取**本轮**轨迹（agent 与面板共用）：
 * 优先 `lastTurnTrace()`（只有本轮真的写了新轨迹才非空，额度/内置/拒绝不会挂旧记录）；
 * 桩服务没有它时退回 `recentTrace(bucket)`（测试桩的兼容路径）。
 */
export function lastTurnTraceFor(service: TraceSource, bucket: string): TurnTrace | undefined {
  if (typeof service.lastTurnTrace === 'function') return service.lastTurnTrace()
  if (typeof service.recentTrace === 'function') return service.recentTrace(bucket)
  return undefined
}
