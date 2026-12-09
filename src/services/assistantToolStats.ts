import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { chatService } from './chatService.js'
import { resolveOutputRoot } from '../utils/outputRoot.js'
import { vaultDirs, vaultLineLabel, wikiIndexPath } from './assistantToolWiki.js'
/**
 * `get_stats` 的会话计数（从 `assistantTools` 的 `case 'get_stats'` 里抽出来的纯函数）。
 *
 * 为什么要拆出来：`assistantTools.ts` 有"只许变小"的行数守卫，而这段逻辑
 * （"群聊"到底怎么算）本身值得单测——两条判据都得认：
 *
 * - `type === 1`：`chatService.listSessions` 在多数调用点会给这个字段；
 * - 用户名带 `@chatroom`：另一些调用点只给用户名（实测同一次运行里两种都出现过）。
 *
 * 只认第一条会漏数（"我有几个群"答成 0），只认第二条会在 3.x 的私聊昵称里误判，
 * 所以两条一起用：任一成立即群。
 */
export interface SessionBreakdown {
  total: number
  groups: number
  privates: number
}

export function sessionBreakdown(sessions: Array<{ type?: unknown; username?: unknown }>): SessionBreakdown {
  const total = sessions.length
  const groups = sessions.filter(s => s?.type === 1 || String(s?.username ?? '').includes('@chatroom')).length
  return { total, groups, privates: total - groups }
}

/**
 * 通讯录拆分：**"我有几个联系人"不是"有几个会话"**（2026-12-08 审核指出）。
 *
 * 微信通讯录里同时装着人、群、公众号，不拆开时只能回答"通讯录 667 条"——
 * 数字没错，但不是用户问的东西。判据只看 `username`（标识符），不看昵称：
 *
 * - 群：`…@chatroom`
 * - 公众号/服务号：`gh_…`
 * - 企业微信/OpenIM 会话：`…@openim`
 * - 其余按"人"计（含 filehelper / weixin 这类系统账号，量级小，不单列）
 *
 * 昵称里带 `@chatroom` 字样不影响判断——判据看 username 不看 displayName。
 */
export interface ContactBreakdown {
  total: number
  people: number
  groups: number
  officials: number
}

export function contactBreakdown(contacts: Array<{ username?: unknown }>): ContactBreakdown {
  let groups = 0
  let officials = 0
  for (const c of contacts) {
    const id = String(c?.username ?? '')
    if (id.includes('@chatroom')) groups += 1
    else if (id.startsWith('gh_') || id.includes('@openim') || id.includes('@app')) officials += 1
  }
  return { total: contacts.length, people: contacts.length - groups - officials, groups, officials }
}

/** 日报目录（与 `assistantTools` 里那份同一个注入点，读时取值以便测试替换夹具） */
const bizDailyDir = (): string =>
  process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR || join(resolveOutputRoot(), 'biz-daily')

/**
 * `get_stats` 的全部内容。**从 `assistantTools` 搬出来**（那段"只许变小"的行数守卫
 * 逼着继续拆；而这里本来就是"统计"的地盘）。
 *
 * 四块：会话（含群/单聊拆分）、联系人（含通讯录拆分）、收藏、知识库（日报文章 + 概念页）。
 * 每一块都**如实标口径**：会话 ≠ 联系人，通讯录 ≠ 好友，"没有数据"与"读不出"分开说。
 */
export async function statsOverview(): Promise<string> {
  const sessions = await chatService.listSessions(undefined, 1000)
  const fav = await chatService.getFavorites({ limit: 1 })
  const counts = sessionBreakdown(sessions)
  // 通讯录：**别拿会话数回答"几个联系人"**（2026-12-08 审核）。微信通讯录里同时装着
  // 人、群、公众号，所以拆开报；取满上限时如实标"可能更多"，不假装精确。
  const CONTACTS_CAP = 5000
  // 通讯录读失败**不该让整份统计失败**：会话/收藏/日报都还能给。
  // （实测触发点：测试环境里没有联系人库时，这里一抛，`get_stats` 整条就没了。）
  let contactLine: string
  try {
    const book = contactBreakdown(await chatService.listContacts(undefined, CONTACTS_CAP))
    contactLine = `联系人: ${book.people} 人（通讯录共 ${book.total} 条：群 ${book.groups}、公众号 ${book.officials}）`
      + (book.total >= CONTACTS_CAP ? '，已达上限可能更多' : '')
  } catch {
    contactLine = '联系人: 读不到通讯录（会话数与收藏仍可用）'
  }
  const lines = [
    `会话数: ${counts.total}（群聊 ${counts.groups} / 单聊 ${counts.privates}）`,
    contactLine,
    `收藏总数: ${fav.success ? fav.total : '未知'}`,
  ]

  // 知识库那一半：MCP 的手写 get_stats 一直有、助手这边缺。同一个工具名在两个界面报的
  // 东西不一样，是最容易让人误判成数据丢了的那种不一致。
  const dates = existsSync(bizDailyDir())
    ? readdirSync(bizDailyDir()).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    : []
  let articleCount = 0
  const topics: Record<string, number> = {}
  for (const d of dates) {
    const file = join(bizDailyDir(), d, '.articles.json')
    if (!existsSync(file)) continue
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      const arts: any[] = Array.isArray(raw) ? raw : (raw.articles || [])
      articleCount += arts.length
      for (const a of arts) topics[a.topic || '未知'] = (topics[a.topic || '未知'] || 0) + 1
    } catch { /* 某一天的文件坏了不该让整个统计失败 */ }
  }
  if (dates.length) {
    lines.push(`日报文章: ${articleCount} 篇，覆盖 ${dates.length} 天（${dates[0]} ~ ${dates[dates.length - 1]}）`)
    const top = Object.entries(topics).sort((a, b) => b[1] - a[1]).slice(0, 6)
    if (top.length) lines.push(`主题分布: ${top.map(([t, n]) => `${t}${n}`).join('、')}`)
  } else {
    lines.push('日报文章: 还没有日报数据')
  }
  const conceptCounts: string[] = []
  for (const dir of vaultDirs()) {
    const idx = wikiIndexPath(dir)
    if (!existsSync(idx)) continue
    const m = readFileSync(idx, 'utf8').match(/共\s*(\d+)\s*个概念/)
    if (m) conceptCounts.push(`${vaultLineLabel(dir)} ${m[1]}`)
  }
  if (conceptCounts.length) lines.push(`概念页: ${conceptCounts.join('、')}`)
  return lines.join('\n')
}
