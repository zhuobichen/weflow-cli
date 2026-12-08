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
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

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

/** 20 轮记忆：第 1 轮埋事实，中间闲聊，最后回查。交互模式（同一进程、真上下文）。 */
function longMemoryRun(): Promise<void> {
  return new Promise((resolve) => {
    const filler = [
      '1+1 等于几？只回答数字', '把「你好」翻译成英文', '说一个成语', '3 的平方是多少？只回答数字',
      '用一句话说什么是缓存', '说一个颜色', '把「谢谢」翻译成日文', '5 乘 6 是多少？只回答数字',
      '说一个动物', '用一句话说什么是时区', '把「早上好」翻译成英文', '9 减 4 是多少？只回答数字',
      '说一个和天气有关的词', '用一句话说为什么要备份', '把「再见」翻译成法文', '7 加 8 是多少？只回答数字',
      '用一句话说什么是索引', '说一个成语',
    ]
    const questions = [
      '记住：我的猫叫咪咪，今年 3 岁',
      ...filler.slice(0, 18),
      '我的猫叫什么名字？它几岁？只回答这两个信息',
    ]
    const child = spawn(process.execPath, [CLI, 'agent', '--json'], { cwd: ROOT })
    let buffer = ''
    let turn = 0
    const replies: string[] = []
    let settled = false
    const finish = (timedOut = false) => {
      if (settled) return
      settled = true
      clearTimeout(watchdog)
      if (timedOut) child.kill()
      const last = replies[replies.length - 1] ?? ''
      const ok = !timedOut && /咪咪|3 岁|三岁/.test(last)
      if (wantJson) {
        console.log(JSON.stringify({ mode: 'long', turns: replies.length, remembered: ok, timedOut, last: last.slice(0, 80) }))
      } else {
        console.log(timedOut
          ? `长程记忆：超时中断（${replies.length}/${questions.length} 轮有输出），没等到最后一句`
          : `长程记忆：${replies.length}/${questions.length} 轮有输出；第 ${replies.length} 轮是否记得「咪咪 / 3 岁」：${ok ? '是 ✅' : '否 ❌'}`)
        if (!timedOut && !ok) console.log(`  最后一轮答复：${last.slice(0, 120)}`)
      }
      if (timedOut || !ok) process.exitCode = 1
      resolve()
    }
    // **总超时兜底**：只在 `close` 里 resolve 的 Promise 一旦子进程挂起就永不结束
    // （AGENTS.md 的等待门禁明写这条）。20 轮 × 单轮上限 60s 给足余量。
    const watchdog = setTimeout(() => finish(true), questions.length * 60_000)
    child.stdout.on('data', (chunk) => {
      buffer += String(chunk)
      let idx
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (!line) continue
        try {
          const d = JSON.parse(line)
          turn += 1
          replies.push(String(d.reply ?? ''))
        } catch { /* 非 JSON 行忽略 */ }
        if (turn >= questions.length) child.stdin.end()
      }
    })
    child.on('close', () => finish(false))
    for (const q of questions) {
      child.stdin.write(q + '\n')
    }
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
