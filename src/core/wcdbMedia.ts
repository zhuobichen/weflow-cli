/**
 * WCDB 媒体/资料层（WP4：从 wcdbCore.ts 拆出）：联系人、群、媒体流、头像、硬链接与游标。
 */
import { join, dirname, basename } from 'path'
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { createRequire } from 'module'
import * as fzstd from 'fzstd'
import { expandHomePath } from '../utils/pathUtils.js'

const require = createRequire(import.meta.url)

import { WcdbQuery } from './wcdbQuery.js'

/** 联系人/群资料、媒体流、头像、硬链接与消息游标。 */
export class WcdbMedia extends WcdbQuery {
  async getGroupMemberCount(chatroomId: string): Promise<{ success: boolean; count?: number; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outCount = [0]
      const result = this.wcdbGetGroupMemberCount(this.handle, chatroomId, outCount)
      if (result !== 0) {
        return { success: false, error: `获取群成员数量失败: ${result}` }
      }
      return { success: true, count: outCount[0] }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getGroupMemberCounts(chatroomIds: string[]): Promise<{ success: boolean; map?: Record<string, number>; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (chatroomIds.length === 0) return { success: true, map: {} }
    if (!this.wcdbGetGroupMemberCounts) {
      const map: Record<string, number> = {}
      for (const chatroomId of chatroomIds) {
        const result = await this.getGroupMemberCount(chatroomId)
        if (result.success && typeof result.count === 'number') {
          map[chatroomId] = result.count
        }
      }
      return { success: true, map }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetGroupMemberCounts(this.handle, JSON.stringify(chatroomIds), outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取群成员数量失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析群成员数量失败' }
      const map = JSON.parse(jsonStr)
      return { success: true, map }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getGroupMembers(chatroomId: string): Promise<{ success: boolean; members?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetGroupMembers(this.handle, chatroomId, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取群成员失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析群成员失败' }
      const members = JSON.parse(jsonStr)
      return { success: true, members }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getGroupNicknames(chatroomId: string): Promise<{ success: boolean; nicknames?: Record<string, string>; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetGroupNicknames) {
      return { success: false, error: '当前数据服务版本不支持获取群昵称接口' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetGroupNicknames(this.handle, chatroomId, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取群昵称失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析群昵称失败' }
      const nicknames = JSON.parse(jsonStr)
      return { success: true, nicknames }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageTables(sessionId: string): Promise<{ success: boolean; tables?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessageTables(this.handle, sessionId, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取消息表失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息表失败' }
      const tables = JSON.parse(jsonStr)
      return { success: true, tables }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageDates(sessionId: string): Promise<{ success: boolean; dates?: string[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      if (!this.wcdbGetMessageDates) {
        return { success: false, error: 'DLL 不支持 getMessageDates' }
      }
      const outPtr = [null as any]
      const result = this.wcdbGetMessageDates(this.handle, sessionId, outPtr)
      if (result !== 0 || !outPtr[0]) {
        // 空结果也可能是正常的（无消息）
        return { success: true, dates: [] }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析日期列表失败' }
      const dates = JSON.parse(jsonStr)
      return { success: true, dates }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageTableStats(sessionId: string): Promise<{ success: boolean; tables?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessageTableStats(this.handle, sessionId, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取表统计失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析表统计失败' }
      const tables = JSON.parse(jsonStr)
      return { success: true, tables }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageMeta(dbPath: string, tableName: string, limit: number, offset: number): Promise<{ success: boolean; rows?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessageMeta(this.handle, dbPath, tableName, limit, offset, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取消息元数据失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息元数据失败' }
      const rows = JSON.parse(jsonStr)
      return { success: true, rows }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getContact(username: string): Promise<{ success: boolean; contact?: any; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      if (process.platform === 'darwin') {
        const safe = String(username || '').replace(/'/g, "''")
        const sql = `SELECT * FROM contact WHERE username='${safe}' LIMIT 1`
        const q = await this.execQuery('contact', null, sql)
        if (!q.success) {
          return { success: false, error: q.error || '获取联系人失败' }
        }
        const row = Array.isArray(q.rows) && q.rows.length > 0 ? q.rows[0] : null
        if (!row) {
          return { success: false, error: `联系人不存在: ${username}` }
        }
        return { success: true, contact: row }
      }

      const outPtr = [null as any]
      const result = this.wcdbGetContact(this.handle, username, outPtr)
      if (result !== 0 || !outPtr[0]) {
        this.writeLog(`[diag:getContact] primary api failed username=${username} code=${result} outPtr=${outPtr[0] ? 'set' : 'null'}`, true)
        await this.dumpDbStatus('getContact-primary-fail')
        await this.printLogs(true)

        // Fallback: 直接查询 contact 表，便于区分是接口失败还是 contact 库本身不可读。
        const safe = String(username || '').replace(/'/g, "''")
        const fallbackSql = `SELECT * FROM contact WHERE username='${safe}' LIMIT 1`
        const fallback = await this.execQuery('contact', null, fallbackSql)
        if (fallback.success) {
          const row = Array.isArray(fallback.rows) ? fallback.rows[0] : null
          if (row) {
            this.writeLog(`[diag:getContact] fallback sql hit username=${username}`, true)
            return { success: true, contact: row }
          }
          this.writeLog(`[diag:getContact] fallback sql no row username=${username}`, true)
          return { success: false, error: `联系人不存在: ${username}` }
        }
        this.writeLog(`[diag:getContact] fallback sql failed username=${username} err=${fallback.error || 'unknown'}`, true)
        return { success: false, error: `获取联系人失败: ${result}; fallback=${fallback.error || 'unknown'}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析联系人失败' }
      const contact = JSON.parse(jsonStr)
      return { success: true, contact }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getContactStatus(usernames: string[]): Promise<{ success: boolean; map?: Record<string, { isFolded: boolean; isMuted: boolean }>; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetContactStatus) {
      return { success: false, error: '接口未就绪' }
    }
    try {
      const outPtr = [null as any]
      const code = this.wcdbGetContactStatus(this.handle, JSON.stringify(usernames || []), outPtr)
      if (code !== 0 || !outPtr[0]) {
        return { success: false, error: `获取会话状态失败: ${code}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析会话状态失败' }

      const rawMap = JSON.parse(jsonStr) || {}
      const map: Record<string, { isFolded: boolean; isMuted: boolean }> = {}
      for (const username of usernames || []) {
        const state = rawMap[username] || {}
        map[username] = {
          isFolded: Boolean(state.isFolded),
          isMuted: Boolean(state.isMuted)
        }
      }
      return { success: true, map }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageTableColumns(dbPath: string, tableName: string): Promise<{ success: boolean; columns?: string[]; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetMessageTableColumns) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessageTableColumns(this.handle, dbPath, tableName, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取消息表列失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息表列失败' }
      const columns = JSON.parse(jsonStr)
      return { success: true, columns: Array.isArray(columns) ? columns.map((c: any) => String(c || '')) : [] }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async listTables(kind: string, dbPath: string = ''): Promise<{ success: boolean; tables?: string[]; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbListTables) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbListTables(this.handle, kind, dbPath || '', outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取表列表失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析表列表失败' }
      const tables = JSON.parse(jsonStr)
      return { success: true, tables: Array.isArray(tables) ? tables.map((c: any) => String(c || '')).filter(Boolean) : [] }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getTableSchema(kind: string, dbPath: string, tableName: string): Promise<{ success: boolean; schema?: string; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetTableSchema) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetTableSchema(this.handle, kind, dbPath || '', tableName, outPtr)
      const jsonStr = outPtr[0] ? this.decodeJsonPtr(outPtr[0]) : ''
      const data = jsonStr ? JSON.parse(jsonStr) : {}
      if (result !== 0 || data?.success === false) return { success: false, error: data?.error || `获取表结构失败: ${result}` }
      return { success: true, schema: String(data?.schema || '') }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async exportTableSnapshot(kind: string, dbPath: string, tableName: string, outputPath: string): Promise<{ success: boolean; rows?: number; columns?: number; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbExportTableSnapshot) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbExportTableSnapshot(this.handle, kind, dbPath || '', tableName, outputPath, outPtr)
      const jsonStr = outPtr[0] ? this.decodeJsonPtr(outPtr[0]) : ''
      const data = jsonStr ? JSON.parse(jsonStr) : {}
      if (result !== 0 || data?.success === false) return { success: false, error: data?.error || `导出表快照失败: ${result}` }
      return { success: true, rows: Number(data?.rows || 0), columns: Number(data?.columns || 0) }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async importTableSnapshot(kind: string, dbPath: string, tableName: string, inputPath: string): Promise<{ success: boolean; rows?: number; inserted?: number; ignored?: number; malformed?: number; columns?: number; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbImportTableSnapshot) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbImportTableSnapshot(this.handle, kind, dbPath || '', tableName, inputPath, outPtr)
      const jsonStr = outPtr[0] ? this.decodeJsonPtr(outPtr[0]) : ''
      const data = jsonStr ? JSON.parse(jsonStr) : {}
      if (result !== 0 || data?.success === false) return { success: false, error: data?.error || `导入表快照失败: ${result}` }
      return {
        success: true,
        rows: Number(data?.rows || 0),
        inserted: Number(data?.inserted || 0),
        ignored: Number(data?.ignored || 0),
        malformed: Number(data?.malformed || 0),
        columns: Number(data?.columns || 0)
      }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async importTableSnapshotWithSchema(kind: string, dbPath: string, tableName: string, inputPath: string, createTableSql: string): Promise<{ success: boolean; rows?: number; inserted?: number; ignored?: number; malformed?: number; columns?: number; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbImportTableSnapshotWithSchema) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbImportTableSnapshotWithSchema(this.handle, kind, dbPath || '', tableName, inputPath, createTableSql || '', outPtr)
      const jsonStr = outPtr[0] ? this.decodeJsonPtr(outPtr[0]) : ''
      const data = jsonStr ? JSON.parse(jsonStr) : {}
      if (result !== 0 || data?.success === false) return { success: false, error: data?.error || `导入表快照失败: ${result}` }
      return {
        success: true,
        rows: Number(data?.rows || 0),
        inserted: Number(data?.inserted || 0),
        ignored: Number(data?.ignored || 0),
        malformed: Number(data?.malformed || 0),
        columns: Number(data?.columns || 0)
      }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMessageTableTimeRange(dbPath: string, tableName: string): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetMessageTableTimeRange) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessageTableTimeRange(this.handle, dbPath, tableName, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取消息表时间范围失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息表时间范围失败' }
      const data = JSON.parse(jsonStr) || {}
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getContactTypeCounts(): Promise<{ success: boolean; counts?: { private: number; group: number; official: number; former_friend: number }; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    const runFallback = async (reason: string) => {
      const contactsResult = await this.getContactsCompact()
      if (!contactsResult.success || !Array.isArray(contactsResult.contacts)) {
        return { success: false, error: `获取联系人分类统计失败: ${reason}; fallback=${contactsResult.error || 'unknown'}` }
      }
      const counts = this.deriveContactTypeCounts(contactsResult.contacts as Array<Record<string, any>>)
      this.writeLog(`[diag:getContactTypeCounts] fallback reason=${reason} private=${counts.private} group=${counts.group} official=${counts.official} former_friend=${counts.former_friend}`, true)
      return { success: true, counts }
    }

    if (!this.wcdbGetContactTypeCounts) return await runFallback('api_missing')
    try {
      const outPtr = [null as any]
      const code = this.wcdbGetContactTypeCounts(this.handle, outPtr)
      if (code !== 0 || !outPtr[0]) return await runFallback(`code=${code}`)
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return await runFallback('decode_empty')
      const raw = JSON.parse(jsonStr) || {}
      return {
        success: true,
        counts: {
          private: Number(raw.private || 0),
          group: Number(raw.group || 0),
          official: Number(raw.official || 0),
          former_friend: Number(raw.former_friend || 0)
        }
      }
    } catch (e) {
      return await runFallback(`exception=${String(e)}`)
    }
  }

  async getContactsCompact(usernames: string[] = []): Promise<{ success: boolean; contacts?: any[]; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    const runFallback = async (reason: string) => {
      const fallback = await this.execQuery('contact', null, this.buildContactSelectSql(usernames))
      if (!fallback.success) {
        return { success: false, error: `获取联系人列表失败: ${reason}; fallback=${fallback.error || 'unknown'}` }
      }
      const rows = Array.isArray(fallback.rows) ? fallback.rows : []
      this.writeLog(`[diag:getContactsCompact] fallback reason=${reason} usernames=${Array.isArray(usernames) ? usernames.length : 0} rows=${rows.length}`, true)
      return { success: true, contacts: rows }
    }

    if (!this.wcdbGetContactsCompact) return await runFallback('api_missing')
    try {
      const outPtr = [null as any]
      const payload = Array.isArray(usernames) && usernames.length > 0 ? JSON.stringify(usernames) : null
      const code = this.wcdbGetContactsCompact(this.handle, payload, outPtr)
      if (code !== 0 || !outPtr[0]) return await runFallback(`code=${code}`)
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return await runFallback('decode_empty')
      const contacts = JSON.parse(jsonStr)
      return { success: true, contacts: Array.isArray(contacts) ? contacts : [] }
    } catch (e) {
      return await runFallback(`exception=${String(e)}`)
    }
  }

  async getContactAliasMap(usernames: string[]): Promise<{ success: boolean; map?: Record<string, string>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetContactAliasMap) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const code = this.wcdbGetContactAliasMap(this.handle, JSON.stringify(usernames || []), outPtr)
      if (code !== 0 || !outPtr[0]) return { success: false, error: `获取联系人 alias 失败: ${code}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析联系人 alias 失败' }
      const map = JSON.parse(jsonStr)
      return { success: true, map }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getContactFriendFlags(usernames: string[]): Promise<{ success: boolean; map?: Record<string, boolean>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetContactFriendFlags) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const code = this.wcdbGetContactFriendFlags(this.handle, JSON.stringify(usernames || []), outPtr)
      if (code !== 0 || !outPtr[0]) return { success: false, error: `获取联系人好友标记失败: ${code}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析联系人好友标记失败' }
      const map = JSON.parse(jsonStr)
      return { success: true, map }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getChatRoomExtBuffer(chatroomId: string): Promise<{ success: boolean; extBuffer?: string; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetChatRoomExtBuffer) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const code = this.wcdbGetChatRoomExtBuffer(this.handle, chatroomId, outPtr)
      if (code !== 0 || !outPtr[0]) return { success: false, error: `获取群聊 ext_buffer 失败: ${code}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析群聊 ext_buffer 失败' }
      const data = JSON.parse(jsonStr) || {}
      const extBuffer = String(data.ext_buffer || '').trim()
      return { success: true, extBuffer: extBuffer || undefined }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getAggregateStats(sessionIds: string[], beginTimestamp: number = 0, endTimestamp: number = 0): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const normalizedBegin = this.normalizeTimestamp(beginTimestamp)
      let normalizedEnd = this.normalizeTimestamp(endTimestamp)
      if (normalizedEnd <= 0) {
        normalizedEnd = this.normalizeTimestamp(Date.now())
      }
      if (normalizedBegin > 0 && normalizedEnd < normalizedBegin) {
        normalizedEnd = normalizedBegin
      }

      const callAggregate = (ids: string[]) => {
        const idsAreNumeric = ids.length > 0 && ids.every((id) => /^\d+$/.test(id))
        const payloadIds = idsAreNumeric ? ids.map((id) => Number(id)) : ids

        const outPtr = [null as any]
        const result = this.wcdbGetAggregateStats(this.handle, JSON.stringify(payloadIds), normalizedBegin, normalizedEnd, outPtr)

        if (result !== 0 || !outPtr[0]) {
          return { success: false, error: `获取聚合统计失败: ${result}` }
        }
        const jsonStr = this.decodeJsonPtr(outPtr[0])
        if (!jsonStr) {
          return { success: false, error: '解析聚合统计失败' }
        }

        const data = JSON.parse(jsonStr)
        return { success: true, data }
      }

      let result = callAggregate(sessionIds)
      if (result.success && result.data && result.data.total === 0 && result.data.idMap) {
        const idMap = result.data.idMap as Record<string, string>
        const reverseMap: Record<string, string> = {}
        for (const [id, name] of Object.entries(idMap)) {
          if (!name) continue
          reverseMap[name] = id
        }
        const numericIds = sessionIds
          .map((id) => reverseMap[id])
          .filter((id) => typeof id === 'string' && /^\d+$/.test(id))
        if (numericIds.length > 0) {
          const retry = callAggregate(numericIds)
          if (retry.success && retry.data) {
            result = retry
          }
        }
      }

      return result
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getAvailableYears(sessionIds: string[]): Promise<{ success: boolean; data?: number[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetAvailableYears) {
      return { success: false, error: '未支持获取年度列表' }
    }
    if (sessionIds.length === 0) return { success: true, data: [] }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetAvailableYears(this.handle, JSON.stringify(sessionIds), outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取年度列表失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析年度列表失败' }
      const data = JSON.parse(jsonStr)
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getAnnualReportStats(sessionIds: string[], beginTimestamp: number = 0, endTimestamp: number = 0): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetAnnualReportStats) {
      return this.getAggregateStats(sessionIds, beginTimestamp, endTimestamp)
    }
    try {
      const { begin, end } = this.normalizeRange(beginTimestamp, endTimestamp)
      const outPtr = [null as any]
      const result = this.wcdbGetAnnualReportStats(this.handle, JSON.stringify(sessionIds), begin, end, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取年度统计失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析年度统计失败' }
      const data = JSON.parse(jsonStr)
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getAnnualReportExtras(
    sessionIds: string[],
    beginTimestamp: number = 0,
    endTimestamp: number = 0,
    peakDayBegin: number = 0,
    peakDayEnd: number = 0
  ): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetAnnualReportExtras) {
      return { success: false, error: '未支持年度扩展统计' }
    }
    if (sessionIds.length === 0) return { success: true, data: {} }
    try {
      const { begin, end } = this.normalizeRange(beginTimestamp, endTimestamp)
      const outPtr = [null as any]
      const result = this.wcdbGetAnnualReportExtras(
        this.handle,
        JSON.stringify(sessionIds),
        begin,
        end,
        this.normalizeTimestamp(peakDayBegin),
        this.normalizeTimestamp(peakDayEnd),
        outPtr
      )
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取年度扩展统计失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析年度扩展统计失败' }
      const data = JSON.parse(jsonStr)
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getGroupStats(chatroomId: string, beginTimestamp: number = 0, endTimestamp: number = 0): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetGroupStats) {
      return this.getAggregateStats([chatroomId], beginTimestamp, endTimestamp)
    }
    try {
      const { begin, end } = this.normalizeRange(beginTimestamp, endTimestamp)
      const outPtr = [null as any]
      const result = this.wcdbGetGroupStats(this.handle, chatroomId, begin, end, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取群聊统计失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析群聊统计失败' }
      const data = JSON.parse(jsonStr)
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMyFootprintStats(options: {
    beginTimestamp?: number
    endTimestamp?: number
    myWxid?: string
    privateSessionIds?: string[]
    groupSessionIds?: string[]
    mentionLimit?: number
    privateLimit?: number
    mentionMode?: 'text_at_me' | string
  }): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetMyFootprintStats) {
      return { success: false, error: '接口未就绪' }
    }

    try {
      const normalizedPrivateSessions = Array.from(new Set(
        (options?.privateSessionIds || [])
          .map((value) => String(value || '').trim())
          .filter(Boolean)
      ))
      const normalizedGroupSessions = Array.from(new Set(
        (options?.groupSessionIds || [])
          .map((value) => String(value || '').trim())
          .filter(Boolean)
      ))
      const mentionLimitRaw = Number(options?.mentionLimit ?? 0)
      const privateLimitRaw = Number(options?.privateLimit ?? 0)
      const mentionLimit = Number.isFinite(mentionLimitRaw) && mentionLimitRaw >= 0 ? Math.floor(mentionLimitRaw) : 0
      const privateLimit = Number.isFinite(privateLimitRaw) && privateLimitRaw >= 0 ? Math.floor(privateLimitRaw) : 0

      const payload = JSON.stringify({
        begin: this.normalizeTimestamp(options?.beginTimestamp || 0),
        end: this.normalizeTimestamp(options?.endTimestamp || 0),
        my_wxid: String(options?.myWxid || '').trim(),
        private_session_ids: normalizedPrivateSessions,
        group_session_ids: normalizedGroupSessions,
        mention_limit: mentionLimit,
        private_limit: privateLimit,
        mention_mode: options?.mentionMode || 'text_at_me'
      })

      const outPtr = [null as any]
      const result = this.wcdbGetMyFootprintStats(this.handle, payload, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取我的足迹统计失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) {
        return { success: false, error: '解析我的足迹统计失败' }
      }
      return { success: true, data: JSON.parse(jsonStr) || {} }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  /**
   * 强制重新打开账号连接（绕过路径缓存），用于微信重装后消息数据库刷新失败时的自动恢复。
   * 返回重新打开是否成功。
   */
  async forceReopen(): Promise<boolean> {
    if (!this.currentPath || !this.currentKey || !this.currentWxid) return false
    const path = this.currentPath
    const key = this.currentKey
    const wxid = this.currentWxid
    this.writeLog('forceReopen: clearing cached handle and reopening...', true)
    // 清空缓存状态，让 open() 真正重新打开
    try { this.wcdbShutdown() } catch { }
    this.handle = null
    this.currentPath = null
    this.currentKey = null
    this.currentWxid = null
    this.currentDbStoragePath = null
    this.initialized = false
    return this.open(path, key, wxid)
  }

  shouldRetryCursorAfterNoDb(): boolean {
    const now = Date.now()
    if (now - this.lastCursorForceReopenAt < this.cursorForceReopenCooldownMs) {
      return false
    }
    this.lastCursorForceReopenAt = now
    return true
  }

  async openMessageCursor(sessionId: string, batchSize: number, ascending: boolean, beginTimestamp: number, endTimestamp: number): Promise<{ success: boolean; cursor?: number; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outCursor = [0]
      let result = this.wcdbOpenMessageCursor(
        this.handle,
        sessionId,
        batchSize,
        ascending ? 1 : 0,
        beginTimestamp,
        endTimestamp,
        outCursor
      )
      // result=-3 表示 WCDB_STATUS_NO_MESSAGE_DB：消息数据库缓存为空（常见于微信重装后）
      // 自动强制重连并重试一次
      if (result === -3 && outCursor[0] <= 0 && this.shouldRetryCursorAfterNoDb()) {
        this.writeLog('openMessageCursor: result=-3 (no message db), attempting forceReopen...', true)
        const reopened = await this.forceReopen()
        if (reopened && this.handle !== null) {
          outCursor[0] = 0
          result = this.wcdbOpenMessageCursor(
            this.handle,
            sessionId,
            batchSize,
            ascending ? 1 : 0,
            beginTimestamp,
            endTimestamp,
            outCursor
          )
          this.writeLog(`openMessageCursor retry after forceReopen: result=${result} cursor=${outCursor[0]}`, true)
        } else {
          this.writeLog('openMessageCursor forceReopen failed, giving up', true)
        }
      }
      if (result !== 0 || outCursor[0] <= 0) {
        if (result !== -3) {
          await this.printLogs(true)
          this.writeLog(
            `openMessageCursor failed: sessionId=${sessionId} batchSize=${batchSize} ascending=${ascending ? 1 : 0} begin=${beginTimestamp} end=${endTimestamp} result=${result} cursor=${outCursor[0]}`,
            true
          )
        }
        const hint = result === -3
          ? `创建游标失败: ${result}（消息数据库未找到）。如果你最近重装过微信，请尝试重新指定数据目录后重试`
          : result === -7
            ? 'message schema mismatch：当前账号消息表结构与程序要求不一致'
            : `创建游标失败: ${result}，请查看日志`
        return { success: false, error: hint }
      }
      return { success: true, cursor: outCursor[0] }
    } catch (e) {
      await this.printLogs(true)
      this.writeLog(`openMessageCursor exception: ${String(e)}`, true)
      return { success: false, error: '创建游标异常，请查看日志' }
    }
  }

  async openMessageCursorLite(sessionId: string, batchSize: number, ascending: boolean, beginTimestamp: number, endTimestamp: number): Promise<{ success: boolean; cursor?: number; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbOpenMessageCursorLite) {
      return this.openMessageCursor(sessionId, batchSize, ascending, beginTimestamp, endTimestamp)
    }
    try {
      const outCursor = [0]
      let result = this.wcdbOpenMessageCursorLite(
        this.handle,
        sessionId,
        batchSize,
        ascending ? 1 : 0,
        beginTimestamp,
        endTimestamp,
        outCursor
      )

      // result=-3 表示 WCDB_STATUS_NO_MESSAGE_DB：消息数据库缓存为空
      // 自动强制重连并重试一次
      if (result === -3 && outCursor[0] <= 0 && this.shouldRetryCursorAfterNoDb()) {
        this.writeLog('openMessageCursorLite: result=-3 (no message db), attempting forceReopen...', true)
        const reopened = await this.forceReopen()
        if (reopened && this.handle !== null) {
          outCursor[0] = 0
          result = this.wcdbOpenMessageCursorLite(
            this.handle,
            sessionId,
            batchSize,
            ascending ? 1 : 0,
            beginTimestamp,
            endTimestamp,
            outCursor
          )
          this.writeLog(`openMessageCursorLite retry after forceReopen: result=${result} cursor=${outCursor[0]}`, true)
        } else {
          this.writeLog('openMessageCursorLite forceReopen failed, giving up', true)
        }
      }

      if (result !== 0 || outCursor[0] <= 0) {
        if (result !== -3) {
          await this.printLogs(true)
          this.writeLog(
            `openMessageCursorLite failed: sessionId=${sessionId} batchSize=${batchSize} ascending=${ascending ? 1 : 0} begin=${beginTimestamp} end=${endTimestamp} result=${result} cursor=${outCursor[0]}`,
            true
          )
        }
        if (result === -7) {
          return { success: false, error: 'message schema mismatch：当前账号消息表结构与程序要求不一致' }
        }
        return { success: false, error: `创建游标失败: ${result}，请查看日志` }
      }
      return { success: true, cursor: outCursor[0] }
    } catch (e) {
      await this.printLogs(true)
      this.writeLog(`openMessageCursorLite exception: ${String(e)}`, true)
      return { success: false, error: '创建游标异常，请查看日志' }
    }
  }

  async fetchMessageBatch(cursor: number): Promise<{ success: boolean; rows?: any[]; hasMore?: boolean; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outPtr = [null as any]
      const outHasMore = [0]
      const result = this.wcdbFetchMessageBatch(this.handle, cursor, outPtr, outHasMore)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取批次失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析批次失败' }
      const rows = this.parseMessageJson(jsonStr)
      return { success: true, rows, hasMore: outHasMore[0] === 1 }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async closeMessageCursor(cursor: number): Promise<{ success: boolean; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const result = this.wcdbCloseMessageCursor(this.handle, cursor)
      if (result !== 0) {
        return { success: false, error: `关闭游标失败: ${result}` }
      }
      return { success: true }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getLogs(): Promise<{ success: boolean; logs?: string[]; error?: string }> {
    if (!this.lib) return { success: false, error: 'DLL 未加载' }
    if (!this.wcdbGetLogs) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetLogs(outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取日志失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析日志失败' }
      return { success: true, logs: JSON.parse(jsonStr) }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async execQuery(kind: string, path: string | null, sql: string, params: any[] = []): Promise<{ success: boolean; rows?: any[]; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (params && params.length > 0) {
      return { success: false, error: 'PARAMETER_BINDING_UNSUPPORTED' }
    }
    const startedAt = Date.now()
    try {
      if (!this.wcdbExecQuery) return { success: false, error: '接口未就绪' }
      const fallbackFlag = /fallback|diag|diagnostic/i.test(String(sql || ''))
      this.writeLog(`[audit:execQuery] kind=${kind} path=${path || ''} sql_len=${String(sql || '').length} fallback=${fallbackFlag ? 1 : 0}`)

      const normalizedKind = String(kind || '').toLowerCase()
      const isContactQuery = normalizedKind === 'contact' || /\bfrom\s+contact\b/i.test(String(sql))
      let effectivePath = path || ''
      if (normalizedKind === 'contact' && !effectivePath) {
        const resolvedContactDb = this.resolveContactDbPath()
        if (resolvedContactDb) {
          effectivePath = resolvedContactDb
          this.writeLog(`[diag:execQuery] contact path override -> ${effectivePath}`, true)
        } else {
          this.writeLog('[diag:execQuery] contact path override miss: Contact/contact.db not found', true)
        }
      }

      const outPtr = [null as any]
      const result = this.wcdbExecQuery(this.handle, kind, effectivePath, sql, outPtr)
      if (result !== 0 || !outPtr[0]) {
        if (isContactQuery) {
          this.writeLog(`[diag:execQuery] contact query failed code=${result} kind=${kind} path=${effectivePath} sql="${this.formatSqlForLog(sql)}"`, true)
          await this.dumpDbStatus('execQuery-contact-fail')
          await this.printLogs(true)
        }
        return { success: false, error: `执行查询失败: ${result}` }
      }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析查询结果失败' }
      const rows = JSON.parse(jsonStr)
      this.writeLog(`[audit:execQuery] done kind=${kind} cost_ms=${Date.now() - startedAt} rows=${Array.isArray(rows) ? rows.length : -1}`)
      if (isContactQuery) {
        const count = Array.isArray(rows) ? rows.length : -1
        this.writeLog(`[diag:execQuery] contact query ok rows=${count} kind=${kind} path=${effectivePath} sql="${this.formatSqlForLog(sql)}"`, true)
      }
      return { success: true, rows }
    } catch (e) {
      this.writeLog(`[audit:execQuery] fail kind=${kind} cost_ms=${Date.now() - startedAt} err=${String(e)}`)
      const isContactQuery = String(kind).toLowerCase() === 'contact' || /\bfrom\s+contact\b/i.test(String(sql))
      if (isContactQuery) {
        this.writeLog(`[diag:execQuery] contact query exception kind=${kind} path=${path || ''} sql="${this.formatSqlForLog(sql)}" err=${String(e)}`, true)
        await this.dumpDbStatus('execQuery-contact-exception')
      }
      return { success: false, error: String(e) }
    }
  }

  async getEmoticonCdnUrl(dbPath: string, md5: string): Promise<{ success: boolean; url?: string; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetEmoticonCdnUrl(this.handle, dbPath, md5, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取表情 URL 失败: ${result}` }
      }
      const urlStr = this.decodeJsonPtr(outPtr[0])
      if (urlStr === null) return { success: false, error: '解析表情 URL 失败' }
      return { success: true, url: urlStr || undefined }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getEmoticonCaption(dbPath: string, md5: string): Promise<{ success: boolean; caption?: string; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetEmoticonCaption) {
      return { success: false, error: '接口未就绪: wcdb_get_emoticon_caption' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetEmoticonCaption(this.handle, dbPath || '', md5, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取表情释义失败: ${result}` }
      }
      const captionStr = this.decodeJsonPtr(outPtr[0])
      if (captionStr === null) return { success: false, error: '解析表情释义失败' }
      return { success: true, caption: captionStr || undefined }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getEmoticonCaptionStrict(md5: string): Promise<{ success: boolean; caption?: string; error?: string }> {
    if (!this.ensureReady()) {
      return { success: false, error: 'WCDB 未连接' }
    }
    if (!this.wcdbGetEmoticonCaptionStrict) {
      return { success: false, error: '接口未就绪: wcdb_get_emoticon_caption_strict' }
    }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetEmoticonCaptionStrict(this.handle, md5, outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取表情释义失败(strict): ${result}` }
      }
      const captionStr = this.decodeJsonPtr(outPtr[0])
      if (captionStr === null) return { success: false, error: '解析表情释义失败(strict)' }
      return { success: true, caption: captionStr || undefined }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async listMessageDbs(): Promise<{ success: boolean; data?: string[]; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbListMessageDbs(this.handle, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取消息库列表失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息库列表失败' }
      const data = JSON.parse(jsonStr)
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async listMediaDbs(): Promise<{ success: boolean; data?: string[]; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbListMediaDbs(this.handle, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取媒体库列表失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析媒体库列表失败' }
      const data = JSON.parse(jsonStr)
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  } async getMessageById(sessionId: string, localId: number): Promise<{ success: boolean; message?: any; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMessageById(this.handle, sessionId, localId, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `查询消息失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析消息失败' }
      const message = this.parseMessageJson(jsonStr)
      // 处理 wcdb_get_message_by_id 返回空对象的情况
      if (Object.keys(message).length === 0) return { success: false, error: '未找到消息' }
      return { success: true, message }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getVoiceData(sessionId: string, createTime: number, candidates: string[], localId: number = 0, svrId: string | number = 0): Promise<{ success: boolean; hex?: string; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetVoiceData) return { success: false, error: '当前数据服务版本不支持获取语音数据' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetVoiceData(this.handle, sessionId, createTime, localId, BigInt(svrId || 0), JSON.stringify(candidates), outPtr)
      if (result !== 0 || !outPtr[0]) {
        return { success: false, error: `获取语音数据失败: ${result}` }
      }
      const hex = this.decodeJsonPtr(outPtr[0])
      if (hex === null) return { success: false, error: '解析语音数据失败' }
      return { success: true, hex: hex || undefined }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getVoiceDataBatch(
    requests: Array<{ session_id: string; create_time: number; local_id?: number; svr_id?: string | number; candidates?: string[] }>
  ): Promise<{ success: boolean; rows?: Array<{ index: number; hex?: string }>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetVoiceDataBatch) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const payload = JSON.stringify(Array.isArray(requests) ? requests : [])
      const result = this.wcdbGetVoiceDataBatch(this.handle, payload, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `批量获取语音数据失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析批量语音数据失败' }
      const rows = JSON.parse(jsonStr)
      const normalized = Array.isArray(rows) ? rows.map((row: any) => ({
        index: Number(row?.index ?? 0),
        hex: row?.hex ? String(row.hex) : undefined
      })) : []
      return { success: true, rows: normalized }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getMediaSchemaSummary(dbPath: string): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetMediaSchemaSummary) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetMediaSchemaSummary(this.handle, dbPath, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取媒体表结构摘要失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析媒体表结构摘要失败' }
      const data = JSON.parse(jsonStr) || {}
      return { success: true, data }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async getHeadImageBuffers(usernames: string[]): Promise<{ success: boolean; map?: Record<string, string>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbGetHeadImageBuffers) return { success: false, error: '接口未就绪' }
    try {
      const outPtr = [null as any]
      const result = this.wcdbGetHeadImageBuffers(this.handle, JSON.stringify(usernames || []), outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `获取头像二进制失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析头像二进制失败' }
      const map = JSON.parse(jsonStr) || {}
      return { success: true, map }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async resolveImageHardlink(md5: string, accountDir?: string): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbResolveImageHardlink) return { success: false, error: '接口未就绪' }
    try {
      const normalizedMd5 = String(md5 || '').trim().toLowerCase()
      const normalizedAccountDir = String(accountDir || '').trim()
      if (!normalizedMd5) return { success: false, error: 'md5 为空' }
      const cacheKey = this.makeHardlinkCacheKey(normalizedMd5, normalizedAccountDir)
      const cached = this.readHardlinkCache(this.imageHardlinkCache, cacheKey)
      if (cached) return cached

      const outPtr = [null as any]
      const result = this.wcdbResolveImageHardlink(this.handle, normalizedMd5, normalizedAccountDir || null, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `解析图片 hardlink 失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析图片 hardlink 响应失败' }
      const data = JSON.parse(jsonStr) || {}
      const finalResult = { success: true, data }
      this.writeHardlinkCache(this.imageHardlinkCache, cacheKey, finalResult)
      return finalResult
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async resolveVideoHardlinkMd5(md5: string, dbPath?: string): Promise<{ success: boolean; data?: any; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!this.wcdbResolveVideoHardlinkMd5) return { success: false, error: '接口未就绪' }
    try {
      const normalizedMd5 = String(md5 || '').trim().toLowerCase()
      const normalizedDbPath = String(dbPath || '').trim()
      if (!normalizedMd5) return { success: false, error: 'md5 为空' }
      const cacheKey = this.makeHardlinkCacheKey(normalizedMd5, normalizedDbPath)
      const cached = this.readHardlinkCache(this.videoHardlinkCache, cacheKey)
      if (cached) return cached

      const outPtr = [null as any]
      const result = this.wcdbResolveVideoHardlinkMd5(this.handle, normalizedMd5, normalizedDbPath || null, outPtr)
      if (result !== 0 || !outPtr[0]) return { success: false, error: `解析视频 hardlink 失败: ${result}` }
      const jsonStr = this.decodeJsonPtr(outPtr[0])
      if (!jsonStr) return { success: false, error: '解析视频 hardlink 响应失败' }
      const data = JSON.parse(jsonStr) || {}
      const finalResult = { success: true, data }
      this.writeHardlinkCache(this.videoHardlinkCache, cacheKey, finalResult)
      return finalResult
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async resolveImageHardlinkBatch(
    requests: Array<{ md5: string; accountDir?: string }>
  ): Promise<{ success: boolean; rows?: Array<{ index: number; md5: string; success: boolean; data?: any; error?: string }>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!Array.isArray(requests)) return { success: false, error: '参数错误: requests 必须是数组' }
    try {
      const normalizedRequests = requests.map((req) => ({
        md5: String(req?.md5 || '').trim().toLowerCase(),
        accountDir: String(req?.accountDir || '').trim()
      }))
      const rows: Array<{ index: number; md5: string; success: boolean; data?: any; error?: string }> = new Array(normalizedRequests.length)
      const unresolved: Array<{ index: number; md5: string; accountDir: string }> = []

      for (let i = 0; i < normalizedRequests.length; i += 1) {
        const req = normalizedRequests[i]
        if (!req.md5) {
          rows[i] = { index: i, md5: '', success: false, error: 'md5 为空' }
          continue
        }
        const cacheKey = this.makeHardlinkCacheKey(req.md5, req.accountDir)
        const cached = this.readHardlinkCache(this.imageHardlinkCache, cacheKey)
        if (cached) {
          rows[i] = {
            index: i,
            md5: req.md5,
            success: cached.success === true,
            data: cached.data,
            error: cached.error
          }
        } else {
          unresolved.push({ index: i, md5: req.md5, accountDir: req.accountDir })
        }
      }

      if (unresolved.length === 0) {
        return { success: true, rows }
      }

      if (this.wcdbResolveImageHardlinkBatch) {
        try {
          const outPtr = [null as any]
          const payload = JSON.stringify(unresolved.map((req) => ({
            md5: req.md5,
            account_dir: req.accountDir || undefined
          })))
          const result = this.wcdbResolveImageHardlinkBatch(this.handle, payload, outPtr)
          if (result === 0 && outPtr[0]) {
            const jsonStr = this.decodeJsonPtr(outPtr[0])
            if (jsonStr) {
              const nativeRows = JSON.parse(jsonStr)
              const mappedRows = Array.isArray(nativeRows) ? nativeRows.map((row: any, index: number) => {
                const rowIndexRaw = Number(row?.index)
                const rowIndex = Number.isFinite(rowIndexRaw) ? Math.floor(rowIndexRaw) : index
                const fallbackReq = rowIndex >= 0 && rowIndex < unresolved.length ? unresolved[rowIndex] : { md5: '', accountDir: '', index: -1 }
                const rowMd5 = String(row?.md5 || fallbackReq.md5 || '').trim().toLowerCase()
                const success = row?.success === true || row?.success === 1 || row?.success === '1'
                const data = row?.data && typeof row.data === 'object' ? row.data : {}
                const error = row?.error ? String(row.error) : undefined
                if (success && rowMd5) {
                  const cacheKey = this.makeHardlinkCacheKey(rowMd5, fallbackReq.accountDir)
                  this.writeHardlinkCache(this.imageHardlinkCache, cacheKey, { success: true, data })
                }
                return {
                  index: rowIndex,
                  md5: rowMd5,
                  success,
                  data,
                  error
                }
              }) : []
              for (const row of mappedRows) {
                const fallbackReq = row.index >= 0 && row.index < unresolved.length ? unresolved[row.index] : null
                if (!fallbackReq) continue
                rows[fallbackReq.index] = {
                  index: fallbackReq.index,
                  md5: row.md5 || fallbackReq.md5,
                  success: row.success,
                  data: row.data,
                  error: row.error
                }
              }
            }
          }
        } catch {
          // 回退到单条循环实现
        }
      }

      for (const req of unresolved) {
        if (rows[req.index]) continue
        const result = await this.resolveImageHardlink(req.md5, req.accountDir)
        rows[req.index] = {
          index: req.index,
          md5: req.md5,
          success: result.success === true,
          data: result.data,
          error: result.error
        }
      }
      return { success: true, rows }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async resolveVideoHardlinkMd5Batch(
    requests: Array<{ md5: string; dbPath?: string }>
  ): Promise<{ success: boolean; rows?: Array<{ index: number; md5: string; success: boolean; data?: any; error?: string }>; error?: string }> {
    if (!this.ensureReady()) return { success: false, error: 'WCDB 未连接' }
    if (!Array.isArray(requests)) return { success: false, error: '参数错误: requests 必须是数组' }
    try {
      const normalizedRequests = requests.map((req) => ({
        md5: String(req?.md5 || '').trim().toLowerCase(),
        dbPath: String(req?.dbPath || '').trim()
      }))
      const rows: Array<{ index: number; md5: string; success: boolean; data?: any; error?: string }> = new Array(normalizedRequests.length)
      const unresolved: Array<{ index: number; md5: string; dbPath: string }> = []

      for (let i = 0; i < normalizedRequests.length; i += 1) {
        const req = normalizedRequests[i]
        if (!req.md5) {
          rows[i] = { index: i, md5: '', success: false, error: 'md5 为空' }
          continue
        }
        const cacheKey = this.makeHardlinkCacheKey(req.md5, req.dbPath)
        const cached = this.readHardlinkCache(this.videoHardlinkCache, cacheKey)
        if (cached) {
          rows[i] = {
            index: i,
            md5: req.md5,
            success: cached.success === true,
            data: cached.data,
            error: cached.error
          }
        } else {
          unresolved.push({ index: i, md5: req.md5, dbPath: req.dbPath })
        }
      }

      if (unresolved.length === 0) {
        return { success: true, rows }
      }

      if (this.wcdbResolveVideoHardlinkMd5Batch) {
        try {
          const outPtr = [null as any]
          const payload = JSON.stringify(unresolved.map((req) => ({
            md5: req.md5,
            db_path: req.dbPath || undefined
          })))
          const result = this.wcdbResolveVideoHardlinkMd5Batch(this.handle, payload, outPtr)
          if (result === 0 && outPtr[0]) {
            const jsonStr = this.decodeJsonPtr(outPtr[0])
            if (jsonStr) {
              const nativeRows = JSON.parse(jsonStr)
              const mappedRows = Array.isArray(nativeRows) ? nativeRows.map((row: any, index: number) => {
                const rowIndexRaw = Number(row?.index)
                const rowIndex = Number.isFinite(rowIndexRaw) ? Math.floor(rowIndexRaw) : index
                const fallbackReq = rowIndex >= 0 && rowIndex < unresolved.length ? unresolved[rowIndex] : { md5: '', dbPath: '', index: -1 }
                const rowMd5 = String(row?.md5 || fallbackReq.md5 || '').trim().toLowerCase()
                const success = row?.success === true || row?.success === 1 || row?.success === '1'
                const data = row?.data && typeof row.data === 'object' ? row.data : {}
                const error = row?.error ? String(row.error) : undefined
                if (success && rowMd5) {
                  const cacheKey = this.makeHardlinkCacheKey(rowMd5, fallbackReq.dbPath)
                  this.writeHardlinkCache(this.videoHardlinkCache, cacheKey, { success: true, data })
                }
                return {
                  index: rowIndex,
                  md5: rowMd5,
                  success,
                  data,
                  error
                }
              }) : []
              for (const row of mappedRows) {
                const fallbackReq = row.index >= 0 && row.index < unresolved.length ? unresolved[row.index] : null
                if (!fallbackReq) continue
                rows[fallbackReq.index] = {
                  index: fallbackReq.index,
                  md5: row.md5 || fallbackReq.md5,
                  success: row.success,
                  data: row.data,
                  error: row.error
                }
              }
            }
          }
        } catch {
          // 回退到单条循环实现
        }
      }

      for (const req of unresolved) {
        if (rows[req.index]) continue
        const result = await this.resolveVideoHardlinkMd5(req.md5, req.dbPath)
        rows[req.index] = {
          index: req.index,
          md5: req.md5,
          success: result.success === true,
          data: result.data,
          error: result.error
        }
      }
      return { success: true, rows }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }
}
