import { join } from 'path'
import { existsSync } from 'fs'
import { WcdbCore } from '../core/wcdbCore.js'
import { SqlcipherCore } from '../core/sqlcipherCore.js'
import { NtCore } from '../core/ntCore.js'
import type { ShardReport } from '../core/ntCore.js'
import { configService } from './configService.js'
import { connectFailure, classifyReadError, type ReadFailure } from './readFailure.js'
import type { ChatSession, Message, Contact, DataVersion } from '../types.js'
import { collectMessagesInRange, type StopReason } from './messageQuery.js'
import { mergeShardReports, type ReadPagination } from './readCoverage.js'
import { resolvePackageRoot } from '../utils/packageRoot.js'
import { filterVisible, isTalkerVisible } from './visibilityService.js'

/** 与 Python `sessions --keyword` 同口径：username/displayName/summary 任一包含关键字。 */
function filterSessionsByKeyword(sessions: ChatSession[], keyword?: string): ChatSession[] {
  if (!keyword) return sessions
  const kw = keyword.toLowerCase()
  return sessions.filter(s =>
    (s.username || '').toLowerCase().includes(kw) ||
    (s.displayName || '').toLowerCase().includes(kw) ||
    (s.summary || '').toLowerCase().includes(kw)
  )
}

/** 名单管理（whitelist/blacklist add）专用的最小候选形状，不含消息摘要 summary。 */
export interface TargetCandidate {
  username: string
  displayName: string
}

/** 仅按 username/displayName 过滤，避免通过名单添加命令间接按消息摘要探测隐藏会话。 */
function filterTargetCandidatesByKeyword(sessions: ChatSession[], keyword?: string): ChatSession[] {
  if (!keyword) return sessions
  const kw = keyword.toLowerCase()
  return sessions.filter(s =>
    (s.username || '').toLowerCase().includes(kw) ||
    (s.displayName || '').toLowerCase().includes(kw)
  )
}

/** Result shape for a detailed single-talker read (additive to the old `{messages}`). */
export interface MessagesDetailedResult {
  messages: Message[]
  failure?: ReadFailure
  shards?: ShardReport
  pagination?: ReadPagination
  pages?: number
  stoppedBy?: StopReason
  truncatedEarly?: boolean
}

export interface MessagesWithShardsResult {
  messages: Message[]
  shards?: ShardReport
  failure?: ReadFailure
}

/**
 * Sentinel used only to obtain the same shard metadata a nonexistent
 * conversation would produce, without reading the hidden conversation's rows.
 */
const HIDDEN_READ_SENTINEL = '__weflow_hidden_nonexistent_conversation__'

/** Never surface the hidden-read sentinel in a failure: look like the user's input. */
function scrubHiddenFailure(failure: ReadFailure, talker: string): ReadFailure {
  const fix = (value: unknown): any => typeof value === 'string'
    ? value.split(HIDDEN_READ_SENTINEL).join(talker) : value
  return {
    ...failure,
    message: fix(failure.message),
    detail: fix(failure.detail),
    next: fix(failure.next),
  }
}

// 创建单例
const wcdbCore = new WcdbCore()
const sqlcipherCore = new SqlcipherCore()

export class ChatService {
  private connected = false
  private activeVersion: DataVersion | null = null
  /** 4.x 是否通过原始 SQLite 连接 (而非 WCDB API) */
  private useRawSqlite4x = false
  /** NT 格式数据库访问 (通过 Python sqlcipher3) */
  private ntCore: NtCore | null = null
  /** connect4x 探针已经取回的会话；下一次 list 直接复用，省一次 Python spawn（只消费一次，避免长驻进程吃旧数据） */
  private probedSessions: ChatSession[] | null = null

  /**
   * 检测数据版本: 3.x 或 4.x
   */
  private detectVersion(): DataVersion | null {
    const version = configService.get('dataVersion')
    if (version === '3.x' || version === '4.x') return version as DataVersion

    // 自动检测: 检查已配置的路径
    const dbPath4x = configService.get('dbPath')
    const dbPath3x = configService.get('dbPath3x')
    const key4x = configService.get('decryptKey')
    const key3x = configService.get('decryptKey3x')

    // dbKeyMap（按盐的每库密钥表）也算 4.x 的凭据：macOS/Linux 上拿不到 decryptKey、
    // 但 `dbkey --scan-macos` 能给出每库密钥时，只有 dbPath + dbKeyMap 也是可用的。
    // 少了这一条，用户明明扫到了密钥，`sessions` 还会说"还没配置"（2026-12-05 实测）。
    const hasKeyMap = !!configService.get('dbKeyMap')
    if (dbPath3x && key3x) return '3.x'
    if (dbPath4x && (key4x || hasKeyMap)) return '4.x'

    return null
  }

