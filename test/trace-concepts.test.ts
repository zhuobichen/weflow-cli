/**
 * `trace_concepts`：两个概念在知识库里怎么关联起来的（EXP-023）。
 *
 * 实测（4.8 万页真实库）：建图 47,986 节点 / 152,591 条边要 1.5 s（热缓存），
 * 而任意两点间的最短路径是 **0.1 ms**。所以这条路不需要图数据库（Jena / RDF）——
 * 难点从来不是性能，是"查询语义怎么定"。
 *
 * 这里钉四件事：能顺着「相关概念」找出多跳路径、没路径时**不等于没关联**、
 * max_hops 生效、以及来源段里的文章名不算概念邻居。
 *
 * 概念名故意用中文三字（`概念甲`…）：单字母会出现在输出的固定文案里
 * （「X」到「Y」的关联路径），indexOf 的顺序断言会被它自己的模板文字骗过去。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { executeTool } from '../src/services/assistantTools.js'
import { AssistantMemory } from '../src/services/assistantMemory.js'

const ctx = { userId: 'trace-test', memory: new AssistantMemory() } as any

function page(name: string, neighbors: string[]): string {
  return `---\ntitle: "${name}"\ntype: concept\ntags: [知识/概念]\n---\n\n`
    + `# ${name}\n\n${name} 的一句定义。\n\n`
    + `## 相关概念\n\n${neighbors.map(n => `- [[${n}]]`).join('\n')}\n`
    + `\n## 来源\n\n- [[2026-03-26-某篇文章]]\n`
}

async function withVault(files: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'trace-'))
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

test('trace_concepts：两跳路径能找出来，且按顺序给全', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['概念乙']),
    '概念乙.md': page('概念乙', ['概念丙']),
    '概念丙.md': page('概念丙', []),
  }, async () => {
    const out = await executeTool('trace_concepts', { from: '概念甲', to: '概念丙' }, ctx)
    assert.match(out, /2 跳/)
    const ia = out.indexOf('1. 概念甲')
    const ib = out.indexOf('2. 概念乙')
    const ic = out.indexOf('3. 概念丙')
    assert.ok(ia >= 0 && ib > ia && ic > ib, `路径顺序不对：${out}`)
  })
})

test('trace_concepts：没路径时不说"没关联"，而是说链更长', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['概念乙']),
    '概念乙.md': page('概念乙', []),
    '概念丙.md': page('概念丙', []),
  }, async () => {
    const out = await executeTool('trace_concepts', { from: '概念甲', to: '概念丙' }, ctx)
    assert.match(out, /没找到/)
    assert.match(out, /不等于「没有关联」/)
    assert.match(out, /max_hops/)
  })
})

test('trace_concepts：max_hops 限制生效（1 跳内到不了 2 跳的目标）', async () => {
  await withVault({
    '概念甲.md': page('概念甲', ['概念乙']),
    '概念乙.md': page('概念乙', ['概念丙']),
    '概念丙.md': page('概念丙', []),
  }, async () => {
    const one = await executeTool('trace_concepts',
      { from: '概念甲', to: '概念丙', max_hops: 1 }, ctx)
    assert.match(one, /没找到/)
    const two = await executeTool('trace_concepts',
      { from: '概念甲', to: '概念丙', max_hops: 2 }, ctx)
    assert.match(two, /2 跳/)
  })
})

test('trace_concepts：同一个概念不装作有路径', async () => {
  await withVault({ '概念甲.md': page('概念甲', []) }, async () => {
    const out = await executeTool('trace_concepts',
      { from: '概念甲', to: '概念甲' }, ctx)
    assert.match(out, /同一个概念/)
  })
})

test('trace_concepts：缺参数要说清缺哪个', async () => {
  await withVault({ '概念甲.md': page('概念甲', []) }, async () => {
    const out = await executeTool('trace_concepts', { from: '概念甲' }, ctx)
    assert.match(out, /缺少 from \/ to/)
  })
})

test('trace_concepts：来源段里的文章名不算概念邻居（不能靠它连过去）', async () => {
  await withVault({
    '概念甲.md': page('概念甲', []),
    '概念乙.md': page('概念乙', []),
  }, async () => {
    // 概念甲的「## 来源」里有一篇文章，但它不是概念——不该被当成路径节点
    const out = await executeTool('trace_concepts',
      { from: '概念甲', to: '2026-03-26-某篇文章' }, ctx)
    assert.match(out, /没找到/)
  })
})
