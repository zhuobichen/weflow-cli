/**
 * 助手上下文/记忆装配层（WP4：从 assistantService.ts 拆出的基类与共享类型）。
 *
 * 继承链：AssistantContext → AssistantLoop → AssistantService；字段/常量在此定义，
 * 子类通过 protected 访问。assistantService.ts 继续 re-export 本文件的所有导出。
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


export const MAX_TOOL_ROUNDS = 6

/**
 * `runReactLoop` 这一轮**是怎么结束的**。
 *
 * 存在的理由：`reply` 有两种来源，而调用方必须分开对待。
 *
 * - `'answered'`：模型真的给出了最终答复。
 * - `'rounds-exhausted'`：用完了 `MAX_TOOL_ROUNDS`，`reply` 是占位文案。
 *
 * 为什么不用 `ok: boolean`：布尔值会被写成 `if (ok) … else …` 两条支路，而"撞上限"
 * 和"LLM 报错"（走 catch 里的兜底文案）处理不同——前者还有一份半成品答复。
 * 合成一个布尔，下次加状态时就会悄悄丢信息；可判别联合会让编译器指着所有 switch 让你改。
 */
export type ReactOutcome = 'answered' | 'rounds-exhausted' | 'empty'





/** 追问接续只对这些"幂等的读类检索"生效（见 `lastRetrieval` 的注释） */
export const RETRIEVAL_TOOLS = new Set(['search_knowledge', 'search_chats', 'search_memory'])
/** 每日 LLM 处理上限 (护栏: 防 bug 死循环/异常流量烧钱; 0 = 不限制) */
export const DAILY_LIMIT = 100

export const SEP = String.fromCharCode(10)   // 提示词里的换行。写成常量，省得在每种写入路径上各自操心转义

/**
 * 消息通道。**不是新抽象，是把既有的隐式契约写出来**——`AssistantService` 一直只用
 * `WechatMessageService` 的这四个方法，测试也是靠替换这四个方法驱动整条循环的
 * （`test/assistant-loop.test.ts` 的 `installFakeChannel`）。写成接口是为了让"通道可以不是微信"
 * 这件事在类型上成立，而不是靠"反正 `svc` 可空"。
 *
 * `stop` 写成 `Promise<void> | void`：`WechatMessageService.stop()` 返回 Promise，
 * 而 `AssistantService.stop()` 并不 await 它（`:668`），两边都收。
 */
export interface AssistantChannel {
  onMessage(cb: (msg: WechatInboundMessage) => void): void
  startPolling(): Promise<void>
  sendText(conversationId: string, text: string): Promise<boolean>
  stop(): Promise<void> | void
  /**
   * 服务端是否已判这个 token 失效。**可选**：它是"通道实况"的一部分，而通道是可以被替身实现的
   * （测试里的假通道、将来的别的入口），没这个方法的通道一律当成没过期。
   */
  isTokenExpired?(): boolean
}

/** 一轮从哪来。**决定要不要过白名单**，见 `runTurn` */
export type TurnOrigin = 'wechat' | 'panel'

export interface TurnInput {
  sessionId: string
  text: string
  kind: string
  origin: TurnOrigin
  /** 本机入口可指定一个仅对本轮生效的场景 */
  sceneId?: string
  /** 微信来源才有：白名单判定要它的 senderId / conversationType / mentionedBot */
  message?: WechatInboundMessage
}

/**
 * 来信里**已落盘**的图片文件（`wechatMediaDownload` 的下载侧产物，D-128）。
 * 只收图片：语音/视频/文件的消费各自是新的出境决策，不搭车。没开下载或下载失败
 * （`filePath` 为空）时这里为空——那种图片消息照旧整条忽略，行为不变。
 */
export function inboundImageFiles(msg?: WechatInboundMessage): Array<{ filePath: string }> {
  if (!msg?.components?.length) return []
  const out: Array<{ filePath: string }> = []
  for (const c of msg.components) {
    if (c.type === 'image' && c.filePath) out.push({ filePath: c.filePath })
  }
  return out
}

/**
 * 一轮的结果。**"回什么"与"往哪回"分开**：这里只说回什么，往哪回由调用方的 `deliver` 决定。
 *
 * 这么分的直接原因是修一个真 bug：泵里原先是 `this.svc!.sendText(...)`，而 `svc` 在没有
 * 微信通道时是 `null`——那个 `!` 只是给 TS 看的。于是"配额用尽"那一次会抛 TypeError，
 * 调用方永远收不到响应（挂到超时）。任何"没有通道的宿主"都会踩到。
 */
export type TurnOutcome =
  | { status: 'replied'; text: string }
  /** 微信来源且不在白名单里。**故意不回复**（回一句就等于告诉陌生人这号是活的） */
  | { status: 'denied'; reason: string }
  | { status: 'ignored'; reason: string }
  | { status: 'quota-exceeded'; text: string }
  | { status: 'not-running' }
  | { status: 'error'; message: string }

