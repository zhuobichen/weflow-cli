/**
 * 本地 daemon（P1-1）：在隔离的 WEFLOW_DAEMON_HOME 下起真 daemon（Python），验证
 * start/status/ping/call（白名单脚本 search_index.py 走 WEFLOW_DAEMON_ALLOWED_SCRIPTS）、
 * token 校验、非法脚本拒绝、warmup、stop 清理与状态文件版本失配；
 * 以及 tryDaemonRun 的「不在白名单/禁用 → null 回退 spawn」语义。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { getPythonCommand, pythonEnvFingerprint, reprobePythonCommand } from '../src/utils/python.js'
import {
  daemonEnabled,
  daemonSocketRequest,
  daemonStateFile,
  daemonStatus,
  ensureDaemon,
  readDaemonState,
  resolveDaemonPython,
  stopDaemon,
  tryDaemonRun,
  warmupForMcp,
} from '../src/services/localDaemon.js'

// 本机是否有可 import sqlcipher3 的 Python（CI node job 可能没有）：决定预热是否应成功。
const HAS_SQLCIPHER = !!findGoodPython()

test('daemon：启动、ping、白名单 call、token 校验、warmup、stop 清理', { timeout: 40_000 }, async () => {
  const base = mkdtempSync(join(tmpdir(), 'weflow-daemon-test-'))
  const home = join(base, 'daemon-home')
  const indexDir = join(base, 'index')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WEFLOW_DAEMON_HOME: home,
    WEFLOW_INDEX_DIR: indexDir,
    WEFLOW_DAEMON_ALLOWED_SCRIPTS: 'search_index.py',
  }
  try {
    const started = await ensureDaemon({ env, timeoutMs: 10_000 })
    assert.equal(started.ok, true, started.error)
    assert.equal(started.status?.running, true)
    assert.equal(typeof started.status?.pid, 'number')

    const again = await ensureDaemon({ env, timeoutMs: 5_000 })
    assert.equal(again.ok, true)
    assert.equal(again.started, false, '已在运行时不重复启动')
    assert.equal(again.status?.pid, started.status?.pid)

    const state = readDaemonState(env)
    assert.ok(state, '应能读到状态文件')
    assert.equal(state!.version, 1)
    assert.ok(state!.token.length >= 32)

    // 正确 token 的 call：search_index.py 被 WEFLOW_DAEMON_ALLOWED_SCRIPTS 放行
    const call = await daemonSocketRequest<{ ok: boolean; data?: any; error?: string }>(
      state!, 'call', { script: 'search_index.py', args: ['--status', '--json'] }, { timeoutMs: 15_000 })
    assert.equal(call.ok, true, call.error)
    assert.equal(call.result?.ok, true, call.result?.error)
    assert.equal(call.result?.data?.action, 'index.status')
    assert.equal(call.result?.data?.built, false)

    // 错 token → unauthorized
    const bad = await daemonSocketRequest(state!, 'ping', {}, { token: 'wrong-token-000000000000000000000000000000', timeoutMs: 2000 })
    assert.equal(bad.ok, false)
    assert.match(String(bad.error), /unauthorized/)

    // 不在白名单的脚本（即使同样是 .py）被拒绝
    const disallowed = await daemonSocketRequest<{ ok: boolean; error?: string }>(
      state!, 'call', { script: '../evil.py', args: [] }, { timeoutMs: 3000 })
    assert.equal(disallowed.ok, true)
    assert.equal(disallowed.result?.ok, false)
    assert.match(String(disallowed.result?.error), /script not allowed/)

    // warmup 返回摘要（不包含路径/令牌）
    const warm = await daemonSocketRequest<Record<string, any>>(state!, 'warmup', {}, { timeoutMs: 20_000 })
    assert.equal(warm.ok, true, warm.error)
    if (HAS_SQLCIPHER) {
      assert.equal(warm.result?.ok, true, String(warm.result?.error || ''))
    } else {
      // CI 的 node job 可能没装 sqlcipher3：此时预热必须如实报缺依赖，而不是谎报 ok
      assert.equal(warm.result?.ok, false)
      assert.equal(warm.result?.code, 'PYTHON_DEPENDENCIES_MISSING')
    }
    assert.ok(Array.isArray(warm.result?.modules))
    assert.equal(JSON.stringify(warm.result).includes('token'), false)

    // 状态：running + 不暴露 token/paths
    const st = await daemonStatus(env)
    assert.equal(st.running, true)
    assert.equal(JSON.stringify(st).includes(state!.token), false)

    // stop：状态文件/socket 清掉
    const stopped = await stopDaemon(env)
    assert.equal(stopped.ok, true)
    assert.equal(stopped.stopped, true)
    assert.equal((await daemonStatus(env)).running, false)
    assert.equal(existsSync(daemonStateFile(env)), false)
  } finally {
    await stopDaemon(env).catch(() => {})
    rmSync(base, { recursive: true, force: true })
  }
})

test('daemon：状态文件版本失配 / 禁用 / tryDaemonRun 的边界', async () => {
  const base = mkdtempSync(join(tmpdir(), 'weflow-daemon-test2-'))
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, WEFLOW_DAEMON_HOME: base }
    writeFileSync(daemonStateFile(env), JSON.stringify({
      pid: process.pid, version: 99, transport: 'unix', socket: join(base, 'nope.sock'), token: 'x'.repeat(32),
    }))
    assert.equal(readDaemonState(env), null, '版本失配的状态文件不接受')

    const off: NodeJS.ProcessEnv = { ...process.env, WEFLOW_DAEMON: '0', WEFLOW_DAEMON_HOME: base }
    assert.equal(daemonEnabled(off), false)
    assert.equal(await tryDaemonRun('read_image.py', ['--talker', 't', '--local-id', '1'], { env: off }), null)
    const warm = await warmupForMcp(off)
    assert.equal(warm.skipped, true)

    // 没有运行中的 daemon：tryDaemonRun 返回 null（调用方回退 spawn）
    const envNoDaemon: NodeJS.ProcessEnv = { ...process.env, WEFLOW_DAEMON_HOME: join(base, 'empty') }
    assert.equal(await tryDaemonRun('read_image.py', ['--talker', 't', '--local-id', '1'], { env: envNoDaemon }), null)
    // 不在 DAEMON_SCRIPTS 的脚本即使 daemon 在跑也不走 daemon
    assert.equal(await tryDaemonRun('search_index.py', ['--status', '--json'], { env: envNoDaemon }), null)
    // stdin/env 覆盖 → 不走 daemon（保证语义一致）
    assert.equal(await tryDaemonRun('read_image.py', ['--talker', 't', '--local-id', '1'],
      { env: envNoDaemon, scriptEnv: { A: '1' } }), null)
    assert.equal(await tryDaemonRun('read_image.py', ['--talker', 't', '--local-id', '1'],
      { env: envNoDaemon, stdin: 'x' }), null)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('resolveDaemonPython：Windows 下优先选用同目录 pythonw.exe 避免 detached 弹黑框', () => {
  const existing = new Set([
    'E:\\venv\\Scripts\\pythonw.exe',
    'C:/Python312/pythonw.exe',
  ])
  const exists = (p: string) => existing.has(p)

  // Windows 路径命中同目录 pythonw.exe
  assert.equal(
    resolveDaemonPython('E:\\venv\\Scripts\\python.exe', 'win32', exists),
    'E:\\venv\\Scripts\\pythonw.exe',
  )
  assert.equal(
    resolveDaemonPython('E:\\venv\\Scripts\\PYTHON.EXE', 'win32', exists),
    'E:\\venv\\Scripts\\pythonw.exe',
  )
  assert.equal(
    resolveDaemonPython('C:/Python312/python3.12.exe', 'win32', exists),
    'C:/Python312/pythonw.exe',
  )

  // 同目录缺少 pythonw.exe 时原样回退
  assert.equal(
    resolveDaemonPython('D:\\no-pythonw\\python.exe', 'win32', exists),
    'D:\\no-pythonw\\python.exe',
  )

  // 已是 pythonw.exe 或裸命令名时保持不变
  assert.equal(
    resolveDaemonPython('E:\\venv\\Scripts\\pythonw.exe', 'win32', exists),
    'E:\\venv\\Scripts\\pythonw.exe',
  )
  assert.equal(resolveDaemonPython('python', 'win32', exists), 'python')

  // 非 Windows 平台始终原样返回
  assert.equal(
    resolveDaemonPython('/usr/bin/python3', 'linux', () => true),
    '/usr/bin/python3',
  )
  assert.equal(
    resolveDaemonPython('/opt/venv/bin/python', 'darwin', () => true),
    '/opt/venv/bin/python',
  )
})

// ── B1：旧解释器 / 缓存 / 预热失败诊断 / 环境切换与最多一次重探测 ─────────────
//
// 用独立临时目录 + `python -m venv --without-pip` 造一个“仍可执行、但缺 sqlcipher3/zstandard”
// 的旧解释器；把 `~/.weflow-cli/python-cmd.json` 指过去（带匹配的环境指纹，模拟真实旧缓存），
// 再验证：预热失败有明确诊断且 daemon 不崩、环境切换只重探测一次并替换 daemon、
// 依赖失败最多强制重探测一次、`daemon start --json` 给出可解析失败信封。

function findGoodPython(): string {
  const names = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']
  for (const name of names) {
    const r = spawnSync(name, ['-c', 'import sqlcipher3, sys; print(sys.executable)'], { encoding: 'utf8' })
    if (r.status === 0) {
      const line = String(r.stdout).trim().split(/\r?\n/).filter(Boolean).pop()
      if (line) return line
    }
  }
  return ''
}

function restrictedPath(oldDir: string): string {
  if (process.platform !== 'win32') return oldDir
  const sys32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  return [oldDir, sys32].join(delimiter)
}

function fullPath(goodDir: string, oldDir: string): string {
  if (process.platform !== 'win32') return [goodDir, oldDir].join(delimiter)
  const sys32 = join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  return [goodDir, oldDir, sys32].join(delimiter)
}

/** 造旧解释器（venv 无包）与配套 PATH；缺 python+sqlcipher3 时返回 null（测试 skip）。 */
function makeOldInterpreter(base: string): { oldPy: string; oldDir: string; goodPy: string; goodDir: string } | null {
  const goodPy = findGoodPython()
  if (!goodPy) return null
  const venvDir = join(base, 'oldvenv')
  const r = spawnSync(goodPy, ['-m', 'venv', '--without-pip', venvDir], { encoding: 'utf8' })
  if (r.status !== 0) return null
  const oldPy = process.platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python')
  if (!existsSync(oldPy)) return null
  return { oldPy, oldDir: dirname(oldPy), goodPy, goodDir: dirname(goodPy) }
}

