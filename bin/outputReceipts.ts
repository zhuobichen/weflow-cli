/**
 * 工具结果回执的纯逻辑（weflow-output-handoff A/D）。
 *
 * 从 bin/weflow-cli.ts 抽出来是为了能用合成输入直接测试：批量导出的计数、日报产物是否
 * 由本次运行真正生成、邮件步骤的进程结果。这里不做 IO、不读配置、不发消息。
 */

export interface BatchItem {
  success: boolean
  meta?: { coverage?: string } | null
}

export interface BatchSummary<T extends BatchItem> {
  success: boolean
  format: string
  total: number
  succeeded: number
  /** 成功项中读取覆盖未确认（coverage !== complete）的项数；不包含失败项，不重复加进 failed */
  pendingCoverage: number
  failed: number
  items: T[]
}

/** 批量导出汇总：保留既有 success=至少一项成功 / succeeded / failed 聚合语义；
 *  仅额外把"成功项中覆盖待核"单列，避免把它再加一次或当成完整成功。 */
export function summarizeExportBatch<T extends BatchItem>(
  items: T[], format: string, total: number,
): BatchSummary<T> {
  const succeeded = items.filter(item => item.success === true).length
  const pendingCoverage = items.filter(item => item.success === true
    && !!item.meta?.coverage && item.meta.coverage !== 'complete').length
  return {
    success: succeeded > 0,
    format,
    total,
    succeeded,
    pendingCoverage,
    failed: total - succeeded,
    items,
  }
}

export interface PipelineStepResult {
  id?: string
  name?: string
  status?: string
}

/** pipeline 收尾清理失败（`cleanup.status === 'failed'`）：不是步骤失败，但必须让人看见。 */
export function hasFailedCleanup(cleanup: unknown): boolean {
  return !!cleanup && typeof cleanup === 'object'
    && (cleanup as { status?: unknown }).status === 'failed'
}

export interface DailyArtifactFiles {
  readme: boolean
  articleIndex: boolean
  reader: boolean
}

/**
 * 日报产物是否由**本次运行**真正生成（A5 / D2）。
 *
 * 只看文件存在是不够的：上次留下的旧 HTML 会让人把本次 HTML 失败误判成成功。
 * 有本次 pipeline 步骤结果时，产物要求对应步骤本次 `ok` **且** 文件存在且非空；
 * `failed`/`skipped`/`not_requested`/缺失步骤都不能用旧文件顶替。
 * 没有步骤结果（`steps === undefined`，旧调用/前一天完整性检查）才退回只看文件。
 */
export function evaluateDailyArtifacts(
  files: DailyArtifactFiles,
  steps?: ReadonlyArray<PipelineStepResult> | Record<string, string>,
): DailyArtifactFiles & { verified: boolean } {
  if (steps === undefined) {
    return {
      readme: files.readme, articleIndex: files.articleIndex, reader: files.reader,
      verified: false,
    }
  }
  const statuses: Record<string, string> = {}
  if (Array.isArray(steps)) {
    for (const step of steps) {
      const key = String(step.id ?? step.name ?? '').trim()
      if (key && typeof step.status === 'string') statuses[key] = step.status
    }
  } else {
    for (const [key, value] of Object.entries(steps)) statuses[key] = String(value)
  }
  const stepStatus = (needle: string): string | undefined => {
    for (const [key, value] of Object.entries(statuses)) {
      if (key === needle || key.includes(needle)) return value
    }
    return undefined
  }
  const bizOk = stepStatus('biz_daily') === 'ok'
  const htmlOk = stepStatus('generate_html') === 'ok'
  const artifacts = {
    readme: files.readme && bizOk,
    articleIndex: files.articleIndex && bizOk,
    reader: files.reader && htmlOk,
  }
  return { ...artifacts, verified: true }
}

export interface MailStepResult {
  ok: boolean
  code: number
}

export interface MailStepOptions {
  spawn: (command: string, args: string[], options: Record<string, unknown>) => any
  python: string
  script: string
  args: string[]
  env?: Record<string, string | undefined>
  json: boolean
}

/**
 * 邮件步骤的进程结果（A6）。`ok` 只表示这个进程正常退出（0、未被信号中断、启动成功），
 * 不代表新投递；同日去重跳过也可能退出 0。失败/信号/启动失败都给 `ok:false`，绝不折算成功。
 * 机器模式不继承子进程 stdout（邮件日志可能含收件人与主题），交互终端才透传。
 */
export function runMailStep(opts: MailStepOptions): Promise<MailStepResult> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: MailStepResult): void => {
      if (settled) return
      settled = true
      resolve(result)
    }
    let child: any
    try {
      child = opts.spawn(opts.python, [opts.script, ...opts.args], {
        windowsHide: true,
        // 邮件脚本的日志可能含收件人和主题。保留本地交互输出。
        stdio: opts.json ? 'ignore' : 'inherit',
        env: opts.env,
      })
    } catch {
      finish({ ok: false, code: 1 })
      return
    }
    child?.once?.('error', () => finish({ ok: false, code: 1 }))
    child?.once?.('close', (code: number | null, signal?: string | null) => {
      if (signal) { finish({ ok: false, code: 1 }); return }
      const ok = code === 0
      finish({ ok, code: ok ? 0 : (typeof code === 'number' && code > 0 ? code : 1) })
    })
  })
}

/**
 * D3：日报来源状态的一行摘要。只复用 `.articles.json.sourceStatus.summary` 的既有计数：
 * 成功 / 未更新（empty）/ 失败（failed）/ 跳过分开显示，绝不把 empty 与 failed 混算。
 * 没有来源状态时返回 undefined（不制造噪声）。
 */
export function formatDailySourceSummary(summary: unknown): string | undefined {
  if (!summary || typeof summary !== 'object') return undefined
  const s = summary as Record<string, unknown>
  const count = (key: string): number => {
    const n = Number(s[key])
    return Number.isFinite(n) && n >= 0 ? n : 0
  }
  const total = count('total')
  if (total <= 0) return undefined
  const parts = [`成功 ${count('ok')}`, `未更新 ${count('empty')}`, `失败 ${count('failed')}`, `跳过 ${count('skipped')}`]
  let line = `来源：${parts.join(' · ')}`
  if (s.gap === true) line += '（有缺口；成功来源的文章已保留）'
  return line
}
