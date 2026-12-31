/**
 * 输出与读取可靠性（weflow-output-handoff）——**真实 CLI 子进程实测**。
 *
 * 前面的单元测试已经覆盖纯函数与静态接线；这里补交接包验收要求的“实际入口”：
 * - A4：`pipeline run` 的预览 / 确认 / 实际执行共用同一份计划；未授权与 `--dry-run` 不执行；
 * - A5：`daily` 在旧 HTML 尚在但本次 HTML 失败时判不完整；完整产物/来源摘要/`--yesterday`/cleanup；
 * - A7：SNS 明确失败非零、成功空退出 0、成功有值保留 schema；
 * - B1/B2：坏配置下 `contacts` / `new-messages` 返回错误信封而不是空成功；
 * - C5：`new-messages --watch --json` 的 JSONL 只有消息帧（0/2 条），失败单行错误非零。
 *
 * 不碰真实微信数据/真实配置/网络/邮件/模型：用临时 HOME + 临时输出目录，并让测试自带的
 * `sitecustomize.py` 在 Python 入口拦截 `scripts/pipeline.py` 与 `scripts/nt_decrypt.py`
 * （只写合成结果/合成消息）。假 Python 只在设置了对应私有环境变量的子进程里生效。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { buildPipelineRunPlan } from '../bin/pipelinePlan.js'
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Client } from "@modelcontextprotocol/client";

const CLI = join(process.cwd(), 'bin', 'weflow-cli.ts')
const ANSI = /\u001b\[[0-9;]*m/

const SITECUSTOMIZE = [
  'import os, sys, json',
  'argv = list(sys.argv)',
  "script = (argv[0] if argv else '').replace(chr(92), '/')",
  "pipeline_mode = os.environ.get('FAKE_PIPELINE_SCENARIO', '')",
  "if pipeline_mode and script.endswith('/scripts/pipeline.py'):",
  "    capture = os.environ.get('FAKE_PIPELINE_CAPTURE')",
  '    if capture:',
  "        with open(capture, 'a', encoding='utf-8') as f:",
  "            f.write(json.dumps(argv[1:], ensure_ascii=False) + '\\n')",
  '    args = argv[1:]',
  '    date = None',
  '    for i, a in enumerate(args):',
  "        if a == '--date' and i + 1 < len(args):",
  '            date = args[i + 1]',
  "    root = os.environ.get('WEFLOW_OUTPUT_DIR', '')",
  "    steps = [{'id': 'biz_daily', 'name': 'biz_daily', 'status': 'ok'}]",
  "    cleanup = {'status': 'ok', 'removed': 0}",
  '    success = True',
  "    if pipeline_mode.startswith('daily_'):",
  "        day = os.path.join(root, 'biz-daily', date or 'unknown')",
  '        os.makedirs(day, exist_ok=True)',
  '        def write(name, text):',
  "            with open(os.path.join(day, name), 'w', encoding='utf-8') as f:",
  '                f.write(text)',
  "        write('README.md', '# synthetic daily\\n')",
  "        summary = {'total': 4, 'ok': 1, 'empty': 1, 'failed': 1, 'skipped': 1, 'gap': True, 'keptArticles': 1}",
  "        write('.articles.json', json.dumps({'date': date, 'articles': [{'title': 'synthetic article'}], 'sourceStatus': {'sources': [], 'summary': summary}}, ensure_ascii=False))",
  "        if pipeline_mode == 'daily_html_failed':",
  "            steps.append({'id': 'generate_html', 'name': 'generate_html', 'status': 'failed', 'exitCode': 1})",
  '            success = False',
  '        else:',
  "            write('index.html', '<html>synthetic current run</html>')",
  "            steps.append({'id': 'generate_html', 'name': 'generate_html', 'status': 'ok'})",
  "            if pipeline_mode == 'daily_cleanup_failed':",
  "                cleanup = {'status': 'failed', 'reason': 'cleanup_failed'}",
  '                success = False',
  '    else:',
  "        steps.append({'id': 'generate_html', 'name': 'generate_html', 'status': 'ok'})",
  "    result_file = os.environ.get('WEFLOW_PIPELINE_RESULT_FILE')",
  '    if result_file:',
  "        payload = {'action': 'pipeline.run', 'success': success, 'exitCode': 0, 'date': date, 'error': None,",
  "                   'failedSteps': [] if success else ['generate_html'], 'steps': steps, 'cleanup': cleanup}",
  "        with open(result_file, 'w', encoding='utf-8') as f:",
  '            f.write(json.dumps(payload, ensure_ascii=False))',
  "    sys.stdout.write('fake pipeline\\n'); sys.stdout.flush()",
  '    os._exit(0)',
  '',
  "mail_mode = os.environ.get('FAKE_MAIL_MODE', '')",
  "if mail_mode and script.endswith('/scripts/daily_mail.py'):",
  "    capture = os.environ.get('FAKE_MAIL_CAPTURE')",
  '    if capture:',
  "        with open(capture, 'a', encoding='utf-8') as f:",
  "            f.write(json.dumps(argv[1:], ensure_ascii=False) + '\\n')",
  "    sys.stdout.write('fake mail to synthetic@example.invalid subject synthetic\\n'); sys.stdout.flush()",
  "    sys.stderr.write('fake mail stderr\\n'); sys.stderr.flush()",
  "    os._exit(0 if mail_mode == 'ok' else 3)",
  '',
  "if script.endswith('/scripts/nt_decrypt.py'):",
  "    sub = argv[1] if len(argv) > 1 else ''",
  "    sns_mode = os.environ.get('FAKE_SNS_MODE', '')",
  "    watch_mode = os.environ.get('FAKE_WATCH_MODE', '')",
  "    if sub == 'sessions':",
  "        out = {'sessions': [{'username': 'wxid_a', 'displayName': '联系人A', 'lastTimestamp': 2000000000, 'summary': 'synthetic'}]}",
  "    elif sub == 'messages' and watch_mode:",
  "        if watch_mode == 'page_fail':",
  '            off = 0',
  '            for i, a in enumerate(argv):',
  "                if a == '--offset' and i + 1 < len(argv):",
  '                    off = int(argv[i + 1])',
  '            if off > 0:',
  "                out = {'error': '合成分片读取失败'}",
  '            else:',
  '                t = 1767225600',
  "                msgs = [{'localId': i + 1, 'serverId': 's%d' % (i + 1), 'localType': 1, 'createTime': t, 'isSend': 0, 'senderUsername': 'wxid_a', 'senderDisplay': '联系人A', 'content': 'm%d' % (i + 1), 'rawContent': 'm%d' % (i + 1), 'parsedContent': 'm%d' % (i + 1)} for i in range(500)]",
  "                out = {'success': True, 'messages': msgs, 'shards': {'scanned': 1, 'opened': 1, 'failed': 0, 'items': [{'name': 'message_0.db', 'opened': True, 'hasTalkerTable': True, 'rowsForTalker': 500, 'reason': None}]}}",
  "        elif watch_mode == 'fail':",
  "            out = {'error': '合成分片读取失败'}",
  "        elif watch_mode == 'zero':",
  "            out = {'success': True, 'messages': [], 'shards': {'scanned': 1, 'opened': 1, 'failed': 0}}",
  '        else:',
  '            t = 1800000000',
  "            out = {'success': True, 'messages': [",
  "                {'localId': 1, 'serverId': 's1', 'localType': 1, 'createTime': t, 'isSend': 0, 'senderUsername': 'wxid_a', 'senderDisplay': '联系人A', 'content': '第一条', 'rawContent': '第一条', 'parsedContent': '第一条'},",
  "                {'localId': 2, 'serverId': 's2', 'localType': 1, 'createTime': t, 'isSend': 0, 'senderUsername': 'wxid_a', 'senderDisplay': '联系人A', 'content': '第二条', 'rawContent': '第二条', 'parsedContent': '第二条'},",
  "            ], 'shards': {'scanned': 1, 'opened': 1, 'failed': 0, 'items': [{'name': 'message_0.db', 'opened': True, 'hasTalkerTable': True, 'rowsForTalker': 2, 'reason': None}]}}",
  "    elif sub in ('sns-timeline', 'sns-usernames', 'sns-stats', 'sns-comments') and sns_mode:",
  "        if sns_mode == 'fail':",
  "            out = {'error': 'sns.db 读取失败（合成）'}",
  "        elif sub == 'sns-timeline':",
  "            timeline = [] if sns_mode == 'empty' else [{'tid': '1', 'username': 'wxid_a', 'nickname': '甲', 'content': '合成动态', 'create_time': 1700000000}]",
  "            out = {'success': True, 'schema': 'weflow-sns/v1', 'timeline': timeline}",
  "        elif sub == 'sns-usernames':",
  "            out = {'success': True, 'usernames': [] if sns_mode == 'empty' else ['wxid_a']}",
  "        elif sub == 'sns-stats':",
  "            out = {'success': True, 'data': {'totalPosts': 0 if sns_mode == 'empty' else 1, 'totalFriends': 0 if sns_mode == 'empty' else 1, 'myPosts': 0}}",
  '        else:',
  "            out = {'success': True, 'schema': 'weflow-sns-comments/v1', 'feeds': []}",
  '    else:',
  "        out = {'error': 'unexpected fake nt_decrypt subcommand: ' + sub}",
  "    sys.stdout.write(json.dumps(out, ensure_ascii=False)); sys.stdout.flush(); os._exit(0)",
].join('\n')

interface Ctx {
  root: string
  home: string
  site: string
  out: string
  capture: string
}

function setup(): Ctx {
  const root = mkdtempSync(join(tmpdir(), 'weflow-output-runtime-'))
  const home = join(root, 'home')
  const site = join(root, 'site')
  const out = join(root, 'out')
  mkdirSync(join(home, '.weflow-cli'), { recursive: true })
  mkdirSync(site, { recursive: true })
  mkdirSync(join(out, 'biz-daily'), { recursive: true })
  writeFileSync(join(site, 'sitecustomize.py'), SITECUSTOMIZE, 'utf8')
  return { root, home, site, out, capture: join(root, 'capture.log') }
}

function baseEnv(ctx: Ctx, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: ctx.home,
    USERPROFILE: ctx.home,
    PYTHONPATH: [ctx.site, process.env.PYTHONPATH].filter(Boolean).join(delimiter),
    WEFLOW_OUTPUT_DIR: ctx.out,
    FAKE_PIPELINE_CAPTURE: ctx.capture,
    ...extra,
  }
}

function runCli(ctx: Ctx, args: string[], extra: Record<string, string> = {}) {
  return spawnSync(process.execPath, ['--import', 'tsx', CLI, ...args], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 60_000, env: baseEnv(ctx, extra),
  })
}

function writeSyntheticConfig(ctx: Ctx): void {
  const data = join(ctx.root, 'data')
  mkdirSync(data, { recursive: true })
  const nt = join(data, 'nt_message_0.db')
  const sns = join(data, 'sns.db')
  writeFileSync(nt, '')
  writeFileSync(sns, '')
  writeFileSync(join(ctx.home, '.weflow-cli', 'config.json'), JSON.stringify({
    version: 1, dataVersion: '4.x', dbPath: data, wxid: 'wxid_demo',
    ntDbPath: nt, ntKey: '11'.repeat(32), ntSalt: '22'.repeat(16),
    snsDbPath: sns, snsKey: '33'.repeat(32), snsSalt: '44'.repeat(16),
  }, null, 2), 'utf8')
}

function writeBadConfig(ctx: Ctx): void {
  const missing = join(ctx.root, 'missing-data')
  writeFileSync(join(ctx.home, '.weflow-cli', 'config.json'), JSON.stringify({
    version: 1, dataVersion: '4.x', dbPath: missing, wxid: 'wxid_demo',
    decryptKey: '00'.repeat(32),
    ntDbPath: join(missing, 'db_storage', 'message', 'message_0.db'),
    ntKey: '11'.repeat(32), ntSalt: '22'.repeat(16),
  }, null, 2), 'utf8')
}

function capturedArgv(ctx: Ctx): string[][] {
  if (!existsSync(ctx.capture)) return []
  const text = readFileSync(ctx.capture, 'utf8').trim()
  return text ? text.split('\n').map(line => JSON.parse(line)) : []
}

function runWatch(ctx: Ctx, mode: string, waitMs: number): Promise<{ out: string; err: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [
      '--import', 'tsx', CLI, 'new-messages', '--since', '1h', '--watch', '--json', '--interval', '1',
    ], { cwd: process.cwd(), env: baseEnv(ctx, { FAKE_WATCH_MODE: mode }), stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString() })
    let settled = false
    let killTimer: NodeJS.Timeout | undefined
    let hardTimer: NodeJS.Timeout | undefined
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      if (killTimer) clearTimeout(killTimer)
      if (hardTimer) clearTimeout(hardTimer)
      resolve({ out, err, code })
    }
    child.on('close', (code) => finish(code))
    if (mode === 'fail') {
      hardTimer = setTimeout(() => { child.kill('SIGKILL') }, 15_000)
    } else {
      killTimer = setTimeout(() => {
        try { child.kill('SIGINT') } catch { /* already gone */ }
        hardTimer = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* already gone */ } }, 3000)
      }, waitMs)
    }
  })
}