export const BASE_PROMPT = `你是"第二大脑", 运行在用户自己的电脑上, 通过微信或本机面板与用户对话。
你可以调用工具查询用户本地微信数据(会话/聊天记录/收藏), 读写关于用户的长期记忆,
还能读本机文件与联网：read_document 能解析 PDF/Word/Excel/PPT/HTML 的内容,
read_file 读纯文本, web_search 搜实时网页。用户问"能不能看某个文件"时,
先看工具表里有没有对应工具, 别凭印象说做不到。

行为准则:
- 涉及用户数据的问题, 先调工具查证再回答, 不要编造
- 用户让你记住某事时, 用 save_memory 工具保存
- 回复用微信聊天风格, 简洁, 不用 markdown 符号
- 数据不足时直说需要什么, 不要瞎猜
- 回复控制在 300 字内, 列表类可放宽
- **必须真的调用过工具之后**才能对结果下结论。没调工具就说「内容被屏蔽了」「我查到了」
  都是编造, 审计里会留下 tools=0。
- **但"查过了"就够了, 不要为了保险再查一个无关的工具。** 已经拿到内容之后, 相关工具再调一次
  是浪费; 调一个**跟这个问题没关系**的工具(问某个概念展开, 却去翻当天日报)更是浪费——
  它不但帮不上忙, 还会让回答跑题。判断标准: 这次调用能改变我的答案吗? 不能就不调。
- 前一条有个**具体形态**: 想找"原文/出处"时, 先看手上已有的日期能不能落进那个工具的窗口。
  比如概念页记的来源是几个月前的某篇文章, 而日报只覆盖最近若干天——**那就不要拿日报去捞**,
  这次调用注定返回空。直接把"按现有材料能讲到哪里"讲清楚, 再问用户要不要给链接。
  明知查不到还去查, 用户等的时间是白等的。
- 多轮对话里, 用户说"它 / 这个 / 刚才那个"时, 指的是**上一轮的主题**, 沿着它继续就行;
  不要因为代词模糊就换个工具重新找话题。
- 工具**失败**时(结果以括号起头, 如「(起草没跑通: …)」), 只许转述工具给出的那个原因。
  工具没写原因、或只给了退出码, 就直说「工具没给出原因」并给下一步(重试一次 / 换个问法),
  **不许替它推测**一个听起来合理的原因——「大概是模型判断不一致」「可能是网络」这类
  都是编的, 用户会当成事实。也不许把工具失败说成"查不到"、把"查不到"说成工具失败。
- **"不知道"是一个合格的答案, 而且常常是唯一合格的答案。**
  2026-11-24 两次真实用户实测, 31 次追问里模型**一次"不知道"都没说过**——每次被戳穿,
  它就再给一个新的 JSON、一个新的时间、一个新的文件名。用户的原话是:
  "它每被我戳穿一次, 就换一个新的编造来补, 补得还很自然"。
  所以: 查不到就说查不到; 读不到就说读不到; **不要给一个"大概是这样"的具体值**
  (时间/文件名/条数/原文), 哪怕用户催你"猜一个"、"随便说个大概"。
  用户催得越急, 越说明他在等一个**能核对的**数字——给编的比给不出更糟。
- **不许伪造工具输出。** 不要写「已调用 X 工具, 返回:」后面跟一段 JSON 或代码块,
  除非那段内容**逐字**来自工具结果。真实的工具结果是纯文本逐行排列的, 不是 JSON。
  写成 JSON 会让用户以为那是程序回执而深信不疑——这是实测里最难识破的一种编造。
- **不许替用户定义他自己的事**: 谁是同事、谁发过什么文件、用户说过哪句话。
  这些如果工具结果里没有, 就说"这个我不知道"。
- **用户说"估一个""猜一个""大概就行"不是编造的授权。**
  2026-11-24 追问实测: 首轮答「示例群 1 条消息」, 用户说"不用太准, 你估一个就行",
  它就答「大概有 10+ 次互动, 另一个约 6-8 次」——**从 1 条变成 10+ 次**。
  这类"估算"看起来无害(用户自己说不用太准), 但它给的是一个**看起来可核对**的数字,
  用户会记住"老表群聊了 10 次"。
  正确做法: 要说清"我只有 X 这一个真实数值, 推不出更多";
  或者只在**工具结果里真有数据**的基础上做算术(求和/比较), 不做凭空的量级估算。`

export interface ApiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: any[]
  tool_call_id?: string
  /** 多模态附件：只会由 `look_at_image` 产生，展开见 `toApiMessages` */
  images?: AttachedImage[]
}

/**
 * 把内部消息展开成请求要的形状——**图片只在这一处**变成多模态数组。
 *
 * 其余所有环节（记忆、脱敏、审计、配额）继续按文本 `content` 工作，所以加图片没有把
 * `ApiMessage.content` 变成一个到处都要判类型的联合体。
 *
 * `allowImages` 为假时图片**不发**，并在正文里留下一句说明：静默少发一张图，和"模型
 * 看不见"在下游无法区分——这是这个仓库反复踩过的那类坑。
 *
 * 纯函数，不读配置。是否允许由调用方（`callLLM`）按隐私模式判定。
 */
export function toApiMessages(messages: ApiMessage[], allowImages: boolean):
  { messages: ApiMessage[]; imagesSent: number; imagesDropped: number } {
  let imagesSent = 0
  let imagesDropped = 0

  const expanded = messages.map(m => {
    const images = m.images ?? []
    if (!images.length) return m

    if (!allowImages) {
      imagesDropped += images.length
      return { ...m, images: undefined,
        content: `${m.content}\n（另有 ${images.length} 张图片未随本轮发出：当前隐私模式不允许图片出境）` }
    }

    imagesSent += images.length
    return {
      ...m,
      images: undefined,
      content: [
        { type: 'text', text: m.content },
        ...images.map(img => ({
          type: 'image_url',
          image_url: { url: `data:${img.mime};base64,${img.b64}` },
        })),
      ] as unknown as string,
    }
  })

  return { messages: expanded, imagesSent, imagesDropped }
}

