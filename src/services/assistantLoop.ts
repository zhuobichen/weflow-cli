/**
 * 助手 ReAct 循环与工具调度层（WP4：从 assistantService.ts 拆出）。
 * 继承 AssistantContext；被 AssistantService 继承。
 */
/**
 * 第二大脑助手 — 持久化 Agent (主流框架标准架构)。
 *
 * 架构 (参考 LangGraph Agent Loop + Mem0 三层记忆):
 *   微信(iLink) ⇄ 常驻进程
 *     ├─ ReAct 循环: LLM 决策 → 本地工具执行 → 观察回填 → 直到产出回答
 *     ├─ 三层记忆: L1 工作窗口 / L2 滚动摘要 / L3 长期事实 (本地 JSON)
 *     └─ 隐私关卡: 工具结果脱敏后才出境到云端 LLM (本地引擎则完全不出境)
 */
import { WechatMessageService } from './wechatMessageService.js'
import { sanitizeForModel, countLoneSurrogates } from '../utils/sanitizeForModel.js'
import { decideRoute, routeHint, MIN_NEEDS_TOOL, type FastRouteMode, type RouteCapability } from './assistantRouter.js'
import { decideMultiTools } from './assistantJevMulti.js'
import { routeByIntent, routeWithArgs, routeParts, isFollowUp, type IntentHit }
  from './assistantIntent.js'
import { pushbackFor, emptyTalkPushback, asksBackData, toolFailureNudge, toolSuccessNudge, isEmptyToolResult, guardsEnabled,
         stateClaimPushback, impossibleOfferPushback,
         timeWindowWithoutLookup, stripImpossibleOffers, destructiveFollowUpPushback,
         stripOffersAfterDestructive, reversedPrivacyPushback, crossPeriodClaimPushback,
         unfulfilledJevSuggestionPushback, fabricatedAfterNotFound }
  from './assistantGuard.js'
import { hasConcreteLocalClaim } from './assistantAttribution.js'
import { selectFactsForInjection, frameLocalData } from './assistantMemory.js'
import { configService } from './configService.js'
import { AssistantMemory, explicitRememberIntent, type ChatTurn } from './assistantMemory.js'
import { privacyGate } from './assistantPrivacy.js'
import { coerceToolArgs } from './assistantToolArgs.js'
import { resolveEngineConfig, fetchWithRetry, usageFromEnvelope, auditUsage } from './assistantEngine.js'
import { unattributedFactsPushback, capabilityGapPushback, estimateWithoutSource,
         argErrorAsAbsentPushback, fabricatedTimestampPushback } from './assistantAttribution.js'
import { TOOL_DEFS, unavailableCapabilities, unavailableToolReason,
         executeTool } from './assistantTools.js'
import { entryPolicy, toolsForEntry } from './assistantOrchestration.js'
import type { AttachedImage, ToolContext } from './assistantTools.js'
import { producedContent } from './assistantTools.js'
import { recordTurn, describeForChat, summarizeArgs, clipReasoning } from './assistantTrace.js'
import { appendTurn as appendTranscriptTurn } from './assistantTranscript.js'
import { reconcileFacts } from './assistantReconcile.js'
import type { StopReason, TurnTrace } from './assistantTrace.js'
import { appendLog } from './assistantDaemon.js'
import type { Message, WechatInboundMessage } from '../types.js'
import { buildEvidenceReviewInput } from './evidenceService.js'
import { scanSkills, skillCatalogueLines } from './assistantSkills.js'
import { assistantScenes, parseSceneCommand, renderScene, type Scene } from './assistantScenes.js'
import { evaluateAssistantAccess } from './assistantRouting.js'
import { nowLine } from '../utils/dateRange.js'
import { resolvePanelUserId, PANEL_FALLBACK_BUCKET } from '../panel/userId.js'
import { startPanelServer, type PanelServer } from '../panel/server.js'
import { clearEndpoint } from '../panel/endpoint.js'
import {
  settleTurnEnd, failedCorrection, SAFE_TURN_FAILED, UserFacingError, type TurnEnd,
} from './assistantTurn.js'
import { receiptForTrace, type Receipt } from './assistantReceipts.js'

import { AssistantContext, MAX_TOOL_ROUNDS, ReactOutcome, RETRIEVAL_TOOLS, ApiMessage, toApiMessages } from './assistantContext.js'

