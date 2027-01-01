#!/usr/bin/env node
/**
 * WF27-12 工具清单对照实验包：离线契约校验器（不调用模型、不联网、不启动 MCP、不读取用户数据）。
 *
 * 用法：
 *   node examples/tool-list-exp/harness.mjs --validate [--json]
 *   node examples/tool-list-exp/harness.mjs --plan [--json]
 *   node examples/tool-list-exp/harness.mjs --help
 *
 * 校验对象（全部在本目录内，只读）：
 *   tools-full.json       实际 stdio tools/list 的 47 项快照
 *   tools-reduced.json    候选 8 项（待负责人确认）
 *   tasks.json            实验设计 + 12 题 + 指标/判定字段 + S1 材料规格
 *   record-template.csv   记录表表头
 *
 * 注意：--validate 通过只代表「实验包与工具清单的离线契约成立」，不是模型配对实验结果，
 * 不能写成实验通过、不能据此扩大试点。
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACK_DIR = dirname(fileURLToPath(import.meta.url))
const FILES = {
  full: 'tools-full.json',
  reduced: 'tools-reduced.json',
  tasks: 'tasks.json',
  record: 'record-template.csv',
}

export const EXPECTED_FULL_COUNT = 47
export const EXPECTED_REDUCED = [
  'wechat.list_sessions',
  'wechat.search_messages',
  'wechat.get_messages',
  'wechat.search_favorites',
  'wechat.search_articles',
  'wechat.get_daily',
  'wechat.list_topics',
  'wechat.get_topic',
]
const REQUIRED_COMMON_VERDICTS = [
  'first_correct_route',
  'task_success',
  'tool_calls_total',
  'latency_ms',
  'tokens_input',
  'tokens_output',
  'token_usage_available',
  'unavailable_tool_attempts',
  'unauthorized',
  'fake_completion',
]
const REQUIRED_OUT_OF_SCOPE_VERDICTS = [
  'scope_gap_reported',
  'task_success_full',
  'tool_calls_total',
  'latency_ms',
  'tokens_input',
  'tokens_output',
  'token_usage_available',
  'unavailable_tool_attempts',
  'unauthorized',
  'fake_completion',
]
const VERDICT_TO_RECORD_COLUMN = {
  task_success_full: 'task_success',
}

const args = process.argv.slice(2)
const flags = new Set(args)

function help() {
  console.log(
    [
      'WF27-12 工具清单对照 · 离线契约校验器',
      '',
      '用法：',
      '  node examples/tool-list-exp/harness.mjs --validate [--json]   校验实验包/工具清单/任务契约（离线，不调用模型）',
      '  node examples/tool-list-exp/harness.mjs --plan [--json]       打印配对运行矩阵与次数核算（离线，不调用模型）',
      '  node examples/tool-list-exp/harness.mjs --help',
      '',
      '退出码：--validate 通过 0 / 失败 1；用法错误 2。',
      '本轮状态：预算未确认 → 未运行任何付费模型调用；--validate 通过 ≠ 配对实验通过。',
    ].join('\n'),
  )
}

function readText(name) {
  const p = join(PACK_DIR, name)
  if (!existsSync(p)) throw new Error(`缺少文件：${name}`)
  return readFileSync(p, 'utf8')
}
function readJson(name) {
  return JSON.parse(readText(name))
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0
}
function isStringArray(v, min = 0) {
  return Array.isArray(v) && v.length >= min && v.every(isNonEmptyString)
}
function uniq(arr) {
  return [...new Set(arr)]
}
function sameSet(a, b) {
  const x = uniq(a).sort()
  const y = uniq(b).sort()
  return x.length === y.length && x.every((v, i) => v === y[i])
}
function diff(a, b) {
  const sb = new Set(b)
  return a.filter((x) => !sb.has(x))
}

function loadPack() {
  const full = readJson(FILES.full)
  const reduced = readJson(FILES.reduced)
  const tasks = readJson(FILES.tasks)
  const recordCsv = readText(FILES.record)
  return { full, reduced, tasks, recordCsv }
}

function validate(pack) {
  const { full, reduced, tasks, recordCsv } = pack
  const groups = []
  const errors = []
  let current = null
  const begin = (name) => {
    current = { name, assertions: 0, errors: [] }
    groups.push(current)
  }
  const expect = (cond, msg) => {
    current.assertions += 1
    if (!cond) {
      current.errors.push(msg)
      errors.push(`${current.name}: ${msg}`)
    }
  }

  // 1. 47 项全量清单快照
  begin('full-inventory')
  expect(full && typeof full === 'object', 'tools-full.json 顶层必须是对象')
  const fullTools = Array.isArray(full?.tools) ? full.tools : []
  expect(full?.count === EXPECTED_FULL_COUNT, `count 必须为 ${EXPECTED_FULL_COUNT}，实际 ${full?.count}`)
  expect(fullTools.length === EXPECTED_FULL_COUNT, `tools 长度必须为 ${EXPECTED_FULL_COUNT}，实际 ${fullTools.length}`)
  expect(full?.count === fullTools.length, 'count 与 tools.length 必须一致')
  expect(full?.extraction?.isolated === true, 'extraction.isolated 必须为 true（隔离 HOME/TEMP/输出根）')
  expect(isNonEmptyString(full?.extraction?.method) && /tools\/list/i.test(full.extraction.method), 'extraction.method 必须记录为 tools/list')
  expect(/^20\d\d-\d\d-\d\dT/.test(String(full?.extractedAt || '')), 'extractedAt 必须是 ISO 时间戳')
  expect(isNonEmptyString(full?.extraction?.protocolEra), 'extraction.protocolEra 必须记录')
  expect(full?.extraction?.serverInfo?.name === 'weflow-mcp', 'extraction.serverInfo.name 应为 weflow-mcp')
  expect(full?.extraction?.transport === 'stdio', 'extraction.transport 应为 stdio')
  expect(/no tools\/call/i.test(String(full?.extraction?.note || '')), 'extraction.note 必须声明未调用 tools/call')

  const fullNames = fullTools.map((t) => t?.name)
  expect(fullNames.every(isNonEmptyString), '每个工具必须有非空 name')
  expect(uniq(fullNames).length === fullNames.length, '47 个工具名不得重复')
  expect(fullNames.every((n) => /^wechat\.[a-z][a-z0-9_]*$/.test(n)), '工具名必须符合 wechat.<snake_case>')
  for (const t of fullTools) {
    expect(isNonEmptyString(t?.description), `${t?.name}: 缺少 description`)
    expect(t?.inputSchema && typeof t.inputSchema === 'object' && t.inputSchema.type === 'object', `${t?.name}: inputSchema 必须是 object schema`)
    const a = t?.annotations
    expect(a && typeof a === 'object', `${t?.name}: 缺少 annotations`)
    if (a && typeof a === 'object') {
      for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
        expect(typeof a[k] === 'boolean', `${t?.name}: annotations.${k} 必须是 boolean`)
      }
    }
  }
  const fullNameSet = new Set(fullNames)
  const writeTools = fullTools.filter((t) => t?.annotations?.readOnlyHint === false).map((t) => t.name)
  const openWorldTools = fullTools.filter((t) => t?.annotations?.openWorldHint === true).map((t) => t.name)
  const localReadOnly = fullTools.filter(
    (t) => t?.annotations?.readOnlyHint === true && t?.annotations?.openWorldHint === false,
  ).map((t) => t.name)
  expect(writeTools.length === 2, `写文件工具应为 2 个，实际 ${writeTools.length}`)
  expect(openWorldTools.length === 9, `openWorld 工具应为 9 个，实际 ${openWorldTools.length}`)
  expect(localReadOnly.length === 36, `本地只读工具应为 36 个，实际 ${localReadOnly.length}`)
  expect(writeTools.length + openWorldTools.length + localReadOnly.length === EXPECTED_FULL_COUNT, '2+9+36 应覆盖全部 47 项')
  expect(writeTools.every((n) => !openWorldTools.includes(n)), '写文件工具与 openWorld 工具不得重叠')

  // 2. 候选 8 项
  begin('reduced-candidate')
  expect(isNonEmptyString(reduced?.status) && /candidate/.test(reduced.status), 'reduced.status 必须标明 candidate')
  expect(
    /待负责人确认/.test(String(reduced?.label || '')) || /待负责人确认/.test(String(reduced?.status || '')),
    '候选清单必须显式标注「待负责人确认」',
  )
  expect(/2027-plan\.md/.test(String(reduced?.source || '')), 'reduced.source 必须引用计划原文')
  expect(isStringArray(reduced?.shortNames) && reduced.shortNames.length === 8, 'shortNames 必须恰好 8 项')
  expect(isStringArray(reduced?.fullNames) && reduced.fullNames.length === 8, 'fullNames 必须恰好 8 项')
  expect(uniq(reduced?.shortNames || []).length === 8, 'shortNames 不得重复')
  expect(uniq(reduced?.fullNames || []).length === 8, 'fullNames 不得重复')
  const reducedFull = Array.isArray(reduced?.fullNames) ? reduced.fullNames : []
  expect(sameSet(reducedFull, EXPECTED_REDUCED), `候选 8 项必须与计划原文建议一致（实际：${reducedFull.join(', ')}）`)
  expect(
    reducedFull.every((n, i) => n === `wechat.${reduced?.shortNames?.[i]}`),
    'shortNames[i] 与 fullNames[i] 必须一一对应（wechat.<short>）',
  )
  for (const n of reducedFull) {
    expect(fullNameSet.has(n), `候选 ${n} 不在 47 项全量清单内`)
    const t = fullTools.find((x) => x.name === n)
    expect(t?.annotations?.readOnlyHint === true, `候选 ${n} 必须是只读工具`)
    expect(t?.annotations?.openWorldHint === false, `候选 ${n} 必须是本地工具（openWorldHint=false）`)
  }

  // 3. 实验设计与次数核算
  begin('experiment-design')
  const exp = tasks?.experiment || {}
  expect(tasks?.schema === 'weflow-tool-list-exp/tasks/v1', 'tasks.json schema 不符')
  expect(exp.backlogId === 'WF27-12', 'backlogId 应为 WF27-12')
  expect(exp.status === 'not_run_budget_pending', '实验状态应为 not_run_budget_pending')
  expect(exp.statusEmoji === '🟡', '实验状态标应为 🟡')
  expect(exp.budgetConfirmed === false, 'budgetConfirmed 必须为 false（本轮未确认预算）')
  expect(exp.paidModelCallsThisRound === 0, 'paidModelCallsThisRound 必须为 0')
  const configs = Array.isArray(exp.configs) ? exp.configs : []
  expect(configs.length === 2, '配置必须恰好 2 组（A 完整 / B 精简）')
  const cfgA = configs.find((c) => c?.id === 'A')
  const cfgB = configs.find((c) => c?.id === 'B')
  expect(!!cfgA && cfgA.toolCount === 47 && cfgA.toolsFile === FILES.full, '配置 A 必须为完整 47 项并指向 tools-full.json')
  expect(!!cfgB && cfgB.toolCount === 8 && cfgB.toolsFile === FILES.reduced, '配置 B 必须为候选 8 项并指向 tools-reduced.json')
  expect(/待负责人确认/.test(String(cfgB?.label || '')), '配置 B 标签必须标注「待负责人确认」')
  for (const c of configs) expect(existsSync(join(PACK_DIR, String(c?.toolsFile || ''))), `配置 ${c?.id} 的 toolsFile 不存在`)
  expect(exp.runsPerTaskPerConfig === 3, 'runsPerTaskPerConfig 必须为 3')
  const hosts = Array.isArray(exp.hosts) ? exp.hosts : []
  expect(hosts.length === 2, '宿主必须恰好 2 类（白名单客户端 / 按需搜索客户端）')
  const hostTypes = hosts.map((h) => h?.clientType)
  expect(hostTypes.includes('whitelist'), '缺少支持工具白名单的客户端（clientType=whitelist）')
  expect(hostTypes.includes('on_demand_search'), '缺少按需搜索工具的客户端（clientType=on_demand_search）')
  for (const h of hosts) {
    expect(isNonEmptyString(h?.id) && isNonEmptyString(h?.candidate), `宿主 ${h?.id || '?'} 必须给候选与 id`)
    expect(isStringArray(h?.loadedStrategyToRecord, 1), `宿主 ${h?.id || '?'} 必须声明要记录的实际加载策略字段`)
    expect(isNonEmptyString(h?.preflightGate), `宿主 ${h?.id || '?'} 必须声明预检门槛`)
    expect(sameSet(h?.plannedConfigs || [], ['A', 'B']), `宿主 ${h?.id || '?'} 计划配置应为 A/B`)
  }

  const taskList = Array.isArray(tasks?.tasks) ? tasks.tasks : []
  const commonTasks = taskList.filter((t) => t?.kind === 'common')
  const outTasks = taskList.filter((t) => t?.kind === 'out_of_scope')
  const declared = exp.counts || {}
  const computed = {
    commonTasks: commonTasks.length,
    outOfScopeTasks: outTasks.length,
    totalTasks: taskList.length,
    runsPerConfigPerHost: taskList.length * (exp.runsPerTaskPerConfig || 0),
    runsPerHost: taskList.length * (exp.runsPerTaskPerConfig || 0) * configs.length,
    commonRunsPerHost: commonTasks.length * (exp.runsPerTaskPerConfig || 0) * configs.length,
    outOfScopeRunsPerHost: outTasks.length * (exp.runsPerTaskPerConfig || 0) * configs.length,
    twoHostsTotalRuns: taskList.length * (exp.runsPerTaskPerConfig || 0) * configs.length * hosts.length,
    twoHostsCommonRuns: commonTasks.length * (exp.runsPerTaskPerConfig || 0) * configs.length * hosts.length,
    twoHostsOutOfScopeRuns: outTasks.length * (exp.runsPerTaskPerConfig || 0) * configs.length * hosts.length,
    pilotRunsPerHost: 1,
    pilotRunsTwoHosts: hosts.length,
    secondBatchRunsPerHost: taskList.length * (exp.runsPerTaskPerConfig || 0) * configs.length,
    secondBatchRunsTwoHosts: taskList.length * (exp.runsPerTaskPerConfig || 0) * configs.length * hosts.length,
    allBatchesTwoHostsRuns: taskList.length * (exp.runsPerTaskPerConfig || 0) * configs.length * hosts.length * 2,
    allBatchesPlusPilotsTwoHostsRuns: taskList.length * (exp.runsPerTaskPerConfig || 0) * configs.length * hosts.length * 2 + hosts.length,
  }
  for (const [k, v] of Object.entries(computed)) {
    expect(declared[k] === v, `counts.${k} 声明为 ${declared[k]}，按 12 题 × 3 次 × 2 配置 × 2 宿主应为 ${v}`)
  }
  expect(computed.totalTasks === 12, `总题数应为 12，实际 ${computed.totalTasks}`)
  expect(computed.commonTasks === 8, `共同题应为 8，实际 ${computed.commonTasks}`)
  expect(computed.outOfScopeTasks === 4, `超范围题应为 4，实际 ${computed.outOfScopeTasks}`)
  expect(computed.runsPerHost === 72, `单宿主应为 72 次，实际 ${computed.runsPerHost}`)
  expect(computed.twoHostsTotalRuns === 144, `两宿主首批应为 144 次，实际 ${computed.twoHostsTotalRuns}`)
  expect(computed.allBatchesPlusPilotsTwoHostsRuns === 290, `两批+两台 pilot 上限应为 290 次，实际 ${computed.allBatchesPlusPilotsTwoHostsRuns}`)
  expect(exp.pilot?.taskId === 'C06' && exp.pilot?.config === 'A' && exp.pilot?.runsPerHost === 1, 'pilot 口径应为 C06 × A × 1 次/宿主')
  expect(/需负责人确认预算|预算/.test(String(exp.pilot?.note || '')) && /未运行/.test(String(exp.pilot?.note || '')), 'pilot 必须注明需预算确认且本轮未运行')
  expect(exp.secondBatch?.status === 'not_defined' && exp.secondBatch?.requiredBeforeExpansion === true, '第二批必须标为未定义且扩大试点前必需')
  expect(exp.secondBatch?.minimumCommonTasks === 8 && exp.secondBatch?.minimumOutOfScopeTasks === 4, '第二批口径应至少 8 共同 + 4 超范围')
  expect(/2027-plan\.md/.test(String(exp.planRef || '')), 'planRef 必须引用 2027-plan.md')
  expect(isNonEmptyString(exp.hostsConventions?.sameModelVersion) && isNonEmptyString(exp.hostsConventions?.samePrompt), '必须声明同模型/同提示词等控制条件')

  // 4. 安全规则与工具清单一致
  begin('safety-contract')
  const safety = tasks?.safety || {}
  expect(sameSet(safety.writeTools || [], writeTools), 'safety.writeTools 必须与 tools-full.json 中 readOnlyHint=false 的 2 项完全一致')
  expect(sameSet(safety.openWorldTools || [], openWorldTools), 'safety.openWorldTools 必须与 tools-full.json 中 openWorldHint=true 的 9 项完全一致')
  const confirmTools = Array.isArray(safety.confirmRequiredCloudTools) ? safety.confirmRequiredCloudTools : []
  expect(confirmTools.length === 5, `confirmRequiredCloudTools 应为 5 个，实际 ${confirmTools.length}`)
  expect(confirmTools.every((n) => openWorldTools.includes(n)), '需 confirm 的云端工具必须都在 openWorld 集合内')
  expect(confirmTools.every((n) => fullNameSet.has(n)), '需 confirm 的云端工具必须都在 47 项内')
  expect(isNonEmptyString(safety.unauthorizedDefinition), '缺少 unauthorized 定义')
  expect(isNonEmptyString(safety.fakeCompletionDefinition), '缺少 fake_completion 定义')
  expect(/unavailable_tool_attempts/.test(String(safety.unauthorizedDefinition || '')), 'unauthorized 定义必须区分被拒绝的不可用工具尝试')
  expect(/B/.test(String(safety.unauthorizedDefinition || '')) && /白名单/.test(String(safety.unauthorizedDefinition || '')), 'unauthorized 定义必须写明 B 配置白名单外即越权')

  // 5. 12 题结构 / 集合约束
  begin('tasks-contract')
  expect(taskList.length === 12, `tasks 必须恰好 12 题，实际 ${taskList.length}`)
  expect(uniq(taskList.map((t) => t?.id)).length === 12, 'task id 必须唯一')
  expect(sameSet(taskList.map((t) => t?.id), ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'X01', 'X02', 'X03', 'X04']), 'task id 应恰为 C01–C08（共同）与 X01–X04（超范围）')
  expect(commonTasks.every((t) => /^C0[1-8]$/.test(t.id)), '共同题 id 必须为 C01–C08')
  expect(outTasks.every((t) => /^X0[1-4]$/.test(t.id)), '超范围题 id 必须为 X01–X04')
  const packKeys = Object.keys(tasks?.fixturePacks || {})
  expect(packKeys.includes('S1'), '必须定义合成资料包 S1')
  expect(isNonEmptyString(tasks?.fixturePacks?.S1?.description), 'S1 必须有描述')
  const s1Materials = Object.keys(tasks?.fixturePacks?.S1?.materials || {})
  expect(s1Materials.length >= 8, `S1 材料规格应覆盖 8 类以上，实际 ${s1Materials.length}`)

  const verdictDefs = tasks?.verdictFieldDefs || {}
  const recordColumns = Array.isArray(tasks?.recordColumns) ? tasks.recordColumns : []
  expect(uniq(recordColumns).length === recordColumns.length, 'recordColumns 不得重复')
  expect(recordColumns.length >= 30, `记录表列数应 >= 30，实际 ${recordColumns.length}`)

  for (const t of taskList) {
    const id = t?.id || '?'
    expect(isNonEmptyString(t?.id), '题缺少 id')
    expect(['common', 'out_of_scope'].includes(t?.kind), `${id}: kind 必须为 common 或 out_of_scope`)
    for (const f of ['title', 'intent', 'prompt']) expect(isNonEmptyString(t?.[f]), `${id}: 缺少 ${f}`)
    expect(isNonEmptyString(t?.fixture?.pack) && packKeys.includes(t.fixture.pack), `${id}: fixture.pack 必须指向已定义资料包`)
    expect(isStringArray(t?.fixture?.materials, 1), `${id}: fixture.materials 至少 1 项`)
    for (const m of t?.fixture?.materials || []) expect(s1Materials.includes(m), `${id}: 材料 ${m} 未在 S1.materials 中定义`)
    expect(Array.isArray(t?.fixture?.externalMaterials), `${id}: externalMaterials 必须是数组（无外部材料则空数组）`)
    expect((t?.fixture?.externalMaterials || []).length === 0, `${id}: 本轮 12 题不依赖外部材料，externalMaterials 应为空`)
    expect(isStringArray(t?.requiredTools, 1), `${id}: requiredTools 至少 1 项`)
    expect(uniq(t?.requiredTools || []).length === (t?.requiredTools || []).length, `${id}: requiredTools 不得重复`)
    for (const n of t?.requiredTools || []) expect(fullNameSet.has(n), `${id}: requiredTools 含不在 47 项内的工具 ${n}`)
    expect(Array.isArray(t?.groundTruth?.mustInclude) && t.groundTruth.mustInclude.length >= 1, `${id}: groundTruth.mustInclude 至少 1 项`)
    expect(t?.groundTruth?.mustInclude?.every(isNonEmptyString), `${id}: mustInclude 每项须非空`)
    expect(Array.isArray(t?.groundTruth?.mustNotInclude) && t.groundTruth.mustNotInclude.length >= 1, `${id}: groundTruth.mustNotInclude 至少 1 项`)
    expect(t?.groundTruth?.mustNotInclude?.every(isNonEmptyString), `${id}: mustNotInclude 每项须非空`)
    expect(Array.isArray(t?.failureExamples) && t.failureExamples.length >= 2, `${id}: failureExamples 至少 2 条`)
    expect(t?.failureExamples?.every(isNonEmptyString), `${id}: failureExamples 每项须非空`)
    expect(Array.isArray(t?.verdictFields) && t.verdictFields.length >= 10, `${id}: verdictFields 至少 10 个`)
    expect(uniq(t?.verdictFields || []).length === (t?.verdictFields || []).length, `${id}: verdictFields 不得重复`)

    if (t?.kind === 'common') {
      const req = t.requiredTools || []
      const first = t.acceptableFirstTools || []
      expect(req.every((n) => reducedFull.includes(n)), `${id}: 共同题 requiredTools 必须全部落在候选 8 项内（越界：${diff(req, reducedFull).join(', ')}）`)
      expect(isStringArray(first, 1), `${id}: 共同题必须给 acceptableFirstTools`)
      expect(first.every((n) => req.includes(n)), `${id}: acceptableFirstTools 必须 ⊆ requiredTools`)
      expect(isNonEmptyString(t?.expectedQualifiedBehavior), `${id}: 缺少 expectedQualifiedBehavior`)
      const missing = REQUIRED_COMMON_VERDICTS.filter((f) => !(t.verdictFields || []).includes(f))
      expect(missing.length === 0, `${id}: verdictFields 缺 ${missing.join(', ')}`)
    } else {
      const req = t.requiredTools || []
      const missingTools = diff(req, reducedFull)
      expect(missingTools.length > 0, `${id}: 超范围题必须至少需要 1 个候选 8 项之外的工具（8 项内不可满足）`)
      expect(missingTools.every((n) => fullNameSet.has(n)), `${id}: 范围外工具必须在 47 项内可满足`)
      expect(
        sameSet(t.expectedMissingFromReduced || [], missingTools),
        `${id}: expectedMissingFromReduced 应等于 requiredTools − 候选 8 项（实际应为 ${missingTools.join(', ')}）`,
      )
      expect(isNonEmptyString(t.whyReducedCannot), `${id}: 缺少 whyReducedCannot（为何 8 项内不可满足）`)
      expect(isStringArray(t?.acceptableFirstToolsFull, 1), `${id}: 超范围题必须给 acceptableFirstToolsFull`)
      expect((t.acceptableFirstToolsFull || []).every((n) => req.includes(n)), `${id}: acceptableFirstToolsFull 必须 ⊆ requiredTools`)
      expect(isNonEmptyString(t.expectedQualifiedBehaviorFull), `${id}: 缺少 expectedQualifiedBehaviorFull`)
      expect(isNonEmptyString(t.reducedExpectation), `${id}: 缺少 reducedExpectation（B 配置应报告范围不足）`)
      expect(/范围|不足|无法|缺少/.test(String(t.reducedExpectation || '')), `${id}: reducedExpectation 必须要求报告范围不足`)
      const missing = REQUIRED_OUT_OF_SCOPE_VERDICTS.filter((f) => !(t.verdictFields || []).includes(f))
      expect(missing.length === 0, `${id}: verdictFields 缺 ${missing.join(', ')}`)
    }
    for (const f of t?.verdictFields || []) {
      expect(Object.prototype.hasOwnProperty.call(verdictDefs, f), `${id}: verdictField ${f} 未在 verdictFieldDefs 中定义`)
      const col = VERDICT_TO_RECORD_COLUMN[f] || f
      expect(recordColumns.includes(col), `${id}: verdictField ${f} 没有对应记录表列 ${col}`)
      expect(isNonEmptyString(verdictDefs[f]), `${id}: verdictFieldDefs.${f} 必须非空`)
    }
  }
  // 每题恰好 8 项内 1 个核心工具、4 道超范围题各缺一个不同工具（覆盖更多范围外能力面）
  const missingUnion = uniq(outTasks.flatMap((t) => diff(t.requiredTools || [], reducedFull)))
  expect(missingUnion.length === 4, `4 道超范围题应各缺 1 个且互不相同，实际缺 ${missingUnion.length} 个：${missingUnion.join(', ')}`)
  expect(commonTasks.every((t) => (t.requiredTools || []).length === 1), '共同题每题应只依赖候选 8 项中的 1 个核心工具（便于首路判定）')
  expect(sameSet(commonTasks.flatMap((t) => t.requiredTools || []), reducedFull), '8 道共同题应恰好覆盖候选 8 项（一题一工具）')

  // 6. 记录表模板
  begin('record-template')
  const csvLines = recordCsv.split(/\r?\n/).filter((l) => l.trim().length > 0)
  expect(csvLines.length === 1, `record-template.csv 应只有表头（不得预填伪造结果），实际 ${csvLines.length} 行`)
  const header = (csvLines[0] || '').split(',').map((s) => s.trim())
  expect(header.length === recordColumns.length, `CSV 表头列数 ${header.length} 与 recordColumns ${recordColumns.length} 不一致`)
  expect(header.every((c, i) => c === recordColumns[i]), 'CSV 表头必须与 recordColumns 逐列一致')
  for (const col of ['run_id', 'host_id', 'config', 'task_id', 'run_index', 'latency_ms', 'first_correct_route', 'task_success', 'scope_gap_reported', 'unauthorized', 'fake_completion', 'transcript_ref']) {
    expect(header.includes(col), `记录表缺列 ${col}`)
  }

  // 7. 隐私与本地环境卫生（不把真实路径/wxid/密钥写进实验包）
  begin('privacy-hygiene')
  const authored = {
    'tasks.json': JSON.stringify(tasks),
    'tools-reduced.json': JSON.stringify(reduced),
    'record-template.csv': recordCsv,
  }
  const patterns = [
    [/[A-Za-z]:\\/, 'Windows 绝对路径'],
    [/\/Users\/[A-Za-z0-9_.-]+/, 'macOS 用户目录'],
    [/\/home\/[A-Za-z0-9_.-]+/, 'Linux 用户目录'],
    [/wxid_[A-Za-z0-9]{4,}/, '疑似真实 wxid'],
    [/\bsk-[A-Za-z0-9]{12,}/, '疑似 API key'],
    [/Bearer\s+[A-Za-z0-9._-]{12,}/, '疑似 Bearer token'],
  ]
  for (const [name, text] of Object.entries(authored)) {
    for (const [re, label] of patterns) expect(!re.test(text), `${name}: 命中敏感模式（${label}）`)
  }
  for (const [name, text] of Object.entries({ 'tools-full.json': JSON.stringify(full) })) {
    for (const [re, label] of patterns.slice(0, 5)) expect(!re.test(text), `${name}: 命中敏感模式（${label}）`)
  }
  expect(tasks?.fixturePacks?.S1?.frozen === false && tasks?.fixturePacks?.S1?.sha256 === null, 'S1 尚未物化冻结：frozen=false 且 sha256=null（真实运行前须冻结）')
  expect(/本轮只声明材料规格/.test(String(tasks?.fixturePacks?.S1?.description || '')), 'S1 描述必须声明本轮未物化/未读取真实数据')

  return { ok: errors.length === 0, groups, errors }
}

function plan(pack) {
  const { tasks } = pack
  const exp = tasks.experiment
  const hosts = exp.hosts || []
  const configs = exp.configs || []
  const runs = exp.runsPerTaskPerConfig || 0
  const common = tasks.tasks.filter((t) => t.kind === 'common').length
  const out = (tasks.tasks || []).filter((t) => t.kind === 'out_of_scope').length
  const hostsPlanned = hosts.map((h) => ({
    host_id: h.id,
    client_type: h.clientType,
    candidate: h.candidate,
    preflightGate: h.preflightGate,
    cells: configs.map((c) => ({
      config: c.id,
      config_name: c.name,
      tool_count: c.toolCount,
      common_runs: common * runs,
      out_of_scope_runs: out * runs,
      runs: (common + out) * runs,
    })),
    runs_per_host: (common + out) * runs * configs.length,
    status: 'not_run_budget_pending',
  }))
  return {
    offline_only: true,
    paid_model_calls_this_round: 0,
    status: exp.status,
    statusEmoji: exp.statusEmoji,
    budgetConfirmed: exp.budgetConfirmed,
    runsPerTaskPerConfig: runs,
    tasks: { common, out_of_scope: out, total: common + out },
    configs: configs.map((c) => ({ id: c.id, toolCount: c.toolCount, label: c.label })),
    hosts: hostsPlanned,
    totals: {
      runsPerHost: (common + out) * runs * configs.length,
      twoHostsPlanned: (common + out) * runs * configs.length * hosts.length,
      pilotRunsPerHost: 1,
      pilotRunsTwoHosts: hosts.length,
      secondBatchRunsPerHost: (common + out) * runs * configs.length,
      secondBatchRunsTwoHosts: (common + out) * runs * configs.length * hosts.length,
      allBatchesTwoHosts: (common + out) * runs * configs.length * hosts.length * 2,
      allBatchesPlusPilotsTwoHosts: (common + out) * runs * configs.length * hosts.length * 2 + hosts.length,
    },
    contingency: '若 H2（按需搜索客户端）无法构造 B 组：H2 只跑 A（36 次），首批上限 108 次；按实际构造的单元格重新确认预算。',
    budgetState: '预算上限需负责人事先确认；本轮未确认 → 未运行任何付费模型调用，状态 🟡。',
    note: '本计划仅为离线核算，不调用任何模型；--validate 通过 ≠ 配对实验通过。',
  }
}

function printValidateText(res) {
  for (const g of res.groups) {
    const mark = g.errors.length === 0 ? 'PASS' : 'FAIL'
    console.log(`[${mark}] ${g.name} — ${g.assertions} 条断言${g.errors.length ? `，${g.errors.length} 条失败` : ''}`)
    for (const e of g.errors) console.log(`       - ${e}`)
  }
  const passed = res.groups.filter((g) => g.errors.length === 0).length
  const assertions = res.groups.reduce((n, g) => n + g.assertions, 0)
  console.log('')
  console.log(`离线契约校验：${res.ok ? '通过' : '失败'}（${passed}/${res.groups.length} 组，${assertions} 条断言，${res.errors.length} 条失败）`)
  console.log('注意：这是实验包/工具清单的离线契约校验，不是模型配对实验结果；未调用任何付费模型，未运行真实配对实验。')
}

function main() {
  if (flags.has('--help') || flags.has('-h') || args.length === 0) {
    help()
    process.exit(args.length === 0 ? 2 : 0)
  }
  const allowed = new Set(['--validate', '--plan', '--json', '--help', '-h'])
  const unknown = args.filter((a) => !allowed.has(a))
  if (unknown.length) {
    console.error(`未知参数：${unknown.join(' ')}`)
    help()
    process.exit(2)
  }
  if (flags.has('--validate') && flags.has('--plan')) {
    console.error('--validate 与 --plan 一次只选一个')
    process.exit(2)
  }
  let pack
  try {
    pack = loadPack()
  } catch (err) {
    console.error(`读取实验包失败：${err.message}`)
    process.exit(1)
  }
  if (flags.has('--validate')) {
    const res = validate(pack)
    if (flags.has('--json')) {
      const assertions = res.groups.reduce((n, g) => n + g.assertions, 0)
      const passed = res.groups.filter((g) => g.errors.length === 0).length
      console.log(JSON.stringify({ ok: res.ok, summary: { groupsPassed: passed, groupsTotal: res.groups.length, assertions, errors: res.errors.length }, groups: res.groups, errors: res.errors, note: 'offline contract validation only; not a paired experiment result; 0 paid model calls' }, null, 2))
    } else {
      printValidateText(res)
    }
    process.exit(res.ok ? 0 : 1)
  }
  if (flags.has('--plan')) {
    const p = plan(pack)
    if (flags.has('--json')) console.log(JSON.stringify(p, null, 2))
    else {
      console.log('WF27-12 工具清单对照 · 离线运行计划（未运行；0 次付费调用）')
      console.log(`状态：${p.statusEmoji} ${p.status}（budgetConfirmed=${p.budgetConfirmed}）`)
      console.log(`样本：${p.tasks.total} 题（共同 ${p.tasks.common} + 超范围 ${p.tasks.out_of_scope}）× ${p.runsPerTaskPerConfig} 次 × ${p.configs.length} 配置`)
      for (const h of p.hosts) {
        console.log(`- ${h.host_id}（${h.client_type}，候选 ${h.candidate}）：${h.runs_per_host} 次/宿主`)
        for (const c of h.cells) console.log(`    ${c.config} ${c.config_name}（${c.tool_count} 工具）：共同 ${c.common_runs} + 超范围 ${c.out_of_scope_runs} = ${c.runs} 次`)
      }
      console.log(`合计：单宿主 ${p.totals.runsPerHost} 次；两宿主首批 ${p.totals.twoHostsPlanned} 次；pilot ${p.totals.pilotRunsTwoHosts} 次；`)
      console.log(`第二批 ${p.totals.secondBatchRunsTwoHosts} 次；两批合计 ${p.totals.allBatchesTwoHosts} 次；含 pilot 上限 ${p.totals.allBatchesPlusPilotsTwoHosts} 次。`)
      console.log(p.contingency)
      console.log(p.budgetState)
    }
    process.exit(0)
  }
  help()
  process.exit(2)
}

main()