  async connect(): Promise<{ success: boolean; error?: string }> {
    if (this.connected) return { success: true }

    const version = this.detectVersion()
    if (!version) {
      // 按平台给答案：Linux 上 init 取不到密钥，照着"运行 init"做只会再撞一次墙。
      const { unconfiguredHintInline } = await import('../utils/unconfiguredHint.js')
      return { success: false, error: unconfiguredHintInline() }
    }

    if (version === '4.x') {
      return this.connect4x()
    } else {
      return this.connect3x()
    }
  }

  private async connect4x(): Promise<{ success: boolean; error?: string }> {
    const dbPath = configService.get('dbPath')
    const wxid = configService.get('wxid')
    const decryptKey = configService.get('decryptKey')
    const ntConfigured = !!(configService.get('ntDbPath') && configService.get('ntKey'))
    // 扫描来的按盐密钥表也算凭据：全新机器上 hook 取不到口令时，靠它能直接读库
    const hasKeyMap = !!configService.get('dbKeyMap')

    // NT 配置完整时无需 decryptKey（非 Windows 平台密钥自动提取不可用，仅有 NT 密钥）
    if (!dbPath || (!decryptKey && !ntConfigured && !hasKeyMap)) {
      return { success: false, error: '4.x 配置不完整，请运行 weflow-cli init' }
    }

    // 方案 1: 使用已解密的 MSG0_decrypted.db (纯 SQLite)
    const rawMsg0Path = join(dbPath, wxid || '', 'Msg', 'Multi', 'MSG0_decrypted.db')
    if (existsSync(rawMsg0Path)) {
      const result = await sqlcipherCore.openRaw(rawMsg0Path, wxid || '')
      if (result.success) {
        this.connected = true
        this.activeVersion = '4.x'
        this.useRawSqlite4x = true
        return { success: true }
      }
    }

    // 方案 2: 尝试直接解密 MSG0.db (需要正确的密钥和盐值)
    const msg0Path = join(dbPath, wxid || '', 'Msg', 'Multi', 'MSG0.db')
    if (existsSync(msg0Path) && decryptKey) {
      const result = await sqlcipherCore.open4x(msg0Path, decryptKey, wxid || '')
      if (result.success) {
        this.connected = true
        this.activeVersion = '4.x'
        this.useRawSqlite4x = true
        return { success: true }
      }
    }

    // 方案 3: 尝试 NT 格式数据库 (xwechat_files/*/db_storage/message/message_0.db)
    const ntDbPath = configService.get('ntDbPath')
    const ntKey = configService.get('ntKey')
    const ntSalt = configService.get('ntSalt')
    // 有 dbKeyMap 时不需要 ntKey/ntSalt：`nt_common.derive_database_key` 会按每个库
    // 自己的 salt 去 dbKeyMap 里精确取（macOS 4.2.1 就是靠这条路读通的）。
    const ntReady = !!(ntDbPath && existsSync(ntDbPath)
      && ((ntKey && ntSalt) || hasKeyMap))
    if (ntReady) {
      this.ntCore = new NtCore(ntDbPath, ntKey || '', ntSalt || '')
      // 自动发现 contact.db 路径
      if (this.ntCore.autoDetectContactDb()) {
        const allConfig = configService.getAll()
        if (allConfig.contactKey && allConfig.contactSalt) {
          this.ntCore.contactKey = allConfig.contactKey
          this.ntCore.contactSalt = allConfig.contactSalt
        }
      }
      // 快速验证: 尝试获取会话列表
      const testResult = await this.ntCore.getSessions()
      if (testResult.success) {
        this.connected = true
        this.activeVersion = '4.x'
        // 探针已经拿到完整会话列表；首个 listSessions/listSessionsDetailed 直接复用它。
        this.probedSessions = testResult.sessions ?? []
        return { success: true }
      }
      this.ntCore = null
    }

    // 方案 4: 尝试 WCDB API 连接 (需要 db_storage/session.db 结构，仅 3.x 兼容)
    // Use package root instead of cwd for global install support
    const pkgRoot = resolvePackageRoot(import.meta.url)
    const resourcesPath = join(pkgRoot, 'resources')
    wcdbCore.setPaths(resourcesPath, '')

    const ok = await wcdbCore.open(dbPath, decryptKey, wxid || '')
    if (ok) {
      this.connected = true
      this.activeVersion = '4.x'
      this.useRawSqlite4x = false
      return { success: true }
    }

    // 所有方案失败，给出明确的指导
    const msgDir = join(dbPath, wxid || '', 'Msg', 'Multi')
    return {
      success: false,
      error: [
        '4.x 数据库连接失败，请尝试以下方案之一：',
        '',
        '方案 A - 使用解密工具 (推荐):',
        `  python scripts/scan_decrypt_4x.py --db "${msg0Path}" --out "${rawMsg0Path}"`,
        '',
        '方案 B - NT 格式数据库 (微信 4.x 新版):',
        '  1. 确保微信正在运行',
        '  2. 运行: weflow-cli init (将自动扫描 NT 数据库)',
        '',
        '方案 C - 重新提取密钥 (需要重启微信):',
        '  1. 关闭微信 4.x (Weixin.exe)',
        '  2. 运行: weflow-cli dbkey --timeout 120000',
        '  3. 启动微信并登录，密钥将在登录时自动捕获',
        '  4. 保存密钥: weflow-cli config set decryptKey <64位密钥>',
        '',
        '方案 D - 手动指定已解密数据库路径:',
        `  将已解密的数据库放到: ${rawMsg0Path}`,
      ].join('\n'),
    }
  }

