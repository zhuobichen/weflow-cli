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
  /** 今日配额余量（内存态，重启归零） */
  quota: { used: number; limit: number }
  /** 微信通道现在是否可用（CLI 不依赖它，但下游要能判断） */
  channelActive: boolean
  /** 工具调用次数与轮数（成功时才填） */
  toolCalls?: number
  rounds?: number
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
  quota: { used: number; limit: number }
  channelActive: boolean
  toolCalls?: number
  rounds?: number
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
    toolCalls: meta.toolCalls,
    rounds: meta.rounds,
  }
  switch (outcome.status) {
    case 'replied':
      return { ...base, reply: outcome.text }
    case 'quota-exceeded':
      return { ...base, reply: outcome.text, error: '今日额度已用完（CLI 与微信共用同一个计数器）' }
    case 'denied':
      return { ...base, error: `被访问控制拒绝：${outcome.reason}` }
    case 'ignored':
      return { ...base, error: `这一条被忽略：${outcome.reason}` }
    case 'not-running':
      return { ...base, error: '助手没有进入运行态（prepareCliEntry 没被调用？）' }
    case 'error':
      return { ...base, error: outcome.message }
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
