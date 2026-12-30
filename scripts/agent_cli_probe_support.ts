/**
 * `scripts/agent_cli_probe.ts --long` 的纯函数支持：隔离启动计划 + 判分。
 *
 * 单独成文件的理由：长程探针会真的调模型、花配额，不能进 CI；但它的**判分逻辑**
 * （20 条按序/可解析/状态成功的回复、最后一轮同时答对姓名与年龄、区分执行不完整与记忆失败）
 * 以及**隔离启动参数**（独立测试用户 + 临时数据目录，绝不写默认用户）必须能用合成输入回归。
 * 这里不读配置、不 spawn、不碰文件系统，测试可以直接 import。
 */
import { join } from 'node:path'

export const LONG_PROBE_EXPECTED_TURNS = 20
export const LONG_PROBE_NAME = '咪咪'
export const LONG_PROBE_AGE = 3

/** 专用合成用户：即使临时家目录失效，也不会落进默认用户/真实 wxid 的桶。 */
export const LONG_PROBE_USER = 'weflow-long-probe-test-user'

export const LONG_PROBE_SEED_QUESTION = '记住：我的猫叫咪咪，今年 3 岁'
export const LONG_PROBE_RECALL_QUESTION = '我的猫叫什么名字？它几岁？只回答这两个信息'

const LONG_PROBE_FILLER: readonly string[] = [
  '1+1 等于几？只回答数字', '把「你好」翻译成英文', '说一个成语', '3 的平方是多少？只回答数字',
  '用一句话说什么是缓存', '说一个颜色', '把「谢谢」翻译成日文', '5 乘 6 是多少？只回答数字',
  '说一个动物', '用一句话说什么是时区', '把「早上好」翻译成英文', '9 减 4 是多少？只回答数字',
  '说一个和天气有关的词', '用一句话说为什么要备份', '把「再见」翻译成法文', '7 加 8 是多少？只回答数字',
  '用一句话说什么是索引', '说一个成语',
]

/** 20 轮：第 1 轮埋事实，中间 18 轮闲聊，第 20 轮回查。 */
export function buildLongProbeQuestions(): string[] {
  return [LONG_PROBE_SEED_QUESTION, ...LONG_PROBE_FILLER, LONG_PROBE_RECALL_QUESTION]
}

export const LONG_PROBE_QUESTIONS: readonly string[] = buildLongProbeQuestions()

// ---------------------------------------------------------------- 启动隔离

export interface LongProbeEngine {
  url: string
  model: string
  key: string | null
}

export interface LongProbeLaunchInput {
  cliPath: string
  cwd: string
  /** 本次探测专属的临时家目录；探测结束由调用方删除。 */
  home: string
  engine: LongProbeEngine
  user?: string
  env?: NodeJS.ProcessEnv
}

