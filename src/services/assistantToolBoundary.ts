/**
 * 缺数据边界（B3）：消息读取/检索的覆盖回执渲染、日报来源缺口说明。
 *
 * 为什么单独一个文件：`test/assistant-tools-split.test.ts` 钉住 `assistantTools.ts`
 * 只许变小（god-file 守卫）。B3 新增的渲染与读取适配全部放这里，`assistantTools`
 * 只保留调用点与再导出；`mcp-server/index.ts` 与既有测试的 import 不用改。
 *
 * 原则：
 *  - 索引覆盖率（多少消息行有索引文本）与分片覆盖率（分片能不能读）**分开说**；
 *  - 覆盖完整且零消息才允许「确实没有」；拿不到分片报告 = 未确认，不当完整；
 *  - 读失败不伪装成空；日报「失败」与「未更新」分开计数，保留成功来源并报告缺口。
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { chatService } from './chatService.js'
import { buildReadMeta, paginationCompleteness, type ReadMeta } from './readCoverage.js'
import type { ReadFailure } from './readFailure.js'
import type { Message } from '../types.js'
import type { SearchMessagesCoverage } from '../types/pythonOutputs.js'
import { resolveOutputRoot } from '../utils/outputRoot.js'

/** 日报目录（`WEFLOW_ASSISTANT_BIZ_DAILY_DIR` 可注入；每次调用读一次，测试可换夹具）。 */
export const bizDailyDir = (): string =>
  process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR || join(resolveOutputRoot(), 'biz-daily')

/** 最近一份**有内容**的日报是哪天，以及那是几天前。算不出来就回空串——不猜。 */
export function lastDailyNote(): string {
  try {
    const days = readdirSync(bizDailyDir())
      .filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort().reverse().slice(0, 30)
    for (const day of days) {
      const file = join(bizDailyDir(), day, '.articles.json')
      if (!existsSync(file)) continue
      const payload = JSON.parse(readFileSync(file, 'utf8'))
      if ((payload?.articles ?? []).length) {
        const ago = Math.round((Date.now() - new Date(`${day}T00:00:00`).getTime()) / 86_400_000)
        return `；最近一次有内容的日报是 ${day}（${ago} 天前）`
      }
    }
  } catch { /* 扫不出来就什么都不说，而不是猜一个日期 */ }
  return ''
}

/**
 * 把 search_messages 的 coverage 渲染成一行可信度说明，附在**每一次**返回结果后面。
 *
 * 为什么必须渲染：底层（`scripts/search_messages.py`）早就算好了"微信自带全文索引覆盖了
 * 多少条消息"，但这里组装返回文本时曾把 `coverage` 整个丢掉——零命中只回一句「没有命中」，
 * 读的人（以及模型）很容易把它当成「这件事没发生过」。这是"没查到"与"不存在"的混淆。
 *
 * 三件事必须同时说清：
 *   1. 覆盖率是**全库索引**的比例，不是本次查询的召回率；
 *   2. 纯媒体消息（图片/语音/视频/文件内容）不在微信全文索引里；
 *   3. 拿不到覆盖数据时是「覆盖未知」，同样不能下否定结论。
 * **永远不宣称「已完整检索」**：percent=100% 也仅说明"消息行都有索引文本"。
 * **索引覆盖率不是分片覆盖率**（B3）：分片能不能读另起一句，索引 100% 不能替失败分片背书。
 */
