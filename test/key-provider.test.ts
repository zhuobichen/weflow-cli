/**
 * P1-5：keyProviders 配置解析、provider 调用的错误收敛（不回显密钥/provider 输出）、
 * 逐库 coverage 状态机（dbCoverage）、诊断报告/下一步里的 provider 建议、CLI 入口。
 * 不跑真实 provider、不碰真实密钥。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseKeyProviders, providerStatus, resolveProviderKey } from '../src/services/keyProviderService.js'
import { buildDbCoverage } from '../src/services/dbCoverage.js'
import { nextSteps, renderDiagnosticReport } from '../src/services/diagnosticReport.js'

const KEY = 'a'.repeat(64)
const SALT = 'b'.repeat(32)

test('parseKeyProviders：与 Python 侧同口径的校验', () => {
  const parsed = parseKeyProviders(JSON.stringify([
    { id: 'a', command: 'tool', args: ['--x'], platforms: ['win32'], wechatVersions: ['4.1'] },
    { id: '', command: 'tool' },
    { id: 'b', command: 1 },
    { id: 'c', command: 'tool', args: 'nope' },
    { id: 'd', command: 'tool', platforms: ['solaris'] },
  ]))
  assert.deepEqual(parsed.valid.map(v => v.id), ['a'])
  assert.equal(parsed.invalid.length, 4)
  assert.equal(parseKeyProviders('not-json').invalid[0].reason, 'keyProviders 不是合法 JSON')
  assert.equal(parseKeyProviders('{}').invalid[0].reason, 'keyProviders 必须是数组')
})

test('resolveProviderKey / providerStatus：结果收敛与错误不回显', async () => {
  const calls: Array<{ script: string; args: string[] }> = []
  const fakeOk = (async (script: string, args: string[]) => {
    calls.push({ script, args })
    return {
      ok: true,
      data: { success: true, providerId: 'p1', key: KEY, salt: SALT, db: 'message_0.db' },
    }
  }) as any
  const ok = await resolveProviderKey({ dbPath: '/tmp/message_0.db', version: '4.1.15.56', platform: 'win32' }, fakeOk)
  assert.equal(ok.success, true)
  assert.equal(ok.key, KEY)
  assert.equal(calls[0].script, 'key_provider.py')
  assert.deepEqual(calls[0].args.slice(0, 2), ['--resolve', '--json'])
  assert.ok(calls[0].args.includes('--db'))
  assert.ok(calls[0].args.includes('--version'))

  const failed = await resolveProviderKey({ dbPath: '/tmp/x.db' },
    (async () => ({ ok: false, error: `boom ${KEY} SECRET` })) as any)
  assert.equal(failed.success, false)
  assert.equal(failed.code, 'PROVIDER_FAILED')
  assert.equal(JSON.stringify(failed).includes(KEY), false)
  assert.equal(JSON.stringify(failed).includes('SECRET'), false)

  const status = await providerStatus((async () => ({ ok: true, data: { success: true, count: 0, providers: [], invalid: [] } })) as any)
  assert.equal(status.success, true)
  assert.equal(status.count, 0)
})

test('buildDbCoverage：五种状态与 provider 提示', () => {
  const dbs = {
    message: { path: '/x/message_0.db', exists: true, size: 1024 * 1024, key: KEY, salt: SALT },
    contact: { path: '/x/contact.db', exists: true, size: 1024 * 1024, key: KEY, salt: SALT },
    sns: { path: '/x/sns.db', exists: true, size: 1024 * 1024, key: KEY, salt: SALT },
    favorites: { path: '/x/fav.db', exists: true, size: 1024 * 1024, passphrase: KEY },
  }
  const ready = buildDbCoverage({ clientVersion: '4.2.1.11', dataVersion: '4.x', providerCount: 0, dbs })
  assert.deepEqual(ready.map(c => c.state), ['ready', 'ready', 'ready', 'ready'])

  const missing = buildDbCoverage({
    clientVersion: '4.2.1.11', dataVersion: '4.x', providerCount: 2,
    dbs: {
      ...dbs,
      message: { ...dbs.message, key: '', salt: '' },
      contact: { path: '/x/contact.db', exists: false, size: null },
      sns: { ...dbs.sns, size: 100 },
      favorites: { ...dbs.favorites, key: 'nothex' },
    },
  })
  assert.equal(missing.find(c => c.db === 'message')?.state, 'missing_key')
  assert.match(String(missing.find(c => c.db === 'message')?.note), /2 个 keyProviders/)
  assert.equal(missing.find(c => c.db === 'contact')?.state, 'no_databases')
  assert.equal(missing.find(c => c.db === 'sns')?.state, 'incomplete_header')
  assert.equal(missing.find(c => c.db === 'favorites')?.state, 'stale_key')

  const noPath = buildDbCoverage({ dbs: { message: {} } })
  assert.equal(noPath.find(c => c.db === 'message')?.state, 'no_databases')

  const versionMismatch = buildDbCoverage({ clientVersion: '4.2.1.11', dataVersion: '3.x', dbs })
  assert.equal(versionMismatch.find(c => c.db === 'message')?.state, 'stale_key')
  assert.match(String(versionMismatch.find(c => c.db === 'message')?.note), /不一致/)

  const badKeyFormat = buildDbCoverage({ dbs: { ...dbs, message: { ...dbs.message, key: 'z'.repeat(64) } } })
  assert.equal(badKeyFormat.find(c => c.db === 'message')?.state, 'stale_key')
})

test('诊断报告/下一步：coverage 渲染与 keyProviders 建议', () => {
  const base: any = {
    cliVersion: '1.0.0', generatedAt: '2026-01-01 00:00:00', platform: 'win32', arch: 'x64', nodeVersion: '22',
    python: { command: 'python', available: true, version: '3.11' },
    dependencies: { required: {} },
    configuration: { initialized: true, messageDatabase: true },
    keys: { messageKeyConfigured: false, passphraseConfigured: false },
    wechatClient: { running: false, version: null },
    coverage: [{ db: 'message', state: 'missing_key', note: '缺少密钥（已配置 1 个 keyProviders，可运行 weflow-cli key-provider resolve）' }],
  }
  const steps = nextSteps(base)
  assert.ok(steps.some((s: string) => s.includes('key-provider resolve')), steps.join(' | '))
  const report = renderDiagnosticReport(base)
  assert.match(report, /逐库覆盖/)
  assert.match(report, /message: missing_key/)
})

test('CLI：key-provider help / status / resolve --dry-run', () => {
  const run = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', ...args], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30_000,
  })
  const help = run(['key-provider', '--help'])
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /status/)
  assert.match(help.stdout, /resolve/)

  const status = run(['key-provider', 'status', '--json'])
  assert.equal(status.status, 0, status.stderr || status.stdout)
  const st = JSON.parse(status.stdout.trim().split('\n').pop() || '{}')
  assert.equal(st.success, true)
  assert.equal(st.action, 'key-provider.status')

  const dry = run(['key-provider', 'resolve', '--dry-run', '--json'])
  assert.equal(dry.status, 0, dry.stderr || dry.stdout)
  const d = JSON.parse(dry.stdout.trim().split('\n').pop() || '{}')
  assert.equal(d.success, true)
  assert.equal(d.dryRun, true)
  assert.equal(d.action, 'key-provider.resolve')
  assert.equal('key' in d, false)
  assert.equal('salt' in d, false)
})

test('KeyService.autoExtractKey：内置失败时 keyProviders 兜底（子进程分离 HOME）', { timeout: 40_000 }, () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-kp-home-'))
  try {
    const cfgDir = join(home, '.weflow-cli')
    mkdirSync(cfgDir, { recursive: true })
    const db = join(home, 'message_0.db')
    writeFileSync(db, Buffer.alloc(8192, 7))
    const key = 'a'.repeat(64)
    const salt = 'b'.repeat(32)
    const providerCode = `console.log(JSON.stringify({keys:{primary:{key:'${key}',salt:'${salt}'}}}))`
    writeFileSync(join(cfgDir, 'config.json'), JSON.stringify({
      ntDbPath: db,
      keyProviders: JSON.stringify([{
        id: 'child-provider', command: process.execPath, args: ['-e', providerCode],
        platforms: [], wechatVersions: [],
      }]),
    }))
    const script = join(home, 'run.mts')
    writeFileSync(script, `
      const mod = await import(process.env.KP_MODULE!)
      const svc = mod.keyService
      svc.detectWeChatVersion = async () => null
      svc.autoGetDbKey = async () => ({ success: false, error: 'hook failed' })
      const result = await svc.autoExtractKey()
      console.log(JSON.stringify(result))
    `)
    const moduleUrl = pathToFileURL(join(process.cwd(), 'src', 'core', 'keyService.ts')).href
    const run = spawnSync(process.execPath, ['--import', 'tsx', script], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, HOME: home, USERPROFILE: home, KP_MODULE: moduleUrl, WEFLOW_DAEMON: '0' },
    })
    assert.equal(run.status, 0, run.stderr || run.stdout)
    const parsed = JSON.parse(run.stdout.trim().split('\n').pop() || '{}')
    assert.equal(parsed.success, true, JSON.stringify(parsed))
    assert.equal(parsed.key, key)
    assert.equal(parsed.salt, salt)
    assert.equal(parsed.providerId, 'child-provider')
    assert.equal(JSON.stringify(parsed.logs || []).includes(key), false, 'logs 不能回显密钥')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
