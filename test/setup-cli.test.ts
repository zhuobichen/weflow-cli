import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseRequirements, planSetup, resolvePackages, runSetup } from '../src/services/setupVenv.js'
import { orderCandidates } from '../src/utils/python.js'

/** Runs the real CLI with HOME redirected, so nothing touches the user's state. */
function runCli(home: string, args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  })
}

function withHome(run: (home: string) => void): void {
  const home = mkdtempSync(join(tmpdir(), 'weflow-setup-cli-'))
  try {
    run(home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function payload(stdout: string): any {
  const start = stdout.indexOf('{')
  if (start < 0) throw new Error(`no JSON payload in output: ${stdout.slice(0, 120)}`)
  return JSON.parse(stdout.slice(start))
}

test('setup previews the plan without touching anything', () => {
  withHome((home) => {
    const result = runCli(home, ['setup', '--dry-run', '--json'])
    assert.equal(result.status, 0, result.stderr || result.stdout)
    const body = payload(result.stdout)
    assert.equal(body.dryRun, true)
    assert.equal(body.action, 'setup.venv')
    // The venv lives under the redirected HOME, never the real one.
    assert.equal(body.venvDir, join(home, '.weflow-cli', 'venv'))
    assert.equal(body.venvExists, false)
    assert.equal(body.readsLocalData, false)
    assert.equal(body.network, true)
    assert.ok(body.requirementFiles.includes('requirements.txt'))

    // The package list comes from requirements.txt with comments stripped.
    assert.ok(body.packages.includes('zstandard'))
    assert.ok(body.packages.includes('cryptography'))
    assert.ok(!body.packages.some((p: string) => p.startsWith('#')))
    // The Windows substitution is stated, and actually applied.
    if (process.platform === 'win32') {
      assert.ok(body.packages.includes('sqlcipher3-wheels'))
      assert.ok(!body.packages.includes('sqlcipher3'))
      assert.equal(body.substitutions.length, 1)
    } else {
      assert.ok(body.packages.includes('sqlcipher3'))
      // 非 Windows 会省略 Windows 专用的 pymem，并在 substitutions 里说明
      assert.ok(!body.packages.includes('pymem'))
      assert.equal(body.substitutions.length, 1)
      assert.match(String(body.substitutions[0]), /pymem/)
    }
  })
})

test('setup requires --yes for machine execution, and --non-interactive cannot bypass it', () => {
  withHome((home) => {
    const refused = runCli(home, ['setup', '--json'])
    assert.equal(refused.status, 1)
    assert.equal(payload(refused.stdout).code, 'CONFIRMATION_REQUIRED')

    const nonInteractive = runCli(home, ['setup', '--non-interactive', '--json'])
    assert.equal(nonInteractive.status, 1)
    assert.equal(payload(nonInteractive.stdout).code, 'CONFIRMATION_REQUIRED')
    // Nothing was created: the refusal happens before any filesystem write.
    assert.equal(payload(nonInteractive.stdout).dryRun, false)
  })
})

test('requirements parsing drops comments and blanks; substitution is platform-gated', () => {
  const names = parseRequirements(
    '# a comment\nsqlcipher3\n\npymem\n  cryptography  \n# trailing comment')
  assert.deepEqual(names, ['sqlcipher3', 'pymem', 'cryptography'])

  const win = resolvePackages(names, 'win32')
  assert.ok(win.packages.includes('sqlcipher3-wheels'))
  assert.ok(!win.packages.includes('sqlcipher3'))
  assert.equal(win.substitutions.length, 1)

  // 非 Windows：pymem 是 Windows 专用（读进程内存），PyPI 上没有 darwin/linux 轮。
  // 真机（2026-12-05，macOS）上 `setup --dry-run` 的清单里带着它——留着这条，
  // 用户在 mac 上跑 setup 会整条失败（venv 建了一半、包一个没装上）。
  for (const platform of ['linux', 'darwin']) {
    const other = resolvePackages(names, platform)
    assert.ok(!other.packages.includes('pymem'), `${platform} 上不该装 pymem`)
    assert.ok(other.packages.some(p => p.startsWith('cryptography')), `${platform} 上 cryptography 要留着`)
    assert.ok(other.substitutions.some(x => /pymem/.test(x)), '省略要写在计划里，不藏在背后')
  }

  // macOS 还要把 cryptography 钉在 42 以下：真机实测最新版在这个平台没有 cp39 轮子，
  // 升到 pip 26 也照样去编 Rust 然后失败；41.x 有 abi3 轮子，装上即用。
  const darwin = resolvePackages(names, 'darwin')
  assert.ok(darwin.packages.includes('cryptography<42'), `darwin 的清单应包含 cryptography<42，实际 ${darwin.packages}`)
  assert.ok(darwin.substitutions.some(x => /cryptography/.test(x)))
  // Linux/Windows 不受这个 pin 影响
  assert.ok(resolvePackages(names, 'linux').packages.includes('cryptography'))
  assert.ok(!resolvePackages(names, 'linux').packages.includes('cryptography<42'))

  // 而 Windows 上 pymem 必须留在清单里（它是 Windows 提密钥那条路用的）
  assert.ok(win.packages.includes('pymem'))
})

test('the managed venv is always the first python candidate once it exists', () => {
  // This ordering is the whole point of setup: a venv that was installed but not
  // preferred leaves both sides "working" while the runtime keeps hitting the
  // PATH interpreter - exactly the 9009 support burden setup exists to remove.
  const managed = join('home', '.weflow-cli', 'venv', 'bin', 'python')
  assert.equal(orderCandidates(managed, ['python3', 'python'])[0], managed)
  // It is not duplicated when the PATH list already contains the same path.
  assert.deepEqual(orderCandidates(managed, [managed, 'python3']), [managed, 'python3'])
  // No managed venv: order unchanged.
  assert.deepEqual(orderCandidates(null, ['python3']), ['python3'])
})

test('setup 计划在 macOS 上提示 cryptography 被钉到 <42（而不是让人装 brew）', async () => {
  // 真机实测：macOS 上 `pip install sqlcipher3` 会失败在"找不到 sqlcipher.h"，
  // 而 setup 是一次性环境修复命令——让用户等两分钟再失败，比先提醒一句差。
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  try {
    const plan = await planSetup({})
    // 真机纠正（2026-12-05）：macOS 上 sqlcipher3 能直接装，不需要 brew；要提示的是 pin
    assert.ok(plan.warnings.some(w => /cryptography/.test(w)),
      `macOS 的计划里要说明 cryptography 被钉住，实际: ${JSON.stringify(plan.warnings)}`)
    assert.ok(!plan.warnings.some(w => /brew/.test(w)), '别让人去装 brew——真机证明不需要')
  } finally {
    Object.defineProperty(process, 'platform', { value: real, configurable: true })
  }
})

test('venv 目录在但解释器不在 → VENV_INCOMPLETE，而不是一串 ENOENT', async () => {
  // 真机（macOS 2026-12-05）实测：上一个 setup 还在跑时执行 --recreate，目录被删了一部分，
  // 后面每一步都是 `spawn .../venv/bin/python ENOENT`，而计划里还写着"已存在，跳过"。
  const dir = mkdtempSync(join(tmpdir(), 'wf-venv-partial-'))
  try {
    const venvDir = join(dir, 'venv')
    mkdirSync(venvDir, { recursive: true })   // 目录存在，但没有 bin/python
    const plan = {
      venvDir,
      venvPython: join(venvDir, 'bin', 'python'),
      creator: process.execPath,              // 只要非 null；这一步不会真建 venv
      recreate: false,
      requirementFiles: ['requirements.txt'],
      packages: [],
      substitutions: [],
      warnings: [],
      createsUnder: '~/.weflow-cli/venv',
      network: true,
    } as any
    const result = await runSetup(plan)
    assert.equal(result.success, false)
    assert.equal(result.error, 'VENV_INCOMPLETE')
    assert.ok(result.steps.some(s => /解释器不存在/.test(s.detail || '')))
    assert.ok(result.steps.every(s => !/ENOENT/.test(s.detail || '')), '不该让 ENOENT 泄漏成主要错误')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
