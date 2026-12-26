/**
 * `check --json` 的按任务就绪结论（B1）。
 *
 * 为什么不能只看顶层的 `success` / `coverage`：
 *  - `check --json` 的 `success` 只表示“诊断本身执行成功”，不表示任何一条任务现在能跑；
 *  - “配置齐了”不等于“实际读得出来”——没有真正实读过消息分片时不能推断通过；
 *  - 不同任务依赖不同：查消息看消息分片，检索看补充索引，导出还要考虑可选媒体依赖；
 *    缺一个可选依赖（PIL / pyzipper …）不能让全部任务一起被判死。
 *
 * 本模块是**纯函数**：所有输入由调用方探测好后传入，不读文件、不 spawn、不碰密钥。
 * 输出只含状态、原因、计数与命令，不含任何本机路径、wxid 或密钥。
 */

export type TaskReadinessStatus = 'ready' | 'partial' | 'unverified' | 'not_ready'
export type TaskId = 'messages' | 'searchIndex' | 'export'

/** `check --deep` 对消息分片的实读结果；`executed:false` 表示没有执行实读探测。 */
export interface MessageReadProbe {
  executed: boolean
  success?: boolean
  coverage?: string
  opened?: number
  failed?: number
  shards?: number
  code?: string
}

/** `index status --json` 对补充检索索引的探测结果。 */
export interface SearchIndexProbe {
  executed: boolean
  success?: boolean
  built?: boolean
  stale?: boolean
  needsRebuild?: boolean
  skippedShards?: number
  rows?: number
  code?: string
}

export interface TaskReadinessInput {
  python: { available: boolean }
  dependencies: { required: Record<string, boolean>; optional?: Record<string, boolean> }
  configuration: { initialized: boolean; messageDatabase: boolean }
  keys: { messageKeyConfigured: boolean; passphraseConfigured: boolean }
  /** 与 `check --json` 的 `coverage` 同形（只读 state / note） */
  coverage?: Array<{ db: string; state: string; note?: string }>
  messageRead?: MessageReadProbe | null
  searchIndex?: SearchIndexProbe | null
}

export interface TaskReadinessEntry {
  id: TaskId
  label: string
  status: TaskReadinessStatus
  /** 只有 `ready` 才是 true；`partial` 可部分使用但不能宣称完整 */
  ready: boolean
  /** `ready` 或 `partial`：有可用的部分，调用方仍需看 reason/limitations */
  usable: boolean
  reason: string
  nextSteps: string[]
  limitations: string[]
}

export interface TaskReadinessReport {
  schema: 'weflow-check-readiness/v1'
  probes: {
    messageRead: {
      executed: boolean
      coverage: string
      opened: number | null
      failed: number | null
    }
    searchIndex: {
      executed: boolean
      built: boolean | null
      stale: boolean | null
      skippedShards: number | null
    }
  }
  tasks: Record<TaskId, TaskReadinessEntry>
}

/** 各任务真正必需的核心依赖。`html2text` / `cryptography` / PIL / pyzipper 缺了只影响部分能力。 */
const CORE_DEPS = ['sqlcipher3', 'zstandard'] as const

function entry(
  id: TaskId,
  label: string,
  status: TaskReadinessStatus,
  reason: string,
  nextSteps: string[],
  limitations: string[] = [],
): TaskReadinessEntry {
  return {
    id,
    label,
    status,
    ready: status === 'ready',
    usable: status === 'ready' || status === 'partial',
    reason,
    nextSteps: [...new Set(nextSteps)],
    limitations: [...new Set(limitations)],
  }
}

const SETUP_STEPS = ['weflow-cli setup', 'weflow-cli check --json']

interface Blocker {
  reason: string
  nextSteps: string[]
}

