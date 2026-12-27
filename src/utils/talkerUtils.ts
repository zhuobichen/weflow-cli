/**
 * Talker (wxid) resolution utilities.
 * Supports: wxid / @chatroom / @openim / iLink Bot conversation ID
 * (`xxx@im.wechat`) / nickname / remark / index
 */
import { prompt } from './interactivePrompt.js'
import { chatService } from '../services/chatService.js'
import type { ChatSession } from '../types.js'

/**
 * 将用户输入解析为 talker (wxid)。
 *
 * 支持: wxid_xxx / 群聊ID / 昵称 / 备注名 / 序号 [N] / 纯数字
 *
 * @throws {Error} 当输入无法解析到任何会话时
 */
export interface ResolveTalkerOptions {
  interactive?: boolean
}

export interface ResolvedTalker {
  wxid: string
  displayName?: string
  /** 仅当输入为序号 [N]/N 时为 true，用于 CLI 提示保持原有格式 */
  fromIndex?: boolean
}

/**
 * iLink/ClawBot 的会话 ID（入站消息 `from_user_id`，形如 `xxx@im.wechat`）。
 *
 * 它和本地微信库的 `wxid` 是两套身份：`send`/`listen` 的 Bot 通道按这个 ID 存取
 * `context_token`，而白名单历史上只认本地 `wxid`。`send` 要发到已建立的 Bot 会话，
 * 必须把这类 ID 当作显式 talker 放过去（见 DECISIONS 的 Bot 会话发送决策），不去本地会话里找。
 */
export function isBotChannelUserId(input: string): boolean {
  return /@im\.wechat$/i.test(String(input || '').trim())
}

/** 是否为显式会话 ID（无需查本地会话即可直接使用）。 */
export function isExplicitTalkerId(input: string): boolean {
  return input.startsWith('wxid_') || input.includes('@chatroom') || input.includes('@openim')
    || isBotChannelUserId(input)
}

export async function resolveTalker(input: string, options: ResolveTalkerOptions = {}): Promise<string> {
  // 1. 已知格式直接返回
  if (isExplicitTalkerId(input)) {
    return input
  }

  // 2. 序号匹配: [N] 或纯数字
  const numMatch = input.match(/^\[?(\d+)\]?$/)
  if (numMatch) {
    const index = parseInt(numMatch[1]) - 1
    const sessions = await chatService.listSessions()
    if (index < 0 || index >= sessions.length) {
      throw new Error(`序号 ${input} 超出范围，共 ${sessions.length} 个会话。运行 weflow-cli sessions 查看列表`)
    }
    return sessions[index].username
  }

  // 3. 昵称/备注搜索
  const sessions = await chatService.listSessions(input, 50)

  if (sessions.length === 0) {
    throw new Error(`找不到 "${input}" 对应的会话。运行 weflow-cli sessions 查看所有会话`)
  }

  // 精确匹配
  const exact = sessions.find(s =>
    s.displayName === input || s.username === input,
  )
  if (exact) return exact.username

  // 只有一个匹配
  if (sessions.length === 1) {
    return sessions[0].username
  }

  if (options.interactive === false) {
    const candidates = sessions.slice(0, 20).map(session => ({
      username: session.username,
      displayName: session.displayName || '',
    }))
    throw new Error(`会话名称不唯一，请使用会话 ID。候选: ${JSON.stringify(candidates)}`)
  }

  // 多个匹配 - 交互选择
  const choices = sessions.slice(0, 20).map(s => ({
    name: `${s.displayName}  (${s.username})`,
    value: s.username,
  }))

  const { selected } = await prompt([{
    type: 'select',
    name: 'selected',
    message: `"${input}" 匹配到多个会话，请选择:`,
    choices,
    loop: false,
  }])

  return selected
}

