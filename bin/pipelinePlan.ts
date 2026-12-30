/**
 * A4（weflow-output-handoff）：流水线预览与执行共享同一份计划。
 *
 * 旧实现预览读 `skipVault/skipWiki`（缺省取反成 true），执行读显式 `withVault/withWiki`，
 * 于是"预览说会写 Vault/Wiki、实际没写"；`--no-summary` 被当成整数解析；关闭 AI 后
 * 仍可能宣告云端文字生成。这里用纯函数一次性算出预览字段与 Python argv，两边永远一致。
 */
export interface PipelineRunPlanInput {
  engine: string
  date?: string
  interest?: string
  wikiLimit: number
  aiReportRange: number
  sources?: string[]
  skipClassify?: boolean
  deep?: boolean
  withWiki?: boolean
  withVault?: boolean
  skipHtml?: boolean
  skipAiReport?: boolean
  ai?: boolean
  summary?: boolean
  configDailyAiEnabled?: unknown
}

export interface PipelineRunPreview {
  success: true
  dryRun: true
  action: 'pipeline.run'
  dateSpecified: boolean
  sourceCount: number
  engine: string
  aiEnabled: boolean
  cloudAiEnabled: boolean
  vaultSyncEnabled: boolean
  htmlEnabled: boolean
  wikiEnabled: boolean
  classifyEnabled: boolean
  aiReportEnabled: boolean
}

export interface PipelineRunPlan {
  preview: PipelineRunPreview
  /** 传给 pipeline.py 的参数（不含脚本路径） */
  args: string[]
}

export function buildPipelineRunPlan(input: PipelineRunPlanInput): PipelineRunPlan {
  const noAi = input.ai === false
    || String(input.configDailyAiEnabled ?? '').toLowerCase().trim() === 'false'
  // 关闭文字生成但分类仍开 → 仍会调 LLM；只有 summary=false 且 classify 跳过且不编译 Wiki 才算不生成。
  const needsGeneration = !noAi && (input.summary !== false || !input.skipClassify || !!input.withWiki)
  const vaultSyncEnabled = !!input.withVault
  const htmlEnabled = !input.skipHtml
  const wikiEnabled = !!input.withWiki && !noAi
  const classifyEnabled = !input.skipClassify && !noAi
  const aiReportEnabled = !input.skipAiReport && !noAi
  const preview: PipelineRunPreview = {
    success: true,
    dryRun: true,
    action: 'pipeline.run',
    dateSpecified: !!input.date,
    sourceCount: (input.sources || []).length,
    engine: input.engine,
    aiEnabled: !noAi,
    cloudAiEnabled: needsGeneration && ['deepseek', 'claude'].includes(input.engine),
    vaultSyncEnabled,
    htmlEnabled,
    wikiEnabled,
    classifyEnabled,
    aiReportEnabled,
  }
  const args: string[] = [
    '--engine', input.engine,
    '--interest', input.interest || 'AI',
    '--wiki-limit', String(input.wikiLimit),
    '--ai-report-range', String(input.aiReportRange),
  ]
  if (input.date) args.push('--date', input.date)
  for (const source of input.sources || []) args.push('--source', source)
  if (input.skipClassify) args.push('--skip-classify')
  if (input.deep) args.push('--deep')
  if (wikiEnabled) args.push('--with-wiki')
  if (vaultSyncEnabled) args.push('--with-vault')
  if (input.skipHtml) args.push('--skip-html')
  if (input.skipAiReport) args.push('--skip-ai-report')
  if (noAi) args.push('--no-ai')
  // 只关掉文字生成，不动判断（Jev）：仅当 AI 没被整体关闭时才传。
  if (input.summary === false && !noAi) args.push('--no-summary')
  return { preview, args }
}