function writeOldCache(home: string, oldPy: string, env: NodeJS.ProcessEnv): void {
  mkdirSync(join(home, '.weflow-cli'), { recursive: true })
  writeFileSync(join(home, '.weflow-cli', 'python-cmd.json'), JSON.stringify({
    cmd: oldPy, at: new Date().toISOString(), env: pythonEnvFingerprint(env),
  }))
}

function daemonEnv(home: string, daemonHome: string, pathValue: string): NodeJS.ProcessEnv {
  return {
    ...process.env, HOME: home, USERPROFILE: home,
    WEFLOW_DAEMON_HOME: daemonHome, PATH: pathValue, Path: pathValue,
  }
}

test('旧解释器缓存：预热失败给出明确缺依赖诊断，daemon 不崩；check --json 与 daemon start --json 如实报缺依赖', {
  timeout: 120_000,
}, async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'weflow-daemon-old-'))
  const home = join(base, 'home')
  const daemonHome = join(base, 'daemon-home')
  let env: NodeJS.ProcessEnv | null = null
  try {
    const old = makeOldInterpreter(base)
    if (!old) { t.skip('python + sqlcipher3 unavailable，无法构造旧解释器夹具'); return }
    env = daemonEnv(home, daemonHome, restrictedPath(old.oldDir))
    writeOldCache(home, old.oldPy, env)
    assert.equal(getPythonCommand({ env }), old.oldPy, '指纹匹配的缓存应先直接命中旧解释器')

    const warm = await warmupForMcp(env)
    assert.equal(warm.ok, false, '缺 sqlcipher3 的旧解释器预热必须失败')
    assert.equal(warm.code, 'PYTHON_DEPENDENCIES_MISSING')
    assert.match(String(warm.error), /缺少 Python 依赖/)
    assert.match(String(warm.hint), /weflow-cli setup/)
    const wr = warm.result as any
    assert.ok(Array.isArray(wr?.missingDependencies), '应点名缺失依赖')
    assert.ok(wr.missingDependencies.includes('sqlcipher3'), `missingDependencies=${JSON.stringify(wr?.missingDependencies)}`)
    // 诊断里不带本机临时路径/旧解释器路径
    const serialized = JSON.stringify(warm)
    assert.equal(serialized.includes(base), false, `诊断泄露了临时路径：${serialized.slice(0, 300)}`)
    assert.equal(serialized.includes(old.oldPy), false)
    // daemon 必须还活着（以前 SystemExit 会穿透 serve 循环把它杀掉，客户端只看到“连接已关闭”）
    const st = await daemonStatus(env)
    assert.equal(st.running, true, '预热失败不应把 daemon 杀掉')
    assert.equal(st.pythonFingerprint, pythonEnvFingerprint(env))

    // check --json：缺核心依赖 → success 仍 true（诊断执行成功），三条任务 not_ready 指向 setup
    const check = spawnSync(process.execPath, [
      '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), 'check', '--json',
    ], { cwd: process.cwd(), encoding: 'utf8', env, timeout: 120_000 })
    assert.equal(check.status, 0, String(check.stderr).slice(0, 300))
    const body = JSON.parse(String(check.stdout).trim())
    assert.equal(body.success, true)
    assert.equal(body.runtime.python.available, true, '旧解释器仍可执行')
    assert.equal(body.dependencies.required.sqlcipher3, false)
    assert.equal(body.dependencies.required.zstandard, false)
    for (const id of ['messages', 'searchIndex', 'export'] as const) {
      assert.equal(body.readiness.tasks[id].status, 'not_ready', id)
      assert.match(body.readiness.tasks[id].reason, /缺少核心依赖/, id)
      assert.ok(body.readiness.tasks[id].nextSteps.includes('weflow-cli setup'), id)
    }

    // daemon start --json：不要在“能 ping”时谎报成功；预热失败要给出可解析的失败信封
    const start = spawnSync(process.execPath, [
      '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), 'daemon', 'start', '--json',
    ], { cwd: process.cwd(), encoding: 'utf8', env, timeout: 120_000 })
    assert.equal(start.status, 1, `daemon start 应失败退出；stdout=${String(start.stdout).slice(0, 300)}`)
    const startBody = JSON.parse(String(start.stdout).trim())
    assert.equal(startBody.success, false)
    assert.equal(startBody.code, 'PYTHON_DEPENDENCIES_MISSING')
    assert.match(String(startBody.error), /缺少 Python 依赖/)
    assert.match(String(startBody.hint), /weflow-cli setup/)
    assert.equal(String(start.stdout).includes(base), false, 'daemon start 输出不应带临时路径')
  } finally {
    if (env) await stopDaemon(env).catch(() => {})
    rmSync(base, { recursive: true, force: true })
  }
})