  private async connect3x(): Promise<{ success: boolean; error?: string }> {
    const dbPath = configService.get('dbPath3x')
    const wxid = configService.get('wxid')
    const decryptKey = configService.get('decryptKey3x')

    if (!dbPath || !decryptKey) {
      return { success: false, error: '3.x 配置不完整，请运行 weflow-cli init' }
    }

    const ok = await sqlcipherCore.open(dbPath, decryptKey, wxid || '')
    if (ok.success) {
      this.connected = true
      this.activeVersion = '3.x'
      return { success: true }
    }
    return { success: false, error: ok.error || '3.x 数据库连接失败' }
  }


  /**
   * 与 `listSessions` 相同，但**把失败原因带出来**（issue #16）。
   *
   * `listSessions` 在连不上/查不出时返回 `[]`，调用方无法区分「失败」和「确实没有会话」。
   * 这里返回 `failure`，让 CLI 能明确告诉用户"这是读取没完成，不代表没有数据"。
   *
   * 只新增方法，不改 `listSessions` 的签名——那有十几个调用点，改签名会把失败处理
   * 强行摊到每个调用方，而它们大多并不需要。
   */
  /** 取走 connect 探针缓存的会话（只消费一次；没有则为 null）。 */
  private consumeProbedSessions(): ChatSession[] | null {
    const cached = this.probedSessions
    this.probedSessions = null
    return cached
  }

  async listSessionsDetailed(keyword?: string, limit = 50): Promise<{
    sessions: ChatSession[]
    failure?: ReadFailure
  }> {
    const conn = await this.connect()
    if (!conn.success) return { sessions: [], failure: connectFailure(conn.error) }

    if (this.ntCore) {
      const cached = this.consumeProbedSessions()
      if (cached !== null) {
        const sessions = filterSessionsByKeyword(cached, keyword)
        return { sessions: filterVisible(sessions, s => s.username) }
      }
      const result = await this.ntCore.getSessions(keyword)
      if (!result.success) return { sessions: [], failure: classifyReadError(result.error) }
      return { sessions: filterVisible(result.sessions ?? [], s => s.username) }
    }
    const core = this.activeVersion === '4.x'
      ? (this.useRawSqlite4x ? sqlcipherCore : wcdbCore)
      : sqlcipherCore
    const result = await core.getSessions()
    if (!result.success) return { sessions: [], failure: classifyReadError(result.error) }
    return { sessions: filterVisible(result.sessions ?? [], s => s.username) }
  }

