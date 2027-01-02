import { join, basename, dirname } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { writeFileAtomic, replaceFileAtomic } from '../utils/atomicWrite.js'
import { createHash } from 'crypto'
import { toCsv } from '../utils/csv.js'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { chatService } from './chatService.js'
import { configService } from './configService.js'
import { getPythonCommand } from '../utils/python.js'
import { createPythonProcessEnv, safeSubprocessError } from '../utils/pythonProcessEnv.js'
import type { Message } from '../types.js'
import { createWeFlowEnvelope } from './messageContract.js'
import { parseLocalDateOrIso } from '../utils/dateRange.js'
import { resolvePackageRoot } from '../utils/packageRoot.js'
import { messageIdentity } from './syncService.js'
import { buildReadMeta, type ReadMeta } from './readCoverage.js'
import { isTalkerVisible } from './visibilityService.js'

export type ExportContract = 'raw' | 'weflow-v1'
export interface ExportResult {
  success: boolean
  path?: string
  /**
   * 本次导出的全部文件（分页 HTML 会产出多页）。`path` 仍是首个/主文件，
   * 供只认单个路径的旧调用方使用；打包 ZIP 必须用这份清单，不能只打第一页。
   */
  files?: string[]
  count?: number
  error?: string
  /** Machine-readable failure code (e.g. EXPORT_COVERAGE_INCOMPLETE). */
  code?: string
  next?: string
  /** Aggregate read coverage for this export (A1/A2); additive. */
  meta?: ReadMeta
  /**
   * 抽取那一步给出的媒体摘要（状态计数、报告文件名、assets 目录）。
   *
   * 由 Python 侧**唯一那个** `media_json_summary` 生成，所以 html / md / `--media` 三种形态的词汇一致；
   * 这里只做透传（`--json` 调用的结果里带上它），不在 TS 里重算一遍——两份实现必然漂移。
   */
  media?: unknown
}

const execFileAsync = promisify(execFile)

/**
 * md 导出落盘的媒体清单：`<output>/<talker>_assets/manifest.json`（`local_id:create_time` → 条目）。
 *
 * 这是"其余格式也能带图/带文件"的那一半：**md 导出抽取媒体，json/txt/excel 消费同一份清单** —— 匹配
 * 逻辑（缓存缩略图、资源 md5、原图那档、`msg/file` 里的文档本体）只存在于 Python 那条路上，在这里重写
 * 一遍必然与它漂移。读不到就返回空表：那说明还没跑过 md/`--media` 导出，行为与从前一致。
 */
export interface MediaRecord {
  /** 相对输出目录的路径；`kind: 'file'` 时指向 `files/` 下的文档；`kind: 'voice'` 时指向解码后的 wav。 */
  path: string
  kind: 'image' | 'file' | 'voice'
  /** 文档的原始文件名（图片/语音没有）。 */
  name?: string
}

/**
 * 从清单里取这条消息的媒体条目。
 *
 * 键是 `local_id:create_time`：**local_id 会在分片之间重复**（同一会话的表可能存在于多个分片，
 * 各片自己编号），只按 local_id 查会让 json/txt/excel 引用到别的消息的图。两条消息硬要同 id 同秒
 * 才算撞上，那个概率可以忽略；回退查裸 local_id 是为了兼容更早写出的清单。
 */
export function mediaFor(manifest: Record<string, MediaRecord>, message: { localId?: unknown; createTime?: unknown }): MediaRecord | undefined {
  const id = String(message.localId)
  return manifest[`${id}:${message.createTime}`] ?? manifest[id]
}

export function readMediaManifest(outputDir: string, talker: string): Record<string, MediaRecord> {
  try {
    const file = join(outputDir, `${talker}_assets`, 'manifest.json')
    if (!existsSync(file)) return {}
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const map = data && data.messages
    if (!map || typeof map !== 'object') return {}
    // v1 的值是裸字符串（只有图片），v2 起是带 `kind` 的对象。升级不该让磁盘上已有的清单失效 ——
    // 用户不会因为升了个版本就重跑一次导出。
    const normalized: Record<string, MediaRecord> = {}
    for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
      if (typeof value === 'string') {
        normalized[key] = { path: value, kind: 'image' }
      } else if (value && typeof value === 'object' && typeof (value as MediaRecord).path === 'string') {
        const record = value as MediaRecord
        normalized[key] = { ...record, kind: record.kind === 'file' ? 'file' : record.kind === 'voice' ? 'voice' : 'image' }
      }
    }
    return normalized
  } catch {
    return {}
  }
}
/**
 * Read messages with coverage, staying compatible with tests/callers that stub
 * the legacy `getMessagesInRange` only. The real service uses the detailed
 * method; a legacy stub is treated as an injected reader that reported a
 * complete single "shard" (no real backend is unoverridden here).
 */
async function readForExport(talker: string, limit: number, from?: number, to?: number): Promise<{
  messages: Message[]
  shards?: any
  pagination?: any
  truncatedEarly?: boolean
  failure?: any
}> {
  const cs: any = chatService
  const proto: any = Object.getPrototypeOf(cs)
  const detailedStubbed = cs.getMessagesInRangeDetailed !== proto.getMessagesInRangeDetailed
  const legacyStubbed = cs.getMessagesInRange !== proto.getMessagesInRange
  if (!detailedStubbed && legacyStubbed) {
    const messages = await cs.getMessagesInRange(talker, limit, from, to)
    return {
      messages,
      shards: {
        scanned: 1, opened: 1, failed: 0,
        items: [{ name: 'injected-reader', opened: true, hasTalkerTable: null,
                  rowsForTalker: null, reason: null }],
      },
      pagination: { limit, offset: 0, returned: messages.length,
        mayHaveMore: limit > 0 && messages.length >= limit },
    }
  }
  return cs.getMessagesInRangeDetailed(talker, limit, from, to)
}

