/**
 * `weflow-cli agent` 的可复现探测：一次跑一组问题，记 status / rounds / tools / 耗时。
 *
 * 为什么要一个提交进仓库的脚本：2026-12-08 那次长程测试（12 轮、20 轮记忆、并发、强杀）
 * 全是临时脚本，抓到的 bug（孤立代理字符 → 整轮 400）有价值，但**没法复跑**——
 * 下一个人想确认"还会不会 400"只能从头写一遍。
 *
 * 用法：
 *   npx tsx scripts/agent_cli_probe.ts                       # 默认 6 条，覆盖工具/记忆/闲聊
 *   npx tsx scripts/agent_cli_probe.ts --questions q.txt     # 一行一条，自己出题
 *   npx tsx scripts/agent_cli_probe.ts --long                # 20 轮：第 1 轮埋事实，最后回查
 *   npx tsx scripts/agent_cli_probe.ts --json                # 机读输出（每行一个对象）
 *
 * 注意：
 * - **会真的调模型、花配额**（每条一次调用），所以不进 CI；
 * - 走的是已编译的 `cli.cjs`（`npm run build` 之后），与用户实际命令一致；
 * - 只打印 status/计数/前若干字，**不打印 wxid 与本机路径**（那些不该进日志）。
 * - `--long` 用独立测试用户 + 临时数据目录（`HOME`/`USERPROFILE` 指向临时家目录，
 *   结束即删），绝不写默认用户的记忆；模型配置以 `WEFLOW_AI_*` 传给子进程。
 *   判分要求 20 条按序、可解析、`status=replied` 且 `success=true` 的回复，
 *   且最后一轮同时答对「咪咪 / 3 岁」；执行不完整与记忆失败分开报告。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  LONG_PROBE_EXPECTED_TURNS,
  LONG_PROBE_QUESTIONS,
  buildLongProbeLaunch,
  scoreLongProbe,
  type LongProbeVerdict,
} from './agent_cli_probe_support.js'

interface Case {
  tag: string
  question: string
}

const DEFAULT_CASES: Case[] = [
  { tag: '工具:消息', question: '老表亲戚群最近在聊什么？一句话概括' },
  { tag: '工具:统计', question: '我一共有多少个会话？' },
  { tag: '记忆:读取', question: '你记得关于我的什么？挑两条说' },
  { tag: '闲聊', question: '你好，用一句话介绍你自己' },
  { tag: '多工具', question: '朋友圈最近一条动态和群里最近的消息，有没有说的是同一件事？先说结论再给依据' },
  { tag: '最新一条', question: '最新一条消息是谁发的？在哪个会话？' },
]

const args = process.argv.slice(2)
const wantJson = args.includes('--json')
const wantLong = args.includes('--long')
const questionsFile = (() => {
  const i = args.indexOf('--questions')
  return i >= 0 ? args[i + 1] : undefined
})()

const ROOT = join(import.meta.dirname, '..')
const CLI = join(ROOT, 'cli.cjs')
if (!existsSync(CLI)) {
  console.error('找不到 cli.cjs：先 npm run build')
  process.exit(2)
}

function cases(): Case[] {
  if (questionsFile) {
    if (!existsSync(questionsFile)) {
      console.error(`找不到题目文件：${questionsFile}（一行一条问题）`)
      process.exit(2)
    }
    const lines = readFileSync(questionsFile, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    return lines.map((question, i) => ({ tag: `#${i + 1}`, question }))
  }
  return DEFAULT_CASES
}

/** 一条问题 → 一行结果。超时/非零退出也要给出结果，不许静默卡住。 */
function askOnce(tag: string, question: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(process.execPath, [CLI, 'agent', question, '--json'], { cwd: ROOT })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve({ tag, status: 'timeout', elapsedMs: Date.now() - started })
    }, 300_000)
    child.stdout.on('data', (c) => { out += String(c) })
    child.stderr.on('data', (c) => { err += String(c) })
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ tag, status: 'spawn-failed', error: e.message, elapsedMs: Date.now() - started })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      let payload: any = {}
      try {
        // --json 是单行（交互模式才是 NDJSON）；这里只有一条
        payload = JSON.parse(out.trim().split('\n').filter(Boolean).pop() || '{}')
      } catch {
        payload = { status: 'unparsable', stderr: err.slice(0, 200) }
      }
      resolve({
        tag,
        status: payload.status ?? `exit-${code}`,
        code: payload.code,
        rounds: payload.rounds,
        tools: payload.toolCalls,
        used: payload.quota?.used,
        elapsedMs: Date.now() - started,
        reply: String(payload.reply ?? payload.error ?? '').replace(/\s+/g, ' ').slice(0, 60),
      })
    })
    if (process.env.WEFLOW_PROBE_DEBUG) child.stderr.pipe(process.stderr)
  })
}

