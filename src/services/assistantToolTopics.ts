/**
 * 助手工具里的**专题空间簇**（2026-12-18）：list_topics / topic_scan / get_topic。
 *
 * 数据来自 `scripts/topic_space.py`（本地专题文件 + 本地来源：聊天 FTS/补充索引、公众号日报、
 * 收藏、待办）。这里只做参数转发与排版；`HANDLED_TOOL_NAMES` 的登记仍在 executeTool。
 * 回话里**不出现** wxid / 原始会话 id —— 只给展示名；`ref` 原文引用留在本地专题文件，
 * 要看去 CLI `weflow-cli topic show`。
 */
import { runPythonJson } from './pythonBridge.js'
import { privacyGate } from './assistantPrivacy.js'
import { boundedToolInteger } from './assistantToolArgs.js'

interface TopicRow {
  id?: string
  name?: string
  status?: string
  total?: number
  newCount?: number
}

interface TopicScanRow {
  id?: string
  name?: string
  new?: number
  total?: number
  bySource?: Record<string, number>
  errors?: string[]
  skipped?: string
}

interface TopicItem {
  key?: string
  source?: string
  title?: string
  text?: string
  when?: number
  why?: string
  read?: boolean
}

interface TopicDetail extends TopicRow {
  lastScanAt?: string
  items?: TopicItem[]
}

interface TopicListPayload {
  success?: boolean
  topics?: TopicRow[]
}

interface TopicScanPayload {
  success?: boolean
  results?: TopicScanRow[]
}

interface TopicShowPayload {
  success?: boolean
  topic?: TopicDetail
}

/** 与 executeTool 的 fail 同一个口径：优先根因，其次拼接，并过隐私脱敏。 */
function failText(what: string, result: { error?: string; stderr?: string }): string {
  const error = String(result.error ?? '').trim()
  const stderr = String(result.stderr ?? '').trim()
  const rootCause = (error + '\n' + stderr)
    .split(/[\n·|]+/)
    .map(s => s.trim())
    .find(s => /(Connection refused|ECONNREFUSED|连不上|timed out|超时|No such file|ModuleNotFound|Permission denied|ECONNRESET)/i.test(s))
  const { safe } = privacyGate.redact(rootCause || [error, stderr].filter(Boolean).join(' · '))
  return `(${what}${safe ? ': ' + safe.slice(0, 160) : ''})`
}

export async function listTopicsTool(): Promise<string> {
  const r = await runPythonJson<TopicListPayload>('topic_space.py', ['--json', 'list'])
  if (!r.ok || !r.data?.success) return failText('读取专题失败', r)
  const topics = Array.isArray(r.data.topics) ? r.data.topics : []
  if (!topics.length) {
    return '(还没有专题——专题是把聊天/公众号/收藏/待办按「一件正在推进的事」汇起来的本地空间；'
      + '可让用户用 `weflow-cli topic create "<名字>" --keywords a,b` 先建一个)'
  }
  return topics.map(t =>
    `· ${t.name}（${t.id}）[${t.status}] ${t.total} 条，未读 ${t.newCount} 条`).join('\n')
}

export async function scanTopicsTool(args: Record<string, any>): Promise<string> {
  const argv = ['--json', 'scan']
  const name = String(args.topic || '').trim()
  if (name) argv.push(name)
  const r = await runPythonJson<TopicScanPayload>('topic_space.py', argv, { timeoutMs: 120_000 })
  if (!r.ok || !r.data?.success) return failText('扫描专题失败', r)
  const results = Array.isArray(r.data.results) ? r.data.results : []
  if (!results.length) return '(没有可扫描的专题；先 list_topics 看有哪些，或让用户建一个)'
  return results.map(x => {
    if (x.skipped) return `· ${x.name}：跳过（${x.skipped}）`
    const src = Object.entries(x.bySource || {}).map(([k, v]) => `${k}+${v}`).join(' ')
    const warn = (x.errors || []).length
      ? `（部分来源不可用：${(x.errors || []).join('；').slice(0, 120)}）` : ''
    return `· ${x.name}（${x.id}）：新增 ${x.new} 条，共 ${x.total} 条`
      + `${src ? `；${src}` : ''}${warn}`
  }).join('\n')
}

export async function readTopicTool(args: Record<string, any>): Promise<string> {
  const limit = boundedToolInteger(args.limit, 30, 100, 'limit')
  const name = String(args.topic || '').trim()
  if (!name) return '(缺少 topic 参数)'
  const r = await runPythonJson<TopicShowPayload>('topic_space.py', ['--json', 'show', name], { timeoutMs: 60_000 })
  if (!r.ok || !r.data?.success) return failText('读取专题失败', r)
  const t: TopicDetail = r.data.topic || {}
  const newOnly = args.new_only === true || args.new_only === 'true'
  const all = Array.isArray(t.items) ? t.items : []
  const items = (newOnly ? all.filter(it => it.read === false) : all).slice(0, limit)
  const head = `专题「${t.name}」（${t.id}）[${t.status}] · 共 ${t.total} 条，未读 ${t.newCount} 条`
    + ` · 上次扫描 ${t.lastScanAt || '从未'}`
  if (!items.length) {
    return `${head}\n${newOnly
      ? '（没有未读——自上次查看以来没有新增；可以 topic_scan 看看有没有新内容进来）'
      : '（这个专题还没有内容；先 topic_scan）'}`
  }
  const lines = items.map((it, i) => {
    const when = it.when ? new Date(it.when * 1000).toISOString().slice(0, 16).replace('T', ' ') : '?'
    const text = String(it.text || '').replace(/\s+/g, ' ').slice(0, 180)
    return `${i + 1}. [${it.source}] ${when} ${String(it.title || '').slice(0, 60)}`
      + (text ? `\n   ${text}` : '')
      + (it.why ? `\n   为什么关联：${it.why}` : '')
  })
  return [head, ...lines].join('\n')
}