  private async fetchRawSessions(keyword?: string): Promise<ChatSession[] | null> {
    const conn = await this.connect()
    if (!conn.success) return null

    if (this.ntCore) {
      const cached = this.consumeProbedSessions()
      if (cached !== null) return cached
      const result = await this.ntCore.getSessions(keyword)
      if (!result.success || !result.sessions) return null
      return result.sessions
    }
    if (this.activeVersion === '4.x') {
      const core = this.useRawSqlite4x ? sqlcipherCore : wcdbCore
      const result = await core.getSessions()
      if (!result.success || !result.sessions) return null
      return result.sessions
    }
    if (this.activeVersion === '3.x') {
      const result = await sqlcipherCore.getSessions()
      if (!result.success || !result.sessions) return null
      return result.sessions
    }
    return []
  }

  async listSessions(keyword?: string, limit = 50): Promise<ChatSession[]> {
    const raw = await this.fetchRawSessions(keyword)
    if (!raw) return []

    let sessions = filterVisible(raw, s => s.username)
    sessions = filterSessionsByKeyword(sessions, keyword)

    return sessions.slice(0, limit)
  }

  /**
   * 仅供名单管理（`whitelist add` / `blacklist add`）解析目标会话使用。
   *
   * 开启 `readVisibility=whitelist/blacklist` 时，`listSessions` 会过滤掉隐藏会话，导致无法按昵称添加目标。
   * 这里跳过读取侧可见性过滤，但只返回 `{ username, displayName }`，且不按消息摘要（`summary`）匹配；
   * 空白关键字直接返回空数组，不枚举隐藏会话；未传 `limit` 时返回完整匹配集以便上层做精确重名判定。
   */
  async listTargetCandidates(keyword: string, limit?: number): Promise<TargetCandidate[]> {
    const trimmed = String(keyword || '').trim()
    if (!trimmed) return []
    const raw = await this.fetchRawSessions(trimmed)
    if (!raw) return []

    const matched = filterTargetCandidatesByKeyword(raw, trimmed)
    const sliced = typeof limit === 'number' && limit > 0 ? matched.slice(0, limit) : matched
    return sliced.map(s => ({
      username: s.username,
      displayName: s.displayName || '',
    }))
  }

  /**
   * 与 `getMessages` 相同，但把失败原因、分片报告与分页信息带出来。
   *
   * 隐藏会话不读自己的数据：用一条保证不存在的哨兵会话读分片报告，使返回形状与
   * "查一个不存在的会话"一致（错误、计数、meta 都不透露被隐藏会话是否存在）。
   */
  async getMessagesDetailed(
    talker: string,
    limit = 0,
    offset = 0,
  ): Promise<MessagesDetailedResult> {
    const read = await this.getMessagesWithShards(talker, limit, offset)
    return {
      messages: read.messages,
      ...(read.failure ? { failure: read.failure } : {}),
      ...(read.shards ? { shards: read.shards } : {}),
      pagination: {
        limit, offset, returned: read.messages.length,
        mayHaveMore: limit > 0 && read.messages.length >= limit,
      },
    }
  }

  async getMessages(
    talker: string,
    limit = 0,
    offset = 0,
  ): Promise<Message[]> {
    const conn = await this.connect()
    if (!conn.success) return []
    if (!isTalkerVisible(talker)) return []

    if (this.ntCore) {
      const result = await this.ntCore.getMessages(talker, limit, offset)
      if (!result.success || !result.messages) return []
      return result.messages
    } else if (this.activeVersion === '4.x') {
      if (this.useRawSqlite4x) {
        const result = await sqlcipherCore.getMessages(talker, limit, offset)
        if (!result.success || !result.messages) return []
        return result.messages
      }
      const result = await wcdbCore.getMessages(talker, limit, offset)
      if (!result.success || !result.messages) return []
      return result.messages
    } else if (this.activeVersion === '3.x') {
      const result = await sqlcipherCore.getMessages(talker, limit, offset)
      if (!result.success || !result.messages) return []
      return result.messages
    }

    return []
  }