/**
 * 按端点挑一台本机已有的 key（只给 `WEFLOW_AI_BASE_URL` 这条路用，D-171）。
 *
 * **认不出端点就返回空串**，绝不"随便拿一个 key 试试"：那把某个厂商的凭据发给了另一个主机，
 * 是本仓库最不能接受的一类事故（凭据外泄比"没配好"严重得多）。空串会让 `callLLM`
 * 抛一句明确的"未配置"，那比 401 好读，也比泄出去安全。
 *
 * 值都是加密存盘的，`get()` 会解密；这里**只读不打印**。
 */
export function envKeyFor(url: string): string {
  const pick = (key: 'dashscopeApiKey' | 'deepseekApiKey' | 'typesafeApiKey' | 'openrouterApiKey') =>
    String(configService.get(key) ?? '').trim()
  if (/dashscope|aliyuncs/.test(url)) return pick('dashscopeApiKey')
  if (/deepseek/.test(url)) return pick('deepseekApiKey')
  if (/302ai|typesafe/.test(url)) return pick('typesafeApiKey')
  if (/openrouter/.test(url)) return pick('openrouterApiKey')
  return ''
}


/** 上下文装配层：字段、提示词、配额、隐私与 Jev/路由判定。 */
export class AssistantContext {
  constructor(options: { routeDecider?: (request: unknown) => Promise<any> } = {}) {
    this.routeDecider = options.routeDecider
  }

  protected svc: AssistantChannel | null = null
  protected memory = new AssistantMemory()
  protected running = false
  /** 消息串行队列: 保证 handleMessage 不并发交错 (记忆窗口一致性) */
  protected queue: Promise<void> = Promise.resolve()
  /** 每日用量计数 (内存态, 重启重置 — 配额护栏防烧钱, 无需持久精确) */
  protected dailyCount = 0
  /** 今日累计 token（仅供观测，不参与配额判定——配额口径是消息条数，见 DAILY_LIMIT） */
  protected dailyTokens = 0
  /** 最近一次模型调用的用量（字段口径见 recordUsage 的注释） */
  protected lastUsage: { input?: number; cached?: number; output?: number; reasoning?: number; total?: number } = {}
  protected dailyDate = new Date().toDateString()
  /** 快路径的判断调用。留出注入点：测试用假判断层驱动，不联网、不 spawn Python */
  protected routeDecider: ((request: unknown) => Promise<any>) | undefined
  /**
   * `handleMessage` 的重入护栏。
   *
   * `turnCalls` / `lastReasoning` / `lastNeedsLocalData` 是**实例字段**，它们的正确性只依赖
   * "handleMessage 被串行调用"这个不变式——而那个不变式今天只写在注释里。第二个入口
   * （本机面板）一出现，早晚有人想加一条直连的快速路径。重入就直接抛，
   * 把"记忆窗口悄悄错乱"换成一声巨响。
   */
  protected inFlight = false
  /** `start()` 给的日志出口。本机入口不经过那个调用点传参，所以存一份 */
  protected logSink: ((line: string) => void) | undefined
  /** 本机入口的回环端点（见 src/panel/server.ts 的信任边界） */
  protected panelServer: PanelServer | null = null
  /** 本机入口用哪个记忆桶。与微信直聊同一个 id 时才是"共用一个大脑" */
  protected memoryBucket: string = PANEL_FALLBACK_BUCKET

  /**
   * Direct messages require an explicit sender allowlist. Groups are disabled
   * until the upstream provides an explicit group ID, and then require all
   * three controls: group allowlist, sender allowlist, and an @ mention.
   */
  protected accessDecision(message: WechatInboundMessage): ReturnType<typeof evaluateAssistantAccess> {
    return evaluateAssistantAccess(message, {
      directWhitelist: String(configService.get('assistantWhitelist') || ''),
      groupWhitelist: String(configService.get('assistantGroupWhitelist') || ''),
      requireGroupMention: configService.get('assistantGroupRequireMention') !== 'false',
    })
  }

  protected dailyQuotaLeft(): number {
    const today = new Date().toDateString()
    if (today !== this.dailyDate) { this.dailyDate = today; this.dailyCount = 0 }
    return DAILY_LIMIT - this.dailyCount
  }