/**
 * 仅供名单管理（`whitelist add` / `blacklist add`）解析目标会话。
 *
 * - 显式 ID 直接返回，不触碰数据库；
 * - 数字序号 `[N]`/`N` 继续按可见 `chatService.listSessions()` 索引，保持与 `weflow-cli sessions` 一致；
 * - 昵称/备注名走 `chatService.listTargetCandidates`，不受 `readVisibility` 过滤，
 *   避免开启白名单/黑名单可见性后无法按名称添加目标，同时一并返回 `displayName`。
 */
export async function resolveListTarget(input: string, options: ResolveTalkerOptions = {}): Promise<ResolvedTalker> {
  const normalized = String(input ?? '').trim()
  if (!normalized) {
    throw new Error('目标会话不能为空')
  }

  // 1. 已知格式直接返回（返回去空白后的规范 ID，不触碰数据库）
  if (isExplicitTalkerId(normalized)) {
    return { wxid: normalized, displayName: isBotChannelUserId(normalized) ? normalized : undefined }
  }

  // 2. 序号匹配: [N] 或纯数字（严格配对括号，且始终与可见 sessions 列表序号一致）
  const numMatch = normalized.match(/^(?:\[(\d+)\]|(\d+))$/)
  if (numMatch) {
    const index = parseInt(numMatch[1] ?? numMatch[2], 10) - 1
    const sessions = await chatService.listSessions()
    if (index < 0 || index >= sessions.length) {
      throw new Error(`序号 ${normalized} 超出范围，共 ${sessions.length} 个会话。运行 weflow-cli sessions 查看列表`)
    }
    return {
      wxid: sessions[index].username,
      displayName: sessions[index].displayName || undefined,
      fromIndex: true,
    }
  }

  // 3. 昵称/备注搜索（在完整匹配集上做精确唯一性判定，再对展示候选截断，不受 readVisibility 限制）
  const candidates = await chatService.listTargetCandidates(normalized)

  if (candidates.length === 0) {
    throw new Error(`找不到 "${normalized}" 对应的会话。运行 weflow-cli sessions 查看所有会话`)
  }

  // 规范 username 精确匹配唯一
  const exactUsername = candidates.find(s => s.username === normalized)
  if (exactUsername) {
    return { wxid: exactUsername.username, displayName: exactUsername.displayName || undefined }
  }

  // 仅当显示名精确匹配唯一时直接命中；重名联系人继续走消歧，避免加错目标
  const exactDisplay = candidates.filter(s => s.displayName === normalized)
  if (exactDisplay.length === 1) {
    return { wxid: exactDisplay[0].username, displayName: exactDisplay[0].displayName || undefined }
  }

  const pool = exactDisplay.length > 1 ? exactDisplay : candidates

  // 只有一个匹配
  if (pool.length === 1) {
    return { wxid: pool[0].username, displayName: pool[0].displayName || undefined }
  }

  if (options.interactive === false) {
    const list = pool.slice(0, 20).map(session => ({
      username: session.username,
      displayName: session.displayName || '',
    }))
    throw new Error(`会话名称不唯一，请使用会话 ID。候选: ${JSON.stringify(list)}`)
  }

  // 多个匹配 - 交互选择
  const choices = pool.slice(0, 20).map(s => ({
    name: `${s.displayName}  (${s.username})`,
    value: s.username,
  }))

  const { selected } = await prompt([{
    type: 'select',
    name: 'selected',
    message: `"${normalized}" 匹配到多个会话，请选择:`,
    choices,
    loop: false,
  }])

  const chosen = pool.find(s => s.username === selected)
  return { wxid: selected, displayName: chosen?.displayName || undefined }
}

/**
 * 批量为 wxid 列表查找 displayName。
 * 调用 chatService.listSessions 获取带昵称的会话列表。
 */
export async function lookupDisplayNames(wxids: string[]): Promise<Map<string, string>> {
  const sessions = await chatService.listSessions()
  const nameMap = new Map<string, string>()
  const sessionMap = new Map<string, ChatSession>()
  for (const s of sessions) {
    sessionMap.set(s.username, s)
  }
  for (const wxid of wxids) {
    const s = sessionMap.get(wxid)
    nameMap.set(wxid, s?.displayName || wxid)
  }
  return nameMap
}
