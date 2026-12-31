#!/usr/bin/env node
/**
 * 独立下游消费者示例（Node 内置模块，零仓库依赖）：回读离线导出文件。
 *
 * 与 `consume_export.py` 语义一致（WF27-24 / D-297）：读取旧版 raw JSON、`weflow-message/v1`
 * 信封与 JSONL，输出归一化消息 + 覆盖缺口 + 字段缺口。**缺字段时保留不确定性**：
 * 缺失的 `createTime` / 发送者标识 / 内容 / 类型一律标记为 unknown/null 并列入 `missingFields`，
 * 不从显示名、正文或时间邻近值猜测；`coverage` 只是查询元数据，不等于数据库完整。
 *
 * 用法：
 *   node consume_export.mjs <导出文件> [--json]
 * 退出码：0 = 可读（可能有 gaps，看 completeness/gaps）；1 = 读不出来（错误 JSON 带 code）。
 */
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'

const CONSUMER = 'weflow-downstream-offline/v1'
const MESSAGE_TYPES = {
  1: 'text', 3: 'image', 34: 'voice', 42: 'card', 43: 'video', 47: 'emoji',
  48: 'location', 49: 'link', 50: 'call', 10000: 'system', 10002: 'quote',
}
const KNOWN_TYPE_NAMES = new Set([...Object.values(MESSAGE_TYPES), 'other'])
const SEVERE_WARNINGS = new Set(['READ_FAILED', 'RANGE_TRUNCATED_EARLY', 'SHARD_READ_FAILED', 'SHARD_UNREADABLE'])
const MAX_BYTES = 200 * 1024 * 1024

class InputError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.code = code
    this.extra = extra
  }
}

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v)
const isNonEmptyStr = (v) => typeof v === 'string' && v.trim() !== ''
const optNumber = (v) => (isNumber(v) ? Math.trunc(v) : null)

function snapshotMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return {
      reported: false, coverage: null,
      shards: { scanned: null, opened: null, failed: null },
      warnings: [], next: null, failureReported: false,
    }
  }
  const shards = meta.shards && typeof meta.shards === 'object' && !Array.isArray(meta.shards) ? meta.shards : {}
  const warnings = (Array.isArray(meta.warnings) ? meta.warnings : []).filter((w) => typeof w === 'string')
  return {
    reported: true,
    coverage: typeof meta.coverage === 'string' ? meta.coverage : null,
    shards: {
      scanned: optNumber(shards.scanned),
      opened: optNumber(shards.opened),
      failed: optNumber(shards.failed),
    },
    warnings,
    next: typeof meta.next === 'string' ? meta.next : null,
    failureReported: Boolean(meta.failure),
  }
}

function snapshotFailure(data, meta) {
  let raw = data.failure && typeof data.failure === 'object' && !Array.isArray(data.failure) ? data.failure : null
  if (raw === null && meta && typeof meta === 'object' && meta.failure && typeof meta.failure === 'object' && !Array.isArray(meta.failure)) {
    raw = meta.failure
  }
  if (raw === null && meta && typeof meta === 'object' && meta.failure === true) {
    raw = { code: 'READ_FAILED', message: 'meta.failure=true', next: null }
  }
  if (raw === null) return null
  return {
    code: typeof raw.code === 'string' ? raw.code : null,
    message: typeof raw.message === 'string' ? raw.message : null,
    next: typeof raw.next === 'string' ? raw.next : null,
  }
}

