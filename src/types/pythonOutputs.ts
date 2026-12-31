/**
 * Python 脚本输出的类型契约（方向 2）。
 *
 * 为什么要有它：`runPythonJson<T>` 虽然泛型，但调用点几乎都填 `any`——Python 改了字段名，
 * TS 侧只会静默拿到 `undefined`（本仓库反复踩的"静默漂移"）。这里先给**高频/高风险**的
 * 几个脚本建 interface，调用处填上；新增字段时编译期就能看见。
 *
 * 约定：只描述**我们确实会读**的字段；脚本多给的字段不列（用 index 签名兜底的地方会注明）。
 */

/** `scripts/search_messages.py --json`
 *
 * 注意 `success: false` 时只有 `error`；`hits` 与 `coverage` 都可能缺省（参数错误时）。
 */
export interface SearchMessageHit {
  talker: string
  displayName: string
  /** '群聊' | '单聊' | '公众号' | '服务号' …（脚本 classify 的结果） */
  kind: string
  time: number
  localId: number
  snippet: string
  /** 合并转发展开时才有 */
  forward?: {
    items: Array<{ title: string; desc: string; source: string; time: string; items?: SearchMessageHit['forward'] }>
    count: number
    preview: string
    truncated?: string | null
  } | null
  /** `--with-text` 才有 */
  text?: string
  /** 这条是图片/语音/视频/文件/链接（`--with-media` 或索引召回） */
  media?: { kind: string } | null
  /** 补充索引召回时的类型标签（图片/文件/…） */
  kindHint?: string
}

export interface SearchMessagesCoverage {
  indexed: number
  total: number | null
  percent: number | null
  note: string
  sampledAt?: string
  /**
   * 分片覆盖（B3）：`scanned/opened/failed` 是分片能不能读，和前面的 `indexed/total`
   * （索引覆盖率）是两个维度。缺失时按「分片覆盖未知」处理，不能拿索引 100% 代替。
   */
  shards?: {
    scanned?: number
    opened?: number
    failed?: number
  } | null
  index?: {
    mode?: string
    built?: boolean
    stale?: boolean
    rows?: number | null
    updatedAt?: string
    skippedShards?: Array<{ name?: string; reason?: string }>
  }
}

export interface SearchMessagesResult {
  success?: boolean
  error?: string
  hits: SearchMessageHit[]
  coverage: SearchMessagesCoverage
  elapsedMs: number
  scannedRows: number
  scannedTables: number
  scope: string
  allWords: boolean
  sort: string
  talkers: string[]
  /** 命中数达到 limit（可能还有更多；脚本按 len(hits) >= limit 计算，旧脚本可能没有） */
  truncated?: boolean
}

/** `scripts/nt_decrypt.py sessions --json` */
export interface NtSession {
  username: string
  displayName?: string
  summary?: string
  lastTime?: number
  messageCount?: number
}

export interface NtSessionsResult {
  sessions: NtSession[]
}

/** `scripts/nt_decrypt.py messages --json` */
export interface NtMessage {
  localId: number
  createTime: number
  localType?: number
  content: string
  sender?: string
  isSender?: boolean
}

export interface NtMessagesResult {
  messages: NtMessage[]
}

/** `scripts/wechat_ledger.py --json` */
export interface LedgerRow {
  kind: string
  time?: number
  sessionDisplay?: string
  direction?: string
  counterparty?: string
  counterpartyDisplay?: string
  hbStatus?: number | string
  receiveStatus?: number | string
  invalidTime?: string
}

export interface LedgerResult {
  success: boolean
  error?: string
  redEnvelopes: number
  transfers: number
  rows: LedgerRow[]
}

/** `scripts/wechat_avatar.py --json`（三种 action 的并集） */
export interface AvatarResult {
  success: boolean
  error?: string
  action?: 'avatar.export' | 'avatar.export-all' | string
  username?: string
  bytes?: number
  historyCount?: number
  out?: string
  dir?: string
  written?: number
  users?: string[]
}

