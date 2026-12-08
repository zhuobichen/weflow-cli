/**
 * `weflow-cli agent` 的输出契约（纯函数，便于测试）。
 *
 * 为什么单独一个文件：命令层不该自己拼 JSON —— 字段一旦散在 `console.log` 里，
 * 下游（脚本/CI）就没有稳定面可读，而且想加字段时会有人顺手改掉旧的。
 * 这里把"一轮结果 → 信封"固定成 `weflow-agent/v1`，与 `capabilities.contracts` 对齐。
 */
import type { TurnOutcome } from './assistantService.js'

export const AGENT_SCHEMA = 'weflow-agent/v1'

export interface AgentTurnMeta {
  /** 记忆桶（与微信直聊同一个桶时才是"同一个大脑"） */
  bucket: string
  /** 桶的来源说明（`resolvePanelUserId` 给的，人读） */
  bucketNote: string
  /** 指定了就用它，否则用会话默认场景 */
  scene: string | null
  /** 这一轮花了多久 */
  elapsedMs: number
  /**
   * 本进程内的配额用量。
   *
   * **口径必须说清**：`dailyCount` 是 `AssistantService` 的实例字段（纯内存、不落盘），
   * 而 `agent` 每次都是一条新进程、一个新实例 —— 所以它**不与微信守护进程共用计数器**，
   * 每次 CLI 调用都从 0 起算。真正跨进程共享的只有记忆与场景（经磁盘文件）。
   * 2026-12-08 审核正是拿这条打脸的：原稿写"与微信共用配额"是错误承诺。
   */
  quota: { used: number; limit: number; scope: 'process' }
  /**
   * 本进程有没有接上微信通道 —— CLI 恒 `false`（它不起长轮询，那是 `assistant start` 的事）。
   * 想判断"用户登没登录微信"请看 `channelConfigured`。
   */
  channelActive: boolean
  /** 配了微信消息通道的 token 没有（与 `assistant status` 的 `messageChannelLoggedIn` 同源） */
  channelConfigured: boolean
  /** 工具调用次数与轮数（成功时才填） */
  toolCalls?: number
  rounds?: number
  /** 哪些状态是跨进程共享的。**配额与串行队列不是**（见 `quota` 的注释） */
  shared: { memory: boolean; scenes: boolean; quota: false; queue: false }
}

export interface AgentEnvelope {
  schema: string
  success: boolean
  status: TurnOutcome['status']
  reply: string
  error?: string
  bucket: string
  bucketNote: string
  scene: string | null
  elapsedMs: number
  quota: { used: number; limit: number; scope: 'process' }
  channelActive: boolean
  channelConfigured: boolean
  toolCalls?: number
  rounds?: number
  shared: { memory: boolean; scenes: boolean; quota: false; queue: false }
  /** 失败时的稳定分支键（与 `status` 一一对应；`replied` 没有 code） */
  code?: string
}

/**
 * 失败状态 → `code`。
 *
 * 契约要求"失败信封必须有 `code`"（docs/DOWNSTREAM.md §4）—— 这条在 2026-12-08 审核里被抓到：
 * `agentCli` 用计算式 `success: outcome.status === 'replied'`，字面扫描的守卫扫不到它，
 * 于是五个失败分支都只有 `error` 没有 `code`。现在按 status 一一映射，并由单测钉住。
 */
export const FAILURE_CODES: Record<Exclude<TurnOutcome['status'], 'replied'>, string> = {
  'quota-exceeded': 'QUOTA_EXCEEDED',
  'denied': 'ACCESS_DENIED',
  'ignored': 'IGNORED',
  'not-running': 'NOT_RUNNING',
  'error': 'TURN_FAILED',
}

/**
 * 一轮结果 → 命令输出。
 *
 * 口径：
 * - `success` 只在 `replied` 时为 true；`quota-exceeded` / `denied` / `ignored` 都是"没答"，
 *   但**不是错误**（`status` 能区分），下游按 `status` 分支而不是看 `success` 猜。
 * - `reply`：`replied` / `quota-exceeded` 带文本；错误时给空串，原因在 `error`。
 * - 不把 trace 塞进信封：它含 `userId` 与本机路径，要看得用 `--trace`（走 stderr）。
 */
export function buildAgentEnvelope(outcome: TurnOutcome, meta: AgentTurnMeta): AgentEnvelope {
  const base: AgentEnvelope = {
    schema: AGENT_SCHEMA,
    success: outcome.status === 'replied',
    status: outcome.status,
    reply: '',
    bucket: meta.bucket,
    bucketNote: meta.bucketNote,
    scene: meta.scene,
    elapsedMs: meta.elapsedMs,
    quota: meta.quota,
    channelActive: meta.channelActive,
    channelConfigured: meta.channelConfigured,
    toolCalls: meta.toolCalls,
    rounds: meta.rounds,
    shared: meta.shared,
  }
  switch (outcome.status) {
    case 'replied':
      return { ...base, reply: outcome.text }
    case 'quota-exceeded':
      return {
        ...base, code: FAILURE_CODES['quota-exceeded'],
        reply: outcome.text,
        error: '本进程内额度已用完（CLI 每次调用是独立进程，不与微信守护进程共用计数器）',
      }
    case 'denied':
      return { ...base, code: FAILURE_CODES.denied, error: `被访问控制拒绝：${outcome.reason}` }
    case 'ignored':
      return { ...base, code: FAILURE_CODES.ignored, error: `这一条被忽略：${outcome.reason}` }
    case 'not-running':
      return { ...base, code: FAILURE_CODES['not-running'], error: '助手没有进入运行态（prepareCliEntry 没被调用？）' }
    case 'error':
      return { ...base, code: FAILURE_CODES.error, error: outcome.message }
  }
}

/** 人读模式的一句话；`--json` 之外都走它 */
export function describeAgentOutcome(outcome: TurnOutcome): string {
  switch (outcome.status) {
    case 'replied':
      return outcome.text
    case 'quota-exceeded':
      return `[额度] ${outcome.text}`
    case 'denied':
      return `[拒绝] ${outcome.reason}`
    case 'ignored':
      return `[忽略] ${outcome.reason}`
    case 'not-running':
      return '[未运行] 助手没有进入运行态'
    case 'error':
      return `[错误] ${outcome.message}`
  }
}
