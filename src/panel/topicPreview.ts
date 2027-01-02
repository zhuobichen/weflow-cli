/** Local panel projection. Reuse the topic readers. Never run scan, --new or a model here. */
import { runPythonJson } from '../services/pythonBridge.js'
import { readTopicToolResult } from '../services/assistantToolTopics.js'

type Topic = { id?: unknown; name?: unknown; total?: unknown; newCount?: unknown; lastScanAt?: unknown }
const idOK = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,159}$/.test(x)
const text = (x: unknown, max: number) => typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const count = (x: unknown) => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null
const missing = { ok: false, code: 'TOPIC_UNAVAILABLE' } as const
const sources = ['chat', 'article', 'favorite', 'todo']

export function topicSelection(body: string): { id?: string; unread?: boolean } | null {
  try {
    const obj = JSON.parse(body)
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
    if (!Object.keys(obj).length) return {}
    if (Object.keys(obj).length === 2 && idOK(obj.id) && typeof obj.unread === 'boolean')
      return { id: obj.id, unread: obj.unread }
  } catch { /* malformed request */ }
  return null
}

function summary(t: Topic) {
  return { id: t.id as string, name: text(t.name, 96) || '未命名专题',
    total: count(t.total), unread: count(t.newCount), lastScan: text(t.lastScanAt, 36) }
}

export async function topicPreview(input: NonNullable<ReturnType<typeof topicSelection>>) {
  if (!input.id) {
    const r = await runPythonJson<{ success?: boolean; topics?: Topic[] }>(
      'topic_space.py', ['--json', 'list'], { timeoutMs: 25_000 })
    if (!r.ok || !r.data?.success || !Array.isArray(r.data.topics)) return missing
    const ids = new Set<string>()
    const rows = r.data.topics.filter(t => {
      if (!t || !idOK(t.id) || ids.has(t.id)) return false
      ids.add(t.id)
      return true
    }).map(summary).sort((a, b) => Number(!!b.unread) - Number(!!a.unread) || b.lastScan.localeCompare(a.lastScan))
    return { ok: true, topics: rows.slice(0, 200), limited: rows.length > 200 || rows.length !== r.data.topics.length }
  }
  const { structured: d } = await readTopicToolResult({ topic: input.id, new_only: input.unread, limit: 100 })
  // topic_space.py also accepts names and unique substrings. Never return such a fallback.
  if (!['ok', 'empty'].includes(d.status) || d.topic.id !== input.id) return missing
  // Upstream v1 may lack scan diagnostics. An old deadline is only a first snapshot.
  const raw = (d as { scanHealth?: Record<string, unknown> }).scanHealth
  const health = Object.fromEntries(sources.map(k => {
    const x = raw?.[k]
    return [k, x === 'attempted' || x === 'failed' || x === 'unavailable' ? x : 'unknown']
  }))
  const items = d.items.map(it => {
    const body = text(it.text, 180)
    return {
      source: sources.includes(it.source) ? it.source : 'other',
      title: text(it.title, 60), read: it.read === true, when: count(it.when),
      excerpt: it.source === 'todo' && (!raw || !/^(上次扫描时|当前状态待核)/.test(body))
        ? '当前状态待核。首次收录：' + body : body,
    }
  })
  return { ok: true, topic: summary({ ...d.topic, total: d.total, newCount: d.newCount }), health, items,
    limited: d.sources.reduce((sum, item) => sum + item.count, 0) > items.length }
}
