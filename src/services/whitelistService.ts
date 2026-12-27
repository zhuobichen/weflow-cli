/**
 * 白名单/黑名单服务 — 控制消息收发权限。
 * - 白名单: 允许收发的会话 ID 列表（本地 wxid，或 Bot 通道的 `xxx@im.wechat`）
 * - 黑名单: 绝对禁止收发的 wxid 列表 (优先级高于白名单)
 * - 审计日志: 记录每次发送尝试, 便于事后追溯
 */
import { join } from 'path'
import { homedir } from 'os'
import { appendFileSync, mkdirSync, existsSync, readFileSync, statSync } from 'fs'
import { configService, type ListEntry } from './configService.js'
import { resolveListTarget } from '../utils/talkerUtils.js'

const AUDIT_DIR = join(homedir(), '.weflow-cli')
const AUDIT_FILE = join(AUDIT_DIR, 'audit-send.log')

/** 单条文本消息最大字符数 (微信单条上限约 5000, 这里更保守) */
export const MAX_TEXT_LENGTH = 2000
/** 默认速率限制: 窗口内最大发送条数 */
export const DEFAULT_RATE_WINDOW_MS = 60_000
export const DEFAULT_RATE_MAX = 10

export interface SendAuditEntry {
  timestamp: number
  action: 'send'
  targetWxid: string
  targetName?: string
  kind: 'text' | 'image' | 'file'
  success: boolean
  /** 消息预览 (前 80 字符) */
  preview?: string
  /** 失败原因 */
  error?: string
}

export class WhitelistService {
  // ====== 白名单 ======

  getList(): string[] {
    return configService.getWhitelist()
  }

  /** 带昵称的白名单条目 */
  getWhitelistEntries(): ListEntry[] {
    return configService.getWhitelistEntries()
  }

  /** 查 wxid 对应的 displayName, 没有则返回 wxid */
  lookupName(wxid: string): string {
    const clean = String(wxid || '').trim()
    const e = configService.getWhitelistEntries().find(x => x.wxid === wxid || (clean && x.wxid === clean))
    if (e?.displayName) return e.displayName
    const b = this.getBlacklistEntries().find(x => x.wxid === clean)
    return b?.displayName || clean || wxid
  }

  /** 检查 wxid 是否在任一白名单存储视图中（不因同时位于黑名单而被掩盖，用于管理/移除判定）。 */
  hasWhitelistEntry(wxid: string): boolean {
    return configService.getWhitelistEntries().some(e => e.wxid === wxid)
      || configService.getWhitelist().includes(wxid)
  }

  /**
   * 检查 wxid 是否已在 `whitelistEntries` 与 `whitelist` 双视图中同时生效。
   * 若手工编辑导致只存在于其中一边，确认后的添加操作应补齐该目标，而不是误报「已在白名单中」。
   */
  hasCompleteWhitelistEntry(wxid: string): boolean {
    return configService.getWhitelistEntries().some(e => e.wxid === wxid)
      && configService.getWhitelist().includes(wxid)
  }

  isAllowed(wxid: string): boolean {
    // 黑名单优先: 即使在白名单也拒绝
    if (this.isBlocked(wxid)) return false
    return configService.getWhitelist().includes(wxid)
  }

  /** 直接添加 wxid（不解析昵称），用于 CLI 确认后的最终写入；若双视图此前存在分歧，仅更新当前目标不改动无关目标权限。 */
  addDirect(wxid: string, displayName?: string): void {
    const entries = configService.getWhitelistEntries().map(e => ({ ...e }))
    const legacy = [...configService.getWhitelist()]
    let changed = false

    const idx = entries.findIndex(e => e.wxid === wxid)
    if (idx < 0) {
      entries.push({ wxid, displayName, addedAt: Date.now() })
      changed = true
    } else if (displayName && !entries[idx].displayName) {
      entries[idx].displayName = displayName
      changed = true
    }

    if (!legacy.includes(wxid)) {
      legacy.push(wxid)
      changed = true
    }

    if (!changed) return
    configService.setWhitelistEntries(entries, legacy)
  }

