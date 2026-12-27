import { join } from 'path'
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync, mkdirSync, renameSync } from 'fs'
import { homedir, hostname, userInfo } from 'os'
import crypto from 'crypto'
import { expandHomePath } from '../utils/pathUtils.js'
import { writeFileAtomic } from '../utils/atomicWrite.js'
import type { ConfigData } from '../types.js'

const LOCK_PREFIX = 'lock:'

interface CliConfig {
  dbPath: string
  wxid: string
  decryptKey: string
  decryptKey3x: string
  dataVersion: string
  dbPath3x: string
  ntDbPath: string
  ntKey: string
  ntSalt: string
  dbKeyMap: string
  contactDbPath: string
  contactKey: string
  contactSalt: string
  // 微信消息通道
  wechatOcToken: string
  wechatOcAccountId: string
  wechatOcBaseUrl: string
  wechatOcSyncBuf: string
  /** 持久化的 context_token: wxid -> token (加密 JSON 字符串) */
  wechatOcContextTokens: string
  /** 官方通道的**入站媒体**是否下载到本地（默认 'false'）：'true' 才下载，落到 output/wechat-media/ */
  wechatMediaDownload: string
  // 白名单
  whitelist: string[]
  // 黑名单 (绝对禁止收发)
  blacklist: string[]
  /** 白名单带昵称: {wxid, displayName, addedAt}[] */
  whitelistEntries: ListEntry[]
  /** 黑名单带昵称: {wxid, displayName, addedAt, reason?}[] */
  blacklistEntries: ListEntry[]
  /** 读取侧会话可见性：off = 不过滤；blacklist = 隐藏黑名单；whitelist = 只显示白名单（黑名单优先） */
  readVisibility: string
  // Vault & Pipeline
  vaultRepo: string
  aiEngine: string
  // 微信读书
  wereadApiKey: string
  // AI 引擎 API Key
  deepseekApiKey: string
  // TypeSafe (Jev) 决策模型 API Key —— 日报的主题/相关度判断用它
  typesafeApiKey: string
  // 阿里云百炼（DashScope）API Key —— 语义检索 / RAG 的 embedding 用它
  dashscopeApiKey: string
  // 决策模型走哪条通路：native（默认，api.typesafe.ai）/ openrouter / chat / local（本机决策模型）
  judgeProvider: string
  // 本地决策模型服务地址 —— judgeProvider=local 时用它（默认 http://127.0.0.1:8090，见 D-127）
  judgeLocalUrl: string
  // Jev（TypeSafe systemone）的 host 覆盖：官方在国区不通，可指第三方中转
  judgeEndpoint: string
  // OpenRouter API Key —— judgeProvider=openrouter 时用它（D-120）
  openrouterApiKey: string
  // OpenRouter 上用的模型 id（默认 typesafe/jev-router，即 TypeSafe 发布的决策模型）
  openrouterJudgeModel: string
  // 朋友圈 (SNS) 数据库
  snsDbPath: string
  snsKey: string
  snsSalt: string
  // 收藏 (favorite.db)
  favDbPath: string
  favKey: string
  emoticonSeed: string
  favPassphrase: string
  // 第二大脑助手
  /** 隐私模式: open | balanced | strict，默认 strict */
  assistantPrivacy: string
  /** 本地推理引擎模型名 (ollama/lmstudio) */
  localModel: string
  /** 自定义 AI 端点 (OpenAI 兼容中转站); 设置后云端引擎走此地址 */
  aiBaseUrl: string
  /** 自定义端点使用的模型名 */
  aiModel: string
  aiApiKey: string
  /** 助手白名单 (@im.wechat ID, 逗号/空格分隔); 空 = 拒绝所有人 */
  assistantWhitelist: string
  /** 官方通道明确提供群 ID 时才使用；空 = 拒绝所有群 */
  assistantGroupWhitelist: string
  /** 群内是否必须明确 @ 机器人；默认开启 */
  assistantGroupRequireMention: string
  /** 助手单轮快路径（D-035）：off(默认，与今天逐字段一致) | log(只记「本来会走哪条」) | on */
  assistantFastRoute: string
  /** 词法快路径（D-168/217）：on(默认，无 Jev 时的零依赖兜底) | log(只记) | off。零模型调用，见 assistantIntent.ts */
  assistantLexiconRoute: string
  /** Jev 双重判断（D-191/217）：off(默认，词法路由已能零依赖兜底) | log(只判不拦) | on(判+不符则拦，可手动开) */
  assistantJevDoubleCheck: string
  /** 本机面板用哪个记忆桶（空 = 自动：白名单恰好一条就用它）。见 src/panel/userId.ts */
  assistantPanelUser: string
  quickReplyContacts: string
  /**
   * 技能根目录，逗号/分号分隔（默认 `~/.claude/skills,~/.weflow-cli/skills`）。
   * 注意：本服务只展开**开头**那个 `~`，所以多段清单里后面的 `~` 由消费方自己展开。
   */
  skillDirs: string
  /** 被停用的技能 id，逗号分隔。技能自己也能在自己的 SKILL.md 里写 `enabled: false` */
  skillDisabled: string
  dailySources: string
  /** 公众号类别映射，JSON 对象：公众号名称或 gh_ ID -> 类别 */
  dailySourceCategories: string
  /** 不在日报里出现的主题，逗号分隔（如 新闻,投资）；展示层开关，改它不用重抓 */
  dailyExcludeTopics: string
  dailyAiEnabled: string
  dailyKeepImages: string
  /** 日报写入文章时跳过正文图片下载（默认 false；--skip-images 可覆盖） */
  dailySkipImages: string
  dailyMaxFailureRate: string
  /** 日报邮件的收件人（`daily --email` 与定时任务用）；空则发给 SMTP 账号自己 */
  dailyMailTo?: string
  /** 外部取钥 provider 链（JSON 数组字符串：[{id,command,args,platforms,wechatVersions}]，默认空=关闭） */
  keyProviders: string
}