export function searchCoverageNote(cov: SearchMessagesCoverage | undefined): string {
  // **索引覆盖率与分片覆盖率分开说。** 索引覆盖率回答「多少消息行有索引文本」，
  // 分片覆盖率回答「分片能不能读」——索引 100% 也不能替一个打不开的分片背书。
  const shard = cov && typeof cov === 'object' ? cov.shards : undefined
  let shardNote: string
  if (!shard || !Number(shard.scanned)) {
    shardNote = '分片覆盖未知（没有拿到分片读取报告）；索引覆盖率不等于分片覆盖率。'
  } else if (Number(shard.failed) > 0) {
    shardNote = `分片覆盖 ${Number(shard.opened) || 0}/${Number(shard.scanned)} 可读（${Number(shard.failed)} 个分片不可读）；`
      + '索引覆盖率不等于分片覆盖率——未读分片没有计入，未命中不能证明不存在。'
  } else {
    shardNote = `分片覆盖 ${Number(shard.opened) || 0}/${Number(shard.scanned)} 可读；`
      + '索引覆盖率与分片覆盖率是两回事——分片可读不代表每条消息都被索引。'
  }
  if (!cov || typeof cov !== 'object' || cov.percent == null || cov.total == null) {
    return '覆盖未知：本次没有拿到全库索引覆盖率，未命中不能证明这件事没有发生。' + shardNote
  }
  // 启用本地补充索引时，纯媒体/文件正是被它覆盖的（note 里写着「已启用补充索引」）。
  // 这句判断与 Python 的 `_coverage_caveat()` 对齐——否则同一份 coverage 两边说法相反。
  const media = String(cov.note || '').includes('补充索引')
    ? ''
    : '：纯媒体消息（图片/语音/视频/文件）不在微信全文索引里'
  const base = `索引覆盖 ${cov.indexed ?? 0}/${cov.total} 条消息（${cov.percent}%）${media}；`
    + '这是全库索引覆盖率，不是本次查询的召回率——未命中不能证明这件事没有发生。'
  const idx = cov.index
  if (!idx) return `${base} ${shardNote}`
  const skipped = Array.isArray(idx.skippedShards) ? idx.skippedShards.length : 0
  const state = idx.built && !idx.stale ? '生效' : (idx.built ? '已过期' : '未建立')
  return `${base} 本地补充索引（${idx.mode || 'fts5'}）：${state}，${idx.rows ?? 0} 条`
    + (idx.updatedAt ? `，更新于 ${idx.updatedAt}` : '')
    + (skipped ? `，跳过 ${skipped} 个分片` : '') + `。 ${shardNote}`
}

/** `search_chats`（route_cards 的 message_fts 字面匹配）同样不是全库/全分片覆盖。 */
export function searchChatsCoverageNote(): string {
  return '覆盖说明：这条走微信自带全文索引（message_fts）的字面匹配，不是全库/全分片覆盖'
    + '（纯媒体与未索引消息不在其中）；零命中或只列这些会话不能证明没聊过。'
    + '核对索引与分片覆盖请用 search_messages（带 coverage）与 weflow-cli check --deep --json。'
}

const READ_WARNING_LABELS: Record<string, string> = {
  SHARD_REPORT_UNAVAILABLE: '当前读取路径没有返回分片报告',
  SHARD_UNREADABLE: '有分片打不开',
  SHARD_READ_FAILED: '有分片读到一半失败',
  SHARD_COLUMNS_MISSING: '有分片缺少字段',
  RANGE_TRUNCATED_EARLY: '时间范围读取提前结束',
}

/**
 * 把消息读取的覆盖回执渲染成一句边界说明（B3）。
 *
 * 规则：
 *  - 覆盖完整且**零消息** → 明确说「本次请求范围内确实没有」，否定判断才有依据；
 *  - 覆盖完整且**有消息** → 不加说明（不制造噪声）；
 *  - 覆盖不完整/未确认：非空时提醒「以上只来自可读部分」，空时提醒
 *    「没找到不代表不存在」。**绝不把「没有报告」当成「读完整了」。**
 */
