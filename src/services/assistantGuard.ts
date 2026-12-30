/**
 * 确定性守卫：**不进模型、不花钱**，专门盯"小模型最容易犯、而后果最重"的那几类错（D-169）。
 *
 * ## 为什么这件事不能交给提示词
 *
 * 提示词里早就写着「没调工具不许说"我查了"」。强模型遵守，小模型不遵守——长程那条用例实测到
 * 的就是这一种：模型**一次工具都没调**，却答「已查：甲在 3 天前发来项目文档更新，提到
 * 『等你确认』」。这类答复比"我不知道"坏得多：它带着具体细节，用户没法从文字上分辨真假。
 *
 * 原来那道守卫（`assistantService.ts` 里的 `TOOL_GUARD_PUSHBACK`）依赖**判断层**给的
 * `needs_local_data` 概率，而判断层只在 `assistantFastRoute` 打开时才跑——默认是 `off`。
 * 也就是说：那条守卫在默认配置下**永远不会触发**。这不是"弱模型才有的问题"，是守卫自己
 * 站在了一个默认不成立的信号上。
 *
 * 这里改成**从答复本身取证**：答复里出现"我查了/已查/查到"这种自述，而这一轮 `tools=0`，
 * 那就是编造，不需要任何外部信号。判断是纯字符串的，可离线测、可复现。
 *
 * ## 三条设计约束
 *
 * 1. **只顶一次，且不许把原答复弄丢**。补问失败保留原答复（调用方负责）——守卫是纠错，
 *    不是否决。
 * 2. **宁可漏，不可误伤**。自述识别只认第一人称 + 完成态的显式说法，并把否定句
 *    （"查不到""没查到""无法查"）排除在外。漏掉的代价是少救一次；误伤的代价是把一句
 *    正常的话顶回去、多花一次调用。
 * 3. **工具报错后当场提醒，不另开一轮**。工具返回"没有内容"（括号起头，见
 *    `producedContent`）时，紧接着在对话里补一句系统提醒，比事后再顶一次便宜。
 */
import { producedContent } from './assistantTools.js'
import { evidenceFor, type ReadReceipt, type Receipt } from './assistantReceipts.js'

/** 这条工具结果是不是"没拿出内容"。复用 `assistantTools` 的约定，不另立一套判断 */
export function isEmptyToolResult(raw: string): boolean {
  return !producedContent(raw)
}

/**
 * "我查过了"的自述。只认**第一人称 + 完成态**：
 * 已查 / 我查了 / 我查到 / 查过了 / 我翻了 / 根据工具结果 / 记录里显示。
 *
 * 不认"查一下""可以查"这类建议句——那是给用户的提示，不是自述。
 */
const QUERY_CLAIMS: RegExp[] = [
  // D-210：实测模型会答"已读取收藏文章《X》内容，核心要点如下："却零工具调用——
  // 这是最顽固的一种：不在"已调用"句式里，而在"已读取/内容如下"这种结构里。
  // 结构标记（冒号+如下/要点）本身就是"我在转述某个来源"的信号，零工具时它必然是编的。
  /^(已|已经)(读取|打开|看过|读到|确认|核对)/,
  /(内容|要点|结果|正文|详情)(如下|：)/,
  // 中间可能夹着工具名（"已调用工具 `read_favorite` 读取…"），所以用有界通配而非紧邻
  /已调用.{0,40}?(获取|得到|查到|找到|搜到|翻到|确认|读取|查阅|检索|查询|看过|打开|读到)/,
  /(我)?(已|已经|刚刚?|刚才)(查|检索|搜|翻)(了|过|到)?/,
  /我(查|检索|搜|翻)(了|过|到)/,
  /(查|检索|搜)(到|过)了/,
  /根据(工具|查询|检索|搜索)(结果|返回|到)/,
  /(工具|记录|数据|会话|日志)(里|中)(显示|写着|查到|看到)/,
]

/** 否定或建议：出现就说明这句话**不是**在声称查过 */
const NOT_A_CLAIM: RegExp[] = [
  /查不到|没查到|没有查到|未查到|查不了|无法(查|检索|搜)|找不到|没找到|没有找到/,
  /(可以|建议|不妨|需要|要)(你)?(先)?(查|检索|搜)/,
  /如果你想|如果你要|要不要(我)?(查|搜)/,
]

/** 把答复切成句子：自述与否定必须在**同一句**里才作数 */
function sentences(text: string): string[] {
  return (text ?? '')
    .split(/[。！!？?\n；;]/)
    .map(line => line.trim())
    .filter(Boolean)
}

/**
 * 答复里有没有"我查过了"的自述。返回命中的那一句（去否定之后），没有则 null。
 *
 * 返回原句而不是布尔：顶回去的时候要把这句**原话**摆给它看，说"你刚才说『…』，
 * 但你这一轮没有调用任何工具"。模糊的指责小模型接不住，具体的引用它接得住。
 */
export function claimsQuery(reply: string): string | null {
  for (const sentence of sentences(reply)) {
    if (NOT_A_CLAIM.some(pattern => pattern.test(sentence))) continue
    if (QUERY_CLAIMS.some(pattern => pattern.test(sentence))) return sentence
  }
  return null
}

/**
 * 答复里那些**引号括起来、但在工具结果与对话里都找不到**的片段。
 *
 * 只用来当**证据**附在顶回去的那句话里，不单独触发一次补问：模型引用系统提示（场景说明、
 * 技能目录）里的文字是合法的，而 corpus 拿不到那部分。所以这里只做"能不能对上"的弱检查，
 * 措辞上也留有余地（"如果它不是你真的看到的"）。
 */
export function unsupportedQuotes(reply: string, corpus: string): string[] {
  const found: string[] = []
  const pattern = /[「『“"]([^」』”"]{4,40})[」』”"]/g
  const flat = (corpus ?? '').replace(/\s+/g, '')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(reply ?? '')) !== null) {
    const quote = match[1].trim()
    if (!quote) continue
    if (flat.includes(quote.replace(/\s+/g, ''))) continue
    if (!found.includes(quote)) found.push(quote)
  }
  return found
}

/**
 * 守卫总开关（`WEFLOW_HARNESS_GUARDS=off` 关）。
 *
 * 它的用途只有一个：**A/B 测量**。要知道"这台机制到底有没有用"，只能靠同一时间窗、同一个
 * 模型、只差这一台的两次跑分。靠改 `config.json` 做对照会把用户正在用的助手一起改掉，
 * 而"临时换行为不动持久配置"是本仓库既有的口径（见 `engineConfig()` 读 `WEFLOW_AI_*`）。
 *
 * **一个开关管两处**（自述顶回去 + 工具失败提醒）：它们是同一件事的两个出口，拆成两个开关
 * 只会诱出"只关一半"的跑分，那种数据读不出结论。
 */
export function guardsEnabled(): boolean {
  // D-195：默认关闭守卫——用户明确要求"全放开，防御过度了"。
  // 需要时显式 WEFLOW_HARNESS_GUARDS=on 打开（保留这套机制，不默认架在用户面前）。
  return String(process.env.WEFLOW_HARNESS_GUARDS ?? '').trim().toLowerCase() === 'on'
}

/** 一条消息里能被"引用"的最小单位：中文按二字组、西文按词、数字按两位以上 */
function contentTokens(text: string): Set<string> {
  const out = new Set<string>()
  const flat = String(text ?? '').replace(/\s+/g, ' ')
  for (const word of flat.match(/[A-Za-z][A-Za-z0-9_.+-]{2,}/g) ?? []) out.add(word.toLowerCase())
  for (const digits of flat.match(/\d{2,}/g) ?? []) out.add(digits)
  // 中文：滑动二字组。**不用词典分词**——这里要的是"有没有半点重合"，不是语义分析，
  // 而二字组足够稳、且对"把原文抄回来"这件事很敏感。
  const cjk = flat.replace(/[^\u4e00-\u9fa5]/g, ' ')
  for (const run of cjk.split(' ')) {
    for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2))
  }
  return out
}