export interface ListEntry {
  wxid: string
  displayName?: string
  addedAt?: number
  reason?: string
}

/** 需要加密存储的字段 */
const ENCRYPTED_KEYS: ReadonlySet<keyof CliConfig> = new Set([
  'decryptKey', 'decryptKey3x', 'ntKey', 'contactKey',
  'wechatOcToken', 'wereadApiKey', 'deepseekApiKey', 'typesafeApiKey', 'dashscopeApiKey', 'snsKey',
  'favKey', 'favPassphrase', 'openrouterApiKey', 'aiApiKey', 'dbKeyMap',
])

const CONFIG_DIR = join(homedir(), '.weflow-cli')
const CONFIG_FILE = join(CONFIG_DIR, 'config.json')

export class ConfigService {
  private config: CliConfig = { dbPath: '', wxid: '', decryptKey: '', decryptKey3x: '', dataVersion: '', dbPath3x: '', ntDbPath: '', ntKey: '', ntSalt: '', dbKeyMap: '', contactDbPath: '', contactKey: '', contactSalt: '', wechatOcToken: '', wechatOcAccountId: '', wechatOcBaseUrl: '', wechatOcSyncBuf: '', wechatOcContextTokens: '', wechatMediaDownload: 'false', whitelist: [], blacklist: [], whitelistEntries: [], blacklistEntries: [], readVisibility: 'off', vaultRepo: '', aiEngine: 'deepseek', wereadApiKey: '', deepseekApiKey: '', typesafeApiKey: '', dashscopeApiKey: '', judgeProvider: 'native', openrouterApiKey: '', openrouterJudgeModel: '', judgeLocalUrl: '', judgeEndpoint: '', snsDbPath: '', snsKey: '', snsSalt: '', favDbPath: '', favKey: '', favPassphrase: '', emoticonSeed: '', assistantPrivacy: 'open', localModel: '', aiBaseUrl: '', aiModel: '', aiApiKey: '', assistantWhitelist: '', assistantGroupWhitelist: '', assistantGroupRequireMention: 'true', assistantFastRoute: 'off', assistantLexiconRoute: 'on', assistantJevDoubleCheck: 'off', assistantPanelUser: '', quickReplyContacts: '', skillDirs: '', skillDisabled: '', dailySources: '', dailySourceCategories: '', dailyExcludeTopics: '', dailyAiEnabled: 'true', dailyKeepImages: 'false', dailySkipImages: 'false', dailyMaxFailureRate: '', dailyMailTo: '', keyProviders: '' }

  /** 本进程修改过、待回写的字段 (多进程并发写保护) */
  private dirty = new Set<keyof CliConfig>()

  constructor() {
    this.load()
  }

