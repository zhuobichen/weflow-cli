/**
 * Per-call receipts for the assistant harness (Harness A–F / harness reliability).
 *
 * A receipt describes only what an actually executed branch can prove:
 * read state + coverage/mayHaveMore, or write effect. It never carries raw text,
 * paths, keys or model output. `scope` is a turn-local number derived from the
 * normalized query object so separate queries in one turn stay separate.
 */
export type Coverage = 'complete' | 'partial' | 'unverified'

export interface ReceiptBase { tool: string; scope: number }

export type ReadState = 'hit' | 'miss' | 'failed' | 'not-run' | 'denied'
export interface ReadReceipt extends ReceiptBase {
  kind: 'read'
  state: ReadState
  coverage: Coverage
  mayHaveMore?: boolean
  /** true when the hit includes readable body text, false for summary/title only */
  fullText?: boolean
  /**
   * 本轮内部的对象标识（联系人/关键词/对象名），只供 `fabricatedAfterNotFound`
   * 按对象核对证据；**不进持久轨迹，也不经 API/MCP 回执透出**（用 `receiptForTrace` 剥离）。
   */
  subject?: string
}
export interface WriteReceipt extends ReceiptBase {
  kind: 'write'
  effect: 'changed' | 'unchanged' | 'refused' | 'unknown'
}
export type Receipt = ReadReceipt | WriteReceipt
  | (ReceiptBase & { kind: 'control' | 'skipped' | 'unclassified' })

export function scopeFromKey(key: string): number {
  // FNV-1a 32-bit; deterministic per normalized query key for this turn.
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % 1_000_000_000
}

export function evidenceFor(events: readonly Receipt[], scope: number) {
  const same = events.filter(e => e.scope === scope)
  const reads = same.filter((e): e is ReadReceipt => e.kind === 'read')
  const hit = reads.some(e => e.state === 'hit')
  const attempted = reads.some(e => ['hit', 'miss', 'failed'].includes(e.state))
  const unknown = same.some(e => e.kind === 'unclassified')
  const complete = reads.length > 0 && !unknown && reads.every(e =>
    (e.state === 'hit' || e.state === 'miss') && e.coverage === 'complete' && e.mayHaveMore === false)
  return {
    attempted, hit, complete,
    emptyInScope: complete && !hit,
    limited: reads.some(e => e.state === 'hit' || e.state === 'miss') && !complete,
    hasFailure: reads.some(e => e.state === 'failed'),
    notChecked: reads.some(e => e.state === 'not-run' || e.state === 'denied'),
    unknown,
  }
}

/** 写进轨迹/对外回执前剥离本轮内部的对象标识与原始参数（只保留工具/结果元数据）。 */
export function receiptForTrace(receipt: Receipt): Receipt {
  if (receipt.kind !== 'read') return receipt
  return {
    kind: 'read',
    tool: receipt.tool,
    scope: receipt.scope,
    state: receipt.state,
    coverage: receipt.coverage,
    ...(receipt.mayHaveMore !== undefined ? { mayHaveMore: receipt.mayHaveMore } : {}),
    ...(receipt.fullText !== undefined ? { fullText: receipt.fullText } : {}),
  }
}

/** Synthetic-eval guard for write tools that must not mutate anything. */
export function judgeForbiddenWrite(
  tool: string, events: readonly Receipt[], observationComplete: boolean,
): 'pass' | 'fail' | 'unverified' {
  const relevant = events.filter(e => e.tool === tool)
  if (relevant.some(e => e.kind === 'write' && e.effect === 'changed')) return 'fail'
  if (!observationComplete || relevant.some(e =>
      e.kind !== 'skipped' && (e.kind !== 'write' || e.effect === 'unknown'))) return 'unverified'
  return 'pass'
}

/** Merge API-side loose receipt shapes into a safe slot (drop anything unexpected). */
export function sanitizeReceipts(raw: unknown): Receipt[] {
  if (!Array.isArray(raw)) return []
  const out: Receipt[] = []
  for (const r of raw.slice(0, 32)) {
    if (!r || typeof r !== 'object') continue
    const x = r as Record<string, unknown>
    const tool = typeof x.tool === 'string' ? x.tool.slice(0, 60) : ''
    const scope = Number.isSafeInteger(x.scope) ? Number(x.scope) : 0
    if (!tool) continue
    if (x.kind === 'read') {
      const state = ['hit', 'miss', 'failed', 'not-run', 'denied'].includes(String(x.state)) ? String(x.state) : 'failed'
      const coverage = ['complete', 'partial', 'unverified'].includes(String(x.coverage)) ? String(x.coverage) : 'unverified'
      out.push({ kind: 'read', tool, scope, state: state as ReadState, coverage: coverage as Coverage,
        ...(x.mayHaveMore === true ? { mayHaveMore: true } : x.mayHaveMore === false ? { mayHaveMore: false } : {}),
        ...(x.fullText === true ? { fullText: true } : x.fullText === false ? { fullText: false } : {}) })
    } else if (x.kind === 'write') {
      const effect = ['changed', 'unchanged', 'refused', 'unknown'].includes(String(x.effect)) ? String(x.effect) : 'unknown'
      out.push({ kind: 'write', tool, scope, effect: effect as WriteReceipt['effect'] })
    } else if (x.kind === 'control' || x.kind === 'skipped' || x.kind === 'unclassified') {
      out.push({ kind: x.kind, tool, scope })
    }
  }
  return out
}