function describeLongReason(verdict: LongProbeVerdict): string {
  switch (verdict.reason) {
    case 'ok': return '同时答对姓名与年龄'
    case 'timeout': return '超时中断'
    case 'spawn-error': return '子进程启动失败'
    case 'unparseable-reply': return `第 ${verdict.failedTurn} 轮回复无法解析`
    case 'status-failure': return `第 ${verdict.failedTurn} 轮状态非成功（status=${verdict.failedStatus}）`
    case 'early-exit': return '提前退出/成功回复不足'
    case 'extra-replies': return '回复多于预期'
    case 'nonzero-exit': return `进程退出码 ${verdict.exitCode ?? 'unknown'}`
    case 'denial': return '否定/否认/记不清的回答'
    case 'wrong-age': return '年龄错误'
    case 'missing-name': return '没答出姓名'
    case 'missing-age': return '没答出年龄'
    case 'missing-facts': return '姓名与年龄都没答出'
  }
}

/**
 * 20 轮记忆：第 1 轮埋事实，中间闲聊，最后回查。交互模式（同一进程、真上下文）。
 *
 * 隔离：独立测试用户 + `mkdtemp` 临时家目录；子进程的 `HOME`/`USERPROFILE`/
 * `WEFLOW_OUTPUT_DIR`/`WEFLOW_AUDIT_DIR` 全部指向临时目录，结束即删。
 * 判分先看 20 轮执行是否完整（按序、可解析、status=replied、success=true），
 * 再看最后一轮是否同时答对姓名与年龄；两种情况分别报告。
 */