test('环境切换：旧 daemon 跑在旧解释器上，PATH 出现可用解释器后只重启/重探测一次并预热成功', {
  timeout: 120_000,
}, async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'weflow-daemon-switch-'))
  const home = join(base, 'home')
  const daemonHome = join(base, 'daemon-home')
  let envA: NodeJS.ProcessEnv | null = null
  let envB: NodeJS.ProcessEnv | null = null
  try {
    const old = makeOldInterpreter(base)
    if (!old) { t.skip('python + sqlcipher3 unavailable，无法构造旧解释器夹具'); return }
    envA = daemonEnv(home, daemonHome, restrictedPath(old.oldDir))
    envB = daemonEnv(home, daemonHome, fullPath(old.goodDir, old.oldDir))
    writeOldCache(home, old.oldPy, envA)

    const warmA = await warmupForMcp(envA)
    assert.equal(warmA.ok, false, '旧解释器应先失败')
    const stA = await daemonStatus(envA)
    assert.equal(stA.running, true)
    const pidA = stA.pid

    const warmB = await warmupForMcp(envB)
    assert.equal(warmB.ok, true, `环境切换后应预热成功：${JSON.stringify(warmB).slice(0, 300)}`)
    assert.match(JSON.stringify(warmB.result), /read_image\.py/)
    const stB = await daemonStatus(envB)
    assert.equal(stB.running, true)
    assert.notEqual(stB.pid, pidA, '环境切换后旧 daemon 应被替换，而不是继续跑旧解释器')
    assert.equal(stB.pythonFingerprint, pythonEnvFingerprint(envB))
    // 缓存已更新到能 import sqlcipher3 的解释器
    const cached = JSON.parse(readFileSync(join(home, '.weflow-cli', 'python-cmd.json'), 'utf8'))
    assert.notEqual(cached.cmd, old.oldPy, '环境切换后缓存不应还指向旧解释器')
    assert.equal(cached.env, pythonEnvFingerprint(envB))
  } finally {
    if (envA) await stopDaemon(envA).catch(() => {})
    if (envB) await stopDaemon(envB).catch(() => {})
    rmSync(base, { recursive: true, force: true })
  }
})