function normalizeMessage(item, index) {
  const missing = []
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new InputError('INVALID_MESSAGE', `messages[${index}] 不是对象`)
  }

  let localId = item.localId
  if (!(isNumber(localId) || isNonEmptyStr(localId))) {
    missing.push('localId')
    localId = null
  }

  const isSend = typeof item.isSend === 'boolean' ? item.isSend : null
  if (isSend === null) missing.push('isSend')

  const timeKnown = isNumber(item.createTime)
  const timeVal = timeKnown ? Math.trunc(item.createTime) : null
  if (!timeKnown) missing.push('createTime')

  const senderKnown = isNonEmptyStr(item.senderUsername)
  if (!senderKnown) missing.push('senderUsername')
  const senderDisplay = isNonEmptyStr(item.senderDisplay) ? item.senderDisplay : null

  const mt = item.messageType
  const ltNum = isNumber(item.localType) ? item.localType : null
  if (ltNum === null) missing.push('localType')
  if (!isNonEmptyStr(mt)) missing.push('messageType')
  let msgType
  let typeKnown
  let typeSource
  if (typeof mt === 'string' && KNOWN_TYPE_NAMES.has(mt)) {
    msgType = mt
    typeKnown = true
    typeSource = 'messageType'
  } else if (ltNum !== null && Object.hasOwn(MESSAGE_TYPES, Math.trunc(ltNum))) {
    msgType = MESSAGE_TYPES[Math.trunc(ltNum)]
    typeKnown = true
    typeSource = 'localType'
  } else {
    msgType = 'other'
    typeKnown = false
    typeSource = 'unknown'
  }

  const parsed = item.parsedContent
  const rawc = item.rawContent
  let content
  let contentSource
  let contentKnown
  if (isNonEmptyStr(parsed)) {
    content = parsed
    contentSource = 'parsedContent'
    contentKnown = true
  } else if (isNonEmptyStr(rawc)) {
    content = rawc
    contentSource = 'rawContent'
    contentKnown = true
  } else {
    content = null
    contentSource = 'missing'
    contentKnown = false
  }
  if (!isNonEmptyStr(parsed)) missing.push('parsedContent')
  if (!isNonEmptyStr(rawc)) missing.push('rawContent')

  return {
    index,
    localId,
    isSend,
    time: timeVal,
    timeKnown,
    sender: senderKnown ? item.senderUsername : 'unknown',
    senderKnown,
    senderDisplay,
    type: msgType,
    typeKnown,
    typeSource,
    localType: ltNum === null ? null : Math.trunc(ltNum),
    content,
    contentSource,
    contentKnown,
    missingFields: [...new Set(missing)].sort(),
  }
}

function audit(messages) {
  const counts = {}
  let withMissing = 0
  let totalMissing = 0
  let unknownType = 0
  let noTime = 0
  let noSender = 0
  let noParsed = 0
  let noContent = 0
  for (const m of messages) {
    if (m.missingFields.length) {
      withMissing += 1
      totalMissing += m.missingFields.length
    }
    for (const f of m.missingFields) counts[f] = (counts[f] || 0) + 1
    if (!m.typeKnown) unknownType += 1
    if (!m.timeKnown) noTime += 1
    if (!m.senderKnown) noSender += 1
    if (m.missingFields.includes('parsedContent')) noParsed += 1
    if (!m.contentKnown) noContent += 1
  }
  const missingFieldCounts = {}
  for (const k of Object.keys(counts).sort()) missingFieldCounts[k] = counts[k]
  return {
    messagesWithMissingFields: withMissing,
    totalMissingFieldOccurrences: totalMissing,
    missingFieldCounts,
    messagesWithoutCreateTime: noTime,
    messagesWithoutSenderIdentity: noSender,
    messagesWithoutParsedContent: noParsed,
    messagesWithoutAnyContent: noContent,
    messagesWithUnknownType: unknownType,
  }
}

function gap(code, scope, count) {
  const g = { code, scope }
  if (count !== undefined) g.count = count
  return g
}

function analyze(fmt, schema, meta, coverage, failure, messages, gaps, completeness) {
  const fields = audit(messages)
  if (fields.totalMissingFieldOccurrences > 0) gaps.push(gap('MISSING_FIELDS', 'fields', fields.totalMissingFieldOccurrences))
  if (fields.messagesWithUnknownType > 0) gaps.push(gap('UNKNOWN_TYPE', 'fields', fields.messagesWithUnknownType))
  if (fields.messagesWithoutCreateTime > 0) gaps.push(gap('TIME_BOUNDS_PARTIAL', 'coverage'))
  return {
    consumer: CONSUMER,
    ok: true,
    input: null,
    format: fmt,
    schema,
    recordCount: messages.length,
    completeness,
    coverage,
    meta,
    failure,
    gaps,
    fieldGaps: fields,
    messages,
  }
}