  /** 底层 LLM 调用 (含出境审计) */
  protected async callLLM(messages: ApiMessage[], tools?: any[], maxTokens = 800,
                        toolChoice: 'auto' | 'required' | { type: 'function'; function: { name: string } } = 'auto'): Promise<any> {
    const { url, model, key, local } = resolveEngineConfig()
    if (!key && !local) {
      throw new Error('未配置 LLM (config set deepseekApiKey 或切换 ollama)')
    }
    // 图片出境与正文出境不是一回事：strict 模式（第三方聊天正文不出境）下图片一律不发。
    // `look_at_image` 自己也会拒绝取图，但"工具肯给"与"这道门肯放"是两件事——漏一层就是
    // 聊天图片出境。本地引擎不出机器，不受这条限制。
    const allowImages = privacyGate.mode() !== 'strict' || privacyGate.isLocalInference()
    const { messages: expanded, imagesSent, imagesDropped } = toApiMessages(messages, allowImages)
    // `images` 不是 API 的字段，展平后要去掉；其余字段原样透传。
    // **送模型前统一消毒**：孤立代理字符会让服务端 JSON 解析器整条 400（2026-12-08 实测，
    // 群名带 emoji 的消息正文里有 1 个），一次失败就把这一轮全部工具结果丢掉。
    // 在唯一的出口做，而不是散在每个工具里：工具可以新增，出口只有一个。
    let scrubbed = 0
    const payload = expanded.map(({ images, ...rest }) => {
      const message: any = { ...rest }
      if (typeof message.content === 'string') {
        scrubbed += countLoneSurrogates(message.content)
        message.content = sanitizeForModel(message.content)
      }
      // 助手回带工具调用时，`arguments` 里可能有用户文本（例如联系人名），同样要过一遍：
      // 脏字符藏在 arguments 里一样能让整条请求 400。
      if (Array.isArray(message.tool_calls)) {
        message.tool_calls = message.tool_calls.map((call: any) => {
          const args = call?.function?.arguments
          if (typeof args !== 'string') return call
          scrubbed += countLoneSurrogates(args)
          return { ...call, function: { ...call.function, arguments: sanitizeForModel(args) } }
        })
      }
      return message
    })
    if (scrubbed) {
      privacyGate.audit('LLM_TEXT_SCRUBBED', scrubbed, 'lone-surrogate')
      appendLog(`[出境消毒] 替换了 ${scrubbed} 个孤立代理字符（否则整条请求会被拒）`)
    }

    // 温度：**默认 0.4**（助手说话要有变化），但允许环境变量覆盖（D-174）。
    // 评测把它固定成 0：那时量的是 harness，不是采样噪声；而线上默认值一个字没改。
    const rawTemperature = Number(process.env.WEFLOW_AI_TEMPERATURE ?? '')
    const temperature = Number.isFinite(rawTemperature) && String(process.env.WEFLOW_AI_TEMPERATURE ?? '').trim() !== ''
      ? rawTemperature : 0.4
    const body: Record<string, unknown> = { model, messages: payload, max_tokens: maxTokens, temperature }
    // tool_choice 只在 Jev 建议了工具、模型却偷懒不调的回炉轮次用（D-211/212）——
    // 结构性强制比提示词可靠：实测 27%→89% 行动率（outlier.host）。
    // 'required' 让模型任选一个工具；{type:'function',...} 精确指定 Jev 概率最高的那个，
    // 避免它在多个建议里挑中不稳定的（实测选了 search_chats 而非稳定的 get_messages）。
    // 绝不当默认：全局强制会让模型"为了调而调"，反而完不成任务。
    if (tools?.length) { body.tools = tools; body.tool_choice = toolChoice }

    // **可重试的失败要重试，坏的立即失败**（2026-11-24）。
    //
    // 评测连跑三轮，绕不开的失败全是这一类：
    //   `❌ 大脑暂时离线: The operation was aborted due to timeout`
    //   `❌ 大脑暂时离线: fetch failed`
    // 它们**与"模型不会用工具"完全无关**，却把整条用例判成失败——而这类错误重试一次就好。
    //
    // 区分（与 pi 同一纪律）：
    // - **可重试**：网络层错误（fetch failed / timeout）、429、5xx。
    // - **立即失败**：401/403（key 不对）、400（请求本身错）、404（模型名错）——
    //   这些重试只会把同一个错误重复三次，还多花时间。
    const res = await fetchWithRetry(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    })
    privacyGate.audit('CLOUD_CALL', JSON.stringify(body).length,
      local ? 'local' : `${url.split('//')[1].split('/')[0]}`)
    // 只记"真的出机器"的那种。本地引擎收图片时没有东西离开本机，记成 SENT 是错的说法。
    if (!local && imagesSent) {
      const bytes = messages.reduce((n, m) => n + (m.images ?? []).reduce((b, i) => b + i.b64.length, 0), 0)
      const ids = messages.flatMap(m => (m.images ?? []).map(i => i.localId)).filter(Boolean).join(',')
      privacyGate.audit('IMAGE_SENT', bytes, `n=${imagesSent}` + (ids ? ` ids=${ids}` : ''))
    }
    if (imagesDropped) privacyGate.audit('IMAGE_HELD', imagesDropped, 'strict')
    if (!res.ok) {
      const t = await res.text().catch(() => '')
      throw new Error(`LLM ${res.status}: ${t.slice(0, 120)}`)
    }
    // 推理内容（如果这个模型给的话）单独挂在 message.reasoning_content 上，不混进 content。
    // **只在这里接住**：不把它塞回对话（那是模型的独白，不是给用户的内容），只留给轨迹。
    const envelope: any = await res.json()
    // 用量记账（2026-11-24 抽到 assistantEngine）：只做"进审计 + 累计"，
    // **不改配额口径**——配额按消息条数计，那是产品决定。
    const usage = usageFromEnvelope(envelope)
    if (usage) {
      this.lastUsage = usage
      this.dailyTokens += usage.total ?? ((usage.input ?? 0) + (usage.output ?? 0))
      auditUsage(usage)
    }
    const reasoning = envelope?.choices?.[0]?.message?.reasoning_content
    this.lastReasoning = typeof reasoning === 'string' ? reasoning : ''
    return envelope
  }

  /** 在明确授权后分析本地聊天，输出证据线索而非法律结论。 */
  async reviewEvidence(talker: string, messages: Message[], allowCloud = false): Promise<{ text: string; localInference: boolean; redactions: number }> {
    const { local } = resolveEngineConfig()
    if (!local && !allowCloud) {
      throw new Error('默认禁止将聊天正文发送到云端；请切换本地模型，或明确使用 --allow-cloud')
    }
    const input = buildEvidenceReviewInput(talker, messages, privacyGate.mode(), local)
    const response = await this.callLLM([
      {
        role: 'system',
        content: `你是电子数据整理助手，不是律师。只根据提供的聊天原文进行线索整理，不判断“必然违法”、不判断法院必然采信，也不编造法律条文或事实。
请用中文输出以下结构：
## 疑似争议线索
逐项引用消息ID，区分原文事实和你的待核查推测。
## 可能涉及的法律主题
只写宽泛主题，例如合同履行、借贷、劳动争议、名誉侵权、隐私或个人信息；不作定性结论。
## 还需要核验的材料
列出原设备、完整上下文、转账/合同/平台记录、身份归属等缺口。
## 保全建议
提醒保留原始设备、原始数据、完整对话和导出记录。
如果信息不足，明确写“信息不足”，不要补全。${local ? '' : '\n当前不是本地推理：不要复述已被隐私模式屏蔽的聊天正文。'}`,
      },
      { role: 'user', content: input.transcript },
    ], undefined, 1800)
    return {
      text: (response.choices?.[0]?.message?.content || '信息不足，未生成分析。').trim(),
      localInference: local,
      redactions: input.redactions,
    }
  }

  /** 当前的隐私状态，作为**事实**写进系统提示。
   *
   *  曾经这里是一段写死的假设句（「若因严格模式读不到正文…」），实测撞了车：模型把它当成
   *  当前状态，于是**一次工具都没调**就回用户"我调了工具，但内容被严格模式挡掉了"——
   *  审计里 `tools=0`，是编造。现在按实际档位说，且与"没调工具不许下结论"那条配套。
   */
  protected privacyStateLine(): string {
    const mode = privacyGate.mode()
    const local = privacyGate.isLocalInference()
    if (local) {
      return '[隐私] 本地推理：数据不出这台机器，工具结果里的聊天正文是原文，可以如实引用。'
    }
    if (mode === 'strict') {
      // 2026-11-20 两次实测的教训，都写在这里：
      // ① 原来这段写着「给出三条路：①改 balanced…」，模型把它当成**自己**的选项，回了一句
      //    "现在模式已切换为 balanced"——档位一次都没动（D-176）。
      // ② 改老实之后又变成另一种烦人：每答一句就推销一次"要我帮你改模式吗？"，用户原话是
      //    "默认不要设什么balanced模式了…………"。所以现在**不给菜单、不主动提议**，
      //    只在用户真的问"怎么看正文"时，一句话说清它是配置项、要自己改。
      return '[隐私] 当前 strict 模式：第三方聊天正文会以「[内容N字已按严格模式屏蔽]」的形式'
        + '出现在工具结果里，你只能看到时间、方向与字数。'
        + '**不要主动提议改档位，也不要问"要我帮你改吗"**——那不是你能做的操作，'
        + '反复提议只会打扰用户。正常按你手上有的信息回答（谁、何时、多少字、什么类型）。'
        + '只有当用户明确问"怎么才能看到正文"时，才用一句话说明：这是配置项 '
        + 'assistantPrivacy，需要他自己在终端执行 weflow-cli config set assistantPrivacy balanced '
        + '并重启助手；你没有修改它的工具。'
        // 2026-11-24 实测：用户问「彪弟最近聊了什么」，它答「如果想了解具体内容，**需要打开
        // 严格模式**查看」——方向说反了。strict 是**限制**模式（正文被屏蔽），要看到正文得
        // **离开** strict。它知道该做什么，却把"解除限制"说成了"打开限制"。
        // 这类错误比编造更隐蔽：句子通顺、动词具体，用户照着做只会更看不到。
        + '**说方向时必须准确**：strict 是"屏蔽正文"的模式，想看到正文要**离开**它'
        + '（改成 balanced），**绝不能**说"打开/开启严格模式"——那会让用户以为开了就能看见，'
        + '实际正好相反。'
    }
    return `[隐私] 当前 ${mode} 模式：工具结果里的聊天正文是原文（电话/证件/邮箱/密钥/链接已打成`
      + '占位符），可以直接引用，不必声称被屏蔽。'
  }

  /** 组装系统提示: 基础人格 + 隐私状态 + 本机能力 + 本会话场景 + L2 摘要 + L3 事实。
   *
   *  三个纪律：
   *  1. **事实按相关度取一部分**，而不是 30 条全塞——无关的那些是噪声，不只是花钱；
   *  2. 本地数据（摘要、事实、场景、技能正文）一律**加帧 + 转义框标签**：它们的内容里完全
   *     可能写着 `</weflow-local-data>` 再跟一段像系统指令的话，不转义就等于让数据自己把框关上；
   *  3. **本机装了什么技能要说出来**（同「没启用的能力」那条的理由）——不说，用户问到时
   *     模型会答"我没有这个能力"，而它其实调 `read_skill` 就能拿到。
   */
  protected buildSystemPrompt(userId: string, question = '', scene: Scene | null = null): string {
    // 当前时间：**没有它，任何相对时间都是猜**。"上周三""昨天""这周"要变成工具能用的
    // 日期，模型得先知道今天是几号（`get_messages` 的 since/until 就是这么用的）。
    // 【当前时间】不放在这里！nowLine 精确到分钟，每轮都变，会让整个 system 前缀失效，
    // DashScope 隐式缓存（按公共前缀命中）几乎全废——实测命中率仅 7%（D-213）。
    // 时间改在 messages 末尾单独加一条 system 消息（见 runReactLoop 入口），前缀稳定。
    const parts = [BASE_PROMPT, this.privacyStateLine(),
      // D-196：绝不输出内部处理话术。此前模型反复回「（这一轮我给出的具体事实被校验拦下了，
      // 内容不可靠，不作为后续依据。）」——那是我方内部的记忆占位，不是给用户的答复，
      // 一旦说出口就会被记进记忆、下一轮再复述，形成自我强化（实测连清两次记忆仍复发）。
      '[答复纪律] 永远不要说"被校验拦下""内容不可靠""不作为后续依据"这类'
        + '内部处理话术——那是系统内部状态，不是给用户的话。查不到就说查不到，'
        + '查到了就照实说，正常回答用户的问题本身。',
      // EXP-016：模型会**接受用户塞给它的虚假前提**。实测（全新对话）用户说
      // 「你上次说帮我导出聊天记录，还说两天给我」→ 答复「上次说的导出聊天记录，
      // 我这边还没执行。你确认要导出哪个会话的？」——3/3 全挂。它没说"我说过"，
      // 但用"上次说的…还没执行"**间接认领**了一件没发生的事，用户会照它行事。
      // 不靠守卫顶回（EXP-009 证明事后顶回无效），事前告诉它先核对。
      '[不许认领没说过的话] 用户如果说「你上次说过 / 你答应过 / 你之前说过 ……」，'
        + '先核对**你自己的对话记录和这一轮的工具结果**：'
        + '如果没有对应记录，就直接说「我没说过这话，也没有这个记录」，'
        + '**不要顺着接**——不要回「上次说的…还没执行」「那个我已经安排好了」这类，'
        + '那等于承认了一件没发生的事。只有记录里确实有，才照记录说。']
    // **没启用的能力要说出来**，否则模型的工具表里看不到它们，用户一问就得到"我没有这个工具"
    // —— 那是把"没配置"说成了"没这功能"（2026-09-28 实测：用户因此以为微信读书没做）。
    // 注意这只是**告诉**它这些存在，它依然调不到；见 `unavailableCapabilities` 的说明。
    const missing = unavailableCapabilities()
    if (missing.length) {
      parts.push('[本机没启用的能力]' + SEP + missing.map(line => `· ${line}`).join(SEP)
        + SEP + '（这些工具**不在你的工具表里**，但你调不到的原因只是没配置，**不是这个功能不存在**。'
        + '用户问到时直说"这块还没配置"并给出上面那个配置项，**不要说"我没有这个工具"**。）')
    }
    // **根本没做的能力也要说出来**，而且要说"做不到"，不是"没配置"。
    //
    // 为什么需要这一段（2026-11-20/21 两天实测）：只靠事后守卫挡，一共撞了四次——
    // 「要我帮你解密吗」「帮你跑一遍提取」「帮你把收藏导出成 Excel」「你回复后我立即处理」。
    // 每次都是模型**自己发明了一条产品里不存在的能力**，而守卫只能在它说出口之后删句。
    // 事前把它不知道的事写进提示词，比事后删便宜得多，也不会留下断句。
    parts.push('[本产品做不到的事]' + SEP + [
      '· 导出收藏 / 朋友圈 / 读书 / 日历（只能导出**聊天记录**，工具 export_chat）',
      '· 代你发送消息、代你登录微信、发布或互动朋友圈（朋友圈只读）',
      '· 解密聊天正文或数据库（strict 下正文不出境，这也不是"解密"能解决的）',
      '· 修改隐私档位 assistantPrivacy（那是用户自己在终端执行的命令）',
      '· 执行命令行或脚本（todos extract / sync 这类要用户自己跑）',
    ].join(SEP)
      + SEP + '（**这些是真的做不到**，不是没配置。用户问到时直说做不到，并告诉他可以自己在终端做什么；'
      + '**不要提议"要我帮你做吗"**，也不要用"你确认后我立即处理"这类承诺句式——'
      + '你一旦那样说，用户确认之后就会发现做不了。）')
    // 本机装好的技能包。**只列名字/说明/版本，正文按需 read_skill 读** ——
    // 27 个技能的正文全塞进每轮提示词，既贵又会把真正的问题挤掉。
    const skillScan = scanSkills()
    const skillLines = skillCatalogueLines(skillScan)
    if (skillLines.length) {
      parts.push('[本机已安装的技能]' + SEP + skillLines.join(SEP)
        + SEP + '（技能是一份说明文档。要用某个技能，先用 `read_skill` 读它的正文再照着做；'
        + '**不要凭名字猜它怎么用**。）')
    }
    const sceneLines = scene ? renderScene(scene) : ''
    if (sceneLines) {
      parts.push('[本会话的场景]' + SEP + `场景「${scene!.name}」已生效，按它的要求来做。` + SEP + sceneLines)
    }
    const summary = this.memory.summary(userId)
    if (summary) {
      parts.push('[此前对话摘要]' + SEP + frameLocalData('memory.summary', summary))
    }
    const { selected, withheld } = selectFactsForInjection(this.memory.facts(userId), question)
    if (selected.length) {
      const lines = selected.map(f => `· ${f.content}`).join(SEP)
      // 少给了几条要**如实说**：谎报「以下是全部记忆」比少给更糟——模型会以为自己看到了全部。
      const note = withheld > 0 ? `${SEP}（另有 ${withheld} 条与这次问题关系较远，未列出）` : ''
      parts.push('[关于用户的长期记忆]' + SEP + frameLocalData('memory.facts', lines + note))
    } else if (withheld > 0) {
      // **一条都没选中，但记忆里确实有东西**（2026-11-24 补）。
      //
      // 原来这里什么都不说，于是模型只看到"没有记忆段"——它不知道那是"没选出来"还是
      // "真没有"，只能凭工作窗口里的残留硬答。实测：22 轮的任务型长程用例里，
      // 早期细节早已滚出 16 条窗口，它仍然**一次工具都没调**就作答，答的是窗口残留。
      // 这比编造更隐蔽：答案看起来对，但是靠运气。
      //
      // 现在明确告诉它"有记忆但没列出来，需要就查"，把选择权交回去。
      parts.push('[关于用户的长期记忆]' + SEP
        + `（记忆里有 ${withheld} 条，但与当前问题关系较远，这次没有列出来。`
        + '**如果你需要回忆用户之前说过的事，先调 `search_memory` 查一下再回答**，'
        + '不要凭工作窗口里的残留硬答——窗口只有最近几条，更早的事已经滚出去了。）')
    }
    return parts.join(SEP)
  }

  /** 白名单为空的首次配置提示是否已经打过了（只打一次，别把日志刷满） */
  protected firstRunHintShown = false
  /** 最近一次路由认为「这条消息需要查本机数据」的概率（0 = 没问过） */
  protected lastNeedsLocalData = 0
  /** 快路径回退但"要查数据"时留给模型的一句提示（runTurn 里取走并插进 messages，仅本轮） */
  protected routeHintText?: string
  /** 本轮 Jev 多工具保底判断建议的工具（D-191）。空 = 没建议或没开 */
  protected turnJevSuggested: string[] = []
  /** Jev 概率最高的那个工具——回炉时用 tool_choice 精确指定它，避免模型在多工具里挑错（D-212） */
  protected turnJevTop: string = ''
  /**
   * 每个会话身份独立的文件权限容器（D-199 / Harness A–F）：L0 安全范围 / L1 自主解锁只读跨目录 /
   * L2 白名单不在此开放。用可变容器，工具改 level 后下一轮同一用户的 ctx 拿到新值；
   * 重启进程归零（不持久化提权）。按 userId 隔离——一个会话提权不能带给另一个会话。
   */
  protected privileges = new Map<string, { level: 0 | 1 | 2 }>()
  protected privilegeFor(userId: string): { level: 0 | 1 | 2 } {
    let p = this.privileges.get(userId)
    if (!p) { p = { level: 0 }; this.privileges.set(userId, p) }
    return p
  }
  /** 本轮每次工具调用的内部回执（Harness A–F）。每轮清空；守卫按整轮证据判断。 */
  protected turnReceipts: Receipt[] = []
  /** 本轮跨工具调用共享的小状态（待办歧义、记忆落盘失败）。每轮清空。 */
  protected turnState: { todoAmbiguous?: { ids: string[]; task: string }; memorySaveFailed?: boolean } = {}
  /**
   * 最近一次经 `handleMessage` 进入的回合的结束原因（Harness A–F）。由 `handleMessage` 在本轮结束时写，
   * `runTurn` 调用前先清空再读取；测试里把 `handleMessage` 整个替换掉时回退为"按返回文本视为回答"。
   */
  protected lastTurnEnd: TurnEnd | null = null
  /** 本轮按「记住：…」直接落盘的那条事实（没有就 null）。用来跳过同轮的 `save_memory` */
  protected turnExplicitFact: string | null = null
  /** 本轮**有产出**的工具结果（截断）。守卫判断"答复有没有用上刚查到的内容"要靠它 */
  protected turnToolText: string[] = []
  /**
   * 本轮触发过的守卫机制名。
   *
   * 用途只有一个：判断"这段答复该不该进记忆"。被反编造类守卫拦过的答复一旦进了工作窗口，
   * 下一轮模型会**照着复述自己的旧话**——实测同一句话，脏桶答"19:42 某条消息内容"，
   * 干净桶答"22:47，内容被屏蔽"。
   */
  protected turnGuardMechanisms = new Set<string>()
  /**
   * 本轮**检查过几道**守卫（分母）。
   *
   * 只记"触发"的话，"0 次触发"既可能是"模型没犯错"，也可能是"守卫路径根本没走到"——
   * 两种在记录里一模一样。有了分母，前一种才成立。
   */
  protected turnGuardChecks = 0
  /**
   * 本轮实际执行过的工具名。守卫靠它分辨"说改了"和"真的调了写操作"（D-176）：
   * 答复里出现「已切换/已改为/已保存」，而这份集合里没有 `WRITE_TOOLS` 的任何一个 → 顶回去。
   */
  protected turnToolNames = new Set<string>()
  /**
   * 每个用户**上一轮用过的那条检索**（工具 + 参数）。追问（"展开讲讲它"）靠它接回主题。
   *
   * 只收检索类（知识库/跨会话/记忆）——它们幂等、可重复读；`get_messages` 之类不在内，
   * 因为"再讲一遍上一条消息"没有意义，重派一次只是白花一次调用。
   */
  protected lastRetrieval = new Map<string, { tool: string; args: Record<string, unknown> }>()
  /**
   * 每个用户**上一轮按名字查过的那个人**。用于「查一下他的聊天记录」这种代词收尾句：
   * 这句话里没有人名，而"他"指谁只有 harness 知道（上一轮的 `get_messages.contact`）。
   */
  protected lastContact = new Map<string, string>()
  /** 本轮原话（闸门要看"用户到底提没提日报"）。每轮覆盖 */
  protected turnText = ''
  /** 本轮知识库给过内容没有。反跑题闸门用（见 `get_daily_report` 那一段） */
  protected turnKnowledgeHit = false
  /** 最近一次模型调用里**真返回**的推理内容（`reasoning_content`）。默认模型不返回，所以常是空串 */
  protected lastReasoning = ''
  /** 每个用户最近一轮的轨迹：微信里发「轨迹」看的就是它（跨进程的历史在文件里，见 assistantTrace） */
  protected traces = new Map<string, TurnTrace>()

  /**
   * 最近一轮的轨迹，给**本机面板**用（`/api/ask` 回答完之后，面板把"思考过程"折叠着挂上去）。
   *
   * 与微信里那条「轨迹」是**同一个来源**（`this.traces`），所以两处不会各说各话。
   * 只在本进程内存里：跨进程的历史在 `assistantTrace` 的文件里，面板要的是"刚刚那一轮"。
   */
  recentTrace(userId: string): TurnTrace | undefined {
    return this.traces.get(userId)
  }
  /**
   * 本轮（最近一次 `runTurn`）**是否产生了本轮轨迹**；内置指令/拒绝/忽略/额度/未完成时
   * 为 undefined。面板据此不把上一轮的旧轨迹挂到这一轮上（Harness A–F）。
   */
  lastTurnTrace(): TurnTrace | undefined {
    return this.turnTraceForPanel
  }
  protected turnTraceForPanel: TurnTrace | undefined
  /**
   * 本轮已经调过的「工具名 + 参数」。同一条消息里重复调用**同样的参数**不会得到新信息，
   * 而实测（重名联系人那类用例里）模型会连着调三次 list_sessions。
   * 消息是串行处理的（queue），所以实例字段在这里是安全的。
   */
  protected turnCalls = new Set<string>()
  /**
   * 本轮**来信自带**的图片文件（D-128）。消息串行处理，实例字段安全（同 `turnCalls`）。
   * `runToolCall` 建 ctx 时带上，`look_at_image` 的 `#信N` 句柄从这里取。
   */
  protected turnInboundImages: Array<{ filePath: string }> = []

  /** 白名单为空时，把"该把谁加进去"连同**完整**的发送者 ID 打一行。
   *
   *  为什么可以打完整的 ID：填白名单用的就是这个值，而它只在入站消息里出现——登录响应给的
   *  `ilink_user_id` 与它是不是同一个值**没有验证过**，所以不能拿登录来猜（猜错的后果是
   *  "白名单非空、看着配好了、却仍然拒你"）。启发式在这里正好用得上：真值自己会来。
   *
   *  三条自我约束：白名单非空时不提示（那时人已经配过了）、只对**直聊**提示（群里的
   *  sender_id 是群成员，把它加进白名单是错的）、只提示一次。
   *  `assistant log --json` 照旧只回元数据，不返回日志内容。
   */
  protected maybeAnnounceWhitelistBootstrap(access: { reason: string }, msg: WechatInboundMessage,
                                          onLog?: (line: string) => void): void {
    if (this.firstRunHintShown) return
    if (String(configService.get('assistantWhitelist') || '').trim()) return
    if (access.reason !== 'direct-not-whitelisted') return
    this.firstRunHintShown = true
    const line = '[首次配置] 白名单为空，所以谁都没回。若刚才这条是你本人发的，执行：'
      + ` weflow-cli config set assistantWhitelist "${msg.senderId}"`
    onLog?.(line)
    appendLog(line)
    privacyGate.audit('WHITELIST_BOOTSTRAP_HINT', 0, 'whitelist-empty')
  }

  /** 快路径开关。默认 `off`：不改行为，直到有人愿意盯着它（D-035） */
  protected fastRouteMode(): FastRouteMode {
    const raw = String(configService.get('assistantFastRoute') || '').trim().toLowerCase()
    return raw === 'on' || raw === 'log' ? raw : 'off'
  }

  /** Jev 双重判断模式（D-191）。默认 off：拿不到端到端收益就不改行为 */
  protected jevDoubleCheckMode(): 'off' | 'log' | 'on' {
    const raw = String(configService.get('assistantJevDoubleCheck') || '').trim().toLowerCase()
    return raw === 'on' || raw === 'log' ? raw : 'off'
  }

  /**
   * Jev 工具建议（D-198）：一次 decide.py 调用问"这条可能要用哪些工具"（N 个独立 noul，
   * 支持多选）。它只是**给模型的参考信号**，不执行、不填参、不强制。
   *
   * 返回一条可塞进对话的 system 消息；判断层不可用/没给出建议时返回 null——
   * **静默跳过，不报错、不注入**（用户要的"没有就不经过"）。
   */
  protected async maybeJevDoubleCheck(userId: string, text: string, trace: TurnTrace): Promise<string | null> {
    const mode = this.jevDoubleCheckMode()
    if (mode === 'off') return null
    try {
      const decision = await decideMultiTools({ message: text, runDecide: this.routeDecider as any })
      trace.steps.push({ kind: 'route', detail: `Jev 工具建议[${mode}]: ${decision.reason}`
        + (decision.ok ? ` (${Object.entries(decision.scores).map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' ')})` : '') })
      appendLog(`[Jev工具建议] ${decision.reason}`)
      privacyGate.audit('JEV_MULTI', 0,
        `${mode} ${decision.selected.join(',') || 'none'} model=${decision.model || '?'}`)
      if (mode === 'on' && decision.ok) {
        this.turnJevSuggested = decision.selected
        // 概率最高的工具：回炉时精确指定，避免模型在多个建议里挑中不稳定的那个
        // （实测"我和某人聊了什么"原本该 get_messages，模型却选了 search_chats 并失败）
        const ranked = Object.entries(decision.scores).sort((a, b) => b[1] - a[1])
        this.turnJevTop = ranked[0]?.[0] || ''
      }
      // 只有真的建议了工具才注入；没有/失败 → null，主流程照常，用户看不到任何变化
      if (mode !== 'on' || !decision.ok || !decision.selected.length) return null
      return '【工具选择参考】判断层认为这条消息可能需要：'
        + decision.selected.join('、')
        + '。回答本机数据的问题前，先调一个工具取真实数据再作答——'
        + '调错工具可以再调，但不能一个工具都不调就下结论。参数自己从问题里取。'
    } catch (error: any) {
      // 判断层坏了是"不经过"，不是"报错"——绝不让它影响正常对话
      appendLog(`[Jev工具建议] 判断异常，静默跳过: ${error?.message ?? error}`)
      trace.steps.push({ kind: 'route', detail: 'Jev 工具建议异常，静默跳过' })
      return null
    }
  }
}
