// Local feedback only. CI and release keep independent, complete suites.
// Workflows include templates, subprocesses and tests that read source as text.
// A source import graph alone cannot see these edges.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const groups = {
  ui: [/^panel-ux\.test\.ts$/, /^panel-packaging\.test\.ts$/, /^panel-lift-frames\.test\.ts$/, /^panel-server\.test\.ts$/],
  http: [/^local-http\.test\.ts$/, /^mcp-http\.test\.ts$/, /^http-api\.test\.ts$/,
    /^panel-server\.test\.ts$/, /^daily_reader_security_test\.py$/],
  harness: [/^assistant-orchestration-parity\.test\.ts$/, /^assistant-harness-.*\.test\.ts$/, /^panel-ux\.test\.ts$/, /^panel-server\.test\.ts$/],
  panel: [/^panel-.*\.test\.ts$/],
  reader: [/^daily_reader.*_test\.py$/, /^daily_read_edition_test\.py$/,
    /^(topic_exclusion|default_topic|output_root|output_pipeline_steps)_test\.py$/],
  mail: [/^daily_mail.*_test\.py$/, /^daily_read_edition_test\.py$/, /^opinion_timeline_test\.py$/],
  daily: [/^(biz_daily|daily|classify_daily|pipeline|output_pipeline|output_daily)_.*_test\.py$/,
    /^(article_meta_cache|default_topic|source_prior|topic_taxonomy|topic_exclusion|output_root|deep_summary_parallel|opinion_timeline)_test\.py$/,
    /^(output-pipeline-plan|pipeline-vault-default|output-runtime)\.test\.ts$/],
  annual: [/^annual_report_test\.py$/, /^annual-report-rich\.test\.ts$/, /^mcp-annual-report\.test\.ts$/],
  'annual-cli': [/^python-cli\.test\.ts$/, /^output-receipts\.test\.ts$/],
  agent: [/^assistant-.*\.test\.ts$/, /^agent-.*\.test\.ts$/,
    /^(panel-server|panel-cli|ask-boundary|ask-consumer|tool-registry|tool-param-consistency|mcp-protocol)\.test\.ts$/],
  mcp: [/^assistant-orchestration-parity\.test\.ts$/, /^mcp-.*\.test\.ts$/, /^(tool-registry|tool-param-consistency|output-mcp-read|assistant-tools-surface)\.test\.ts$/],
  docs: [/^doc-links\.test\.ts$/, /^decision-refs\.test\.ts$/, /^decisions-consistency\.test\.ts$/],
  commands: [/^docs-guards\.test\.ts$/, /^readme-counts\.test\.ts$/, /^check_readme_commands_test\.py$/,
    /^(macos-doc-consistency|operations-macos-guard|platform-support)\.test\.ts$/],
  counts: [/^architecture-counts\.test\.ts$/],
  pdf: [/^pdf-notes-cli\.test\.ts$/, /^pdf_notes_test\.py$/],
}

// A narrow allowlist. Shared helpers, permissions, entry points, lockfiles and
// unclassified paths must never silently opt out of the two regression suites.
const rules = [
  [/^resources\/panel\/(index\.html|panel\.css)$/, ['ui']],
  [/^resources\/panel\/(renderer\.js|[\w-]+\.png)$/, ['panel', 'harness']],
  [/^src\/panel\/(launch|userId)\.ts$/, ['panel']],
  [/^scripts\/(daily\/)?generate_html\.py$/, ['reader']],
  [/^scripts\/daily_mail\.py$/, ['mail']],
  [/^scripts\/(daily\/)?(biz_daily|classify_daily|daily_sources)\.py$/, ['daily']],
  [/^scripts\/data\/(annual_report_rich\.html|annual_report_sample\.json|annual_templates\/[\w.-]+)$/, ['annual']],
  [/^scripts\/annual_report\.py$/, ['annual', 'annual-cli']],
  [/^scripts\/pdf_notes\.py$/, ['pdf']],
  [/^src\/services\/assistant(Intent|Router|Routing|Attribution|JevMulti|Reconcile|Trace|Transcript|EvalReport)\.ts$/, ['agent']],
  [/^mcp-server\/toolAnnotations\.ts$/, ['mcp', 'commands']],
  [/^ARCHITECTURE\.md$/, ['counts', 'docs', 'commands']],
  [/^(README(\.en)?|OPERATIONS|CONTRIBUTING|SECURITY|docs\/(COMMANDS|AGENT))\.md$/, ['docs', 'commands']],
  [/^(AGENTS|CLAUDE|CHANGELOG|docs\/(DECISIONS|PROJECT_STATE|TESTING|AGENT_ITERATIONS))\.md$/, ['docs']],
  [/^docs\/[\w.-]+\.md$/, ['docs', 'commands']],
  [/^docs\/(assets|images)\/[\w.-]+\.(png|jpe?g|webp|gif|svg)$/i, ['docs']],
]

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 })
}