  /**
   * Messages plus a per-shard read report, when the backend can produce one.
   *
   * Only the NT path (Python) knows about shards. The legacy 3.x, raw-4.x and
   * WCDB paths return `shards: undefined`, which callers must read as "this
   * backend cannot tell you" rather than "everything was read" - see
   * `coverage: 'unverified'` in docs/SYNC_CONTRACT.md.
   *
   * Connection/query failures return `failure` (not an empty success); hidden
   * talkers read a guaranteed-nonexistent sentinel so metadata matches a
   * nonexistent conversation.
   */
  async getMessagesWithShards(
    talker: string,
    limit = 0,
    offset = 0,
    fromTime?: number | null,
  ): Promise<MessagesWithShardsResult> {
    const target = isTalkerVisible(talker) ? talker : HIDDEN_READ_SENTINEL
    const conn = await this.connect()
    if (!conn.success) return { messages: [], failure: connectFailure(conn.error) }

    if (this.ntCore) {
      const result = await this.ntCore.getMessagesWithShards(target, limit, offset, fromTime)
      if (!result.success) {
        const failure = classifyReadError(result.error ?? 'read failed')
        return { messages: [], failure: target === talker ? failure : scrubHiddenFailure(failure, talker) }
      }
      return {
        messages: result.messages ?? [],
        ...(result.shards ? { shards: result.shards } : {}),
      }
    }

    // The other backends have no shard report and no range pushdown. They
    // return everything and the caller's own window filter does the rest,
    // which is why a sync over them reports `coverage: 'unverified'`.
    //
    // Query failures are still reported as `failure`: otherwise a broken
    // legacy backend would look like an empty, successful read to callers
    // (`new-messages`, `messages --json`) that rely on this detailed API.
    let result: { success: boolean; messages?: Message[]; error?: string }
    if (this.activeVersion === '4.x') {
      result = this.useRawSqlite4x
        ? await sqlcipherCore.getMessages(target, limit, offset)
        : await wcdbCore.getMessages(target, limit, offset)
    } else if (this.activeVersion === '3.x') {
      result = await sqlcipherCore.getMessages(target, limit, offset)
    } else {
      return { messages: [] }
    }
    if (!result.success || !result.messages) {
      const failure = classifyReadError(result.error ?? 'read failed')
      return { messages: [], failure: target === talker ? failure : scrubHiddenFailure(failure, talker) }
    }
    return { messages: result.messages }
  }

  async getMessagesInRange(
    talker: string,
    limit = 0,
    from?: number,
    to?: number,
  ): Promise<Message[]> {
    if (from === undefined && to === undefined) {
      return this.getMessages(talker, limit)
    }
    return collectMessagesInRange(
      (pageLimit, offset) => this.getMessages(talker, pageLimit, offset),
      limit,
      { from, to },
    )
  }

