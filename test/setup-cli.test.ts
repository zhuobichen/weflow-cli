import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { lockFileForPlatform, parseRequirements, planSetup, resolvePackages, runSetup } from '../src/services/setupVenv.js'
import { removeDirQuietly } from '../src/utils/quietFs.js'
import {
  clearPythonCommandCache, getPythonCommand, managedVenvPython, orderCandidates,
  pythonEnvFingerprint, reprobePythonCommand, resolvePythonCommand,
} from '../src/utils/python.js'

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
    assert.ok(body.requirementFiles.includes(lockFileForPlatform(process.platform)))

    // The package list comes from the platform lock file, with pinned versions.
    assert.ok(body.packages.some((p: string) => p.startsWith('zstandard==')))
    assert.ok(body.packages.some((p: string) => p.startsWith('cryptography==')))
    assert.ok(!body.packages.some((p: string) => p.startsWith('#')))
    // The platform lock choice is stated in substitutions.
    if (process.platform === 'win32') {
      assert.ok(body.packages.some((p: string) => p.startsWith('sqlcipher3-wheels==')))
      assert.ok(!body.packages.some((p: string) => p.startsWith('sqlcipher3==')))
      assert.equal(body.substitutions.length, 1)
    } else {
      assert.ok(body.packages.some((p: string) => p.startsWith('sqlcipher3-binary==') || p.startsWith('sqlcipher3==')))
      // 非 Windows 锁文件不含 Windows 专用的 pymem
      assert.ok(!body.packages.some((p: string) => p.startsWith('pymem')))
      assert.equal(body.substitutions.length, 1)
      assert.match(String(body.substitutions[0]), /requirements-lock-/)
    }
  })
})