/** 基础前置：Python、核心依赖、配置、消息库、密钥。任一不满足时三条任务都跑不起来。 */
function baseBlocker(input: TaskReadinessInput): Blocker | null {
  if (input.python?.available !== true) {
    return { reason: 'Python 不可用或尚未探测（读库依赖 Python）', nextSteps: SETUP_STEPS }
  }
  const required = input.dependencies?.required || {}
  const missing = CORE_DEPS.filter(name => required[name] === false)
  if (missing.length) {
    return { reason: `缺少核心依赖：${missing.join('、')}`, nextSteps: SETUP_STEPS }
  }
  const unknown = CORE_DEPS.filter(name => typeof required[name] !== 'boolean')
  if (unknown.length) {
    return { reason: `核心依赖未探测：${unknown.join('、')}（不能推断为可用）`, nextSteps: ['weflow-cli check --json', ...SETUP_STEPS] }
  }
  if (input.configuration?.initialized !== true) {
    return { reason: '尚未初始化（没有可用的数据目录或密钥）', nextSteps: ['weflow-cli init', 'weflow-cli check --json'] }
  }
  if (input.configuration?.messageDatabase !== true) {
    return { reason: '配置指向的消息库不存在（路径失效或换了账号）', nextSteps: ['weflow-cli init --refresh', 'weflow-cli check --json'] }
  }
  const coverageMessage = (input.coverage || []).find(c => c.db === 'message')
  if (coverageMessage) {
    if (coverageMessage.state === 'missing_key') {
      const hasProviders = String(coverageMessage.note || '').includes('keyProviders')
      return {
        reason: '消息库缺少密钥，无法解密读取',
        nextSteps: hasProviders
          ? ['weflow-cli key-provider resolve --yes', 'weflow-cli check --json']
          : ['weflow-cli init', 'weflow-cli check --json'],
      }
    }
    if (coverageMessage.state === 'stale_key') {
      return { reason: '消息库密钥格式异常或可能已过期', nextSteps: ['weflow-cli init --refresh', 'weflow-cli check --json'] }
    }
    if (coverageMessage.state === 'incomplete_header') {
      return { reason: '消息库文件不完整或尚未完成初始化', nextSteps: ['weflow-cli check --deep --json', 'weflow-cli init --refresh'] }
    }
    if (coverageMessage.state === 'no_databases') {
      return { reason: '没有找到可用的消息库', nextSteps: ['weflow-cli init --refresh', 'weflow-cli check --json'] }
    }
  }
  const hasKey = input.keys?.messageKeyConfigured === true || input.keys?.passphraseConfigured === true
  if (!hasKey) {
    return { reason: '配置里没有任何数据库密钥/口令，读不出消息', nextSteps: ['weflow-cli init', 'weflow-cli check --json'] }
  }
  return null
}

function messageProbeView(probe: MessageReadProbe | null | undefined) {
  const executed = probe?.executed === true
  return {
    executed,
    success: executed ? probe?.success !== false : false,
    coverage: executed ? String(probe?.coverage || 'unavailable') : 'not_run',
    opened: executed && typeof probe?.opened === 'number' ? probe.opened : null,
    failed: executed && typeof probe?.failed === 'number' ? probe.failed : null,
  }
}

function messageTask(input: TaskReadinessInput): TaskReadinessEntry {
  const label = '查询消息'
  const blocker = baseBlocker(input)
  if (blocker) return entry('messages', label, 'not_ready', blocker.reason, blocker.nextSteps)

  const probe = messageProbeView(input.messageRead)
  if (!probe.executed) {
    return entry('messages', label, 'unverified',
      '依赖与配置已就绪，但尚未实读消息库；未执行探测不能判定可用',
      ['weflow-cli check --deep --json', 'weflow-cli sessions --json'])
  }
  if (!probe.success) {
    return entry('messages', label, 'not_ready',
      '消息读取探测失败（未验证可用）',
      ['weflow-cli check --deep --json', 'weflow-cli check --report'])
  }
  if (probe.coverage === 'complete') {
    const opened = probe.opened ?? 0
    return entry('messages', label, 'ready',
      `已实读：消息分片全部可读（${opened} 片）`,
      ['weflow-cli sessions --json', 'weflow-cli messages "<会话>" --json'])
  }
  if (probe.coverage === 'partial') {
    const opened = probe.opened ?? 0
    const failed = probe.failed ?? 0
    return entry('messages', label, 'partial',
      `部分可读：可读 ${opened} 片 / 失败 ${failed} 片；缺失消息数无法推断`,
      ['weflow-cli check --deep --json', 'weflow-cli check --report'])
  }
  if (probe.coverage === 'no_databases') {
    return entry('messages', label, 'not_ready',
      '已执行实读探测，但没有找到可读的消息分片',
      ['weflow-cli init --refresh', 'weflow-cli check --deep --json'])
  }
  return entry('messages', label, 'unverified',
    '读取探测没有给出可判定的覆盖结论（未验证可用）',
    ['weflow-cli check --deep --json'])
}

function exportLimitations(input: TaskReadinessInput): string[] {
  const required = input.dependencies?.required || {}
  const optional = input.dependencies?.optional || {}
  const notes: string[] = []
  if (required.html2text === false) notes.push('缺少 html2text：公众号正文抓取/转换相关能力不可用（聊天导出不受影响）')
  if (required.cryptography === false) notes.push('缺少 cryptography：导出中的图片解密等媒体能力受限（基础文本/JSON 导出仍可用）')
  if (optional.PIL === false) notes.push('缺少可选依赖 PIL：HTML 导出的图片缩略图处理受限')
  if (optional.pyzipper === false) notes.push('缺少可选依赖 pyzipper：加密 ZIP 打包不可用（其他导出格式不受影响）')
  return notes
}