function analyzeEnvelope(data, inputName) {
  const rawMessages = data.messages
  if (!Array.isArray(rawMessages)) throw new InputError('INVALID_ENVELOPE', 'weflow-message/v1 信封缺少 messages 数组')
  if (!rawMessages.length) throw new InputError('EMPTY_EXPORT', '信封里没有消息')
  const messages = rawMessages.map((m, i) => normalizeMessage(m, i))

  const cov = data.coverage && typeof data.coverage === 'object' && !Array.isArray(data.coverage) ? data.coverage : null
  const metaRaw = data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? data.meta : null
  const meta = snapshotMeta(metaRaw)
  const failure = snapshotFailure(data, metaRaw)
  const coverage = {
    reported: cov !== null,
    requestedFrom: cov ? optNumber(cov.requestedFrom) : null,
    requestedTo: cov ? optNumber(cov.requestedTo) : null,
    requestedLimit: cov ? optNumber(cov.requestedLimit) : null,
    returned: cov ? optNumber(cov.returned) : null,
    mayHaveMore: cov && typeof cov.mayHaveMore === 'boolean' ? cov.mayHaveMore : null,
    oldestCreateTime: cov ? optNumber(cov.oldestCreateTime) : null,
    newestCreateTime: cov ? optNumber(cov.newestCreateTime) : null,
  }

  const gaps = []
  const metaCoverage = ['complete', 'partial', 'unverified'].includes(meta.coverage) ? meta.coverage : 'unverified'
  const warnings = meta.reported ? meta.warnings : []
  const failedShards = meta.reported ? meta.shards.failed : null

  let mayHaveMore = (
    coverage.mayHaveMore === true
    || (coverage.requestedLimit !== null && coverage.requestedLimit > 0
      && coverage.returned !== null && coverage.returned >= coverage.requestedLimit)
  )
  if (metaRaw && metaRaw.pagination && typeof metaRaw.pagination === 'object' && metaRaw.pagination.mayHaveMore === true) {
    mayHaveMore = true
  }

  let completeness
  if (cov === null) {
    gaps.push(gap('COVERAGE_MISSING', 'coverage'))
    completeness = mayHaveMore ? 'partial' : 'unverified'
  } else if (!meta.reported) {
    gaps.push(gap('COVERAGE_META_MISSING', 'coverage'))
    completeness = mayHaveMore ? 'partial' : 'unverified'
  } else {
    if (metaCoverage === 'partial') gaps.push(gap('COVERAGE_PARTIAL', 'coverage'))
    else if (metaCoverage === 'unverified') gaps.push(gap('COVERAGE_UNVERIFIED', 'coverage'))
    const seen = new Set()
    for (const w of warnings) {
      if (!seen.has(w)) {
        gaps.push(gap(w, 'coverage'))
        seen.add(w)
      }
    }
    if (failedShards !== null && failedShards > 0) gaps.push(gap('SHARDS_FAILED', 'read'))
    if (failure !== null) gaps.push(gap('FAILURE_REPORTED', 'read'))
    const hard = (
      metaCoverage === 'partial'
      || warnings.some((w) => SEVERE_WARNINGS.has(w))
      || (failedShards !== null && failedShards > 0)
      || failure !== null
      || mayHaveMore
    )
    if (hard) completeness = 'partial'
    else if (metaCoverage === 'unverified') completeness = 'unverified'
    else completeness = 'complete'
  }

  if (mayHaveMore) gaps.push(gap('MAY_HAVE_MORE', 'pagination'))

  const out = analyze('weflow-message/v1', 'weflow-message/v1', meta, coverage, failure, messages, gaps, completeness)
  out.input = inputName
  return out
}

function analyzeRawArray(items, inputName) {
  if (!items.length) throw new InputError('EMPTY_EXPORT', 'JSON 数组为空')
  const messages = items.map((m, i) => normalizeMessage(m, i))
  const coverage = {
    reported: false, requestedFrom: null, requestedTo: null, requestedLimit: null,
    returned: null, mayHaveMore: null, oldestCreateTime: null, newestCreateTime: null,
  }
  const meta = snapshotMeta(null)
  const gaps = [gap('OLD_FORMAT_NO_ENVELOPE', 'format'), gap('COVERAGE_UNKNOWN', 'coverage')]
  const out = analyze('raw-json', 'weflow-export/raw', meta, coverage, null, messages, gaps, 'unverified')
  out.input = inputName
  return out
}

