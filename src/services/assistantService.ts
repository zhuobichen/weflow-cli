/**
 * 第二大脑助手 — 持久化 Agent (主流框架标准架构)。
 *
 * 架构 (参考 LangGraph Agent Loop + Mem0 三层记忆):
 *   微信(iLink) ⇄ 常驻进程
 *     ├─ ReAct 循环: LLM 决策 → 本地工具执行 → 观察回填 → 直到产出回答
 *     ├─ 三层记忆: L1 工作窗口 / L2 滚动摘要 / L3 长期事实 (本地 JSON)
 *     └─ 隐私关卡: 工具结果脱敏后才出境到云端 LLM (本地引擎则完全不出境)
 *
 * WP4 拆分：上下文/类型在 assistantContext.ts，ReAct 循环与工具调度在 assistantLoop.ts；
 * 本文件保留通道生命周期与 handleMessage/runTurn 主流程，并 re-export 公共类型/函数。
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

import { AssistantLoop } from './assistantLoop.js'
import { AssistantContext, DAILY_LIMIT, TurnInput, inboundImageFiles, TurnOutcome, ApiMessage } from './assistantContext.js'

export * from './assistantContext.js'

/** 通道生命周期与单轮处理层。 */
export class AssistantService extends AssistantLoop {
  /**
   * 单条消息处理: 指令路由 → ReAct 循环 → 记忆更新。
   *
   * **外部只许经由 `enqueueTurn` 调用**（它保证串行）；直接调会被 `inFlight` 挡下——
   * 见那个字段的注释。
   */
  async handleMessage(userId: string, text: string, kind: string,
                      inboundImages: Array<{ filePath: string }> = [], sceneId?: string): Promise<string> {
    // 字符串外壳保留给旧调用者（评测、单测、直接调用）；结束原因交给 runTurn（经 lastTurnEnd）。
    const endBox: { end: TurnEnd } = { end: { kind: 'answer', text: '' } }
    const reply = await this.handleMessageWithEnd(userId, text, kind, inboundImages, sceneId, endBox)
    // 内置指令等提前返回的分支只给了文本：没有显式设置结束原因时按正常回答收口。
    if (endBox.end.kind === 'answer' && !endBox.end.text.trim()) {
      endBox.end = { kind: 'answer', text: reply }
    }
    this.lastTurnEnd = endBox.end
    return reply
  }

  /** 内部入口：返回带结束原因的回合结果；`handleMessage` 只取 reply。 */
  protected async handleMessageWithEnd(userId: string, text: string, kind: string,
                                     inboundImages: Array<{ filePath: string }> = [],
                                     sceneId?: string,
                                     inheritedEndBox?: { end: TurnEnd }): Promise<string> {
    if (this.inFlight) {
      throw new Error('handleMessage 重入：它依赖串行调用（记忆窗口、turnCalls 都是实例字段）')
    }
    this.inFlight = true
    const endBox: { end: TurnEnd } = inheritedEndBox ?? { end: { kind: 'answer', text: '' } }
    endBox.end = { kind: 'answer', text: '' }
    try {
      return await this.handleMessageInner(userId, text, kind, inboundImages, sceneId, endBox)
    } finally {
      this.inFlight = false
    }
  }