/** `scripts/graph_3d.py` / `graph_2d.py --json` */
export interface GraphResult {
  success?: boolean
  error?: string
  action?: string
  dryRun?: boolean
  out?: string
  nodes: number
  links: number
  mb?: number
  dims?: number
}

/** `scripts/route_cards.py ask … --json`（会话字面命中 + 每会话的候选词/要点） */
export interface RouteCard {
  id: number
  kind: string
  label: string
  messages: number
  lastDaysAgo: number
}

export interface RouteCardsResult {
  ranked: RouteCard[]
  terms: string[]
  /** 会话 id → 该会话里的少量原文行（`text` 是正文；出网前还要过隐私档位） */
  messages: Record<string, Array<{ text?: string } & Record<string, unknown>>>
}

/** `scripts/reply_debt.py --dry-run --json`（只报"会发多少"，零出境） */
export interface ReplyDebtPreview {
  success: boolean
  error?: string
  conversations: number
  stateChars: number
}

/** `scripts/reply_debt.py --json`（逐会话判断结果） */
export interface ReplyDebtResult {
  success?: boolean
  error?: string
  debts: Array<Record<string, unknown>>
}

/** `scripts/extract_todos.py list --json --meta`（`items` + 是否提取过） */
export interface TodoListMeta {
  extracted: boolean
  items: Array<Record<string, unknown>>
}

/** `scripts/read_image.py --json`（取图：要么给 base64，要么给"为什么没有"） */
export interface ReadImageResult {
  b64?: string
  mime?: string
  width?: number
  height?: number
  reason?: string
  /** 取不到时的补充说明（例如「取缩略图密钥需要微信在运行」） */
  hint?: string
  error?: string
}

/** `scripts/read_document.py --locate-only --json` 与 `--json`（两种模式） */
export interface ReadDocumentResult {
  ok?: boolean
  error?: string
  found_path?: string
  format?: string
  chars?: number
  truncated?: boolean
  text?: string
}

/** `scripts/semantic_search.py search … --json` */
export interface SemanticSearchItem {
  title?: string
  date?: string
  text?: string
  source?: string
  [key: string]: unknown
}

export interface SemanticSearchResult {
  success?: boolean
  error?: string
  results?: SemanticSearchItem[]
  [key: string]: unknown
}

/** `scripts/daily_stats.py --json` */
export interface DailyStatsSource {
  name?: string
  pushed?: number
  [key: string]: unknown
}

export interface DailyStatsResult {
  sources?: DailyStatsSource[]
  period?: { start?: string; end?: string }
  [key: string]: unknown
}

/** `scripts/wiki_lint.py --json`（体检结果，字段随体检项增加） */
export interface WikiLintResult {
  lineLabel?: string
  broken?: unknown[]
  orphans?: unknown[]
  empty?: unknown[]
  duplicateTitles?: Record<string, unknown>
  crossLineSameName?: unknown[]
  pages?: number
  [key: string]: unknown
}

/** `scripts/draft_reply.py --dry-run --json` */
export interface DraftReplyPreview {
  success?: boolean
  error?: string
  name?: string
  messages?: number
  stateChars?: number
  count?: number
  calls?: number | string
  lastFromMe?: boolean
  models?: { judge?: string; draft?: string }
  [key: string]: unknown
}

/** `scripts/draft_reply.py --stdin --yes --json`（真正起草时的结果） */
export interface DraftReplyResult {
  success?: boolean
  error?: string
  drafts?: Array<{ text?: string; [key: string]: unknown }>
  judgment?: { intent?: string; action?: string; risk?: number }
  gate?: string
  reason?: string
  advice?: string[]
  premise?: string
  [key: string]: unknown
}

/** `scripts/extract_todos.py done|undone --json`（只关心成败） */
export interface TodoMutationResult {
  success?: boolean
  error?: string
  [key: string]: unknown
}

/** `scripts/wechat_extras.py <kind> --json`（按 kind 分组的结果 + 分组级错误） */
export interface ExtrasResult {
  success?: boolean
  results?: Record<string, unknown>
  errors?: Record<string, string>
  [key: string]: unknown
}