export function renderMessageReadNote(meta: ReadMeta | undefined, opts: { empty: boolean }): string {
  const coverage = meta?.coverage ?? 'unverified'
  const shards = meta?.shards
  const scanned = Number(shards?.scanned) || 0
  const opened = Number(shards?.opened) || 0
  const failed = Number(shards?.failed) || 0
  const warnings = (meta?.warnings ?? []).map(w => READ_WARNING_LABELS[w] || w).filter(Boolean)
  const page = paginationCompleteness(meta)
  const paginationNote = (() => {
    if (page === 'limited') {
      const pagination = meta?.pagination
      const returned = Number(pagination?.returned)
      const limit = Number(pagination?.limit)
      const shown = Number.isFinite(returned) && returned > 0
        ? `只读了前 ${returned} 条`
        : (Number.isFinite(limit) && limit > 0 ? `最多只读 ${limit} 条` : '只读到本次上限')
      return `（本次读取达到条数上限：${shown}，可能还有更多，不能据此断言全部或不存在）`
    }
    // 分片可读 ≠ 整段读完：拿不到分页信息时，有消息也不宣称"已全部读完"。
    if (page === 'unknown' && coverage === 'complete' && !opts.empty) {
      return '（没有拿到分页信息，无法确认这段消息是否已全部读完：以上只描述已读消息，不能据此断言全部或不存在）'
    }
    return ''
  })()
  if (coverage === 'complete') {
    if (!opts.empty) return paginationNote
    if (page === 'limited') return paginationNote
    return `（本次读取覆盖完整：分片 ${opened}/${scanned} 可读，请求范围内确实没有这些消息）`
  }
  const label = coverage === 'partial' ? '覆盖不完整' : '覆盖未确认'
  const scope = scanned > 0
    ? `分片可读 ${opened}/${scanned}` + (failed > 0 ? `，${failed} 个分片不可读` : '')
    : '未取得分片覆盖报告'
  const why = warnings.length ? `（${warnings.join('、')}）` : ''
  if (opts.empty) {
    const base = `（${label}：${scope}${why}；本次没有找到不代表不存在——未读部分可能还有这些消息，下一步：weflow-cli check --deep --json）`
    return [base, paginationNote].filter(Boolean).join(' ')
  }
  const base = `（${label}：${scope}${why}；以上只来自可读部分，未读分片可能还有消息，不能据此断言全部或不存在）`
  return [base, paginationNote].filter(Boolean).join(' ')
}

interface ToolMessageRead {
  messages: Message[]
  meta: ReadMeta
  failure?: ReadFailure
}

/**
 * 消息工具的统一读取适配层：优先用 A1 的详细读（带分片报告与失败原因），
 * 老后端/测试桩没有详细读时退回数组接口——**拿不到报告就标 unverified**，不假装完整。
 */
async function readMessagesForTool(
  talker: string, limit: number, windowed: boolean, from?: number, to?: number,
): Promise<ToolMessageRead> {
  const svc = chatService as any
  const detailedFn = windowed ? svc.getMessagesInRangeDetailed : svc.getMessagesDetailed
  if (typeof detailedFn === 'function') {
    try {
      const res = windowed
        ? await detailedFn.call(chatService, talker, limit, from, to)
        : await detailedFn.call(chatService, talker, limit, 0)
      if (res && Array.isArray(res.messages)) {
        return {
          messages: res.messages,
          meta: buildReadMeta({
            shards: res.shards,
            pagination: res.pagination,
            failure: !!res.failure,
            truncatedEarly: res.truncatedEarly === true,
          }),
          failure: res.failure,
        }
      }
    } catch {
      // 详细读本身抛错时退回旧接口；旧接口拿不到覆盖信息，按 unverified 处理。
    }
  }
  const messages = windowed
    ? await chatService.getMessagesInRange(talker, limit, from, to)
    : await chatService.getMessages(talker, limit)
  // 旧接口没有分页信息：达到 limit 可确定"可能还有"；范围读没达到 limit 时
  // 结束原因未知（短页可能提前结束），留空让上层按 unknown 处理，不宣称读完。
  const reachedLimit = limit > 0 && messages.length >= limit
  const pagination = reachedLimit
    ? { limit, offset: 0, returned: messages.length, mayHaveMore: true }
    : windowed
      ? undefined
      : { limit, offset: 0, returned: messages.length, mayHaveMore: false }
  return { messages, meta: buildReadMeta(pagination ? { pagination } : {}) }
}

/** 把附注接在正文后面；空附注不产生多余空行。 */
export function appendLine(text: string, note: string): string {
  return note ? `${text}\n${note}` : text
}

/**
 * `get_messages` 的读取 + 零消息/失败文案一次算好：工具分支里只留调用点，
 * 不把 god-file 撑长。返回 `error` 表示直接作为工具结果返回；否则给出消息与覆盖附注。
 * 同时给出调用级回执字段（`state` / `coverage` / `mayHaveMore` / `meta` / `failure`），
 * 让工具分支不必解析正文就能知道命中、覆盖程度与是否可能还有更多。
 */
export interface MessagesView {
  error?: string
  messages?: Message[]
  coverageNote?: string
  /** 本次读取结果：有行 / 零命中 / 读失败（供调用级回执使用） */
  state: 'hit' | 'miss' | 'failed'
  coverage: ReadMeta['coverage']
  mayHaveMore?: boolean
  meta: ReadMeta
  failure?: ReadFailure
}

