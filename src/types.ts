export interface WxidInfo {
  wxid: string
  modifiedTime: number
  nickname?: string
  avatarUrl?: string
}

export interface ChatSession {
  username: string
  type: number
  unreadCount: number
  summary: string
  sortTimestamp: number
  lastTimestamp: number
  displayName?: string
  avatarUrl?: string
  lastMsgType?: number
}

export interface Message {
  localId: number
  serverId: string
  localType: number
  createTime: number
  isSend: number | null
  senderUsername: string | null
  content: string
  rawContent: string
  parsedContent: string
  mediaType?: string
  mediaFileName?: string
  /** Type=3 图片: 缩略图 base64 数据 */
  imageBase64?: string
  /** Type=3 图片: 图片文件名 (UUID.png) */
  imageFileName?: string
  /** Type=49 AppMsg: 标题 */
  appTitle?: string
  /** Type=49 AppMsg: 描述 */
  appDescription?: string
  /** Type=49 AppMsg: URL */
  appUrl?: string
}

export interface Contact {
  username: string
  displayName: string
  remark?: string
  nickname?: string
  alias?: string
  avatarUrl?: string
  type?: string
}

// === 微信消息通道 ===

export interface WechatOCConfig {
  baseUrl?: string
  cdnBaseUrl?: string
  botType?: string
  token?: string
  accountId?: string
  syncBuf?: string
  contextTokens?: Record<string, string>
  longPollTimeoutMs?: number
  apiTimeoutMs?: number
  typingKeepaliveIntervalS?: number
  typingTicketTtlS?: number
  /** 入站媒体是否落地（缺省=读 `wechatMediaDownload` 配置，默认关）。见 src/services/wechatMedia.ts */
  mediaDownload?: boolean | string
  /** 入站媒体落地目录（缺省=output/wechat-media/，可被 WEFLOW_WECHAT_MEDIA_DIR 改） */
  mediaDir?: string
}

export interface WechatLoginSession {
  sessionKey: string
  qrcode: string
  qrcodeImgContent: string
  startedAt: number
  status: 'wait' | 'confirmed' | 'expired' | 'scanned'
  botToken?: string
  accountId?: string
  baseUrl?: string
  userId?: string
  error?: string
}

export interface WechatInboundMessage {
  messageId: string
  fromUserId: string
  /** Reply destination. A group ID is used only when the upstream explicitly provides one. */
  conversationId: string
  conversationType: 'direct' | 'group'
  /** Person who sent the message; group messages without this identifier are denied. */
  senderId: string
  mentionedBot: boolean
  senderNickname: string
  timestamp: number
  timestampMs: number
  components: WechatMessageComponent[]
  messageStr: string
  messageKind: 'text' | 'image' | 'voice' | 'file' | 'video' | 'unknown'
  rawMessage: Record<string, any>
  isReply: boolean
  quotedText?: string
}

export type WechatMessageComponent =
  | { type: 'plain'; text: string }
  | { type: 'image'; filePath: string }
  | { type: 'record'; filePath: string }
  | { type: 'file'; name: string; filePath: string }
  | { type: 'video'; filePath: string }

export interface ExportOptions {
  talker: string
  format: 'json' | 'html' | 'txt' | 'excel'
  output: string
  limit?: number
  start?: string
  end?: string
}

export interface DbKeyResult {
  success: boolean
  key?: string
  salt?: string
  providerId?: string
  error?: string
  logs?: string[]
}

export type DataVersion = '3.x' | '4.x'

export interface ConfigData {
  readVisibility?: string
  dbPath?: string
  wxid?: string
  decryptKey?: string
  decryptKey3x?: string
  dataVersion?: DataVersion
  dbPath3x?: string
  /** NT 格式: 主消息数据库路径 (message_0.db) */
  ntDbPath?: string
  /** NT 格式: 64位十六进制密钥 */
  ntKey?: string
  /** NT 格式: 32位十六进制盐值 */
  ntSalt?: string
  /** 扫内存得到的「盐 → 每个库自己的 enc_key」映射（JSON，lock: 加密存放） */
  dbKeyMap?: string
  /** NT 格式: 联系人数据库路径 (contact.db) */
  contactDbPath?: string
  /** NT 格式: contact.db 64位十六进制密钥 */
  contactKey?: string
  /** NT 格式: contact.db 32位十六进制盐值 */
  contactSalt?: string
  /** NT 格式: sns.db 路径 */
  snsDbPath?: string
  /** NT 格式: sns.db 64位十六进制密钥 */
  snsKey?: string
  /** NT 格式: sns.db 32位十六进制盐值 */
  snsSalt?: string
  /** NT 格式: favorite.db 路径 */
  favDbPath?: string
  /** NT 格式: favorite.db 64位十六进制密钥 (PBKDF2 派生 raw key) */
  favKey?: string
  /** NT 格式: 4.x 全库共用 passphrase 密钥 (64位hex, 用于派生各库 raw key) */
  favPassphrase?: string
  /** 账号级 seed，用于解密本地缓存里的自定义表情包 */
  emoticonSeed?: string
}