// Keep staged and unstaged diffs separate so opposite edits don't cancel.
// --no-renames exposes the old (deleted) path too. NULs preserve spaces.
export function changes(cwd, base) {
  const files = new Map()
  const diff = (...args) => {
    const fields = git(cwd, 'diff', '--no-ext-diff', '--no-renames', '--name-status', '-z', ...args, '--').split('\0')
    for (let i = 0; i < fields.length - 1; i += 2) {
      const kind = fields[i]
      const path = fields[i + 1]
      if (!path || kind === 'U') throw new Error('Git 差异不可用或有未解决冲突')
      if (!files.has(path) || files.get(path) === 'M' || !['A', 'M'].includes(kind)) files.set(path, kind)
    }
  }
  const head = git(cwd, 'rev-parse', '--verify', 'HEAD').trim()
  if (base) {
    const ref = git(cwd, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim()
    diff(git(cwd, 'merge-base', head, ref).trim(), head)
  }
  diff('--cached', head)
  diff()
  for (const path of git(cwd, 'ls-files', '--others', '--exclude-standard', '-z').split('\0')) {
    if (path && !files.has(path)) files.set(path, 'A')
  }
  return [...files].map(([path, kind]) => ({ path, kind }))
}

export function plan(files, { focus = [], full = false } = {}, names = readdirSync(join(root, 'test'))) {
  const scopes = new Set(focus)
  const chosen = new Set()
  const docs = []
  const reasons = []
  let build = false
  for (const { path, kind } of files) {
    if (!['M', 'A'].includes(kind)) {
      full = true
      reasons.push(kind + ' ' + path + ' → 删除、移动或类型变化')
      continue
    }
    const t = /^test\/([a-zA-Z_][\w-]*(?:\.test\.ts|_test\.py))$/.exec(path)
    if (t && names.includes(t[1])) {
      chosen.add(t[1])
      scopes.add('counts')
      build = true // even a single changed test may use cli.cjs + dist
      reasons.push(path + ' → 测试文件本身 + 计数')
      continue
    }
    const selected = rules.find(([pattern]) => pattern.test(path))?.[1]
    if (!selected) {
      reasons.push(path + ' → 共享或未映射路径')
      full = true
      continue
    }
    reasons.push(path + ' → ' + selected.join(', '))
    for (const group of selected) scopes.add(group)
    if (selected.includes('commands') && path.endsWith('.md')) docs.push(path)
    if (/\.(ts|py)$/.test(path) && kind === 'A') scopes.add('counts')
    if (path.endsWith('.ts')) build = true
  }
  if (full) return { mode: 'full', build: true, reasons, scopes: [], node: [], python: [], docs: [] }
  if (!scopes.size) return { mode: 'clean', build: false, reasons, scopes: [], node: [], python: [], docs: [] }
  for (const scope of scopes) {
    if (!Object.hasOwn(groups, scope)) throw new Error('未知测试组 ' + scope + '，可选 ' + Object.keys(groups).join(', '))
    for (const pattern of groups[scope]) {
      const hits = names.filter(name => pattern.test(name))
      if (!hits.length) throw new Error(scope + ' 匹配为空 ' + pattern + '，请更新规则或执行 npm run test:full')
      hits.forEach(name => chosen.add(name))
    }
  }
  build ||= ['agent', 'mcp', 'commands', 'annual-cli'].some(k => scopes.has(k))
  const sorted = [...chosen].sort()
  return { mode: focus.length ? 'focus' : 'changed', build, reasons, scopes: [...scopes],
    node: sorted.filter(n => n.endsWith('.test.ts')), python: sorted.filter(n => n.endsWith('_test.py')), docs }
}

const pySubset = `import sys, unittest
sys.path.insert(0, 'test')
suite = unittest.defaultTestLoader.loadTestsFromNames(sys.argv[1:])
if not suite.countTestCases(): raise SystemExit("No Python cases collected")
result = unittest.TextTestRunner().run(suite)
sys.exit(0 if result.wasSuccessful() else 1)`

function execute(p) {
  const home = mkdtempSync(join(tmpdir(), 'weflow-test-home-'))
  const env = { ...process.env, HOME: home, USERPROFILE: home, PYTHONIOENCODING: 'utf-8' }
  for (const key of Object.keys(env)) if (/^WEFLOW_|_API_KEY$/i.test(key)) delete env[key]
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const run = (bin, args) => {
    const child = spawnSync(bin, args, { cwd: root, env, stdio: 'inherit', shell: false })
    if (child.error) throw child.error
    if (child.status !== 0) {
      process.exitCode = child.status || 1
      throw new Error(bin + ' 返回 ' + (child.signal || child.status) + '，后续步骤未执行')
    }
  }
  const npm = command => {
    if (!process.env.npm_execpath) throw new Error('请通过 npm run 运行')
    run(process.execPath, [process.env.npm_execpath, 'run', command])
  }
  try {
    if (p.build) npm('build')
    if (p.mode === 'full') {
      run(python, ['scripts/sync_architecture_counts.py', '--check'])
      // Reuse V8 compilation work across CLI children only within this run.
      // No test results are cached. Keep coverage runs and user settings intact.
      if (!env.NODE_V8_COVERAGE && !env.NODE_DISABLE_COMPILE_CACHE && !env.NODE_COMPILE_CACHE)
        env.NODE_COMPILE_CACHE = join(home, 'node-compile-cache')
      npm('test')
      run(python, ['-m', 'unittest', 'discover', '-s', 'test', '-p', '*_test.py'])
      return
    }
    if (p.node.length) run(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=4', ...p.node.map(n => 'test/' + n)])
    if (p.python.length) run(python, ['-c', pySubset, ...p.python.map(n => n.slice(0, -3))])
    if (p.scopes.includes('commands')) {
      run(python, ['scripts/check_readme_commands.py', '--self-test'])
      run(python, ['scripts/check_readme_commands.py', ...(p.docs.length ? ['--no-capabilities', '--files', ...p.docs] : [])])
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    plan: { type: 'boolean' }, json: { type: 'boolean' }, full: { type: 'boolean' },
    focus: { type: 'boolean' }, base: { type: 'string' },
  } })
  if (Boolean(values.focus) !== Boolean(positionals.length) ||
      values.focus && (values.full || values.base) || values.full && values.base ||
      values.base === '' || values.json && !values.plan) {
    throw new Error('用法 npm run test:changed [-- --base <ref>] 或 npm run test:focus -- <组名> ...。--json 仅用于 --plan')
  }
  const files = values.focus || values.full ? [] : changes(root, values.base)
  const p = plan(files, { focus: positionals, full: values.full })
  if (values.json) return console.log(JSON.stringify(p, null, 2))
  for (const reason of p.reasons) console.log('  ' + reason)
  if (p.mode === 'clean') return console.log('工作区无变更，未运行测试。比较已提交代码请传 --base <ref>。')
  if (p.mode === 'focus') console.log('手动指定范围，未检查其他改动。')
  console.log(p.mode === 'full' ? '完整回归 · 构建 + npm test + Python discover' :
    '局部反馈 · ' + p.scopes.join(' + ') + ' · Node ' + p.node.length + ' / Python ' + p.python.length + ' 个文件' + (p.build ? ' · 先构建' : ''))
  if (values.plan) {
    if (p.node.length || p.python.length) console.log([...p.node, ...p.python].join('\n'))
    return
  }
  const start = performance.now()
  execute(p)
  console.log('已执行 ' + p.mode + ' · ' + ((performance.now() - start) / 1000).toFixed(1) + ' 秒，请同时核对跳过数。')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main() } catch (err) {
    console.error(err.message)
    process.exitCode ||= 1
  }
}
