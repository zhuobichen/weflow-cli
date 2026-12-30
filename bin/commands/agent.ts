/**
 * `agent` 命令域：在终端里直接跟**同一个**助手说话（与微信里那个共用记忆/场景/配额）。
 *
 * 为什么要有它（2026-12-08）：助手此前只有两个入口 —— 微信里发消息（要登录、要手机、一轮几十秒）
 * 和本机面板（要起 Electron）。调试一句 prompt、跑一组真问题、在 CI 里问一句，都没有落点。
 * 这个命令只做一层壳：**不实现任何路由/工具/记忆逻辑**，全部走 `AssistantService.ask()`。
 *
 * 三条纪律：
 * 1. 不起微信轮询、不起面板端点（`prepareCliEntry`），所以它能在没登录微信时用；
 * 2. `--json` 输出 `weflow-agent/v1`（字段口径见 `src/services/agentCli.ts`），失败也带 `code`；
 * 3. `--trace` 走 **stderr**，且只打摘要，不打 `userId` 与本机路径。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import * as readline from 'node:readline'
import { configService } from '../../src/services/configService.js'
import { AGENT_SCHEMA, buildAgentEnvelope, describeAgentOutcome } from '../../src/services/agentCli.js'
import { resolveEngineConfig } from '../../src/services/assistantEngine.js'
import { entryPolicy, entrySharedFor, lastTurnTraceFor } from '../../src/services/assistantOrchestration.js'

export function registerAgentCommands(program: Command): void {
  program
    .command('agent [message]')
    .description('在终端里跟助手对话（走模型/工具/记忆；与 ask 的离线取证轻路径分开；记忆/场景与微信共享，同桶时才是同一个大脑；配额与队列按进程独立）；不给 message 进交互模式')
    .option('--json', '输出 JSON 格式（weflow-agent/v1）')
    .option('--trace', '把这一轮怎么走的打到 stderr（判断层 → 工具 → 答复）')
    .option('--scene <id>', '本次使用指定场景（不传则用会话默认场景）')
    .option('--user <id>', '指定记忆桶（默认自动解析；与微信同桶才是"同一个大脑"）')
    .option('--dry-run', '只解析记忆桶/场景/引擎，不真正提问')
    .action(async (message: string | undefined, opts) => {
      const { AssistantService } = await import('../../src/services/assistantService.js')
      const service = new AssistantService()
      const logs: string[] = []
      const entry = service.prepareCliEntry((line) => logs.push(line))

      const bucket = String(opts.user || entry.bucket)
      const bucketNote = opts.user ? `按 --user 指定（与微信同桶才是"同一个大脑"；自动解析的是 ${entry.bucket}）` : entry.bucketNote
      const scene = opts.scene ? String(opts.scene) : null

      // 引擎没配就直接说，不必等到 ask 里抛
      const engine = resolveEngineConfig()
      const engineReady = Boolean(engine.key || engine.local)

      if (opts.dryRun) {
        const info = {
          schema: AGENT_SCHEMA,
          dryRun: true,
          bucket,
          bucketNote,
          scene,
          engineReady,
          engine: engine.local ? 'local' : (engine.key ? 'cloud' : 'none'),
          channelActive: entry.channelActive,
          channelConfigured: entry.channelConfigured,
          configured: configService.isConfigured(),
          shared: { memory: true, scenes: true, quota: false, queue: false },
        }
        if (opts.json) console.log(JSON.stringify(info, null, 2))
        else {
          console.log(chalk.cyan('agent dry-run（不提问）'))
          console.log(`  记忆桶: ${bucket}`)
          console.log(chalk.gray(`  说明: ${bucketNote}`))
          console.log(`  场景: ${scene ?? '(默认)'}`)
          console.log(`  引擎: ${info.engine}${engineReady ? '' : chalk.red(' —— 未配置，先 config set deepseekApiKey')}`)
          console.log(`  微信通道: ${entry.channelConfigured ? '已配置 token（本进程不连它）' : '未登录（不影响 CLI）'}`)
          console.log(chalk.gray('  共享: 记忆与场景（磁盘文件）；配额与串行队列是本进程内的，每次 CLI 调用独立'))
        }
        if (!opts.json && !engineReady) process.exit(2)
        return
      }

      if (!engineReady) {
        const payload = {
          schema: AGENT_SCHEMA, success: false, code: 'MODEL_NOT_CONFIGURED', status: 'error',
          error: '未配置模型：`weflow-cli config set deepseekApiKey <key>`（或用本地引擎）',
          bucket, bucketNote, scene,
        }
        if (opts.json) console.log(JSON.stringify(payload))
        else console.log(chalk.red(`✗ ${payload.error}`))
        process.exit(2)
      }

      const printTrace = (trace = service.recentTrace(bucket)) => {
        if (!opts.trace) return
        if (!trace) {
          process.stderr.write(chalk.gray('（没有轨迹：这一轮没走到模型）\n'))
          return
        }
        // 只打摘要：`userId` 与本机路径不往终端/日志里放
        process.stderr.write(chalk.gray(
          `[trace] rounds=${trace.rounds} tools=${trace.toolCalls} `
          + `stop=${trace.stop} ${trace.elapsedMs}ms\n`))
        for (const step of trace.steps) {
          // ToolStep 有 name/args，NoteStep 有 detail —— 分开取，别硬读不存在的字段
          const text = step.kind === 'tool'
            ? `tool ${step.name}(${step.args})${step.produced ? '' : ' — 无内容'}`
            : `${step.kind} ${step.detail}`
          process.stderr.write(chalk.gray(`  · ${text.slice(0, 140)}\n`))
        }
      }

      const askOnce = async (text: string) => {
        const started = Date.now()
        const outcome = await service.ask(bucket, text, (line) => logs.push(line), scene ?? undefined)
        const elapsedMs = Date.now() - started
        // D（Harness A–F）：只取**本轮**产生的轨迹；额度/未运行/内置指令没有本轮轨迹，
        // 不能把上一轮的旧记录塞进信封或 --trace。与面板共用同一条取轨迹策略（WP6）：
        // 优先 lastTurnTrace()，桩服务没有时退回 recentTrace(bucket)。
        const trace = lastTurnTraceFor(service, bucket)
        const quota = service.quotaState()
        const envelope = buildAgentEnvelope(outcome, {
          bucket, bucketNote, scene, elapsedMs,
          // 配额是**本进程**的：CLI 每次调用都是新进程，不与微信守护进程共用计数器
          quota: { ...quota, scope: entryPolicy('cli').quotaScope },
          channelActive: entry.channelActive,
          channelConfigured: entry.channelConfigured,
          toolCalls: trace?.toolCalls,
          rounds: trace?.rounds,
          shared: entrySharedFor('cli'),
        })
        if (opts.json) {
          // 交互模式下一行一个 JSON（NDJSON）：多轮拼接的美化 JSON 下游解析不了
          console.log(JSON.stringify(envelope))
        } else {
          console.log(describeAgentOutcome(outcome))
        }
        printTrace(trace)
        return outcome
      }

      // 给了参数就按一次性处理 —— **包括空串**：`agent ""` 想表达"我问了句空的"，
      // 而不是"没给参数，进交互模式"（那会静默等 stdin，看起来像卡住）。
      const asked = message === undefined ? undefined : String(message).trim()
      if (asked !== undefined && asked === '') {
        const payload = {
          schema: AGENT_SCHEMA, success: false, code: 'BAD_ARGUMENT', status: 'error',
          error: '问题不能为空：给一句话，或直接运行 `weflow-cli agent` 进交互模式',
          bucket, bucketNote, scene,
        }
        if (opts.json) console.log(JSON.stringify(payload))
        else console.log(chalk.red(`✗ ${payload.error}`))
        process.exit(1)
      }
      if (asked) {
        const outcome = await askOnce(asked)
        if (!opts.json && outcome.status === 'replied') return
        process.exit(outcome.status === 'replied' ? 0 : 1)
      }

      // 交互模式
      if (!opts.json) {
        console.log(chalk.cyan('weflow-cli agent'))
        console.log(chalk.gray(`  记忆桶: ${bucket} — ${bucketNote}`))
        console.log(chalk.gray('  输入问题回车发送；`exit` 退出（Ctrl+D 同）\n'))
      }
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' })
      // Ctrl+C 干净退出：不捕获的话 TTY 下也能退，但某些管道/终端组合会留一个悬空的 readline
      rl.on('SIGINT', () => { rl.close(); process.exit(0) })
      if (!opts.json) rl.prompt()
      for await (const line of rl) {
        const text = String(line).trim()
        if (!text) { if (!opts.json) rl.prompt(); continue }
        if (text === 'exit' || text === 'quit') break
        const outcome = await askOnce(text)
        if (outcome.status === 'quota-exceeded') break
        if (!opts.json) rl.prompt()
      }
      rl.close()
      return
    })
}