test('依赖失败：缓存指纹匹配但指向旧解释器 → 强制重探测一次、重启 daemon 后预热成功；第二次重探测跳过', {
  timeout: 120_000,
}, async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'weflow-daemon-reprobe-'))
  const home = join(base, 'home')
  const daemonHome = join(base, 'daemon-home')
  let env: NodeJS.ProcessEnv | null = null
  try {
    const old = makeOldInterpreter(base)
    if (!old) { t.skip('python + sqlcipher3 unavailable，无法构造旧解释器夹具'); return }
    env = daemonEnv(home, daemonHome, fullPath(old.goodDir, old.oldDir))
    // 故意写“环境指纹匹配、但 cmd 仍是旧解释器”的缓存（例如旧解释器后来被卸了包）。
    writeOldCache(home, old.oldPy, env)
    assert.equal(getPythonCommand({ env }), old.oldPy)

    const warm1 = await warmupForMcp(env)
    assert.equal(warm1.ok, true, `依赖失败后重探测应恢复：${JSON.stringify(warm1).slice(0, 300)}`)
    assert.equal(warm1.reprobed, true, '应标记走过一次强制重探测')
    assert.match(JSON.stringify(warm1.result), /read_image\.py/)

    // 同一环境状态再次强制重探测 → skipped（最多重探测一次）
    const again = reprobePythonCommand({ env })
    assert.equal(again.skipped, true, '同一环境状态最多强制重探测一次')
    assert.equal(again.changed, false)

    const cached = JSON.parse(readFileSync(join(home, '.weflow-cli', 'python-cmd.json'), 'utf8'))
    assert.notEqual(cached.cmd, old.oldPy, '重探测后缓存应指向可用解释器')
    const st = await daemonStatus(env)
    assert.equal(st.running, true)
    assert.equal(st.pythonFingerprint, pythonEnvFingerprint(env))
  } finally {
    if (env) await stopDaemon(env).catch(() => {})
    rmSync(base, { recursive: true, force: true })
  }
})