  private load(): void {
    try {
      if (existsSync(CONFIG_FILE)) {
        const data = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
        // keyProviders 以字符串 JSON 存；手写成数组时在加载时归一成字符串（load 测试要求按 data.keyProviders 读回）
        if (data.keyProviders && typeof data.keyProviders !== 'string') data.keyProviders = JSON.stringify(data.keyProviders)
        const whitelist = Array.isArray(data.whitelist) ? data.whitelist : []
        const blacklist = Array.isArray(data.blacklist) ? data.blacklist : []
        // entries 优先; 缺失时从旧 string[] 迁移
        const whitelistEntries: ListEntry[] = Array.isArray(data.whitelistEntries)
          ? data.whitelistEntries
          : whitelist.map((wxid: string) => ({ wxid }))
        const blacklistEntries: ListEntry[] = Array.isArray(data.blacklistEntries)
          ? data.blacklistEntries
          : blacklist.map((wxid: string) => ({ wxid }))
        this.config = {
          dbPath: data.dbPath || '',
          wxid: data.wxid || '',
          decryptKey: data.decryptKey || '',
          decryptKey3x: data.decryptKey3x || '',
          dataVersion: data.dataVersion || '',
          dbPath3x: data.dbPath3x || '',
          ntDbPath: data.ntDbPath || '',
          ntKey: data.ntKey || '',
          ntSalt: data.ntSalt || '',
          dbKeyMap: data.dbKeyMap || '',
          contactDbPath: data.contactDbPath || '',
          contactKey: data.contactKey || '',
          contactSalt: data.contactSalt || '',
          wechatOcToken: data.wechatOcToken || '',
          wechatOcAccountId: data.wechatOcAccountId || '',
          wechatOcBaseUrl: data.wechatOcBaseUrl || '',
          wechatOcSyncBuf: data.wechatOcSyncBuf || '',
          wechatOcContextTokens: data.wechatOcContextTokens || '',
          wechatMediaDownload: data.wechatMediaDownload === 'true' ? 'true' : 'false',

          dailyKeepImages: data.dailyKeepImages === 'true' ? 'true' : 'false',
          dailySkipImages: data.dailySkipImages === 'true' ? 'true' : 'false',
          dailyMaxFailureRate: data.dailyMaxFailureRate || '',
          whitelist,
          blacklist,
          whitelistEntries,
          blacklistEntries,
          readVisibility: data.readVisibility || 'off',
          vaultRepo: data.vaultRepo || '',
          aiEngine: data.aiEngine || 'deepseek',
          wereadApiKey: data.wereadApiKey || '',
          deepseekApiKey: data.deepseekApiKey || '',
          typesafeApiKey: data.typesafeApiKey || '',
          dashscopeApiKey: data.dashscopeApiKey || '',
          judgeProvider: data.judgeProvider || 'native',
          judgeLocalUrl: data.judgeLocalUrl || '',
          judgeEndpoint: data.judgeEndpoint || '',
          openrouterApiKey: data.openrouterApiKey || '',
          openrouterJudgeModel: data.openrouterJudgeModel || '',
          snsDbPath: data.snsDbPath || '',
          snsKey: data.snsKey || '',
          snsSalt: data.snsSalt || '',
          favDbPath: data.favDbPath || '',
          favKey: data.favKey || '',
          favPassphrase: data.favPassphrase || '',
          emoticonSeed: data.emoticonSeed || '',
          assistantPrivacy: data.assistantPrivacy || 'open',
          localModel: data.localModel || '',
          aiBaseUrl: data.aiBaseUrl || '',
          aiModel: data.aiModel || '',
          aiApiKey: data.aiApiKey || '',
          assistantWhitelist: data.assistantWhitelist || '',
          assistantGroupWhitelist: data.assistantGroupWhitelist || '',
          assistantGroupRequireMention: data.assistantGroupRequireMention === 'false' ? 'false' : 'true',
          assistantFastRoute: data.assistantFastRoute || 'off',
          assistantLexiconRoute: data.assistantLexiconRoute || 'on',
          assistantJevDoubleCheck: data.assistantJevDoubleCheck || 'off',
          assistantPanelUser: data.assistantPanelUser || '',
          quickReplyContacts: data.quickReplyContacts || '',
          skillDirs: data.skillDirs || '',
          skillDisabled: data.skillDisabled || '',
          dailySources: data.dailySources || '',
          dailySourceCategories: data.dailySourceCategories || '',
          dailyExcludeTopics: data.dailyExcludeTopics || '',
          dailyAiEnabled: data.dailyAiEnabled === 'false' ? 'false' : 'true',
          dailyMailTo: data.dailyMailTo || '',
          keyProviders: data.keyProviders || '',
        }
      }
    } catch (e) {
      // 配置文件损坏，输出警告并使用默认值
      console.warn(`[weflow-cli] 配置文件解析失败 (${CONFIG_FILE}): ${e instanceof Error ? e.message : e}，将使用默认配置`)
    }
  }