  /**
   * Range read with per-page shard reports merged (deduplicated by shard).
   *
   * Mirrors `collectMessagesInRangeDetailed`'s paging/limit/short-page rules so
   * order, bounds and offset behaviour stay identical; the only addition is
   * the shard report and failure carried from the same pages. Hidden talkers
   * use the sentinel, so they look like a nonexistent conversation.
   */
  async getMessagesInRangeDetailed(
    talker: string,
    limit = 0,
    from?: number,
    to?: number,
  ): Promise<MessagesDetailedResult> {
    if (from === undefined && to === undefined) {
      return this.getMessagesDetailed(talker, limit, 0)
    }
    const hiddenRead = !isTalkerVisible(talker)
    const target = hiddenRead ? HIDDEN_READ_SENTINEL : talker
    const pageSize = 500
    const messages: Message[] = []
    const reports: Array<ShardReport | undefined> = []
    let offset = 0
    let pages = 0
    let stoppedBy: StopReason = 'exhausted'
    let reachedFrom = from === undefined
    let failure: ReadFailure | undefined
    let truncatedEarly = false
    let mayHaveMore = false

    while (true) {
      const page = await this.getMessagesWithShards(target, pageSize, offset, from)
      if (page.failure) {
        failure = page.failure
        break
      }
      if (page.shards) reports.push(page.shards)
      pages += 1
      if (page.messages.length === 0) {
        stoppedBy = 'exhausted'
        reachedFrom = true
        break
      }
      let oldestTimestamp = Number.POSITIVE_INFINITY
      let hitLimit = false
      for (const message of page.messages) {
        const timestamp = Number(message.createTime)
        if (!Number.isFinite(timestamp)) continue
        oldestTimestamp = Math.min(oldestTimestamp, timestamp)
        if (from !== undefined && timestamp < from) continue
        if (to !== undefined && timestamp > to) continue
        messages.push(message)
        if (limit > 0 && messages.length >= limit) {
          stoppedBy = 'limit'
          mayHaveMore = true
          hitLimit = true
          break
        }
      }
      if (hitLimit) break
      offset += page.messages.length
      if (from !== undefined && oldestTimestamp < from) {
        stoppedBy = 'range'
        reachedFrom = true
        break
      }
      if (page.messages.length < pageSize) {
        if (pages === 1) {
          // A short first page is unambiguous: nothing has shifted yet.
          stoppedBy = 'exhausted'
          reachedFrom = true
          break
        }
        // A later short page: the lower bound may have been pushed into SQL
        // (NT does), so every returned row is >= from and "oldest < from"
        // can never fire - a healthy last page of 501/1001 rows used to look
        // like early truncation. Confirm exhaustion with ONE bounded probe at
        // the next offset when a lower bound is present:
        //  - empty probe  -> genuinely exhausted (healthy 501 etc.);
        //  - any row      -> older rows exist after a short page: real early
        //                    truncation / paging shift (keep refusing exports);
        //  - probe failure -> carry the failure; never claim complete.
        if (from !== undefined) {
          const probe = await this.getMessagesWithShards(target, 1, offset, from)
          if (probe.failure) {
            failure = probe.failure
            break
          }
          if (probe.shards) reports.push(probe.shards)
          if (probe.messages.length > 0) {
            stoppedBy = 'short-page'
            truncatedEarly = true
            mayHaveMore = true
            break
          }
          stoppedBy = 'exhausted'
          reachedFrom = true
          break
        }
        stoppedBy = 'short-page'
        truncatedEarly = !reachedFrom
        break
      }
    }

    if (failure) {
      return {
        messages,
        failure: hiddenRead ? scrubHiddenFailure(failure, talker) : failure,
        ...(mergeShardReports(reports) ? { shards: mergeShardReports(reports) } : {}),
        pagination: { limit, offset: 0, returned: messages.length, mayHaveMore: false },
        pages, stoppedBy, truncatedEarly,
      }
    }
    if (stoppedBy !== 'range' && stoppedBy !== 'exhausted') mayHaveMore = true
    const merged = mergeShardReports(reports)
    return {
      messages,
      ...(merged ? { shards: merged } : {}),
      pagination: {
        limit, offset: 0, returned: messages.length, mayHaveMore,
      },
      pages, stoppedBy, truncatedEarly,
    }
  }

  /**
   * 与 `listContacts` 相同，但**把失败原因带出来**：连接失败 / 查询失败 / 确实没有匹配。
   *
   * `listContacts` 在连不上或查询报错时返回 `[]`，调用方分不清「读取没成功」和「没有联系人」。
   * 这里复用 `listSessionsDetailed` 的详细结果模式；旧数组接口保持原样，内部调用本方法。
   * 可见性过滤在读取侧完成：被隐藏的联系人与不存在的联系人返回同样的空成功，不附带提示。
   */
  async listContactsDetailed(keyword?: string, limit = 200): Promise<{
    contacts: Contact[]
    failure?: ReadFailure
  }> {
    const conn = await this.connect()
    if (!conn.success) return { contacts: [], failure: connectFailure(conn.error) }

    let contacts: Contact[] = []
    try {
      if (this.ntCore) {
        const result = await this.ntCore.getContacts(keyword, limit)
        if (!result.success || !result.contacts) {
          return { contacts: [], failure: classifyReadError(result.error ?? 'contact read failed') }
        }
        contacts = result.contacts
      } else if (this.activeVersion === '4.x') {
        if (this.useRawSqlite4x) {
          const result = await sqlcipherCore.getContacts()
          if (!result.success || !result.contacts) {
            return { contacts: [], failure: classifyReadError(result.error ?? 'contact read failed') }
          }
          contacts = result.contacts
        } else {
          const result = await wcdbCore.getContactsCompact()
          if (!result.success || !result.contacts) {
            return { contacts: [], failure: classifyReadError(result.error ?? 'contact read failed') }
          }
          contacts = result.contacts
        }
      } else if (this.activeVersion === '3.x') {
        const result = await sqlcipherCore.getContacts()
        if (!result.success || !result.contacts) {
          return { contacts: [], failure: classifyReadError(result.error ?? 'contact read failed') }
        }
        contacts = result.contacts
      }
    } catch (error) {
      return {
        contacts: [],
        failure: classifyReadError(error instanceof Error ? error.message : String(error)),
      }
    }

    contacts = filterVisible(contacts, c => c.username)
    if (keyword) {
      const kw = keyword.toLowerCase()
      contacts = contacts.filter(c =>
        (c.username || '').toLowerCase().includes(kw) ||
        (c.displayName || '').toLowerCase().includes(kw) ||
        (c.remark || '').toLowerCase().includes(kw) ||
        (c.nickname || '').toLowerCase().includes(kw)
      )
    }

    return { contacts: contacts.slice(0, limit) }
  }

