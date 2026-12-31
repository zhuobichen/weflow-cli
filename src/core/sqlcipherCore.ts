/**
 * SQLCipher Core - 3.x 数据库访问层
 *
 * WeChat 3.x 使用自定义 SQLCipher 加密格式:
 * - 页大小: 4096 字节
 * - KDF: PBKDF2-HMAC-SHA1, 64000 次迭代
 * - 加密: AES-256-CBC
 * - HMAC: HMAC-SHA1 (用于验证, 解密时不需要)
 *
 * 每页结构 (文件字节布局):
 * - 文件头 16 字节: Salt (仅首页之前)
 * - 数据区: 4048 字节加密数据
 * - 保留区 48 字节: [IV(16) | HMAC-SHA1(20) | 保留(12)]
 */
import crypto from 'crypto'
import { existsSync, readFileSync, readdirSync, unlinkSync, mkdirSync, writeFileSync } from 'fs'
// AppMsg 的显示形态提到了 `appMsgFormat`：那是纯函数，能直接测（此前是这里的私有方法，
// 一行测试都没有）。4.x 走的是 Python 侧 `nt_decrypt.py` 的同名逻辑，两边要保持一致。
import { formatAppMsg, parseAppMsgXml } from './appMsgFormat.js'
import { join, basename, dirname } from 'path'
import os from 'os'
import type { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'module'
import type { ChatSession, Message, Contact } from '../types.js'

const require = createRequire(import.meta.url)

// Node 22.13 在加载 node:sqlite 时向 stderr 写警告。只在实际打开库时加载，
// 不影响 --help、capabilities 和走 Python 的收藏命令，也不屏蔽其他警告。
function openSqlite(dbPath: string): DatabaseSync {
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')
  return new DatabaseSync(dbPath)
}

// lz4 是原生模块（仅 3.x WCDB 解压用），懒加载避免非 Windows 平台启动即崩溃
let lz4Lazy: any = null
function getLz4(): any {
  if (lz4Lazy !== null) return lz4Lazy
  try {
    lz4Lazy = require('lz4')
  } catch (e) {
    lz4Lazy = undefined
  }
  return lz4Lazy
}

const PAGE_SIZE = 4096
const KEY_SIZE = 32
const DEFAULT_ITER = 64000
const RESERVED_LEN = 48 // IV(16) + HMAC(20) + 保留(12)
const SQLITE_HEADER = 'SQLite format 3\x00'

export interface SqlcipherResult {
  success: boolean
  error?: string
}

export interface SessionsResult extends SqlcipherResult {
  sessions?: ChatSession[]
}

export interface MessagesResult extends SqlcipherResult {
  messages?: Message[]
}

export interface ContactsResult extends SqlcipherResult {
  contacts?: Contact[]
}

export class SqlcipherCore {
  private db: DatabaseSync | null = null
  private tempDir: string = ''
  private tempFiles: Map<string, string> = new Map()
  private pageKey: Buffer | null = null
  private opened = false
  private wxid: string = ''
  private wxDirRoot: string = ''

  /**
   * 解密数据库到临时文件
   */
  private decryptToTemp(dbPath: string, keyHex: string): string {
    const cached = this.tempFiles.get(dbPath)
    if (cached && existsSync(cached)) return cached

    const password = Buffer.from(keyHex, 'hex')
    const blist = readFileSync(dbPath)
    const salt = blist.subarray(0, 16)

    // 派生页面加密密钥 (AES-256 key)
    this.pageKey = crypto.pbkdf2Sync(password, salt, DEFAULT_ITER, KEY_SIZE, 'sha1')

    // 创建临时目录
    if (!this.tempDir) {
      this.tempDir = join(os.tmpdir(), 'weflow_3x_decrypt')
      if (!existsSync(this.tempDir)) {
        mkdirSync(this.tempDir, { recursive: true })
      }
    }

    const tempPath = join(this.tempDir, basename(dbPath) + '.decrypted.db')
    const output: Buffer[] = []

    // 写入 SQLite 文件头 "SQLite format 3\0"
    output.push(Buffer.from(SQLITE_HEADER))

    // 处理每一页
    for (let i = 0; i < blist.length; i += PAGE_SIZE) {
      if (i === 0) {
        // 第一页: 跳过 salt (16字节), 取 blist[16:4096] = 4080 字节
        const pageData = blist.subarray(16, i + PAGE_SIZE)
        this.decryptPage(pageData, output)
      } else {
        const pageData = blist.subarray(i, Math.min(i + PAGE_SIZE, blist.length))
        this.decryptPage(pageData, output)
      }
    }

    writeFileSync(tempPath, Buffer.concat(output))
    this.tempFiles.set(dbPath, tempPath)
    return tempPath
  }

  /**
   * 解密单个页面
   * pageData: 第一页 4080 字节, 其他页 4096 字节
   * 结构: [加密数据] + [IV(16) | HMAC(20) | 保留(12)]
   */
  private decryptPage(pageData: Buffer, output: Buffer[]): void {
    if (pageData.length === 0) return

    if (pageData.length <= RESERVED_LEN) {
      output.push(pageData)
      return
    }

    const encryptedLen = pageData.length - RESERVED_LEN
    const encryptedData = pageData.subarray(0, encryptedLen)
    const reserved = pageData.subarray(encryptedLen)
    const iv = reserved.subarray(0, 16)

    try {
      const decipher = crypto.createDecipheriv('aes-256-cbc', this.pageKey!, iv)
      decipher.setAutoPadding(false)
      const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()])
      output.push(decrypted)
      output.push(reserved)
    } catch {
      // 解密失败时保持原始数据
      output.push(pageData)
    }
  }

  /**
   * 直接打开已解密的 SQLite 数据库 (跳过解密步骤)
   * 用于 4.x 已解密的 MSG0_decrypted.db 或测试数据库
   */
  async openRaw(dbPath: string, wxid: string): Promise<SqlcipherResult> {
    if (this.opened) this.close()

    if (!existsSync(dbPath)) {
      return { success: false, error: `数据库不存在: ${dbPath}` }
    }

    this.wxid = wxid || ''

    try {
      this.db = openSqlite(dbPath)
      this.opened = true
      return { success: true }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { success: false, error: `打开 4.x 数据库失败: ${msg}` }
    }
  }

  /**
   * 尝试直接解密 4.x MSG0.db
   *
   * 4.x 使用 WCDB/SQLCipher 4 加密:
   * - AES-256-CBC
   * - PBKDF2-HMAC-SHA512, 256000 次迭代
   * - 页大小: 4096 字节
   * - 保留区: 80 字节 (IV 16 + HMAC 64) 或 48 字节 (兼容旧版)
   *
   * 注意: 密钥必须是微信登录时通过 wx_key.dll Hook 提取的正确密钥。
   * 已登录后提取的密钥可能不正确。
   */
  async open4x(dbPath: string, keyHex: string, wxid: string): Promise<SqlcipherResult> {
    if (this.opened) this.close()

    if (!existsSync(dbPath)) {
      return { success: false, error: `数据库不存在: ${dbPath}` }
    }

    if (!keyHex || keyHex.length !== 64) {
      return { success: false, error: '4.x 密钥格式错误，需要 64 位十六进制字符串' }
    }

    this.wxid = wxid || ''
    try {
      this.wxDirRoot = dirname(dirname(dirname(dirname(dbPath))))
    } catch {
      this.wxDirRoot = ''
    }

    const password = Buffer.from(keyHex, 'hex')
    const blist = readFileSync(dbPath)
    const salt = blist.subarray(0, 16)

    // 4.x 参数组合 (按优先级尝试)
    const configs: Array<{ sha: string; iters: number; reserve: number }> = [
      { sha: 'sha512', iters: 256000, reserve: 80 },  // WCDB/SQLCipher 4 标准
      { sha: 'sha512', iters: 256000, reserve: 48 },  // SQLCipher 4 + 48 字节保留区
      { sha: 'sha1', iters: 64000, reserve: 48 },     // SQLCipher 3 兼容
      { sha: 'sha512', iters: 64000, reserve: 80 },
      { sha: 'sha256', iters: 256000, reserve: 80 },
    ]

    // 创建临时目录
    if (!this.tempDir) {
      this.tempDir = join(os.tmpdir(), 'weflow_4x_decrypt')
      if (!existsSync(this.tempDir)) {
        mkdirSync(this.tempDir, { recursive: true })
      }
    }

    for (const cfg of configs) {
      try {
        const pageKey = crypto.pbkdf2Sync(
          password, salt, cfg.iters, KEY_SIZE, cfg.sha
        )
        const tempPath = join(this.tempDir, basename(dbPath) + '.4x_decrypted.db')
        this.decryptPages(blist, pageKey, salt, cfg.reserve, tempPath)

        // 验证解密结果
        const db = openSqlite(tempPath)
        this.db = db
        this.opened = true
        this.tempFiles.set(dbPath, tempPath)
        return { success: true }
      } catch {
        // 尝试下一组参数
      }
    }

    // 如果 PBKDF2 派生失败，尝试原始密钥直接使用
    for (const reserve of [80, 48]) {
      try {
        const tempPath = join(this.tempDir, basename(dbPath) + '.4x_raw.decrypted.db')
        this.decryptPages(blist, password, salt, reserve, tempPath)

        const db = openSqlite(tempPath)
        this.db = db
        this.opened = true
        this.tempFiles.set(dbPath, tempPath)
        return { success: true }
      } catch {
        // 尝试下一组参数
      }
    }

    return {
      success: false,
      error: [
        '4.x 数据库直接解密失败，可能原因:',
        '  1. 密钥不是微信登录时提取的 (wx_key.dll 仅在登录时捕获密钥)',
        '  2. 密钥与数据库版本不匹配',
        '  3. 数据库使用了非标准加密参数',
        '',
        '解决方案:',
        '  - 使用 python scripts/scan_decrypt_4x.py 自动扫描解密',
        '  - 或重启微信并在登录时运行: weflow-cli dbkey --timeout 120000',
      ].join('\n'),
    }
  }

  /**
   * 按页面解密 4.x 数据库
   */
  private decryptPages(
    blist: Buffer,
    pageKey: Buffer,
    salt: Buffer,
    reserveLen: number,
    outputPath: string
  ): void {
    const output: Buffer[] = []

    // 写入 SQLite 文件头
    output.push(Buffer.from(SQLITE_HEADER))

    for (let i = 0; i < blist.length; i += PAGE_SIZE) {
      const pageData = blist.subarray(i, Math.min(i + PAGE_SIZE, blist.length))
      if (pageData.length === 0) continue

      if (i === 0) {
        // 第一页: 跳过 salt(16), 解密数据区
        const encryptedLen = pageData.length - 16 - reserveLen
        if (encryptedLen <= 0) {
          output.push(pageData.subarray(16))
          continue
        }
        const encryptedData = pageData.subarray(16, 16 + encryptedLen)
        const reserved = pageData.subarray(16 + encryptedLen)
        const iv = reserved.subarray(0, 16)

        try {
          const decipher = crypto.createDecipheriv('aes-256-cbc', pageKey, iv)
          decipher.setAutoPadding(false)
          const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()])
          output.push(decrypted)
          output.push(reserved)
        } catch {
          throw new Error('解密失败')
        }
      } else {
        // 后续页: 全页加密数据区 + 保留区
        const encryptedLen = pageData.length - reserveLen
        if (encryptedLen <= 0) {
          output.push(pageData)
          continue
        }
        const encryptedData = pageData.subarray(0, encryptedLen)
        const reserved = pageData.subarray(encryptedLen)
        const iv = reserved.subarray(0, 16)

        try {
          const decipher = crypto.createDecipheriv('aes-256-cbc', pageKey, iv)
          decipher.setAutoPadding(false)
          const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()])
          output.push(decrypted)
          output.push(reserved)
        } catch {
          throw new Error('解密失败')
        }
      }
    }

    writeFileSync(outputPath, Buffer.concat(output))
  }

  /**
   * 打开 3.x 数据库
   */
  async open(dbPath: string, keyHex: string, wxid: string): Promise<SqlcipherResult> {
    if (this.opened) this.close()

    if (!existsSync(dbPath)) {
      return { success: false, error: `数据库不存在: ${dbPath}` }
    }

    if (!keyHex || keyHex.length !== 64) {
      return { success: false, error: '3.x 密钥格式错误，需要 64 位十六进制字符串' }
    }

    this.wxid = wxid || ''
    // 从 dbPath 推导 WeChat Files 根目录
    // dbPath: {wxDirRoot}/{wxid}/Msg/Multi/MSG0.db
    // wxDirRoot = dirname(dirname(dirname(dbPath)))
    try {
      this.wxDirRoot = dirname(dirname(dirname(dirname(dbPath))))
    } catch {
      this.wxDirRoot = ''
    }

    try {
      const tempPath = this.decryptToTemp(dbPath, keyHex)
      this.db = openSqlite(tempPath)
      this.opened = true
      return { success: true }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { success: false, error: `打开 3.x 数据库失败: ${msg}` }
    }
  }

  /**
   * 获取会话列表 (从 MSG 表中聚合 StrTalker)
   */
  async getSessions(): Promise<SessionsResult> {
    if (!this.db) return { success: false, error: '数据库未打开' }

    try {
      // 预览必须取**类型**，不能只取正文：非文本消息的 `StrContent` 是 XML/base64 碎片，
      // 直接打出来就是一屏 `(/`$` 这种看不懂的字符（2026-10-19 用户在 `sessions` 里看到）。
      // `Type` 与 `StrContent` 用 char(1) 拼在一次查询里取回 —— 分两条子查询等于把
      // 每个会话的排序做两遍（400 个会话就是两倍的排序）。
      const stmt = this.db.prepare(`
        SELECT
          m.StrTalker as username,
          MAX(m.CreateTime) as lastTimestamp,
          (SELECT m2.Type || char(1) || COALESCE(m2.StrContent, '') FROM MSG m2
           WHERE m2.StrTalker = m.StrTalker
           ORDER BY m2.CreateTime DESC LIMIT 1) as lastMsg
        FROM MSG m
        WHERE m.StrTalker != ''
        GROUP BY m.StrTalker
        ORDER BY lastTimestamp DESC
        LIMIT 500
      `)
      const rows = stmt.all() as any[]

      const sessions: ChatSession[] = rows.map((row: any) => {
        const raw = String(row.lastMsg || '')
        const sep = raw.indexOf('\u0001')
        const summaryType = sep >= 0 ? Number(raw.slice(0, sep)) || 0 : 0
        const summaryBody = sep >= 0 ? raw.slice(sep + 1) : raw
        return {
          username: row.username || '',
          type: (row.username || '').includes('@chatroom') ? 1 : 0,
          unreadCount: 0,
          summary: this.previewOf(summaryType, summaryBody),
          sortTimestamp: row.lastTimestamp || 0,
          lastTimestamp: row.lastTimestamp || 0,
          displayName: row.username || '',
        }
      })

      return { success: true, sessions }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { success: false, error: `获取会话失败: ${msg}` }
    }
  }

  /**
   * 获取消息列表
   */
  async getMessages(
    talker: string,
    limit = 0,
    offset = 0
  ): Promise<MessagesResult> {
    if (!this.db) return { success: false, error: '数据库未打开' }

    try {
      let rows: any[]
      if (limit > 0) {
        const stmt = this.db.prepare(`
          SELECT
            localId, CAST(MsgSvrID AS TEXT) as MsgSvrID, Type, SubType, IsSender,
            CreateTime, StrTalker, StrContent, CompressContent, BytesExtra
          FROM MSG
          WHERE StrTalker = ?
          ORDER BY CreateTime DESC
          LIMIT ? OFFSET ?
        `)
        rows = stmt.all(talker, limit, offset) as any[]
      } else {
        const stmt = this.db.prepare(`
          SELECT
            localId, CAST(MsgSvrID AS TEXT) as MsgSvrID, Type, SubType, IsSender,
            CreateTime, StrTalker, StrContent, CompressContent, BytesExtra
          FROM MSG
          WHERE StrTalker = ?
          ORDER BY CreateTime DESC
        `)
        rows = stmt.all(talker) as any[]
      }

      const messages: Message[] = rows.map((row: any) =>
        this.processMessage(row)
      )

      return { success: true, messages }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { success: false, error: `获取消息失败: ${msg}` }
    }
  }

  /**
   * 会话列表里那一列的**显示形态**（不是完整解析）。
   *
   * 只做两件事：按 `Type` 给标签、把控制字符清掉。不做缩略图、不解 appmsg 的完整 XML ——
   * 这里是列表预览，400 行里每行都解析一次会把 `sessions` 拖成几秒。
   * 口径与 `processMessage` 保持一致（`[图片]` / `[语音]` / `[链接]`…），免得出两套说法。
   */
  private previewOf(localType: number, raw: string): string {
    switch (localType) {
      case 1: // 文本：清掉控制字符后原样显示
        return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()
      case 3: return '[图片]'
      case 34: return '[语音]'
      case 43: return '[视频]'
      case 47: return '[表情]'
      case 49: return '[链接/文件]'
      case 48: return '[位置]'
      case 42: return '[名片]'
      case 10000: return '[系统消息]'
      case 10002: return '[系统消息]'
      default:
        // 未知类型：给个可读的兜底，**绝不把原始二进制/XML 打到终端里**
        return localType ? `[消息类型 ${localType}]` : '[非文本]'
    }
  }

  /**
   * 处理单条消息，根据类型解析内容
   */
  private processMessage(row: any): Message {
    const localType = Number(row.Type) || 0
    const isSend = Number(row.IsSender) || 0
    const strContent = String(row.StrContent ?? '')
    const compressContent = row.CompressContent as any
    const bytesExtra = row.BytesExtra as any

    let parsedContent = ''
    let imageBase64: string | undefined
    let imageFileName: string | undefined
    let appTitle: string | undefined
    let appDescription: string | undefined
    let appUrl: string | undefined

    switch (localType) {
      case 1: // 文本
        parsedContent = strContent
        break

      case 3: { // 图片
        const imgInfo = this.parseImageXml(strContent)
        // 从 BytesExtra 提取图片文件名
        imageFileName = this.parseBytesExtraImageFileName(bytesExtra)
        if (imageFileName) {
          parsedContent = `[图片: ${imageFileName}]`
        } else {
          parsedContent = '[图片]'
        }
        // 尝试查找缩略图
        if (imageFileName) {
          imageBase64 = this.findThumbnail(imageFileName, row.CreateTime)
        }
        break
      }

      case 34: // 语音
        parsedContent = '[语音]'
        break

      case 43: // 视频
        parsedContent = '[视频]'
        break

      case 47: // 表情
        parsedContent = strContent ? `[表情: ${strContent}]` : '[表情]'
        break

      case 49: { // AppMsg (链接/文件/引用)
        const xml = this.decompressCompressContent(compressContent)
        if (xml) {
          const appInfo = parseAppMsgXml(xml)
          appTitle = appInfo.title
          appDescription = appInfo.description
          appUrl = appInfo.url
          parsedContent = formatAppMsg(appInfo)
        } else {
          // 部分 Type=49 消息内容在 StrContent 中
          parsedContent = strContent || '[链接/文件]'
        }
        break
      }

      case 50: // 语音通话
        parsedContent = '[语音通话]'
        break

      case 10000: // 系统消息
        parsedContent = strContent.replace(/\n/g, ' ')
        break

      default:
        parsedContent = strContent || ''
    }

    return {
      localId: Number(row.localId) || 0,
      serverId: String(row.MsgSvrID ?? ''),
      localType,
      createTime: Number(row.CreateTime) || 0,
      isSend,
      senderUsername: isSend ? '' : (row.StrTalker || ''),
      content: strContent,
      rawContent: strContent,
      parsedContent,
      imageBase64,
      imageFileName,
      appTitle,
      appDescription,
      appUrl,
    }
  }

  /**
   * 将 node:sqlite 返回的 BLOB (可能是 Uint8Array 或 Buffer) 转换为 Buffer
   */
  private toBuffer(data: any): Buffer | null {
    if (!data || data.length === 0) return null
    if (Buffer.isBuffer(data)) return data
    // Uint8Array from node:sqlite
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  }

  /**
   * LZ4 解压 CompressContent
   */
  private decompressCompressContent(data: any): string | null {
    const buf = this.toBuffer(data)
    if (!buf) return null

    try {
      const lz4 = getLz4()
      if (!lz4) return null
      const maxSize = buf.length * 256
      const outBuf = Buffer.alloc(maxSize)
      const actualSize = lz4.decodeBlock(buf, outBuf)
      return outBuf.subarray(0, actualSize).toString('utf8')
    } catch {
      return null
    }
  }

  /**
   * 解析 Type=3 图片 XML
   */
  private parseImageXml(xml: string): { aeskey?: string; cdnthumburl?: string } {
    try {
      const aesMatch = xml.match(/aeskey="([^"]+)"/)
      const urlMatch = xml.match(/cdnthumburl="([^"]+)"/)
      return {
        aeskey: aesMatch ? aesMatch[1] : undefined,
        cdnthumburl: urlMatch ? urlMatch[1] : undefined,
      }
    } catch {
      return {}
    }
  }

  /**
   * 从 BytesExtra (protobuf) 中提取图片文件名
   * BytesExtra 包含 <msgsource><img_file_name>uuid.png</img_file_name></msgsource> 之类的 XML
   */
  private parseBytesExtraImageFileName(data: any): string | undefined {
    const buf = this.toBuffer(data)
    if (!buf) return undefined
    try {
      const str = buf.toString('utf8')
      const match = str.match(/<img_file_name>([^<]+)<\/img_file_name>/)
      return match ? match[1] : undefined
    } catch {
      return undefined
    }
  }

  /**
   * 查找缩略图并返回 base64
   * 缩略图在 FileStorage/Cache/YYYY-MM/ 目录下，以 _t.jpg 结尾
   * 文件名基于 MD5 哈希，我们需要遍历目录查找匹配图片文件名的缩略图
   */
  private findThumbnail(imageFileName: string, createTime: number): string | undefined {
    if (!this.wxDirRoot || !this.wxid) return undefined

    try {
      // 从时间戳推断月份目录
      const date = new Date(createTime * 1000)
      const yearMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

      const cacheDir = join(this.wxDirRoot, this.wxid, 'FileStorage', 'Cache', yearMonth)
      if (!existsSync(cacheDir)) return undefined

      // 读取目录中的所有文件
      const files: string[] = readdirSync(cacheDir)

      // 图片文件名格式: {uuid}.png → 对应的缩略图可能以 _t.jpg 结尾
      // 缩略图命名是基于 MD5，而不是 UUID，所以无法直接匹配
      // 返回 undefined，让调用方只显示图片文件名
      return undefined
    } catch {
      return undefined
    }
  }


  /**
   * 获取联系人列表
   */
  async getContacts(): Promise<ContactsResult> {
    if (!this.db) return { success: false, error: '数据库未打开' }

    try {
      const stmt = this.db.prepare(`
        SELECT UsrName as username
        FROM Name2ID
        ORDER BY UsrName
        LIMIT 500
      `)
      const rows = stmt.all() as any[]

      const contacts: Contact[] = rows.map((row: any) => ({
        username: row.username || '',
        displayName: row.username || '',
      }))

      return { success: true, contacts }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { success: false, error: `获取联系人失败: ${msg}` }
    }
  }

  /**
   * 验证密钥是否正确 (使用第一页 HMAC)
   */
  static verifyKey(keyHex: string, dbPath: string): boolean {
    try {
      const password = Buffer.from(keyHex, 'hex')
      const blist = readFileSync(dbPath)

      if (blist.length < PAGE_SIZE) return false

      const salt = blist.subarray(0, 16)
      // first = blist[16:4096] = 4080 bytes (第一页跳过salt)
      const first = blist.subarray(16, PAGE_SIZE)

      // 派生页面密钥
      const byteHmac = crypto.pbkdf2Sync(password, salt, DEFAULT_ITER, KEY_SIZE, 'sha1')

      // 派生 HMAC 密钥: mac_salt = salt ^ 0x3A
      const macSalt = Buffer.alloc(16)
      for (let i = 0; i < 16; i++) {
        macSalt[i] = salt[i] ^ 58
      }
      const macKey = crypto.pbkdf2Sync(byteHmac, macSalt, 2, KEY_SIZE, 'sha1')

      // 计算 HMAC: hmac(macKey, data[16:4064] + page_number)
      // data[16:4064] = 4048 bytes (加密数据区)
      const hmac = crypto.createHmac('sha1', macKey)
      hmac.update(blist.subarray(16, PAGE_SIZE - 32)) // bytes 16-4063 = 4048 bytes
      hmac.update(Buffer.from([1, 0, 0, 0])) // page 1, little-endian

      // first[-32:-12] = HMAC at position 4048-4067 within first = file bytes 4064-4083
      const expected = first.subarray(first.length - 32, first.length - 12)
      return hmac.digest().equals(expected)
    } catch {
      return false
    }
  }

  /**
   * 关闭数据库并清理临时文件
   */
  close(): void {
    if (this.db) {
      try { this.db.close() } catch { }
      this.db = null
    }

    for (const tempPath of this.tempFiles.values()) {
      try {
        if (existsSync(tempPath)) unlinkSync(tempPath)
      } catch { }
    }
    this.tempFiles.clear()
    this.pageKey = null
    this.opened = false
  }
}