test('setup 计划与平台锁定文件一致（三平台：版本钉死、包名与文件逐项相同）', async () => {
  const real = process.platform
  try {
    for (const platform of ['win32', 'darwin', 'linux']) {
      Object.defineProperty(process, 'platform', { value: platform, configurable: true })
      const plan = await planSetup({})
      const lock = lockFileForPlatform(platform)
      const names = parseRequirements(readFileSync(join(process.cwd(), lock), 'utf8'))
      assert.deepEqual(plan.requirementFiles, [lock], `${platform} 应只读平台锁文件`)
      assert.deepEqual(plan.packages, names, `${platform} 的安装清单应等于 ${lock}`)
      for (const pkg of names) {
        assert.match(pkg, /^[A-Za-z0-9_.-]+==[0-9][^\s]*$/, `${lock} 有未钉死版本的条目：${pkg}`)
      }
      assert.ok(names.some(p => p.startsWith('cryptography==')), `${lock} 缺 cryptography`)
      assert.ok(names.some(p => p.startsWith('zstandard==')), `${lock} 缺 zstandard`)
      if (platform === 'win32') {
        assert.ok(names.some(p => p.startsWith('sqlcipher3-wheels==')), 'Windows 锁文件应使用 sqlcipher3-wheels')
        assert.ok(names.some(p => p.startsWith('pymem==')), 'Windows 锁文件应保留 pymem')
      } else if (platform === 'linux') {
        assert.ok(names.some(p => p.startsWith('sqlcipher3-binary==')), 'Linux 锁文件应使用 sqlcipher3-binary')
        assert.ok(!names.some(p => p.startsWith('pymem')), 'Linux 锁文件不应含 Windows 专用 pymem')
      } else {
        assert.ok(names.some(p => p.startsWith('sqlcipher3==')), 'macOS 锁文件应使用 sqlcipher3')
        assert.ok(!names.some(p => p.startsWith('pymem')), 'macOS 锁文件不应含 Windows 专用 pymem')
        assert.ok(names.includes('cryptography==41.0.7'), 'macOS 锁文件应钉 cryptography 41.0.7（<42）')
      }
    }
  } finally {
    Object.defineProperty(process, 'platform', { value: real, configurable: true })
  }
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

// ── B1：Python 解释器缓存 / 旧解释器 / setup 清缓存 ───────────────────────────
//
// 旧实现只按“路径 + 时间”缓存，读回只确认路径可执行：环境切换（PATH / 自管 venv）或
// 旧解释器还能跑但缺 sqlcipher3/zstandard 时，会一直钉在旧解释器上。这里用注入 probe
// 钉住：指纹一致时零探测（不增加启动开销）、切换/依赖失败时最多重探测一次、setup 清缓存生效。

function fakePythonDir(base: string, name: string): { dir: string; exe: string } {
  const dir = join(base, name)
  mkdirSync(dir, { recursive: true })
  const exe = join(dir, process.platform === 'win32' ? 'python.exe' : 'python3')
  writeFileSync(exe, '')
  try { chmodSync(exe, 0o755) } catch { /* Windows 不需要执行位 */ }
  return { dir, exe }
}

test('pythonEnvFingerprint：PATH 变化 / 自管 venv 出现都会改变指纹，其余保持稳定', () => {
  const base = mkdtempSync(join(tmpdir(), 'wf-pyfp-'))
  try {
    const home = join(base, 'home')
    mkdirSync(home, { recursive: true })
    const dirA = join(base, 'a')
    const dirB = join(base, 'b')
    mkdirSync(dirA, { recursive: true })
    mkdirSync(dirB, { recursive: true })
    const envA: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PATH: dirA }
    const envB: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PATH: dirB }
    const fpA = pythonEnvFingerprint(envA, home)
    const fpA2 = pythonEnvFingerprint(envA, home)
    assert.equal(fpA, fpA2, '同一环境指纹应稳定')
    assert.notEqual(pythonEnvFingerprint(envB, home), fpA, 'PATH 变化必须改变指纹')

    // 自管 venv 出现后（即使 PATH 没变）也要被视为环境切换
    const venvExe = process.platform === 'win32'
      ? join(home, '.weflow-cli', 'venv', 'Scripts', 'python.exe')
      : join(home, '.weflow-cli', 'venv', 'bin', 'python')
    mkdirSync(join(venvExe, '..'), { recursive: true })
    writeFileSync(venvExe, '')
    assert.notEqual(pythonEnvFingerprint(envA, home), fpA, '自管 venv 出现应改变指纹')
    assert.equal(managedVenvPython(home), venvExe)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('python 缓存：指纹一致时不重探测；环境切换 / 旧格式缓存各只重探测一次', () => {
  const base = mkdtempSync(join(tmpdir(), 'wf-pycache-'))
  try {
    const home = join(base, 'home')
    const old = fakePythonDir(base, 'old')
    const good = fakePythonDir(base, 'good')
    const envA: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PATH: old.dir }
    const envB: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PATH: good.dir + delimiter + old.dir }
    const calls: Array<{ cmd: string; args: string[] }> = []
    const probe = (cmd: string, args: string[]): boolean => {
      calls.push({ cmd, args })
      if (cmd === old.exe) return args[0] === '--version' // 可执行，但缺 sqlcipher3
      if (cmd === good.exe) return true
      return false // 裸命令名候选不进这一轮的判定
    }
    const cacheFile = join(home, '.weflow-cli', 'python-cmd.json')

    // 1) 首次探测 → 选旧解释器（当前 PATH 上只有它），并写带指纹的缓存
    calls.length = 0
    const r1 = resolvePythonCommand({ env: envA, home, probe })
    assert.equal(r1.command, old.exe)
    assert.equal(r1.source, 'detected')
    assert.ok(calls.length > 0, '首次必须探测')
    const rec1 = JSON.parse(readFileSync(cacheFile, 'utf8'))
    assert.equal(rec1.cmd, old.exe)
    assert.equal(rec1.env, pythonEnvFingerprint(envA, home), '缓存应带环境指纹')

    // 2) 同一环境再次调用 → 命中缓存，零 spawn（不给所有命令增加启动开销）
    calls.length = 0
    const r2 = resolvePythonCommand({ env: envA, home, probe })
    assert.equal(r2.command, old.exe)
    assert.notEqual(r2.source, 'fallback')
    assert.equal(calls.length, 0, `缓存命中时不应再探测，实际探测了 ${calls.length} 次`)

    // 3) 环境切换（PATH 前多了装好依赖的解释器）→ 重探测一次并改选新解释器
    calls.length = 0
    const r3 = resolvePythonCommand({ env: envB, home, probe })
    assert.equal(r3.command, good.exe, '环境切换后应改用能 import sqlcipher3 的解释器')
    assert.equal(r3.source, 'detected')
    assert.ok(calls.length > 0, '环境切换必须重新探测一次')
    assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).cmd, good.exe, '新选择应写回缓存')

    // 4) 新环境再次调用 → 零探测
    calls.length = 0
    resolvePythonCommand({ env: envB, home, probe })
    assert.equal(calls.length, 0)

    // 5) 旧格式缓存（没有 env 指纹）→ 不直接信任，重探测一次并补齐指纹
    const homeLegacy = join(base, 'home-legacy')
    mkdirSync(join(homeLegacy, '.weflow-cli'), { recursive: true })
    const legacyCache = join(homeLegacy, '.weflow-cli', 'python-cmd.json')
    writeFileSync(legacyCache, JSON.stringify({ cmd: old.exe, at: new Date().toISOString() }))
    calls.length = 0
    const r4 = resolvePythonCommand({ env: envB, home: homeLegacy, probe })
    assert.equal(r4.command, good.exe)
    assert.ok(calls.length > 0, '旧格式缓存应触发一次重探测')
    assert.equal(JSON.parse(readFileSync(legacyCache, 'utf8')).env, pythonEnvFingerprint(envB, homeLegacy))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('依赖失败强制重探测：同一环境最多一次；换了解释器就更新缓存；clear 清掉缓存并允许再探测', () => {
  const base = mkdtempSync(join(tmpdir(), 'wf-pyreprobe-'))
  try {
    const home = join(base, 'home')
    const old = fakePythonDir(base, 'old')
    const good = fakePythonDir(base, 'good')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PATH: good.dir + delimiter + old.dir }
    const calls: Array<{ cmd: string; args: string[] }> = []
    const probe = (cmd: string, args: string[]): boolean => {
      calls.push({ cmd, args })
      if (cmd === old.exe) return args[0] === '--version'
      if (cmd === good.exe) return true
      return false
    }
    const cacheFile = join(home, '.weflow-cli', 'python-cmd.json')
    mkdirSync(join(home, '.weflow-cli'), { recursive: true })
    // 模拟“环境指纹已匹配、但缓存仍指向旧解释器”（例如旧解释器后来被卸了包）
    writeFileSync(cacheFile, JSON.stringify({ cmd: old.exe, at: new Date().toISOString(), env: pythonEnvFingerprint(env, home) }))

    calls.length = 0
    assert.equal(resolvePythonCommand({ env, home, probe }).command, old.exe)
    assert.equal(calls.length, 0, '指纹匹配时应先直接信任缓存（探测前不知道缺依赖）')

    // 依赖失败 → 强制重探测一次，换成好解释器
    calls.length = 0
    const reprobe1 = reprobePythonCommand({ env, home, probe })
    assert.equal(reprobe1.skipped, false)
    assert.equal(reprobe1.changed, true)
    assert.equal(reprobe1.previous, old.exe)
    assert.equal(reprobe1.command, good.exe)
    assert.ok(calls.length > 0)
    assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).cmd, good.exe)

    // 同一环境第二次强制重探测 → 直接跳过，不再 spawn
    calls.length = 0
    const reprobe2 = reprobePythonCommand({ env, home, probe })
    assert.equal(reprobe2.skipped, true, '同一环境状态最多强制重探测一次')
    assert.equal(reprobe2.changed, false)
    assert.equal(reprobe2.command, good.exe)
    assert.equal(calls.length, 0, '第二次不应再触发探测')

    // clear：删掉磁盘缓存与进程内记忆，下一次 get/resolve 会重新探测并写回
    clearPythonCommandCache({ env, home })
    assert.equal(existsSync(cacheFile), false, 'clearPythonCommandCache 应删除缓存文件')
    calls.length = 0
    const afterClear = getPythonCommand({ env, home, probe })
    assert.equal(afterClear, good.exe)
    assert.ok(calls.length > 0, '清缓存后下一次调用必须重新探测')
    assert.equal(existsSync(cacheFile), true, '重新探测后应写回缓存')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('setup 的 runSetup 会清掉旧解释器缓存，让后续 getPythonCommand 重新探测（已有机制回归）', async () => {
  const base = mkdtempSync(join(tmpdir(), 'wf-setup-clear-'))
  const oldHome = process.env.HOME
  const oldProfile = process.env.USERPROFILE
  try {
    const home = join(base, 'home')
    const old = fakePythonDir(base, 'old')
    const cacheFile = join(home, '.weflow-cli', 'python-cmd.json')
    mkdirSync(join(home, '.weflow-cli'), { recursive: true })
    // 先让进程按临时 HOME 解析；缓存写一个当前 PATH 上并不存在的旧解释器，
    // 这样只有 runSetup 里的 clearPythonCommandCache 会把它换掉。
    process.env.HOME = home
    process.env.USERPROFILE = home
    // 缓存带**匹配的环境指纹**，这样只有 clearPythonCommandCache 会让旧选择失效；
    // 若只写无指纹的旧格式缓存，loadFromDisk 自己就会重探测，测不出 setup 的清缓存。
    writeFileSync(cacheFile, JSON.stringify({
      cmd: old.exe, at: new Date().toISOString(), env: pythonEnvFingerprint(process.env, home),
    }))

    const dir = join(base, 'venv')
    const venvPython = process.platform === 'win32'
      ? join(dir, 'Scripts', 'python.exe')
      : join(dir, 'bin', 'python')
    mkdirSync(join(venvPython, '..'), { recursive: true })
    writeFileSync(venvPython, '') // 只验清缓存路径；不真的执行 venv 里的 pip
    const plan: any = {
      venvDir: dir,
      venvPython,
      creator: 'python',
      recreate: false,
      requirementFiles: [],
      packages: [],
      substitutions: [],
      warnings: [],
      createsUnder: '~/.weflow-cli/venv',
      network: true,
    }
    const result = await runSetup(plan)
    // 没清缓存的话 effectivePython 会等于 old.exe；清了才会重新探测到真正的解释器
    assert.notEqual(result.effectivePython, old.exe, 'setup 结束后不应再命中旧解释器缓存')
    const after = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : null
    assert.notEqual(after?.cmd, old.exe, `旧解释器仍在缓存里：${JSON.stringify(after)}`)
    // 清缓存发生在“确认运行时真的会选它”那一步之前（静态兜底：删了调用上面的行为断言会红）
    const src = readFileSync(join(process.cwd(), 'src', 'services', 'setupVenv.ts'), 'utf8')
    assert.ok(src.indexOf('clearPythonCommandCache()') >= 0 && src.indexOf('clearPythonCommandCache()') < src.indexOf('const effective = getPythonCommand()'))
  } finally {
    // 先按临时 HOME 清缓存（否则清的是真实用户 HOME 的缓存），再还原环境。
    clearPythonCommandCache()
    if (oldHome === undefined) delete process.env.HOME
    else process.env.HOME = oldHome
    if (oldProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = oldProfile
    rmSync(base, { recursive: true, force: true })
  }
})

test('WF27-22：removeDirQuietly 不跟随目录符号链接（Linux venv 的 lib64 -> lib），链接目标不被删', () => {
  const base = mkdtempSync(join(tmpdir(), 'wf-quietfs-link-'))
  try {
    const target = join(base, 'target')
    mkdirSync(target)
    writeFileSync(join(target, 'keep.txt'), 'keep')
    const tree = join(base, 'tree')
    mkdirSync(tree)
    writeFileSync(join(tree, 'a.txt'), 'a')
    try {
      symlinkSync(target, join(tree, 'lib64'), process.platform === 'win32' ? 'junction' : 'dir')
    } catch (e: any) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'EINVAL'].includes(e?.code)) return // 无创建链接权限的环境跳过
      throw e
    }
    removeDirQuietly(tree)
    assert.equal(existsSync(tree), false, '含符号链接的目录树应被完整删除（不能再残留半棵 venv）')
    assert.equal(existsSync(join(target, 'keep.txt')), true, '只删链接本身，链接目标必须保留')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
