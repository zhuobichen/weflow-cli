/**
 * WCDB 查询层（WP4：从 wcdbCore.ts 拆出）：会话/消息/统计/查询接口。
 */
import { join, dirname, basename } from 'path'
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { createRequire } from 'module'
import * as fzstd from 'fzstd'
import { expandHomePath } from '../utils/pathUtils.js'

const require = createRequire(import.meta.url)

import { WcdbBinding } from './wcdbBinding.js'

/** 会话、消息、统计与标量查询。 */
export class WcdbQuery extends WcdbBinding {
  async printLogs(force = false): Promise<void> {
    try {
      if (!this.wcdbGetLogs) return
      const outPtr = [null as any]
      const result = this.wcdbGetLogs(outPtr)
      if (result === 0 && outPtr[0]) {
        try {
          const jsonStr = this.koffi.decode(outPtr[0], 'char', -1)
          this.writeLog(`wcdb_logs: ${jsonStr}`, force)
          this.wcdbFreeString(outPtr[0])
        } catch (e) {
          // ignore
        }
      }
    } catch (e) {
      console.error('获取日志失败:', e)
      this.writeLog(`wcdb_logs failed: ${String(e)}`, force)
    }
  }

  startLogPolling(): void {
    if (this.logTimer || !this.isLogEnabled()) return
    this.logTimer = setInterval(() => {
      void this.pollLogs()
    }, 2000)
  }

  stopLogPolling(): void {
    if (this.logTimer) {
      clearInterval(this.logTimer)
      this.logTimer = null
    }
    this.lastLogTail = null
  }

  async pollLogs(): Promise<void> {
    try {
      if (!this.wcdbGetLogs || !this.isLogEnabled()) return
      const outPtr = [null as any]
      const result = this.wcdbGetLogs(outPtr)
      if (result !== 0 || !outPtr[0]) return
      let jsonStr = ''
      try {
        jsonStr = this.koffi.decode(outPtr[0], 'char', -1)
      } finally {
        try { this.wcdbFreeString(outPtr[0]) } catch { }
      }
      const logs = JSON.parse(jsonStr) as string[]
      if (!Array.isArray(logs) || logs.length === 0) return
      let startIdx = 0
      if (this.lastLogTail) {
        const idx = logs.lastIndexOf(this.lastLogTail)
        if (idx >= 0) startIdx = idx + 1
      }
      for (let i = startIdx; i < logs.length; i += 1) {
        this.writeLog(`wcdb: ${logs[i]}`)
      }
      this.lastLogTail = logs[logs.length - 1]
    } catch (e) {
      // ignore polling errors
    }
  }

  decodeJsonPtr(outPtr: any): string | null {
    if (!outPtr) return null
    try {
      const jsonStr = this.koffi.decode(outPtr, 'char', -1)
      this.wcdbFreeString(outPtr)
      return jsonStr
    } catch (e) {
      try { this.wcdbFreeString(outPtr) } catch { }
      return null
    }
  }

  parseMessageJson(jsonStr: string): any {
    const raw = String(jsonStr || '')
    if (!raw) return []
    // 热路径优化：仅在检测到 16+ 位整数字段时才进行字符串包裹，避免每批次多轮全量 replace。
    const needsInt64Normalize = /"server_id"\s*:\s*-?\d{16,}/.test(raw)
    if (!needsInt64Normalize) {
      return JSON.parse(raw)
    }
    const normalized = raw.replace(
      /("server_id"\s*:\s*)(-?\d{16,})/g,
      '$1"$2"'
    )
    return JSON.parse(normalized)
  }

  ensureReady(): boolean {
    return this.initialized && this.handle !== null
  }

  normalizeTimestamp(input: number): number {
    if (!input || input <= 0) return 0
    const asNumber = Number(input)
    if (!Number.isFinite(asNumber)) return 0
    // Treat >1e12 as milliseconds.
    const seconds = asNumber > 1e12 ? Math.floor(asNumber / 1000) : Math.floor(asNumber)
    const maxInt32 = 2147483647
    return Math.min(Math.max(seconds, 0), maxInt32)
  }

  normalizeRange(beginTimestamp: number, endTimestamp: number): { begin: number; end: number } {
    const normalizedBegin = this.normalizeTimestamp(beginTimestamp)
    let normalizedEnd = this.normalizeTimestamp(endTimestamp)
    if (normalizedEnd <= 0) {
      normalizedEnd = this.normalizeTimestamp(Date.now())
    }
    if (normalizedBegin > 0 && normalizedEnd < normalizedBegin) {
      normalizedEnd = normalizedBegin
    }
    return { begin: normalizedBegin, end: normalizedEnd }
  }

  makeHardlinkCacheKey(primary: string, secondary?: string | null): string {
    const a = String(primary || '').trim().toLowerCase()
    const b = String(secondary || '').trim().toLowerCase()
    return `${a}\u001f${b}`
  }

  readHardlinkCache(
    cache: Map<string, { result: { success: boolean; data?: any; error?: string }; updatedAt: number }>,
    key: string
  ): { success: boolean; data?: any; error?: string } | null {
    const entry = cache.get(key)
    if (!entry) return null
    if (Date.now() - entry.updatedAt > this.hardlinkCacheTtlMs) {
      cache.delete(key)
      return null
    }
    return this.cloneHardlinkResult(entry.result)
  }

