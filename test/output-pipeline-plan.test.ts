/**
 * A4（weflow-output-handoff）：流水线预览与执行共享同一份计划。
 * 逐项切换 with-vault / with-wiki / no-ai / no-summary / skip-classify / 配置禁用 AI，
 * 断言 preview 字段与实际传给 pipeline.py 的 argv 完全一致；无授权执行次数为 0
 * （确认门由 CLI 在调用计划前拦截，见 handoff integration）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildPipelineRunPlan, type PipelineRunPlanInput } from '../bin/pipelinePlan.js'

const base: PipelineRunPlanInput = {
  engine: 'deepseek', wikiLimit: 20, aiReportRange: 1, interest: 'AI', sources: [],
}
const flag = (args: string[], name: string) => args.includes(name)
const valueOf = (args: string[], name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

test('A4 默认：预览不写 Vault/Wiki，argv 也不带 --with-vault/--with-wiki', () => {
  const { preview, args } = buildPipelineRunPlan(base)
  assert.equal(preview.aiEnabled, true)
  assert.equal(preview.cloudAiEnabled, true)
  assert.equal(preview.vaultSyncEnabled, false)
  assert.equal(preview.wikiEnabled, false)
  assert.equal(preview.htmlEnabled, true)
  assert.equal(preview.classifyEnabled, true)
  assert.equal(preview.aiReportEnabled, true)
  assert.equal(flag(args, '--with-vault'), false)
  assert.equal(flag(args, '--with-wiki'), false)
  assert.equal(valueOf(args, '--engine'), 'deepseek')
  assert.equal(valueOf(args, '--wiki-limit'), '20')
  assert.equal(valueOf(args, '--ai-report-range'), '1')
})

test('A4 with-vault / with-wiki：预览与实际 argv 一一对应', () => {
  const vault = buildPipelineRunPlan({ ...base, withVault: true })
  assert.equal(vault.preview.vaultSyncEnabled, true)
  assert.equal(vault.preview.wikiEnabled, false)
  assert.equal(flag(vault.args, '--with-vault'), true)
  assert.equal(flag(vault.args, '--with-wiki'), false)
  const wiki = buildPipelineRunPlan({ ...base, withWiki: true })
  assert.equal(wiki.preview.vaultSyncEnabled, false)
  assert.equal(wiki.preview.wikiEnabled, true)
  assert.equal(flag(wiki.args, '--with-vault'), false)
  assert.equal(flag(wiki.args, '--with-wiki'), true)
  const both = buildPipelineRunPlan({ ...base, withVault: true, withWiki: true })
  assert.equal(both.preview.vaultSyncEnabled, true)
  assert.equal(both.preview.wikiEnabled, true)
  assert.ok(flag(both.args, '--with-vault') && flag(both.args, '--with-wiki'))
})

test('A4 no-ai：保留显式 Vault 同步，跳过 Wiki 编译与全部 AI 步骤', () => {
  const { preview, args } = buildPipelineRunPlan({ ...base, ai: false, withVault: true, withWiki: true })
  assert.equal(preview.aiEnabled, false)
  assert.equal(preview.cloudAiEnabled, false)
  assert.equal(preview.vaultSyncEnabled, true, '关闭 AI 仍可按原选项同步 Vault')
  assert.equal(preview.wikiEnabled, false, '关闭 AI 时不能编译 Wiki')
  assert.equal(preview.classifyEnabled, false)
  assert.equal(preview.aiReportEnabled, false)
  assert.equal(flag(args, '--no-ai'), true)
  assert.equal(flag(args, '--with-vault'), true)
  assert.equal(flag(args, '--with-wiki'), false)
  assert.equal(flag(args, '--no-summary'), false, 'no-ai 已覆盖，不重复传 no-summary')
})

test('A4 配置 dailyAiEnabled=false 等同关闭 AI（大小写/空白容错），并保留 Vault 选择', () => {
  for (const raw of ['false', ' FALSE ', 'False']) {
    const { preview, args } = buildPipelineRunPlan({ ...base, withVault: true, withWiki: true, configDailyAiEnabled: raw })
    assert.equal(preview.aiEnabled, false, raw)
    assert.equal(preview.wikiEnabled, false)
    assert.equal(preview.vaultSyncEnabled, true)
    assert.equal(preview.cloudAiEnabled, false)
    assert.equal(flag(args, '--no-ai'), true)
    assert.equal(flag(args, '--with-wiki'), false)
  }
  assert.equal(buildPipelineRunPlan({ ...base, configDailyAiEnabled: 'true' }).preview.aiEnabled, true)
  assert.equal(buildPipelineRunPlan({ ...base, configDailyAiEnabled: '' }).preview.aiEnabled, true)
})

test('A4 关闭生成但仍启用分类/报告：不能宣告"不调用模型"', () => {
  const onlySummaryOff = buildPipelineRunPlan({ ...base, summary: false })
  assert.equal(onlySummaryOff.preview.cloudAiEnabled, true, '分类默认仍开启，会调用 LLM')
  assert.equal(flag(onlySummaryOff.args, '--no-summary'), true)
  const genOffClassifyOff = buildPipelineRunPlan({ ...base, summary: false, skipClassify: true })
  assert.equal(genOffClassifyOff.preview.classifyEnabled, false)
  assert.equal(genOffClassifyOff.preview.cloudAiEnabled, false,
    'generate_ai_report 读已落盘判断、不调 LLM（与 pipeline.py 的 needs_key 口径一致）')
  const allGenOff = buildPipelineRunPlan({ ...base, summary: false, skipClassify: true, skipAiReport: true })
  assert.equal(allGenOff.preview.cloudAiEnabled, false, '生成与后处理都关闭时才不调模型')
  const withWiki = buildPipelineRunPlan({ ...base, summary: false, skipClassify: true, skipAiReport: true, withWiki: true })
  assert.equal(withWiki.preview.cloudAiEnabled, true, 'Wiki 编译仍会调用模型')
  assert.equal(withWiki.preview.wikiEnabled, true)
})

test('A4 skip-classify / skip-html / skip-ai-report / deep / source：预览与 argv 一致', () => {
  const p = buildPipelineRunPlan({
    ...base, sources: ['甲号', '乙号'], date: '2026-12-30', skipClassify: true,
    skipHtml: true, skipAiReport: true, deep: true, engine: 'local',
  })
  assert.equal(p.preview.dateSpecified, true)
  assert.equal(p.preview.sourceCount, 2)
  assert.equal(p.preview.engine, 'local')
  assert.equal(p.preview.cloudAiEnabled, false, '本地引擎不宣告云端文字生成')
  assert.equal(p.preview.htmlEnabled, false)
  assert.equal(p.preview.classifyEnabled, false)
  assert.equal(p.preview.aiReportEnabled, false)
  assert.equal(flag(p.args, '--skip-classify'), true)
  assert.equal(flag(p.args, '--skip-html'), true)
  assert.equal(flag(p.args, '--skip-ai-report'), true)
  assert.equal(flag(p.args, '--deep'), true)
  assert.equal(valueOf(p.args, '--date'), '2026-12-30')
  assert.deepEqual(p.args.filter((_, i) => p.args[i - 1] === '--source'), ['甲号', '乙号'])
})

test('A4 接线：CLI 预览、确认文案与执行 argv 都来自 buildPipelineRunPlan', () => {
  const cli = readFileSync(join(process.cwd(), 'bin', 'weflow-cli.ts'), 'utf8')
  const at = cli.indexOf("const plan = buildPipelineRunPlan({")
  assert.ok(at > 0)
  const around = cli.slice(at, at + 4500)
  assert.match(around, /const preview = plan\.preview/)
  assert.match(around, /const args: string\[\] = \[script, \.\.\.plan\.args\]/)
  assert.doesNotMatch(around, /opts\.skipVault|opts\.skipWiki|opts\.noSummary/, '旧开关写法不得回来')
})
