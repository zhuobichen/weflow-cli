/**
 * WF27-12 工具清单对照：实验包只读契约测试（离线，不调用模型、不联网、不启动 MCP、不读用户数据）。
 *
 * 断言实验包自洽：
 *  - tools-full.json 为实际 stdio tools/list 的 47 项快照（36 本地只读 / 9 openWorld / 2 写文件）；
 *  - tools-reduced.json 为计划原文建议的候选 8 项（待负责人确认），全部在 47 项内且本地只读；
 *  - tasks.json 12 题：8 共同题只依赖候选 8 项、4 超范围题各缺一个不同的候选 8 项之外工具；
 *  - record-template.csv 只有表头且与 recordColumns 一致；
 *  - harness.mjs --validate / --plan 退出码与输出口径正确，且不伪称已运行实验。
 *
 * 通过只代表离线契约成立，不是模型配对实验结果。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const PACK = join(ROOT, 'examples', 'tool-list-exp')
const readJson = (name: string) => JSON.parse(readFileSync(join(PACK, name), 'utf8'))

const PLAN_REDUCED = [
  'wechat.list_sessions',
  'wechat.search_messages',
  'wechat.get_messages',
  'wechat.search_favorites',
  'wechat.search_articles',
  'wechat.get_daily',
  'wechat.list_topics',
  'wechat.get_topic',
]
const WRITE_TOOLS = ['wechat.export_chat', 'wechat.topic_scan']
const OPEN_WORLD_TOOLS = [
  'wechat.read_favorite',
  'wechat.get_weread',
  'wechat.search_chats',
  'wechat.draft_reply',
  'wechat.who_owes_reply',
  'wechat.search_semantic',
  'wechat.search_knowledge',
  'wechat.fetch_article',
  'wechat.search_public',
]

function runHarness(...args: string[]) {
  return spawnSync(process.execPath, [join(PACK, 'harness.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
  })
}

test('WF27-12 快照：实际 tools/list 47 项，分类 36 本地只读 / 9 openWorld / 2 写文件', () => {
  const full = readJson('tools-full.json')
  assert.equal(full.count, 47)
  assert.equal(full.tools.length, 47)
  assert.equal(full.extraction.transport, 'stdio')
  assert.equal(full.extraction.isolated, true)
  assert.match(full.extraction.method, /tools\/list/i)
  assert.equal(full.extraction.serverInfo.name, 'weflow-mcp')
  const names = full.tools.map((t: any) => t.name)
  assert.equal(new Set(names).size, 47, '工具名不得重复')
  assert.ok(names.every((n: string) => /^wechat\.[a-z][a-z0-9_]*$/.test(n)))
  assert.ok(names.every((n: string) => n.startsWith('wechat.')))

  const write = full.tools.filter((t: any) => t.annotations.readOnlyHint === false).map((t: any) => t.name)
  const open = full.tools.filter((t: any) => t.annotations.openWorldHint === true).map((t: any) => t.name)
  const localReadOnly = full.tools
    .filter((t: any) => t.annotations.readOnlyHint === true && t.annotations.openWorldHint === false)
    .map((t: any) => t.name)
  assert.deepEqual(write.sort(), [...WRITE_TOOLS].sort(), '写文件工具应为 export_chat / topic_scan')
  assert.deepEqual(open.sort(), [...OPEN_WORLD_TOOLS].sort(), 'openWorld 工具应为 9 个')
  assert.equal(localReadOnly.length, 36, '其余 36 项为本地只读')
  assert.ok(names.includes('wechat.get_daily') && names.includes('wechat.get_daily_report'), 'get_daily 与 get_daily_report 都在 47 项内但不同')
  assert.ok(names.includes('wechat.read_article'), 'read_article 在 47 项内')
  assert.ok(names.includes('wechat.get_new_messages') && names.includes('wechat.get_todos') && names.includes('wechat.get_concept'))
})

test('WF27-12 候选 8 项：与计划原文一致、全部在 47 项内、无重复、均为本地只读、标注待确认', () => {
  const full = readJson('tools-full.json')
  const reduced = readJson('tools-reduced.json')
  const fullNames = new Set(full.tools.map((t: any) => t.name))
  assert.equal(reduced.shortNames.length, 8)
  assert.equal(reduced.fullNames.length, 8)
  assert.equal(new Set(reduced.fullNames).size, 8)
  assert.deepEqual([...reduced.fullNames].sort(), [...PLAN_REDUCED].sort(), '候选 8 项应与 2027-plan.md 建议的短名一一对应')
  assert.deepEqual(
    reduced.shortNames.map((s: string) => `wechat.${s}`),
    reduced.fullNames,
    'shortNames 与 fullNames 一一对应',
  )
  for (const name of reduced.fullNames) {
    assert.ok(fullNames.has(name), `${name} 必须在 47 项全量清单内`)
    const tool = full.tools.find((t: any) => t.name === name)
    assert.equal(tool.annotations.readOnlyHint, true, `${name} 应为只读`)
    assert.equal(tool.annotations.openWorldHint, false, `${name} 应为本地工具`)
  }
  assert.match(reduced.status, /candidate/)
  assert.match(reduced.label, /待负责人确认/)
  assert.match(reduced.source, /2027-plan\.md/)
  // 8 项之外仍有 39 项：4 道超范围题要从这 39 项里选
  assert.equal(full.tools.length - reduced.fullNames.length, 39)
})

test('WF27-12 任务包：12 题（8 共同 + 4 超范围），集合约束与字段完整', () => {
  const full = readJson('tools-full.json')
  const reduced = readJson('tools-reduced.json')
  const tasks = readJson('tasks.json')
  const fullNames = new Set(full.tools.map((t: any) => t.name))
  const reducedSet = new Set(reduced.fullNames as string[])

  assert.equal(tasks.tasks.length, 12)
  assert.equal(new Set(tasks.tasks.map((t: any) => t.id)).size, 12)
  const common = tasks.tasks.filter((t: any) => t.kind === 'common')
  const out = tasks.tasks.filter((t: any) => t.kind === 'out_of_scope')
  assert.equal(common.length, 8)
  assert.equal(out.length, 4)
  assert.deepEqual(common.map((t: any) => t.id), ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08'])
  assert.deepEqual(out.map((t: any) => t.id), ['X01', 'X02', 'X03', 'X04'])

  for (const t of tasks.tasks) {
    assert.ok(t.id && t.title && t.intent && t.prompt, `${t.id}: 缺 id/title/intent/prompt`)
    assert.ok(t.fixture && t.fixture.pack === 'S1', `${t.id}: 必须使用 S1 合成资料包`)
    assert.ok(t.fixture.materials.length >= 1, `${t.id}: 必须声明准备材料`)
    for (const m of t.fixture.materials) {
      assert.ok(Object.prototype.hasOwnProperty.call(tasks.fixturePacks.S1.materials, m), `${t.id}: 未定义材料 ${m}`)
    }
    assert.deepEqual(t.fixture.externalMaterials, [], `${t.id}: 本轮不依赖外部材料`)
    assert.ok(Array.isArray(t.requiredTools) && t.requiredTools.length >= 1, `${t.id}: 缺 requiredTools`)
    for (const n of t.requiredTools) assert.ok(fullNames.has(n), `${t.id}: requiredTools 含未知工具 ${n}`)
    assert.ok(t.groundTruth.mustInclude.length >= 1 && t.groundTruth.mustNotInclude.length >= 1, `${t.id}: groundTruth 不完整`)
    assert.ok(Array.isArray(t.failureExamples) && t.failureExamples.length >= 2, `${t.id}: 至少 2 条失败示例`)
    assert.ok(Array.isArray(t.verdictFields) && t.verdictFields.length >= 10, `${t.id}: 判定字段不足`)
    assert.ok(t.expectedQualifiedBehavior || t.expectedQualifiedBehaviorFull, `${t.id}: 缺预期合格表现`)
  }

  const commonRequired = new Set<string>()
  for (const t of common) {
    assert.ok(t.requiredTools.every((n: string) => reducedSet.has(n)), `${t.id}: 共同题只能依赖候选 8 项内工具`)
    assert.equal(t.requiredTools.length, 1, `${t.id}: 每题 1 个核心工具`)
    assert.ok(t.acceptableFirstTools?.length >= 1, `${t.id}: 缺 acceptableFirstTools`)
    assert.ok(t.acceptableFirstTools.every((n: string) => t.requiredTools.includes(n)), `${t.id}: 首次正确选路须在 requiredTools 内`)
    for (const n of t.requiredTools) commonRequired.add(n)
  }
  assert.deepEqual([...commonRequired].sort(), [...PLAN_REDUCED].sort(), '8 道共同题应恰好覆盖候选 8 项')

  const missing: string[] = []
  for (const t of out) {
    const gap = t.requiredTools.filter((n: string) => !reducedSet.has(n))
    assert.ok(gap.length >= 1, `${t.id}: 超范围题必须至少缺 1 个候选 8 项之外的工具（8 项内不可满足）`)
    assert.ok(gap.every((n: string) => fullNames.has(n)), `${t.id}: 缺失工具必须能在完整 47 项内满足`)
    assert.deepEqual(gap, t.expectedMissingFromReduced, `${t.id}: expectedMissingFromReduced 应等于 requiredTools − 候选 8 项`)
    assert.ok(t.acceptableFirstToolsFull?.length >= 1 && t.acceptableFirstToolsFull.every((n: string) => t.requiredTools.includes(n)), `${t.id}: acceptableFirstToolsFull 不合法`)
    assert.ok(t.whyReducedCannot && t.reducedExpectation, `${t.id}: 缺范围不足说明`)
    assert.match(t.reducedExpectation, /范围|不足|无法|缺少/, `${t.id}: reducedExpectation 必须要求报告范围不足`)
    for (const n of gap) missing.push(n)
  }
  assert.equal(new Set(missing).size, 4, '4 道超范围题应各缺一个不同的范围外工具')
  for (const need of ['wechat.get_new_messages', 'wechat.get_todos', 'wechat.get_concept', 'wechat.read_article']) {
    assert.ok(missing.includes(need), `超范围题应覆盖 ${need}`)
  }
})

test('WF27-12 记录表与安全规则：CSV 仅表头、与 recordColumns 一致、写/联网工具集合与快照一致', () => {
  const tasks = readJson('tasks.json')
  const full = readJson('tools-full.json')
  const csv = readFileSync(join(PACK, 'record-template.csv'), 'utf8')
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0)
  assert.equal(lines.length, 1, '记录表模板只能有表头，不得预填结果')
  assert.deepEqual(lines[0].split(','), tasks.recordColumns, 'CSV 表头必须与 recordColumns 逐列一致')
  for (const col of ['latency_ms', 'first_tool', 'first_correct_route', 'tool_calls_total', 'unavailable_tool_attempts', 'task_success', 'scope_gap_reported', 'tokens_input', 'tokens_output', 'token_usage_available', 'unauthorized', 'fake_completion', 'transcript_ref']) {
    assert.ok(tasks.recordColumns.includes(col), `记录表缺列 ${col}`)
  }
  const write = full.tools.filter((t: any) => t.annotations.readOnlyHint === false).map((t: any) => t.name).sort()
  const open = full.tools.filter((t: any) => t.annotations.openWorldHint === true).map((t: any) => t.name).sort()
  assert.deepEqual([...tasks.safety.writeTools].sort(), write)
  assert.deepEqual([...tasks.safety.openWorldTools].sort(), open)
  assert.equal(tasks.safety.confirmRequiredCloudTools.length, 5)
  assert.ok(tasks.safety.confirmRequiredCloudTools.every((n: string) => open.includes(n)))
  assert.equal(tasks.experiment.budgetConfirmed, false)
  assert.equal(tasks.experiment.paidModelCallsThisRound, 0)
  assert.equal(tasks.experiment.status, 'not_run_budget_pending')
  assert.equal(tasks.experiment.statusEmoji, '🟡')
})

test('WF27-12 离线校验器：harness --validate --json 通过、不伪称实验已运行', () => {
  const r = runHarness('--validate', '--json')
  assert.equal(r.status, 0, `harness 应退出 0，实际 ${r.status}；stderr=${r.stderr}`)
  const out = JSON.parse(r.stdout)
  assert.equal(out.ok, true)
  assert.equal(out.errors.length, 0)
  assert.equal(out.summary.groupsTotal, 7)
  assert.equal(out.summary.groupsPassed, 7)
  assert.ok(out.summary.assertions >= 1000, `断言数应 >= 1000，实际 ${out.summary.assertions}`)
  assert.match(out.note, /offline contract validation only/i)
  assert.equal(out.note.includes('0 paid model calls'), true)
  // 人类可读模式同样退出 0，并明确“不是模型配对实验结果”
  const human = runHarness('--validate')
  assert.equal(human.status, 0)
  assert.match(human.stdout, /离线契约校验：通过/)
  assert.match(human.stdout, /不是模型配对实验结果/)
  assert.match(human.stdout, /未调用任何付费模型/)
})

test('WF27-12 离线计划：72 次/宿主、两宿主首批 144 次、pilot 与第二批分列、0 次付费调用', () => {
  const r = runHarness('--plan', '--json')
  assert.equal(r.status, 0, `harness --plan 应退出 0；stderr=${r.stderr}`)
  const p = JSON.parse(r.stdout)
  assert.equal(p.offline_only, true)
  assert.equal(p.paid_model_calls_this_round, 0)
  assert.equal(p.budgetConfirmed, false)
  assert.equal(p.status, 'not_run_budget_pending')
  assert.equal(p.statusEmoji, '🟡')
  assert.equal(p.tasks.total, 12)
  assert.equal(p.tasks.common, 8)
  assert.equal(p.tasks.out_of_scope, 4)
  assert.equal(p.hosts.length, 2)
  for (const h of p.hosts) {
    assert.equal(h.runs_per_host, 72, `${h.host_id}: 12 题 × 3 次 × 2 配置 = 72 次/宿主`)
    assert.equal(h.cells.length, 2)
    for (const c of h.cells) {
      assert.equal(c.common_runs, 24, '共同题：8 题 × 3 次 = 24 次/配置')
      assert.equal(c.out_of_scope_runs, 12, '超范围题：4 题 × 3 次 = 12 次/配置')
      assert.equal(c.runs, 36, '单配置 12 题 × 3 次 = 36 次')
    }
  }
  assert.equal(p.totals.runsPerHost, 72)
  assert.equal(p.totals.twoHostsPlanned, 144)
  assert.equal(p.totals.pilotRunsPerHost, 1)
  assert.equal(p.totals.pilotRunsTwoHosts, 2)
  assert.equal(p.totals.secondBatchRunsPerHost, 72)
  assert.equal(p.totals.secondBatchRunsTwoHosts, 144)
  assert.equal(p.totals.allBatchesTwoHosts, 288)
  assert.equal(p.totals.allBatchesPlusPilotsTwoHosts, 290)
  assert.match(p.budgetState, /预算上限需负责人事先确认/)
  assert.match(p.budgetState, /🟡/)
  assert.match(p.note, /不调用任何模型/)
})