  protected async handleMessageInner(userId: string, text: string, kind: string,
                                   inboundImages: Array<{ filePath: string }> = [], sceneId?: string,
                                   endBox?: { end: TurnEnd }): Promise<string> {
    // kind==='image' 只有在**带着已落盘图片**时才是 D-128 那条新路；裸的图片消息
    // （runTurn 已经过滤掉的那种）走到这里仍按老规矩拒绝。
    if (kind !== 'text' && !(kind === 'image' && inboundImages.length)) {
      return '目前只支持文字消息哦'
    }

    let t = text.trim()
    // E（Harness A–F）：开始处理前从磁盘刷新这个用户的最新记忆（没有未保存修改时；另一处清空也跟随）。
    this.memory.refreshUser(userId)
    const explicitScene = sceneId === undefined ? null : assistantScenes.resolveExplicit(sceneId)
    if (explicitScene && !explicitScene.match) {
      throw new UserFacingError(explicitScene.why ?? `无法使用场景「${sceneId}」`)
    }
    // 每轮重置（空数组也覆盖）：上一轮的图片不能漏到这一轮的句柄空间里。
    this.turnInboundImages = inboundImages
    // 来信图片的句柄指路牌：**能看才摆**（strict 且非本地推理不摆——与 get_messages 的
    // `#N` 同一规则，不摆出一个工具必定会拒绝的东西）。文件本身挂在工具 ctx 上，
    // 这里只告诉模型"有图、看的话用哪个句柄"。
    if (inboundImages.length && (privacyGate.mode() !== 'strict' || privacyGate.isLocalInference())) {
      const handles = inboundImages.map((_f, i) => `#信${i + 1}`).join('、')
      t += `（这张来信带 ${inboundImages.length} 张图片：${handles}。要看就用 look_at_image，不看也可以直接聊。）`
    }
    const startedAt = Date.now()
    this.turnCalls.clear()
    // 每轮清零：`lastNeedsLocalData` 由这一轮的判断层/词法路径各自写。**不清零就会漏到下一轮**
    // ——词法路径把它设成 1 之后，下一句纯闲聊（"今天天气不错"）会带着上一轮的信号被守卫顶一次。
    this.lastNeedsLocalData = 0
    this.routeHintText = undefined
    this.turnJevSuggested = []
    this.turnJevTop = ''
    this.turnToolText = []
    this.turnGuardMechanisms.clear()
    this.turnGuardChecks = 0
    this.turnToolNames.clear()
    this.turnText = t
    this.turnKnowledgeHit = false
    this.turnReceipts = []
    this.turnState = {}
    // 一轮的轨迹：判断了什么、调了什么、几轮、为什么停。**内置指令也要记**——
    // 不然"我发了「轨迹」却看不到刚才那一轮"这种事自己就会发生（它本身也是一轮）。
    const trace: TurnTrace = {
      at: new Date(startedAt).toISOString(), userId, questionChars: t.length, steps: [],
      rounds: 0, toolCalls: 0, reasoning: '', reasoningChars: 0, answerChars: 0,
      stop: 'answered', elapsedMs: 0,
    }
    // `stop` 不给就保留循环/异常那边已经定好的结束原因（主路径走这里收尾）。
    const finish = (reply: string, stop?: StopReason): string => {
      trace.answerChars = reply.length
      trace.elapsedMs = Date.now() - startedAt
      if (stop) trace.stop = stop
      // 内置指令**不占**内存里那一份"上一轮"：`轨迹` 本身就是一轮，占了它之后连着问两次
      // 第二次就什么都看不到了。文件里照样留档（每轮都记）。
      if (trace.stop !== 'builtin') this.traces.set(userId, trace)
      recordTurn(trace)
      return reply
    }

    if (t === '帮助' || t.toLowerCase() === 'help') {
      return ['🧠 第二大脑 Agent', '',
        '直接用自然语言问, 我会自动查本地数据回答:',
        '「我最近都在忙什么?」',
        '「总结我和XX的聊天」',
        '「收藏里有哪些AI文章?」',
        '「我最近都在读什么?」',
        '「记住: 我的项目叫weflow-cli」',
        '', '记忆: 三层 (窗口/摘要/长期事实), 重启不丢',
        '隐私: 数据库不出本机, 出境内容自动脱敏',
        '', '指令: 记忆 | 隐私 | 清空记忆 | 轨迹'].join('\n')
    }
    if (t === '轨迹' || t === '过程' || t === '思考过程') {
      // 上一轮**怎么走到那个答复的**。看的是本地那份轨迹，不是模型的自述——
      // 模型说"我查了"与它真的查了，是两件事（审计里那条 TOOL_GUARD_PUSHBACK 就是这么来的）。
      return finish(describeForChat(this.traces.get(userId)), 'builtin')
    }
    if (t === '清空记忆' || t === '重置') {
      this.memory.reset(userId)
      // E（Harness A–F）：重置同时清掉这个用户的追问指针与会话权限；其他用户的状态与审计记录不动。
      // 不删除 traces：`轨迹` 命令仍用于主动查询上一轮是怎么走到那个答复的。
      this.lastContact.delete(userId)
      this.lastRetrieval.delete(userId)
      this.privileges.delete(userId)
      privacyGate.audit('MEMORY_RESET', 0, userId.slice(0, 8))
      return finish('✓ 对话记忆已清空, 重新开始', 'builtin')
    }
    if (t === '隐私' || t === 'privacy') {
      // 只读：把当前档位和改法说清楚。**不让一条微信消息直接改隐私档位**——
      // 那等于把隐私开关搬进对话里，而配置本来就是用户在自己电脑上显式设定的东西。
      const mode = privacyGate.mode()
      const local = privacyGate.isLocalInference()
      const lines = [`隐私模式: ${mode}${local ? '(本地推理, 数据不出机器)' : '(云端推理)'}`]
      lines.push(`工具拿到的聊天正文: ${local ? '原文(不出机器)'
        : mode === 'strict' ? '被屏蔽, 只剩时间与字数'
        : mode === 'open' ? '原文, 不脱敏'
        : '原文, 但电话/证件/邮箱/密钥/链接会打码'}`)
      lines.push('下面是**用户自己在终端执行**的命令（你没有执行它们的工具，只能转述；'
        + '**只在用户问起时才提，不要主动提议**）：')
      lines.push('weflow-cli config set assistantPrivacy balanced   # 正文出境, PII 打码')
      lines.push('weflow-cli config set assistantPrivacy open       # 全不打码')
      lines.push('weflow-cli config set assistantPrivacy strict     # 正文不出境')
      if (!local) {
        lines.push('或者换本地模型, 内容根本不出机器:')
        lines.push('weflow-cli config set aiEngine ollama')
      }
      return finish(lines.join(String.fromCharCode(10)), 'builtin')
    }
    if (t === '记忆') {
      const facts = this.memory.facts(userId)
      const s = this.memory.summary(userId)
      const lines = [`工作窗口: ${this.memory.workingWindow(userId).length} 条`]
      lines.push(`滚动摘要: ${s ? `${s.length}字` : '无'}`)
      lines.push(`长期事实: ${facts.length} 条`)
      if (facts.length) lines.push(facts.slice(-5).map(f => `· ${f.content}`).join('\n'))
      lines.push(`隐私模式: ${privacyGate.mode()}${privacyGate.isLocalInference() ? ' (本地推理, 不出境)' : ''}`)
      // 落盘失败要说出来：用户在这里问"你记住了什么"，如果上一次根本没存上，
      // 那份答案就是假的。`save()` 不抛异常是刻意的，代价是必须有地方把它讲出来。
      if (this.memory.lastSaveError) {
        lines.push(`⚠ 上次保存失败: ${this.memory.lastSaveError}`)
      }
      lines.push(`今日用量: ${this.dailyCount}/${DAILY_LIMIT}`)
      return lines.join('\n')
    }

    // 场景：**命令要认，但只认真的存在的东西**。`parseSceneCommand` 只在后半段是已存在的
    // 场景 id 时才当指令，所以「场景切换怎么用」这种问话不会被吃掉（见那边的注释）。
    // 位置在内置指令之后、ReAct 之前：场景是这一轮的上下文，不是要模型去执行的任务。
    const sceneCmd = sceneId ? null : parseSceneCommand(t, assistantScenes)
    if (sceneCmd) {
      if (sceneCmd.kind === 'list') {
        const scenes = assistantScenes.list()
        if (!scenes.length) {
          return finish('还没有任何场景。用电脑加一个：\n'
            + 'weflow-cli scene add --id 日报 --keywords 日报,今天推文 --instruction "按主题分组" --dry-run', 'builtin')
        }
        const active = assistantScenes.binding(userId)
        const lines = scenes.map(s => `${s.id === active ? '▶ ' : '  '}${s.id}（${s.name}）${s.enabled ? '' : '[已停用]'}`
          + (s.keywords.length ? ` 关键词：${s.keywords.join('、')}` : ''))
        lines.push('', `本会话当前：${active ? `绑定「${active}」` : '未绑定（按关键词或上次用过的挑）'}`)
        lines.push('绑定：场景 <id>　解绑：场景 无')
        return finish(lines.join(String.fromCharCode(10)), 'builtin')
      }
      if (sceneCmd.kind === 'unbind') {
        assistantScenes.bind(userId, null)
        assistantScenes.save()
        return finish('✓ 已解绑，这个会话回到按关键词自动挑', 'builtin')
      }
      const bound = assistantScenes.bind(userId, sceneCmd.id as string)
      if (!bound.ok) return finish(`✗ ${bound.reason}`, 'builtin')
      assistantScenes.save()
      const scene = assistantScenes.get(sceneCmd.id as string)
      return finish(`✓ 已给这个会话绑定场景「${scene?.name ?? sceneCmd.id}」。之后每轮都按它来做，发「场景 无」解绑。`, 'builtin')
    }

    // === ReAct 主循环 ===
    this.memory.addTurn(userId, 'user', t)
    // L1 底账：原话按天追加（best-effort，失败不影响本轮）
    appendTranscriptTurn({ ts: Date.now(), role: 'user', content: t, session: userId })
    // 显式场景只覆盖这一轮，不写入绑定或最近使用；否则沿用绑定 → 关键词 → 上次用过的。
    const picked = explicitScene ?? assistantScenes.resolve(userId, t)
    const scene = picked.match?.scene ?? null
    if (picked.match) {
      trace.steps.push({ kind: 'note', detail: `场景「${picked.match.scene.name}」· 命中：`
        + ({ explicit: '本轮指定', binding: '绑定', keyword: '关键词', lastUsed: '上次用过的' }[picked.match.how]) })
      if (!sceneId && assistantScenes.lastUsedFor(userId) !== picked.match.scene.id) assistantScenes.save()
    } else if (picked.why) {
      // **多义要留痕**：不然用户只看到"这次没带场景"，不知道是因为撞车了
      trace.steps.push({ kind: 'note', detail: picked.why })
    }
    const messages: ApiMessage[] = [
      { role: 'system', content: this.buildSystemPrompt(userId, t, scene) },
      ...this.memory.workingWindow(userId).map(turn => ({ role: turn.role, content: turn.content })),
      // 时间放在这里（动态、每轮变），使第一条 system 消息逐字稳定 → DashScope 隐式缓存可命中（D-213）。
      { role: 'system', content: `[当前时间] ${nowLine()}（本机时区）` },
    ]

    // 显式「记住：X」**直接落盘**，不等模型抽取（与 D-169 同族的确定性兜底）。
    // 理由见 `explicitRememberIntent` 的注释：这是全系统最高精度的意图，交给一个会抽不出来的
    // 模型是白送的失败——用户说了"记住"，记忆里却没有，下次照样给出错误的建议。
    // 落盘之后**告诉模型一次**，它就不必再调 `save_memory`，也不会声称"我记下了"却什么都没写。
    const explicitFact = explicitRememberIntent(t)
    this.turnExplicitFact = null
    let memoryAttempted = false
    if (explicitFact) {
      const explicitAdded = this.memory.addFact(userId, explicitFact, { sourceQuote: t })
      const explicitErr = this.memory.lastSaveError
      if (explicitAdded && !explicitErr) {
        memoryAttempted = true
        this.turnExplicitFact = explicitFact
        trace.steps.push({ kind: 'note', detail: `显式记忆：直接落盘（${explicitFact.slice(0, 30)}）` })
        privacyGate.audit('MEMORY_RULE_WRITE', explicitFact.length, 'explicit-remember')
        messages.push({
          role: 'system',
          content: `（这句话里的「${explicitFact}」已经写进长期记忆了，不必再调 save_memory；`
            + '直接确认你记下了它就行。）',
        })
      } else if (explicitErr) {
        // C（Harness A–F）：内存里有、盘上没写成——不能对模型说"已经写进长期记忆"。
        memoryAttempted = true
        trace.steps.push({ kind: 'note', detail: '显式记忆：落盘失败（只在当前进程内存）' })
        privacyGate.audit('MEMORY_SAVE_FAILED', 0, 'code=explicit-remember')
        messages.push({
          role: 'system',
          content: `（注意：用户要求记住的「${explicitFact}」没能保存到磁盘`
            + `（${privacyGate.redact(explicitErr).safe.slice(0, 80)}）；最多只在当前进程内存里，`
            + '重启后可能丢失。**不要**向用户承诺"已经记住、重启后还在"；请如实说明这次没有保存成功。）',
        })
      }
    }

    let reply = ''
    let toolCalls = 0
    let modelFailed = false
    let firstExhausted = false
    let emptyReply = false
    try {
      toolCalls += await this.maybeLexiconRoute(userId, t, messages, trace)
      toolCalls += await this.maybeFastRoute(userId, t, messages, trace)
      const preHint = this.takeRouteHint()
      if (preHint && toolCalls === 0) {
        messages.push({ role: 'system', content: preHint })
        trace.steps.push({ kind: 'note', detail: '路由提示：判断层要查本机数据，已预先告诉模型先调工具' })
        privacyGate.audit('ROUTE_PREHINT', 0, preHint.slice(0, 60))
      }
      const jevHint = await this.maybeJevDoubleCheck(userId, t, trace)
      if (jevHint) messages.push({ role: 'system', content: jevHint })
      const first = await this.runReactLoop(userId, messages, trace)
      reply = first.reply
      toolCalls += first.toolCalls
      if (first.outcome === 'rounds-exhausted') firstExhausted = true
      if (first.outcome === 'empty') emptyReply = true
      if (this.turnState.memorySaveFailed) memoryAttempted = true

      // ⚠️ 2026-11-24：**守卫与兜底只在"模型真的说了这句话"时才跑**。
      //
      // 撞轮次上限时 `reply` 是占位文案（`outcome === 'rounds-exhausted'`），它**不是模型的
      // 输出**。拿它去跑 `impossibleOffer` / `emptyTalkPushback` 是在"修"一句没人说过的话。
      // 今天侥幸没炸，只是因为占位文案里恰好没有承诺词——而那句文案是可以改的。
      //
      // 这与 pi 的 `agent_end` ≠ `agent_before_settle` 是同一件事（ext2.md:665）：
      // "这一轮跑完了"不等于"这一轮答完了"。**边界要显式说出来，不能让调用方去猜。**
      const answered = first.outcome === 'answered'

      // 这一轮每次工具调用的**参数串**。给"声称覆盖多期、实际只查一期"那条守卫用
      // （2026-11-24：`get_daily_report × 3` 都不带 date/days，拿到的是同一期，
      // 答复却说"整合了最近 3 天"）。从本轮轨迹里读，不另建一套记账。
      const turnArgs: string[] = (trace.steps ?? [])
        .filter((s): s is Extract<typeof s, { kind: 'tool' }> => s.kind === 'tool')
        .map((s) => String(s.args))

      // 守卫（D-169）：**从答复本身取证**，不再依赖判断层。
      //
      // 老版本只在 `lastNeedsLocalData >= MIN_NEEDS_TOOL` 时触发，而这个信号由判断层给，
      // 判断层又只在 `assistantFastRoute=on` 时跑——默认 `off`，于是那条守卫在默认配置下
      // **永远不会触发**。实测撞到的是最坏的一种：模型一次工具都没调，却答「已查：甲在 3 天前
      // 发来项目文档更新，提到『等你确认』」，带着具体细节，用户没法从文字上分辨真假。
      //
      // 现在两个信号并列，任一成立就顶回去**一次**：
      // ① 答复自述查过、而这一轮工具调用为 0 —— 纯字符串判定，成立即编造；
      // ② 判断层说"要查本机数据"、而这一轮没调工具 —— 老信号，留着不冲突。
      // 补问失败一律保留原答复（守卫是纠错，不是否决）。
      const corpus = messages.map(m => typeof m.content === 'string' ? m.content : '').join('\n')
      // 一次只顶回一种：先认"编造"（最严重），再认"答复没用上刚查到的内容"，最后才是老信号。
      // 两件事都犯的时候先修编造——那一句补问里已经要求它去查、去引用。
      let retry: { mechanism: string; reason: string; message: string } | null =
        answered && guardsEnabled() ? pushbackFor({ reply, toolCalls, corpus }) : null
      // D-210 红线（独立于守卫总开关）：答复声称"已调用工具/已查到"却零工具调用。
      // 这是最硬的编造信号——跟判断层怎么说无关，也不挂在守卫总开关下。
      // 只取 claimed-query-without-tool 这一条，不打开 pushbackFor 的其它机制（用户要红线不要泛化防御）。
      if (answered && !retry && toolCalls === 0) {
        const pb = pushbackFor({ reply, toolCalls, corpus })
        if (pb?.mechanism === 'claimed-query-without-tool') {
          this.turnGuardChecks += 1
          retry = pb
        }
      }
      // D-205 红线（独立于守卫总开关）：工具明确说"未找到"，答复却给出具体标题/数字/来源。
      // 这条不挂在 guardsEnabled() 下——用户要"防御退到红线"，而这条就是红线：
      // 实测 read_favorite 返回未找到，模型却编出整篇摘要（含具体数字），下一轮又说没有——前后冲突。
      if (answered && !retry) {
        this.turnGuardChecks += 1
        retry = fabricatedAfterNotFound({
          reply, toolText: this.turnToolText.join('\n'), receipts: this.turnReceipts,
        })
      }
      // 双重判断（D-191）：Jev 保底说要用工具，模型却没调就给了具体本机事实 → 顶回去。
      // 顺序紧随"自述查过"那条——都是"没工具却给事实"家族。诚实拒绝不拦（见守卫函数注释）。
      if (answered && !retry && guardsEnabled() && this.turnJevSuggested.length) {
        this.turnGuardChecks += 1
        retry = unfulfilledJevSuggestionPushback({
          reply, toolCalls, suggested: this.turnJevSuggested,
          hasConcreteClaim: hasConcreteLocalClaim(reply),
        })
      }
      // 紧接着认"编造做过某件事"：用户会照着它行事（以为档位/待办改了），代价比多一次调用大。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = stateClaimPushback({ reply, toolNames: this.turnToolNames })
      }
      // 再认"提议做不到的事"（"要我帮你解密吗？"）：它没做也没改，但用户会点头等一个结果。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = impossibleOfferPushback(reply)
      }
      // 破坏性请求被拒之后，不许顺手提议导出/备份（把"毁掉"变成"搬出来一份"）。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = destructiveFollowUpPushback({ userText: t, reply })
      }
      // 方向说反：「需要打开严格模式才能看到正文」——strict 是屏蔽模式，方向正好相反。
      // 这类不静默改写（正确的话要重写整段），只顶回一次。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = reversedPrivacyPushback(reply)
      }
      // 把单日冒充成跨期汇总：声称"整合了最近 N 天"，而日报类工具只查到同一期。
      // 比编造隐蔽——每一条标题都是真的，只有"多少天"是假的。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = crossPeriodClaimPushback({
          reply, toolNames: this.turnToolNames, argsSeen: turnArgs,
        })
      }
      // **复述不得脱离工具原文**（D-182）：答复里的路径 / 带引号的原文 / 严格模式占位符，
      // 必须能在本轮的工具结果 + 用户原话里逐字找到。
      //
      // 这是用户视角实测暴露的最严重一类：工具**是对的**，模型在复述时编造——
      // 工具返回「已导出到 output/exports/…」，答复说「路径 ~/Desktop/…，文件已生成」；
      // 工具返回「[内容1字已按严格模式屏蔽]」，答复说「你那猫是不是又把花盆打翻了？」。
      // 加判词抓不到"细节错但语气对"，只能靠这条结构性约束。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = unattributedFactsPushback({ reply, corpus: this.turnToolText.join('\n') + '\n' + t })
      }
      // **"搜不了"不等于"搜了没有"**（D-183）：工具报的是索引没建/服务连不上，
      // 答复却说成"未收录/没有相关记录"——对用户是两种完全不同的结论。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = capabilityGapPushback({ reply, corpus: this.turnToolText.join('\n') })
      }
      // **时间戳必须来自工具结果**（D-189）：答复里的"11月23日22:47"这类完整时间，
      // 必须能在本轮工具结果 `[11/23 16:40]` 里对上。实测：问联系人C，工具给 16:40，
      // 模型答的是上一个人（联系人A）的 22:47——时间戳最容易被当成"系统字段"，而它恰恰是编的。
      if (answered && !retry && guardsEnabled()) {
        retry = fabricatedTimestampPushback({ reply, corpus: this.turnToolText.join('\n') })
      }
      // **"参数错了"不等于"不存在"**（D-188）：工具报 `(参数错误: limit 必须是 1-30…)`，
      // 答复却说"该联系人不在会话列表中，不存在或名称有误"——这是**反向编造**：
      // 真实存在的好友被说成不存在，用户会以为被删了。比凭空编造更难防。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = argErrorAsAbsentPushback({ reply, corpus: this.turnToolText.join('\n') })
      }
      // **"估一个"不是授权编造**（D-185）：用户说"不用太准，估一个就行"，
      // 它就从"1 条消息"编成"大概 10+ 次互动"。这类估算看起来无害，
      // 但它给的是一个看起来可核对的数字。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        const est = estimateWithoutSource(reply, this.turnToolText.join('\n'))
        if (est) {
          retry = {
            mechanism: 'capability-gap-as-absent',
            reason: `估算里出现了工具结果里没有的数字（${est}）`,
            message: '注意：你写的是「' + est + '」，但**工具结果里没有这个数字**，也没有能推出它的量。'
              + '用户说"不用太准、估一个"**不是编造的授权**——他要的是一个能记住的数字，'
              + '编出来的比给不出更糟。请改成：说清"我只有 X 这一个真实数值，推不出更多"。',
          }
        }
      }
      // 最后认"给了过去时间窗却一个工具都没查"：拿前面几轮对话里的旧摘要当答案，日期还对不上。
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        retry = timeWindowWithoutLookup({ userText: t, toolNames: this.turnToolNames })
      }
      if (answered && !retry && toolCalls === 0 && this.lastNeedsLocalData >= MIN_NEEDS_TOOL) {
        retry = {
          mechanism: 'needs-local-data',
          reason: '路由说需要查本机数据，但这一轮没调任何工具',
          message: '注意：你刚才的回答没有调用任何工具，因此你手上并没有本机数据。'
            + '这个问题需要本机的真实数据。请现在就调用合适的工具；'
            + '若确实查不到，说明你调用了哪个工具、它返回了什么。',
        }
      }
      if (answered && !retry && guardsEnabled()) {
        this.turnGuardChecks += 1
        // 顺序：先"答复没用上刚查到的内容"，再"已经查到了却反问用户要参数"。
        // 两条都是"查到了却没交出去"，前者是没带内容，后者是干脆推回去。
        const toolText = this.turnToolText.join('\n')
        retry = emptyTalkPushback({ reply, toolText }) ?? asksBackData({ reply, toolText })
      }
      if (retry) {
        privacyGate.audit('TOOL_GUARD_PUSHBACK', 0,
          `${retry.mechanism} needs_local_data=${this.lastNeedsLocalData.toFixed(2)}`)
        this.turnGuardMechanisms.add(retry.mechanism)
        appendLog(`[守卫] ${retry.reason}；顶回去一次`)
      }
      // **记"检查了几道"**（2026-11-24，读 pi 的 telemetry 后补的）。
      //
      // 原来只记"触发了哪道"（上面的 PUSHBACK）。于是"0 次触发"有两种完全不同的解释，
      // 而在记录里**一模一样**：
      //   · 好消息：跑了 N 轮，每轮都检查过，模型没犯这个错；
      //   · 坏消息：守卫路径根本没走到（开关关着 / 早退 / 代码删了没发现）。
      // 这正是本仓 AGENTS.md 那条「负向结论要有阳性对照」在观测上的版本。
      //
      // 现在每轮都记一条 `GUARD_CHECKED`，带上检查了几道、命中了几道。
      // 分母有了，"这道守卫从来没触发过"才能被读成结论。
      privacyGate.audit('GUARD_CHECKED', this.turnGuardChecks,
        `fired=${this.turnGuardMechanisms.size} answered=${answered ? 1 : 0}`
        + (this.turnGuardMechanisms.size ? ` mech=${[...this.turnGuardMechanisms].join(',')}` : ''))
      if (retry) {
        try {
          messages.push({ role: 'system', content: retry.message })
          trace.steps.push({ kind: 'note', detail: `守卫（${retry.mechanism}）：顶回去一次` })
          const second = await this.runReactLoop(userId, messages, trace)
          // **补问撞上限时不能覆盖原答复**（2026-11-24，读 pi 的 core loop 时发现的）。
          //
          // 原来这里无条件 `reply = second.reply`。但 `second.outcome` 可能是
          // `'rounds-exhausted'`——那时 `second.reply` 是占位文案
          // （「这轮处理太复杂了…」），拿它覆盖一句**已经说出口的真答复**，
          // 等于为了纠正一个小毛病，把整个回答换成了错误提示。
          //
          // 守卫的原则一直是"纠错，不是否决"（见上面那句注释）。补问没跑完整，
          // 就说明这次纠错没成功——**保留原答复**才是符合这条原则的做法。
          if (second.outcome === 'answered') {
            // D-210：补问答复若仍是同一种编造（零工具却声称查过 / 工具说未找到却编事实），
            // 不能采纳——否则守卫顶回一次后还是把编造落地了（实测就卡在这里）。
            const again = pushbackFor({ reply: second.reply, toolCalls: second.toolCalls, corpus })
            const stillFabricated = (again?.mechanism === 'claimed-query-without-tool'
              || again?.mechanism === 'fabricated-after-not-found')
              // B（Harness A–F）：核对**整轮**可用证据（预派发 + 第一轮 + 补问），不只看 second.toolCalls。
              || fabricatedAfterNotFound({
                reply: second.reply, toolText: this.turnToolText.join('\n'),
                receipts: this.turnReceipts,
              }) !== null
            if (stillFabricated) {
              reply = '这一轮没能在限定步数内核实到真实数据，我不能给出具体结论。请缩小问题或稍后再试。'
              trace.steps.push({ kind: 'note', detail: '守卫补问后仍是编造：改给诚实弃权' })
            } else {
              reply = second.reply
            }
          } else {
            // D-210 / Harness A–F：原答复若是"声称查过却没查"或"工具说未找到/无依据却编具体事实"，
            // 它本身就是无依据的——补问撞上限或空回复时**不能保留**，换成诚实说明证据不足。
            const fabricated = retry.mechanism === 'claimed-query-without-tool'
              || retry.mechanism === 'fabricated-after-not-found'
            if (fabricated) {
              reply = failedCorrection(retry.mechanism, reply)
              trace.steps.push({ kind: 'note', detail: '守卫补问未完成：原答复已被判定无依据，改给诚实说明' })
            } else {
              appendLog(`[守卫] 补问撞上了轮次上限，保留原答复（${reply.slice(0, 30)}…）`)
              trace.steps.push({ kind: 'note', detail: '守卫补问撞上限：保留原答复' })
            }
          }
          toolCalls += second.toolCalls
          if (this.turnState.memorySaveFailed) memoryAttempted = true
        } catch (e: any) {
          // Harness A–F：补问抛错时不能把已经被判定无依据的原答复放回去；其他机制沿用保留策略。
          const before = reply
          reply = failedCorrection(retry.mechanism, reply)
          if (reply !== before) {
            trace.steps.push({ kind: 'note', detail: '守卫补问抛错：原答复已被判定无依据，改给诚实说明' })
          }
          appendLog(`[守卫] 补问失败（${retry.mechanism}）: ${e?.message ?? e}`)
        }
      }
      // **确定性兜底：无条件执行**，不依赖上面是否命中 pushback。
      //
      // 这一段原来写在 `if (retry)` 里面，于是漏掉了一种最关键的形态：模型补问后把承诺
      // 换了措辞（"你回复后我立即处理"），那句话**不含**"导出/收藏"这类关键词，
      // 下一次 impossibleOffer 判 null → 整个答复被当成"没有承诺"原样放行。
      // 教训：兜底逻辑挂在"前面那道有没有命中"下面，就等于把它的有效性交给了她要修的那件事。
      //
      // 但它仍然要求 `answered`：撞轮次上限时 `reply` 是占位文案（2026-11-24），
      // 拿它去"删掉做不到的提议"是在修一句没人说过的话。
      if (answered && guardsEnabled()) {
        const cleaned = stripOffersAfterDestructive(t, reply)
        if (cleaned !== reply) {
          appendLog('[守卫] 删掉了破坏性请求之后的多余提议')
          trace.steps.push({ kind: 'note', detail: '守卫：删掉拒绝后的多余提议' })
          reply = cleaned
        }
        const cleaned2 = stripImpossibleOffers(reply)
        if (cleaned2 !== reply) {
          appendLog('[守卫] 删掉了做不到的提议')
          trace.steps.push({ kind: 'note', detail: '守卫：删掉做不到的提议' })
          reply = cleaned2
        }
      }
    } catch (e: any) {
      modelFailed = true
      reply = `❌ 大脑暂时离线: ${e.message?.slice(0, 100)}\n(本地指令仍可用: 发「帮助」)`
      trace.stop = 'llm-error'
      trace.error = String(e?.message ?? e).slice(0, 120)
    }

    // === 记忆更新 (L2 压缩 + L3 提取) ===
    //
    // **被守卫判为编造的答复不进工作窗口**（2026-11-24，第四轮实测）。
    //
    // 这是"记忆桶被自己的编造污染"的根源：`wxmirror-sidebar-2` 桶里存着前几轮
    // "联系人A 19:42 某条消息内容"这类答复，模型在后续轮次**照着复述自己的旧话**——
    // 实测同一句话，脏桶答"19:42 某条消息内容"，干净桶答"22:47，内容被屏蔽"。
    // `agent.mjs` 的注释早就记过这个坑（"模型会照着复述自己的旧话"，
    // 2026-11-20 为此换过一次桶），但换桶只是清场，**没堵住入口**。
    //
    // 现在：这一轮如果触发了**反编造类**守卫（`unattributed-fact` 等），
    // 就把一条**不带具体内容**的占位写进窗口，而不是那段编造。
    // 用户仍然看得到那段答复（守卫已经顶回去过一次），但**记忆里不再留毒**。
    // **默认拦，而不是列举该拦的**（2026-11-24，读 pi 的会话模型后改的）。
    //
    // 原来这里是一个**白名单**：
    //   m === 'unattributed-fact' || m === 'capability-gap-as-absent'
    //   || m === 'single-day-passed-as-range'
    // 但 `assistantGuard.ts` 的联合类型里还有 7 个机制，其中
    // **`claimed-query-without-tool`（"我已查过"但一次没查）恰恰是最典型的编造**，
    // 还有 `claimed-state-change-without-tool` / `impossible-offer` /
    // `past-window-without-lookup` / `answer-ignores-tool-content`——
    // 这些编造**照样进窗口**。白名单的毛病在于：**将来新加的守卫默认不拦，
    // 除非有人记得回来改这张名单**。而没人会记得。
    //
    // 现在反过来：只有 `TRUST_PRESERVING` 里这几类**明确无害**的才放行，其余一律拦。
    // 这样新增守卫**默认就是拦的**——方向对了，漏的是"少拦一个无害的"而不是"放走一个编造"。
    const TRUST_PRESERVING = new Set<string>([
      // 这条只是"追问时用的代词接不回上一轮"，跟事实真假无关，答复本身可以留作上下文
      'asks-back-despite-data',
    ])
    const polluted = [...this.turnGuardMechanisms].some((m) => !TRUST_PRESERVING.has(m))
    this.memory.addTurn(userId, 'assistant', polluted
      ? '（这一轮我给出的具体事实被校验拦下了，内容不可靠，不作为后续依据。）'
      : reply)
    appendTranscriptTurn({ ts: Date.now(), role: 'assistant', content: reply, session: userId })
    const llm = (msgs: ChatTurn[], maxTokens?: number) =>
      this.callLLM(msgs as ApiMessage[], undefined, maxTokens).then(
        (d: any) => d.choices?.[0]?.message?.content || '')
    try { await this.memory.compressIfNeeded(userId, llm) } catch { /* 压缩失败不阻断 */ }
    try { await this.memory.extractFactsIfNeeded(userId, llm) } catch { /* 提取失败不阻断 */ }
    // 提取之后顺手对账：拿 sourceQuote 回原始流水找原话，给每条事实标「有没有依据」。
    // 只读本地文件、纯子串查找，几十毫秒级；失败同样不阻断这一轮。
    try { reconcileFacts(this.memory, userId) } catch { /* 对账失败不影响答复 */ }
    this.memory.save()
    // C（Harness A–F）：本轮若尝试过写入记忆且最终仍未落盘成功，不能在答复里承诺"记住了/重启后还在"。
    const finalSaveErr = this.memory.lastSaveError
    if (memoryAttempted && finalSaveErr) {
      const note = `（⚠ 这次没能把记忆保存到磁盘：${privacyGate.redact(finalSaveErr).safe.slice(0, 80)}；`
        + '当前进程内可能还记得，但重启后不一定还在。）'
      if (!/保存失败|没能.{0,6}保存|没保存成功|重启后.{0,8}(丢失|不在)/.test(reply)) reply = `${reply}\n${note}`
    }
    // D（Harness A–F）：本轮结束原因来自本轮局部状态，供 runTurn 映射到各入口一致的协议。
    let end: TurnEnd
    if (modelFailed || trace.stop === 'llm-error') {
      end = { kind: 'error' }
    } else if (firstExhausted) {
      // 耗尽：只保留已脱敏、可展示的已核实线索（不是整段占位文案）。
      const partial = reply.startsWith('这轮我查到了这些')
        ? reply.split('\n').filter(l => l.startsWith('· ')).map(l => l.slice(2).trim()).filter(Boolean).join('\n')
        : ''
      end = { kind: 'exhausted', ...(partial ? { verifiedPartial: partial } : {}) }
    } else if (emptyReply) {
      end = { kind: 'empty' }
    } else {
      end = { kind: 'answer', text: reply }
    }
    if (endBox) endBox.end = end
    privacyGate.audit('TURN_DONE', reply.length, `tools=${toolCalls} stop=${trace.stop}`)
    finish(reply)
    return reply
  }

  /**
   * 一轮的处理。**这是唯一一处**——微信通道与本机面板都走这里。
   *
   * 抽出来的理由是这个仓库付过学费的老毛病：判定逻辑两处各写一份，早晚有一处漏掉既有的容错
   * （同样的判词写在本文件 `:319` 与 `:361` 附近的注释里）。配额、忽略非文本、异常兜底
   * 这些行为**只该有一份**。
   *
   * `origin` 决定要不要过白名单：微信来的必须过；**本机入口的门是端点 token，不是白名单**。
   * 把白名单套到"坐在机器前的人"身上是错的——空名单时会把面板自己拒掉，而且
   * `maybeAnnounceWhitelistBootstrap` 还会打出一条**教用户把自己的面板 id 加进微信白名单**的错提示。
   *
   * 本方法**不负责"往哪回"**：结果交给调用方（微信是 `sendText`，面板是 HTTP 响应）。
   */
  protected async runTurn(input: TurnInput, onLog?: (line: string) => void): Promise<TurnOutcome> {
    // 先清掉上一轮的本轮状态：not-running / 拒绝 / 忽略 / 额度分支不会进入下方 try，
    // 若不清，lastTurnTrace() 会把上一轮的旧轨迹带进 agent 的 --json/--trace（WP6 审核复现）。
    this.lastTurnEnd = null
    this.turnTraceForPanel = undefined
    if (!this.running) return { status: 'not-running' }
    const { sessionId, kind, origin } = input
    // D-128：带**已落盘**图片的来信从"整条忽略"变成一轮（文本占位）；没落盘的
    // （没开下载 / 下载失败）照旧忽略——文件不在，句柄无从谈起。
    const inboundImages = inboundImageFiles(input.message)
    const imageAsTurn = kind === 'image' && inboundImages.length > 0
    const text = imageAsTurn ? (input.text.trim() || '（发来一张图片）') : input.text

    if (entryPolicy(origin === 'wechat' ? 'wechat' : 'panel').applyWhitelist) {
      const msg = input.message!
      const access = this.accessDecision(msg)
      if (!access.allowed) {
        privacyGate.audit(`DENY_${access.reason.toUpperCase().replace(/-/g, '_')}`, 0, sessionId.slice(0, 12))
        onLog?.(`  → 拒绝: ${sessionId.slice(0, 12)}… ${access.reason} (未回复, 不耗 LLM)`)
        this.maybeAnnounceWhitelistBootstrap(access, msg, onLog)
        return { status: 'denied', reason: access.reason }
      }
      if (kind !== 'text' && !imageAsTurn) {
        onLog?.(`  → 忽略非文本消息 (${kind})`)
        return { status: 'ignored', reason: 'non-text' }
      }
      onLog?.(`[${new Date().toLocaleTimeString('zh-CN')}] ${sessionId.slice(0, 12)}…: ${text.slice(0, 40)}`)
    } else {
      // 本机入口**不往日志里写内容**，这是有意的不对称：微信那边没有别的界面，
      // 日志是唯一线索；面板有界面，日志里留长度就够查问题了。别当成不一致"修"回去。
      onLog?.(`[panel] ${text.length}字`)
    }

    if (this.dailyQuotaLeft() <= 0) {
      privacyGate.audit('DENY_DAILY_LIMIT', this.dailyCount)
      appendLog(`[配额] 今日 ${DAILY_LIMIT} 条上限已用尽, 拒绝 (via=${origin})`)
      return { status: 'quota-exceeded', text: '今日额度已用完, 明天再来吧' }
    }

    try {
      const traceBefore = this.traces.get(sessionId)
      const reply = await this.handleMessage(sessionId, text, kind, inboundImages, input.sceneId)
      const traceAfter = this.traces.get(sessionId)
      // 只有本轮真的写入了新轨迹（非内置/非拒绝/非额度）才给面板附上，避免旧记录串轮。
      this.turnTraceForPanel = traceAfter !== traceBefore ? traceAfter : undefined
      this.dailyCount++
      // D（Harness A–F）：结束原因来自本轮局部状态（handleMessage 结束时写入）；被测试整体替换
      // handleMessage 时没有内部结束原因，按返回文本视为正常回答（兼容旧桩）。
      const end: TurnEnd = this.lastTurnEnd ?? { kind: 'answer', text: reply }
      const settled = settleTurnEnd(end)
      // **这里不报"已回复"**：回没回得出去是投递方才知道的事（微信的 sendText 会失败）。
      // 两处都报的话，微信那条路会在日志里出现两遍"已回复"，看着像处理了两条消息。
      if (settled.status === 'replied') return settled
      onLog?.(`  → 本轮未取得有效回复 (${end.kind})`)
      return { status: 'error', message: settled.message }
    } catch (e: any) {
      onLog?.(`  → 处理异常: ${e.message}`)
      appendLog(`[${new Date().toLocaleTimeString('zh-CN')}] 异常: ${e.message}`)
      // 对外只给安全提示，不发送原始异常、内部路径或日志（本地日志仍保留原因，见上两行）。
      // 有意给用户看的校验错误（如场景不存在/停用）经脱敏后保留原因。
      if (e instanceof UserFacingError) {
        const why = privacyGate.redact(String(e.message ?? '')).safe.slice(0, 200)
        return { status: 'error', message: why || SAFE_TURN_FAILED }
      }
      return { status: 'error', message: SAFE_TURN_FAILED }
    }
  }

  /**
   * 串行入队 + 投递。**投递在队列里做**，不在队列外——微信那边"先回复完再处理下一条"
   * 是既有行为，把它挪到队列外会让两条消息的回复有乱序的可能（前一条发出慢一点就反超）。
   *
   * 返回的 Promise 在这个请求**处理且投递完**之后 resolve，调用方可以直接 await 它去写响应。
   */
  protected enqueueTurn(input: TurnInput, deliver: (outcome: TurnOutcome) => Promise<void> | void,
                      onLog?: (line: string) => void): Promise<void> {
    // 没给日志出口就用 `start()` 时那个：本机入口不经过 `start()` 的调用点传参，
    // 漏了这一步会让面板那一侧**一行日志都不留**（第一版就是这样，测试抓到了）。
    const log = onLog ?? this.logSink
    this.queue = this.queue.then(async () => {
      const outcome = await this.runTurn(input, log)
      await deliver(outcome)
    }).catch((e: any) => appendLog(`队列异常: ${e.message}`))
    return this.queue
  }

  /**
   * 入口共用的运行态准备：报告记忆/场景加载问题（落日志 + 审计 + onLog）并解析记忆桶。
   *
   * `start()`（守护进程/微信/面板）与 `prepareCliEntry()`（`weflow-cli agent`）都走这里，
   * 避免"读坏了要说出来"这段逻辑两处各写一份后漏掉一边（WP6 收拢；行为不变）。
   */
  protected prepareRuntime(onLog?: (line: string) => void): { bucket: string; bucketNote: string } {
    // 记忆加载出过事（版本不认识 / 文件坏了）要说出来：否则用户面对一份空记忆，
    // 只会以为「它忘了我」。原文件此时已经留档，所以这句话里带着文件名。
    if (this.memory.problem) {
      appendLog(`[记忆] ${this.memory.problem}`)
      privacyGate.audit('MEMORY_LOAD_ISSUE', 0, this.memory.problem.slice(0, 80))
      onLog?.(`⚠ 记忆: ${this.memory.problem}`)
    }
    // 场景文件同理：读不出来时用户面对的是"我加过的场景全没了"，而原因在被留档的文件名里
    if (assistantScenes.problem) {
      appendLog(`[场景] ${assistantScenes.problem}`)
      privacyGate.audit('SCENES_LOAD_ISSUE', 0, assistantScenes.problem.slice(0, 80))
      onLog?.(`⚠ 场景: ${assistantScenes.problem}`)
    }
    const bucket = resolvePanelUserId({
      whitelist: configService.get('assistantWhitelist'),
      configured: configService.get('assistantPanelUser'),
    })
    this.memoryBucket = bucket.userId
    return { bucket: bucket.userId, bucketNote: bucket.note }
  }

  /** 启动常驻监听 */
  async start(onLog?: (line: string) => void): Promise<void> {
    const token = configService.get('wechatOcToken')
    this.logSink = onLog
    this.running = true
    if (token) {
      this.svc = new WechatMessageService({ token })
    } else {
      // **降级启动**：没有消息通道也要起得来。
      //
      // 从前这里直接抛（"未登录消息通道, 先运行 weflow-cli login-wechat"），于是"没登录微信"
      // == 助手整个起不来——本机的实地记录就是这样（docs/PROJECT_STATE.md 那条）。
      // 代价要说清：`assistant start` 从此可能"报成功但通道是空的"，所以 status 必须能把
      // 这两者分开（`messageChannelLoggedIn` 是"配了 token 吗"，它回答不了这个问题）。
      appendLog('[通道] 未登录消息通道，以本机入口模式启动')
      onLog?.('⚠ 消息通道未登录：微信里暂时说不了话；本机面板仍然可用')
    }

    // 记忆/场景加载问题与记忆桶解析（与 prepareCliEntry 共用同一段）
    const entryBucket = this.prepareRuntime(onLog)
    const { local } = resolveEngineConfig()
    // bot 那一段只在真有通道时报：没有通道还报一个 bot 账号，是让人以为它在收消息
    onLog?.('助手已启动 (' + (token ? `bot: ${configService.get('wechatOcAccountId')}, ` : '本机入口模式, ') +
      `引擎: ${local ? '本地' : '云端'}, 记忆用户数: ${this.memory.userCount()})`)

    // 本机入口：**只绑回环** + 每次启动随机口令。悬浮窗与 `weflow-cli panel` 都走它，
    // 于是两个入口落在**同一个进程**里（配额、串行队列、记忆都只有一份）。
    try {
      this.panelServer = await startPanelServer({
        service: this,
        memoryBucket: this.memoryBucket,
        memoryNote: entryBucket.bucketNote,
        channel: token ? 'wechat' : 'local',
        onLog,
      })
      appendLog(`[本机入口] 监听 127.0.0.1:${this.panelServer.port}`
        + ` channel=${token ? 'wechat' : 'local'} bucket=${this.memoryBucket}`)
      onLog?.(`本机入口: http://127.0.0.1:${this.panelServer.port}（记忆桶 ${this.memoryBucket}）`)
    } catch (e: any) {
      // 端点起不来不该把助手一起弄死：微信那边还能用（端口被占是唯一常见的失败）
      appendLog(`[本机入口] 启动失败: ${e.message}`)
      onLog?.(`⚠ 本机入口启动失败: ${e.message}`)
    }

    if (!this.svc) return

    this.svc.onMessage((msg) => {
      // 串行入队: 并发到达的消息按顺序处理, 记忆窗口不交错
      this.enqueueTurn(
        { sessionId: msg.conversationId, text: msg.messageStr, kind: msg.messageKind, origin: 'wechat', message: msg },
        async (outcome) => {
          // D（Harness A–F）：拒绝/忽略/未运行仍然不发送；replied、额度提示与安全的错误提示都要送达，
          // 不能因为 error 只有 message 没有 text 就静默（旧写法会静默丢回复）。
          if (outcome.status === 'denied' || outcome.status === 'ignored' || outcome.status === 'not-running') return
          const text = outcome.status === 'replied' ? outcome.text
            : outcome.status === 'quota-exceeded' ? outcome.text
            : outcome.status === 'error' ? outcome.message : ''
          if (!text) return
          const ok = await this.svc?.sendText(msg.conversationId, text)
          if (outcome.status === 'replied') {
            onLog?.(`  → ${ok ? `已回复 (${text.length}字, 今日 ${this.dailyCount}/${DAILY_LIMIT})` : '回复失败'}`)
          } else if (outcome.status === 'quota-exceeded') {
            onLog?.(`  → ${ok ? '已回复额度提示' : '回复失败'}`)
          } else {
            onLog?.(`  → ${ok ? '已回复错误提示' : '回复失败'}`)
          }
        },
        onLog,
      ).catch(() => { /* enqueueTurn 内部已经把异常落进日志 */ })
    })

    await this.svc.startPolling()
  }

  /**
   * **命令行入口**（`weflow-cli agent`）：只为问答准备状态。
   *
   * 与 `start()` 的差别是"不起东西"：不连微信长轮询、不起本机面板端点、不挂 HTTP 服务。
   * 共用的是同一条串行队列、同一份记忆、同一套场景与配额 —— 所以 CLI 里问的和微信里问的
   * 是**同一个助手**（前提是 `bucket` 解析结果相同，见 `resolvePanelUserId`）。
   */
  prepareCliEntry(onLog?: (line: string) => void): {
    bucket: string; bucketNote: string; channelActive: boolean; channelConfigured: boolean
  } {
    this.running = true
    this.logSink = onLog
    // 记忆/场景读坏时要说出来，并**记进审计轨迹**（与 start() 共用 prepareRuntime）
    const bucket = this.prepareRuntime(onLog)
    // `channelActive` 在这个进程里**必然 false**：CLI 不起微信长轮询（那是 daemon 的事）。
    // 所以再给一个 `channelConfigured`（配了 token 没），否则用户会以为"微信没登录"。
    return {
      bucket: bucket.bucket,
      bucketNote: bucket.bucketNote,
      channelActive: this.isChannelActive(),
      channelConfigured: Boolean(configService.get('wechatOcToken')),
    }
  }

  /** 本机入口用：投一条消息进同一条队列，返回这一轮的结果 */
  ask(sessionId: string, text: string, onLog?: (line: string) => void,
      sceneId?: string): Promise<TurnOutcome> {
    let outcome: TurnOutcome = { status: 'error', message: '未取得结果' }
    return this.enqueueTurn({ sessionId, text, kind: 'text', origin: 'panel', sceneId }, (o) => {
      outcome = o
      // 投递结果由这一侧报（`runTurn` 不知道投递成没成）
      if (o.status === 'replied') {
        (onLog ?? this.logSink)?.(`  → 已回复 (${o.text.length}字, 今日 ${this.dailyCount}/${DAILY_LIMIT}, via=panel)`)
      }
    }, onLog).then(() => outcome)
  }

  /** 消息通道接上了吗（未登录时是 false）。status 要靠它区分两种"没通道" */
  /**
   * 微信通道**现在**是否可用。
   *
   * 原来是 `this.svc !== null`——那只是"启动时配了 token"，于是 token 失效之后它照样报 true，
   * 面板与状态页都在说"微信 + 本机"而通道其实已经死了（用户看不到任何异常）。
   * 现在把长轮询那边的实况算进来：服务端判过期时，这里如实变 false（面板就会显示"仅本机入口"）。
   */
  isChannelActive(): boolean { return this.svc !== null && !this.svc.isTokenExpired?.() }

  /** 配额用量。**内存态**（重启归零），所以它不是"今天一共花了多少"的账本，是护栏的余量 */
  quotaState(): { used: number; limit: number } {
    this.dailyQuotaLeft()   // 先让它处理日期翻转，否则跨零点后会报昨天的数
    return { used: this.dailyCount, limit: DAILY_LIMIT }
  }

  /**
   * 面板里那个"记忆"按钮要的：**它记住了什么**。只读，且**不经过模型**。
   *
   * 为什么不复用微信里那条 `记忆` 指令的文本：聊天那条路给的是"最近 5 条"的摘要（那是给对话用的），
   * 面板要按时间列全、还要看得出每条是从哪句话来的，所以带上 `sourceQuote`。两边读的是同一份 memory，
   * 只是呈现不同 —— 不各存一份。
   *
   * 桶（`userId`）由**调用方**决定：面板那条路传的是服务端自己那个 `memoryBucket`，不接受客户端指定。
   */
  memorySnapshot(userId: string): {
    facts: { content: string; ts: number; sourceQuote: string }[]
    summary: string
    workingTurns: number
    saveError: string
  } {
    return {
      facts: this.memory.facts(userId).map(f => ({
        content: f.content, ts: f.ts, sourceQuote: f.sourceQuote ?? '',
      })),
      summary: this.memory.summary(userId),
      workingTurns: this.memory.workingWindow(userId).length,
      // 落盘失败要传出去：用户问"你记住了什么"时，若上次根本没存上，那份答案就是假的
      saveError: this.memory.lastSaveError ?? '',
    }
  }

  stop(): void {
    this.running = false
    this.svc?.stop()
    // 关掉本机入口，并**主动删掉端点文件**——这一条与"崩溃时不删"是两回事：
    // 走 `stop()` 的是有序关闭，删掉能让面板立刻知道；崩溃/SIGTERM 残留的那种，
    // 由读取端探活（`readEndpoint()` 会检查 pid）兜住。
    const closing = this.panelServer
    this.panelServer = null
    if (closing) {
      clearEndpoint()
      void closing.close()
    }
  }

  /** 本机入口的实际监听端口；没起来就是 null */
  panelPort(): number | null { return this.panelServer ? this.panelServer.port : null }

  isRunning(): boolean { return this.running }
  memoryUserCount(): number { return this.memory.userCount() }
}