/** 循环/路由层：ReAct 主循环、工具调用、Jev 与快速路由。 */
export class AssistantLoop extends AssistantContext {
  protected async runReactLoop(userId: string, messages: ApiMessage[],
                             trace: TurnTrace): Promise<{ reply: string; toolCalls: number; outcome: ReactOutcome }> {
    let reply = ''
    let toolCalls = 0
    let jevForced = false   // 本轮是否发生过 Jev 强制回炉（进轨迹用）
    let jevRetries = 0      // 已经回炉几次（诊断用：连续零工具时能看到它在反复顶）
    let answered = false    // 模型是否真的给出了不带工具调用的答复（break 才置 true）
    let emptyReply = false  // 模型返回了空内容（先判定，再进占位文案，Harness A–F）
    let forceToolNext = ''     // 上轮被 Jev 回炉 → 本轮精确指定这个工具（D-212）；空=不强制
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      // 只摆这台机器**跑得了**的工具：摆了跑不了的，模型会去试、拿一个错回来
      // 工具面由入口策略统一决定（cli/panel/wechat 同一套可用工具过滤；见 assistantOrchestration）
      const toolDefs = toolsForEntry('panel')
      // D-214：Jev 建议的工具可能不在这台机器的工具表里（没配置/被排除），
      // 直接 tool_choice 指定它会让 API 400（实测对抗压测撞到）。不在就退回 'required'。
      const canName = forceToolNext && toolDefs.some((d: any) => d.function?.name === forceToolNext)
      // 默认 auto：实测默认 required 会让 qwen-flash 疯狂调工具却不会收尾，
      // 6 轮全耗在"查了但没答"→ 撞上限弃权，真实案例反而 10/10→6/10（D-215 回退）。
      // answer_directly 工具保留，供"有 Jev 建议但模型该直接答"的场景用。
      const choice: 'auto' | 'required' | { type: 'function'; function: { name: string } } = forceToolNext
        ? (canName ? { type: 'function', function: { name: forceToolNext } } : 'required')
        : 'auto'
      const data = await this.callLLM(messages, toolDefs, 800, choice)
      forceToolNext = ''
      const msg = data.choices?.[0]?.message
      if (!msg) throw new Error('LLM 返回为空')
      trace.rounds += 1
      // 模型这次真返回了推理内容的话，留一份（截断）。当前默认模型不返回，那就是空。
      if (this.lastReasoning) {
        trace.reasoningChars += this.lastReasoning.length
        if (!trace.reasoning) trace.reasoning = clipReasoning(this.lastReasoning)
      }

      if (msg.tool_calls?.length) {
        messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls })
        // **并行 tool_calls 的协议约束**（D-192）：OpenAI 兼容端点要求 assistant(tool_calls)
        // 后面**紧跟且连续** N 条 tool 消息，中间不能夹 system/user。工具失败提醒与取图
        // 这两类"附加消息"必须先攒着，等这一批 tool 消息全部 push 完再统一追加——
        // 否则长链条里一轮 6 个工具、其中几个失败时，序列变成
        // `assistant(6tc) tool system tool system ...`，服务端直接 400
        // "An assistant message with 'tool_calls' must be followed by tool messages"。
        const deferred: ApiMessage[] = []
        for (const tc of msg.tool_calls) {
          toolCalls++
          let args: Record<string, any> = {}
          try { args = JSON.parse(tc.function?.arguments || '{}') } catch { /* 参数容错 */ }
          await this.runToolCall(userId, messages, tc.id, tc.function?.name || '', args, trace, deferred)
        }
        messages.push(...deferred)
        continue
      }
      const rawContent = (msg.content || '').trim()
      reply = rawContent || '(空回复)'
      // Jev 建议了工具，但模型一轮工具都没调就想作答 —— 强制回炉（D-202）。
      // 用户的取舍：Jev 说要查就必须查，调多调少/调对调错以后再研究，但不能不查就下结论。
      // 这与守卫总开关无关（那个默认关）：这是 Jev 建议自带的硬约束，属于红线不是防御。
      //
      // **每轮都强制，不设"只回炉一次"**（D-209）：实测模型第一次被顶回去后，第二轮仍零工具，
      // 却答"已调用工具获取真实数据："+ 编造内容——原来的 jevForced 只挡一次就放过它了。
      // MAX_TOOL_ROUNDS 本身就是防无限循环的上限；6 轮都没调，撞上限返回"诚实弃权"而非编造。
      // 最后一轮也要回炉：continue 后循环耗尽 → answered=false → 走诚实弃权。
      // 原来 `round + 1 < MAX_TOOL_ROUNDS` 让第6轮直接 break，把编造答复当正常答复放出来（D-210）。
      // 只回炉 1 次：再多的强制会耗尽 MAX_TOOL_ROUNDS，把本来能答对的问题卡死（实测）。
      // 回炉后若模型仍零工具作答，交给 D-210 守卫判——它只在"声称查过"时顶回，
      // 诚实说"不知道"的答复直接放行。这样既防编造，又不误伤正常查询。
      if (toolCalls === 0 && this.turnJevSuggested.length && jevRetries < 1) {
        jevForced = true
        // 下一轮用 API 层精确指定 Jev 概率最高的工具，不再让模型在多工具里挑
        forceToolNext = this.turnJevTop || this.turnJevSuggested[0]
        reply = ''
        trace.steps.push({ kind: 'note', detail: `Jev 建议了工具但零调用 → 第 ${++jevRetries} 次强制回炉` })
        messages.push({ role: 'assistant', content: msg.content || '' })
        // 用 system 角色（不是 user）——这是运行时约束，不是用户在说话。
        // 给出**具体可执行指令**：模型偷懒往往不是不想查，是不知道该调哪个工具。
        messages.push({ role: 'system', content:
          `【强制要求】你刚才没有调用任何工具就作答了（往返 ${round + 1}）。`
          + `判断层认为这条消息需要查本机数据，建议工具：${this.turnJevSuggested.join('、')}。`
          + '现在**必须**在本次回复里调用其中至少一个工具（用 function_call），'
          + '然后基于工具返回的真实内容回答。**不要说"已调用工具"，除非你真的调用了**；'
          + '调错可以再调，但不调就下结论会被判为编造。' })
        continue
      }
      trace.steps.push({ kind: 'note', detail: `第 ${round + 1} 轮往返后给出答复` })
      answered = true
      emptyReply = !rawContent
      break
    }
    // D-210：撞上限的判断不能用 `!reply`——Jev 回炉时 reply 被清空后，
    // 模型下一轮又答了具体文字（哪怕是编造），reply 非空但循环其实已经耗尽。
    if (!answered) {
      // **撞上限时给一句"诚实的弃权"，而不是干巴巴的错误提示**（2026-11-24）。
      //
      // 原来这里是一句固定文案「(这轮处理太复杂了, 换个问法试试?)」——它的问题不是
      // 措辞难听，而是**信息量为零**：用户不知道我刚才查到了什么、卡在哪。
      //
      // 我们手上其实有材料：`turnToolText` 里是这一轮**所有工具返回的原文**。
      // 用它拼一句"我查到了这些，但没整理完"——**不新增任何 LLM 调用**，
      // 也让用户拿到已经查到的部分，而不是白等一轮。
      //
      // 这**不违反**「rounds-exhausted 不跑守卫」那条纪律：它不是编造，是把已有的
      // 工具输出**原样摘出来**；`outcome` 仍然是 `'rounds-exhausted'`。
      const clues = this.turnToolText
        .flatMap((t) => String(t).split('\n'))
        .map((l) => l.trim())
        .filter((l) => l && !/^\(/.test(l) && !/^（/.test(l))   // 跳过"错/空"那类括号行
        .slice(0, 4)
      reply = clues.length
        ? `这轮我查到了这些，但没能在限定步数内整理完：\n`
          + clues.map((l) => `· ${l.slice(0, 80)}`).join('\n')
          + '\n\n如果要更完整的结论，可以让我就其中一条继续查。'
        : '(这轮没能在限定步数内完成，换个问法或者把问题缩小一点试试？)'
      // 别把它记成"答完了"：这是撞上限，不是回答
      trace.stop = 'rounds-exhausted'
    }
    // **`outcome` 把"跑完了"和"答完了"拆开**（2026-11-24，借 pi 的
    // `agent_end` ≠ `agent_before_settle` 那条纪律，ext2.md:665）。
    //
    // 原来 `return { reply, toolCalls }` 一个返回值同时表达两件事：
    //   ① 这一轮跑完了（模型给了最终答复，或者用完了轮次）
    //   ② 这一轮答完了（`reply` 是模型真的说出口的话）
    // 95% 的情况下两者是同一件事，所以写在一起看着天经地义——但它们不是：
    // 撞上限时 `reply` 是上面那句**占位文案**，不是模型说的话，却和真答复走同一条路
    // 进了 `handleMessage` 的守卫段。守卫要判断"这句话是不是编造"，前提是"这句话是
    // 模型生成的"；撞上限时它不成立。今天没炸，只是因为占位文案里恰好没有承诺词——
    // 而那句文案是可以改的，改一个词就会去"修"一句没人说过的话。
    //
    // **特意不是 `ok: boolean`**：布尔值会被写成 `if (ok) … else …` 两条支路，而
    // "撞上限"和"LLM 报错"的处理不同（前者还有一份半成品答复），合成一个布尔会在
    // 下次改动时丢信息。用可判别联合，加状态时编译器会指着所有 switch 让你改。
    const outcome: ReactOutcome = trace.stop === 'rounds-exhausted'
      ? 'rounds-exhausted' : emptyReply ? 'empty' : 'answered'
    return { reply, toolCalls, outcome }
  }

  /** 执行一次工具调用：脱敏、审计、把结果塞回对话。
   *
   *  快路径与 ReAct 循环**共用这一份**：D-035 里那条不可回归的安全属性是「没有审计行就不得
   *  派发工具」，两条路各写一遍，早晚有一条会漏。
   */
  protected async runToolCall(userId: string, messages: ApiMessage[], callId: string,
                            name: string, args: Record<string, any>,
                            trace: TurnTrace, deferred: ApiMessage[] = []): Promise<void> {
    const callKey = `${name}:${JSON.stringify(args ?? {})}`
    if (this.turnCalls.has(callKey)) {
      // 同样的参数再来一次不会得到新东西。**顶回去说清楚**，而不是默默重跑一遍——
      // 实测模型会连着调三次 list_sessions，既慢又把它自己的上下文刷满。
      this.turnReceipts.push({ kind: 'skipped', tool: name, scope: 0 })
      trace.steps.push({ kind: 'note', detail: `重复调用 ${name}（参数相同）→ 跳过` })
      messages.push({ role: 'tool', tool_call_id: callId,
        content: `(这一步与前面某次调用完全相同，结果不会变。结果已经在上面的对话里，`
          + `直接用它回答，不要再重复调用同一个工具。)` })
      return
    }
    this.turnCalls.add(callKey)
    // 本轮的显式记忆已经在进模型之前就落盘了（见 `explicitRememberIntent`）。
    // 这时 `save_memory` 再写一次只会造出**两条近义事实**（用户原话一条、模型改写一条），
    // 而记忆是按条数占预算、按条数注入提示的，重复条目会挤掉真正有用的那条。
    // 这里不执行、但把话说清楚：模型看到的是"已经记下了"，不是"工具坏了"。
    if (name === 'save_memory' && this.turnExplicitFact) {
      this.turnReceipts.push({ kind: 'skipped', tool: name, scope: 0 })
      trace.steps.push({ kind: 'note', detail: 'save_memory 跳过：本轮已按「记住：…」直接落盘' })
      messages.push({ role: 'tool', tool_call_id: callId,
        content: `（这句已经写进长期记忆了：「${this.turnExplicitFact}」。不用再写一次。）` })
      return
    }
    // 「这一轮已经拿到知识库内容、用户又没提日报，却还去查日报」——跳过，不执行（D-175）。
    //
    // 实测（qwen-flash，4 次里 1 次）：追问「展开讲讲它」时它先查了知识库，接着又去翻当天日报。
    // 日报只覆盖最近几天，与那个主题毫无关系，于是答复跑题、还多花一次调用。系统提示里早就写着
    // 「明知查不到还去查，用户等的时间是白等的」，但那是概率的；**这道闸门只在两个条件同时成立时
    // 触发**（本轮知识库有产出 + 用户话里没有日报/公众号这类词），所以它不会拦住真的想看日报的人。
    if (name === 'get_daily_report' && guardsEnabled() && this.turnKnowledgeHit
        && !/(日报|公众号|推文|推送|订阅号)/.test(this.turnText)) {
      this.turnReceipts.push({ kind: 'skipped', tool: name, scope: 0 })
      trace.steps.push({ kind: 'note', detail: 'get_daily_report 跳过：本轮已有知识库内容，用户没提日报' })
      messages.push({ role: 'tool', tool_call_id: callId,
        content: '（跳过：这一轮已经从知识库拿到内容，用户也没有提到日报/公众号。'
          + '日报只覆盖最近几天，这次调用帮不上忙，还会让答复跑题。直接用上面查到的内容回答。）' })
      return
    }
    const priv = this.privilegeFor(userId)
    const callReceipts: Receipt[] = []
    const ctx: ToolContext = { userId, memory: this.memory,
      privilegeLevel: priv.level, cwd: process.cwd(),
      receipts: callReceipts, userText: this.turnText, turnState: this.turnState,
    } as ToolContext & { _privilege?: any }
    // 同一个可变容器传给工具：escalate 改它 → 下一轮 handleMessage 的 ctx 拿到新 level
    ;(ctx as any)._privilege = priv
    if (this.turnInboundImages.length) ctx.inboundImages = this.turnInboundImages
    // **按 schema 抹平参数类型**（2026-11-24，借 pi 的宽松强转，D-178）。
    //
    // 为什么在 `executeTool` 之前而不是在各个工具里：`args.confirm !== true` 这种严格比较
    // 遇到字符串 `"true"` 会**静默**判成"没确认"，`args.with_text === true` 遇到 `"true"`
    // 会判成 false——两处都是"出错了却没有任何提示"，比报错难查得多。
    // 在每个工具里各写一遍强转，早晚漏一处；在这一层做，只做一次。
    //
    // 它**不负责"帮模型改对"**：只抹平同一个值的不同 JSON 写法（`"true"`→`true`、
    // `"20"`→`20`、单值→`[]`、可选 `null`→丢掉）。转不动的原样留着，
    // 让工具自己报 `(参数错误: …)`——那比"我猜你是想要 0"清楚。
    const coerced = coerceToolArgs(name, args)
    const raw = await executeTool(name, coerced, ctx)
    // 工具没有显式留回执（未迁移的旧工具/参数错误/异常）：记 unclassified，不能当成成功或未命中。
    if (!callReceipts.length) callReceipts.push({ kind: 'unclassified', tool: name, scope: 0 })
    this.turnReceipts.push(...callReceipts)
    const primaryReceipt = callReceipts.find(r => r.kind === 'write') ?? callReceipts[0]
    this.turnToolNames.add(name)
    trace.toolCalls += 1
    trace.steps.push({
      kind: 'tool', name, args: summarizeArgs(args), bytes: raw.length,
      produced: producedContent(raw),
      ...(primaryReceipt ? { receipt: receiptForTrace(primaryReceipt) } : {}),
    })
    const { safe, redactions } = privacyGate.redact(raw)
    privacyGate.audit(`TOOL:${name}`, raw.length, redactions ? `redacted=${redactions}` : '')
    messages.push({ role: 'tool', tool_call_id: callId, content: safe })
    // 收一份"这一轮查到过什么"：守卫要靠它判断答复有没有用上刚查到的内容（D-174）。
    // 只收**有产出**的、截断后的正文；失败的括号消息另有 `toolFailureNudge` 那条路。
    if (!isEmptyToolResult(raw) && this.turnToolText.length < 6) {
      this.turnToolText.push(safe.slice(0, 2000))
    }
    // 记下"上一轮用过的检索"，供追问接续（D-175）。只收幂等的读类检索
    if (RETRIEVAL_TOOLS.has(name) && !isEmptyToolResult(raw)) {
      this.lastRetrieval.set(userId, { tool: name, args: { ...args } })
    }
    // 记下"上一轮查过谁"，供代词收尾句接续（D-175）。只在真的取到东西时记：
    // 查不到的失败不该被当成"他指的是这个人"。
    if (name === 'get_messages' && !isEmptyToolResult(raw)) {
      const contact = String(args.contact ?? '').trim()
      if (contact) this.lastContact.set(userId, contact)
    }
    // 本轮从知识库拿到过内容：反跑题闸门要靠它判断（见 get_daily_report 那一段）
    if (name === 'search_knowledge' && !isEmptyToolResult(raw)) this.turnKnowledgeHit = true
    // 工具这一步**没拿出内容**时紧跟着提醒一句（D-169）。不另开一轮：这条 system 消息与
    // 工具结果在同一批里进对话，模型下一轮自然看得到。小模型常把括号里那句错误当没看见，
    // 继续按自己的假设往下写——这一句是把"这一步失败了"翻译成它能接住的指令。
    if (guardsEnabled() && isEmptyToolResult(raw)) {
      deferred.push({ role: 'system', content: toolFailureNudge(name, raw) })
    }
    // D-216：工具拿到内容后提醒"够了就答"。不挂守卫开关——这是无 Jev 时帮小模型收尾的
    // 基础能力，不是防御；实测没有它时模型会一直查到撞上限（"查到了这些但没整理完"）。
    if (!isEmptyToolResult(raw) && safe.length > 60) {
      deferred.push({ role: 'system', content: toolSuccessNudge(name, safe.length) })
    }

    // 工具取来的图片作为**紧随其后的一条 user 消息**附上：`tool` 消息的 content 只能是
    // 字符串（OpenAI 的形状），塞不进多模态数组。图片本身不过 redact（它不是文本），
    // 出不出境由 `toApiMessages` 按隐私模式判定——那是唯一一道门。
    if (ctx.pendingImages?.length) {
      const n = ctx.pendingImages.length
      deferred.push({
        role: 'user',
        content: `（这是你刚取来的图片${n > 1 ? `，共 ${n} 张` : ''}）`,
        images: ctx.pendingImages,
      })
    }
  }

  /** 词法快路径开关。**默认 on**：它不进模型、不花钱，而且误命中是可恢复的（见下）。
   *
   *  `WEFLOW_LEXICON_ROUTE` 优先于配置，与 `engineConfig()` 读 AI 设置同一个口径：
   *  **临时换行为不该改用户的持久配置**。这一条是为了 A/B——"这台机制到底有没有用"只能靠
   *  同一时间窗、同一个模型、只差这一台的两次测量回答；靠改配置做对照，会把用户的助手一起改掉。
   */
  protected lexiconRouteMode(): FastRouteMode {
    const env = String(process.env.WEFLOW_LEXICON_ROUTE ?? '').trim().toLowerCase()
    const raw = (env || String(configService.get('assistantLexiconRoute') ?? '')).trim().toLowerCase()
    if (raw === 'off' || raw === 'log') return raw
    return 'on'
  }

  /**
   * 预派发一个能力：把它写成一条 assistant 的 tool_call，再走**同一条** `runToolCall`。
   *
   * 抽出来是因为现在有三条路要用它（判断层快路径、词法快路径，将来可能还有场景）。
   * 这个仓库付过学费的老毛病在这里格外贵：审计、脱敏、重复调用去重、图片回填都长在
   * `runToolCall` 里，绕开它自己拼一次就等于少一道门。
   *
   * 返回派发了个数（0 = 没派发，调用方照常回退到循环）。
   */
  protected async dispatchCapability(userId: string, capability: RouteCapability,
                                   messages: ApiMessage[], trace: TurnTrace): Promise<number> {
    // 预派发是**直接派发**的（不经工具表），所以这里要自己过同一道判据
    const blocked = unavailableToolReason(capability.tool)
    if (blocked) {
      trace.steps.push({ kind: 'route',
        detail: `想预派发 ${capability.tool}，但${blocked}；回退成循环` })
      return 0
    }
    const callId = `route-${capability.name}-${Date.now()}`
    messages.push({
      role: 'assistant',
      content: '',
      tool_calls: [{
        id: callId,
        type: 'function',
        function: {
          name: capability.tool,
          arguments: JSON.stringify(capability.args),
        },
      }],
    })
    // F（Harness A–F）：预派发也走同一套批次收尾——先收集失败提醒/取图等附加消息，
    // 等这一批 tool 消息写完后一次性追加；不能像以前那样用默认 `[]` 把提示丢掉。
    const deferred: ApiMessage[] = []
    await this.runToolCall(userId, messages, callId, capability.tool, capability.args, trace, deferred)
    messages.push(...deferred)
    return 1
  }

  /**
   * 词法快路径（D-168 / D-172）：用固定表把整句话对到"工具 + 参数"，**一次模型调用都不花**。
   *
   * 它服务的是**便宜的小模型**：两次往返里真正难的那次（从 31 个工具里挑一个、还要给参数）
   * 由确定性代码做掉，模型只需要把拿到的数据说成人话。命中之后**循环照跑**——预派发不结束
   * 这一轮，所以哪怕这条路挑错了，模型还能再调别的工具，最坏代价是白调一次。
   *
   * 两档：`routeByIntent`（固定参数，精度高）先，`routeWithArgs`（抽人名 + 时间词）后。
   */
  protected async maybeLexiconRoute(userId: string, text: string, messages: ApiMessage[],
                                  trace: TurnTrace): Promise<number> {
    const mode = this.lexiconRouteMode()
    if (mode === 'off') return 0

    // 一句话两件事：**分别路由、各派一次**（D-173）。一个工具答不完那种消息，
    // 旧做法是整条交回循环——而模型经常只顾一件。两件都能被高精度命中才拆，否则交回循环。
    const parts = routeParts(text)
    if (parts.length >= 2) {
      if (mode === 'log') {
        privacyGate.audit('LEXICON_WOULD', 0, parts.map(h => h.capability.name).join('+'))
        trace.steps.push({ kind: 'route',
          detail: `词法（只记，未派发）: 两件事 ${parts.map(h => h.capability.name).join(' + ')}` })
        return 0
      }
      let dispatched = 0
      for (const hit of parts) {
        const n = await this.dispatchCapability(userId, hit.capability, messages, trace)
        if (!n) continue
        dispatched += n
        appendLog(`[词法/两件事] ${hit.reason}`)
        privacyGate.audit('LEXICON_HIT', 0, `${hit.capability.name} ${hit.capability.tool}`)
        trace.steps.push({ kind: 'route', detail: `词法: ${hit.reason}` })
      }
      if (dispatched) {
        this.lastNeedsLocalData = 1
        return dispatched
      }
      return 0
    }

    const hit = routeByIntent(text) ?? routeWithArgs(text)
    if (!hit) {
      // 「查一下他的聊天记录」：**代词指代上一轮那个人**（D-175）。
      // 这句话里没有人名，词法表抽不出来；而"他"在上一轮刚被查过——harness 手里本来就有这个
      // 事实（`lastContact`），拿它去补参数比让模型猜可靠。实测模型在这种收尾句上会**一次工具
      // 都不调**就作答，于是"确认我到底回没回他"变成了一句没有依据的话。
      const pronounContact = /(他|她|对方)/.test(text) && /(聊天记录|消息|记录|说过)/.test(text)
        ? this.lastContact.get(userId) : null
      if (pronounContact) {
        const capability: RouteCapability = {
          name: 'messages_of_pronoun', tool: 'get_messages',
          args: { contact: pronounContact }, when: '',
        }
        if (mode === 'log') {
          privacyGate.audit('LEXICON_WOULD', 0, `${capability.name}:${pronounContact}`)
          trace.steps.push({ kind: 'route', detail: `词法（只记，未派发）: 代词接回「${pronounContact}」` })
          return 0
        }
        const n = await this.dispatchCapability(userId, capability, messages, trace)
        if (n) {
          this.lastNeedsLocalData = 1
          appendLog(`[词法/代词] 接回上一轮那个人：${pronounContact}`)
          privacyGate.audit('LEXICON_HIT', 0, `${capability.name} get_messages`)
          trace.steps.push({ kind: 'route', detail: `词法: 代词接回「${pronounContact}」` })
          return n
        }
      }
      // 追问（"展开讲讲它"）：把**上一轮用过的那条检索**接回来（D-175）。
      // 这类话里没有名词，词法表无从下手；实测模型在这时会换个话题重开（去查当天日报），
      // 而日报只覆盖最近几天，与上一轮那个概念毫无关系。用它自己上一轮用过的工具再接一次，
      // 比让它自由发挥可靠；而且这一步**不结束这一轮**，它仍可以改主意。
      if (isFollowUp(text)) {
        const last = this.lastRetrieval.get(userId)
        if (last) {
          const args = { ...last.args }
          // "展开"就是要看邻居，知识库那条给 depth=2（工具自己的参数语义）
          if (last.tool === 'search_knowledge') args.depth = 2
          const followUp: IntentHit = {
            capability: { name: `${last.tool}_follow_up`, tool: last.tool, args, when: '' },
            reason: `词法接续：追问接回上一轮的 ${last.tool}`,
          }
          if (mode === 'log') {
            privacyGate.audit('LEXICON_WOULD', 0, followUp.capability.name)
            trace.steps.push({ kind: 'route', detail: `词法（只记，未派发）: ${followUp.reason}` })
            return 0
          }
          const n = await this.dispatchCapability(userId, followUp.capability, messages, trace)
          if (n) {
            this.lastNeedsLocalData = 1
            appendLog(`[词法/接续] ${followUp.reason}`)
            privacyGate.audit('LEXICON_HIT', 0, `${followUp.capability.name} ${last.tool}`)
            trace.steps.push({ kind: 'route', detail: followUp.reason })
            return n
          }
        }
      }
      return 0
    }

    if (mode === 'log') {
      // 灰度：只记「本来会走哪条」，行为一个字不改
      privacyGate.audit('LEXICON_WOULD', 0, `${hit.capability.name} ${hit.reason}`)
      trace.steps.push({ kind: 'route', detail: `词法（只记，未派发）: ${hit.reason}` })
      return 0
    }

    const dispatched = await this.dispatchCapability(userId, hit.capability, messages, trace)
    if (!dispatched) return 0
    // 走过词法路径就当"这条消息要查本机数据"：这句话本来就是从"查什么"的表里来的
    this.lastNeedsLocalData = 1
    appendLog(`[词法] ${hit.reason}`)
    privacyGate.audit('LEXICON_HIT', 0, `${hit.capability.name} ${hit.capability.tool}`)
    trace.steps.push({ kind: 'route', detail: `词法: ${hit.reason}` })
    return dispatched
  }

  /** 快路径：先问一次「该查哪个能力」，把这一个工具执行掉，于是循环第一轮就看得到结果。
   *
   *  返回派发了几个工具（0 = 回退）。**任何不确定都回退**，而回退就是原样跑循环——不是
   *  「另一个更差的兜底」。`log` 模式下只算不派发，用来在真实流量上观察它本来会怎么走。
   */
  /** 取走本轮的路由提示（读一次就清空，避免泄漏到下一轮） */
  protected takeRouteHint(): string | undefined {
    const hint = this.routeHintText
    this.routeHintText = undefined
    return hint
  }

  protected async maybeFastRoute(userId: string, text: string, messages: ApiMessage[],
                               trace: TurnTrace): Promise<number> {
    const mode = this.fastRouteMode()
    if (mode === 'off') return 0

    let decision
    try {
      decision = await decideRoute(text, { runDecide: this.routeDecider })
    } catch (error: any) {
      appendLog(`[快路径] 路由异常，按原样回退: ${error?.message ?? error}`)
      trace.steps.push({ kind: 'route', detail: '判断层异常，直接走循环' })
      return 0
    }

    this.lastNeedsLocalData = decision.needsTool
    if (!decision.capability) {
      // 判断层要查数据、但快路径没得派发（要带参数的能力不在表里）：**先给模型一句话**，
      // 别让它第一轮凭印象答完再被守卫顶回去（那样多花一整轮 LLM）
      // 只有"要查数据但快路径没这能力"才提前提示。**拿不准 / 判断层不可用必须与基线逐字一致**
      // （`test/assistant-fastroute.test.ts` 钉着这条），所以按 `kind` 分支，不按概率猜。
      // 'log' 是"只记、行为一个字不改"的灰度档，那一档也不插。
      if (mode === 'on' && decision.kind === 'no-capability' && decision.needsTool >= MIN_NEEDS_TOOL) {
        this.routeHintText = routeHint(decision.needsTool)
      }
      appendLog(`[快路径] 回退: ${decision.reason}`)
      privacyGate.audit('FASTROUTE_SKIP', 0, decision.reason.slice(0, 120))
      trace.steps.push({ kind: 'route', detail: `判断层: ${decision.reason}` })
      return 0
    }

    if (mode === 'log') {
      // 灰度期：只记「本来会走哪条」，行为一个字不改
      appendLog(`[快路径/只记] ${decision.reason}`)
      privacyGate.audit('FASTROUTE_WOULD', 0, `${decision.capability.name} ${decision.model}`)
      trace.steps.push({ kind: 'route', detail: `判断层（只记，未派发）: ${decision.reason}` })
      return 0
    }
    trace.steps.push({ kind: 'route', detail: `判断层: ${decision.reason}` })
    const dispatched = await this.dispatchCapability(userId, decision.capability, messages, trace)
    if (dispatched) {
      appendLog(`[快路径] ${decision.reason}`)
      privacyGate.audit('FASTROUTE_HIT', 0, `${decision.capability.name} ${decision.model}`)
    }
    return dispatched
  }
}