function analyzeJsonl(items, inputName) {
  if (!items.length) throw new InputError('EMPTY_EXPORT', 'JSONL 没有任何消息行')
  const messages = items.map((m, i) => normalizeMessage(m, i))
  const coverage = {
    reported: false, requestedFrom: null, requestedTo: null, requestedLimit: null,
    returned: null, mayHaveMore: null, oldestCreateTime: null, newestCreateTime: null,
  }
  const meta = snapshotMeta(null)
  const gaps = [gap('NO_COVERAGE_METADATA', 'coverage')]
  const out = analyze('jsonl', 'weflow-export-jsonl/v1', meta, coverage, null, messages, gaps, 'unverified')
  out.input = inputName
  return out
}

function consume(path) {
  let st
  try {
    st = statSync(path)
  } catch {
    throw new InputError('NOT_FOUND', `文件不存在：${path}`)
  }
  if (!st.isFile()) throw new InputError('NOT_A_FILE', `不是普通文件：${path}`)
  if (st.size === 0) throw new InputError('EMPTY_FILE', '文件为空')
  if (st.size > MAX_BYTES) throw new InputError('TOO_LARGE', '文件超过 200MB，拒绝整体读入')
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (e) {
    throw new InputError('READ_FAILED', `读取失败：${e?.message || e}`)
  }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1)
  const lower = path.toLowerCase()
  const name = basename(path)
  if (lower.endsWith('.json')) {
    let data
    try {
      data = JSON.parse(raw)
    } catch (e) {
      throw new InputError('INVALID_JSON', `JSON 解析失败：${e?.message || e}`)
    }
    if (Array.isArray(data)) return analyzeRawArray(data, name)
    if (data && typeof data === 'object' && data.schema === 'weflow-message/v1') return analyzeEnvelope(data, name)
    if (data && typeof data === 'object' && Array.isArray(data.messages)) return analyzeRawArray(data.messages, name)
    throw new InputError('UNSUPPORTED_SHAPE', 'JSON 顶层既不是消息数组，也不是 weflow-message/v1 信封')
  }
  if (lower.endsWith('.jsonl')) {
    const items = []
    const lines = raw.split(/\r\n|\n|\r/)
    for (let i = 0; i < lines.length; i += 1) {
      const stripped = lines[i].trim()
      if (!stripped) continue
      let item
      try {
        item = JSON.parse(stripped)
      } catch (e) {
        throw new InputError('INVALID_JSONL', `第 ${i + 1} 行不是合法 JSON：${e?.message || e}`, { line: i + 1 })
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new InputError('INVALID_MESSAGE', `第 ${i + 1} 行不是消息对象`, { line: i + 1 })
      }
      items.push(item)
    }
    return analyzeJsonl(items, name)
  }
  throw new InputError('UNSUPPORTED_FORMAT', `消费者只支持 .json / .jsonl：${lower || '(无扩展名)'}`)
}

const args = process.argv.slice(2)
const asJson = args.includes('--json')
const files = args.filter((a) => a !== '--json')
if (files.length !== 1) {
  console.error('用法: node consume_export.mjs <导出文件> [--json]')
  process.exit(1)
}
const target = files[0]
try {
  const result = consume(target)
  if (asJson) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  } else {
    console.log(`格式: ${result.format} / ${result.schema} / ${result.recordCount} 条 / 完整度: ${result.completeness}`)
    console.log(`缺口: ${result.gaps.map((g) => g.code).join(', ') || '无'}`)
    for (const m of result.messages) {
      const when = m.timeKnown ? String(m.time) : '时间未知'
      const who = m.senderKnown ? m.sender : '发送者未知'
      const what = m.contentKnown ? m.content : '内容未知'
      console.log(`  [${when}] ${who} (${m.type}): ${String(what).slice(0, 80)}`)
    }
  }
  process.exit(0)
} catch (e) {
  const code = e instanceof InputError ? e.code : 'READ_FAILED'
  const extra = e instanceof InputError ? e.extra : {}
  const err = { consumer: CONSUMER, ok: false, input: basename(target), code, error: e?.message || String(e), ...extra }
  if (asJson) process.stdout.write(JSON.stringify(err, null, 2) + '\n')
  else console.error(`✗ 读取失败 [${code}]：${err.error}`)
  process.exit(1)
}