export async function readMessagesView(
  contact: string, talker: string, limit: number, windowed: boolean,
  from: number | undefined, to: number | undefined, windowLabel: string,
): Promise<MessagesView> {
  const read = await readMessagesForTool(talker, limit, windowed, from, to)
  const coverageNote = renderMessageReadNote(read.meta, { empty: !read.messages.length })
  const mayHaveMore = typeof read.meta.pagination?.mayHaveMore === 'boolean'
    ? read.meta.pagination.mayHaveMore
    : undefined
  const receipt = {
    coverage: read.meta.coverage,
    ...(mayHaveMore !== undefined ? { mayHaveMore } : {}),
    meta: read.meta,
    ...(read.failure ? { failure: read.failure } : {}),
  }
  if (read.failure && !read.messages.length) {
    return {
      error: `(读取失败：${read.failure.message} 下一步：${read.failure.next}；这次没有读到消息，不能当作「没有消息」)`,
      state: 'failed',
      ...receipt,
    }
  }
  if (!read.messages.length) {
    const base = windowed
      ? `(${windowLabel} 这段时间里没有「${contact}」的消息)`
      : `(没找到「${contact}」的消息)`
    return { error: appendLine(base, coverageNote), state: 'miss', ...receipt }
  }
  return { messages: read.messages, coverageNote, state: 'hit', ...receipt }
}

/**
 * 日报来源缺口说明（B3）：把「一个来源失败」和「一个来源没有更新」分开列出，
 * 并注明成功来源的文章已保留。没有缺口时返回空串（不制造噪声）。
 */
export function dailySourceGapNote(payload: any): string {
  const status = payload?.sourceStatus
  if (!status || typeof status !== 'object') return ''
  const summary = status.summary || {}
  if (summary.gap !== true) return ''
  const sources: any[] = Array.isArray(status.sources) ? status.sources : []
  const label = (s: any) => String(s?.label || s?.name || s?.kind || '来源')
  const ok = sources.filter(s => s?.state === 'ok')
  const empty = sources.filter(s => s?.state === 'empty')
  const failed = sources.filter(s => s?.state === 'failed')
  const parts: string[] = []
  if (ok.length) parts.push(`成功 ${ok.length} 个（${ok.map(s => `${label(s)}：${Number(s.added) || 0} 篇`).join('；')}）`)
  if (empty.length) parts.push(`未更新 ${empty.length} 个（${empty.map(label).join('、')}）`)
  if (failed.length) {
    parts.push(`失败 ${failed.length} 个（${failed.map(s => `${label(s)}：${s.error || 'UNKNOWN_SOURCE_FAILURE'}`).join('；')}）`)
  }
  const gapBits: string[] = []
  if (failed.length) gapBits.push(`${failed.length} 个来源失败`)
  if (empty.length) gapBits.push(`${empty.length} 个来源未更新`)
  const kept = Number(summary.keptArticles)
    || ok.reduce((n, s) => n + (Number(s.added) || 0), 0)
  return `来源缺口：${parts.join(' · ')}。`
    + (gapBits.length ? `缺口：${gapBits.join('、')}；` : '')
    + `成功来源的 ${kept} 篇已保留，失败/未更新来源的内容未包含在内。`
}

/** 读某天 `.articles.json` 的 `sourceStatus` 并渲染缺口；没有/读不了时返回空串。 */
export function readSourceGap(dir: string, date: string): string {
  const file = join(dir, date, '.articles.json')
  if (!existsSync(file)) return ''
  try { return dailySourceGapNote(JSON.parse(readFileSync(file, 'utf8'))) } catch { return '' }
}

/** 跨日期检索时汇总窗口内各天的来源缺口（最多列两条，避免长输出）。 */
export function dailyCrossDateGapSuffix(dir: string, window: string[]): string {
  const gapNotes = [...new Set(window.map(d => readSourceGap(dir, d)).filter(Boolean))]
  return gapNotes.length
    ? `\n（来源缺口：最近 ${window.length} 天里有 ${gapNotes.length} 天存在来源缺口；${gapNotes.slice(0, 2).join(' ')}${gapNotes.length > 2 ? ' …' : ''}）`
    : ''
}