  async add(target: string): Promise<{ success: boolean; error?: string; wxid?: string; displayName?: string }> {
    let wxid: string
    let displayName: string | undefined

    try {
      const resolved = await resolveListTarget(target)
      wxid = resolved.wxid
      displayName = resolved.displayName
    } catch (e: any) {
      return { success: false, error: `无法解析 "${target}": ${e.message}` }
    }

    // 黑名单中的目标禁止加入白名单
    if (this.isBlocked(wxid)) {
      return { success: false, error: `"${wxid}" 在黑名单中, 禁止加入白名单` }
    }

    if (this.hasCompleteWhitelistEntry(wxid)) {
      return { success: false, error: `"${wxid}" 已在白名单中` }
    }

    this.addDirect(wxid, displayName)
    return { success: true, wxid, displayName }
  }

  remove(wxid: string): boolean {
    const entries = configService.getWhitelistEntries().map(e => ({ ...e }))
    const legacy = [...configService.getWhitelist()]
    const nextEntries = entries.filter(e => e.wxid !== wxid)
    const nextLegacy = legacy.filter(id => id !== wxid)
    if (nextEntries.length === entries.length && nextLegacy.length === legacy.length) {
      return false
    }
    configService.setWhitelistEntries(nextEntries, nextLegacy)
    return true
  }

  clear(): void {
    configService.setWhitelistEntries([])
  }

  // ====== 黑名单 ======

  /**
   * 汇总规范去重后的有效黑名单条目：去空白后保留 `blacklistEntries` 元数据，并补齐仅存在于旧 `blacklist` 的 ID。
   * 黑名单属于拒绝名单，合并双视图不会扩大允许权限，并可防止对单个目标增删时抹掉旧数组中的其他拉黑项或残留空白变体。
   */
  private getEffectiveBlacklistEntries(): ListEntry[] {
    const entries: ListEntry[] = []
    const byWxid = new Map<string, ListEntry>()
    for (const raw of configService.getBlacklistEntries()) {
      const wxid = String(raw?.wxid || '').trim()
      if (!wxid) continue
      const existing = byWxid.get(wxid)
      if (!existing) {
        const copy: ListEntry = { ...raw, wxid }
        entries.push(copy)
        byWxid.set(wxid, copy)
      } else {
        if (!existing.displayName && raw.displayName) existing.displayName = raw.displayName
        if (!existing.reason && raw.reason) existing.reason = raw.reason
      }
    }
    for (const rawWxid of configService.getBlacklist()) {
      const wxid = String(rawWxid || '').trim()
      if (wxid && !byWxid.has(wxid)) {
        const entry: ListEntry = { wxid }
        entries.push(entry)
        byWxid.set(wxid, entry)
      }
    }
    return entries
  }

  getBlacklist(): string[] {
    return this.getEffectiveBlacklistEntries().map(e => e.wxid)
  }

  getBlacklistEntries(): ListEntry[] {
    return this.getEffectiveBlacklistEntries()
  }

  /** 检查 wxid 是否在黑名单中（合并 `blacklistEntries` 与旧 `blacklist`，与可见性层同口径去空白）。 */
  hasBlacklistEntry(wxid: string): boolean {
    const clean = String(wxid || '').trim()
    if (!clean) return false
    return this.getEffectiveBlacklistEntries().some(e => e.wxid === clean)
  }

  isBlocked(wxid: string): boolean {
    return this.hasBlacklistEntry(wxid)
  }

