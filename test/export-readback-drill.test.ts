/**
 * WF27-16 / D-293：导出回读恢复演练（端到端，合成数据）。
 *
 * 1. 用合成加密 NT 库（`test/fixtures/ask_boundary/make_ask_nt.py`，假 wxid/假密钥/临时 HOME）
 *    真跑 CLI `export`：json（weflow-message/v1 与旧 raw 数组）、jsonl、csv、txt、md、html；
 * 2. 把导出文件**复制到仓库外的另一个临时目录**（模拟"合成结果能在仓库外重新读取"），
 *    以该目录为 cwd 运行纯标准库脚本 `scripts/export/readback.py --json` 读回并核对条数/格式/schema；
 * 3. 同时回读旧形态样本（无 envelope 的 raw JSON、无 media 字段的 JSONL），确认升级后仍可读。
 *
 * 缺 python + sqlcipher3 时显式跳过（不伪造）。真实数据不参与。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const ROOT = resolve(process.cwd())
const BUILDER = join(ROOT, 'test', 'fixtures', 'ask_boundary', 'make_ask_nt.py')
const READBACK = join(ROOT, 'scripts', 'export', 'readback.py')
const CONTACT = 'wxid_audit_a'
const SKIP_REASON: string | false = (() => {
  const probe = spawnSync('python', ['-c', 'import sqlcipher3'], { encoding: 'utf8' })
  if (probe.status === 0) return false
  return 'python + sqlcipher3 unavailable, so the synthetic NT store cannot be built'
})()
const skip = SKIP_REASON ? { skip: SKIP_REASON } : {}

function buildFixture(): string {
  const home = mkdtempSync(join(tmpdir(), 'weflow-drill-home-'))
  const spec = {
    shards: 2,
    contacts: [{ username: CONTACT, name: '联系人A' }],
    messages: [
      { talker: CONTACT, sender: 'me', ts: 1700000010, text: '演练消息一，含逗号', shard: 0 },
      { talker: CONTACT, sender: 'peer', ts: 1700000020, text: '演练消息二 "含引号"', shard: 0 },
      { talker: CONTACT, sender: 'me', ts: 1700000030, text: '演练消息三', shard: 1 },
      { talker: CONTACT, sender: 'peer', ts: 1700000040, text: '演练消息四', shard: 1 },
    ],
  }
  const specPath = join(home, 'spec.json')
  writeFileSync(specPath, JSON.stringify(spec), 'utf8')
  const built = spawnSync('python', [BUILDER, '--spec', specPath, '--out', home, '--json'], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: home, TMP: home },
  })
  assert.equal(built.status, 0, `fixture build failed: ${built.stderr}`)
  return home
}

function envFor(home: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return { ...out, HOME: home, USERPROFILE: home, TEMP: home, TMP: home, WEFLOW_DAEMON: '0', WEFLOW_WARMUP: '0' }
}

function runExport(home: string, format: string, outDir: string, extraArgs: string[] = []): any {
  const r = spawnSync(process.execPath, [
    '--import', 'tsx', join(ROOT, 'bin', 'weflow-cli.ts'),
    'export', CONTACT, format, '--non-interactive', '-o', outDir, ...extraArgs, '--json',
  ], { cwd: ROOT, encoding: 'utf8', env: envFor(home), timeout: 180_000 })
  assert.equal(r.status, 0, `${format} export failed: ${r.stderr.slice(-300)} ${r.stdout.slice(-300)}`)
  return JSON.parse(r.stdout.slice(r.stdout.indexOf('{')))
}

function runReadback(file: string, cwd: string): any {
  const r = spawnSync('python', [READBACK, file, '--json'], {
    cwd, encoding: 'utf8', timeout: 60_000,
  })
  assert.equal(r.status, 0, `readback failed for ${file}: ${r.stderr} ${r.stdout}`)
  return JSON.parse(r.stdout)
}

test('恢复演练：合成导出复制到仓库外后全部可回读（新格式 + 旧形态）', { ...skip, timeout: 180_000 }, async () => {
  const home = buildFixture()
  const outRoot = mkdtempSync(join(tmpdir(), 'weflow-drill-out-'))
  const copyDir = mkdtempSync(join(tmpdir(), 'weflow-drill-copy-'))
  try {
    // 明确：复制目录在仓库之外（否则"仓库外重新读取"这句不成立）
    assert.equal(resolve(copyDir).startsWith(ROOT + sep), false, '演练复制目录必须在仓库外')

    const formats: Array<{ name: string; format: string; args: string[]; expect: Record<string, any> }> = [
      { name: 'json-v1', format: 'json', args: ['--contract', 'weflow-v1'], expect: { format: 'json', schema: 'weflow-message/v1', count: 4 } },
      { name: 'json-raw', format: 'json', args: [], expect: { format: 'json', schema: 'weflow-export/raw', count: 4 } },
      { name: 'jsonl', format: 'jsonl', args: [], expect: { format: 'jsonl', schema: 'weflow-export-jsonl/v1', count: 4 } },
      { name: 'csv', format: 'csv', args: [], expect: { format: 'csv', schema: 'weflow-export/csv', count: 4, hasBom: true } },
      { name: 'txt', format: 'txt', args: [], expect: { format: 'txt', schema: 'weflow-export/txt', count: null, approxCount: 4 } },
      { name: 'md', format: 'md', args: [], expect: { format: 'md', schema: 'weflow-export/md', count: null, approxCount: 4 } },
      { name: 'html', format: 'html', args: [], expect: { format: 'html', schema: 'weflow-export/html', count: null } },
    ]

    for (const f of formats) {
      const outDir = join(outRoot, f.name)
      mkdirSync(outDir, { recursive: true })
      const receipt = runExport(home, f.format, outDir, f.args)
      assert.equal(receipt.success, true, `${f.name}: ${JSON.stringify(receipt)}`)
      assert.equal(receipt.count, 4, `${f.name}: 导出回执应为 4 条`)

      // 只把本次导出的主文件复制到"仓库外"的另一个目录；原输出目录留在后面不再碰
      // 隐藏文件（`.weflow-export-owners.json` 同名冲突归属记录、`.checkpoints` 等）是内部元数据，
      // 不是给人回读的消息导出产物；主文件从可见文件里挑。
      const exported = readdirSync(outDir).filter(n => !n.startsWith('.') && statSync(join(outDir, n)).isFile())
      assert.ok(exported.length >= 1, `${f.name}: 应至少产出一个文件`)
      for (const name of exported) copyFileSync(join(outDir, name), join(copyDir, `${f.name}__${name}`))
      const copyOfMain = join(copyDir, `${f.name}__${exported[0]}`)
      const rb = runReadback(copyOfMain, copyDir)
      assert.equal(rb.ok, true, `${f.name}: ${JSON.stringify(rb)}`)
      for (const [k, v] of Object.entries(f.expect)) {
        assert.equal(rb[k], v, `${f.name}.${k} 期望 ${JSON.stringify(v)}，实得 ${JSON.stringify(rb[k])}`)
      }
      assert.equal(rb.bytes > 0, true, `${f.name}: 回读应报告字节数`)
      if (f.name === 'json-v1') {
        assert.equal(rb.coverage.returned, 4)
        assert.equal(rb.coverage.mayHaveMore, false)
      }
      if (f.name === 'json-v1' || f.name === 'jsonl') {
        assert.equal(rb.oldestCreateTime, 1700000010)
        assert.equal(rb.newestCreateTime, 1700000040)
      }
    }

    // 旧形态样本（模拟旧版本导出）：raw JSON 数组 / 无 media 字段的 JSONL——升级后当前读回脚本仍能读
    const oldRaw = join(copyDir, 'old_version_raw.json')
    writeFileSync(oldRaw, JSON.stringify([
      { localId: 1, createTime: 1600000000, senderUsername: '旧发送者', parsedContent: '旧导出消息一' },
      { localId: 2, createTime: 1600000060, senderUsername: '旧发送者', parsedContent: '旧导出消息二' },
    ]), 'utf8')
    const oldRawRb = runReadback(oldRaw, copyDir)
    assert.equal(oldRawRb.ok, true)
    assert.equal(oldRawRb.schema, 'weflow-export/raw')
    assert.equal(oldRawRb.count, 2)
    assert.equal(oldRawRb.oldestCreateTime, 1600000000)
    assert.equal(oldRawRb.newestCreateTime, 1600000060)

    const oldJsonl = join(copyDir, 'old_version.jsonl')
    writeFileSync(oldJsonl, [
      JSON.stringify({ localId: 1, createTime: 1600000000, parsedContent: '旧行一' }),
      JSON.stringify({ localId: 2, createTime: 1600000001, parsedContent: '旧行二' }),
    ].join('\n') + '\n', 'utf8')
    const oldJsonlRb = runReadback(oldJsonl, copyDir)
    assert.equal(oldJsonlRb.ok, true)
    assert.equal(oldJsonlRb.format, 'jsonl')
    assert.equal(oldJsonlRb.count, 2)
    assert.equal(oldJsonlRb.hasMedia, false, '旧 JSONL 没有 media 字段也能读')

    // 旧导出损坏时不能"读成功"
    const bad = join(copyDir, 'corrupt.json')
    writeFileSync(bad, '{"schema":"weflow-message/v1","messages":[', 'utf8')
    const badRun = spawnSync('python', [READBACK, bad, '--json'], { cwd: copyDir, encoding: 'utf8' })
    assert.equal(badRun.status, 1)
    const badRb = JSON.parse(badRun.stdout)
    assert.equal(badRb.ok, false)
    assert.equal(badRb.code, 'INVALID_JSON')
  } finally {
    rmSync(home, { recursive: true, force: true })
    rmSync(outRoot, { recursive: true, force: true })
    rmSync(copyDir, { recursive: true, force: true })
  }
})
