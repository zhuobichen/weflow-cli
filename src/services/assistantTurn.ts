/**
 * 一轮助手运行的结果收口（Harness A–F）。
 *
 * 控制流必须来自本轮局部状态（`TurnEnd`）：不能反查 recentTrace、不能匹配用户可见文案、
 * 也不能用上一轮的缓存判断成功。`handleMessage` 的字符串外壳保留给旧调用者；
 * `runTurn` 用这里的 `settleTurnEnd` 把内部结束原因翻译成对外 `TurnOutcome`。
 */
export type TurnEnd =
  | { kind: 'answer'; text: string }
  | { kind: 'error' | 'empty' }
  | { kind: 'exhausted'; verifiedPartial?: string }

/** 模型错误/空回复对外统一使用的安全提示（不含原始异常、路径或密钥）。 */
export const SAFE_TURN_ERROR = '本轮没有取得有效回复。请检查模型服务。'
/** 未捕获异常对外统一使用的安全提示。 */
export const SAFE_TURN_FAILED = '本轮处理失败，请稍后重试。'

/**
 * 有意给用户看的校验错误（例如场景不存在/已停用）。
 * 只有这一类错误的消息可以直接经脱敏后交给入口；其他未预期异常一律换成 `SAFE_TURN_FAILED`，
 * 避免把内部路径、栈或第三方原文送进微信/面板。
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UserFacingError'
  }
}

export type SettledTurn =
  | { status: 'replied'; text: string }
  | { status: 'error'; message: string }

/**
 * 内部结束原因 → 对外结果。
 *
 * - `answer` 且有非空文本 → replied（诚实说明"查无匹配/证据不足"也算正常回答）；
 * - `exhausted` → error，但保留已核实、可展示的脱敏部分；
 * - `error` / `empty` / 空 answer → error（既有 error / TURN_FAILED 协议）。
 */
export function settleTurnEnd(end: TurnEnd): SettledTurn {
  if (end.kind === 'answer' && end.text.trim()) return { status: 'replied', text: end.text }
  if (end.kind === 'exhausted') {
    const partial = end.verifiedPartial?.trim()
    return {
      status: 'error',
      message: partial
        ? '本轮未完成，已核实的部分如下。\n' + partial
        : '本轮达到处理上限，未能完成核实。',
    }
  }
  return { status: 'error', message: SAFE_TURN_ERROR }
}

/**
 * 纠错阶段抛错或耗尽时的退路。
 *
 * - `claimed-query-without-tool` / `fabricated-after-not-found`：原答复已被判定无依据，
 *   不能放回；改为诚实说明证据不足。
 * - 其他机制：沿用项目原先的保留策略（纠错是纠正，不是否决）。
 */
export function failedCorrection(reason: string, original: string): string {
  if (reason === 'claimed-query-without-tool' || reason === 'fabricated-after-not-found') {
    return '当前证据不足，无法核实这项结论。'
  }
  return original
}