  /** 直接添加 wxid 到黑名单 */
  blockDirect(wxid: string, displayName?: string, reason?: string): void {
    const clean = String(wxid || '').trim()
    if (!clean) return
    const entries = this.getEffectiveBlacklistEntries()
    const rawEntries = configService.getBlacklistEntries()
    const rawLegacy = configService.getBlacklist()
    const idx = entries.findIndex(e => e.wxid === clean)
    let changed = entries.length !== rawEntries.length
      || entries.length !== rawLegacy.length
      || rawEntries.some((e, i) => e?.wxid !== entries[i]?.wxid)
      || rawLegacy.some((id, i) => id !== entries[i]?.wxid)
    if (idx < 0) {
      entries.push({ wxid: clean, displayName, addedAt: Date.now(), reason })
      changed = true
    } else {
      if (displayName && !entries[idx].displayName) {
        entries[idx].displayName = displayName
        changed = true
      }
      if (reason && !entries[idx].reason) {
        entries[idx].reason = reason
        changed = true
      }
    }
    if (changed) {
      configService.setBlacklistEntries(entries)
    }
    // 同步从白名单移除 (黑名单优先级最高)
    if (this.hasWhitelistEntry(clean)) {
      this.remove(clean)
    }
  }

  async block(target: string, reason?: string): Promise<{ success: boolean; error?: string; wxid?: string; displayName?: string }> {
    let wxid: string
    let displayName: string | undefined
    try {
      const resolved = await resolveListTarget(target)
      wxid = resolved.wxid
      displayName = resolved.displayName
    } catch (e: any) {
      return { success: false, error: `无法解析 "${target}": ${e.message}` }
    }

    if (this.hasBlacklistEntry(wxid)) {
      return { success: false, error: `"${wxid}" 已在黑名单中` }
    }

    this.blockDirect(wxid, displayName, reason)
    return { success: true, wxid, displayName }
  }

  unblock(wxid: string): boolean {
    const clean = String(wxid || '').trim()
    if (!clean) return false
    const entries = this.getEffectiveBlacklistEntries()
    const next = entries.filter(e => e.wxid !== clean)
    if (next.length === entries.length) return false
    configService.setBlacklistEntries(next)
    return true
  }

  clearBlacklist(): void {
    configService.setBlacklistEntries([])
  }

  // ====== 审计日志 ======

  /** 追加一条发送审计记录 (JSON Lines) */
  auditSend(entry: SendAuditEntry): void {
    try {
      if (!existsSync(AUDIT_DIR)) {
        mkdirSync(AUDIT_DIR, { recursive: true })
      }
      appendFileSync(AUDIT_FILE, JSON.stringify(entry) + '\n', 'utf8')
    } catch {
      // 审计失败不影响主流程
    }
  }

  /** 读取审计日志, 返回最近 limit 条 (默认全部) */
  readAudit(limit?: number, filter?: (e: SendAuditEntry) => boolean): SendAuditEntry[] {
    if (!existsSync(AUDIT_FILE)) return []
    try {
      const raw = readFileSync(AUDIT_FILE, 'utf8')
      const lines = raw.split('\n').filter(Boolean)
      let entries: SendAuditEntry[] = []
      for (const line of lines) {
        try {
          entries.push(JSON.parse(line))
        } catch {
          // 跳过损坏行
        }
      }
      if (filter) entries = entries.filter(filter)
      // 倒序 (最新在前)
      entries.reverse()
      if (limit && limit > 0) entries = entries.slice(0, limit)
      return entries
    } catch {
      return []
    }
  }

  /** 审计日志文件大小 (字节) */
  auditSize(): number {
    try {
      return existsSync(AUDIT_FILE) ? statSync(AUDIT_FILE).size : 0
    } catch {
      return 0
    }
  }

  /**
   * 速率限制检查: 指定窗口内成功发送次数是否超阈值。
   * @returns { allowed, count, windowMs, max }
   */
  checkRateLimit(windowMs: number = DEFAULT_RATE_WINDOW_MS, max: number = DEFAULT_RATE_MAX): {
    allowed: boolean
    count: number
    windowMs: number
    max: number
  } {
    const since = Date.now() - windowMs
    const recent = this.readAudit(undefined, e => e.success && e.timestamp >= since)
    return {
      allowed: recent.length < max,
      count: recent.length,
      windowMs,
      max,
    }
  }

  reload(): void {
    // configService 每次读取都从内存读取，无需主动 reload
  }
}

export const whitelistService = new WhitelistService()
