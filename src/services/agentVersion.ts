/**
 * Agent 版本号（与 npm 包版本解耦）。
 *
 * npm 的 `1.22.0` 是整个 CLI 的发布版本，跟 GitHub Release 解耦、发版节奏慢；
 * Agent（ReAct 循环、记忆、判断层、红线、知识库检索）迭代频率远高于发版，
 * 所以用这个独立版本追踪 Agent 自身的行为变化。
 *
 * 规则（见 AGENTS.md Documentation Protocol）：
 * - 每次改 Agent 行为（提示词/守卫/工具/记忆/检索/配置默认值）就 bump 这里；
 * - minor：新增能力或行为语义变化；patch：修复/措辞/小调整；
 * - 同时在 docs/AGENT_ITERATIONS.md 顶端加一条带版本号的迭代记录；
 * - 提交信息里带 agent-vX.Y.Z。
 *
 * 单一真相源：`capabilities --json` 从这里读，用户与脚本都能查询当前安装的版本。
 */
export const AGENT_VERSION = {
  version: '1.6.0',
  released: '2026-12-31',
  note: '偏好与账号隔离回归（WF27-21 / D-295）：用户明确拒绝记忆（不要记/别记下来/别写进记忆/'
    + '我不想让你记住）时 save_memory 拒绝且不落盘，自动事实抽取跳过被拒轮次并对账证据排除；'
    + '「别忘记/不要记错」不误判；配套记忆切换/授权变更/多入口一致性/无跨账号内容回归。',
} as const
