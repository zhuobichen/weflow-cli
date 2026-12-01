/**
 * `concept_bridges`：两个概念的**共同相关概念**（EXP-024）。
 *
 * 与 `trace_concepts` 的分工：那个给一条路径，这个给「它们共享哪些邻居」。
 * 两者都只沿「## 相关概念」走，按需读页，不建全量图。
 *
 * 钉四件事：共同邻居能找出来且带两边距离、按「离两边都近」排、没有时不说"无关"、
 * 直连时共同邻居为空但路径由 `trace_concepts` 给。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { executeTool } from '../src/services/assistantTools.js'
import { AssistantMemory } from '../src/services/assistantMemory.js'

const ctx = { userId: 'bridges-test', memory: new AssistantMemory() } as any

function page(name: string, neighbors: string[]): string {
  return `---\ntype: concept\n---\n\n# ${name}\n\n${name} 的定义。\n\n`
    + `## 相关概念\n\n${neighbors.map(n => `- [[${n}]]`).join('\n')}\n`
}

async function withVault(files: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'bridges-'))
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, 'Wiki', 'Concepts', rel)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, 'utf8')
  }
  const saved = process.env.WEFLOW_ASSISTANT_VAULT_DIR
  process.env.WEFLOW_ASSISTANT_VAULT_DIR = root
  try {
    await fn()
  } finally {
    if (saved === undefined) delete process.env.WEFLOW_ASSISTANT_VAULT_DIR
    else process.env.WEFLOW_ASSISTANT_VAULT_DIR = saved
    rmSync(root, { recursive: true, force: true })
  }
}

test('concept_bridges：共同邻居能找出来，并带上到两边的距离', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['共同一']),
    '概念乙.md': page('概念乙', ['共同一']),
    '共同一.md': page('共同一', []),
  }, async () => {
    const out = await executeTool('concept_bridges',
      { a: '概念甲', b: '概念乙' }, ctx)
    assert.match(out, /共同邻居 1 个/)
    assert.match(out, /共同一/)
    assert.match(out, /到「概念甲」1 跳/)
    assert.match(out, /到「概念乙」1 跳/)
  })
})

test('concept_bridges：多个共同邻居按「离两边都近」排（1 跳的排在 2 跳的前）', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['近距离', '远距离']),
    '概念乙.md': page('概念乙', ['近距离', '中继']),
    '中继.md': page('中继', ['远距离']),
    '近距离.md': page('近距离', []),
    '远距离.md': page('远距离', []),
  }, async () => {
    const out = await executeTool('concept_bridges',
      { a: '概念甲', b: '概念乙' }, ctx)
    // 近距离：两边都 1 跳；远距离：到甲 1 跳、到乙 2 跳 → 近距离该排前面
    const near = out.indexOf('近距离')
    const far = out.indexOf('远距离')
    assert.ok(near >= 0 && far > near, `排序不对：${out}`)
  })
})

test('concept_bridges：没有共同邻居时不说"两者无关"', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['甲邻居']),
    '概念乙.md': page('概念乙', ['乙邻居']),
    '甲邻居.md': page('甲邻居', []),
    '乙邻居.md': page('乙邻居', []),
  }, async () => {
    const out = await executeTool('concept_bridges',
      { a: '概念甲', b: '概念乙' }, ctx)
    assert.match(out, /没找到/)
    assert.match(out, /不等于两者无关/)
    assert.match(out, /trace_concepts/)
  })
})

test('concept_bridges：直接相连时共同邻居可以为空（路径交给 trace_concepts）', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['概念乙']),
    '概念乙.md': page('概念乙', []),
  }, async () => {
    const out = await executeTool('concept_bridges',
      { a: '概念甲', b: '概念乙' }, ctx)
    // 甲直连乙：乙是 1 跳可达，但「共同邻居」要排除两端自己 → 空
    assert.match(out, /没找到|共同邻居 0 个/)
  })
})

test('concept_bridges：缺参数与同一个概念都要说清', async () => {
  await withVault({ '概念甲.md': page('概念甲', []) }, async () => {
    const missing = await executeTool('concept_bridges', { a: '概念甲' }, ctx)
    assert.match(missing, /缺少 a \/ b/)
    const same = await executeTool('concept_bridges',
      { a: '概念甲', b: '概念甲' }, ctx)
    assert.match(same, /不需要找桥接/)
  })
})

test('concept_bridges：来源段里的文章名不算邻居（不能当桥）', async () => {
  const withSource = `---\ntype: concept\n---\n\n# 概念甲\n\n定义。\n\n## 相关概念\n\n`
    + `- [[共同一]]\n\n## 来源\n\n- [[2026-03-26-某篇文章]]\n`
  await withVault({
    '概念甲.md': withSource,
    '概念乙.md': page('概念乙', ['2026-03-26-某篇文章']),
    '共同一.md': page('共同一', []),
  }, async () => {
    const out = await executeTool('concept_bridges',
      { a: '概念甲', b: '概念乙' }, ctx)
    assert.ok(!out.includes('2026-03-26-某篇文章'),
      `来源段的文章名不该被当成桥：${out}`)
  })
})
