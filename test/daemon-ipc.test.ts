/**
 * 本地 daemon（P1-1）：在隔离的 WEFLOW_DAEMON_HOME 下起真 daemon（Python），验证
 * start/status/ping/call（白名单脚本 search_index.py 走 WEFLOW_DAEMON_ALLOWED_SCRIPTS）、
 * token 校验、非法脚本拒绝、warmup、stop 清理与状态文件版本失配；
 * 以及 tryDaemonRun 的「不在白名单/禁用 → null 回退 spawn」语义。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    assert.equal(warm.result?.ok, true)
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