test('A4 实测：无 --yes / --dry-run 不执行 Python；--yes 实际 argv 与预览计划一致', () => {
  const ctx = setup()
  try {
    const base = { engine: 'deepseek', wikiLimit: 20, aiReportRange: 1, interest: 'AI', sources: [] }
    const flags = ['--with-vault', '--with-wiki', '--deep', '--skip-classify', '--skip-html', '--skip-ai-report', '--no-summary']

    let r = runCli(ctx, ['pipeline', 'run', '--json'], { FAKE_PIPELINE_SCENARIO: 'pipeline_ok' })
    assert.equal(r.status, 1, r.stderr || r.stdout)
    assert.equal(JSON.parse(r.stdout).code, 'CONFIRMATION_REQUIRED')
    assert.equal(existsSync(ctx.capture), false, '未授权时不得执行 Python')

    r = runCli(ctx, ['pipeline', 'run', '--dry-run', '--json', ...flags], { FAKE_PIPELINE_SCENARIO: 'pipeline_ok' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const preview = JSON.parse(r.stdout)
    assert.equal(existsSync(ctx.capture), false, '--dry-run 不得执行 Python')
    const plan = buildPipelineRunPlan({
      ...base, withVault: true, withWiki: true, deep: true, skipClassify: true, skipHtml: true, skipAiReport: true, summary: false,
    })
    assert.deepEqual(preview, plan.preview, '真实 CLI 的预览输出必须等于共享计划')

    r = runCli(ctx, ['pipeline', 'run', '--yes', '--json', ...flags], { FAKE_PIPELINE_SCENARIO: 'pipeline_ok' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const ok = JSON.parse(r.stdout)
    assert.equal(ok.success, true)
    assert.ok(Array.isArray(ok.steps) && ok.steps.length === 2, '成功回执带真实步骤')
    let lines = capturedArgv(ctx)
    assert.equal(lines.length, 1)
    assert.deepEqual(lines[0], plan.args, '实际传给 pipeline.py 的 argv 必须与预览计划完全一致')

    const noai = buildPipelineRunPlan({ ...base, ai: false, withVault: true })
    r = runCli(ctx, ['pipeline', 'run', '--yes', '--json', '--no-ai', '--with-vault'], { FAKE_PIPELINE_SCENARIO: 'pipeline_ok' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    lines = capturedArgv(ctx)
    assert.equal(lines.length, 2)
    assert.deepEqual(lines[1], noai.args, '关闭 AI 时仍按原选项同步 Vault，且不误传 --no-summary')
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('A5 实测：旧 HTML 仍在但本次 generate_html 失败 → JSON/文本均判不完整且非零', () => {
  const ctx = setup()
  try {
    const oldHtml = '<html>OLD_HTML_FROM_PREVIOUS_RUN</html>'
    const date = '2026-12-29'
    const day = join(ctx.out, 'biz-daily', date)
    mkdirSync(day, { recursive: true })
    writeFileSync(join(day, 'index.html'), oldHtml, 'utf8')

    let r = runCli(ctx, ['daily', '--date', date, '--json', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_html_failed' })
    assert.equal(r.status, 1, r.stderr || r.stdout)
    assert.equal(ANSI.test(r.stdout), false, 'JSON stdout 不能有 ANSI')
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'DAILY_OUTPUT_INCOMPLETE')
    assert.deepEqual(body.artifacts, { readme: true, articleIndex: true, reader: false })
    assert.equal(body.mail, null)
    assert.equal(body.steps.find((s: any) => s.id === 'generate_html').status, 'failed')
    assert.equal(readFileSync(join(day, 'index.html'), 'utf8'), oldHtml, '旧 HTML 不能被改写或当成本次产物')

    // 文本模式：同样识别不完整并非零退出，不出现“已就绪”
    const date2 = '2026-12-27'
    const day2 = join(ctx.out, 'biz-daily', date2)
    mkdirSync(day2, { recursive: true })
    writeFileSync(join(day2, 'index.html'), oldHtml, 'utf8')
    r = runCli(ctx, ['daily', '--date', date2, '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_html_failed' })
    assert.equal(r.status, 1, r.stderr || r.stdout)
    const combined = r.stdout + '\n' + r.stderr
    assert.match(combined, /日报产物不完整/)
    assert.match(combined, /reader/)
    assert.doesNotMatch(combined, /日报文件已就绪/)
    assert.equal(readFileSync(join(day2, 'index.html'), 'utf8'), oldHtml)
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('A5 实测：本次步骤成功且文件齐 → 完整、来源四项分开；--yesterday 只跑一次', () => {
  const ctx = setup()
  try {
    let r = runCli(ctx, ['daily', '--date', '2026-12-28', '--json', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_ok' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, true)
    assert.equal(body.code, null)
    assert.deepEqual(body.artifacts, { readme: true, articleIndex: true, reader: true })
    assert.equal(body.steps.find((s: any) => s.id === 'generate_html').status, 'ok')
    assert.equal(body.sourceSummary.total, 4)
    assert.equal(body.sourceSummary.ok, 1)
    assert.equal(body.sourceSummary.empty, 1)
    assert.equal(body.sourceSummary.failed, 1)
    assert.equal(body.sourceSummary.skipped, 1)

    r = runCli(ctx, ['daily', '--date', '2026-12-26', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_ok' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    assert.match(r.stdout + '\n' + r.stderr, /来源：成功 1 · 未更新 1 · 失败 1 · 跳过 1/)

    // --yesterday：目标日就是“昨天”，原缺失时只调用一次 pipeline（不再自动补前天/今天）
    const ctx2 = setup()
    try {
      const now = new Date()
      // 与实现同一算法：用 Date 构造器把「日 - 1」进位（月初/年初不能拼出 2027-01-00 这种非法日期）
      const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
      const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`
      r = runCli(ctx2, ['daily', '--yesterday', '--json', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_ok' })
      assert.equal(r.status, 0, r.stderr || r.stdout)
      const ybody = JSON.parse(r.stdout)
      assert.equal(ybody.date, yesterday)
      assert.equal(ybody.success, true)
      const caps = capturedArgv(ctx2)
      assert.equal(caps.length, 1, `--yesterday 只应执行一次 pipeline，实际 ${caps.length} 次`)
      assert.equal(caps[0][caps[0].indexOf('--date') + 1], yesterday)
    } finally {
      rmSync(ctx2.root, { recursive: true, force: true })
    }
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('A5 实测：cleanup 失败带出 cleanup/告警，但不把完整产物改判成不完整', () => {
  const ctx = setup()
  try {
    let r = runCli(ctx, ['daily', '--date', '2026-12-25', '--json', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_cleanup_failed' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, true, '顶层 success 仍只表达产物完整性')
    assert.deepEqual(body.cleanup, { status: 'failed', reason: 'cleanup_failed' })
    assert.equal(body.artifacts.reader, true)

    r = runCli(ctx, ['daily', '--date', '2026-12-24', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_cleanup_failed' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    const combined = r.stdout + '\n' + r.stderr
    assert.match(combined, /图片清理未成功/)
    assert.match(combined, /日报文件已就绪/)
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('A7 实测：SNS 明确失败非零且保留 error；成功空退出 0；成功有值保留 schema', () => {
  const ctx = setup()
  writeSyntheticConfig(ctx)
  try {
    let r = runCli(ctx, ['sns', 'timeline', '--json'], { FAKE_SNS_MODE: 'fail' })
    assert.equal(r.status, 1, r.stderr || r.stdout)
    assert.equal(ANSI.test(r.stdout), false)
    let body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.deepEqual(body.timeline, [])
    assert.match(String(body.error), /sns\.db 读取失败/)
    r = runCli(ctx, ['sns', 'timeline'], { FAKE_SNS_MODE: 'fail' })
    assert.equal(r.status, 1)
    let combined = r.stdout + '\n' + r.stderr
    assert.match(combined, /朋友圈动态读取失败/)
    assert.doesNotMatch(combined, /未找到朋友圈动态/)

    r = runCli(ctx, ['sns', 'timeline', '--json'], { FAKE_SNS_MODE: 'empty' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    body = JSON.parse(r.stdout)
    assert.equal(body.success, true)
    assert.deepEqual(body.timeline, [])
    assert.equal(body.error, null)
    r = runCli(ctx, ['sns', 'timeline'], { FAKE_SNS_MODE: 'empty' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    assert.match(r.stdout, /未找到朋友圈动态/)

    r = runCli(ctx, ['sns', 'timeline', '--json'], { FAKE_SNS_MODE: 'value' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    body = JSON.parse(r.stdout)
    assert.equal(body.success, true)
    assert.equal(body.schema, 'weflow-sns/v1')
    assert.equal(body.timeline.length, 1)
    assert.equal(body.timeline[0].content, '合成动态')

    for (const [sub, code] of [['users', null], ['stats', 'SNS_STATS_FAILED'], ['comments', 'SNS_COMMENTS_FAILED']] as const) {
      r = runCli(ctx, ['sns', sub, '--json'], { FAKE_SNS_MODE: 'fail' })
      assert.equal(r.status, 1, `${sub}: ${r.stderr || r.stdout}`)
      body = JSON.parse(r.stdout)
      assert.equal(body.success, false, sub)
      assert.match(String(body.error), /sns\.db 读取失败/, sub)
      if (code) assert.equal(body.code, code, sub)
    }
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('A6 实测：daily --email 只把 mail 步骤结果放进 JSON，虚构收件人日志不混进 stdout', () => {
  const ctx = setup()
  try {
    const mailCapture = join(ctx.root, 'mail-capture.log')
    let r = runCli(ctx, [
      'daily', '--date', '2026-12-23', '--json', '--yes', '--no-ai',
      '--email', '--mail-to', 'synthetic@example.invalid',
    ], { FAKE_PIPELINE_SCENARIO: 'daily_ok', FAKE_MAIL_MODE: 'ok', FAKE_MAIL_CAPTURE: mailCapture })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    let body = JSON.parse(r.stdout)
    assert.equal(body.success, true)
    assert.deepEqual(body.mail, { ok: true, code: 0 }, 'mail.ok 只表示进程正常结束')
    assert.equal(r.stdout.includes('synthetic@example.invalid'), false, 'JSON stdout 不混收件人日志')
    assert.equal(r.stdout.includes('fake mail'), false, 'JSON stdout 不混邮件脚本日志')
    assert.ok(existsSync(mailCapture), '邮件步骤确实被调用')
    assert.match(readFileSync(mailCapture, 'utf8'), /--date.*2026-12-23/)

    r = runCli(ctx, [
      'daily', '--date', '2026-12-22', '--json', '--yes', '--no-ai', '--email',
    ], { FAKE_PIPELINE_SCENARIO: 'daily_ok', FAKE_MAIL_MODE: 'fail', FAKE_MAIL_CAPTURE: mailCapture })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    body = JSON.parse(r.stdout)
    assert.equal(body.success, true, '邮件失败不把已完整的日报文件改判为不完整')
    assert.deepEqual(body.mail, { ok: false, code: 3 }, '非零退出码保留')
    assert.equal(r.stdout.includes('synthetic@example.invalid'), false)
    assert.equal(r.stdout.includes('fake mail'), false)
    assert.match(r.stderr, /邮件步骤未成功/)
    assert.doesNotMatch(r.stdout + '\n' + r.stderr, /已发送|请重发|重新发送/)

    r = runCli(ctx, ['daily', '--date', '2026-12-21', '--json', '--yes', '--no-ai'], { FAKE_PIPELINE_SCENARIO: 'daily_ok' })
    assert.equal(r.status, 0, r.stderr || r.stdout)
    assert.equal(JSON.parse(r.stdout).mail, null, '未请求邮件时 mail=null')
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('A8 实测：MCP export_messages 前页有消息、后页失败 → partial/READ_FAILED、保留消息且不传 detail', { timeout: 40_000 }, async () => {
  const ctx = setup()
  writeSyntheticConfig(ctx)
  try {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
      stderr: 'pipe',
      env: {
        ...baseEnv(ctx, { FAKE_WATCH_MODE: 'page_fail' }),
        WEFLOW_DAEMON: '0', WEFLOW_WARMUP: '0', WEFLOW_MCP_WARMUP: '0',
      },
    })
    const client = new Client({ name: 'weflow-output-runtime-a8', version: '1.0.0' })
    try {
      await client.connect(transport)
      const out = await client.callTool({
        name: 'wechat.export_messages',
        arguments: { contact: '联系人A', from: '2026-01-01', to: '2026-01-02', limit: 1000 },
      })
      const text = String((out.content[0] as any).text || '')
      const body = JSON.parse(text)
      assert.equal(body.meta.coverage, 'partial', '前页干净报告不能掩盖后页失败')
      assert.ok(body.meta.warnings.includes('READ_FAILED'))
      assert.ok(body.failure && typeof body.failure.message === 'string')
      assert.equal(Object.prototype.hasOwnProperty.call(body.failure, 'detail'), false, 'failure 不传 detail')
      assert.equal(body.messages.length, 500, '前页已读消息保留')
    } finally {
      await client.close()
    }
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('B1/B2 实测：坏配置下 contacts / new-messages 明确失败并退出 1，不写成空成功', () => {
  const ctx = setup()
  writeBadConfig(ctx)
  try {
    let r = runCli(ctx, ['contacts', '--json'])
    assert.equal(r.status, 1, r.stderr || r.stdout)
    assert.equal(ANSI.test(r.stdout), false)
    let body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'CONTACTS_FAILED')
    assert.equal(body.contacts, undefined, '失败信封不能带 contacts:[] 冒充空集合')
    assert.match(String(body.error), /没能连上|连接|失败/)

    r = runCli(ctx, ['contacts'])
    assert.equal(r.status, 1)
    const combined = r.stdout + '\n' + r.stderr
    assert.match(combined, /联系人读取失败/)
    assert.doesNotMatch(combined, /未找到联系人/)

    r = runCli(ctx, ['new-messages', '--since', '1h', '--json'])
    assert.equal(r.status, 1, r.stderr || r.stdout)
    assert.equal(ANSI.test(r.stdout), false)
    body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'NEW_MESSAGES_FAILED')
    assert.match(String(body.error), /读取会话列表失败/)
    assert.ok(body.next, '失败信封带下一步')
    assert.equal(body.count, undefined, '失败信封不能带 count:0 冒充空窗')
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})

test('C5 实测：new-messages --watch --json 只输出 0/2 条 JSONL 消息帧；读取失败单行错误非零', async () => {
  const ctx = setup()
  writeSyntheticConfig(ctx)
  try {
    let r = await runWatch(ctx, 'two', 4500)
    let lines = r.out.trim() ? r.out.trim().split('\n') : []
    assert.equal(lines.length, 2, `应恰好 2 条消息帧（后续轮询不重复交付）：${r.out.slice(0, 400)}`)
    for (const line of lines) {
      const item = JSON.parse(line)
      assert.equal(item.contact, '联系人A')
      assert.equal(typeof item.text, 'string')
    }
    assert.equal(ANSI.test(r.out), false)
    assert.doesNotMatch(r.out, /正在|下一步|读取失败|提示/)

    r = await runWatch(ctx, 'zero', 3000)
    assert.equal(r.out.trim(), '', '0 条时 stdout 为空，不输出文案帧或空数组')

    r = await runWatch(ctx, 'fail', 0)
    lines = r.out.trim() ? r.out.trim().split('\n') : []
    assert.equal(r.code, 1, `读取失败应非零退出：${r.err}`)
    assert.equal(lines.length, 1, `失败只输出一行 JSON 错误：${r.out}`)
    const errBody = JSON.parse(lines[0])
    assert.equal(errBody.success, false)
    assert.equal(errBody.code, 'NEW_MESSAGES_FAILED')
    assert.equal(ANSI.test(r.out), false)
  } finally {
    rmSync(ctx.root, { recursive: true, force: true })
  }
})
