import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { changes, plan } from '../scripts/test-changed.mjs'

const select = (...paths: string[]) => plan(paths.map(path => ({ path, kind: 'M' })))

test('局部反馈覆盖两种语言、交叉依赖与去重', () => {
  const p = select('resources/panel/panel.css', 'scripts/generate_html.py', 'scripts/daily_mail.py')
  assert.equal(p.mode, 'changed')
  assert.equal(p.build, false)
  assert.ok(p.node.includes('panel-ux.test.ts'))
  assert.ok(!p.node.includes('recheck-cli.test.ts'))
  assert.ok(!p.node.includes('panel-cli.test.ts'))
  assert.ok(select('resources/panel/renderer.js').node.includes('panel-cli.test.ts'))
  assert.ok(select('resources/panel/renderer.js').node.includes('assistant-harness-entry-consistency.test.ts'))
  assert.ok(p.python.includes('daily_reader_cover_test.py'))
  // WP4（D-285）：实现迁入 scripts/daily/ 后，改实现文件仍命中同一组测试
  assert.ok(select('scripts/daily/generate_html.py').python.includes('daily_reader_cover_test.py'))
  assert.ok(select('scripts/daily/biz_daily.py').python.includes('biz_daily_multi_item_test.py'))
  assert.ok(p.python.includes('daily_reader_security_test.py'))
  const http = plan([], { focus: ['http'] })
  assert.ok(http.node.includes('local-http.test.ts'))
  assert.ok(http.python.includes('daily_reader_security_test.py'))
  assert.ok(plan([], { focus: ['harness'] }).node.includes('assistant-orchestration-parity.test.ts'))
  assert.ok(p.python.includes('daily_mail_idempotent_test.py'))
  assert.ok(p.python.includes('opinion_timeline_test.py'))
  assert.equal(p.python.filter((name: string) => name === 'daily_read_edition_test.py').length, 1)
  assert.ok(select('scripts/data/annual_report_rich.html').node.includes('annual-report-rich.test.ts'))
  assert.ok(select('scripts/annual_report.py').node.includes('python-cli.test.ts'))
  assert.ok(select('README.md').node.includes('docs-guards.test.ts'))
  assert.equal(select('docs/DECISIONS.md').build, false)
  assert.ok(select('src/services/assistantRouter.ts').build)
  assert.equal(select('test/pdf_notes_test.py').python[0], 'pdf_notes_test.py')
  assert.ok(select('test/pdf_notes_test.py').node.includes('architecture-counts.test.ts'))
})

test('高风险、陌生文件和删除回退全量，空工作树不声称通过', () => {
  for (const path of ['scripts/_utils.py', 'src/services/configService.ts', 'package-lock.json',
    'src/services/assistantGuard.ts', 'bin/weflow-cli.ts', 'src/panel/server.ts',
    'scripts/fav_server.py', 'src/core/localHttp.ts', 'src/services/assistantOrchestration.ts',
    'future/new.py', 'test/binSource.ts', 'scripts/test-changed.mjs', '.github/workflows/ci.yml']) {
    assert.equal(select('scripts/daily_mail.py', path).mode, 'full', path)
  }
  assert.equal(plan([{ path: 'README.md', kind: 'D' }]).mode, 'full')
  assert.equal(plan([]).mode, 'clean')
  assert.equal(plan([], { full: true }).mode, 'full')
  assert.throws(() => plan([], { focus: ['typo'] }), /未知测试组/)
  assert.throws(() => plan([], { focus: ['panel'] }, []), /匹配为空/)
})

test('Git 读取合并基点、暂存、未暂存和新文件，改名保留删除信息', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'weflow-test-plan-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=disabled-hooks', ...args], { cwd, env })
  const put = (name: string, value: string) => writeFileSync(join(cwd, name), value)
  git('init', '-q')
  for (const name of ['staged', 'unstaged', 'committed', 'old']) put(name, 'a')
  git('add', '.')
  git('commit', '-qm', 'base')
  put('committed', 'b')
  git('commit', '-qam', 'branch')
  assert.deepEqual(changes(cwd), [])
  put('staged', 'b')
  git('add', 'staged')
  put('staged', 'a')
  put('unstaged', 'c')
  put('新 文件.py', 'n')
  git('mv', 'old', 'new')
  const result = changes(cwd, 'HEAD^')
  assert.deepEqual(result.map((f: { path: string, kind: string }) => f.path).sort(), ['committed', 'new', 'old', 'staged', 'unstaged', '新 文件.py'])
  assert.ok(result.some((f: { path: string, kind: string }) => f.path === 'old' && f.kind === 'D'))
  assert.throws(() => changes(cwd, 'does-not-exist'))
})

test('测试命名与两种默认发现规则对齐，所有内置组都有真实文件', () => {
  const names = readdirSync('test')
  const mistakes = names.filter(n => /(_test\.ts|\.test\.py|\.spec\.ts)$/.test(n))
  assert.deepEqual(mistakes, [], 'Node 使用 *.test.ts，Python 使用 *_test.py')
  assert.ok(names.includes('pdf-notes-cli.test.ts'))
  for (const scope of ['ui', 'http', 'harness', 'panel', 'agent', 'daily', 'reader', 'mail', 'annual', 'annual-cli', 'mcp', 'docs', 'commands', 'counts', 'pdf']) {
    const p = plan([], { focus: [scope] })
    assert.ok(p.node.length + p.python.length > 0, scope)
  }
  const bad = spawnSync(process.execPath, ['scripts/test-changed.mjs', '--focus', 'typo'], { encoding: 'utf8' })
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /未知测试组/)
})
