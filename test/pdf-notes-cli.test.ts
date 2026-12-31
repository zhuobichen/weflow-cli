/**
 * `pdf-notes` 的 CLI 表面：失败时要把脚本的**真实原因**透出来。
 *
 * 为什么单测这一条：脚本在 `--json` 下会打印 `{"success":false,"error":"没找到 PDF（…）"}` 并退出 1，
 * 而 CLI 的通用 catch 只会说"子进程执行失败 (exit 1)"——实测第一次跑就是这样，用户看不出是
 * 路径写错、还是 OCR 引擎没装。这类"错误被兜底文案盖住"的退化不会让任何现有测试变红，
 * 所以钉在这里。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { binSource } from './binSource.js'

const SOURCE = join(process.cwd(), 'bin', 'weflow-cli.ts')

/** 取出 `pdf-notes` 那个命令块（从 `.command('pdf-notes')` 到下一个 `// todos`）。 */
function block(): string {
  const src = binSource()
  const start = src.indexOf(".command('pdf-notes')")
  assert.ok(start > 0, '没找到 pdf-notes 命令')
  const end = src.indexOf('// todos', start)
  assert.ok(end > start, '没找到 pdf-notes 块的结尾')
  return src.slice(start, end)
}

test('pdf-notes --dry-run 的 JSON 保留脚本给出的文件缺失原因', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-pdf-cli-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home }
  for (const key of Object.keys(env)) if (/^WEFLOW_|_API_KEY$/i.test(key)) delete env[key]
  const result = spawnSync(process.execPath, [
    '--import', 'tsx', SOURCE, 'pdf-notes', '--pdf', join(home, 'missing.pdf'),
    '--ocr', 'none', '--dry-run', '--json',
  ], { env, encoding: 'utf8', timeout: 30_000 })
  assert.equal(result.status, 1, result.error?.message || result.stderr)
  const envelope = JSON.parse(result.stdout)
  assert.equal(envelope.success, false)
  assert.equal(envelope.code, 'PDF_NOTES_FAILED')
  // runPythonCli 把脚本的原始输出放在 detail，顶层 error 可能只是通用退出码。
  const detail = JSON.parse(envelope.detail)
  assert.equal(detail.code, 'PDF_NOTES_FAILED')
  assert.match(detail.error, /没找到 PDF.*missing\.pdf/)
})

test('pdf-notes 声明了 --json 与 --dry-run（机器路径）', () => {
  const b = block()
  assert.match(b, /\.option\('--json'/, '缺 --json')
  assert.match(b, /\.option\('--dry-run'/, '缺 --dry-run')
})

test('pdf-notes 的确认门：没有 --yes 时要求确认', () => {
  const b = block()
  assert.match(b, /CONFIRMATION_REQUIRED/, '缺确认门')
  assert.match(b, /inquirer\.prompt/, '缺交互确认')
})

test('--ocr-only 不弹确认（零出境不该被拦住）', () => {
  const b = block()
  // 确认门的条件里必须带上 !opts.ocrOnly，否则零出境的模式也要人点一次确认
  const gate = b.slice(b.indexOf('if (!opts.dryRun'), b.indexOf('const args = ['))
  assert.match(gate, /!opts\.ocrOnly/, '--ocr-only 仍然会被确认门拦住')
})

test('--ocr-only 透传给脚本', () => {
  const b = block()
  assert.match(b, /opts\.ocrOnly \? \['--ocr-only'\]/, 'CLI 收了 --ocr-only 却没传给脚本')
})