  async listContacts(keyword?: string, limit = 200): Promise<Contact[]> {
    const detailed = await this.listContactsDetailed(keyword, limit)
    return detailed.contacts
  }

  disconnect(): void {
    if (this.ntCore) {
      this.ntCore = null
    }
    if (this.activeVersion === '4.x') {
      if (this.useRawSqlite4x) {
        try { sqlcipherCore.close() } catch { }
      }
      try { wcdbCore.close() } catch { }
    } else if (this.activeVersion === '3.x') {
      try { sqlcipherCore.close() } catch { }
    }
    this.connected = false
    this.activeVersion = null
    this.useRawSqlite4x = false
  }

  // ====== SNS (朋友圈本地缓存查询) ======
  // 4.x 支持两条路径: WCDB API 或 NT (Python sqlcipher3)

  /** 当前连接是否支持朋友圈查询 */
  isSnsSupported(): boolean {
    if (!this.connected || this.activeVersion !== '4.x') return false
    // 路径 1: WCDB API (传统 4.x)
    if (!this.useRawSqlite4x && !this.ntCore) return true
    // 路径 2: NT + sns config 已配置
    if (this.ntCore) {
      const snsPath = configService.get('snsDbPath')
      const snsKey = configService.get('snsKey')
      const snsSalt = configService.get('snsSalt')
      return !!(snsPath && snsKey && snsSalt)
    }
    return false
  }

  /** 朋友圈一条动态的媒体落地（视频/图片）。**返回里带本机路径**，交给谁由调用方决定。 */
  async getSnsMedia(opts: { tid: string; out?: string }): Promise<{ success: boolean; schema?: string; media?: any[]; total?: number; resolved?: number; error?: string }> {
    if (!this.ntCore) {
      return { success: false, error: '媒体落地目前只支持 NT 通道（需 sns.db 密钥）' }
    }
    const snsPath = configService.get('snsDbPath')
    const snsKey = configService.get('snsKey')
    const snsSalt = configService.get('snsSalt')
    if (!snsPath || !snsKey || !snsSalt) {
      return { success: false, error: '缺少 sns.db 配置，请先运行 weflow-cli sns capture-key' }
    }
    return this.ntCore.getSnsMedia(snsPath, snsKey, snsSalt, opts)
  }

  /** 朋友圈的评论与点赞（`SnsMessage_tmp3`）。NT 通道才有；WCDB 通道暂不支持。 */
  async getSnsComments(opts: { tid?: string; limit?: number } = {}): Promise<{ success: boolean; schema?: string; feeds?: any[]; error?: string }> {
    if (!this.ntCore) {
      return { success: false, error: '评论/点赞目前只支持 NT 通道（需 sns.db 密钥）' }
    }
    const snsPath = configService.get('snsDbPath')
    const snsKey = configService.get('snsKey')
    const snsSalt = configService.get('snsSalt')
    if (!snsPath || !snsKey || !snsSalt) {
      return { success: false, error: '缺少 sns.db 配置，请先运行 weflow-cli sns capture-key' }
    }
    return this.ntCore.getSnsComments(snsPath, snsKey, snsSalt, opts)
  }