function exportTask(input: TaskReadinessInput): TaskReadinessEntry {
  const label = '导出'
  const limitations = exportLimitations(input)
  const blocker = baseBlocker(input)
  if (blocker) return entry('export', label, 'not_ready', blocker.reason, blocker.nextSteps, limitations)

  const probe = messageProbeView(input.messageRead)
  if (!probe.executed) {
    return entry('export', label, 'unverified',
      '依赖与配置已就绪，但尚未实读消息库；未执行探测不能判定可导出',
      ['weflow-cli check --deep --json', 'weflow-cli export "<会话>" json --output "<目录>"'], limitations)
  }
  if (!probe.success) {
    return entry('export', label, 'not_ready',
      '消息读取探测失败（未验证可导出）',
      ['weflow-cli check --deep --json', 'weflow-cli check --report'], limitations)
  }
  if (probe.coverage === 'complete') {
    const opened = probe.opened ?? 0
    return entry('export', label, 'ready',
      `已实读：可读分片 ${opened} 片，可导出 JSON/JSONL/HTML 等格式`,
      ['weflow-cli export "<会话>" json --output "<目录>"', 'weflow-cli export "<会话>" jsonl --output "<文件>"'], limitations)
  }
  if (probe.coverage === 'partial') {
    const opened = probe.opened ?? 0
    const failed = probe.failed ?? 0
    return entry('export', label, 'partial',
      `部分可读：可导出可读分片（可读 ${opened} 片 / 失败 ${failed} 片），覆盖不完整`,
      ['weflow-cli check --deep --json', 'weflow-cli export "<会话>" json --output "<目录>"'], limitations)
  }
  if (probe.coverage === 'no_databases') {
    return entry('export', label, 'not_ready',
      '已执行实读探测，但没有可导出的消息分片',
      ['weflow-cli init --refresh', 'weflow-cli check --deep --json'], limitations)
  }
  return entry('export', label, 'unverified',
    '读取探测没有给出可判定的覆盖结论（未验证可导出）',
    ['weflow-cli check --deep --json'], limitations)
}

function searchIndexTask(input: TaskReadinessInput): TaskReadinessEntry {
  const label = '检索索引'
  const limitations: string[] = []
  const blocker = baseBlocker(input)
  if (blocker) return entry('searchIndex', label, 'not_ready', blocker.reason, blocker.nextSteps, limitations)

  const probe = input.searchIndex
  if (!probe || probe.executed !== true) {
    return entry('searchIndex', label, 'unverified',
      '依赖与配置已就绪，但尚未检查检索索引状态；未执行探测不能判定索引可用',
      ['weflow-cli index status --json', 'weflow-cli index build --json'], limitations)
  }
  if (probe.success === false) {
    return entry('searchIndex', label, 'not_ready',
      '检索索引状态探测失败（未验证可用）',
      ['weflow-cli index status --json', 'weflow-cli check --json'], limitations)
  }
  if (probe.needsRebuild) {
    return entry('searchIndex', label, 'not_ready',
      '检索索引版本过旧，需要重建',
      ['weflow-cli index build --json'], limitations)
  }
  if (probe.built !== true) {
    return entry('searchIndex', label, 'not_ready',
      '检索索引尚未建立（微信自带 FTS 的文本检索仍可用，但补充索引不可用）',
      ['weflow-cli index build --json', 'weflow-cli check --json'], limitations)
  }
  if (probe.stale === true) {
    return entry('searchIndex', label, 'not_ready',
      '检索索引已过期或不完整，查询会拒绝半份索引',
      ['weflow-cli index build --json', 'weflow-cli index status --json'], limitations)
  }
  const skipped = probe.skippedShards ?? 0
  if (skipped > 0) {
    return entry('searchIndex', label, 'partial',
      `检索索引已建立，但有 ${skipped} 个分片未纳入（检索覆盖不完整）`,
      ['weflow-cli index build --json', 'weflow-cli index status --json'], limitations)
  }
  const rows = typeof probe.rows === 'number' ? `（${probe.rows} 条）` : ''
  return entry('searchIndex', label, 'ready',
    `检索索引已建立且为最新${rows}`,
    ['weflow-cli index status --json'], limitations)
}

export function buildTaskReadiness(input: TaskReadinessInput): TaskReadinessReport {
  const messageRead = messageProbeView(input.messageRead)
  const indexProbe = input.searchIndex
  const indexExecuted = indexProbe?.executed === true
  return {
    schema: 'weflow-check-readiness/v1',
    probes: {
      messageRead: {
        executed: messageRead.executed,
        coverage: messageRead.coverage,
        opened: messageRead.opened,
        failed: messageRead.failed,
      },
      searchIndex: {
        executed: indexExecuted,
        built: indexExecuted && typeof indexProbe?.built === 'boolean' ? indexProbe.built : null,
        stale: indexExecuted && typeof indexProbe?.stale === 'boolean' ? indexProbe.stale : null,
        skippedShards: indexExecuted && typeof indexProbe?.skippedShards === 'number' ? indexProbe.skippedShards : null,
      },
    },
    tasks: {
      messages: messageTask(input),
      searchIndex: searchIndexTask(input),
      export: exportTask(input),
    },
  }
}