/** Build outer read meta from one detailed read (additive; no paths/identities). */
function exportReadMeta(
  read: { shards?: any; pagination?: any; truncatedEarly?: boolean; failure?: any; messages: Message[] },
  limit: number,
  offset = 0,
): ReadMeta {
  return buildReadMeta({
    shards: read.shards,
    failure: !!read.failure,
    truncatedEarly: read.truncatedEarly === true,
    pagination: read.pagination ?? {
      limit, offset, returned: read.messages.length,
      mayHaveMore: limit > 0 && read.messages.length >= limit,
    },
  })
}

function emptyCoverageFailure(meta: ReadMeta, what: string, hasShardReport = true): ExportResult {
  // A backend that cannot report shards keeps the old "no data" contract; an
  // explicit shard failure/unfinished range must not be sold as "no messages".
  if (hasShardReport && meta.coverage !== 'complete') {
    return {
      success: false, code: 'EXPORT_COVERAGE_INCOMPLETE',
      error: `没有读到可导出的消息，且覆盖未确认（${meta.warnings.join(', ')}）`,
      meta, ...(meta.next ? { next: meta.next } : {}),
    }
  }
  return { success: false, error: what, meta }
}

function getPackageRoot(): string {
  return resolvePackageRoot(import.meta.url)
}

/** txt/excel 共用的文字标签：文档要带上原名，光一个相对路径看不出那是什么东西。 */
function mediaLabel(record: MediaRecord | undefined): string {
  if (!record) return ''
  return record.kind === 'file' ? `${record.name || record.path} (${record.path})` : record.path
}

/** txt/csv 共用的"媒体→内容"：file 换文档引用、image 换图片引用、voice 保留语音文字再附 wav 路径。 */
function mediaContent(m: { parsedContent?: unknown; rawContent?: unknown }, media: MediaRecord): string {
  if (media.kind === 'file') return `[文件: ${mediaLabel(media)}]`
  if (media.kind === 'voice') {
    const text = String(m.parsedContent || m.rawContent || '[语音]')
    return `${text} [语音原音频: ${media.path}]`
  }
  return `[图片: ${media.path}]`
}

/** JSONL 增量导出的检查点（`output/.checkpoints/<talker>_messages.jsonl.json`）。 */
export interface JsonlCheckpoint {
  schema: 'weflow-export-jsonl/v1'
  talker: string
  from?: number
  to?: number
  lastCreateTime: number
  /** 最后时间边界上已经写过的 messageIdentity，续传时用它去重。 */
  boundary: string[]
  count: number
  fileSha256: string
}

export interface JsonlOptions {
  limit?: number
  from?: number
  to?: number
  incremental?: boolean
  append?: boolean
  resume?: boolean
  retryMedia?: boolean
}

export interface JsonlExportResult extends ExportResult {
  appended?: number
  total?: number
  fileSha256?: string
  retryMediaUpdated?: number
}

const JSONL_SOURCE = 'weflow-export-jsonl'