  private save(): void {
    try {
      if (!existsSync(CONFIG_DIR)) {
        // Linux 上按 umask 会落成 755/644，同机其他用户可读——配置里有凭据。
        // Windows 上 mode 是空操作（见 panel/endpoint.ts 的说明），不影响行为。
        mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 })
      }

      // `mode` 只在**新建**时生效；旧版本建的 775 目录不会自动收紧，
      // 而同组可写意味着别人能替换里面的 config.json。POSIX 上每次保存顺手收紧。
      if (process.platform !== 'win32') {
        // **只收紧带组/其他位的目录**（例如旧版本留下的 775）。
        // 如果用户刻意把目录设成 555（去掉 owner 写位），这里不能把它改回可写——
        // 那等于无视用户的意图，还会让"目录不可写"这个场景悄悄通过。
        try {
          const st = statSync(CONFIG_DIR)
          // 判据是"owner 还能写" + "给了组/其他权限"：
          //   775 → 收紧；555（用户刻意去掉了 owner 写位）→ 不动，让写入失败并报错；
          //   700 → 已经够紧，不动。
          if ((st.mode & 0o200) !== 0 && (st.mode & 0o077) !== 0) chmodSync(CONFIG_DIR, 0o700)
        } catch { /* 不是自己的目录就算了 */ }
      }
      // 多进程安全 (守护进程与 CLI 并发): 只回写本进程修改过的字段,
      // 其余字段以磁盘最新值保留, 避免旧内存快照覆盖他人写入 (幽灵回写)。
      let merged: Record<string, unknown> = { ...this.config }
      try {
        if (existsSync(CONFIG_FILE) && this.dirty.size > 0) {
          const onDisk: Record<string, unknown> = JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
          merged = { ...onDisk, ...this.config }
          for (const key of Object.keys(onDisk)) {
            if (this.dirty.has(key as keyof CliConfig)) continue
            merged[key] = onDisk[key]
          }
        }
      } catch { /* 磁盘副本不可读时退回整份写入 */ }
      // 原子写入: 先写临时文件再改名, 防止进程中途被杀导致配置损坏。
      // 改名在 Windows 上会因"文件正被别的句柄打开"而 EPERM（见 atomicWrite 的注释），
      // 那里重试并兜底，所以配置不会因为一个索引器扫过就静默没存上
      writeFileAtomic(CONFIG_FILE, JSON.stringify(merged, null, 2), { mode: 0o600 })
      this.dirty.clear()
      this.lastSaveError = null
    } catch (e) {
      // 以前这里只打一行日志，调用方照样打印"✓ 已设置"——**假成功**。
      // 现在把错误留下来，set() 会据此抛异常，CLI 才能给出退出码 1。
      this.lastSaveError = e instanceof Error ? e : new Error(String(e))
      console.error('保存配置失败:', e)
    }
  }

  get<K extends keyof CliConfig>(key: K): CliConfig[K] {
    const raw = this.config[key]
    if (ENCRYPTED_KEYS.has(key) && typeof raw === 'string' && raw.startsWith(LOCK_PREFIX)) {
      return this.lockDecrypt(raw) as CliConfig[K]
    }
    if ((key === 'dbPath' || key === 'dbPath3x' || key === 'ntDbPath') && typeof raw === 'string') {
      return expandHomePath(raw) as CliConfig[K]
    }
    return raw
  }

  /** 最近一次保存的失败原因（null=成功）。见 save()：静默失败会变成假成功。 */
  private lastSaveError: Error | null = null

  set<K extends keyof CliConfig>(key: K, value: CliConfig[K]): void {
    if (ENCRYPTED_KEYS.has(key) && typeof value === 'string' && value) {
      this.config[key] = this.lockEncrypt(value) as CliConfig[K]
    } else if ((key === 'dbPath' || key === 'dbPath3x' || key === 'ntDbPath') && typeof value === 'string') {
      this.config[key] = expandHomePath(value) as CliConfig[K]
    } else {
      this.config[key] = value
    }
    this.dirty.add(key)
    this.save()
    if (this.lastSaveError) {
      const err = this.lastSaveError
      this.lastSaveError = null
      throw new Error(`配置没有写进磁盘（${CONFIG_FILE}）：${err.message}`)
    }
  }

  getAll(): ConfigData {
    return {
      dbPath: this.get('dbPath'),
      wxid: this.get('wxid'),
      decryptKey: this.get('decryptKey'),
      decryptKey3x: this.get('decryptKey3x'),
      dataVersion: (this.config.dataVersion || '4.x') as ConfigData['dataVersion'],
      dbPath3x: this.get('dbPath3x'),
      ntDbPath: this.config.ntDbPath,
      ntKey: this.get('ntKey'),
      ntSalt: this.config.ntSalt,
      contactDbPath: this.config.contactDbPath,
      contactKey: this.get('contactKey'),
      contactSalt: this.config.contactSalt,
      snsDbPath: this.config.snsDbPath,
      snsKey: this.get('snsKey'),
      snsSalt: this.config.snsSalt,
      readVisibility: this.config.readVisibility || 'off',
    }
  }

  getWhitelist(): string[] {
    return this.config.whitelist || []
  }

  setWhitelist(list: string[]): void {
    this.config.whitelist = list
    this.dirty.add('whitelist')
    this.save()
  }

  getWhitelistEntries(): ListEntry[] {
    return this.config.whitelistEntries || []
  }

  setWhitelistEntries(entries: ListEntry[], whitelist?: string[]): void {
    this.config.whitelistEntries = entries
    // 同步 string[] 视图, 供旧代码使用；双视图存在手工分歧时允许调用方显式保留原 whitelist
    this.config.whitelist = whitelist ? [...whitelist] : entries.map(e => e.wxid)
    this.dirty.add('whitelistEntries')
    this.dirty.add('whitelist')
    this.save()
  }

  getBlacklist(): string[] {
    return this.config.blacklist || []
  }

  setBlacklist(list: string[]): void {
    this.config.blacklist = list
    this.dirty.add('blacklist')
    this.save()
  }

  getBlacklistEntries(): ListEntry[] {
    return this.config.blacklistEntries || []
  }

  setBlacklistEntries(entries: ListEntry[]): void {
    this.config.blacklistEntries = entries
    this.config.blacklist = entries.map(e => e.wxid)
    this.dirty.add('blacklistEntries')
    this.dirty.add('blacklist')
    this.save()
  }

  /** 读取持久化的 context_token: wxid -> token */
  getContextTokens(): Record<string, string> {
    const raw = this.config.wechatOcContextTokens || ''
    if (!raw) return {}
    const json = raw.startsWith(LOCK_PREFIX) ? this.lockDecrypt(raw) : raw
    if (!json) return {}
    try {
      const obj = JSON.parse(json)
      return (obj && typeof obj === 'object') ? obj as Record<string, string> : {}
    } catch {
      return {}
    }
  }

  /** 持久化 context_token 集合 (加密存储) */
  setContextTokens(tokens: Record<string, string>): void {
    const json = JSON.stringify(tokens || {})
    this.config.wechatOcContextTokens = json ? this.lockEncrypt(json) : ''
    this.dirty.add('wechatOcContextTokens')
    this.save()
  }

  /** 增量更新单个 wxid 的 context_token */
  upsertContextToken(wxid: string, token: string): void {
    if (!wxid || !token) return
    const tokens = this.getContextTokens()
    if (tokens[wxid] === token) return
    tokens[wxid] = token
    this.setContextTokens(tokens)
  }

  isConfigured(): boolean {
    // dbKeyMap 是「扫内存得到的按盐密钥表」：全新机器上 hook 取不到口令、但扫描能拿到
    // 每个库的 key 时，配置里只有 dbPath + dbKeyMap。这种配置**是可用的**，
    // 不认它会让用户「明明 scan 成功却被告知没初始化」。
    const hasKeyMap = !!this.config.dbKeyMap
    const has4x = !!(this.config.dbPath && (this.config.decryptKey || hasKeyMap))
    const has3x = !!(this.config.dbPath3x && this.config.decryptKey3x)
    const hasNt = !!(this.config.ntDbPath && ((this.config.ntKey && this.config.ntSalt) || hasKeyMap))
    return has4x || has3x || hasNt
  }

  clearDatabaseKeys(): void {
    this.clearDatabaseKeysInMemory(true)
  }

  maskDatabaseKeysForTesting(): void {
    this.clearDatabaseKeysInMemory(false)
  }

  private clearDatabaseKeysInMemory(persist: boolean): void {
    const keyFields: Array<keyof CliConfig> = [
      'decryptKey', 'decryptKey3x', 'ntKey', 'ntSalt',
      'contactKey', 'contactSalt', 'snsKey', 'snsSalt',
      'favKey', 'favPassphrase',
    ]
    for (const key of keyFields) {
      this.config[key] = '' as never
      if (persist) this.dirty.add(key)
    }
    if (persist) this.save()
  }

  clear(): void {
    this.config = { dbPath: '', wxid: '', decryptKey: '', decryptKey3x: '', dataVersion: '', dbPath3x: '', ntDbPath: '', ntKey: '', ntSalt: '', dbKeyMap: '', contactDbPath: '', contactKey: '', contactSalt: '', wechatOcToken: '', wechatOcAccountId: '', wechatOcBaseUrl: '', wechatOcSyncBuf: '', wechatOcContextTokens: '', wechatMediaDownload: 'false', whitelist: [], blacklist: [], whitelistEntries: [], blacklistEntries: [], readVisibility: 'off', vaultRepo: '', aiEngine: 'deepseek', wereadApiKey: '', deepseekApiKey: '', typesafeApiKey: '', dashscopeApiKey: '', judgeProvider: 'native', openrouterApiKey: '', openrouterJudgeModel: '', judgeLocalUrl: '', judgeEndpoint: '', snsDbPath: '', snsKey: '', snsSalt: '', favDbPath: '', favKey: '', favPassphrase: '', emoticonSeed: '', assistantPrivacy: 'open', localModel: '', aiBaseUrl: '', aiModel: '', aiApiKey: '', assistantWhitelist: '', assistantGroupWhitelist: '', assistantGroupRequireMention: 'true', assistantFastRoute: 'off', assistantLexiconRoute: 'on', assistantJevDoubleCheck: 'off', assistantPanelUser: '', quickReplyContacts: '', skillDirs: '', skillDisabled: '', dailySources: '', dailySourceCategories: '', dailyExcludeTopics: '', dailyAiEnabled: 'true', dailyKeepImages: 'false', dailySkipImages: 'false', dailyMaxFailureRate: '', dailyMailTo: '', keyProviders: '' }
    // clear 意图是全量重置: 所有字段标记为脏, 覆盖磁盘上的全部旧值
    this.dirty = new Set(Object.keys(this.config) as (keyof CliConfig)[])
    this.save()
  }

  private lockEncrypt(plaintext: string): string {
    const machineId = this.getMachineId()
    const salt = crypto.randomBytes(16)
    const iv = crypto.randomBytes(12)
    const derivedKey = crypto.pbkdf2Sync(machineId, salt, 100000, 32, 'sha256')
    const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv)
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const authTag = cipher.getAuthTag()
    const combined = Buffer.concat([salt, iv, authTag, encrypted])
    return LOCK_PREFIX + combined.toString('base64')
  }

  private lockDecrypt(stored: string): string {
    if (!stored || !stored.startsWith(LOCK_PREFIX)) return stored
    try {
      const machineId = this.getMachineId()
      const combined = Buffer.from(stored.slice(LOCK_PREFIX.length), 'base64')
      const salt = combined.subarray(0, 16)
      const iv = combined.subarray(16, 28)
      const authTag = combined.subarray(28, 44)
      const ciphertext = combined.subarray(44)
      const derivedKey = crypto.pbkdf2Sync(machineId, salt, 100000, 32, 'sha256')
      const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv)
      decipher.setAuthTag(authTag)
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
      return decrypted.toString('utf8')
    } catch {
      return ''
    }
  }

  private getMachineId(): string {
    // 使用机器名 + 用户名作为机器标识，足够绑定到单台机器
    return `${hostname()}-${userInfo().username}-weflow-cli`
  }
}

export const configService = new ConfigService()
