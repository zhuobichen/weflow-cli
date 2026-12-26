import { join } from 'path'
import { existsSync } from 'fs'
import { WcdbCore } from '../core/wcdbCore.js'
import { SqlcipherCore } from '../core/sqlcipherCore.js'
import { NtCore } from '../core/ntCore.js'
import type { ShardReport } from '../core/ntCore.js'
import { configService } from './configService.js'
import { connectFailure, classifyReadError, type ReadFailure } from './readFailure.js'
import type { ChatSession, Message, Contact, DataVersion } from '../types.js'
import { collectMessagesInRange } from './messageQuery.js'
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

  async listSessions(keyword?: string, limit = 50): Promise<ChatSession[]> {
    const conn = await this.connect()
    if (!conn.success) return []

    let sessions: ChatSession[] = []

    if (this.ntCore) {
      const cached = this.consumeProbedSessions()
      if (cached !== null) {
        sessions = cached
      } else {
        const result = await this.ntCore.getSessions(keyword)
        if (!result.success || !result.sessions) return []
        sessions = result.sessions
      }
    } else if (this.activeVersion === '4.x') {
      if (this.useRawSqlite4x) {
        const result = await sqlcipherCore.getSessions()
        if (!result.success || !result.sessions) return []
        sessions = result.sessions
      } else {
        const result = await wcdbCore.getSessions()
        if (!result.success || !result.sessions) return []
        sessions = result.sessions
      }
    } else if (this.activeVersion === '3.x') {
      const result = await sqlcipherCore.getSessions()
      if (!result.success || !result.sessions) return []
      sessions = result.sessions
    }

    sessions = filterVisible(sessions, s => s.username)
    sessions = filterSessionsByKeyword(sessions, keyword)

    return sessions.slice(0, limit)
  }

  /**
   * 与 `getMessages` 相同，但把失败原因带出来（issue #16 的另一半）。
   *
   * `getMessages` 失败时返回 `[]`，与"这段对话确实没有消息"无法区分；而 `messages`
   * 命令的空结果提示目前只覆盖了"ID 拼错"这一种情况。库读不出来时会静默显示"未找到消息"。
   */
  async getMessagesDetailed(
    talker: string,
    limit = 0,
    offset = 0
  ): Promise<{ messages: Message[]; failure?: ReadFailure }> {
    const conn = await this.connect()
    if (!conn.success) return { messages: [], failure: connectFailure(conn.error) }
    if (!isTalkerVisible(talker)) return { messages: [] }

    if (this.ntCore) {
      const result = await this.ntCore.getMessages(talker, limit, offset)
      if (!result.success) return { messages: [], failure: classifyReadError(result.error) }
      return { messages: result.messages ?? [] }
    }
    const core = this.activeVersion === '4.x'
      ? (this.useRawSqlite4x ? sqlcipherCore : wcdbCore)
      : sqlcipherCore
    const result = await core.getMessages(talker, limit, offset)
    if (!result.success) return { messages: [], failure: classifyReadError(result.error) }
    return { messages: result.messages ?? [] }
  }

  async getMessages(
    talker: string,
    limit = 0,
    offset = 0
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
   */
  async getMessagesWithShards(
    talker: string,
    limit = 0,
    offset = 0,
    fromTime?: number | null
  ): Promise<{ messages: Message[]; shards?: ShardReport }> {
    const conn = await this.connect()
    if (!conn.success) return { messages: [] }
    if (!isTalkerVisible(talker)) return { messages: [] }

    if (this.ntCore) {
      const result = await this.ntCore.getMessagesWithShards(talker, limit, offset, fromTime)
      if (!result.success || !result.messages) return { messages: [] }
      return { messages: result.messages, shards: result.shards }
    }

    // The other backends have no shard report and no range pushdown. They
    // return everything and the caller's own window filter does the rest,
    // which is why a sync over them reports `coverage: 'unverified'`.
    return { messages: await this.getMessages(talker, limit, offset) }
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

  async listContacts(keyword?: string, limit = 200): Promise<Contact[]> {
    const conn = await this.connect()
    if (!conn.success) return []

    let contacts: Contact[] = []

    if (this.ntCore) {
      const result = await this.ntCore.getContacts(keyword, limit)
      if (!result.success || !result.contacts) return []
      contacts = result.contacts
    } else if (this.activeVersion === '4.x') {
      if (this.useRawSqlite4x) {
        const result = await sqlcipherCore.getContacts()
        if (!result.success || !result.contacts) return []
        contacts = result.contacts
      } else {
        const result = await wcdbCore.getContactsCompact()
        if (!result.success || !result.contacts) return []
        contacts = result.contacts
      }
    } else if (this.activeVersion === '3.x') {
      const result = await sqlcipherCore.getContacts()
      if (!result.success || !result.contacts) return []
      contacts = result.contacts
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

    return contacts.slice(0, limit)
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