export function jsonlCheckpointPath(outputDir: string, talker: string): string {
  return join(outputDir, '.checkpoints', `${talker}_messages.jsonl.json`)
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function jsonlMessageLine(m: Message, media?: MediaRecord | null): string {
  if (!media) return JSON.stringify(m)
  const withMedia = media.kind === 'file'
    ? { ...m, media: media.path, mediaKind: media.kind, mediaName: media.name }
    : { ...m, media: media.path, mediaKind: media.kind }
  return JSON.stringify(withMedia)
}

/** 续传时过滤掉检查点里已经写过的消息（按 messageIdentity；边界时间窗内去重）。 */
export function filterIncrementalMessages(
  messages: Message[],
  talker: string,
  checkpoint: Pick<JsonlCheckpoint, 'lastCreateTime' | 'boundary'>,
): Message[] {
  const seen = new Set(checkpoint.boundary || [])
  return messages.filter((m) => {
    if (m.createTime < checkpoint.lastCreateTime) return false
    if (m.createTime === checkpoint.lastCreateTime) {
      return !seen.has(messageIdentity(JSONL_SOURCE, talker, m))
    }
    return true
  })
}

/** 用媒体清单给已有 JSONL 行补 media 字段（没有 media 的才补）；返回新文本与补了几行。 */
export function fillJsonlMedia(
  text: string,
  manifest: Record<string, MediaRecord>,
): { text: string; updated: number } {
  if (!Object.keys(manifest).length) return { text, updated: 0 }
  let updated = 0
  const lines = text.split(/\r?\n/).map((line) => {
    if (!line.trim()) return line
    try {
      const obj = JSON.parse(line) as Record<string, any>
      if (!obj || typeof obj !== 'object' || obj.media) return line
      const media = mediaFor(manifest, obj)
      if (!media) return line
      updated += 1
      return JSON.stringify(media.kind === 'file'
        ? { ...obj, media: media.path, mediaKind: media.kind, mediaName: media.name }
        : { ...obj, media: media.path, mediaKind: media.kind })
    } catch {
      return line
    }
  })
  return { text: lines.join('\n'), updated }
}

export class ExportService {
  async exportJson(talker: string, outputDir: string, limit = 0, from?: number, to?: number, contract: ExportContract = 'raw'): Promise<ExportResult> {
    try {
      const read = await readForExport(talker, limit, from, to)
      const meta = exportReadMeta(read, limit)
      if (read.failure) {
        return { success: false, code: 'READ_FAILED', error: 'JSON 导出失败', meta }
      }
      const messages = read.messages
      if (messages.length === 0) {
        return emptyCoverageFailure(meta, '未找到消息', read.shards !== undefined)
      }

      const dir = this.ensureOutputDir(outputDir)
      const filePath = join(dir, `${talker}_messages.json`)
      // 有清单就带上媒体相对路径（清单由 markdown 导出产生，见 readMediaManifest）
      const mediaMap = readMediaManifest(dir, talker)
      const withMedia = Object.keys(mediaMap).length
        ? messages.map(m => {
          const media = mediaFor(mediaMap, m)
          // `media` 保持"相对路径字符串"这个老形状（已有消费方按字符串读）；`mediaKind`/`mediaName`
          // 是新增的 —— 不带这两项，读 JSON 的人只能靠扩展名猜这是图片还是文档，而导出明明知道。
          if (!media) return m
          return media.kind === 'file'
            ? { ...m, media: media.path, mediaKind: media.kind, mediaName: media.name }
            : { ...m, media: media.path, mediaKind: media.kind }
        })
        : messages
      const payload = contract === 'weflow-v1'
        ? createWeFlowEnvelope(withMedia, new Date().toISOString(), {
          requestedFrom: from,
          requestedTo: to,
          requestedLimit: limit,
        })
        : withMedia
      // WF27-16：先写 `.tmp` 再换入目标——写失败/目标被占用时不碰上一次成功的导出文件。
      writeFileAtomic(filePath, JSON.stringify(payload, null, 2), { fallbackOnBusy: false })
      return { success: true, path: filePath, count: messages.length, meta }
    } catch {
      return { success: false, error: 'JSON 导出失败' }
    }
  }

  /**
   * JSONL 导出（生态调研 P0-5）：一行一条消息（与 raw json 的元素同形），支持
   * `--incremental`（检查点）/`--resume`（从检查点续传）/`--append`（无检查点追加）/
   * `--retry-media`（用媒体清单给已有行补 media）。
   *
   * `--retry-media` 单独使用时只改已有行，绝不把查询结果再追加一遍；若目录里有本次导出
   * 的检查点，先校验文件仍是检查点记录的那一份，成功后同步更新检查点的文件摘要，
   * 这样补完媒体还能继续 `--resume`。
   */
  async exportJsonl(talker: string, outputDir: string, opts: JsonlOptions = {}): Promise<JsonlExportResult> {
    try {
      const dir = this.ensureOutputDir(outputDir)
      const filePath = join(dir, `${talker}_messages.jsonl`)
      const checkpointPath = jsonlCheckpointPath(dir, talker)
      const limit = opts.limit ?? 0
      const incremental = opts.incremental === true || opts.resume === true
      // 单独补媒体（没配 --append/--incremental/--resume）：只补字段，不追加源消息。
      const retryOnly = opts.retryMedia === true && !opts.append && !incremental
      if (incremental && limit > 0) {
        return { success: false, error: '--incremental/--resume 不能与 --limit 一起用（会跳过检查点之后的中间消息）；请去掉 --limit，或改用普通导出' }
      }
      const exists = existsSync(filePath)
      let checkpoint: JsonlCheckpoint | null = null

      if (opts.resume || (retryOnly && existsSync(checkpointPath))) {
        if (opts.resume && !existsSync(checkpointPath)) return { success: false, error: '没有可续传的检查点（先跑一次 --incremental）' }
        if (opts.resume && !exists) return { success: false, error: '续传目标 .jsonl 不存在（检查点对应的文件已被删除）' }
        try {
          checkpoint = JSON.parse(readFileSync(checkpointPath, 'utf8')) as JsonlCheckpoint
        } catch {
          return { success: false, error: opts.resume ? '检查点文件损坏，无法续传' : '检查点文件损坏，无法补媒体（未改动导出文件）' }
        }
        if (!checkpoint || checkpoint.schema !== 'weflow-export-jsonl/v1' || checkpoint.talker !== talker) {
          return { success: false, error: opts.resume ? '检查点与本次导出不匹配（会话/版本），无法续传' : '检查点与本次导出不匹配（会话/版本），无法补媒体（未改动导出文件）' }
        }
        if (opts.resume) {
          if ((checkpoint.from ?? undefined) !== (opts.from ?? undefined) || (checkpoint.to ?? undefined) !== (opts.to ?? undefined)) {
            return { success: false, error: '续传的 from/to 与检查点不一致；要改范围请重新导出（或删除检查点）' }
          }
        }
        // 续传与补媒体都基于“文件仍是检查点记录的那一份”：sha 不符就不动文件。
        if (opts.resume && sha256File(filePath) !== checkpoint.fileSha256) {
          return { success: false, error: '导出文件已被改动（sha256 与检查点不一致），无法续传' }
        }
        if (!opts.resume && exists && sha256File(filePath) !== checkpoint.fileSha256) {
          return { success: false, error: '导出文件已被改动（sha256 与检查点不一致），不补媒体（未改动导出文件）' }
        }
      }
      if (retryOnly && !exists) {
        return { success: false, error: `没有可补媒体的已有 JSONL 文件（${basename(filePath)}）；先用 --incremental/--append 导出再补` }
      }
      if (incremental && exists && !opts.resume) {
        return { success: false, error: '目标 .jsonl 已存在：用 --resume 从检查点续传，或换输出目录/删除旧文件' }
      }

      const fetchFrom = checkpoint && !retryOnly ? checkpoint.lastCreateTime : opts.from
      const read = await readForExport(talker, limit, fetchFrom, opts.to)
      const meta = exportReadMeta(read, limit)
      // 单独补媒体时不追加任何消息：查询只用于覆盖检查；已有行原样保留、只补 media 字段。
      const messages = retryOnly ? [] : (checkpoint ? filterIncrementalMessages(read.messages, talker, checkpoint) : read.messages)
      const mediaMap = readMediaManifest(dir, talker)

      // Any explicit read failure (even with usable earlier pages) fails this
      // export without writing; readable rows stay in memory only.
      if (read.failure) {
        return { success: false, code: 'READ_FAILED', error: 'JSONL 导出失败', meta, ...(meta.next ? { next: meta.next } : {}) }
      }
      // Incremental/resume/retry-media must never write a checkpoint or append
      // rows from an explicitly incomplete shard read: a gap would be encoded
      // as "covered". A backend that cannot report shards at all keeps the old
      // behavior instead of being disabled wholesale; its meta says unverified.
      const hasShardReport = read.shards !== undefined
      if ((incremental || opts.retryMedia) && hasShardReport && meta.coverage !== 'complete') {
        return {
          success: false, code: 'EXPORT_COVERAGE_INCOMPLETE',
          error: `覆盖未确认（${meta.warnings.join(', ')}）：为避免留下不完整检查点，本次不写入；恢复后重试`,
          meta, ...(meta.next ? { next: meta.next } : {}),
        }
      }

      if (messages.length === 0 && !checkpoint && !opts.retryMedia) {
        return emptyCoverageFailure(meta, '未找到消息', hasShardReport)
      }

      let text = exists && (opts.append || checkpoint || opts.retryMedia) ? readFileSync(filePath, 'utf8') : ''
      let appended = 0
      if (messages.length) {
        const lines = messages.map(m => jsonlMessageLine(m, mediaFor(mediaMap, m))).filter(Boolean)
        if (text && !text.endsWith('\n')) text += '\n'
        text += lines.join('\n') + '\n'
        appended = messages.length
      }
      if (!text) {
        return { success: false, error: retryOnly ? '已有 JSONL 为空，没有可补媒体的行' : '未找到消息' }
      }

      let retryMediaUpdated = 0
      if (opts.retryMedia) {
        const filled = fillJsonlMedia(text, mediaMap)
        if (filled.updated > 0) {
          text = filled.text
          retryMediaUpdated = filled.updated
        }
      }
      // 供检查点写入失败时回滚主文件：失败的一次导出不应把上一次"主文件+检查点"成功组合
      // 留在半更新状态（主文件已变、检查点还是旧 sha，续传只会报校验失败）。
      const previousText: string | null = exists ? readFileSync(filePath, 'utf8') : null
      // 旧文件在写失败时原样保留（检查点与主文件都走原子换入）。内容没变（例如补媒体
      // 没补到任何行）时不重写文件，避免无谓改动 mtime / 摘要。
      const fileChanged = text !== (previousText ?? '')
      if (fileChanged) writeFileAtomic(filePath, text, { fallbackOnBusy: false })

      const digest = fileChanged ? sha256File(filePath) : (exists ? sha256File(filePath) : sha256File(filePath))
      let total = 0
      let nextCheckpoint: JsonlCheckpoint | null = null
      if (incremental) {
        const prevCount = checkpoint?.count ?? 0
        total = prevCount + appended
        const prevBoundary = checkpoint?.boundary || []
        const prevLast = checkpoint?.lastCreateTime ?? 0
        let lastCreateTime = messages.reduce((acc, m) => Math.max(acc, m.createTime), prevLast)
        const newBoundary = messages
          .filter(m => m.createTime === lastCreateTime)
          .map(m => messageIdentity(JSONL_SOURCE, talker, m))
        const keepPrevBoundary = prevLast === lastCreateTime ? prevBoundary : []
        const boundary = [...new Set([...keepPrevBoundary, ...newBoundary])]
        nextCheckpoint = {
          schema: 'weflow-export-jsonl/v1', talker,
          ...(opts.from !== undefined ? { from: opts.from } : {}),
          ...(opts.to !== undefined ? { to: opts.to } : {}),
          lastCreateTime, boundary, count: total, fileSha256: digest,
        }
      } else if (retryOnly && checkpoint && digest !== checkpoint.fileSha256) {
        // 补媒体只改已有行：计数、边界、from/to 全部保持，只同步文件摘要，`--resume` 仍可续传。
        nextCheckpoint = { ...checkpoint, fileSha256: digest }
      }
      if (nextCheckpoint) {
        try {
          mkdirSync(join(dir, '.checkpoints'), { recursive: true })
          writeFileAtomic(checkpointPath, JSON.stringify(nextCheckpoint, null, 2), { fallbackOnBusy: false })
        } catch (checkpointError) {
          // 主文件回滚到本次写入前的状态（原本不存在则删除），让"失败不覆盖上次成功文件"覆盖
          // 主文件+检查点这一对产物；回滚失败也不掩盖原始错误。
          try {
            if (previousText !== null) writeFileAtomic(filePath, previousText, { fallbackOnBusy: false })
            else unlinkSync(filePath)
          } catch { /* 回滚尽力而为；抛出原始检查点错误 */ }
          throw checkpointError
        }
      }
      return {
        success: true, path: filePath, count: appended, meta,
        ...(incremental ? { appended, total, fileSha256: digest } : {}),
        ...(opts.retryMedia ? { retryMediaUpdated, ...(nextCheckpoint ? { fileSha256: digest } : {}) } : {}),
      }
    } catch (error: any) {
      return { success: false, error: `JSONL 导出失败${error?.message ? `: ${String(error.message).slice(0, 120)}` : ''}` }
    }
  }

  async exportTxt(talker: string, outputDir: string, limit = 0, from?: number, to?: number): Promise<ExportResult> {
    try {
      const read = await readForExport(talker, limit, from, to)
      const meta = exportReadMeta(read, limit)
      if (read.failure) return { success: false, code: 'READ_FAILED', error: '文本导出失败', meta }
      const messages = read.messages
      if (messages.length === 0) {
        return emptyCoverageFailure(meta, '未找到消息', read.shards !== undefined)
      }

      const mediaMap = readMediaManifest(this.ensureOutputDir(outputDir), talker)
      const lines = messages.map(m => {
        const time = new Date(m.createTime * 1000).toLocaleString('zh-CN')
        const sender = m.isSend ? '我' : (m.senderUsername || talker)
        // 有清单就把 `[图片]` / `[文件] 名字` 换成能直接打开的引用，没有就保持原样
        const media = mediaFor(mediaMap, m)
        const content = media
          ? mediaContent(m, media)
          : (m.parsedContent || m.rawContent || '')
        return `[${time}] ${sender}: ${content}`
      })

      const dir = this.ensureOutputDir(outputDir)
      const filePath = join(dir, `${talker}_messages.txt`)
      writeFileAtomic(filePath, lines.join('\n'), { fallbackOnBusy: false })
      return { success: true, path: filePath, count: messages.length, meta }
    } catch {
      return { success: false, error: '文本导出失败' }
    }
  }

  /**
   * CSV：给表格/脚本用的一行一条（**格式广度**，2026-12-09）。
   *
   * 为什么单独一个格式而不是"用 Excel 就行"：xlsx 要 Office 打开，脚本里解析它还得装库；
   * CSV 是 `cat` 就能看的。三处细节是有意的：
   * - **UTF-8 BOM**：不加的话 Excel 双击打开中文是乱码（这是最常见的"导出坏了"投诉）；
   * - **RFC 4180 引号**：内容里有逗号/引号/换行时必须包起来并把 `"` 变成 `""`，
   *   否则一行消息会把整个表格错位；
   * - 表头用英文键名（`time,sender,type,content`）——中文表头在脚本里更难引用。
   */
  async exportCsv(talker: string, outputDir: string, limit = 0, from?: number, to?: number): Promise<ExportResult> {
    try {
      const read = await readForExport(talker, limit, from, to)
      const meta = exportReadMeta(read, limit)
      if (read.failure) return { success: false, code: 'READ_FAILED', error: 'CSV 导出失败', meta }
      const messages = read.messages
      if (messages.length === 0) {
        return emptyCoverageFailure(meta, '未找到消息', read.shards !== undefined)
      }
      const mediaMap = readMediaManifest(this.ensureOutputDir(outputDir), talker)
      const rows: unknown[][] = []
      for (const m of messages) {
        const time = new Date(m.createTime * 1000).toLocaleString('zh-CN')
        const sender = m.isSend ? '我' : (m.senderUsername || talker)
        const media = mediaFor(mediaMap, m)
        const content = media
          ? mediaContent(m, media)
          : (m.parsedContent || m.rawContent || '')
        rows.push([time, sender, String(m.localType ?? ''), content])
      }
      const dir = this.ensureOutputDir(outputDir)
      const filePath = join(dir, `${talker}_messages.csv`)
      // BOM / 引号 / CRLF 的规则在 utils/csv（联系人导出共用同一份，别在第二处再写一遍）
      writeFileAtomic(filePath, toCsv(['time', 'sender', 'type', 'content'], rows), { fallbackOnBusy: false })
      return { success: true, path: filePath, count: messages.length, meta }
    } catch {
      return { success: false, error: 'CSV 导出失败' }
    }
  }

  async exportHtml(talker: string, outputDir: string, limit = 0, date = '', from?: number, to?: number, quiet = false, options: { fullImages?: boolean; format?: 'html' | 'md'; assetsOnly?: boolean } = {}): Promise<ExportResult> {
    const cleanTalker = String(talker || '').trim()
    if (!cleanTalker || !isTalkerVisible(cleanTalker)) {
      return { success: false, error: '未找到消息' }
    }
    const format = options.format ?? 'html'
    if (format === 'md' && (from !== undefined || to !== undefined)) {
      // 不静默降级成「导出全部」：范围是调用方明确要的，做不到就说出来。
      return { success: false, error: 'markdown 导出暂不支持 --from/--to：请用 --date，或整段导出' }
    }
    try {
      if (from !== undefined || to !== undefined) {
        return this.exportHtmlBasic(talker, outputDir, limit, from, to)
      }
      // Use Python export_chat_html.py for rich HTML with images
      const cfg = configService.getAll()
      const db = cfg.ntDbPath
      const key = cfg.ntKey
      const salt = cfg.ntSalt
      // Derives each message shard's key (WeChat 4.1.12.26+). favPassphrase is
      // the dedicated field, but decryptKey holds the same value and is what
      // `init` writes - without this fallback the shard merge silently stays
      // dormant and exports stop at the first shard's last message.
      const passphrase = configService.get('favPassphrase') || cfg.decryptKey || ''

      if (!db || !key || !salt) {
        if (format === 'md') {
          return { success: false, error: 'markdown 导出需要已配置的数据库与密钥（这条路没有简版回退）' }
        }
        // Fallback: basic HTML
        let fallbackFrom: number | undefined = from
        let fallbackTo: number | undefined = to
        if (date && fallbackFrom === undefined && fallbackTo === undefined) {
          fallbackFrom = parseLocalDateOrIso(date)
          fallbackTo = parseLocalDateOrIso(date, true)
        }
        return this.exportHtmlBasic(talker, outputDir, limit, fallbackFrom, fallbackTo)
      }

      // Resolve Python script path (dist/src/services → package root)
      const script = join(getPackageRoot(), 'scripts', 'export_chat_html.py')

      // Cache dir for image thumbnails
      const cacheDir = cfg.ntDbPath
        ? join(dirname(dirname(dirname(cfg.ntDbPath))), 'cache')
        : ''
      const accountDir = cfg.ntDbPath
        ? dirname(dirname(dirname(cfg.ntDbPath)))
        : ''

      // Resolve display name for filename (prefer remark/nickname over wxid)
      let displayName = ''
      try {
        const sessions = await chatService.listSessions()
        const match = sessions.find(s => s.username === talker)
        if (match?.displayName && match.displayName !== talker) {
          displayName = match.displayName
        }
      } catch {}

      const args: string[] = [script]
      if (format === 'md') {
        // 图片落盘 + 清单。资产目录按 **talker** 命名，好让 json/txt/excel 导出能确定性找到它
        // （它们的文件前缀是 talker，而 md 文件名用的是显示名，不显式指定就对不上）。
        args.push('--format', 'md', '--assets-dir', join(outputDir || './output', `${talker}_assets`))
        if (options.assetsOnly) args.push('--assets-only')
      } else {
        // Paginate: a whole year of chat in one file makes the browser crawl.
        args.push('--per-page', '100')
      }
      const ownWxid = String(cfg.wxid || '').trim()
      const exportCacheDir = cacheDir && existsSync(cacheDir) ? cacheDir : undefined
      const exportAccountDir = accountDir && existsSync(accountDir) ? accountDir : undefined
      if (!quiet) console.log(`  Exporting HTML via Python...`)
      const { stdout } = await execFileAsync(getPythonCommand(), args, {
        // Headroom for the opt-in --full-images path, which resizes hundreds
        // of multi-MB originals and can take several minutes.
        timeout: 900_000,
        maxBuffer: 50 * 1024 * 1024,
        env: createPythonProcessEnv({
          WEFLOW_DB_PATH: db,
          WEFLOW_NT_KEY: key,
          WEFLOW_NT_SALT: salt,
          WEFLOW_TALKER: talker,
          WEFLOW_OWN_WXID: ownWxid || undefined,
          WEFLOW_NT_PASSPHRASE: passphrase || undefined,
          WEFLOW_EXPORT_NAME: displayName || undefined,
          WEFLOW_EXPORT_OUTPUT: outputDir || './output',
          WEFLOW_EXPORT_CACHE_DIR: exportCacheDir,
          WEFLOW_EXPORT_ACCOUNT_DIR: exportAccountDir,
          // Lets custom stickers be decrypted from WeChat's local cache.
          WEFLOW_EMOTICON_SEED: String(cfg.emoticonSeed || '') || undefined,
          // Group rows identify their sender only by wxid; the contact
          // database is what turns that into a name.
          WEFLOW_CONTACT_DB_PATH: cfg.contactDbPath || undefined,
          WEFLOW_CONTACT_KEY: cfg.contactKey || undefined,
          WEFLOW_CONTACT_SALT: cfg.contactSalt || undefined,
          // Off by default: originals are 5-24MB each and downscaling a few
          // hundred of them costs minutes in PIL.
          WEFLOW_FULL_IMAGES: options.fullImages ? '1' : undefined,
          WEFLOW_EXPORT_DATE: date || undefined,
          // Without this the Python path exported the entire history: `--limit`
          // only ever reached the fallback renderer, so a capped export of a
          // busy group silently produced hundreds of files.
          WEFLOW_EXPORT_LIMIT: limit > 0 ? String(limit) : undefined,
        }),
      })

      // Surface Python's progress and diagnostics. Only the trailing JSON
      // summary is machine-read; everything else used to be discarded, so a
      // multi-minute export showed nothing between "Exporting..." and the
      // result - and the sticker seed hint never reached the user at all.
      if (!quiet) {
        for (const raw of stdout.split('\n')) {
          const line = raw.trim()
          if (!line || line.startsWith('{') || line.startsWith('Total messages:')) continue
          if (/^Fetched \d+\/\d+/.test(line)) continue
          console.log(`  ${line}`)
        }
      }

      // Parse JSON result from Python output
      const lines = stdout.split('\n').filter((l: string) => l.trim())
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const result = JSON.parse(lines[i])
          if (result.success && result.files?.length > 0) {
            const total = Number(result.total)
            const meta = buildReadMeta({ shards: result.shards })
            const files: string[] = (Array.isArray(result.files) ? result.files : []).map((f: unknown) => String(f))
            return { success: true, path: files[0], files, count: Number.isFinite(total) ? total : undefined,
                     media: result.media, meta }
          }
        } catch {}
      }

      return { success: false, error: 'Python export succeeded but no output found' }
    } catch (e: any) {
      const failure = safeSubprocessError(e, 'Python export failed')
      if (!quiet) console.error(`  ${failure}`)
      if (date) {
        return { success: false, error: `指定日期导出失败: ${failure}` }
      }
      if (format === 'md') {
        // markdown 没有「简版」：回退成 HTML 会让调用方以为拿到了 .md。失败就是失败。
        return { success: false, error: failure }
      }
      // Fallback to basic HTML：**这条回退不带内嵌图片**，调用方得知道 ——
      // 2026-10-13 实测：Python 因一个 AttributeError 退出后，这里静默回退，
      // 而 CLI 照样打印「✓ 导出成功」，人只会以为导出正常。
      if (!quiet) console.error('  ⚠ 已回退到简版 HTML（不含内嵌图片）')
      return this.exportHtmlBasic(talker, outputDir, limit, from, to)
    }
  }

  /**
   * 只抽媒体（图片与文档落盘 + 清单），不产出正文 —— `export … json|txt|excel --media` 先跑这一步。
   * 与 markdown 导出共用同一条 Python 通路与同一个资产目录，所以清单只有一份。
   *
   * `limit`/`date` 必须跟着调用方走：抽取原本固定按"整个会话"跑，而消费它的 json/txt/excel 是按
   * `--limit` 切片的 —— `--limit 200` 于是把整段历史的媒体都抽出来（文档还要拷成文件），
   * 实测 67 份里只有 33 份落在导出的 200 条里。
   */
  async extractMedia(talker: string, outputDir: string, quiet = false, options: { fullImages?: boolean } = {}, limit = 0, date = ''): Promise<ExportResult> {
    return this.exportHtml(talker, outputDir, limit, date, undefined, undefined, quiet,
      { ...options, format: 'md', assetsOnly: true })
  }

  /** markdown + 图片落盘到 `<output>/<talker>_assets/`（同一条 Python 通路，换个输出形态）。 */
  async exportMarkdown(talker: string, outputDir: string, limit = 0, date = '', from?: number, to?: number, quiet = false, options: { fullImages?: boolean } = {}): Promise<ExportResult> {
    return this.exportHtml(talker, outputDir, limit, date, from, to, quiet, { ...options, format: 'md' })
  }

  private async exportHtmlBasic(talker: string, outputDir: string, limit = 0, from?: number, to?: number): Promise<ExportResult> {
    try {
      const read = await readForExport(talker, limit, from, to)
      const meta = exportReadMeta(read, limit)
      if (read.failure) return { success: false, code: 'READ_FAILED', error: 'HTML 导出失败', meta }
      const messages = read.messages
      if (messages.length === 0) {
        return emptyCoverageFailure(meta, '未找到消息', read.shards !== undefined)
      }

      const html = this.buildHtml(talker, messages)
      const dir = this.ensureOutputDir(outputDir)
      const filePath = join(dir, `${talker}_messages.html`)
      // 写失败返回失败（旧 HTML 原样保留），不把 EISDIR 之类的底层异常抛成未处理错误。
      writeFileAtomic(filePath, html, { fallbackOnBusy: false })
      return { success: true, path: filePath, count: messages.length, meta }
    } catch {
      return { success: false, error: 'HTML 导出失败' }
    }
  }

  async exportExcel(talker: string, outputDir: string, limit = 0, from?: number, to?: number): Promise<ExportResult> {
    try {
      // exceljs is CJS-only, so a dynamic import hands back a namespace whose
      // only member is `default`. `new ExcelJS.Workbook()` on the namespace
      // itself is a TypeError, which the catch below used to swallow into a
      // bare "Excel 导出失败".
      const mod: any = await import('exceljs')
      const ExcelJS = mod.default ?? mod
      const read = await readForExport(talker, limit, from, to)
      const meta = exportReadMeta(read, limit)
      if (read.failure) return { success: false, code: 'READ_FAILED', error: 'Excel 导出失败', meta }
      const messages = read.messages
      if (messages.length === 0) {
        return emptyCoverageFailure(meta, '未找到消息', read.shards !== undefined)
      }

      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('聊天记录')

      sheet.columns = [
        { header: '时间', key: 'time', width: 20 },
        { header: '发送者', key: 'sender', width: 15 },
        { header: '类型', key: 'type', width: 10 },
        { header: '内容', key: 'content', width: 80 },
        { header: '消息ID', key: 'msgId', width: 15 },
        // 有清单时填相对路径（清单由 markdown 导出产生）
        { header: '媒体', key: 'media', width: 40 }
      ]

      const mediaMap = readMediaManifest(this.ensureOutputDir(outputDir), talker)
      for (const m of messages) {
        sheet.addRow({
          time: new Date(m.createTime * 1000).toLocaleString('zh-CN'),
          sender: m.isSend ? '我' : (m.senderUsername || talker),
          type: this.getMessageTypeName(m.localType),
          content: m.parsedContent || m.rawContent || '',
          msgId: m.localId,
          media: mediaLabel(mediaFor(mediaMap, m))
        })
      }

      const dir = this.ensureOutputDir(outputDir)
      const filePath = join(dir, `${talker}_messages.xlsx`)
      // exceljs 只能写文件路径：先写 `.tmp`，确认写完整后再原子换入；失败时清掉临时文件、
      // 上一次成功的 xlsx 原样保留（WF27-16）。
      const tmpPath = `${filePath}.tmp`
      try {
        await workbook.xlsx.writeFile(tmpPath)
        replaceFileAtomic(tmpPath, filePath)
      } catch (error) {
        try { unlinkSync(tmpPath) } catch { /* 临时文件可能根本没创建 */ }
        throw error
      }
      return { success: true, path: filePath, count: messages.length, meta }
    } catch (e: any) {
      // Keep the reason: a bare label turned a one-line library error into an
      // undiagnosable "export failed" for both users and agents.
      const reason = e?.message ? `: ${String(e.message).slice(0, 200)}` : ''
      return { success: false, error: `Excel 导出失败${reason}` }
    }
  }

  private buildHtml(talker: string, messages: Message[]): string {
    const rows = messages.map(m => {
      const time = new Date(m.createTime * 1000).toLocaleString('zh-CN')
      const sender = m.isSend ? '我' : this.escapeHtml(m.senderUsername || talker)
      const contentType = m.localType
      const contentHtml = this.renderMessageContent(m)
      const align = m.isSend ? 'right' : 'left'
      const bgColor = m.isSend ? '#95ec69' : '#ffffff'

      return `<div style="text-align:${align};margin:8px 0;">
        <div style="display:inline-block;background:${bgColor};padding:8px 12px;border-radius:8px;max-width:80%;">
          <div style="font-size:12px;color:#999;">${sender} · ${time}</div>
          <div style="margin-top:4px;white-space:pre-wrap;word-break:break-all;">${contentHtml}</div>
        </div>
      </div>`
    }).join('\n')

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>聊天记录 - ${this.escapeHtml(talker)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f0f0f0; padding: 20px; }
    .container { max-width: 820px; margin: 0 auto; background: #f5f5f5; padding: 20px; border-radius: 12px; }
    .msg-image { color:#888; }
    .msg-image img { max-width:240px; max-height:240px; border-radius:4px; margin-top:6px; display:block; }
    .msg-app { margin:0; }
    .msg-app .app-title { font-size:14px; font-weight:600; color:#333; }
    .msg-app .app-desc { font-size:12px; color:#999; margin-top:2px; }
    .msg-app .app-url { display:block; margin-top:6px; padding:6px 10px; background:#f0f0f0; border-left:3px solid #07c160; text-decoration:none; color:#576b95; border-radius:0 4px 4px 0; font-size:13px; }
    .msg-app .app-file { color:#07c160; font-weight:600; }
    .msg-sys { color:#bbb; font-size:13px; }
    .msg-media { color:#888; }
  </style>
</head>
<body>
  <div class="container">
    <h2 style="text-align:center;">聊天记录 - ${this.escapeHtml(talker)}</h2>
    <p style="text-align:center;color:#999;">共 ${messages.length} 条消息</p>
    ${rows}
  </div>
</body>
</html>`
  }

  private renderMessageContent(m: Message): string {
    switch (m.localType) {
      case 1:
        return this.escapeHtml(m.parsedContent || m.rawContent || '')

      case 3: {
        let html = `<span class="msg-media">[图片]</span>`
        if (m.imageFileName) {
          html = `<span class="msg-media">[图片: ${this.escapeHtml(m.imageFileName)}]</span>`
        }
        if (m.imageBase64) {
          html += `<br><img src="data:image/jpeg;base64,${m.imageBase64}" />`
        }
        return html
      }

      case 34:
        return '<span class="msg-media">[语音]</span>'

      case 43:
        return '<span class="msg-media">[视频]</span>'

      case 47:
        return this.escapeHtml(m.parsedContent || '[表情]')

      case 49: {
        let html = '<div class="msg-app">'
        if (m.appTitle) {
          html += `<div class="app-title">${this.escapeHtml(m.appTitle)}</div>`
        }
        if (m.appDescription) {
          html += `<div class="app-desc">${this.escapeHtml(m.appDescription)}</div>`
        }
        if (m.appUrl) {
          html += `<a class="app-url" href="${this.escapeHtml(m.appUrl)}" target="_blank">${this.escapeHtml(m.appUrl)}</a>`
        }
        html += '</div>'
        if (!m.appTitle && !m.appDescription && !m.appUrl) {
          html = this.escapeHtml(m.parsedContent || '[链接/文件]')
        }
        return html
      }

      case 50:
        return '<span class="msg-media">[语音通话]</span>'

      case 10000:
        return `<span class="msg-sys">${this.escapeHtml(m.parsedContent || '')}</span>`

      default:
        return this.escapeHtml(m.parsedContent || m.rawContent || '')
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  private getMessageTypeName(type: number): string {
    const map: Record<number, string> = {
      1: '文本', 3: '图片', 34: '语音', 42: '名片',
      43: '视频', 47: '表情', 48: '位置', 49: '链接/文件',
      50: '语音通话', 10000: '系统', 10002: '引用'
    }
    return map[type] || `类型${type}`
  }

  private ensureOutputDir(dir: string): string {
    const resolved = dir || './output'
    if (!existsSync(resolved)) {
      mkdirSync(resolved, { recursive: true })
    }
    return resolved
  }
}

export const exportService = new ExportService()