  writeHardlinkCache(
    cache: Map<string, { result: { success: boolean; data?: any; error?: string }; updatedAt: number }>,
    key: string,
    result: { success: boolean; data?: any; error?: string }
  ): void {
    cache.set(key, {
      result: this.cloneHardlinkResult(result),
      updatedAt: Date.now()
    })
    if (cache.size <= this.hardlinkCacheMaxEntries) return

    const now = Date.now()
    for (const [cacheKey, entry] of cache) {
      if (now - entry.updatedAt > this.hardlinkCacheTtlMs) {
        cache.delete(cacheKey)
      }
    }

    while (cache.size > this.hardlinkCacheMaxEntries) {
      const oldestKey = cache.keys().next().value as string | undefined
      if (!oldestKey) break
      cache.delete(oldestKey)
    }
  }

  cloneHardlinkResult(result: { success: boolean; data?: any; error?: string }): { success: boolean; data?: any; error?: string } {
    const data = result.data && typeof result.data === 'object'
      ? { ...result.data }
      : result.data
    return {
      success: result.success === true,
      data,
      error: result.error
    }
  }

  clearHardlinkCaches(): void {
    this.imageHardlinkCache.clear()
    this.videoHardlinkCache.clear()
  }

  clearMediaStreamSessionCache(): void {
    this.mediaStreamSessionCache = null
    this.mediaStreamSessionCacheAt = 0
  }

  isReady(): boolean {
    return this.ensureReady()
  }


  close(): void {
    if (this.handle !== null || this.initialized) {
      // 先停止监控与云控回调，避免 shutdown 后仍有 native 回调访问已释放资源。
      try { this.stopMonitor() } catch {}
      try { this.cloudStop() } catch {}
      try {
        // 不调用 closeAccount，直接 shutdown
        this.wcdbShutdown()
      } catch (e) {
        console.error('WCDB shutdown 出错:', e)
      }
      this.handle = null
      this.currentPath = null
      this.currentKey = null
      this.currentWxid = null
      this.currentDbStoragePath = null
      this.initialized = false
      this.clearHardlinkCaches()
      this.clearMediaStreamSessionCache()
      this.stopLogPolling()
    }
  }

  /**
   * 关闭服务（与 close 相同）
   */
  shutdown(): void {
    this.close()
  }

  /**
   * 检查是否已连接
   */
  isConnected(): boolean {
    return this.initialized && this.handle !== null
  }