async function longMemoryRun(): Promise<void> {
  // 延迟 import：普通（非 --long）探测不加载配置/服务模块，行为保持原样。
  const { resolveEngineConfig } = await import('../src/services/assistantEngine.js')
  const engine = resolveEngineConfig()
  const questions = LONG_PROBE_QUESTIONS
  const expectedTurns = questions.length
  if (expectedTurns !== LONG_PROBE_EXPECTED_TURNS) {
    console.error(`长程探针题目数异常：${expectedTurns}（应为 ${LONG_PROBE_EXPECTED_TURNS}）`)
    process.exitCode = 1
    return
  }
  const home = mkdtempSync(join(tmpdir(), 'weflow-long-probe-'))
  const launch = buildLongProbeLaunch({ cliPath: CLI, cwd: ROOT, home, engine })
  await new Promise<void>((resolve) => {
    const child = spawn(launch.command, launch.args, { cwd: launch.cwd, env: launch.env })
    let buffer = ''
    const rawLines: string[] = []
    let timedOut = false
    let exitCode: number | null = null
    let spawnError: string | null = null
    let settled = false
    let cleaned = false

    const cleanup = () => {
      if (cleaned) return
      try {
        rmSync(home, { recursive: true, force: true })
        cleaned = true
      } catch { /* 子进程可能还占着文件；close 时 cleanup 会再试一次 */ }
    }
    const collectBuffer = () => {
      // 超时被杀时最后一行可能没有换行；保留残片，让判分把它算作不可解析/不完整。
      if (buffer.trim()) rawLines.push(buffer.trim())
      buffer = ''
    }
    const finish = (fromTimeout = false) => {
      if (settled) return
      settled = true
      clearTimeout(watchdog)
      if (fromTimeout) {
        timedOut = true
        try { child.kill() } catch { /* 已退出 */ }
      }
      collectBuffer()
      const verdict = scoreLongProbe({
        stdout: rawLines.join('\n'),
        timedOut,
        exitCode,
        expectedTurns,
        spawnError,
      })
      const ok = verdict.ok
      const last = verdict.lastReply
      const reason = describeLongReason(verdict)
      if (wantJson) {
        console.log(JSON.stringify({
          mode: 'long',
          outcome: verdict.outcome,
          reason: verdict.reason,
          ok,
          remembered: ok,
          turns: verdict.turns,
          expectedTurns: verdict.expectedTurns,
          successfulTurns: verdict.successfulTurns,
          timedOut: verdict.timedOut,
          exitCode: verdict.exitCode,
          ...(verdict.failedTurn !== undefined ? { failedTurn: verdict.failedTurn } : {}),
          ...(verdict.failedStatus !== undefined ? { failedStatus: verdict.failedStatus } : {}),
          isolated: true,
          last: last.slice(0, 80),
        }))
      } else if (ok) {
        console.log(`长程记忆：${verdict.successfulTurns}/${verdict.expectedTurns} 轮成功；最后同时答对「咪咪 / 3 岁」：是 ✅`)
      } else if (verdict.outcome === 'incomplete-execution') {
        console.log(`长程记忆：执行不完整（${verdict.successfulTurns}/${verdict.expectedTurns} 轮成功回复，${reason}）；不能判定记忆成败 ❌`)
        if (last) console.log(`  最后一轮答复：${last.slice(0, 120)}`)
      } else {
        console.log(`长程记忆：${verdict.successfulTurns}/${verdict.expectedTurns} 轮成功，但记忆失败（${reason}）：否 ❌`)
        if (last) console.log(`  最后一轮答复：${last.slice(0, 120)}`)
      }
      if (!ok) process.exitCode = 1
      cleanup()
      resolve()
    }
    // **总超时兜底**：只在 `close` 里 resolve 的 Promise 一旦子进程挂起就永不结束
    // （AGENTS.md 的等待门禁明写这条）。20 轮 × 单轮上限 60s 给足余量。
    const watchdog = setTimeout(() => finish(true), questions.length * 60_000)
    child.on('error', (e) => {
      spawnError = e.message
      finish(false)
    })
    child.stdin.on('error', () => { /* 子进程提前退出时写 stdin 会 EPIPE；由 close/判分报告 */ })
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk)
      let idx
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line) rawLines.push(line)
      }
    })
    if (process.env.WEFLOW_PROBE_DEBUG) child.stderr.pipe(process.stderr)
    child.on('close', (code) => {
      exitCode = code
      collectBuffer()
      cleanup()
      finish(false)
    })
    // 20 个问题一次写入后立即关闭 stdin：交互 CLI 的 for-await 会先处理完缓冲的全部行再退出，
    // 不依赖「收到 N 行输出才 end」——那条旧逻辑会被任意杂行/错误信封提前触发。
    for (const q of questions) {
      if (!child.stdin.destroyed) child.stdin.write(q + '\n')
    }
    child.stdin.end()
  })
}

if (wantLong) {
  await longMemoryRun()
} else {
  const rows: Record<string, unknown>[] = []
  for (const c of cases()) {
    rows.push(await askOnce(c.tag, c.question))
  }
  if (wantJson) {
    for (const row of rows) console.log(JSON.stringify(row))
  } else {
    for (const row of rows) {
      console.log([
        String(row.tag).padEnd(12, ' '),
        String(row.status).padEnd(12, ' '),
        `rounds=${row.rounds ?? '-'}`.padEnd(11, ' '),
        `tools=${row.tools ?? '-'}`.padEnd(9, ' '),
        `${row.elapsedMs}ms`.padEnd(9, ' '),
        String(row.reply ?? row.error ?? '').slice(0, 56),
      ].join(' '))
    }
    const failed = rows.filter(r => r.status !== 'replied')
    console.log(`\n${rows.length - failed.length}/${rows.length} replied${failed.length ? `，失败：${failed.map(f => f.tag).join(', ')}` : ''}`)
  }
  if (rows.some(r => r.status !== 'replied')) process.exitCode = 1
}