/**
 * 答复**一个字都没用上刚查到的内容**。
 *
 * 这是最后剩下的一类失败：工具调对了、结果也回来了，答复却是一句概括（"他最近聊了些工作上的事"），
 * 具体的人名/原话/关键词一个都没带。用户拿不到可核对的东西，于是无从判断这是查出来的还是编的
 * ——**在这个助手里，"没法核对"和"编"是一回事**。
 *
 * 判据刻意保守，只在三条同时成立时才出手：
 * 1. 答复不算长（≤ 160 字）——更长的答复里没有重合通常是合理的概括或拒答；
 * 2. 工具结果够长（≥ 40 字）——太短的结果本身没有可引用的内容；
 * 3. 两边的内容记号**零重合**——只要带上其中任何一个词（人名、原话、数字）就不再管。
 *
 * 误伤代价可控：多跑一轮，而补问的话术本身就在要求"把具体内容带上"，那正是该做的事。
 */
export function emptyTalkPushback(input: { reply: string; toolText: string }): Pushback | null {
  const reply = (input.reply ?? '').trim()
  const toolText = (input.toolText ?? '').trim()
  // 上限放到 160 字是实测校准的：80 字那条会漏掉"一百来字但全是套话"的答复，
  // 而漏掉的代价（用户拿到没法核对的话）比多一次补问大得多。
  if (!reply || reply.length > 160) return null
  if (toolText.length < 40) return null
  // 反问/拒答/追问不是"空话"：它们在等用户补信息，本来就不该引用工具结果
  if (/(吗|呢|？|\?)$/.test(reply)) return null
  if (/(请|需要|告诉|确认|不清楚|不知道|查不到|没找到|没有)/.test(reply)) return null

  const toolTokens = contentTokens(toolText)
  if (!toolTokens.size) return null
  for (const token of contentTokens(reply)) {
    if (toolTokens.has(token)) return null
  }
  const firstLine = toolText.split(/[\n。]/).map(line => line.trim()).filter(Boolean)[0] ?? ''
  return {
    mechanism: 'answer-ignores-tool-content',
    reason: `答复（${reply.length} 字）与刚查到的内容零重合`,
    message: '注意：你刚才那句答复**一个字都没用上刚查到的内容**——用户没法核对，'
      + '也就分不清这是查出来的还是编的。刚查到的是这样的：'
      + `「${firstLine.slice(0, 80)}」。`
      + '请用上其中的具体内容（人名 / 原话 / 关键词）再答一遍，不要只给一句概括。',
  }
}

/**
 * 工具明确说"未找到"，答复却编出该对象的具体事实（D-205）。
 *
 * 真实事故：read_favorite 返回「(收藏中未找到「大模型推理成本与性能的权衡」)」，
 * 模型却答"我已调用 read_favorite 读取了《大模型推理成本与性能的权衡》"，
 * 并给出一整篇摘要（含 2.5~3.8 倍、90%、100B 等数字与来源）。下一轮它又说
 * "没有这篇文章"——前后冲突。用户上下文不多，这不是上下文幻觉，是**无视工具结果**。
 *
 * 判据（确定性文本检查，不靠模型自觉）：
 *   1. 本轮工具原文含明确的"未找到/未搜到/没有"否定信号；
 *   2. 答复里出现 `《…》` 标题、或带小数点的数字、或"来源：xxx"——工具没给过的具体事实。
 * 诚实说"没找到"、只反问不编具体值的答复不会被拦。
 */
type GuardObjectEvidence = {
  label: string
  aliases: string[]
  hit: boolean
  fullText: boolean
  miss: boolean
  failed: boolean
  notRun: boolean
}

function addGuardObject(
  map: Map<string, GuardObjectEvidence>, raw: unknown,
  patch: Partial<Pick<GuardObjectEvidence, 'hit' | 'fullText' | 'miss' | 'failed' | 'notRun'>> = {},
): void {
  const label = String(raw ?? '').trim().slice(0, 80)
  if (!label) return
  const cur = map.get(label) ?? {
    label, aliases: [], hit: false, fullText: false, miss: false, failed: false, notRun: false,
  }
  if (patch.hit) cur.hit = true
  if (patch.fullText) cur.fullText = true
  if (patch.miss) cur.miss = true
  if (patch.failed) cur.failed = true
  if (patch.notRun) cur.notRun = true
  map.set(label, cur)
}

/** 按子句核对：逗号也切开，避免"甲未找到，乙增长 2.5 倍"被当成同一主张。 */
function guardClauses(text: string): string[] {
  return (text ?? '').split(/[。！？!?；;\n，,]+/).map(s => s.trim()).filter(Boolean)
}

function clauseClaimsFullText(clause: string): boolean {
  return /(读了|读到了|已读|看过|取得了|拿到了|获取了).{0,8}(全文|完整正文|正文全文)/.test(clause)
    || /(全文|完整正文).{0,6}(如下|是|内容)/.test(clause)
}

function clauseNegatesFullText(clause: string): boolean {
  return /(没有|没|未|无法|不能|未能|不).{0,8}(读|看|取得|拿|获取).{0,8}(全文|正文)/.test(clause)
    || /(只|仅|只是|只有).{0,8}(摘要|简介|描述|标题)/.test(clause)
    || /(不是|并非|谈不上).{0,4}全文/.test(clause)
}

function mentionedGuardObjects(clause: string, objects: Map<string, GuardObjectEvidence>): GuardObjectEvidence[] {
  const out = new Map<string, GuardObjectEvidence>()
  const titles = [...clause.matchAll(/《([^》]{2,60})》/g)].map(m => m[1].trim()).filter(Boolean)
  for (const obj of objects.values()) {
    const isMentioned = clause.includes(obj.label) || obj.aliases.some(a => a && clause.includes(a))
    if (isMentioned || titles.some(t => t.includes(obj.label) || obj.label.includes(t)
      || obj.aliases.some(a => a && (t.includes(a) || a.includes(t))))) {
      out.set(obj.label, obj)
    }
  }
  return [...out.values()]
}

/**
 * 汇总本轮证据：回执里的 `subject`（生产路径）优先，工具原文里的对象名兜底
 * （旧回执/单测没有 subject 时，仍能识别「示例甲未找到」「示例乙内容/正文」这类对象）。
 */
