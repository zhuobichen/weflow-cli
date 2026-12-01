/**
 * `search_knowledge` 的返回形状（EXP-021 / EXP-026）。
 *
 * 两件真实数据验证才发现的事：
 *   1. 概念页的「## 来源」段此前**从没被返回**（EXP-021 已修）；
 *   2. 返回的"正文"里混着 YAML frontmatter（`title:` / `sources:` …）——
 *      那些是元数据，模型会把它们当页内容复述（EXP-026 已修）。
 *
 * 这里钉住返回形状，避免以后又退回去。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { executeTool } from '../src/services/assistantTools.js'
import { AssistantMemory } from '../src/services/assistantMemory.js'

const ctx = { userId: 'sk-test', memory: new AssistantMemory() } as any

const PAGE = `---
title: "测试概念"
type: concept
tags: [知识/概念]
verified: False
created: 2026-09-28
topics: [AI]
sources: [2026-05-06-某篇文章]
summary_by: card
---

# 测试概念

这是测试概念的一句定义。

## 相关概念

- [[邻居概念]]

## 来源

- [[2026-05-06-某篇文章]] — 某篇文章
`

const NEIGHBOR = `---
title: "邻居概念"
type: concept
---

# 邻居概念

邻居的一句定义。
`

async function withVault(files: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'sk-'))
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

test('search_knowledge：返回的正文里不带 YAML frontmatter', async () => {
  await withVault({
    '测试概念.md': PAGE,
    '邻居概念.md': NEIGHBOR,
  }, async () => {
    const out = await executeTool('search_knowledge', { keyword: '测试概念' }, ctx)
    assert.match(out, /这是测试概念的一句定义/)
    assert.ok(!out.includes('summary_by:'), `frontmatter 不该进正文：${out.slice(0, 300)}`)
    assert.ok(!out.includes('verified:'), 'frontmatter 的元数据字段不该出现')
  })
})

test('search_knowledge：会返回「## 来源」段里的原文锚点', async () => {
  await withVault({
    '测试概念.md': PAGE,
    '邻居概念.md': NEIGHBOR,
  }, async () => {
    const out = await executeTool('search_knowledge', { keyword: '测试概念' }, ctx)
    assert.match(out, /原文来源/)
    assert.match(out, /2026-05-06-某篇文章/)
  })
})

test('search_knowledge：邻居概念带一句定义', async () => {
  await withVault({
    '测试概念.md': PAGE,
    '邻居概念.md': NEIGHBOR,
  }, async () => {
    const out = await executeTool('search_knowledge', { keyword: '测试概念' }, ctx)
    assert.match(out, /邻居概念/)
    assert.match(out, /邻居的一句定义/, '邻居要带 brief，否则模型只能看到名字')
  })
})


// ---- EXP-028：命中多个时要选「最该给的那一页」 ----

function pageNamed(name: string, body = '一句定义。'): string {
  return `---\ntype: concept\n---\n\n# ${name}\n\n${name} 的${body}\n\n## 相关概念\n\n`
}

test('search_knowledge：命中多个时优先选精确同名的页', async () => {
  await withVault({
    // 真实库里的样子：`200个机器学习模型` 在字母序里排在 `机器学习` 前
    '200个机器学习模型.md': pageNamed('200个机器学习模型'),
    'AI辅助机器学习.md': pageNamed('AI辅助机器学习'),
    '机器学习.md': pageNamed('机器学习'),
  }, async () => {
    const out = await executeTool('search_knowledge', { keyword: '机器学习' }, ctx)
    assert.match(out, /「机器学习」概念页/,
      `应该选精确同名的「机器学习」，实际返回：${out.slice(0, 120)}`)
    assert.ok(!out.includes('「200个机器学习模型」概念页'),
      '不能因为字母序就把 200个机器学习模型 当成主概念')
  })
})

test('search_knowledge：没有精确同名时，选更短的那个（越短越泛）', async () => {
  await withVault({
    '强化学习在推荐系统中的应用.md': pageNamed('强化学习在推荐系统中的应用'),
    '强化学习.md': pageNamed('强化学习'),
  }, async () => {
    const out = await executeTool('search_knowledge', { keyword: '强化学习' }, ctx)
    assert.match(out, /「强化学习」概念页/)
  })
})