  async getSnsTimeline(opts: {
    limit?: number
    offset?: number
    usernames?: string[]
    keyword?: string
    startTime?: number
    endTime?: number
    withComments?: boolean
  } = {}): Promise<{ success: boolean; schema?: string; timeline?: any[]; error?: string }> {
    if (!this.isSnsSupported()) {
      return { success: false, error: '当前数据通道不支持朋友圈查询 (需 4.x WCDB 或 NT+sns 配置)' }
    }
    // NT 路径
    if (this.ntCore) {
      const snsPath = configService.get('snsDbPath')
      const snsKey = configService.get('snsKey')
      const snsSalt = configService.get('snsSalt')
      return this.ntCore.getSnsTimeline(snsPath, snsKey, snsSalt, opts)
    }
    // WCDB 路径
    return wcdbCore.getSnsTimeline(
      opts.limit ?? 20,
      opts.offset ?? 0,
      opts.usernames,
      opts.keyword,
      opts.startTime,
      opts.endTime,
    )
  }

  async getSnsUsernames(): Promise<{ success: boolean; usernames?: string[]; error?: string }> {
    if (!this.isSnsSupported()) {
      return { success: false, error: '当前数据通道不支持朋友圈查询 (需 4.x WCDB 或 NT+sns 配置)' }
    }
    if (this.ntCore) {
      const snsPath = configService.get('snsDbPath')
      const snsKey = configService.get('snsKey')
      const snsSalt = configService.get('snsSalt')
      return this.ntCore.getSnsUsernames(snsPath, snsKey, snsSalt)
    }
    return wcdbCore.getSnsUsernames()
  }

  async getSnsExportStats(myWxid?: string): Promise<{ success: boolean; data?: { totalPosts: number; totalFriends: number; myPosts: number | null }; error?: string }> {
    if (!this.isSnsSupported()) {
      return { success: false, error: '当前数据通道不支持朋友圈查询 (需 4.x WCDB 或 NT+sns 配置)' }
    }
    if (this.ntCore) {
      const snsPath = configService.get('snsDbPath')
      const snsKey = configService.get('snsKey')
      const snsSalt = configService.get('snsSalt')
      return this.ntCore.getSnsExportStats(snsPath, snsKey, snsSalt, myWxid)
    }
    return wcdbCore.getSnsExportStats(myWxid)
  }

  // ====== 收藏 (favorite.db, 仅 NT 路径) ======

  /** 当前连接是否支持收藏查询 */
  isFavSupported(): boolean {
    return this.favUnavailableReason() === null
  }

  /**
   * 收藏不可用的具体原因, null 表示可用。
   *
   * 旧实现把「通道不对」和「没配密钥」压成一个 false, 于是没配 favKey 时报的是
   * 「需 4.x NT 连接」—— 与用户实际看到的状态(4.x 已连接)矛盾, 也指错了修改方向。
   */
  favUnavailableReason(): 'channel' | 'path' | 'key' | null {
    if (!this.connected || this.activeVersion !== '4.x' || !this.ntCore) return 'channel'
    if (!configService.get('favDbPath')) return 'path'
    if (!configService.get('favKey') && !configService.get('favPassphrase')) return 'key'
    return null
  }

  /** 解析收藏密钥: 优先 favKey, 其次从 favPassphrase + 库 salt 派生 */
  private resolveFavKey(): string | null {
    const favKey = configService.get('favKey')
    if (favKey) return favKey
    const favPass = configService.get('favPassphrase')
    const favPath = configService.get('favDbPath')
    if (!favPass || !favPath) return null
    const salt = NtCore.readDbSalt(favPath)
    if (!salt) return null
    const derived = NtCore.deriveRawKey(favPass, salt)
    configService.set('favKey', derived)
    return derived
  }

  async getFavorites(opts: {
    limit?: number; offset?: number; keyword?: string; favType?: number;
  } = {}): Promise<{ success: boolean; favorites?: any[]; total?: number; error?: string }> {
    if (!this.isFavSupported()) {
      return { success: false, error: '当前数据通道不支持收藏查询 (需 4.x NT 连接 + fav 配置)' }
    }
    const favPath = configService.get('favDbPath')
    const favKey = this.resolveFavKey()
    if (!favKey) return { success: false, error: '收藏密钥解析失败 (favKey/favPassphrase 配置无效)' }
    return this.ntCore!.getFavorites(favPath, favKey, opts)
  }
}

export const chatService = new ChatService()