  async getSessions(): Promise<{ success: boolean; sessions?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      this.writeLog('getSessions skipped: not connected')
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      // 使用 setImmediate 让事件循环有机会处理其他任务，避免长时间阻塞
      await new Promise(resolve => setImmediate(resolve))

      const outPtr = [null as any]
      const result = this.wcdbGetSessions(this.handle, outPtr)

      //数据服务调用后再次让出控制权
      await new Promise(resolve => setImmediate(resolve))

      if (result !== 0 || !outPtr[0]) {
        this.writeLog(`getSessions failed: code=${result}`)
        return { success: false, error: `获取会话失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析会话失败' }
      this.writeLog(`getSessions ok size=${jsonStr.length}`)
      const sessions = JSON.parse(jsonStr)
      return { success: true, sessions }
    } catch (e) {
      this.writeLog(`getSessions exception: ${String(e)}`)
      return { success: false, error: String(e) }
    }
  }

  async getMessages(sessionId: string, limit: number, offset: number): Promise<{ success: boolean; messages?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      // limit=0 means no limit, pass large number to native API
      const effectiveLimit = limit > 0 ? limit : 999999999
      const outPtr = [null as any]
      const result = this.wcdbGetMessages(this.handle, sessionId, effectiveLimit, offset, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取消息失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息失败' }
      const messages = this.parseMessageJson(jsonStr)
      return { success: true, messages }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  /**
   * 获取指定时间之后的新消息
   */
  async getNewMessages(sessionId: string, minTime: number, limit: number = 1000): Promise<{ success: boolean; messages?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      // 1. 打开游标 (使用 Ascending=1 从指定时间往后查)
      const openRes = await this.openMessageCursor(sessionId, limit, true, minTime, 0)
      if (!openRes.success || !openRes.cursor) {
        return { success: false, error: openRes.error }
      }

      const cursor = openRes.cursor
      try {
        // 2. 获取批次
        const fetchRes = await this.fetchMessageBatch(cursor)
        if (!fetchRes.success) {
          return { success: false, error: fetchRes.error }
        }
        return { success: true, messages: fetchRes.rows }
      } finally {
        // 3. 关闭游标
        await this.closeMessageCursor(cursor)
      }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageCount(sessionId: string): Promise<{ success: boolean; count?: number; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outCount = [0]
      const result = this.wcdbGetMessageCount(this.handle, sessionId, outCount)
      if (result !== 0) {
        if (result === -7) {
          return { success: false, error: 'message schema mismatch：当前账号消息表结构与程序要求不一致' }
        }
        return { success: false, error: `获取消息总数失败: ${result}` }
      }
      return { success: true, count: outCount[0] }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageCounts(sessionIds: string[]): Promise<{ success: boolean; counts?: Record<string, number>; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }

    const normalizedSessionIds = Array.from(
      new Set(
        (sessionIds || [])
          .map((id) => String(id || '').trim())
          .filter(Boolean)
      )
    )
    if (normalizedSessionIds.length === 0) {
      return { success: true, counts: {} }
    }

    try {
      const counts: Record<string, number> = {}
      for (let i = 0; i < normalizedSessionIds.length; i += 1) {
        const sessionId = normalizedSessionIds[i]
        const outCount = [0]
        const result = this.wcdbGetMessageCount(this.handle, sessionId, outCount)
        if (result === -7) {
          return { success: false, error: `message schema mismatch：会话 ${sessionId} 的消息表结构不匹配` }
        }
        counts[sessionId] = result === 0 && Number.isFinite(outCount[0]) ? Math.max(0, Math.floor(outCount[0])) : 0

        if (i > 0 && i % 160 === 0) {
          await new Promise(resolve => setImmediate(resolve))
        }
      }
      return { success: true, counts }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getSessionMessageCounts(sessionIds: string[]): Promise<{ success: boolean; counts?: Record<string, number>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetSessionMessageCounts) return this.getMessageCounts(sessionIds)
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetSessionMessageCounts(this.handle, JSON.stringify(sessionIds || []), outPtr)
      if (result !== 0 || !outPtr[0]) {
        if (result === -7) {
          return { success: false, error: 'message schema mismatch：当前账号消息表结构与程序要求不一致' }
        }
        return { success: false, error: `获取会话消息总数失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析会话消息总数失败' }
      const raw = JSON.parse(jsonStr) || {}
      const counts: Record<string, number> = {}
      for (const sid of sessionIds || []) {
        const value = Number(raw?.[sid] ?? 0)
        counts[sid] = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
      }
      return { success: true, counts }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getSessionMessageTypeStats(
    sessionId: string,
    beginTimestamp: number = 0,
    endTimestamp: number = 0
  ): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetSessionMessageTypeStats) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetSessionMessageTypeStats(
        this.handle,
        sessionId,
        this.normalizeTimestamp(beginTimestamp),
        this.normalizeTimestamp(endTimestamp),
        outPtr
      )
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取会话类型统计失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析会话类型统计失败' }
      return { success: true, data: JSON.parse(jsonStr) || {} }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getSessionMessageTypeStatsBatch(
    sessionIds: string[],
    options?: {
      beginTimestamp?: number
      endTimestamp?: number
      quickMode?: boolean
      includeGroupSenderCount?: boolean
    }
  ): Promise<{ success: boolean; data?: Record<string, any>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    const normalizedSessionIds = Array.from(new Set((sessionIds || []).map((id) => String(id || '').trim()).filter(Boolean)))
    if (normalizedSessionIds.length === 0) return { success: true, data: {} }

    if (!this.wcdbGetSessionMessageTypeStatsBatch) {
      const data: Record<string, any> = {}
      for (const sessionId of normalizedSessionIds) {
        const single = await this.getSessionMessageTypeStats(
          sessionId,
          options?.beginTimestamp || 0,
          options?.endTimestamp || 0
        )
        if (single.success) {
          data[sessionId] = single.data || {}
        }
      }
      return { success: true, data }
    }

    try {
      const outPtr = [null as any]
      const optionsJson = JSON.stringify({
        begin: this.normalizeTimestamp(options?.beginTimestamp || 0),
        end: this.normalizeTimestamp(options?.endTimestamp || 0),
        quick_mode: options?.quickMode === true,
        include_group_sender_count: options?.includeGroupSenderCount !== false
      })
      const result = this.wcdbGetSessionMessageTypeStatsBatch(
        this.handle,
        JSON.stringify(normalizedSessionIds),
        optionsJson,
        outPtr
      )
      if (result !== 0 || !outPtr[0]) return { success: false, error: `批量获取会话类型统计失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析批量会话类型统计失败' }
      return { success: true, data: JSON.parse(jsonStr) || {} }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getSessionMessageDateCounts(sessionId: string): Promise<{ success: boolean; counts?: Record<string, number>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetSessionMessageDateCounts) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetSessionMessageDateCounts(this.handle, sessionId, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取会话日消息统计失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析会话日消息统计失败' }
      const raw = JSON.parse(jsonStr) || {}
      const counts: Record<string, number> = {}
      for (const [dateKey, value] of Object.entries(raw)) {
        const count = Number(value)
        if (!dateKey || !Number.isFinite(count) || count <= 0) continue
        counts[String(dateKey)] = Math.floor(count)
      }
      return { success: true, counts }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getSessionMessageDateCountsBatch(sessionIds: string[]): Promise<{ success: boolean; data?: Record<string, Record<string, number>>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    const normalizedSessionIds = Array.from(new Set((sessionIds || []).map((id) => String(id || '').trim()).filter(Boolean)))
    if (normalizedSessionIds.length === 0) return { success: true, data: {} }

    if (!this.wcdbGetSessionMessageDateCountsBatch) {
      const data: Record<string, Record<string, number>> = {}
      for (const sessionId of normalizedSessionIds) {
        const single = await this.getSessionMessageDateCounts(sessionId)
        data[sessionId] = single.success && single.counts ? single.counts : {}
      }
      return { success: true, data }
    }

    try {
      const outPtr = [null as any]
      const result = this.wcdbGetSessionMessageDateCountsBatch(this.handle, JSON.stringify(normalizedSessionIds), outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `批量获取会话日消息统计失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析批量会话日消息统计失败' }
      const raw = JSON.parse(jsonStr) || {}
      const data: Record<string, Record<string, number>> = {}
      for (const sessionId of normalizedSessionIds) {
        const source = raw?.[sessionId] || {}
        const next: Record<string, number> = {}
        for (const [dateKey, value] of Object.entries(source)) {
          const count = Number(value)
          if (!dateKey || !Number.isFinite(count) || count <= 0) continue
          next[String(dateKey)] = Math.floor(count)
        }
        data[sessionId] = next
      }
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessagesByType(
    sessionId: string,
    localType: number,
    ascending = false,
    limit = 0,
    offset = 0
  ): Promise<{ success: boolean; rows?: any[]; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetMessagesByType) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessagesByType(
        this.handle,
        sessionId,
        BigInt(localType),
        ascending ? 1 : 0,
        Math.max(0, Math.floor(limit || 0)),
        Math.max(0, Math.floor(offset || 0)),
        outPtr
      )
      if (result !== 0 || !outPtr[0]) return { success: false, error: `按类型读取消息失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析按类型消息失败' }
      const rows = JSON.parse(jsonStr)
      return { success: true, rows: Array.isArray(rows) ? rows : [] }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMediaStream(options?: {
    sessionId?: string
    mediaType?: 'image' | 'video' | 'all'
    beginTimestamp?: number
    endTimestamp?: number
    limit?: number
    offset?: number
  }): Promise<{
    success: boolean
    items?: Array<{
      sessionId: string
      sessionDisplayName?: string
      mediaType?: 'image' | 'video' | undefined
      localId: number
      serverId?: string
      createTime: number
      localType: number
      senderUsername?: string
      isSend?: number | null
      imageMd5?: string
      imageDatName?: string
      videoMd5?: string
      content?: string
    }>
    hasMore?: boolean
    nextOffset?: number
    error?: string
  }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbScanMediaStream) return { success: false, error: '当前数据服务版本不支持资源扫描，请先更新 wcdb 数据服务' }
    try {
      const toInt = (value: unknown): number => {
        const n = Number(value || 0)
        if (!Number.isFinite(n)) return 0
        return Math.floor(n)
      }
      const pickString = (row: Record<string, any>, keys: string[]): string => {
        for (const key of keys) {
          const value = row[key]
          if (value === null || value === undefined) continue
          const text = String(value).trim()
          if (text) return text
        }
        return ''
      }
      const pickRaw = (row: Record<string, any>, keys: string[]): unknown => {
        for (const key of keys) {
          const value = row[key]
          if (value === null || value === undefined) continue
          return value
        }
        return undefined
      }
      const extractXmlValue = (xml: string, tag: string): string => {
        if (!xml) return ''
        const regex = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i')
        const match = regex.exec(xml)
        if (!match) return ''
        return String(match[1] || '').replace(/<!\[CDATA\[/g, '').replace(/\]\]>/g, '').trim()
      }
      const looksLikeHex = (text: string): boolean => {
        if (!text || text.length < 2 || text.length % 2 !== 0) return false
        return /^[0-9a-fA-F]+$/.test(text)
      }
      const looksLikeBase64 = (text: string): boolean => {
        if (!text || text.length < 16 || text.length % 4 !== 0) return false
        return /^[A-Za-z0-9+/]+={0,2}$/.test(text)
      }
      const decodeBinaryContent = (data: Buffer, fallbackValue?: string): string => {
        if (!data || data.length === 0) return ''
        try {
          if (data.length >= 4) {
            const magicLE = data.readUInt32LE(0)
            const magicBE = data.readUInt32BE(0)
            if (magicLE === 0xFD2FB528 || magicBE === 0xFD2FB528) {
              try {
                const decompressed = fzstd.decompress(data)
                return Buffer.from(decompressed).toString('utf-8')
              } catch {
                // ignore
              }
            }
          }
          const decoded = data.toString('utf-8')
          const replacementCount = (decoded.match(/\uFFFD/g) || []).length
          if (replacementCount < decoded.length * 0.2) {
            return decoded.replace(/\uFFFD/g, '')
          }
          if (fallbackValue && replacementCount > 0) return fallbackValue
          return data.toString('latin1')
        } catch {
          return fallbackValue || ''
        }
      }
      const decodeMaybeCompressed = (raw: unknown): string => {
        if (raw === null || raw === undefined) return ''
        if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
          return decodeBinaryContent(Buffer.from(raw as any), String(raw))
        }
        const text = String(raw).trim()
        if (!text) return ''

        if (text.length > 16 && looksLikeHex(text)) {
          try {
            const bytes = Buffer.from(text, 'hex')
            if (bytes.length > 0) return decodeBinaryContent(bytes, text)
          } catch {
            // ignore
          }
        }
        if (text.length > 16 && looksLikeBase64(text)) {
          try {
            const bytes = Buffer.from(text, 'base64')
            if (bytes.length > 0) return decodeBinaryContent(bytes, text)
          } catch {
            // ignore
          }
        }
        return text
      }
      const decodeMessageContent = (messageContent: unknown, compressContent: unknown): string => {
        const compressedDecoded = decodeMaybeCompressed(compressContent)
        if (compressedDecoded) return compressedDecoded
        return decodeMaybeCompressed(messageContent)
      }
      const extractImageMd5 = (xml: string): string => {
        const byTag = extractXmlValue(xml, 'md5') || extractXmlValue(xml, 'imgmd5')
        if (byTag) return byTag
        const byAttr = /(?:md5|imgmd5)\s*=\s*['"]?([a-fA-F0-9]{16,64})['"]?/i.exec(xml)
        return byAttr?.[1] || ''
      }
      const normalizeDatBase = (value: string): string => {
        const input = String(value || '').trim()
        if (!input) return ''
        const fileBase = input.replace(/^.*[\\/]/, '').replace(/\.(?:t\.)?dat$/i, '')
        const md5Like = /([0-9a-fA-F]{16,64})/.exec(fileBase)
        return String(md5Like?.[1] || fileBase || '').trim().toLowerCase()
      }
      const decodePackedInfoBuffer = (raw: unknown): Buffer | null => {
        if (!raw) return null
        if (Buffer.isBuffer(raw)) return raw
        if (raw instanceof Uint8Array) return Buffer.from(raw)
        if (Array.isArray(raw)) return Buffer.from(raw as any[])
        if (typeof raw === 'string') {
          const text = raw.trim()
          if (!text) return null
          const compactHex = text.replace(/\s+/g, '')
          if (/^[a-fA-F0-9]+$/.test(compactHex) && compactHex.length % 2 === 0) {
            try {
              return Buffer.from(compactHex, 'hex')
            } catch {
              // ignore
            }
          }
          try {
            const base64 = Buffer.from(text, 'base64')
            if (base64.length > 0) return base64
          } catch {
            // ignore
          }
          return null
        }
        if (typeof raw === 'object' && raw !== null && Array.isArray((raw as any).data)) {
          return Buffer.from((raw as any).data)
        }
        return null
      }
      const decodePackedToPrintable = (raw: unknown): string => {
        const buf = decodePackedInfoBuffer(raw)
        if (!buf || buf.length === 0) return ''
        const printable: number[] = []
        for (const byte of buf) {
          if (byte >= 0x20 && byte <= 0x7e) printable.push(byte)
          else printable.push(0x20)
        }
        return Buffer.from(printable).toString('utf-8')
      }
      const extractHexMd5 = (text: string): string => {
        const input = String(text || '')
        if (!input) return ''
        const match = /([a-fA-F0-9]{32})/.exec(input)
        return String(match?.[1] || '').toLowerCase()
      }
      const normalizeVideoFileToken = (value: unknown): string => {
        let text = String(value || '').trim().toLowerCase()
        if (!text) return ''
        text = text.replace(/^.*[\\/]/, '')
        text = text.replace(/\.(?:mp4|mov|m4v|avi|mkv|flv|jpg|jpeg|png|gif|dat)$/i, '')
        text = text.replace(/_thumb$/, '')
        const direct = /^([a-f0-9]{16,64})(?:_raw)?$/i.exec(text)
        if (direct) {
          const suffix = /_raw$/i.test(text) ? '_raw' : ''
          return `${direct[1].toLowerCase()}${suffix}`
        }
        const preferred32 = /([a-f0-9]{32})(?![a-f0-9])/i.exec(text)
        if (preferred32?.[1]) return preferred32[1].toLowerCase()
        const fallback = /([a-f0-9]{16,64})(?![a-f0-9])/i.exec(text)
        return String(fallback?.[1] || '').toLowerCase()
      }
      const extractVideoFileNameFromPackedRaw = (raw: unknown): string => {
        const buf = decodePackedInfoBuffer(raw)
        if (!buf || buf.length === 0) return ''
        const candidates: string[] = []
        let current = ''
        for (const byte of buf) {
          const isHex =
            (byte >= 0x30 && byte <= 0x39) ||
            (byte >= 0x41 && byte <= 0x46) ||
            (byte >= 0x61 && byte <= 0x66)
          if (isHex) {
            current += String.fromCharCode(byte)
            continue
          }
          if (current.length >= 16) candidates.push(current)
          current = ''
        }
        if (current.length >= 16) candidates.push(current)
        if (candidates.length === 0) return ''
        const exact32 = candidates.find((item) => item.length === 32)
        if (exact32) return exact32.toLowerCase()
        const fallback = candidates.find((item) => item.length >= 16 && item.length <= 64)
        return String(fallback || '').toLowerCase()
      }
      const extractImageDatName = (row: Record<string, any>, content: string): string => {
        const direct = pickString(row, [
          'image_path',
          'imagePath',
          'image_dat_name',
          'imageDatName',
          'img_path',
          'imgPath',
          'img_name',
          'imgName'
        ])
        const normalizedDirect = normalizeDatBase(direct)
        if (normalizedDirect) return normalizedDirect

        const xmlCandidate = extractXmlValue(content, 'imgname') || extractXmlValue(content, 'cdnmidimgurl')
        const normalizedXml = normalizeDatBase(xmlCandidate)
        if (normalizedXml) return normalizedXml

        const packedRaw = pickRaw(row, [
          'packed_info_data',
          'packedInfoData',
          'packed_info_blob',
          'packedInfoBlob',
          'packed_info',
          'packedInfo',
          'BytesExtra',
          'bytes_extra',
          'WCDB_CT_packed_info',
          'reserved0',
          'Reserved0',
          'WCDB_CT_Reserved0'
        ])
        const packedText = decodePackedToPrintable(packedRaw)
        if (packedText) {
          const datLike = /([0-9a-fA-F]{8,})(?:\.t)?\.dat/i.exec(packedText)
          if (datLike?.[1]) return String(datLike[1]).toLowerCase()
          const md5Like = /([0-9a-fA-F]{16,64})/.exec(packedText)
          if (md5Like?.[1]) return String(md5Like[1]).toLowerCase()
        }

        return ''
      }
      const extractPackedPayload = (row: Record<string, any>): string => {
        const packedRaw = pickRaw(row, [
          'packed_info_data',
          'packedInfoData',
          'packed_info_blob',
          'packedInfoBlob',
          'packed_info',
          'packedInfo',
          'BytesExtra',
          'bytes_extra',
          'WCDB_CT_packed_info',
          'reserved0',
          'Reserved0',
          'WCDB_CT_Reserved0'
        ])
        return decodePackedToPrintable(packedRaw)
      }
      const extractVideoMd5 = (xml: string): string => {
        const byTag =
          extractXmlValue(xml, 'rawmd5') ||
          extractXmlValue(xml, 'videomd5') ||
          extractXmlValue(xml, 'newmd5') ||
          extractXmlValue(xml, 'md5')
        if (byTag) return byTag
        const byAttr = /(?:rawmd5|videomd5|newmd5|md5)\s*=\s*['"]?([a-fA-F0-9]{16,64})['"]?/i.exec(xml)
        return byAttr?.[1] || ''
      }

      const requestedSessionId = String(options?.sessionId || '').trim()
      const mediaType = String(options?.mediaType || 'all').trim() as 'image' | 'video' | 'all'
      const beginTimestamp = Math.max(0, toInt(options?.beginTimestamp))
      const endTimestamp = Math.max(0, toInt(options?.endTimestamp))
      const offset = Math.max(0, toInt(options?.offset))
      const limit = Math.min(1200, Math.max(40, toInt(options?.limit) || 240))

      const getSessionRows = async (): Promise<{
        success: boolean
        rows?: Array<{ sessionId: string; displayName: string; sortTimestamp: number }>
        error?: string
      }> => {
        const now = Date.now()
        const cachedRows = this.mediaStreamSessionCache
        if (
          cachedRows &&
          now - this.mediaStreamSessionCacheAt <= this.mediaStreamSessionCacheTtlMs
        ) {
          return { success: true, rows: cachedRows }
        }

        const sessionsRes = await this.getSessions()
        if (!sessionsRes.success || !Array.isArray(sessionsRes.sessions)) {
          return { success: false, error: sessionsRes.error || '读取会话失败' }
        }

        const rows = (sessionsRes.sessions || [])
          .map((row: any) => ({
            sessionId: String(
              row.username ||
              row.user_name ||
              row.userName ||
              row.usrName ||
              row.UsrName ||
              row.talker ||
              ''
            ).trim(),
            displayName: String(row.displayName || row.display_name || row.remark || '').trim(),
            sortTimestamp: toInt(
              row.sort_timestamp ||
              row.sortTimestamp ||
              row.last_timestamp ||
              row.lastTimestamp ||
              0
            )
          }))
          .filter((row) => Boolean(row.sessionId))
          .sort((a, b) => b.sortTimestamp - a.sortTimestamp)

        this.mediaStreamSessionCache = rows
        this.mediaStreamSessionCacheAt = now
        return { success: true, rows }
      }

      let sessionRows: Array<{ sessionId: string; displayName: string; sortTimestamp: number }> = []
      if (requestedSessionId) {
        sessionRows = [{ sessionId: requestedSessionId, displayName: requestedSessionId, sortTimestamp: 0 }]
      } else {
        const sessionsRowsRes = await getSessionRows()
        if (!sessionsRowsRes.success || !Array.isArray(sessionsRowsRes.rows)) {
          return { success: false, error: sessionsRowsRes.error || '读取会话失败' }
        }
        sessionRows = sessionsRowsRes.rows
      }

      if (sessionRows.length === 0) {
        return { success: true, items: [], hasMore: false, nextOffset: offset }
      }
      const sessionNameMap = new Map(sessionRows.map((row) => [row.sessionId, row.displayName || row.sessionId]))

      const outPtr = [null as any]
      const outHasMore = [0]
      const mediaTypeCode = mediaType === 'image' ? 1 : mediaType === 'video' ? 2 : 0
      const result = this.wcdbScanMediaStream(
        this.handle,
        JSON.stringify(sessionRows.map((row) => row.sessionId)),
        mediaTypeCode,
        beginTimestamp,
        endTimestamp,
        limit,
        offset,
        outPtr,
        outHasMore
      )
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `扫描资源失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析资源失败' }
      const rows = JSON.parse(jsonStr)
      const list = Array.isArray(rows) ? rows as Array<Record<string, any>> : []

      let items = list.map((row) => {
        const sessionId = pickString(row, ['session_id', 'sessionId']) || requestedSessionId
        const localType = toInt(row.local_type ?? row.localType)
        const rawMessageContent = pickString(row, [
          'message_content',
          'messageContent',
          'message_content_text',
          'messageText',
          'StrContent',
          'str_content',
          'msg_content',
          'msgContent',
          'strContent',
          'content',
          'rawContent',
          'WCDB_CT_message_content'
        ])
        const rawCompressContent = pickString(row, [
          'compress_content',
          'compressContent',
          'msg_compress_content',
          'msgCompressContent',
          'WCDB_CT_compress_content'
        ])
        const useRawMessageContent = Boolean(
          rawMessageContent &&
          (rawMessageContent.includes('<') || rawMessageContent.includes('md5') || rawMessageContent.includes('videomsg'))
        )
        const decodeContentIfNeeded = (): string => {
          if (useRawMessageContent) return rawMessageContent
          if (!rawMessageContent && !rawCompressContent) return ''
          return decodeMessageContent(rawMessageContent, rawCompressContent)
        }
        const packedPayload = extractPackedPayload(row)
        const imageMd5ByColumn = pickString(row, ['image_md5', 'imageMd5'])
        const videoMd5ByColumn = pickString(row, ['video_md5', 'videoMd5', 'raw_md5', 'rawMd5'])
        const packedRaw = pickRaw(row, [
          'packed_info_data',
          'packedInfoData',
          'packed_info_blob',
          'packedInfoBlob',
          'packed_info',
          'packedInfo',
          'BytesExtra',
          'bytes_extra',
          'WCDB_CT_packed_info',
          'reserved0',
          'Reserved0',
          'WCDB_CT_Reserved0'
        ])

        let content = ''
        let imageMd5: string | undefined
        let imageDatName: string | undefined
        let videoMd5: string | undefined

        if (localType === 3) {
          imageMd5 = imageMd5ByColumn || extractHexMd5(packedPayload) || undefined
          imageDatName = extractImageDatName(row, '') || undefined
          if (!imageMd5 || !imageDatName) {
            content = decodeContentIfNeeded()
            if (!imageMd5) imageMd5 = extractImageMd5(content) || extractHexMd5(packedPayload) || undefined
            if (!imageDatName) imageDatName = extractImageDatName(row, content) || undefined
          }
        } else if (localType === 43) {
          videoMd5 =
            extractVideoFileNameFromPackedRaw(packedRaw) ||
            normalizeVideoFileToken(videoMd5ByColumn) ||
            extractHexMd5(packedPayload) ||
            undefined
          if (!videoMd5) {
            content = decodeContentIfNeeded()
            videoMd5 =
              normalizeVideoFileToken(extractVideoMd5(content)) ||
              extractHexMd5(packedPayload) ||
              undefined
          } else if (useRawMessageContent) {
            // 占位态标题只依赖简单 XML，已带 md5 时不做额外解压
            content = rawMessageContent
          }
        }

        return {
          sessionId,
          sessionDisplayName: sessionNameMap.get(sessionId) || sessionId,
          // 只有明确的图片/视频才是媒体。原先这里对**一切非视频**都写 'image'
          // （连纯文本也是），是个没人消费的错值——公开方法里的错值迟早会被当真。
          mediaType: localType === 43 ? 'video' as const
            : localType === 3 ? 'image' as const
              : undefined,
          localId: toInt(row.local_id ?? row.localId),
          serverId: pickString(row, ['server_id', 'serverId']) || undefined,
          createTime: toInt(row.create_time ?? row.createTime),
          localType,
          senderUsername: pickString(row, ['sender_username', 'senderUsername']) || undefined,
          isSend: row.is_send === null || row.is_send === undefined ? null : toInt(row.is_send),
          imageMd5,
          imageDatName,
          videoMd5,
          content: localType === 43 ? (content || undefined) : undefined
        }
      })

      const unresolvedSessionIds = Array.from(
        new Set(
          items
            .map((item) => item.sessionId)
            .filter((sessionId) => {
              const name = String(sessionNameMap.get(sessionId) || '').trim()
              return !name || name === sessionId
            })
        )
      )
      if (unresolvedSessionIds.length > 0) {
        const displayNameRes = await this.getDisplayNames(unresolvedSessionIds)
        if (displayNameRes.success && displayNameRes.map) {
          unresolvedSessionIds.forEach((sessionId) => {
            const display = String(displayNameRes.map?.[sessionId] || '').trim()
            if (display) sessionNameMap.set(sessionId, display)
          })
          items = items.map((item) => ({
            ...item,
            sessionDisplayName: sessionNameMap.get(item.sessionId) || item.sessionId
          }))
        }
      }

      return {
        success: true,
        items,
        hasMore: Number(outHasMore[0]) > 0,
        nextOffset: offset + items.length
      }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getDisplayNames(usernames: string[]): Promise<{ success: boolean; map?: Record<string, string>; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (usernames.length === 0) return { success: true, map: {} }
    try {
      if (process.platform === 'darwin') {
        const uniq = Array.from(new Set(usernames.map((x) => String(x || '').trim()).filter(Boolean)))
        if (uniq.length === 0) return { success: true, map: {} }
        const inList = uniq.map((u) => `'${u.replace(/'/g, "''")}'`).join(',')
        const sql = `SELECT * FROM contact WHERE username IN (${inList})`
        const q = await this.execQuery('contact', null, sql)
        if (!q.success) return { success: false, error: q.error || '获取昵称失败' }
        const map: Record<string, string> = {}
        for (const row of (q.rows || []) as Array<Record<string, any>>) {
          const username = this.pickFirstStringField(row, ['username', 'user_name', 'userName'])
          if (!username) continue
          const display = this.pickFirstStringField(row, [
            'remark', 'Remark',
            'nick_name', 'nickName', 'nickname', 'NickName',
            'alias', 'Alias'
          ]) || username
          map[username] = display
        }
        // 保证每个请求用户名至少有回退值
        for (const u of uniq) {
          if (!map[u]) map[u] = u
        }
        return { success: true, map }
      }

      // 让出控制权，避免阻塞事件循环
      await new Promise(resolve => setImmediate(resolve))

      const outPtr = [null as any]
      const result = this.wcdbGetDisplayNames(this.handle, JSON.stringify(usernames), outPtr)

      //数据服务调用后再次让出控制权
      await new Promise(resolve => setImmediate(resolve))

      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取昵称失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析昵称失败' }
      const map = JSON.parse(jsonStr)
      return { success: true, map }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getAvatarUrls(usernames: string[]): Promise<{ success: boolean; map?: Record<string, string>; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (usernames.length === 0) return { success: true, map: {} }
    try {
      const now = Date.now()
      const resultMap: Record<string, string> = {}
      const toFetch: string[] = []
      const seen = new Set<string>()

      for (const username of usernames) {
        if (!username || seen.has(username)) continue
        seen.add(username)
        const cached = this.avatarUrlCache.get(username)
        // 只使用有效的缓存(URL不为空)
        if (cached && cached.url && cached.url.trim() && now - cached.updatedAt < this.avatarCacheTtlMs) {
          resultMap[username] = cached.url
          continue
        }
        toFetch.push(username)
      }

      if (toFetch.length === 0) {
        return { success: true, map: resultMap }
      }

      if (process.platform === 'darwin') {
        const inList = toFetch.map((u) => `'${u.replace(/'/g, "''")}'`).join(',')
        const sql = `SELECT * FROM contact WHERE username IN (${inList})`
        const q = await this.execQuery('contact', null, sql)
        if (!q.success) {
          if (Object.keys(resultMap).length > 0) {
            return { success: true, map: resultMap, error: q.error || '获取头像失败' }
          }
          return { success: false, error: q.error || '获取头像失败' }
        }

        for (const row of (q.rows || []) as Array<Record<string, any>>) {
          const username = this.pickFirstStringField(row, ['username', 'user_name', 'userName'])
          if (!username) continue
          const url = this.pickFirstStringField(row, [
            'big_head_img_url', 'bigHeadImgUrl', 'bigHeadUrl', 'big_head_url',
            'small_head_img_url', 'smallHeadImgUrl', 'smallHeadUrl', 'small_head_url',
            'head_img_url', 'headImgUrl',
            'avatar_url', 'avatarUrl'
          ])
          if (url) {
            resultMap[username] = url
            this.avatarUrlCache.set(username, { url, updatedAt: now })
          }
        }
        return { success: true, map: resultMap }
      }

      // 让出控制权，避免阻塞事件循环
      const handle = this.handle
      await new Promise(resolve => setImmediate(resolve))

      // await 后 handle 可能已被关闭，需重新检查
      if (handle === null || this.handle !== handle) {
        if (Object.keys(resultMap).length > 0) {
          return { success: true, map: resultMap, error: '连接已断开' }
        }
        return { success: false, error: '连接已断开' }
      }

      const outPtr = [null as any]
      const result = this.wcdbGetAvatarUrls(handle, JSON.stringify(toFetch), outPtr)

      //数据服务调用后再次让出控制权
      await new Promise(resolve => setImmediate(resolve))

      if (result !== 0 || !outPtr[0]) {
        if (Object.keys(resultMap).length > 0) {
          return { success: true, map: resultMap, error: `获取头像失败: ${result}` }
        }
        return { success: false, error: `获取头像失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) {
        return { success: false, error: '解析头像失败' }
      }
      const map = JSON.parse(jsonStr) as Record<string, string>
      for (const username of toFetch) {
        const url = map[username]
        if (url && url.trim()) {
          resultMap[username] = url
          // 只缓存有效的URL
          this.avatarUrlCache.set(username, { url, updatedAt: now })
        }
        // 不缓存空URL,下次可以重新尝试
      }
      return { success: true, map: resultMap }
    } catch (e) {
      console.error('[wcdbCore] getAvatarUrls 异常:', e)
      return { success: false, error: String(e) }
    }
  }
}

/** 跨层调用声明（由 WcdbMedia / WcdbCompat 提供）。 */
export interface WcdbQuery {
  cloudStop(...args: any[]): any
  openMessageCursor(...args: any[]): any
  fetchMessageBatch(...args: any[]): any
  closeMessageCursor(...args: any[]): any
}