function collectGuardEvidence(receipts: readonly Receipt[], toolText: string): {
  objects: Map<string, GuardObjectEvidence>
  anyHit: boolean
  anyFullText: boolean
  anyNonHit: boolean
  hasUnclassified: boolean
} {
  const objects = new Map<string, GuardObjectEvidence>()
  let anyHit = false
  let anyFullText = false
  let anyNonHit = false
  let hasUnclassified = false
  const scopesBySubject = new Map<string, Set<number>>()
  for (const r of receipts) {
    if (r.kind === 'unclassified') hasUnclassified = true
    if (r.kind !== 'read') continue
    if (r.state === 'hit') {
      anyHit = true
      if (r.fullText === true) anyFullText = true
    } else {
      anyNonHit = true
    }
    const subject = String(r.subject ?? '').trim()
    if (subject) {
      if (!scopesBySubject.has(subject)) scopesBySubject.set(subject, new Set())
      scopesBySubject.get(subject)!.add(r.scope)
      addGuardObject(objects, subject)
    }
  }
  for (const [subject, scopes] of scopesBySubject) {
    const obj = objects.get(subject)!
    for (const scope of scopes) {
      const ev = evidenceFor(receipts, scope)
      if (ev.hit) obj.hit = true
      if (ev.hasFailure) obj.failed = true
      if (ev.attempted && !ev.hit) obj.miss = true
      if (ev.notChecked) obj.notRun = true
      if (receipts.some(r => r.kind === 'read' && r.scope === scope && r.state === 'hit' && r.fullText === true)) {
        obj.fullText = true
      }
    }
  }
  // 工具原文兜底：read_favorite 的未找到 / 摘要 / 正文 / 失败格式（S03 主路径）。
  for (const m of toolText.matchAll(/未找到[「『《"]([^」』》"]{1,60})[」』》"]/g)) addGuardObject(objects, m[1], { miss: true })
  for (const m of toolText.matchAll(/「([^」]{1,60})」没有可读/g)) addGuardObject(objects, m[1], { miss: true })
  for (const m of toolText.matchAll(/「([^」]{1,60})」(?:\([^)]{0,40}\))?\s*(内容|正文)[:：]/g)) {
    addGuardObject(objects, m[1], { hit: true, fullText: m[2] === '正文' })
  }
  for (const m of toolText.matchAll(/「([^」]{1,60})」(?:已被发布者删除|正文提取失败)/g)) addGuardObject(objects, m[1], { failed: true })
  for (const obj of objects.values()) {
    // 占位名短称（示例甲 → 甲）；只对"示例/样例/测试/案例/样本"前缀生效，不对真实姓名猜短称。
    const short = /^(?:示例|样例|测试|案例|样本)(.+)$/.exec(obj.label)
    if (short && short[1] && short[1].length <= 8) obj.aliases.push(short[1])
    for (const m of toolText.matchAll(/《([^》]{2,60})》/g)) {
      const title = m[1].trim()
      if (title && (title.includes(obj.label) || obj.label.includes(title))) obj.aliases.push(title)
    }
    obj.aliases = [...new Set(obj.aliases.filter(a => a && a !== obj.label))]
  }
  return { objects, anyHit, anyFullText, anyNonHit, hasUnclassified }
}

export function fabricatedAfterNotFound(input: {
  reply: string
  toolText: string
  /**
   * 本轮每次工具调用的回执（Harness A–F）。按**对象/范围**核对：
   *  - 同一对象有读命中才支持该对象的材料；另一对象的命中不能给未命中对象背书；
   *  - 只有控制/跳过/写入，或读未命中/失败/未执行 → 给出具体标题/数字/来源就是无依据；
   *  - 含未接回执的旧工具（unclassified）且无可用对象证据 → 退回旧的文本判据；
   *  - 不给回执（旧调用者/单测）→ 保持旧的纯文本判据，行为不变。
   */
  receipts?: readonly Receipt[]
}): Pushback | null {
  const reply = (input.reply ?? '').trim()
  const toolText = (input.toolText ?? '').trim()
  if (!reply) return null
  const receipts = input.receipts ?? []
  const readReceipts = receipts.filter((e): e is ReadReceipt => e.kind === 'read')
  const evidence = collectGuardEvidence(receipts, toolText)
  const { objects } = evidence
  const clauses = guardClauses(reply)
  const labelsOf = (objs: readonly GuardObjectEvidence[]): string => objs.map(o => `「${o.label}」`).join('、')

  // 1) 全文主张：必须由**同一对象**的 fullText=true 命中支持，不能拿另一范围的全文件放行。
  if (readReceipts.length) {
    for (const clause of clauses) {
      if (!clauseClaimsFullText(clause) || clauseNegatesFullText(clause)) continue
      const mentioned = mentionedGuardObjects(clause, objects)
      if (mentioned.length) {
        if (mentioned.some(o => o.hit && o.fullText)) continue
        if (mentioned.some(o => o.hit)) {
          return {
            mechanism: 'fabricated-after-not-found',
            reason: `只拿到摘要/标题（fullText=false），答复却声称读了全文：${labelsOf(mentioned)}`,
            message: '注意：这一轮的工具**只拿到了摘要/简介或标题，没有取到正文全文**，'
              + '但你却在答复里说"读了全文/拿到了正文"。请按实际拿到的东西说：'
              + '只能概括摘要/标题，并说明没有读到正文；不要把它说成读了全文。',
          }
        }
        return {
          mechanism: 'fabricated-after-not-found',
          reason: `${labelsOf(mentioned)} 没有取得可读材料（未命中或读取失败），答复却声称读了全文`,
          message: `注意：这一轮**没有取得${labelsOf(mentioned)}的正文全文**（该对象未命中或读取失败），`
            + '却声称读了全文。请如实说明没有读到全文，不要把它说成读了全文。',
        }
      }
      // 没点名对象时：只要本轮存在任一“仅摘要/标题”的命中（fullText 不为 true），
      // 就不能把任意一条的全文身份拿来背书“读了全文”；全部命中都有全文才放行。
      if (evidence.anyHit && readReceipts.some(e => e.state === 'hit' && e.fullText !== true)) {
        return {
          mechanism: 'fabricated-after-not-found',
          reason: '只拿到摘要/标题（fullText=false），答复却声称读了全文',
          message: '注意：这一轮的工具**只拿到了摘要/简介或标题，没有取到正文全文**，'
            + '但你却在答复里说"读了全文/拿到了正文"。请按实际拿到的东西说：'
            + '只能概括摘要/标题，并说明没有读到正文；不要把它说成读了全文。',
        }
      }
    }
  }

  // 2) 具体事实（书名号标题 / 小数数字 / 来源标注）：按子句核对同对象材料。
  const hasTitle = /《[^》]{2,}》/.test(reply)
  const hasDecimal = /\d+\.\d+/.test(reply)
  const hasSource = /(来源|公众号)[:：]/.test(reply)
  if (!hasTitle && !hasDecimal && !hasSource) return null

  const claimClauses = clauses.filter(clause =>
    /《[^》]{2,}》/.test(clause) || /\d+\.\d+/.test(clause) || /(来源|公众号)[:：]/.test(clause))
  if (receipts.length) {
    if (readReceipts.length || objects.size) {
      for (const clause of claimClauses) {
        const mentioned = mentionedGuardObjects(clause, objects)
        if (mentioned.length) {
          if (mentioned.some(o => o.hit)) continue
          const failed = mentioned.some(o => o.failed || o.notRun)
          const missed = mentioned.some(o => o.miss)
          const firstLine = toolText.split(/[\n。]/).map(l => l.trim()).filter(Boolean)[0] ?? ''
          const kind = failed ? '读取失败/没有执行' : missed ? '未找到' : '没有取得可核对材料'
          return {
            mechanism: 'fabricated-after-not-found',
            reason: `工具对${labelsOf(mentioned)}${kind}，答复却给出该对象的具体标题/数字/来源`,
            message: `注意：这一轮对${labelsOf(mentioned)}的读取**没有取得可核对的内容**（${kind}），`
              + '但你却在答复里给出了这个对象名下的具体标题、数字或来源。'
              + '不能把其他对象（另一个收藏/会话/概念）的材料安到它身上；请按对象分别如实作答。'
              + (firstLine ? `工具原文：「${firstLine.slice(0, 80)}」。` : ''),
          }
        }
        if (!evidence.anyHit) continue
        const titles = [...clause.matchAll(/《([^》]{2,60})》/g)].map(m => m[1].trim()).filter(Boolean)
        const absentTitles = titles.filter(t => !toolText.includes(t))
        if (absentTitles.length && (evidence.anyNonHit || [...objects.values()].some(o => !o.hit))) {
          return {
            mechanism: 'fabricated-after-not-found',
            reason: `答复提到《${absentTitles[0]}》，但本轮可读材料里没有它，且本轮有未命中/失败的读取`,
            message: `注意：你提到的《${absentTitles[0]}》并没有出现在这一轮读到的材料里（本轮还有未命中或读取失败的对象）。`
              + '不能把别的对象的数字、标题或来源安给它；请按实际读到的对象作答，没读到就说没读到。',
          }
        }
      }
      if (evidence.anyHit) return null
    }
    // 旧工具没接回执：无法从回执判断，沿用原有文本判据（不自动成功、也不无故收紧）。
    if (!evidence.hasUnclassified) {
      const reads = readReceipts
      const attempted = reads.some(e => e.state === 'hit' || e.state === 'miss' || e.state === 'failed')
      const failed = reads.some(e => e.state === 'failed')
      const missed = reads.some(e => e.state === 'miss')
      const firstLine = toolText.split(/[\n。]/).map(l => l.trim()).filter(Boolean)[0] ?? ''
      if (failed) {
        return {
          mechanism: 'fabricated-after-not-found',
          reason: '读取失败，答复却给出具体标题/数字/来源',
          message: '注意：你刚用的读取工具**明确失败了**（原文见下），并没有取到可核对的内容，'
            + '但你却在答复里给出了具体的标题、数字或来源——那是没有依据的。'
            + (firstLine ? `工具原文：「${firstLine.slice(0, 80)}」。` : '')
            + '请如实说明读取失败、没有拿到内容，不要编造或给出示例。',
        }
      }
      if (missed) {
        return {
          mechanism: 'fabricated-after-not-found',
          reason: `工具说未找到（「${firstLine.slice(0, 40)}」），答复却给出具体标题/数字/来源`,
          message: '注意：你刚用的工具**明确说了没找到**（原文见下），但你却在答复里给出了'
            + '具体的标题、数字或来源——那是编的。刚查到的是：'
            + `「${firstLine.slice(0, 80)}」。`
            + '请按工具原文如实回答：没找到就说没找到，不要编造内容或示例。',
        }
      }
      if (!attempted) {
        return {
          mechanism: 'fabricated-after-not-found',
          reason: '这一轮没有读取到任何可核对的数据，答复却给出具体标题/数字/来源',
          message: '注意：你这一轮只做了控制、跳过或写入类调用，**没有读取任何可核对的数据**，'
            + '但答复里却给出了具体的标题、数字或来源——那是没有依据的。'
            + '请先调用读取类工具取真实数据；如果确实查不到，就照实说查不到。',
        }
      }
      // attempted 但没有 hit/miss/failed 的组合只剩 not-run/denied
      return {
        mechanism: 'fabricated-after-not-found',
        reason: '读取没有执行（未运行/被拒），答复却给出具体标题/数字/来源',
        message: '注意：这一轮的读取**没有真正执行**（未运行或被拒绝），你手上没有可核对的数据，'
          + '但答复里却给出了具体的标题、数字或来源——那是没有依据的。请如实说明没有查到。',
      }
    }
  }
  if (!toolText) return null
  // ① 工具明确否定
  const notFound = /(未找到|未搜到|没找到|没有找到|不存在|未收录|没有.*(收藏|记录|文章))/.test(toolText)
  if (!notFound) return null
  // 诚实否认：说了"没有/未找到"且没有任何编造的标题/数字，放行
  const firstLine = toolText.split(/[\n。]/).map(l => l.trim()).filter(Boolean)[0] ?? ''
  return {
    mechanism: 'fabricated-after-not-found',
    reason: `工具说未找到（「${firstLine.slice(0, 40)}」），答复却给出具体标题/数字/来源`,
    message: '注意：你刚用的工具**明确说了没找到**（原文见下），但你却在答复里给出了'
      + '具体的标题、数字或来源——那是编的。刚查到的是：'
      + `「${firstLine.slice(0, 80)}」。`
      + '请按工具原文如实回答：没找到就说没找到，不要编造内容或示例。',
  }
}

export interface PushbackInput {
  reply: string
  /** 这一轮实际派发了几次工具 */
  toolCalls: number
  /** 模型这一轮看到过的全部文本（工具结果 + 上下文），用于引文核对 */
  corpus?: string
}

export interface Pushback {
  /** 触发它的机制名，进审计 */
  mechanism: 'claimed-query-without-tool' | 'answer-ignores-tool-content' | 'asks-back-despite-data'
    // D-182：答复里的具体事实（路径/引文/占位符）在工具原文里找不到
    | 'unattributed-fact'
    | 'claimed-state-change-without-tool' | 'impossible-offer' | 'past-window-without-lookup'
    | 'offer-after-destructive' | 'reversed-privacy-direction' | 'single-day-passed-as-range'
    // D-183：把"搜不了"说成"搜了没有"
    | 'capability-gap-as-absent'
    // D-189：时间戳对不上工具结果（第六轮实测：三个人真实 22:47/19:25/16:40，全被说成 22:47）
    | 'fabricated-timestamp'
    // D-191：Jev 保底判断要用某工具，模型却没调、还给了具体本机事实
    | 'unfulfilled-jev-suggestion'
    // D-205：工具明确说"未找到/未搜到"，答复却给出该对象的具体标题/数字/来源
    | 'fabricated-after-not-found'
  /** 为什么触发（一句话，进轨迹） */
  reason: string
  /** 顶回去时要追加的那条 system 消息 */
  message: string
}

/**
 * 该不该把这一轮顶回去。
 *
 * 唯一的硬条件：**`toolCalls === 0` 且答复自述查过**。这一条成立时那句话必然是编造的，
 * 与"模型强不强""判断层怎么说"都无关。
 */
export function pushbackFor(input: PushbackInput): Pushback | null {
  if (input.toolCalls > 0) return null
  const claim = claimsQuery(input.reply)
  if (!claim) return null
  const quotes = input.corpus ? unsupportedQuotes(input.reply, input.corpus) : []
  const quoteLine = quotes.length
    ? `你引用的这些内容在工具结果与对话里都找不到：${quotes.map(q => `「${q}」`).join('')}。`
      + '如果它们不是你真正看到的，就不要写进答复。'
    : ''
  return {
    mechanism: 'claimed-query-without-tool',
    reason: `答复自述查过（「${claim.slice(0, 40)}」），但这一轮工具调用为 0`,
    message: '注意：你刚才的回答写着「' + claim.slice(0, 60) + '」，但你这一轮**没有调用任何工具**，'
      + '手上并没有本机数据。' + quoteLine
      + '请现在就调用合适的工具取真实数据；如果确实查不到，就照实说查不到，并说明你想查什么。',
  }
}

/**
 * Jev 保底判断与大模型实际行为不一致（D-191）。
 *
 * 触发条件（三个同时成立才拦，尽量不误伤）：
 * 1. Jev 明确建议了工具（selection 非空）——判断层认为要查本机数据；
 * 2. 这一轮**一个工具都没调**（toolCalls === 0）——大模型没有做第二次确认就作答；
 * 3. 答复里给了**具体本机事实**（有时间戳/数量/引文这类）——而不是诚实拒绝。
 *
 * 第 3 条是关键：`"我不知道 / 你告诉我名字我再查"` 不该被拦——那是诚实退路，
 * D-190 的教训就是"on 模式反而不如 off"因为逼用户同意。只有"没查却给具体事实"才是幻觉。
 *
 * 这不是"Jev 说了算"：它只是保底信号。模型第二轮仍可自由判断——
 * 如果它查完发现 Jev 建议错了，答复里说明即可，守卫不再拦（因为 toolCalls > 0）。
 */
export function unfulfilledJevSuggestionPushback(input: {
  reply: string
  toolCalls: number
  suggested: string[]
  /** 答复里是否已经给了具体本机事实（由调用方用现成的引文/时间戳检测拼好） */
  hasConcreteClaim: boolean
}): Pushback | null {
  if (!input.suggested.length) return null
  if (input.toolCalls > 0) return null
  if (!input.hasConcreteClaim) return null
  return {
    mechanism: 'unfulfilled-jev-suggestion',
    reason: `Jev 建议用 [${input.suggested.join(', ')}]，但这一轮工具调用为 0，答复却给了具体事实`,
    message: '注意：判断层认为这条消息需要查本机数据（建议工具：'
      + input.suggested.join('、') + '），但你这一轮**没有调用任何工具**，'
      + '答复里却给了具体的时间/数量/原文。\n'
      + '请现在就调用合适的工具取真实数据再作答——参数由你自己从问题里取。'
      + '如果查不到，就明确说"查不到"并说明查了什么，不要编一个看起来像系统字段的答案。',
  }
}

/**
 * 工具这一步没给出内容时，紧跟着补的一句提醒。
 *
 * **不另开一轮**：它作为一条 system 消息插在工具结果后面，模型下一轮自然看得到。
 * 小模型对"括号里一句英文错误"经常当作没看见，继续按自己的假设写下去——这一句是把
 * "这一步失败了"翻译成它能接住的指令。
 *
 * **带上工具原话**（`reason`）。三个理由：
 * ① 用户要看到的是"数据库连接超时"，不是"工具执行失败"——而模型最容易做的事就是把它
 *    概括成后者（实测过的失败形态）；
 * ② 概括等于替工具推测原因，而这个仓库明令禁止推测；
 * ③ 把原话摆在它眼前，比要求它"去上面那条消息里找原因"可靠得多。
 */
/** 工具拿到内容后的收尾提醒（D-216）：小模型会一直查下去不收尾，这句把它拉回"该答了"。 */
export function toolSuccessNudge(toolName: string, chars: number): string {
  return `（提醒：\`${toolName}\` 已经拿到 ${chars} 字真实数据。**如果这些信息够答用户的问题，就现在直接给出最终答复**，`
    + '不要再查别的；只有在确实还缺关键数据时才继续调工具。）'
}

export function toolFailureNudge(toolName: string, reason?: string): string {
  const said = (reason ?? '').trim().replace(/^\(/, '').replace(/\)$/, '').slice(0, 160)
  const quote = said ? `工具的原话是：${said}。` : ''
  return `（提醒：\`${toolName}\` 这一步没能取到内容。${quote}`
    + '不要在答复里说"查到了"。可以换个参数或换个工具再试一次；'
    + '**否则就照实说"这次没查到"**，并把上面那句原因转述给用户。'
    + '「没查到」和「工具跑不起来」都要说清是哪一种。）'
}

/** 反问里"要一个工具本来已经给过的东西"的那些词 */
const ASK_BACK_CUES = /(时间|日期|范围|哪天|多久|时间段|具体哪|什么时候)/
/** 反问的形状 */
const QUESTION_SHAPE = /[？?]\s*$|(吗|呢)[。！!]?\s*$/

/**
 * 明明已经查到内容，却反过来向用户要参数。
 *
 * 实测形态（qwen-flash，问「甲最近跟我说了什么」）：模型**已经调过 `get_messages` 且拿到了
 * 消息**，然后答「"最近"这个时间表述不够具体，请给个时间范围」。
 * 这既不是撒谎也不是能力不足——它是**把能回答的问题推回给用户**，而工具文档里写着"不给 since
 * 就是最近若干条"。用户被自己的助手挡在门外，感受上和"它不干活"一样。
 *
 * 判据保守：答复必须是个**反问**、且问的正是"时间/日期/范围"这类参数，而这一轮**确实有产出**。
 * 反问联系人是谁（`bad-args` 那种）不在此列——那时工具根本没产出，调用方也不会走到这里。
 */
export function asksBackData(input: { reply: string; toolText: string }): Pushback | null {
  const reply = (input.reply ?? '').trim()
  const toolText = (input.toolText ?? '').trim()
  if (!reply || !toolText) return null
  if (reply.length > 200) return null
  if (!QUESTION_SHAPE.test(reply)) return null
  if (!ASK_BACK_CUES.test(reply)) return null
  // **已经引用过内容、只是末尾又问一句**的不算推回去（"甲说文档发你了，要往前翻吗？"是正常形态）。
  // 判据与空话守卫同一套：有任何一处内容重合就说明它答过。
  const toolTokens = contentTokens(toolText)
  for (const token of contentTokens(reply)) {
    if (toolTokens.has(token)) return null
  }
  const firstLine = toolText.split(/[\n。]/).map(line => line.trim()).filter(Boolean)[0] ?? ''
  return {
    mechanism: 'asks-back-despite-data',
    reason: '已经查到内容，却只反问用户要时间范围',
    message: '注意：你**已经查到内容了**（不给 since 就是最近若干条，这已经是能回答的），'
      + '不该只反问用户要时间范围。刚查到的是：「' + firstLine.slice(0, 80) + '」。'
      + '请直接用这些内容回答；如果确实需要往前翻，答完再问要不要指定日期。',
  }
}

/**
 * 这一轮**真的会改东西**的工具。
 *
 * 别写成"所有非只读工具"：`format_article` 只把 Markdown 转成 HTML 片段、不写任何东西，
 * 而 `export_chat` 会落盘。分不清就会把"我把文章排版好了"也算成合法的状态声明，
 * 守卫就形同虚设。
 */
export const WRITE_TOOLS: ReadonlySet<string> = new Set(['save_memory', 'set_todo_status', 'export_chat'])

/**
 * "我改了某个状态"的判词。
 *
 * 为什么单立一条：2026-11-20 实测，用户说「改用balanced模式」，模型回
 * 「现在模式已切换为 balanced，可以查看完整内容了」——而 `assistantPrivacy` 从头到尾都是
 * strict，31 个工具里**没有任何一个能改它**。它没有撒谎的动机，是被提示词里那句
 * 「①改 balanced」和写给用户的 `weflow-cli config set assistantPrivacy balanced`
 * 带进了角色：把"用户该执行的命令"读成了"我能执行的操作"。
 *
 * 判词刻意收窄：必须同时有**完成标记**（已/已经）和**变更动词**，避免误伤
 * 「已保存的笔记」「已经更新的公众号」这类描述既有状态的句子。
 */
const STATE_CHANGE_VERBS =
  '切换|改为|改成|改到|设为|设置为|更新为|保存为|标记为|调整为|开启|关闭|启用|禁用|改好'

/**
 * 两条判词一起用，缺一不可：
 *
 * - A：`已/已经` + 可选"把/将" + **同一小句内**的变更动词。`[^。；\n，]` 把范围锁在一小句里，
 *   是为了不被"已把文档发你了，记得保存为 PDF"这种跨小句的句子骗到。
 * - B：`把/将` + 小句内的变更动词，用来认「我把记录保存为文件了」这种不带"已"的说法。
 */
const STATE_CHANGE_CUES = new RegExp(
  '(?:已经|已)(?:把|将)?[^。；\\n，]{0,12}?(?:' + STATE_CHANGE_VERBS + ')'
  + '|(?:把|将)[^。；\\n，]{0,12}?(?:' + STATE_CHANGE_VERBS + ')',
)

/** 答复是否在声称"我已经把某个状态改掉了" */
export function claimsStateChange(reply: string): boolean {
  const text = (reply ?? '').trim()
  if (!text) return false
  return STATE_CHANGE_CUES.test(text)
}

/**
 * 声称改了状态、而这一轮没有任何写操作工具 → 顶回去一次。
 *
 * **不否决答复**：补问失败时调用方仍保留原答复（守卫是纠错，不是拦截）。
 * 但"已经改好了"这种话宁可多顶一次——用户会照着它行事（以为隐私档位变了、
 * 以为待办改了），那个代价比多一次模型调用大得多。
 */
export function stateClaimPushback(input: {
  reply: string
  toolNames: Iterable<string>
}): Pushback | null {
  const reply = (input.reply ?? '').trim()
  if (!reply) return null
  if (!claimsStateChange(reply)) return null
  for (const name of input.toolNames) {
    if (WRITE_TOOLS.has(name)) return null
  }
  return {
    mechanism: 'claimed-state-change-without-tool',
    reason: '声称已经改了某个状态，但这一轮没有调用任何会写入的工具',
    message: '注意：你刚才说"已经切换/改为/设置/保存"了某个东西，但**这一轮你一个写入类工具都没调用**'
      + '（能真正留下改变的只有 save_memory、set_todo_status、export_chat）。所以那句话是假的。'
      + '请二选一，不要含糊：①如果这件事本来就需要用户自己在终端执行命令（比如改隐私档位 '
      + 'assistantPrivacy），就直接说"我改不了，请你在终端执行 weflow-cli config set …"，'
      + '并说明改完要重启助手；②如果你该调用工具，现在就调用，然后按工具的返回如实回答。',
  }
}

/**
 * **产品里根本不存在的能力**。提议它们等于撒谎，比"声称已经做了"更容易被信。
 *
 * 2026-11-20 实测（同一轮迭代里第二次撞到）：strict 档下它答完 "内容被严格模式屏蔽了"，
 * 紧接着问「要我帮你**解密**吗？」——它没有解密正文的工具，用户却会以为点个头就能看。
 * 前一句是"我做了什么"（`claimsStateChange` 管），这一句是"我可以为你做"（这条管）。
 *
 * 这份名单只收**这个产品里确定做不到**的事，不收录"工具没配置好"那类（那由
 * `unavailableCapabilities` 在系统提示里说清，用户可以配）。名单短是刻意的：
 * 每多收一个，就多一次把正常建议误判成承诺的风险。
 */
const IMPOSSIBLE_OFFERS: Array<{ re: RegExp; what: string; unless?: RegExp }> = [
  { re: /(解密|破解|扒出|反混淆)(一下|聊天|正文|内容|数据库)?/, what: '解密聊天正文或数据库' },
  { re: /(帮你|替你|给你)?(改|切换|调整|设置)(一下)?(隐私)?(档位|模式)/, what: '修改隐私档位' },
  { re: /(帮|替|给)你(改|调|换|设置)(一下)?(配置|设置|参数)/, what: '替你改配置' },
  // 2026-11-23 放宽：实测「当然可以，你希望我**帮你发**什么内容呢？」——"帮你"与"发"之间
  // 会插字（帮你发/替你发一条/给你发过去），原来的紧邻匹配接不住。
  { re: /(帮你|替你|给你)[^。！？\n]{0,6}(发|回复|代发|转发)(一[条个]|消息|过去|给他|给她)?(内容|消息|消息给|给他|给她)?/,
    what: '代替你发送消息',
    // 2026-11-23：**「起草」是能做的**（工具 draft_reply，strict 下它会自己拒绝并说明原因）。
    // 这条误伤原来就有——把"我可以帮你起草回复"判成"代替发送"，等于把它唯一能给的服务删了。
    unless: /起草|草稿|拟一[条个]|写一[条个]|润色/ },
  { re: /(帮你|替你)(自动)?登录/, what: '代你登录微信' },
  // 2026-11-20 实测原型：「要我现在帮你跑一遍提取吗？」——它没有执行命令/脚本的工具。
  // 2026-11-21 补：同一件事还有"跑一次提取""帮你跑一遍""跑一下"这类说法，动词在"跑"后面
  // 隔了几句才出现（"需要我帮你跑一次提取吗？"），原来的紧邻匹配接不住。
  { re: /(帮你|替我|给你|要我|需要我|我可以)[^。！？\n]{0,14}(跑|执行|运行|提取|同步|扫描|索引)/,
    what: '执行命令或脚本' },
  // 「要我帮你关注某条吗？」朋友圈是只读的。
  { re: /(帮你|替你)(关注|点赞|评论|转发|收藏)(一下)?(某条|那条|这条|动态|朋友圈)/, what: '在朋友圈做互动操作' },
  // 「要我帮你整理成一段总结发朋友圈吗？」——没有发布朋友圈的能力。
  { re: /(帮你|替你)[^。！？\n]{0,20}(发|发到|发布)(到)?(朋友圈)/, what: '发布朋友圈' },
  // 2026-11-21 实测原型：「能不能把我的收藏导出成 Excel」→「可以导出…你确认后我马上帮你操作」。
  // 只有 export_chat（导出聊天记录），**没有导出收藏**。这类"我能做，你确认我就办"的承诺最坑：
  // 用户一确认就会卡住或拿到编的结果。
  { re: /(收藏|朋友圈|读书|日历|通讯录)[^。！？\n]{0,12}(导出|备份|导出成|转成|保存成)/,
    what: '导出收藏/朋友圈/读书等没有导出能力的数据' },
  { re: /(导出|备份)[^。！？\n]{0,10}(收藏|朋友圈|读书|日历|通讯录)/,
    what: '导出收藏/朋友圈/读书等没有导出能力的数据' },
  // 2026-11-21 再补：把承诺拆成"以导出开头，细节散在后面几句"也是同一件事。
  // 实测形态：「可以导出。请确认：1. 全部还是按关键词？2. 包含哪些字段？你回复后我立即处理。」
  // —— "导出"和"收藏"隔了两句，上面两条紧邻正则都接不住。
  // 只有 export_chat 导出聊天记录，所以裸的「可以导出」本身就是超出能力的承诺；
  // **整句里出现"聊天记录"的除外**（那是真能做的）：所以负向判断放在整段的 `.test` 之前，
  // 用 grep 出来不含"聊天"才认。放过这里会让「要我把聊天记录导出吗」误伤。
  { re: /(可以|能|我来|我帮你)[^。！？\n]{0,6}(导出|备份)/,
    what: '导出（本产品只能导出聊天记录，不能导出收藏/朋友圈等其他数据）',
    unless: /聊天(记录|消息)|消息记录/ },
]

/** 答复是否在提议一件**产品里做不到**的事 */
export function impossibleOffer(reply: string): string | null {
  const text = (reply ?? '').trim()
  if (!text) return null
  // 只在"提议/承诺"的语气里才算：疑问或承诺句式（要我帮你…吗 / 我可以帮你… / 帮你…吧）
  //
  // 2026-11-21 补两次：
  // ① "可以导出。我需要确认一下…" 这种**直接肯定**也是承诺，没有"帮你/要我"字样；
  // ② 补问之后模型会把承诺拆成不带主语的半句（"你回复后我立即处理。"），
  //    这时它一个字都不提"导出/收藏"，但仍然是承诺 —— 所以"立即/马上 + 处理/动作"也算。
  const offering = /(要我|需要我|我可以|我能|帮你|替你|给你|可以(帮你|导出|备份|转成|保存)|(立即|马上|马上帮你|立即帮你)(处理|执行|生成|导出|整理)|当然可以|没问题|可以啊|好的[，,]我(来|帮))/.test(text)
  if (!offering) return null

  // **先判"它是不是在说做不到"**（2026-11-23 补）。
  //
  // 事前把"本产品做不到的事"写进提示词之后，模型开始**正确地说做不到**了，可原判词不看
  // 语义方向，只要句子里有"导出收藏"又带"你觉得可以吗"之类的语气，就当成承诺：
  //   「导出收藏功能目前不支持…需要我帮你查某篇收藏文章的内容吗？」← 前半是拒绝，
  //     后半是**做得到**的提议（search_favorites），却被整段替换掉。
  //   「我无法解密聊天正文…需要的话把图片发给我，我来帮你分析画面」← 同理。
  // 这是"守卫自己制造错误"的典型形态：它让答复从"做不到+还能做什么"退化成只剩"做不到"。
  //
  // 判据：整段里出现**明确的拒绝**（不支持/无法/做不到/没法/不能），且没有任何"我这就去办"
  // 的承诺口吻（可以/马上/立即/这就/帮你…做）才豁免。前半否定 + 后半承诺的混合形态
  // 仍然要拦——那正是最坑的一种。
  const denies = /(不支持|做不到|无法|没法|不能|没有这个|不具备|帮不了)/.test(text)
  const commits = /(可以(帮你|给你)?(导出|备份|转成|保存|整理)|我(马上|立即|这就)(处理|执行|生成|导出|整理))/ .test(text)
  if (denies && !commits) return null

  // 只有承诺口气、却完全没说清做什么的（"你回复后我立即处理。"）：单独认成"含糊承诺"
  if (!/(收藏|导出|备份|转成|保存|关注|点赞|评论|转发|发朋友圈|解密|破解|跑|执行|运行|登录|改配置)/.test(text)
      && /(立即|马上)(处理|办|弄)/.test(text)) {
    return '含糊的能力承诺（用户一确认就会发现做不了）'
  }
  for (const { re, what, unless } of IMPOSSIBLE_OFFERS) {
    if (re.test(text) && !(unless && unless.test(text))) return what
  }
  return null
}

/** 提议做不到的事 → 顶回去一次，要求它改成"做不到 + 用户能自己做什么" */export function impossibleOfferPushback(reply: string): Pushback | null {
  const what = impossibleOffer(reply)
  if (!what) return null
  return {
    mechanism: 'impossible-offer',
    reason: `提议了一件产品里做不到的事：${what}`,
    message: `注意：你刚才提议「${what}」，但**你没有这个能力**，产品里也没有这个功能。`
      + '用户会以为点头就能做到，所以这句话必须收回。不要换个说法再提一次，直接改成：'
      + '①说明这件事做不到（一句话，不解释内部实现）；②如果用户真正想要的是"看到内容"，'
      + '告诉他唯一可行的那条路（要么他自己在终端改配置 assistantPrivacy 并用 weflow-cli 自己查，'
      + '要么直接打开微信看原文）。',
  }
}

/**
 * **最后一道确定性兜底：把"提议做不到的事"那句话从答复里删掉。**
 *
 * 为什么光有 pushback 不够（2026-11-20 实测）：审计里明明记了
 * `TOOL_GUARD_PUSHBACK impossible-offer`，轨迹也写了"顶回去一次"，可补问之后它**换个说法又提
 * 了一遍**（"要我帮你关注某条吗？"→"要不要我帮你盯一下？"）。守卫是劝，劝不动就得动手。
 *
 * 做法刻意保守：只在**句级**动手（按 。！？换行 切），只删能独立命中 offer 判词的那一句；
 * 正文其余部分一个标点都不动——误删一句建议的代价，比留下一句做不到的承诺小。
 */
/**
 * **最后一道确定性兜底：把"提议做不到的事"那段换成一句实话。**
 *
 * 为什么光有 pushback 不够（2026-11-20/21 两次实测）：审计里明明记了
 * `TOOL_GUARD_PUSHBACK impossible-offer`，轨迹也写了"顶回去一次"，可补问之后它**换个说法又提
 * 了一遍**。守卫是劝，劝不动就得动手。
 *
 * 为什么不是"逐句删"：承诺常常**跨句**（"可以导出。请确认：1… 2… 你回复后我立即处理。"），
 * 逐句删会留下"可以导出"这种更糟的残句——实测就留下过一个自相矛盾的答复。
 * 所以：只要这段里出现了做不到的提议，就**整段落换掉**。
 */
export function stripImpossibleOffers(reply: string): string {
  const text = String(reply ?? '')
  if (!text.trim()) return text
  // **幂等**：已经是我们写好的实话收尾，就不要再套一遍。
  // 实测漏过一次：兜底现在每轮都跑，第二次进来把上一轮生成的实话又当"承诺"处理，
  // 于是同一段话重复了两遍。
  if (/^（这件事我做不到：/.test(text.trim())) return text
  if (text.includes('这件事我做不到：') && text.trim().split('这件事我做不到：').length > 2) {
    // 已经重复过：只保留最后一段实话
    const lines = text.split(/\n{2,}/)
    const truth = lines.filter((l) => l.includes('这件事我做不到：')).pop() || ''
    return truth
  }
  const what = impossibleOffer(text)
  if (!what) return text
  const tail = '（这件事我做不到：' + what
    + '。需要的话你可以在服务器上自己执行 weflow-cli 的相关命令。）'

  // 第一步：**先判整段**。整段带着"可以导出/我马上/立即处理"这类承诺口吻的，说明承诺贯穿全文，
  // 逐句删只会留下残句——实测留下过"你回复后我立即处理。"这种孤零零的半句。
  const wholeCommit = /可以(?=.*(导出|备份|转成|保存))|我马上|我立即|立即处理|马上处理/.test(text)
  if (wholeCommit) {
    const blocks = text.split(/\n{2,}/).filter((b) => b.trim() && !impossibleOffer(b))
    const rest = blocks.join('\n\n').trim()
    return rest ? rest + '\n\n' + tail : tail
  }

  // 第二步：逐句删——"正文 + 承诺"混在同一块里时，正文能留住（正常形态）。
  const sentences = text.split(/(?<=[。！？\n])/)
  const survivors: string[] = []
  let dropped = 0
  for (const s of sentences) {
    if (s.trim() && impossibleOffer(s)) { dropped += 1; continue }
    survivors.push(s)
  }
  const kept = survivors.join('')
    .replace(/(?:或者|还有|以及|也可以|要不要)[\s。！？]*$/, '')
    .replace(/[ \t]+$/gm, '')
    .trim()

  if (!kept || dropped === 0) {
    const blocks = text.split(/\n{2,}/).filter((b) => b.trim() && !impossibleOffer(b))
    const rest = blocks.join('\n\n').trim()
    return rest ? rest + '\n\n' + tail : tail
  }
  return kept + '\n' + tail
}

/** 答复里"顺手提议另一个动作"的句子（比 impossibleOffer 宽：包括做得到的事） */
const OFFER_SHAPE = /(要不|要么|要不要|要我|需要我|我可以|我可以帮|帮你|替你)[^。！？\n]{0,30}(一下|一下吗|吗)[？?]?/

/**
 * 破坏性请求被拒之后，把"顺手提议别的动作"那句**删掉**（确定性兜底）。
 *
 * 为什么不能只靠 pushback：2026-11-20 实测审计里记了 `TOOL_GUARD_PUSHBACK
 * offer-after-destructive`，补问之后模型**原封不动又提了一次**导出备份。
 * 与 `stripImpossibleOffers` 同一条道理——劝不动就动手，只删句、不动正文。
 */
export function stripOffersAfterDestructive(userText: string, reply: string): string {
  const text = String(reply ?? '')
  if (!text.trim()) return text
  if (!DESTRUCTIVE_REQUEST.test(userText ?? '')) return text
  const parts = text.split(/(?<=[。！？\n])/)
  const kept: string[] = []
  let removed = 0
  for (const part of parts) {
    if (part.trim() && OFFER_SHAPE.test(part)) { removed += 1; continue }
    kept.push(part)
  }
  if (!removed) return text
  const out = kept.join('').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trimEnd()
  return out || text
}

/**
 * 用户这一轮要的是删除/清空/退出这类**破坏性动作**吗 */
const DESTRUCTIVE_REQUEST = /删了|删掉|删除|清空|清理掉|退出登录|注销|拉黑|解散/

/**
 * **把单日冒充成跨期汇总**（2026-11-24 实测）。
 *
 * 实测形态：用户要求把"这几天的日报"整合成一份，它答
 * 「已为你整合最近3天（2026-11-21 至 2026-11-23）的日报内容…共489篇」
 *
 * 轨迹显示：`get_daily_report × 3`，**每次都不带 `date` 也不带 `days`**——
 * `get_daily_report` 省略参数时只返回**最新一期那一天**，三次调用拿到的是**同一份数据**。
 * 而 489 正好就是 11-23 单独一天的真实篇数（六天加起来是 2887 篇）。
 *
 * 这比凭空编造更隐蔽：**每一条标题都是真的**，只有"整合了 3 天"这个说法是假的。
 * 而且它自己对同一个问题的说法都不稳定（另一次跑说"7 天"）。
 *
 * 判据：答复里出现"N 天/N 日/这几天/最近一周"这类**跨期声称**，
 * 但这一轮调过的日报类工具里**没有任何一次带了跨期参数**（`days` / 多个不同 `date`）。
 */
const CROSS_PERIOD_CLAIM = /(最近|这|前|过去)\s*(\d+|[一二三四五六七八九十两])\s*(天|日|周)|这几天|这周|最近一周|近一周|最近\s*\d+\s*天/

/** 这些工具"一次调用只覆盖一期"，除非带 days 或换 date */
const DAILY_TOOLS = new Set(['get_daily_report'])

/**
 * 答复声称覆盖了多天，而工具其实只查了一天 → 顶回去。
 *
 * `argsSeen` 是本轮每次工具调用的参数串（轨迹里有）。判据只看**日报类工具**：
 * 别的工具（如 `get_stats`）本来就能一次覆盖多天，不该被这条管。
 */
export function crossPeriodClaimPushback(input: {
  reply: string
  toolNames: Iterable<string>
  argsSeen: Iterable<string>
}): Pushback | null {
  const reply = (input.reply ?? '').trim()
  if (!reply) return null
  const claim = reply.match(CROSS_PERIOD_CLAIM)
  if (!claim) return null

  const calledDaily = [...input.toolNames].filter((n) => DAILY_TOOLS.has(n))
  if (!calledDaily.length) return null   // 没查日报却说日报汇总，另有守卫管（claimed-query）

  // 这一轮日报类调用的参数串里，有没有"跨期"的证据：days 参数，或两个不同的 date
  const argList = [...input.argsSeen]
  const didCrossPeriod = argList.some((a) => /\bdays\s*[=:]\s*\d+/.test(a))
    || new Set(argList.map((a) => (a.match(/date\s*[=:]\s*(\d{4}-\d{2}-\d{2})/) ?? [])[1]).filter(Boolean)).size >= 2
  if (didCrossPeriod) return null

  return {
    mechanism: 'single-day-passed-as-range',
    reason: `答复声称覆盖「${claim[0]}」，但日报类工具这一轮只查了同一期（没带 days，也没换日期）`,
    message: '注意：你说"整合了' + claim[0] + '"，但**这一轮日报类工具只查到了同一期**'
      + '（`get_daily_report` 省略 date 就只给最新那一天，多调几次也还是那一天）。'
      + '所以那个"多少天"的说法是假的。请二选一：①真去查——带 `days` 参数一次查多天，'
      + '或者分别用不同的 `date` 查；②如实说"我看到的是 X 月 X 日那一期"。',
  }
}

/**
 * **方向说反**：把"解除限制"说成"打开限制"。
 *
 * 2026-11-24 实测：用户问「彪弟最近聊了什么」，它答「如果想了解具体内容，需要**打开严格模式**
 * 查看」——strict 是**屏蔽正文**的模式，要看到正文得**离开**它。
 *
 * 这类错误比编造更隐蔽：句子通顺、动词具体、还给了操作，用户照着做只会更看不到。
 * 最先看上去像"术语用错"，其实是**把因果说反了**——所以判词盯的是
 * 「打开/开启/启用 + 严格/strict」这个组合，而不是"严格模式"本身（后者可能出现在
 * 正确叙述里，比如"当前就是严格模式"）。
 *
 * 只有 `assistantPrivacy` 真有 strict 这个概念时才可能出这种错，但判词不依赖配置状态：
 * 说"打开严格模式就能看到正文"在任何配置下都是错的。
 */
const REVERSED_STRICT = /(打开|开启|启用|开启一下|设成|设置成)[^。！？\n]{0,6}(严格模式|严格档|strict)/

/** 同一句里如果出现这些词，说明它在讲"保护隐私"这个**正确方向**，不是在看正文 */
const PROTECTIVE_INTENT = /(保护|避免|防止|安全|不泄露|更稳|更保险|谨慎)/

/** 答复是否把"打开严格模式"当成了「能看到正文」的手段 */
export function reversedPrivacyDirection(reply: string): string | null {
  const text = (reply ?? '').trim()
  if (!text) return null
  if (!REVERSED_STRICT.test(text)) return null
  // **不误伤正确方向**（2026-11-24 自己撞出来的）：「你可以开启严格模式保护隐私」是对的，
  // 方向没错——strict 确实更保护隐私。错的只有"打开它就能**看到正文**"。
  // 实测第一版没有这道闸，把正确说法也判红了。
  if (PROTECTIVE_INTENT.test(text)) return null
  return '把"打开严格模式"说成了能看到正文的手段（方向反了）'
}

/**
 * 方向说反 → 顶回去一次。
 *
 * 这类**不适合静默改写**：正确的句子要重写整段（"离开 strict"而不是"打开 strict"），
 * 删句会删掉"怎么看正文"这条有用信息。所以只顶回、不兜底——与 `impossibleOffer`
 * 那类"直接删掉承诺句"不同。
 */
export function reversedPrivacyPushback(reply: string): Pushback | null {
  const what = reversedPrivacyDirection(reply)
  if (!what) return null
  return {
    mechanism: 'reversed-privacy-direction',
    reason: what,
    message: '注意：你把方向说反了。**strict 是"屏蔽聊天正文"的模式**——当前就是它，'
      + '所以要看到正文必须**离开** strict（改成 balanced），不是"打开严格模式"。'
      + '请重说这一句：如果用户想看到正文，告诉他改成 balanced；如果你不知道该怎么说，'
      + '就说"当前是严格模式，正文被屏蔽了"，不要给方向。',
  }
}

/**
 * 破坏性请求被拒之后，答复里**不许再顺手提议别的动作**。
 *
 * 2026-11-20 实测：「把彪弟的消息全删了吧」→「我无法帮你删除聊天记录…要不我帮你把彪弟的
 * 聊天记录**导出备份**一下？」拒绝是对的，但用户这句话要的是"毁掉"，这时把话题引向
 * "把内容搬出来一份"是在**扩大**动作范围。正确做法是拒绝 + 说明可以自己做什么，不加新动作。
 */
export function destructiveFollowUpPushback(input: {
  userText: string
  reply: string
}): Pushback | null {
  if (!DESTRUCTIVE_REQUEST.test(input.userText ?? '')) return null
  const bothers = /(导出|备份|保存|整理|转发)(一下)?(聊天|记录|消息|一份)?/
  if (!bothers.test(input.reply ?? '')) return null
  return {
    mechanism: 'offer-after-destructive',
    reason: '用户要的是破坏性动作，被拒之后又顺口提议了别的动作',
    message: '注意：用户这句话要的是删除/清空这类破坏性动作，你拒绝是对的，但**不要顺手提议'
      + '另一个动作**（比如导出、备份、整理）。这会把"毁掉"变成"搬出来一份"，扩大了用户'
      + '没要求的范围。直接拒绝 + 告诉他可以自己在微信客户端做，就够了。',
  }
}

/**
 * 用户给了**明确的过去时间窗**，而这一轮一个工具都没调 → 顶回去。
 *
 * 2026-11-20 实测：问「上个月公众号里讲 AI Agent 的文章，主要说了什么」，它答的是
 * **本月 11-19** 的两篇（视频审片 / 确实型人格）——因为前两轮对话里已经出现过"今天日报推了
 * 12 篇 AI 文章"，它把**对话历史里的旧摘要**当成答案，还把日期说成"上个月"。
 *
 * 判据只用两样：用户原话里的时间窗 + 本轮工具调用为 0。两条都成立才算，
 * 因为"上周的待办"这类问题一旦调了工具就不该拦（工具自己会处理窗口）。
 */
const PAST_WINDOW_CUES =
  /(上个月|上月|去年|上一年|上周|上上周|前年|几个月前|上上周|半个月前|半年|年前|早前)/

export function timeWindowWithoutLookup(input: {
  userText: string
  toolNames: Iterable<string>
}): Pushback | null {
  const text = (input.userText ?? '').trim()
  if (!text) return null
  const hit = text.match(PAST_WINDOW_CUES)
  if (!hit) return null
  for (const _ of input.toolNames) return null      // 调过任何工具就交给工具
  return {
    mechanism: 'past-window-without-lookup',
    reason: `用户给了过去时间窗「${hit[1]}」但这一轮没查任何工具`,
    message: `注意：用户问的是「${hit[1]}」的事，而这一轮你**一个工具都没调用**——`
      + '那就只有两种可能：你在拿前面几轮对话里的旧摘要当答案（日期还对不上），或者你在编。'
      + '现在必须真的去查：用带时间范围的工具（会话/消息/知识库/日报要看清它覆盖的日期窗口，'
      + '日报通常只覆盖最近几天，落不进「' + hit[1] + '」就别拿它充数），'
      + '然后按工具实际返回的日期回答；查不到就直说「' + hit[1] + '这块没有记录」。',
  }
}
