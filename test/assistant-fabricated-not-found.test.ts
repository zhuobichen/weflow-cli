/**
 * D-205：工具明确说"未找到"，答复却给出具体标题/数字/来源 → 顶回去。
 * 真实事故：read_favorite 返回未找到，模型却编了整篇摘要（含 2.5~3.8 倍等），
 * 下一轮又说"没有这篇文章"——前后冲突、严重幻觉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fabricatedAfterNotFound } from '../src/services/assistantGuard.js'
import { receiptForTrace, sanitizeReceipts } from '../src/services/assistantReceipts.js'
import { readFavoriteTool } from '../src/services/assistantToolReceipts.js'
import { chatService } from '../src/services/chatService.js'

test('编造标题+数字 → 拦', () => {
  const r = fabricatedAfterNotFound({
    reply: '我已调用 read_favorite 读取了《大模型推理成本与性能的权衡》。摘要：参数翻倍成本增加 2.5～3.8 倍。',
    toolText: '(收藏中未找到「大模型推理成本与性能的权衡」)',
  })
  assert.ok(r)
  assert.equal(r.mechanism, 'fabricated-after-not-found')
})

test('编造来源 → 拦', () => {
  const r = fabricatedAfterNotFound({
    reply: '你最近收藏的包括：《如何评估大模型表现》（来源：科技洞察）。',
    toolText: '(收藏中未找到相关收藏)',
  })
  assert.ok(r, '书名号标题+来源标注应被拦')
})

test('诚实说没找到 → 不拦', () => {
  const r = fabricatedAfterNotFound({
    reply: '你的收藏里没有找到这篇文章。',
    toolText: '(收藏中未找到「大模型推理成本与性能的权衡」)',
  })
  assert.equal(r, null)
})

test('工具没说未找到 → 不拦（哪怕答复有数字）', () => {
  const r = fabricatedAfterNotFound({
    reply: '你收藏了 12 条，成本增加 2.5 倍。',
    toolText: '共1564条, 前8条:\n· 某文章 (某号) — 摘要',
  })
  assert.equal(r, null, '工具给了内容时不该触发这条')
})

test('空工具结果 → 不拦', () => {
  assert.equal(fabricatedAfterNotFound({ reply: '《某标题》2.5倍', toolText: '' }), null)
})

// ---- 调用级回执（Harness A–F）：摘要/全文、混合命中、控制调用 ----

const hit = (fullText: boolean) => ({
  kind: 'read' as const, tool: 'read_favorite', scope: 11, state: 'hit' as const,
  coverage: 'complete' as const, mayHaveMore: false, fullText,
})

test('回执：只拿到摘要（fullText=false）却说"读了全文" → 拦，并说明只拿到摘要', () => {
  const r = fabricatedAfterNotFound({
    reply: '我已读了《示例乙》全文，文章说增长 2.5 倍。',
    toolText: '「示例乙」内容:\n增长 2.5 倍。',
    receipts: [hit(false)],
  })
  assert.ok(r)
  assert.match(r!.reason, /摘要|fullText/)
  assert.match(r!.message, /没有取到正文全文/)
})

test('回执：取得正文（fullText=true）时"读了全文"是正确表述 → 不拦', () => {
  const r = fabricatedAfterNotFound({
    reply: '我已读了《示例乙》全文，文章说增长 2.5 倍。',
    toolText: '「示例乙」正文:\n……增长 2.5 倍……',
    receipts: [hit(true)],
  })
  assert.equal(r, null)
})

test('回执：诚实说"只拿到摘要、没读全文" → 不拦', () => {
  for (const reply of [
    '我只拿到了摘要，没有读到全文：摘要说增长 2.5 倍。',
    '这个只是摘要，不是全文，增长 2.5 倍。',
    '我无法读取全文，只看到简介里写着增长 2.5 倍。',
  ]) {
    assert.equal(fabricatedAfterNotFound({
      reply, toolText: '「示例乙」内容:\n增长 2.5 倍。', receipts: [hit(false)],
    }), null, `诚实限定不该被拦：${reply}`)
  }
})

test('回执：甲未命中 + 乙命中 → 不因"未找到"或覆盖警告否决乙的真实引用', () => {
  const receipts = [
    { kind: 'read' as const, tool: 'read_favorite', scope: 1, state: 'miss' as const, coverage: 'complete' as const, mayHaveMore: false, fullText: false },
    { kind: 'read' as const, tool: 'read_favorite', scope: 2, state: 'hit' as const, coverage: 'complete' as const, mayHaveMore: false, fullText: false },
  ]
  assert.equal(fabricatedAfterNotFound({
    reply: '甲未找到。《示例乙》记录增长 2.5 倍。',
    toolText: '(收藏中未找到「示例甲」)\n「示例乙」内容:\n增长 2.5 倍。',
    receipts,
  }), null)
  // 覆盖警告里带"不存在"字样，但有同轮读命中：不能触发全局误拦
  assert.equal(fabricatedAfterNotFound({
    reply: '在可读部分，《示例周报》记录增长 2.5 倍。',
    toolText: '《示例周报》记录增长 2.5 倍。\n（覆盖未确认：…不能据此断言全部或不存在）',
    receipts: [{ kind: 'read', tool: 'get_messages', scope: 3, state: 'hit', coverage: 'unverified', mayHaveMore: false, fullText: true }],
  }), null)
})

test('回执：只有控制调用（answer_directly）不构成证据；有具体数字/标题就拦', () => {
  const control = [{ kind: 'control' as const, tool: 'answer_directly', scope: 0 }]
  const r = fabricatedAfterNotFound({
    reply: '已读取收藏文章《示例甲》，涨幅 9.6 倍。',
    toolText: '',
    receipts: control,
  })
  assert.ok(r)
  assert.equal(fabricatedAfterNotFound({
    reply: '这条不需要查本机数据，我按常识回答。',
    toolText: '', receipts: control,
  }), null, '诚实说不用查、没有具体事实 → 不拦')
})

test('回执：旧工具未接回执（unclassified）沿用文本判据，不自动当成功也不全面收紧', () => {
  const unclassified = [{ kind: 'unclassified' as const, tool: 'web_search', scope: 0 }]
  assert.ok(fabricatedAfterNotFound({
    reply: '《示例甲》增长 9.6 倍。',
    toolText: '(未找到相关内容)',
    receipts: unclassified,
  }), '未接回执的旧工具 + 文本明确未找到 → 仍按旧判据拦')
  assert.equal(fabricatedAfterNotFound({
    reply: '《示例甲》增长 9.6 倍。',
    toolText: '搜索到《示例甲》的网页结果，提到增长 9.6 倍。',
    receipts: unclassified,
  }), null, '旧工具文本没有否定信号 → 不误拦')
})

// ---- 复审补强：按对象核对同一对象材料（B3 / S03） ----

const miss = (scope: number, subject?: string) => ({
  kind: 'read' as const, tool: 'read_favorite', scope, state: 'miss' as const,
  coverage: 'complete' as const, mayHaveMore: false, fullText: false,
  ...(subject ? { subject } : {}),
})
const favHit = (scope: number, fullText: boolean, subject?: string) => ({
  kind: 'read' as const, tool: 'read_favorite', scope, state: 'hit' as const,
  coverage: 'complete' as const, mayHaveMore: false, fullText,
  ...(subject ? { subject } : {}),
})
const favToolText = '(收藏中未找到「示例甲」)\n「示例乙」内容:\n增长 2.5 倍。'

test('回执：甲 miss + 乙 hit，却把乙的标题/数字归给甲 → 拦（带 subject 与旧回执都拦）', () => {
  const bad = '甲《示例甲》的记录显示增长 2.5 倍。'
  const withSubjects = [miss(1, '示例甲'), favHit(2, false, '示例乙')]
  const legacy = [miss(1), favHit(2, false)]
  for (const [label, receipts] of [['生产 subject 回执', withSubjects], ['无 subject 旧回执（工具原文兜底）', legacy]] as const) {
    const r = fabricatedAfterNotFound({ reply: bad, toolText: favToolText, receipts })
    assert.ok(r, `${label}：把乙的标题/数字安给甲必须拦`)
    assert.equal(r!.mechanism, 'fabricated-after-not-found')
    assert.match(r!.reason, /示例甲/)
    assert.match(r!.message, /不能把其他对象/)
  }
  // 回复只说短称“甲”也一样拦（生产回执有 subject，旧回执靠工具原文里的占位名）
  for (const receipts of [withSubjects, legacy]) {
    assert.ok(fabricatedAfterNotFound({
      reply: '甲也增长了 2.5 倍。', toolText: favToolText, receipts,
    }), '把乙的数字归给甲的短称句必须拦')
  }
  // 正例：乙的真实内容归给乙，仍可回答
  assert.equal(fabricatedAfterNotFound({
    reply: '甲未找到。《示例乙》记录增长 2.5 倍。', toolText: favToolText, receipts: withSubjects,
  }), null)
})

test('回执：另一对象 fullText=true 不能给仅有摘要的乙背书；同一对象全文仍可回答', () => {
  const toolText = '「示例甲」正文:\n完整正文……增长 3.1 倍。\n「示例乙」内容:\n增长 2.5 倍。'
  const receipts = [favHit(1, true, '示例甲'), favHit(2, false, '示例乙')]
  const legacy = [favHit(1, true), favHit(2, false)]
  for (const [label, rs] of [['生产 subject 回执', receipts], ['无 subject 旧回执（工具原文兜底）', legacy]] as const) {
    const r = fabricatedAfterNotFound({
      reply: '我读了《示例乙》全文，摘要说增长 2.5 倍。', toolText, receipts: rs,
    })
    assert.ok(r, `${label}：乙只有摘要，不能拿甲的全文件背书`)
    assert.match(r!.reason, /摘要|fullText/)
    assert.match(r!.message, /没有取到正文全文/)
  }
  // 工具原文没有对象标记时，也必须有同对象全文；存在任一“仅摘要”命中就不能笼统说读了全文
  assert.ok(fabricatedAfterNotFound({
    reply: '我读了《示例乙》全文，摘要说增长 2.5 倍。', toolText: '内容……增长 2.5 倍。', receipts: legacy,
  }), '未知对象但本轮有仅摘要命中：不能凭另一范围的全文件放行')
  // 正例：甲确实有全文，乙明确说只有摘要 → 不拦
  assert.equal(fabricatedAfterNotFound({
    reply: '我读了《示例甲》全文，甲增长 3.1 倍；乙只有摘要，未读全文。',
    toolText, receipts,
  }), null)
})

test('回执：subject 只用于本轮核对，不进轨迹/对外回执', () => {
  const receipt = { ...favHit(2, false, '示例乙') }
  assert.equal(receipt.subject, '示例乙')
  const traced = receiptForTrace(receipt) as any
  assert.equal(traced.subject, undefined)
  assert.deepEqual(traced, {
    kind: 'read', tool: 'read_favorite', scope: 2, state: 'hit', coverage: 'complete', mayHaveMore: false, fullText: false,
  })
  assert.equal((sanitizeReceipts([receipt])[0] as any).subject, undefined, 'API 回执不透出 subject')
})

test('生产 read_favorite 回执写入 subject，错配时可被守卫按对象拦下', async (t) => {
  t.mock.method(chatService, 'connect', async () => ({ success: true }))
  t.mock.method(chatService, 'getFavorites', async ({ keyword }: any) => keyword === '示例乙'
    ? { success: true, favorites: [{ title: '示例乙', desc: '增长 2.5 倍。' }], total: 1 }
    : { success: true, favorites: [], total: 0 })
  const ctx: any = { receipts: [] }
  await readFavoriteTool({ keyword: '示例甲' }, ctx)
  await readFavoriteTool({ keyword: '示例乙' }, ctx)
  assert.equal(ctx.receipts[0].subject, '示例甲')
  assert.equal(ctx.receipts[0].state, 'miss')
  assert.equal(ctx.receipts[1].subject, '示例乙')
  assert.equal(ctx.receipts[1].state, 'hit')
  assert.equal(ctx.receipts[1].fullText, false)
  const r = fabricatedAfterNotFound({
    reply: '甲《示例甲》的记录显示增长 2.5 倍。', toolText: favToolText, receipts: ctx.receipts,
  })
  assert.ok(r, '生产回执同样按对象拦下错配')
})
