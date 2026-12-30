/**
 * A5/A6/D1（weflow-output-handoff）：日报产物判定、邮件步骤进程结果、批量导出汇总。
 * 使用合成输入与进程替身，不连接邮件服务/真实数据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  summarizeExportBatch, evaluateDailyArtifacts, runMailStep, formatDailySourceSummary, hasFailedCleanup,
} from '../bin/outputReceipts.js'

test('D1 批量导出汇总：成功 2（其中 1 待核）/ 失败 1，计数不重复、聚合语义不变', () => {
  const items = [
    { talker: 'a', success: true, meta: { coverage: 'complete' } },
    { talker: 'b', success: true, meta: { coverage: 'partial' } },
    { talker: 'c', success: false, meta: { coverage: 'partial' } },
  ]
  const s = summarizeExportBatch(items, 'json', 3)
  assert.equal(s.success, true, '部分成功仍保留 success=至少一项成功')
  assert.equal(s.total, 3)
  assert.equal(s.succeeded, 2)
  assert.equal(s.failed, 1)
  assert.equal(s.pendingCoverage, 1, '只数成功项里覆盖待核的，不把失败项或成功完整项算进来')
  assert.equal(s.succeeded + s.failed, s.total)
  assert.equal(s.items.length, 3)
  // 全部失败：success false，待核不把失败算进去
  const allFail = summarizeExportBatch([{ success: false, meta: { coverage: 'partial' } }], 'json', 1)
  assert.equal(allFail.success, false)
  assert.equal(allFail.failed, 1)
  assert.equal(allFail.pendingCoverage, 0)
  // 全部成功且完整：无待核
  const clean = summarizeExportBatch([{ success: true, meta: { coverage: 'complete' } }], 'json', 1)
  assert.equal(clean.pendingCoverage, 0)
  assert.equal(clean.failed, 0)
})

const files = { readme: true, articleIndex: true, reader: true }

test('A5 日报产物：本次步骤成功且文件齐 → 完整；缺 HTML → 不完整', () => {
  const ok = evaluateDailyArtifacts(files, [
    { id: 'biz_daily', status: 'ok' },
    { id: 'generate_html', status: 'ok' },
  ])
  assert.deepEqual({ readme: ok.readme, articleIndex: ok.articleIndex, reader: ok.reader }, files)
  assert.equal(ok.verified, true)
  const missingHtml = evaluateDailyArtifacts({ ...files, reader: false }, [
    { id: 'biz_daily', status: 'ok' },
    { id: 'generate_html', status: 'failed' },
  ])
  assert.equal(missingHtml.reader, false)
  assert.equal(missingHtml.readme && missingHtml.articleIndex, true)
})

test('A5 旧产物不能证明本次成功：文件都在但本次 generate_html 失败/跳过/未请求 → reader 不算成功', () => {
  for (const status of ['failed', 'skipped', 'not_requested']) {
    const r = evaluateDailyArtifacts(files, [
      { id: 'biz_daily', status: 'ok' },
      { id: 'generate_html', status },
    ])
    assert.equal(r.reader, false, `旧 HTML 仍在也不能把本次 ${status} 当成功`)
    assert.equal(r.readme && r.articleIndex, true)
  }
  // 步骤结果缺失（本次未记录）：失败安全，不拿旧文件冒充
  const empty = evaluateDailyArtifacts(files, [])
  assert.equal(empty.reader || empty.readme || empty.articleIndex, false)
  // 主步骤失败：即使旧文件都在也不算
  const bizFail = evaluateDailyArtifacts(files, [
    { id: 'biz_daily', status: 'failed' },
    { id: 'generate_html', status: 'ok' },
  ])
  assert.equal(bizFail.readme || bizFail.articleIndex, false)
})

test('A5 兼容：没有步骤结果的旧调用仍按文件存在判断（但 verified=false）', () => {
  const legacy = evaluateDailyArtifacts(files)
  assert.deepEqual({ readme: legacy.readme, articleIndex: legacy.articleIndex, reader: legacy.reader }, files)
  assert.equal(legacy.verified, false)
})

function fakeSpawn(events: Array<['error'] | ['close', number | null, string?]>) {
  const calls: Array<{ command: string; args: string[]; options: any }> = []
  return {
    calls,
    spawn: (command: string, args: string[], options: any) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      queueMicrotask(() => { for (const event of events) child.emit(event[0], ...event.slice(1)) })
      return child
    },
  }
}

const mailOpts = (fake: ReturnType<typeof fakeSpawn>, json = false) => ({
  spawn: fake.spawn, python: 'python', script: 'daily_mail.py', args: ['--date', '2026-12-30'],
  env: { DEEPSEEK_API_KEY: 'x' }, json,
})

test('A6 邮件步骤：正常退出 0 只说明步骤正常结束（不等于新投递）', async () => {
  const fake = fakeSpawn([['close', 0, null]])
  const r = await runMailStep(mailOpts(fake))
  assert.deepEqual(r, { ok: true, code: 0 })
  assert.equal(fake.calls[0].options.stdio, 'inherit', '交互终端保留脚本真实输出')
  assert.equal(fake.calls[0].args.at(-1), '2026-12-30')
})

test('A6 邮件步骤：JSON 模式不继承正文日志（收件人/主题不混进 stdout）', async () => {
  const fake = fakeSpawn([['close', 0, null]])
  await runMailStep(mailOpts(fake, true))
  assert.equal(fake.calls[0].options.stdio, 'ignore')
})

test('A6 邮件步骤：非零 / 信号中断 / 启动失败都 ok=false；异常退出码保留正整数或归一为 1', async () => {
  const nonzero = await runMailStep(mailOpts(fakeSpawn([['close', 3, null]])))
  assert.deepEqual(nonzero, { ok: false, code: 3 })
  const signal = await runMailStep(mailOpts(fakeSpawn([['close', null, 'SIGINT']])))
  assert.deepEqual(signal, { ok: false, code: 1 })
  const nullCode = await runMailStep(mailOpts(fakeSpawn([['close', null, null]])))
  assert.deepEqual(nullCode, { ok: false, code: 1 })
  const spawnFail = await runMailStep(mailOpts(fakeSpawn([['error'], ['close', 0, null]])))
  assert.deepEqual(spawnFail, { ok: false, code: 1 }, '启动失败不能被随后 close 0 覆盖')
  const thrown = await runMailStep({
    spawn: () => { throw new Error('spawn ENOENT') }, python: 'python', script: 'm.py', args: [], json: true,
  })
  assert.deepEqual(thrown, { ok: false, code: 1 })
})

test('D3 日报来源摘要：ok/empty/failed/skipped 分开计数，empty 与 failed 不混算', () => {
  const line = formatDailySourceSummary({ total: 4, ok: 1, empty: 1, failed: 1, skipped: 1, gap: true })
  assert.match(line!, /成功 1/)
  assert.match(line!, /未更新 1/)
  assert.match(line!, /失败 1/)
  assert.match(line!, /跳过 1/)
  assert.match(line!, /有缺口/)
  assert.match(formatDailySourceSummary({ total: 1, ok: 1, empty: 0, failed: 0, skipped: 0 })!, /未更新 0 · 失败 0/)
  assert.equal(formatDailySourceSummary({ total: 0 }), undefined, '没有来源状态不制造噪声')
  assert.equal(formatDailySourceSummary(undefined), undefined)
})

test('D2 daily/pipeline cleanup：只有 status=failed 才算失败，缺失/ok/skipped 不制造告警', () => {
  assert.equal(hasFailedCleanup({ status: 'failed', reason: 'cleanup_failed' }), true)
  for (const value of [undefined, null, {}, { status: 'ok' }, { status: 'skipped', reason: 'keep_images' }, 'failed']) {
    assert.equal(hasFailedCleanup(value), false, JSON.stringify(value))
  }
})

test('A5/D2 接线：daily 用本次 pipeline 步骤判定产物；pipeline run 经私有结果文件读取 steps 并输出失败', () => {
  const cli = readFileSync(join(process.cwd(), 'bin', 'weflow-cli.ts'), 'utf8')
  assert.match(cli, /WEFLOW_PIPELINE_RESULT_FILE: resultFile/)
  assert.match(cli, /evaluateDailyArtifacts\(artifactStatus\(date\), run\.steps \?\? \[\]\)/)
  assert.match(cli, /evaluateDailyArtifacts\(artifactStatus\(previousDate\), previous\.steps \?\? \[\]\)/)
  // pipeline run：结果文件缺失/步骤失败都不伪称成功
  const at = cli.indexOf("if (opts.json) {\n            console.log(JSON.stringify({\n              success: true, action: 'pipeline.run'")
  assert.ok(at > 0, 'pipeline run 成功 JSON 仍在')
  const around = cli.slice(Math.max(0, at - 2600), at)
  assert.match(around, /WEFLOW_PIPELINE_RESULT_FILE: resultFile/)
  assert.match(around, /readPipelinePayload\(resultFile\)/)
  assert.match(around, /const stepFailure = failedSteps\.length > 0 \|\| payload\?\.success === false/)
  assert.match(around, /if \(!run\.ok \|\| stepFailure \|\| !payload\)/)
  // daily 主流程不再只看文件：旧 HTML 存在但本次 html 失败会被判不完整
  assert.match(cli, /const artifactsFull = evaluateDailyArtifacts\(artifactStatus\(date\), run\.steps \?\? \[\]\)/)
  assert.match(cli, /const complete = artifacts\.readme && artifacts\.articleIndex && artifacts\.reader/)
  // cleanup 失败不是步骤失败，但也不能静默丢掉：daily 透传 cleanup 并在人读输出告警，
  // 顶层 success 仍只表达本次产物是否完整（不把清理失败改写成"日报不完整"）。
  assert.match(cli, /const cleanupFailed = hasFailedCleanup\(run\.cleanup\)/)
  assert.match(cli, /\.\.\.\(run\.cleanup !== undefined \? \{ cleanup: run\.cleanup \} : \{\}\)/)
  assert.match(cli, /if \(hasFailedCleanup\(previous\.cleanup\)\)/)
  assert.match(cli, /图片清理未成功/)
})

test('A7/D3 接线：SNS 明确失败置非零退出；daily 读取并展示来源状态（不混 empty/failed）', () => {
  const cli = readFileSync(join(process.cwd(), 'bin', 'weflow-cli.ts'), 'utf8')
  // SNS timeline/users：失败分支先置 exitCode=1，再输出保留 error 字段的既有 JSON
  for (const [marker, label] of [
    ['朋友圈动态读取失败，无法判断是否有记录', 'timeline'],
    ['朋友圈用户列表读取失败，无法判断是否有记录', 'users'],
  ] as const) {
    const at = cli.indexOf(marker)
    assert.ok(at > 0, `找不到 SNS ${label} 失败文案`)
    const before = cli.slice(Math.max(0, at - 220), at)
    assert.match(before, /process\.exitCode = 1/, `SNS ${label} 失败必须非零退出`)
    const after = cli.slice(at, at + 320)
    assert.match(after, /success: result\.success/, `SNS ${label} 保留既有 success 字段`)
    assert.match(after, /error: result\.error \|\| null/, `SNS ${label} 保留既有 error 字段`)
  }
  // SNS stats/comments：失败置非零
  for (const code of ['SNS_STATS_FAILED', 'SNS_COMMENTS_FAILED']) {
    const at = cli.indexOf(code)
    assert.ok(at > 0, code)
    const around = cli.slice(Math.max(0, at - 260), at + 120)
    assert.match(around, /process\.exitCode = 1|process\.exit\(1\)/, `${code} 必须非零退出`)
  }
  // D3：daily 读 .articles.json.sourceStatus.summary 并打印四项分开计数
  assert.match(cli, /data\?\.sourceStatus\?\.summary/)
  assert.match(cli, /formatDailySourceSummary\(sourceSummary\(date\)\)/)
  assert.match(cli, /sourceSummary: sourceSummary\(date\)/)
})
