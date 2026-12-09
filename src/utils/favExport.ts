/**
 * 收藏导出的行构造（纯函数，2026-12-09）。
 *
 * 收藏（`favorite.db`）的条目字段比较杂：标题、来源、链接、摘要都可能缺，标题与摘要里
 * 常有换行。CSV 里放进带换行的字段虽然合法（RFC 4180 允许），但**一行一条**是表格的
 * 前提——所以这里统一压成单行，转义交给 `utils/csv`。
 *
 * 拆出来是为了能直接测：命令层只负责取数据、拼文件名、写盘。
 */

export interface FavoriteLike {
  update_time?: number | string
  type_name?: string
  title?: string
  source_name?: string
  link?: string
  desc?: string
}

export interface FavExportOptions {
  /** 类型 id → 中文标签（命令层有一份 FAV_TYPE_IDS 的反查表，传进来避免两处各写一份） */
  typeLabels?: Record<string, string>
  /** 时间格式化（默认 zh-CN 本地时间；测试里注入固定值） */
  formatTime?: (ts: number) => string
}

function oneLine(value: unknown): string {
  return String(value ?? '').replace(/\r?\n/g, ' ').trim()
}

/** 收藏条目 → CSV 的列（顺序与表头一致）。 */
export function favExportRows(items: FavoriteLike[], options: FavExportOptions = {}): string[][] {
  const labels = options.typeLabels ?? {}
  const formatTime = options.formatTime ?? ((ts: number) => new Date(ts * 1000).toLocaleString('zh-CN'))
  return (items || []).map((item) => {
    const ts = Number(item.update_time ?? 0)
    return [
      ts ? formatTime(ts) : '未知时间',
      labels[String(item.type_name ?? '')] || String(item.type_name ?? ''),
      oneLine(item.title || '(无标题)'),
      oneLine(item.source_name || ''),
      oneLine(item.link || ''),
      oneLine(item.desc || ''),
    ]
  })
}

/** CSV 表头（与 `favExportRows` 的列一一对应）。 */
export const FAV_EXPORT_HEADER = ['time', 'type', 'title', 'source', 'link', 'desc']
