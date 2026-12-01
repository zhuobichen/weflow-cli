/**
 * `read_article`：从概念页的「## 来源」下钻到原文（EXP-022）。
 *
 * 这条工具是"概念 → 原文"那段路的最后一个缺口：`search_knowledge` 已经把来源标题
 * （`2026-03-26-文章名`）给出来了，但没有工具能按它把正文读出来。
 *
 * 钉四件事：能读到正文、同标题多篇时**不替用户挑**、找不到要说清、格式不对要提示。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { executeTool } from '../src/services/assistantTools.js'
import { AssistantMemory } from '../src/services/assistantMemory.js'

const ctx = { userId: 'read-article-test', memory: new AssistantMemory() } as any

async function withRoot(files: Record<string, string>, fn: () => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'readart-'))
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, 'utf8')
  }
  const saved = process.env.WEFLOW_OUTPUT_DIR
  process.env.WEFLOW_OUTPUT_DIR = root
  try {
    await fn()
  } finally {
    if (saved === undefined) delete process.env.WEFLOW_OUTPUT_DIR
    else process.env.WEFLOW_OUTPUT_DIR = saved
    rmSync(root, { recursive: true, force: true })
  }
}

const ARTICLE = '---\ntitle: "某文章"\n---\n\n## 正文\n\n这是正文内容，用来验证能读到全文。\n'

test('read_article：按「日期-标题」读到正文（文件名带公众号前缀）', async () => {
  await withRoot({ 'biz-daily/2026-03-26/AI/某公众号-测试文章.md': ARTICLE }, async () => {
    const out = await executeTool('read_article', { source: '2026-03-26-测试文章' }, ctx)
    assert.match(out, /这是正文内容/)
    assert.match(out, /2026-03-26/)
    assert.ok(!out.includes('title:'), 'frontmatter 不该混进正文')
  })
})

test('read_article：同一标题命中多篇时列出候选，不替用户挑', async () => {
  await withRoot({
    'biz-daily/2026-03-26/AI/甲号-同名文章.md': ARTICLE,
    'biz-daily/2026-03-26/新闻/乙号-同名文章.md': ARTICLE,
  }, async () => {
    const out = await executeTool('read_article', { source: '2026-03-26-同名文章' }, ctx)
    assert.match(out, /没替你挑/)
    assert.match(out, /甲号-同名文章/)
    assert.match(out, /乙号-同名文章/)
    assert.ok(!out.includes('这是正文内容'), '多篇时不该擅自返回其中一篇的正文')
  })
})

test('read_article：找不到时要说清是"这个日期里没有"', async () => {
  await withRoot({ 'biz-daily/2026-03-26/AI/某公众号-另一篇.md': ARTICLE }, async () => {
    const out = await executeTool('read_article', { source: '2026-03-26-不存在标题' }, ctx)
    assert.match(out, /没找到/)
    assert.match(out, /2026-03-26/)
  })
})

test('read_article：两处原文根都查过之后才说没找到', async () => {
  await withRoot({}, async () => {
    const out = await executeTool('read_article', { source: '2026-01-01-任意' }, ctx)
    assert.match(out, /没找到/)
    assert.match(out, /biz-daily 与 Vault 的 Sources 两处/,
      '文案必须说清查过哪两处，否则读者会以为只查了日报目录')
    assert.match(out, /get_daily_report/)
  })
})

test('read_article：source 格式不对时明确说格式，而不是当"没找到"', async () => {
  await withRoot({}, async () => {
    const out = await executeTool('read_article', { source: '随便一个标题' }, ctx)
    assert.match(out, /YYYY-MM-DD-标题/)
    assert.ok(!out.includes('没找到'), '格式错与"找不到"是两件事，不能混成一句')
  })
})

test('read_article：超长正文按 max_chars 截断并说明还有多少', async () => {
  const long = '---\n---\n## 正文\n\n' + '字'.repeat(500)
  await withRoot({ 'biz-daily/2026-03-26/AI/号-长文.md': long }, async () => {
    const out = await executeTool('read_article', { source: '2026-03-26-长文', max_chars: 100 }, ctx)
    assert.match(out, /已截断/)
    assert.match(out, /全文 500 字/)
  })
})


// ---- EXP-025：两处原文根 + 截断容忍 ----

test('read_article：biz-daily 没有时，去 Vault 的 Sources 里找（历史文章）', async () => {
  await withRoot({
    'wechat-vault/Sources/WeChat/2026-01-19/新闻/某号-历史文章.md': ARTICLE,
  }, async () => {
    const out = await executeTool('read_article', { source: '2026-01-19-历史文章' }, ctx)
    assert.match(out, /这是正文内容/, '历史原文在 Sources 里，必须能读到')
  })
})

test('read_article：长标题在文件名里被截断时，用前 20 字唯一前缀接上', async () => {
  const longTitle = '这是一个非常长非常长的标题它一定会在文件名里被截断掉后半截'
  const truncated = longTitle.slice(0, 20)
  await withRoot({
    [`wechat-vault/Sources/WeChat/2026-02-02/AI/某号-${truncated}.md`]: ARTICLE,
  }, async () => {
    const out = await executeTool('read_article', { source: `2026-02-02-${longTitle}` }, ctx)
    assert.match(out, /这是正文内容/, '截断容忍要能接上')
  })
})

test('read_article：前缀匹配出多篇时不猜，列候选', async () => {
  const longTitle = '又一个很长很长的标题它会在文件名里被截断成前半段的样子'
  const truncated = longTitle.slice(0, 20)
  await withRoot({
    [`wechat-vault/Sources/WeChat/2026-02-03/AI/甲号-${truncated}.md`]: ARTICLE,
    [`wechat-vault/Sources/WeChat/2026-02-03/新闻/乙号-${truncated}.md`]: ARTICLE,
  }, async () => {
    const out = await executeTool('read_article', { source: `2026-02-03-${longTitle}` }, ctx)
    assert.match(out, /没找到|没替你挑/, `前缀多篇时不能猜：${out}`)
  })
})