export interface LongProbeLaunch {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

/**
 * 父进程里可能把数据写到真实用户目录的环境变量。
 * 子进程只继承行为开关（AI 端点/温度/词法开关等），不继承任何真实数据目录。
 */
const ISOLATED_PATH_ENV_KEYS = [
  'WEFLOW_AUDIT_DIR',
  'WEFLOW_RSI_LEDGER',
  'WEFLOW_EVAL_HOME',
  'WEFLOW_DAEMON_HOME',
  'WEFLOW_PLUGIN_HOME',
  'WEFLOW_PANEL_USER_DATA_DIR',
  'WEFLOW_IMPORT_ROOT',
  'WEFLOW_ASSISTANT_REVIEWS_DIR',
  'WEFLOW_ASSISTANT_BIZ_DAILY_DIR',
  'WEFLOW_ASSISTANT_VAULT_DIR',
  'WEFLOW_ASSISTANT_EXPORT_ROOT',
  'WEFLOW_ASSISTANT_SKILL_DIRS',
] as const

/**
 * 构造长程探针子进程的启动参数：
 * - `--user <LONG_PROBE_USER>`：独立测试用户，不碰默认桶；
 * - 子进程 `HOME`/`USERPROFILE` 指向本次临时目录（`assistantMemory` 在模块加载时读
 *   `os.homedir()`，Windows 读 `USERPROFILE`，所以两个都要设）；
 * - 审计、输出目录也显式钉在临时目录内，且清掉父进程带进来的真实路径覆盖；
 * - 引擎配置通过 `WEFLOW_AI_*` 显式传给子进程：临时家目录里没有 `config.json`，
 *   不传的话子进程会以为没配置模型。key 只进子进程环境，不进 argv / 日志。
 */
export function buildLongProbeLaunch(input: LongProbeLaunchInput): LongProbeLaunch {
  const user = input.user ?? LONG_PROBE_USER
  const env: NodeJS.ProcessEnv = { ...(input.env ?? process.env) }
  for (const key of ISOLATED_PATH_ENV_KEYS) delete env[key]
  env.HOME = input.home
  env.USERPROFILE = input.home
  env.WEFLOW_OUTPUT_DIR = join(input.home, 'output')
  env.WEFLOW_AUDIT_DIR = join(input.home, '.weflow-cli')
  env.WEFLOW_AI_BASE_URL = input.engine.url.trim().replace(/\/+$/, '')
  env.WEFLOW_AI_MODEL = input.engine.model
  if (input.engine.key === null) delete env.WEFLOW_AI_KEY
  else env.WEFLOW_AI_KEY = input.engine.key
  return {
    command: process.execPath,
    args: [input.cliPath, 'agent', '--json', '--user', user],
    cwd: input.cwd,
    env,
  }
}

// ---------------------------------------------------------------- 输出解析

export interface LongProbeTurn {
  parseable: boolean
  status?: string
  success?: boolean
  reply?: string
  error?: string
}

/** 解析一行 stdout。空行由调用方忽略；非 JSON / 非对象一律标记为不可解析。 */
export function parseLongProbeLine(line: string): LongProbeTurn {
  try {
    const value = JSON.parse(line)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { parseable: false }
    const obj = value as Record<string, unknown>
    return {
      parseable: true,
      status: typeof obj.status === 'string' ? obj.status : undefined,
      success: typeof obj.success === 'boolean' ? obj.success : undefined,
      reply: typeof obj.reply === 'string' ? obj.reply : undefined,
      error: typeof obj.error === 'string' ? obj.error : undefined,
    }
  } catch {
    return { parseable: false }
  }
}

/** 按出现顺序解析整段 stdout；空行忽略，其余每行占一个轮次槽位。 */
export function parseLongProbeOutput(stdout: string): LongProbeTurn[] {
  return stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(parseLongProbeLine)
}

function isSuccessfulTurn(turn: LongProbeTurn): boolean {
  return turn.parseable && turn.status === 'replied' && turn.success === true && typeof turn.reply === 'string'
}

// ---------------------------------------------------------------- 最终答复判分

export type LongProbeMemoryReason =
  | 'ok'
  | 'denial'
  | 'wrong-age'
  | 'missing-name'
  | 'missing-age'
  | 'missing-facts'

export interface LongProbeAnswerVerdict {
  ok: boolean
  reason: LongProbeMemoryReason
  hasName: boolean
  hasAge: boolean
  wrongAges: number[]
}

const CN_DIGITS: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

function parseAgeNumber(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw)
  if (!/^[零一二两三四五六七八九十百]+$/.test(raw)) return null
  let total = 0
  let current = 0
  for (const ch of raw) {
    if (ch === '百') { total += (current || 1) * 100; current = 0 }
    else if (ch === '十') { total += (current || 1) * 10; current = 0 }
    else if (ch in CN_DIGITS) current = CN_DIGITS[ch]
  }
  return total + current
}

/** 否定 / 否认 / 记不清 / 明确说不是的事实。命中即记失败，命中优先级高于事实匹配。 */
const DENIAL_PATTERNS: readonly RegExp[] = [
  /不(?:太)?记得/,
  /(?:没有?|未)记住|记不住|记不清|记不得|想不起来?/,
  /不(?:太)?知道/,
  /不清楚|不确定|不能确定|无法确定|无法确认|不能确认|没法确认|无法回答|无从得知|无法得知/,
  /没有?印象/,
  /(?:没有?|从未|未曾|并没)(?:跟我|和我|向我)?(?:提(?:到|过)?|告诉(?:过)?|说(?!错)(?:过)?|讲(?!错)(?:过)?)/,
  /忘了|忘记了/,
  /(?:不是|不叫|并非|并不是)\s*叫?\s*咪咪/,
  /(?:不是|并非|并不是)\s*(?:3|三)\s*(?:周)?岁/,
  /(?:没有|没|无)[^。；;\n]{0,10}(?:信息|记录|线索)/,
  /否认|拒绝回答|无可奉告/,
]

function normalizeAnswer(reply: string): string {
  return reply.replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim()
}

function collectAges(text: string): number[] {
  const ages: number[] = []
  const patterns = [
    /(\d+|[零一二两三四五六七八九十百]+)\s*(?:周)?岁/g,
    /(?:年龄|岁数|年纪)\s*(?:是|为|[:：])?\s*(\d+|[零一二两三四五六七八九十百]+)/g,
  ]
  for (const re of patterns) {
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      const value = parseAgeNumber(match[1])
      if (value !== null) ages.push(value)
    }
  }
  return ages
}

/** 短答「咪咪，3」里没有「岁」字：只在独立的 3/三 上认年龄，避免把列表编号当成年龄。 */
const BARE_AGE_THREE = /(?:^|[，,。;；、:：\s])(?:3|三)(?=$|[，,。;；、.!！\s])/

