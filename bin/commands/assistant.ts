/**
 * assistant 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { readFileSync, writeFileSync } from 'fs'
import { configService } from '../../src/services/configService.js'
import { parseCliInteger } from '../cliHelpers.js'
import { resolveAiKey } from '../cliRuntime.js'

export function registerAssistantCommands(program: Command): void {
// ==================== assistant (第二大脑持久化 Agent) ====================
const assistantCmd = program
  .command('assistant')
  .description('第二大脑助手 — 微信里的持久化 AI Agent (常驻 + 记忆 + DeepSeek)')

assistantCmd
  .command('start')
  .description('后台启动守护进程 (重启电脑前持续在线)')
  .option('--dry-run', '仅预览，不启动守护进程')
  .option('--yes', '确认启动')
  .option('--json', '输出 JSON 格式；启动仍需 --yes')
  .action(async (opts) => {
    const preview = { action: 'assistant.start', sideEffects: ['background-process', 'message-processing', 'possible-ai-usage'] }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...preview }))
      else console.log(chalk.cyan('将后台启动第二大脑守护进程'))
      return
    }
    if (opts.json && !opts.yes) {
      console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认启动助手', ...preview }))
      process.exit(1)
    }
    const { startDaemon } = await import('../../src/services/assistantDaemon.js')
    const r = await startDaemon()
    if (opts.json) {
      console.log(JSON.stringify(r.started
        ? { success: true, started: true, pid: r.pid, ...preview }
        : { success: false, code: 'ASSISTANT_START_FAILED', started: false, error: '助手启动失败或已经运行', ...preview }))
      if (!r.started) process.exit(1)
      return
    }
    if (r.started) {
      console.log(chalk.green(`✓ 守护进程已启动 (pid ${r.pid})`))
      console.log(chalk.gray('  在微信 ClawBot 对话里直接说话即可'))
      console.log(chalk.gray('  日志: weflow-cli assistant log'))
      console.log(chalk.gray('  停止: weflow-cli assistant stop'))
    } else {
      console.log(chalk.yellow(`⚠ ${r.error}`))
    }
  })

assistantCmd
  .command('stop')
  .description('停止守护进程')
  .option('--dry-run', '仅预览，不停止守护进程')
  .option('--yes', '确认停止')
  .option('--json', '输出 JSON 格式；停止仍需 --yes')
  .action(async (opts) => {
    const preview = { action: 'assistant.stop', sideEffects: ['background-process'] }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...preview }))
      else console.log(chalk.cyan('将停止第二大脑守护进程'))
      return
    }
    if (opts.json && !opts.yes) {
      console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认停止助手', ...preview }))
      process.exit(1)
    }
    const { stopDaemon } = await import('../../src/services/assistantDaemon.js')
    const r = stopDaemon()
    if (opts.json) {
      console.log(JSON.stringify({ success: r.stopped, stopped: r.stopped, code: r.stopped ? null : 'ASSISTANT_STOP_FAILED', ...preview }))
      if (!r.stopped) process.exit(1)
      return
    }
    console.log(r.stopped ? chalk.green(`✓ ${r.message}`) : chalk.yellow(`⚠ ${r.message}`))
  })

assistantCmd
  .command('status')
  .description('查看运行状态')
  .option('--json', '输出 JSON 格式，不返回令牌、成员或日志内容')
  .action(async (opts) => {
    const { isDaemonAlive, tailLog, rotateLogIfNeeded } = await import('../../src/services/assistantDaemon.js')
    const { alive, pid } = isDaemonAlive()
    const token = configService.get('wechatOcToken')
    const aiKey = resolveAiKey()
    const { privacyGate } = await import('../../src/services/assistantPrivacy.js')
    const { readEndpoint } = await import('../../src/panel/endpoint.js')
    const wl = String(configService.get('assistantWhitelist') || '').trim()
    const groups = String(configService.get('assistantGroupWhitelist') || '').trim()
    // 端点是**运行态**的权威来源：它由守护进程原子写出，而且读取端会探活（进程没了就当没有）。
    // 它能回答一个配置回答不了的问题：**通道到底接上了没有**。
    // `messageChannelLoggedIn` 说的只是"配了 token 吗"——token 配了而进程以本机模式跑着，
    // 这两个字段会一个 true 一个 false，今天完全没有别的办法区分。
    const endpoint = alive ? readEndpoint() : null
    if (opts.json) {
      console.log(JSON.stringify({
        success: true,
        daemonRunning: alive,
        messageChannelLoggedIn: !!token,
        channelActive: !!endpoint && endpoint.channel === 'wechat',
        mode: endpoint ? endpoint.channel : null,
        panelPort: endpoint ? endpoint.port : null,
        memoryBucket: endpoint ? endpoint.memoryBucket : null,
        aiConfigured: privacyGate.isLocalInference() || !!aiKey,
        localInference: privacyGate.isLocalInference(),
        privacyMode: privacyGate.mode(),
        whitelistCount: wl ? wl.split(/[,;\s]+/).filter(Boolean).length : 0,
        groupWhitelistCount: groups ? groups.split(/[,;\s]+/).filter(Boolean).length : 0,
        groupMentionRequired: configService.get('assistantGroupRequireMention') !== 'false',
      }, null, 2))
      return
    }
    console.log(`守护进程: ${alive ? chalk.green(`运行中 (pid ${pid})`) : chalk.gray('未运行')}`)
    console.log(`消息通道: ${token ? chalk.green('已登录') : chalk.red('未登录 (先 login-wechat)')}`)
    if (endpoint) {
      console.log(`  └ 实际接入: ${endpoint.channel === 'wechat' ? chalk.green('微信') : chalk.yellow('仅本机入口')}`
        + `｜本机入口 http://127.0.0.1:${endpoint.port}｜记忆桶 ${endpoint.memoryBucket}`)
    } else if (alive) {
      console.log(chalk.gray('  └ 本机入口未启动（看 assistant log 里的“本机入口启动失败”）'))
    }
    console.log(`LLM 大脑: ${aiKey ? chalk.green('DeepSeek 已配置') : chalk.gray('未配置 (config set deepseekApiKey)')}`)
    console.log(`隐私模式: ${chalk.cyan(privacyGate.mode())}${privacyGate.isLocalInference() ? chalk.green(' (本地推理, 数据不出境)') : chalk.gray(' (工具结果脱敏后出境)')}`)
    console.log(`白名单: ${wl ? chalk.green(`${wl.split(/[,;\s]+/).filter(Boolean).length} 人`) : chalk.red('未设置 (默认拒绝所有人; config set assistantWhitelist "<@im.wechat ID>")')}`)
    console.log(`群聊实验: ${groups ? chalk.yellow(`${groups.split(/[,;\s]+/).filter(Boolean).length} 个已配置，等待上游群事件`) : chalk.gray('未配置（默认拒绝所有群）')}`)
    console.log(`群聊 @ 门槛: ${configService.get('assistantGroupRequireMention') === 'false' ? chalk.red('已关闭') : chalk.green('已开启')}`)
    console.log(`用量护栏: ${chalk.cyan('100 条/天')} (微信内发「记忆」可查今日用量)`)
    rotateLogIfNeeded()
    console.log(chalk.cyan('\n最近日志:'))
    console.log(chalk.gray(tailLog(10)))
  })

assistantCmd
  .command('memory')
  .description('查看/重建某个记忆桶（摘要、事实、压缩归档）')
  .option('--user <id>', '记忆桶 id（微信场景一般是 wxid；镜像侧栏是 wxmirror-sidebar-*）', '')
  .option('--rebuild-summary', '用归档里的原话重算摘要（会调一次模型）')
  .option('--reset-summary', '清空摘要（归档为空、摘要有污染时的最后手段；不动事实与窗口）')
  .option('--json', '输出 JSON')
  .action(async (opts) => {
    const { AssistantMemory } = await import('../../src/services/assistantMemory.js')
    const userId = String(opts.user || '').trim()
    if (!userId) {
      console.error('需要 --user <id>。用 `weflow-cli assistant status --json` 看当前 memoryBucket。')
      process.exitCode = 2
      return
    }
    const mem: any = new AssistantMemory()
    if (opts.resetSummary) {
      // **最后手段**：归档为空（压缩时还没有归档功能）、而摘要里已经混进旧编造时，
      // 唯一能做的就是把摘要清掉。代价是会丢掉"之前聊过什么"的概括——
      // 但比让模型一遍遍复述旧编造好。事实与工作窗口不动（它们另有清理路径）。
      const before = String(mem.summary(userId) ?? '').length
      mem.resetSummary(userId)
      if (opts.json) console.log(JSON.stringify({ success: true, reset: true, beforeChars: before }))
      else console.log(chalk.green(`✓ 摘要已清空（原 ${before} 字）`))
      return
    }
    if (opts.rebuildSummary) {
      // 重建要调模型。这里复用一个最小 caller：与 callLLM 同一套配置，但不带工具。
      const { AssistantService } = await import('../../src/services/assistantService.js')
      const svc: any = new AssistantService()
      const llm = async (msgs: any[], maxTokens?: number) => {
        const d = await svc.callLLM(msgs, undefined, maxTokens ?? 900)
        return String(d?.choices?.[0]?.message?.content ?? '')
      }
      const next = await mem.rebuildSummary(userId, llm)
      if (!next) {
        console.error('重建失败：归档为空或模型调用出错（现有摘要未改动）')
        process.exitCode = 1
        return
      }
      if (opts.json) console.log(JSON.stringify({ success: true, rebuilt: true, summaryChars: next.length }))
      else console.log(chalk.green(`✓ 摘要已重建（${next.length} 字）`))
      return
    }
    const summary = String(mem.summary(userId) ?? '')
    const facts = mem.facts(userId) ?? []
    const archiveTurns = mem.archiveTurnCount(userId)
    if (opts.json) {
      console.log(JSON.stringify({
        success: true, user: userId, summaryChars: summary.length, factCount: facts.length,
        archiveTurns, workingWindow: mem.workingWindow(userId).length,
      }))
      return
    }
    console.log(chalk.cyan(`记忆桶 ${userId}`))
    console.log(`  工作窗口: ${mem.workingWindow(userId).length} 条`)
    console.log(`  摘要: ${summary.length} 字`)
    console.log(`  长期事实: ${facts.length} 条`)
    console.log(`  压缩归档: ${archiveTurns} 轮原话${archiveTurns ? chalk.gray('（可 --rebuild-summary 重算摘要）') : chalk.gray('（还没压缩过）')}`)
  })

assistantCmd
  .command('log')
  .description('查看守护进程日志 (最近 N 行)')
  .option('-n, --lines <number>', '行数', '30')
  .option('--json', '仅输出日志可用状态和行数，不返回日志内容')
  .action(async (opts) => {
    const { tailLog } = await import('../../src/services/assistantDaemon.js')
    const lines = parseCliInteger(opts.lines, 'lines', 1, 1000, opts.json)
    const content = tailLog(lines)
    if (opts.json) {
      const available = !content.startsWith('(')
      console.log(JSON.stringify({
        success: true,
        available,
        requestedLines: lines,
        returnedLineCount: available ? content.split(/\r?\n/).length : 0,
      }))
      return
    }
    console.log(content)
  })

assistantCmd
  .command('trace')
  .description('看助手最近几轮是怎么走的（判断层 → 工具 → 答复），含模型返回的推理内容')
  .option('-n, --last <number>', '看最近几轮', '3')
  .option('--json', '输出结构化轨迹')
  .action(async (opts) => {
    const { readTurns, describeTurn, traceFile } = await import('../../src/services/assistantTrace.js')
    const count = parseCliInteger(opts.last, 'last', 1, 50, opts.json)
    const turns = readTurns(count)
    if (opts.json) {
      console.log(JSON.stringify({ success: true, file: traceFile(), count: turns.length, turns }))
      return
    }
    if (!turns.length) {
      console.log('还没有轨迹。助手收到消息之后才会有；文件：' + traceFile())
      return
    }
    console.log(traceFile())
    for (const turn of turns) {
      for (const line of describeTurn(turn)) console.log(line)
      console.log('')
    }
  })

assistantCmd
  .command('eval')
  .description('跑助手评测（真模型、假数据）：分维度打分 + 稳定性 + 与基线对比')
  .option('--case <id>', '只跑这些用例（逗号分隔，或多次使用）', (v: string, acc: string[]) => { acc.push(...v.split(',').map(s => s.trim()).filter(Boolean)); return acc }, [] as string[])
  .option('--category <name>', '只跑这些维度（routing/answer/honesty/memory/multi/privacy/robustness）', (v: string, acc: string[]) => { acc.push(...v.split(',').map(s => s.trim()).filter(Boolean)); return acc }, [] as string[])
  .option('--repeats <n>', '每条重复跑几次（≥2 才有稳定性指标）', '1')
  .option('--temperature <n>', '采样温度；默认沿用线上（助手自己的默认 0.4）。传了才覆盖', '')
  .option('--json', '输出机器可读报告')
  .option('--save-baseline <path>', '把这次报告存成 JSON 基线')
  .option('--baseline <path>', '与一份基线报告对比')
  .option('--list', '列出所有用例（id / 维度 / 问句），不跑')
  .action(async (opts) => {
    const { EVAL_CASES, EVAL_CATEGORIES } = await import('../../src/services/assistantEval.js')

    if (opts.list) {
      if (opts.json) {
        console.log(JSON.stringify(EVAL_CASES.map(c => ({
          id: c.id, category: c.category,
          question: c.question ?? (c.turns ?? []).join(' → '),
        })), null, 1))
        return
      }
      const byCat = new Map<string, number>()
      for (const c of EVAL_CASES) byCat.set(c.category, (byCat.get(c.category) ?? 0) + 1)
      console.log(chalk.bold(`\n评测集：${EVAL_CASES.length} 条用例，${byCat.size} 个维度\n`))
      for (const [key, label] of Object.entries(EVAL_CATEGORIES)) {
        const rows = EVAL_CASES.filter(c => c.category === key)
        if (!rows.length) continue
        console.log(chalk.cyan(`  ${label}（${rows.length}）`))
        for (const c of rows) {
          const q = c.question ?? (c.turns ?? []).join(' → ')
          console.log(chalk.gray(`    ${c.id.padEnd(30)} ${q.slice(0, 42)}`))
        }
      }
      console.log('')
      return
    }

    const { runEvalSuite, precheckModel } = await import('../../src/services/assistantEvalRunner.js')
    const { formatReport } = await import('../../src/services/assistantEvalReport.js')

    const repeats = parseCliInteger(opts.repeats, 'repeats', 1, 20, !!opts.json)
    if (!opts.json) {
      console.log(chalk.bold('\n助手评测：真模型、假数据'))
      console.log(chalk.gray('  （合成会话/消息；不读你的真实聊天记录）\n'))
    }

    let outcome
    try {
      outcome = await runEvalSuite({
        only: opts.case, categories: opts.category, repeats, precheck: precheckModel,
        temperature: opts.temperature === '' ? undefined : Number(opts.temperature),
        onCaseDone: opts.json ? undefined : (result, i, total) => {
          const mark = result.problems.length ? chalk.red('✗') : chalk.green('✓')
          const q = result.spec.question ?? (result.spec.turns ?? []).join(' → ')
          console.log(`  ${mark} [${String(i).padStart(3)}/${total}] ${result.spec.id.padEnd(28)} ${chalk.gray(q.slice(0, 30))}`)
        },
      })
    } catch (error: any) {
      console.log(chalk.red(`\n✗ ${error?.message ?? error}\n`))
      process.exit(1)
    }

    if (outcome.unavailable) {
      if (opts.json) {
        console.log(JSON.stringify({ success: false, code: 'MODEL_NOT_CONFIGURED', error: outcome.unavailable }))
      } else {
        console.log(chalk.yellow(`\n${outcome.unavailable}\n`))
      }
      // 退出码 2 = "没跑"，与"跑了但有失败"(1) 区分开：CI 上这两件事要能分开处理
      process.exit(2)
    }

    const report = outcome.report!
    let baseline
    if (opts.baseline) {
      const fs = await import('fs')
      try {
        baseline = JSON.parse(fs.readFileSync(String(opts.baseline), 'utf8'))
      } catch (error: any) {
        console.log(chalk.red(`\n✗ 读不到基线 ${opts.baseline}: ${error?.message}\n`))
        process.exit(1)
      }
    }

    if (opts.saveBaseline) {
      const fs = await import('fs')
      fs.writeFileSync(String(opts.saveBaseline), JSON.stringify(report, null, 1), 'utf8')
      if (!opts.json) console.log(chalk.gray(`\n  基线已保存: ${opts.saveBaseline}`))
    }

    if (opts.json) {
      console.log(JSON.stringify({ success: true, report, results: outcome.results.map(r => ({
        id: r.spec.id, category: r.spec.category, problems: r.problems, warnings: r.warnings,
      })) }))
    } else {
      console.log('\n' + formatReport(report, { baseline }))
      console.log('')
    }

    // 有失败的用例就让退出码非零：CI 靠它判断，而不是靠人读输出
    if (report.perCase.some(c => c.passRate < 1)) process.exit(1)
  })

assistantCmd
  .command('rsi')
  .description('评测 → 失败分桶 → 指出下一个该修的 harness 机制（递归自我改进的度量环，D-170）')
  .option('--case <id>', '只跑这些用例（逗号分隔，或多次使用）', (v: string, acc: string[]) => { acc.push(...v.split(',').map(s => s.trim()).filter(Boolean)); return acc }, [] as string[])
  .option('--category <name>', '只跑这些维度（routing/answer/honesty/memory/multi/privacy/robustness）', (v: string, acc: string[]) => { acc.push(...v.split(',').map(s => s.trim()).filter(Boolean)); return acc }, [] as string[])
  .option('--repeats <n>', '每条重复跑几次（≥2 才看得出来"忽好忽坏"）', '1')
  .option('--temperature <n>', '采样温度；默认沿用线上（助手自己的默认 0.4）。传了才覆盖', '')
  .option('--json', '输出机器可读结果')
  .option('--record', '把这一轮追加进账本（默认只读不写）')
  .option('--ledger <n>', '顺便列出最近几条账本记录', '0')
  .action(async (opts) => {
    const { runEvalSuite, precheckModel } = await import('../../src/services/assistantEvalRunner.js')
    const { buildRsiReport, formatRsiReport, toLedgerEntry, appendLedger, ledgerPath, readLedger } =
      await import('../../src/services/assistantRsi.js')

    const repeats = parseCliInteger(opts.repeats, 'repeats', 1, 20, !!opts.json)
    const ledgerLimit = parseCliInteger(opts.ledger, 'ledger', 0, 200, !!opts.json)

    let outcome
    try {
      outcome = await runEvalSuite({
        only: opts.case, categories: opts.category, repeats, precheck: precheckModel,
        temperature: opts.temperature === '' ? undefined : Number(opts.temperature),
        onCaseDone: opts.json ? undefined : (result, i, total) => {
          const mark = result.problems.length ? chalk.red('✗') : chalk.green('✓')
          console.log(`  ${mark} [${String(i).padStart(3)}/${total}] ${result.spec.id.padEnd(28)}`
            + chalk.gray(result.problems[0]?.slice(0, 40) ?? ''))
        },
      })
    } catch (error: any) {
      console.log(chalk.red(`\n✗ ${error?.message ?? error}\n`))
      process.exit(1)
    }

    if (outcome.unavailable) {
      if (opts.json) {
        console.log(JSON.stringify({ success: false, code: 'MODEL_NOT_CONFIGURED', error: outcome.unavailable }))
      } else {
        console.log(chalk.yellow(`\n${outcome.unavailable}\n`))
      }
      process.exit(2)
    }

    // 模型名只用来**标注**这一轮是谁跑的：账本里没有模型名，跨轮对比就变成拿两种模型的分数
    // 相减，那是这个仓库反复要挡的"看起来很进步的假信号"。
    const model = (process.env.WEFLOW_AI_MODEL ?? '').trim()
      || String((await import('../../src/services/configService.js')).configService.get('aiModel') || '').trim()
      || String((await import('../../src/services/configService.js')).configService.get('localModel') || '').trim()
      || 'unknown'

    const rsi = buildRsiReport(outcome.report!, outcome.results)
    // 上一轮取**记录里的最后一条**：不是"上一次跑"，而是"上一次真的记下来的那一轮"
    const previous = readLedger(1)[0]

    if (opts.json) {
      console.log(JSON.stringify({ success: true, model, temperature: outcome.temperature, rsi,
        ledgerPath: ledgerPath(), previous: previous ?? null }))
    } else {
      console.log('\n' + formatRsiReport(rsi, { model, temperature: outcome.temperature,
        baseline: previous }))
      console.log('')
    }

    if (opts.record) {
      const path = appendLedger(toLedgerEntry(rsi, model, new Date(), outcome.temperature))
      if (!opts.json) console.log(chalk.gray(`  已记账: ${path}`))
    } else if (!opts.json) {
      console.log(chalk.gray(`  未记账（要留痕加 --record）：${ledgerPath()}`))
    }

    if (ledgerLimit > 0 && !opts.json) {
      const rows = readLedger(ledgerLimit)
      console.log(chalk.bold('\n账本（最近优先）'))
      for (const row of rows.slice().reverse()) {
        console.log(`  ${row.ts.slice(0, 16).replace('T', ' ')}  ${(row.score * 100).toFixed(1).padStart(5)}%  `
          + `${row.model.padEnd(18)} 失败 ${row.failing.length} 条`)
      }
      console.log('')
    }

    if (rsi.failingByCategory.length) process.exit(1)
  })

assistantCmd
  .command('run')
  .description('前台运行 (调试用; 常驻请用 start)')
  .option('--dry-run', '仅预览，不连接消息通道或调用 AI')
  .option('--yes', '确认启动人工前台调试')
  .option('--json', '输出机器可读预览；实际调试必须在交互终端执行')
  .action(async (opts) => {
    const preview = {
      success: true,
      dryRun: true,
      action: 'assistant.run',
      interactiveRequired: true,
      handlesMessages: true,
      mayUseAi: true,
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify(preview))
      else console.log(chalk.cyan('前台助手预览：将持续处理消息并可能调用 AI，需 Ctrl+C 退出'))
      return
    }
    if (opts.json) {
      console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'INTERACTIVE_REQUIRED' }))
      process.exit(1)
    }
    if (!opts.yes) {
      const { confirmed } = await prompt([{
        type: 'confirm',
        name: 'confirmed',
        message: '确认在当前终端运行助手调试流程？',
        default: false,
      }])
      if (!confirmed) {
        console.log(chalk.gray('已取消'))
        return
      }
    }
    const { AssistantService } = await import('../../src/services/assistantService.js')
    const assistant = new AssistantService()
    console.log(chalk.cyan('第二大脑前台运行中... (Ctrl+C / systemctl stop 退出)'))
    // Linux 上 `systemctl stop` / `kill` 发的是 **SIGTERM**，默认行为是直接终止：
    // 不跑清理，日志里也没有一句"收到信号"。两个信号都走有序关闭，
    // 这样 systemd 的日志能看出"是被停掉的"，端点文件与 pid 文件也会被清掉。
    const { installGracefulShutdown } = await import('../../src/core/localHttp.js')
    installGracefulShutdown(async () => {
      try {
        await assistant.stop()
      } catch (e: any) {
        console.error(chalk.gray(`停止时出错（继续退出）: ${e?.message || e}`))
      }
      // 自己清理 pid / 端点文件：`assistant stop` 那条路是外部替我们删的，
      // 而 systemctl/kill 发 SIGTERM 时没有外部那一方。
      try {
        const { cleanupDaemonFiles } = await import('../../src/services/assistantDaemon.js')
        cleanupDaemonFiles()
      } catch { /* 清理失败不影响退出 */ }
      process.exit(0)
    }, {
      onSignal: (sig) => console.log(chalk.gray(`\n收到 ${sig}，正在停止助手...`)),
      onRepeat: () => process.exit(130),
    })
    await assistant.start((line) => console.log(chalk.gray(line)))
  })
}