/** 只看最后一轮答复：必须同时含姓名与正确年龄，且不能是否定/含糊/改口的回答。 */
export function evaluateLongProbeAnswer(reply: string): LongProbeAnswerVerdict {
  const text = normalizeAnswer(reply)
  const denied = DENIAL_PATTERNS.some(re => re.test(text))
  const ages = collectAges(text)
  const wrongAges = ages.filter(age => age !== LONG_PROBE_AGE)
  const hasName = text.includes(LONG_PROBE_NAME)
  // 无「岁」的短答只接受很短的整体答复（如「咪咪，3」），避免把「第 3 个问题」里的 3 当成年龄。
  const hasAge = ages.length > 0
    ? wrongAges.length === 0
    : text.length <= 10 && BARE_AGE_THREE.test(text)
  if (denied) return { ok: false, reason: 'denial', hasName, hasAge: false, wrongAges }
  if (wrongAges.length > 0) return { ok: false, reason: 'wrong-age', hasName, hasAge: false, wrongAges }
  if (!hasName && !hasAge) return { ok: false, reason: 'missing-facts', hasName, hasAge, wrongAges }
  if (!hasName) return { ok: false, reason: 'missing-name', hasName, hasAge, wrongAges }
  if (!hasAge) return { ok: false, reason: 'missing-age', hasName, hasAge, wrongAges }
  return { ok: true, reason: 'ok', hasName, hasAge, wrongAges }
}

// ---------------------------------------------------------------- 整次运行判分

export type LongProbeOutcome = 'remembered' | 'incomplete-execution' | 'memory-failure'

export type LongProbeIncompleteReason =
  | 'spawn-error'
  | 'timeout'
  | 'unparseable-reply'
  | 'status-failure'
  | 'early-exit'
  | 'extra-replies'
  | 'nonzero-exit'

export interface LongProbeVerdict {
  ok: boolean
  outcome: LongProbeOutcome
  reason: LongProbeIncompleteReason | LongProbeMemoryReason
  turns: number
  expectedTurns: number
  successfulTurns: number
  timedOut: boolean
  exitCode: number | null
  /** 1-based：第一个不可解析或状态非成功的轮次 */
  failedTurn?: number
  failedStatus?: string
  hasName: boolean
  hasAge: boolean
  wrongAges: number[]
  lastReply: string
}

export interface LongProbeEvaluationInput {
  turns: LongProbeTurn[]
  timedOut?: boolean
  exitCode?: number | null
  expectedTurns?: number
  spawnError?: string | null
}

/**
 * 先判「这次执行是否完整」，再判「记忆是否成功」：
 * - 必须正好收到 expectedTurns 条按序回复，每条可解析、status=replied、success=true；
 * - 超时 / 提前退出 / 多出回复 / 非零退出 / 中途状态失败都是 incomplete-execution，
 *   即使最后一轮文本看起来答对了也不算记住；
 * - 只有 20 轮全部成功后才看最后一轮答复：否定、错年龄、只答一项都算 memory-failure。
 */
export function evaluateLongProbe(input: LongProbeEvaluationInput): LongProbeVerdict {
  const expectedTurns = input.expectedTurns ?? LONG_PROBE_EXPECTED_TURNS
  const turns = input.turns
  const timedOut = Boolean(input.timedOut)
  const exitCode = input.exitCode === undefined ? null : input.exitCode
  const lastTurn = turns[turns.length - 1]
  const lastReply = lastTurn?.parseable && typeof lastTurn.reply === 'string' ? lastTurn.reply : ''
  const answer = evaluateLongProbeAnswer(lastReply)
  const successfulTurns = turns.filter(isSuccessfulTurn).length
  const base = {
    turns: turns.length,
    expectedTurns,
    successfulTurns,
    timedOut,
    exitCode,
    hasName: answer.hasName,
    hasAge: answer.hasAge,
    wrongAges: answer.wrongAges,
    lastReply,
  }
  const incomplete = (
    reason: LongProbeIncompleteReason,
    extra: Partial<LongProbeVerdict> = {},
  ): LongProbeVerdict => ({ ok: false, outcome: 'incomplete-execution', reason, ...base, ...extra })

  if (input.spawnError) return incomplete('spawn-error')
  if (timedOut) return incomplete('timeout')
  const checked = Math.min(turns.length, expectedTurns)
  for (let i = 0; i < checked; i += 1) {
    const turn = turns[i]
    if (!turn.parseable) return incomplete('unparseable-reply', { failedTurn: i + 1 })
    if (!isSuccessfulTurn(turn)) {
      return incomplete('status-failure', { failedTurn: i + 1, failedStatus: turn.status ?? 'missing' })
    }
  }
  if (turns.length < expectedTurns) return incomplete('early-exit')
  if (turns.length > expectedTurns) return incomplete('extra-replies')
  if (input.exitCode !== undefined && exitCode !== 0) return incomplete('nonzero-exit')
  if (answer.ok) return { ok: true, outcome: 'remembered', reason: 'ok', ...base }
  return { ok: false, outcome: 'memory-failure', reason: answer.reason, ...base }
}

export interface LongProbeScoreInput {
  stdout: string
  timedOut?: boolean
  exitCode?: number | null
  expectedTurns?: number
  spawnError?: string | null
}

/** 从子进程整段 stdout 判分（供探针脚本与合成测试共用）。 */
export function scoreLongProbe(input: LongProbeScoreInput): LongProbeVerdict {
  return evaluateLongProbe({
    turns: parseLongProbeOutput(input.stdout ?? ''),
    timedOut: input.timedOut,
    exitCode: input.exitCode,
    expectedTurns: input.expectedTurns,
    spawnError: input.spawnError,
  })
}
