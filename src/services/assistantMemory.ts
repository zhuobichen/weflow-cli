/**
 * 三层记忆 (参考 LangGraph checkpointer + Mem0 范式，工程细节对照 deepseek-harness 的压缩纪律):
 *   L1 工作记忆  最近若干轮原文 (滑入滑出，按**预算比率**与条数两道闸)
 *   L2 滚动摘要  滑出的旧轮次压缩成摘要，跨窗口保留脉络
 *   L3 长期事实  从对话中提取的持久信息 (偏好/项目/关系)，带溯源，注入系统提示
 * 持久化: ~/.weflow-cli/assistant_memory.json（带 `version`，见下）
 *
 * ## 文件格式与版本
 *
 * ```json
 * { "version": 1,
 *   "users": { "<会话id>": {
 *     "working": [{"role":"user","content":"…"}],
 *     "summary": "…",
 *     "facts": [{"content":"…","ts":0,"sourceTurn":6,"sourceQuote":"…","usedAt":0}],
 *     "turnCount": 12 } } }
 * ```
 *
 * **什么算结构变更、要 bump 版本**（这条判据本身就是格式的一部分）：
 * 字段改名/删除、字段含义或单位变了、键空间变了（例如 `users` 这一层）。**只加可选字段不算**——
 * 读者忽略不认识的字段即可。当前 `MEMORY_FORMAT_VERSION = 1`。
 *
 * **读不出来时怎么办**：v0（没有 `version`、顶层直接是会话 id，历史遗留）**迁移**到 v1；
 * 版本等于当前值的正常读；**其它一律拒绝**（不猜、不迁移），并把原文件**改名留档**再以空状态启动。
 * 静默丢弃用户记忆是不能接受的，所以留档这一步是强制的，`loadIssue` 会把话说出来。
 */
import { join } from 'path'
import { writeFileAtomic } from '../utils/atomicWrite.js'
import {
  existsSync, readFileSync, writeFileSync, mkdirSync, renameSync,
  openSync, closeSync, unlinkSync, statSync,
} from 'fs'
import os from 'os'
import { privacyGate } from './assistantPrivacy.js'

const MEMORY_FILE = join(os.homedir(), '.weflow-cli', 'assistant_memory.json')

export const MEMORY_FORMAT_VERSION = 1

/** 输入预算（字符）。中文约 1 token/字，按 24k 字留足余量给系统提示与工具结果 */
export const CONTEXT_BUDGET_CHARS = 24000
/** 窗口占用达预算这个比例就压缩 */
export const WORKING_TRIGGER_RATIO = 0.8
/** 压完最多保留预算的这个比例（按字符） */
export const WORKING_RETAIN_RATIO = 0.16
/** 保留的条数下限：预算算出来太少时按这个来，别把小窗口压空 */
export const WORKING_MIN_TURNS = 6
/** 条数上限：与预算闸并行，谁先到谁生效 */
export const WORKING_MAX = 16
export const SUMMARY_MAX = 800
export const FACTS_MAX = 30
/** 空关键词检索（"你记得我什么"）最多列出多少条：给多了会把窗口挤满，给少了像没记住 */
export const MEMORY_OVERVIEW_MAX = 8
export const FACT_EXTRACT_EVERY = 6
/**
 * 压缩归档保留几批。
 *
 * 归档是**兜底**不是完整历史（完整流水在 `assistant_transcript`），
 * 所以只留最近几批：够回答"这条摘要是从哪几轮压出来的"，又不让记忆文件无限膨胀。
 */
export const ARCHIVE_BATCHES = 5
/** 每次注入事实的字符预算：30 条 × 72 字 ≈ 2.1KB 全塞进去是纯噪声，按相关度取一部分 */
export const FACTS_INJECT_BUDGET_CHARS = 1200
/** 相关度低于这个值就不进上下文：**预算空着也不填无关事实** */
export const FACT_RELEVANCE_FLOOR = 0.2
/** 一条都不相关时至少给最近这么多条——「记忆」本身也是上下文 */
export const FACTS_INJECT_MIN_RECENT = 8
/** 两条事实的包含关系达到这个比例才当"同一条"（长的、更具体的那条胜出） */
const FACT_SAME_RATIO = 0.5

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

/** 事实的类别。`profile` 是原有关注点（背景/偏好/项目/关系）；
 *  `rule` 与 `lesson` 是**隐性规则**——它们不写进「用户是谁」，而是「以后该怎么做 / 别再怎么做」。
 *  分开的理由：30 条上限 + 预算裁切下，"偏好"和"教训"一起排队时，先被丢的往往是最该留的。 */
export type FactKind = 'profile' | 'rule' | 'lesson'

export interface Fact {
  content: string
  ts: number
  /** 缺省视为 `profile`（旧文件没有这个字段） */
  kind?: FactKind
  /** 是否被原始对话复核过。缺省 false：**没核过的不等于错的，但也不该被当成结论** */
  verified?: boolean
  /** 复核依据（轮次号 / 原话片段）。`verified` 为真时才有意义 */
  evidence?: string
  /** 从第几个用户轮抽出来的；与 `sourceQuote` 一起，为"这条记忆对不对"留核对依据 */
  sourceTurn?: number
  /** 触发这条事实的那句用户话（截断） */
  sourceQuote?: string
  /** 最近一次被检索/注入的时间。用来排序与识别陈旧——只增不减的记忆最容易在这上面腐化 */
  usedAt?: number
}

interface UserMemory {
  working: ChatTurn[]
  summary: string
  facts: Fact[]
  turnCount: number
  /**
   * **被压缩掉的原话副本**（2026-11-24）。
   *
   * 不进上下文、不花钱，只用来回答"这条摘要是从哪几轮话压出来的"。
   * 存在的理由：`compressIfNeeded` 原来是就地改写，**摘要一旦压错，原始对话就永久没了**。
   * 今天"记忆混进模型编造"那个坑之所以难修，根子就在这里。
   */
  archive?: Array<{ at: number; kept: number; turns: Array<{ role: string; content: string }> }>
}

/** LLM 调用器抽象 (由 assistantService 注入, 避免循环依赖) */
export type LlmCaller = (messages: ChatTurn[], maxTokens?: number) => Promise<string>

function chars(turns: ChatTurn[]): number {
  return turns.reduce((n, t) => n + (t.content?.length ?? 0), 0)
}

/** 事实的归一化形式：去掉空白与常见标点，再小写。只用于**比较**，不用于存储 */
export function normalizeFact(text: string): string {
  return String(text ?? '')
    .replace(/\s+/g, '')
    .replace(/[，。、；：！？,.;:!?（）()【】[\]{}"'「」『』·—～~]/g, '')
    .toLowerCase()
}

/**
 * 用户**显式**说"记住 X"时，X 是什么。没有这种指令就返回 null。
 *
 * ## 为什么这条不走模型
 *
 * 记忆的常规通路是"这一轮结束后让模型抽取事实"。抽取是概率的：便宜模型经常抽不出来，
 * 于是出现最没道理的一种失败——用户明明说了「记住：我吃花生会过敏」，记忆里却没有，
 * 下次问"晚上点什么外卖"它照样推荐带花生的菜。**这是全系统最高精度的意图**（用户自己用了
 * 祈使句"记住"），把它交给一个会抽不出来的模型是白送的失败。
 *
 * 所以这里只做一件事：认出祈使句，把后面那半句原样落盘。**判断"值不值得记"仍然归模型**
 * （抽取那条路照旧跑，去重也是同一套 `rememberFact`），这里只补上"确定该记"的那一类。
 *
 * 三条边界：**疑问句不算**（"记住我说的话了吗？"）、**太短或太长不算**（两个字不像事实，
 * 一百多字多半是一段话而不是一条记忆）、**只有祈使动词没有内容不算**。
 */
const REMEMBER_INTENT = /^(?:请|帮我|麻烦|顺便|对了)?\s*(?:记住|记下来|记一下|记下|记一笔|记得)\s*(?:了)?\s*[:：,，]?\s*(.+)$/s

export function explicitRememberIntent(text: string): string | null {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  // 问句不是指令（"你还记住我吗？"）
  if (/[？?]\s*$/.test(raw)) return null
  const match = raw.match(REMEMBER_INTENT)
  if (!match) return null
  const fact = match[1].trim().replace(/^[:：,，\s]+/, '').replace(/[。.!！]+$/, '').trim()
  if (fact.length < 2 || fact.length > 120) return null
  return fact
}

/**
 * 用户是否**明确拒绝**把内容写进长期记忆（WF27-21 / D-295，「拒绝后不落盘」）。
 *
 * 覆盖常见说法：「不要记 / 别记下来 / 不用记 / 不必保存 / 不要把这件事写进记忆 /
 * 我不想让你记住 / 不要记到记忆里」。以下不算拒绝：
 * - 「别忘记 / 不要忘了」= 要求记住（先洗掉）；
 * - 「不要记错 / 别记混 / 别记得」= 纠正，不是拒绝（用负向前瞻排除）。
 *
 * 命中后：`save_memory` 工具直接拒绝（不写内存也不写盘）、本轮后续的事实抽取跳过该用户轮，
 * 避免模型换个通路把用户刚拒绝的内容落盘。
 */
const MEMORY_REFUSAL = /(?:不要|别|不用|不必|无需|不准|不许|禁止)\s*(?:再|把|帮我|替我)?\s*(?:把|将)?[^。！？\n]{0,16}?(?:记(?![错混得])|保存|存进|存入|写进|写入)/
const MEMORY_REFUSAL_2 = /(?:不想|不希望|不愿意|不要你|不希望你)[^。！？\n]{0,16}?(?:记住|记下来|记下|记录|保存|记住我的)/

export function memoryWriteRefused(text: string): boolean {
  const raw = String(text ?? '')
  if (!raw.trim()) return false
  // 「别忘记 / 不要忘记 / 别忘了 / 不要忘了」是"要记住"，不是拒绝：先抹掉再判。
  const cleaned = raw.replace(/别忘记|不要忘记|别忘了|不要忘了|别忘/g, ' ')
  return MEMORY_REFUSAL.test(cleaned) || MEMORY_REFUSAL_2.test(cleaned)
}

/** 用户的规范化指纹：只含会进合并的状态字段，键序固定。 */
function userFingerprint(u: UserMemory | undefined): string {
  if (!u) return 'absent'
  return JSON.stringify({
    working: u.working.map(t => [t.role, t.content]),
    summary: u.summary ?? '',
    facts: u.facts.map(f => [
      f.content, f.ts, f.kind ?? null, f.sourceTurn ?? null, f.sourceQuote ?? null,
      f.usedAt ?? null, f.verified ?? null, f.evidence ?? null,
    ]),
    turnCount: u.turnCount ?? 0,
    archive: u.archive ?? [],
  })
}

function turnKey(t: ChatTurn): string {
  return `${t.role}\u0000${t.content}`
}

/** 同步等待（毫秒）。只在极短的写锁重试里用，不用于网络/模型等待。 */
function sleepSync(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const until = Date.now() + ms
    while (Date.now() < until) { /* busy wait fallback */ }
  }
}

export class AssistantMemory {
  private states: Record<string, UserMemory> = {}
  /** 本进程修改过的用户 (save 时只回写这些用户, 其余保留磁盘最新值) */
  private dirtyUsers = new Set<string>()
  /**
   * 每个用户**最近一次与磁盘同步时**的规范化快照（Harness A–F）。
   * save 靠它做按用户的三方合并：磁盘没变 → 写本地；只有磁盘变 → 用磁盘；
   * 两边都改 → 合成本地增量 + 磁盘新版本，避免旧窗口/旧快照覆盖别的进程刚写入的偏好。
   */
  private baseline: Record<string, UserMemory> = {}
  /** 加载时出了什么值得说出来的事（版本不认识 → 已留档；文件坏了 → 已留档）。空串＝没事 */
  private loadIssue = ''
  /** 上一次落盘失败的原因；成功一次就清空。见 `save()` 里那段注释 */
  private saveIssue: string | null = null
  /** 清空/删除或并发修改冲突导致本轮未完全保存的原因（随下一次成功保存清空） */
  private conflictIssue: string | null = null

  constructor() { this.load() }

  /** 加载期的问题。调用方（服务启动时）应当把它**打出来**，而不是让用户面对一份空记忆 */
  get problem(): string { return this.loadIssue }

  /** 上一次落盘失败/未完全保存的原因（成功且无冲突后为 null） */
  get lastSaveError(): string | null { return this.saveIssue ?? this.conflictIssue }

  private normalizeUser(s: any): UserMemory {
    const facts: Fact[] = Array.isArray(s?.facts)
      ? s.facts
        .filter((f: any) => f && typeof f.content === 'string' && f.content.trim())
        .map((f: any) => ({
          content: String(f.content),
          ts: Number(f.ts) || 0,
          // 这些是已知的可选字段：必须原样保留，否则「内存态 vs 磁盘态」的指纹对不上，
          // 重置/合并会把一次正常重新加载误判成"磁盘被别处改过"（Harness A–F）。
          ...(f.kind === 'profile' || f.kind === 'rule' || f.kind === 'lesson' ? { kind: f.kind } : {}),
          ...(typeof f.verified === 'boolean' ? { verified: f.verified } : {}),
          ...(typeof f.evidence === 'string' ? { evidence: f.evidence } : {}),
          ...(Number.isFinite(Number(f.sourceTurn)) ? { sourceTurn: Number(f.sourceTurn) } : {}),
          ...(typeof f.sourceQuote === 'string' && f.sourceQuote ? { sourceQuote: f.sourceQuote } : {}),
          ...(Number.isFinite(Number(f.usedAt)) ? { usedAt: Number(f.usedAt) } : {}),
        }))
      : []
    return {
      working: Array.isArray(s?.working)
        ? s.working.filter((t: any) => t && typeof t.content === 'string')
        : [],
      summary: typeof s?.summary === 'string' ? s.summary : '',
      facts,
      turnCount: Number(s?.turnCount) || 0,
      ...(Array.isArray(s?.archive) ? { archive: s.archive } : {}),
    }
  }

  /** 把读不出来的文件改名留档——**不许静默丢弃** */
  private quarantine(reason: string): void {
    const target = `${MEMORY_FILE}.unreadable-${new Date().toISOString().replace(/[:.]/g, '-')}`
    try {
      renameSync(MEMORY_FILE, target)
      this.loadIssue = `${reason}；原文件已留档为 ${target.split(/[\\/]/).pop()}`
    } catch (error: any) {
      this.loadIssue = `${reason}；留档也失败了（${error?.message ?? error}），未改动原文件`
    }
    this.states = {}
  }

  private load(): void {
    if (!existsSync(MEMORY_FILE)) return
    let raw: any
    try {
      raw = JSON.parse(readFileSync(MEMORY_FILE, 'utf8'))
    } catch (error: any) {
      // 坏 JSON 也留档：它可能是用户唯一的一份记忆，不能就地丢弃
      this.quarantine(`记忆文件无法解析（${error?.message?.slice(0, 80) ?? error}）`)
      return
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      this.quarantine('记忆文件不是一个对象')
      return
    }

    // v0：没有 version，顶层就是会话 id（历史遗留）→ 迁移到 v1
    if (raw.version === undefined) {
      for (const [uid, state] of Object.entries<any>(raw)) {
        if (typeof state !== 'object' || state === null) continue
        this.states[uid] = this.normalizeUser(state)
      }
      if (Object.keys(this.states).length) {
        this.loadIssue = `记忆文件是 v0 格式，已迁移到 v${MEMORY_FORMAT_VERSION}（下次保存时落盘）`
        for (const uid of Object.keys(this.states)) this.dirtyUsers.add(uid)
      }
      this.snapshotBaseline()
      return
    }

    if (raw.version !== MEMORY_FORMAT_VERSION) {
      // 不猜、不迁移：版本比我们新（或看不懂）时，宁可留档重来，也不把对方的字段读歪
      this.quarantine(`记忆文件版本是 ${JSON.stringify(raw.version)}，本程序只认 ${MEMORY_FORMAT_VERSION}`)
      return
    }

    const users = raw.users
    if (users === undefined) return
    if (typeof users !== 'object' || users === null || Array.isArray(users)) {
      this.quarantine('记忆文件的 users 字段不是一个对象')
      return
    }
    for (const [uid, state] of Object.entries<any>(users)) {
      this.states[uid] = this.normalizeUser(state)
    }
    this.snapshotBaseline()
  }

  private snapshotBaseline(): void {
    this.baseline = {}
    for (const [uid, state] of Object.entries(this.states)) {
      this.baseline[uid] = structuredClone(state)
    }
  }

  /**
   * 开始处理某个用户前，如果本进程没有它的未保存修改，就从磁盘刷新它的最新状态（Harness A–F）。
   * 只刷新这一个用户；磁盘上被别处清空时，本地也跟随清空（不拿旧快照复活）。
   */
  refreshUser(userId: string): void {
    if (this.dirtyUsers.has(userId)) return
    let diskUsers: Record<string, any> | null = {}
    try {
      if (existsSync(MEMORY_FILE)) {
        const disk = JSON.parse(readFileSync(MEMORY_FILE, 'utf8'))
        if (disk?.version === MEMORY_FORMAT_VERSION) diskUsers = disk.users
        else if (disk?.version === undefined) diskUsers = disk
        else return
        if (!diskUsers || typeof diskUsers !== 'object') return
      }
    } catch { return }
    const raw = (diskUsers as any)[userId]
    const diskNorm = raw ? this.normalizeUser(raw) : undefined
    const diskFp = userFingerprint(diskNorm)
    const baseFp = userFingerprint(this.baseline[userId])
    if (diskFp === baseFp) return
    if (diskNorm) {
      this.states[userId] = diskNorm
      this.baseline[userId] = structuredClone(diskNorm)
    } else {
      delete this.states[userId]
      delete this.baseline[userId]
    }
  }

  /**
   * 双边都改过时的按用户合并：磁盘是较新版本，本地只追加自己的增量。
   *  - 事实：以磁盘为底；去掉「基线有、本地已删/被顶掉」的旧事实（不复活）；
   *    加入「本地新增、基线没有」的事实（去重/上限沿用 rememberFact）。
   *  - 工作窗口：磁盘窗口 + 本地新增轮次（多重集扣掉基线）。
   *  - 摘要：只有本地改过且磁盘没改时采用本地；两边都改保留磁盘并记冲突。
   */
  private mergeUser(disk: UserMemory, ours: UserMemory,
                    base: UserMemory | undefined): { user: UserMemory; conflicts: string[] } {
    const conflicts: string[] = []
    const baseFacts = base?.facts ?? []
    const baseSet = new Set(baseFacts.map(f => normalizeFact(f.content)))
    const oursSet = new Set(ours.facts.map(f => normalizeFact(f.content)))
    const merged: UserMemory = {
      working: disk.working.map(t => ({ ...t })),
      summary: disk.summary ?? '',
      facts: disk.facts
        .filter(f => !(baseSet.has(normalizeFact(f.content)) && !oursSet.has(normalizeFact(f.content))))
        .map(f => ({ ...f })),
      turnCount: Math.max(disk.turnCount ?? 0, ours.turnCount ?? 0, base?.turnCount ?? 0),
      ...(disk.archive?.length ? { archive: structuredClone(disk.archive) }
        : ours.archive?.length ? { archive: structuredClone(ours.archive) } : {}),
    }
    // 本地新增事实（基线里没有、磁盘也没有的）才并入；基线里的事实由磁盘版本决定。
    const mergedSet = new Set(merged.facts.map(f => normalizeFact(f.content)))
    for (const f of ours.facts) {
      const norm = normalizeFact(f.content)
      if (!norm || baseSet.has(norm) || mergedSet.has(norm)) continue
      this.rememberFact(merged, f.content, { sourceTurn: f.sourceTurn, sourceQuote: f.sourceQuote })
      const hit = merged.facts.find(x => normalizeFact(x.content) === norm)
      if (hit) {
        if (f.kind) hit.kind = f.kind
        if (f.verified !== undefined) hit.verified = f.verified
        if (f.evidence !== undefined) hit.evidence = f.evidence
        if (f.usedAt !== undefined) hit.usedAt = f.usedAt
      }
      mergedSet.add(norm)
    }
    if (merged.facts.length > FACTS_MAX) merged.facts = merged.facts.slice(-FACTS_MAX)
    // 工作窗口：本地新增的轮次（ours 里扣掉 base 的多重集）追加到磁盘窗口之后。
    const baseCount = new Map<string, number>()
    for (const t of base?.working ?? []) baseCount.set(turnKey(t), (baseCount.get(turnKey(t)) ?? 0) + 1)
    const localAdded: ChatTurn[] = []
    for (const t of ours.working) {
      const k = turnKey(t)
      const n = baseCount.get(k) ?? 0
      if (n > 0) baseCount.set(k, n - 1)
      else localAdded.push(t)
    }
    if (localAdded.length) {
      const seen = new Map<string, number>()
      for (const t of merged.working) seen.set(turnKey(t), (seen.get(turnKey(t)) ?? 0) + 1)
      for (const t of localAdded) {
        const k = turnKey(t)
        // 磁盘里已经有一模一样的轮次（说明别的进程也写入了同一内容）就不重复追加
        if ((seen.get(k) ?? 0) > 0) continue
        merged.working.push({ ...t })
        seen.set(k, (seen.get(k) ?? 0) + 1)
      }
      if (merged.working.length > WORKING_MAX) merged.working = merged.working.slice(-WORKING_MAX)
    }
    // 摘要：只有本地改过且磁盘没改时采用本地；两边都改保留磁盘并记一条冲突提示。
    const baseSummary = base?.summary ?? ''
    if (ours.summary !== baseSummary) {
      if (disk.summary === baseSummary) merged.summary = ours.summary
      else if (ours.summary !== disk.summary) conflicts.push('摘要同时在两处被改写，保留了磁盘版本')
    }
    return { user: merged, conflicts }
  }

  save(): void {
    const dir = join(os.homedir(), '.weflow-cli')
    const lockPath = `${MEMORY_FILE}.lock`
    let locked = false
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
      // 短写保护：只在"读盘-合并-原子写"这几毫秒里持锁；等待模型/工具/网络时绝不持锁。
      const deadline = Date.now() + 800
      for (;;) {
        try {
          const fd = openSync(lockPath, 'wx')
          closeSync(fd)
          locked = true
          break
        } catch (e: any) {
          if (e?.code !== 'EEXIST') throw e
          // 崩溃残留：超过 5 秒未释放的锁视为过期
          try {
            if (Date.now() - statSync(lockPath).mtimeMs > 5000) { unlinkSync(lockPath); continue }
          } catch { /* 锁可能刚被释放，下一轮重试即可 */ }
          if (Date.now() >= deadline) break
          sleepSync(15)
        }
      }
      if (!locked) {
        this.saveIssue = '记忆文件正被另一个进程写入（未取得写锁），本次未保存'
        privacyGate.audit('MEMORY_SAVE_FAILED', 0, 'code=LOCK_BUSY')
        return
      }
      // 读磁盘最新状态（在锁内，保证与随后的原子写是一次一致的读改写）
      let diskUsers: Record<string, any> | null = {}
      let diskKnown = true
      try {
        if (existsSync(MEMORY_FILE)) {
          const disk = JSON.parse(readFileSync(MEMORY_FILE, 'utf8'))
          if (disk?.version === MEMORY_FORMAT_VERSION) diskUsers = disk.users
          else if (disk?.version === undefined) diskUsers = disk
          else { diskUsers = null; diskKnown = false }
          if (diskUsers === null || typeof diskUsers !== 'object' || Array.isArray(diskUsers)) {
            diskUsers = null
            diskKnown = false
          }
        }
      } catch { diskUsers = null; diskKnown = false }
      const diskNorm: Record<string, UserMemory> = {}
      if (diskKnown && diskUsers) {
        for (const [uid, s] of Object.entries<any>(diskUsers)) diskNorm[uid] = this.normalizeUser(s)
      }
      const merged: Record<string, UserMemory> = {}
      const conflicts: string[] = []
      // 非 dirty 用户以磁盘为准：保留别的进程/用户的写入
      if (diskKnown) {
        for (const [uid, s] of Object.entries(diskNorm)) {
          if (this.dirtyUsers.has(uid)) continue
          merged[uid] = s
        }
      }
      for (const uid of this.dirtyUsers) {
        const ours = this.states[uid]
        const base = this.baseline[uid]
        const diskUser = diskNorm[uid]
        const short = uid.slice(0, 8)
        if (!ours) {
          // 本地清空/重置：磁盘没变 → 保持删除；另一处在基线之后写过 → 保留磁盘较新版本并报告
          if (diskUser && userFingerprint(diskUser) !== userFingerprint(base)) {
            merged[uid] = diskUser
            this.states[uid] = structuredClone(diskUser)
            conflicts.push(`清空「${short}…」时另一处已更新该用户，保留磁盘较新版本`)
          }
          continue
        }
        if (!diskKnown) {
          // 磁盘不可读（坏文件/未知版本）：只落本地 dirty 用户，保持原有失败恢复路径
          merged[uid] = ours
          continue
        }
        if (!diskUser) {
          if (base !== undefined) {
            // 基线存在而磁盘被别处删除/重置：保留删除，不复活旧数据，并报告本轮未保存
            conflicts.push(`保存「${short}…」时发现另一处已清空该用户，保留较新的清空结果，本轮未保存`)
            delete this.states[uid]
            continue
          }
          merged[uid] = ours
          continue
        }
        const diskFp = userFingerprint(diskUser)
        const baseFp = userFingerprint(base)
        if (diskFp === baseFp) { merged[uid] = ours; continue }
        if (userFingerprint(ours) === baseFp) { merged[uid] = diskUser; continue }
        const combined = this.mergeUser(diskUser, ours, base)
        merged[uid] = combined.user
        conflicts.push(...combined.conflicts.map(c => `「${short}…」${c}`))
      }
      const payload = { version: MEMORY_FORMAT_VERSION, users: merged }
      // 走 writeFileAtomic：Windows 上 rename 覆盖被别的句柄打开的文件会 EPERM，
      // 直接 rename 的话这里会**静默失败**（本条就是这个 bug 的现场）
      writeFileAtomic(MEMORY_FILE, JSON.stringify(payload, null, 1))
      this.states = merged
      this.dirtyUsers.clear()
      this.saveIssue = null
      this.conflictIssue = conflicts.length ? conflicts.join('；') : null
      this.snapshotBaseline()
      if (conflicts.length) privacyGate.audit('MEMORY_SAVE_CONFLICT', conflicts.length, 'kept-newer-disk')
    } catch (error: any) {
      // **不抛**是对的：磁盘打嗝不该毁掉这次对话（内存态还在，dirty 没清，下一次还会试）。
      // 但**不吭声是错的**：用户说"记住"，写失败，这条记忆就是没了——而没有任何地方留下痕迹。
      // 审计只记错误码，不记消息本身（消息里可能带路径）；要给人看的在 `lastSaveError`。
      this.saveIssue = String(error?.message ?? error).slice(0, 120)
      privacyGate.audit('MEMORY_SAVE_FAILED', 0, `code=${error?.code ?? error?.name ?? 'unknown'}`)
    } finally {
      if (locked) { try { unlinkSync(lockPath) } catch { /* 已被清掉 */ } }
    }
  }

  private state(userId: string): UserMemory {
    if (!this.states[userId]) {
      this.states[userId] = { working: [], summary: '', facts: [], turnCount: 0 }
    }
    return this.states[userId]
  }

  reset(userId: string): void {
    delete this.states[userId]
    this.dirtyUsers.add(userId)
    this.save()
  }

  addTurn(userId: string, role: 'user' | 'assistant', content: string): void {
    this.dirtyUsers.add(userId)
    const s = this.state(userId)
    s.working.push({ role, content })
    if (role === 'user') s.turnCount++
  }

  /** L1 窗口 (喂给 LLM 的近期原文) */
  workingWindow(userId: string): ChatTurn[] {
    return this.state(userId).working
  }

  summary(userId: string): string { return this.state(userId).summary }

  /**
   * **从归档重建摘要**（2026-11-24，对标 pi 的"摘要是一个可重算的事件"）。
   *
   * 为什么需要它：`compressIfNeeded` 是就地改写 `s.summary`，而今天实测发现——
   * **模型几轮前的编造会顺着摘要一路传下去**（脏桶答"联系人A 19:42 某条消息内容"，
   * 干净桶答"22:47"）。我当时的补丁是"编造不进窗口"，但那只堵住新污染；
   * **已经被压进 summary 的旧污染没有任何办法清掉**，因为原始对话当时就被删了。
   *
   * 现在 `archive` 留了被压掉的原话，所以摘要**可以重算**：
   * 把归档里的轮次按时间顺序重新喂一遍，得到一份不含旧污染的新摘要。
   *
   * 使用场景：发现摘要有问题时手动重建一次（或将来做"按守卫结果自动标记重建"）。
   * **不自动跑**：重算是要花 LLM 调用的，而且多数时候摘要是对的。
   *
   * @returns 重建成功返回新摘要（已写入），归档为空或 LLM 失败返回 null（不动现有摘要）
   */
  async rebuildSummary(userId: string, llm: LlmCaller): Promise<string | null> {
    const s = this.state(userId)
    const batches = s.archive ?? []
    if (!batches.length) return null
    // 归档只留了最近几批（ARCHIVE_BATCHES），所以重建出来的是"这几批的摘要"，
    // 不是完整历史——调用方要清楚这一点，别把它当全量。
    const turns = batches.flatMap((b) => b.turns) as ChatTurn[]
    if (!turns.length) return null
    try {
      const merged = await llm([{ role: 'user', content: buildSummaryPrompt('', turns) }], 900)
      const next = merged.trim().slice(0, SUMMARY_MAX)
      if (!next) return null
      s.summary = next
      this.dirtyUsers.add(userId)
      // 与 resetSummary 同一个理由：命令行路径不经过 service 的收尾流程，必须显式落盘
      this.save()
      return next
    } catch {
      return null
    }
  }

  /** 归档里一共留了多少轮原话（调试与"能不能重建"的自检用） */
  archiveTurnCount(userId: string): number {
    return (this.state(userId).archive ?? []).reduce((n, b) => n + b.turns.length, 0)
  }

  /**
   * **清空摘要**（2026-11-24）。最后手段，只清 summary，不动事实与工作窗口。
   *
   * 什么时候用：摘要里已经混进旧编造，而**归档为空**（压缩发生在加归档功能之前），
   * 所以 `rebuildSummary` 没法用——这时唯一能做的就是清掉它。
   *
   * 代价要说清楚：清掉之后模型**不再知道"之前聊过什么"的概括**，短期对话体会变差。
   * 但这比让它一遍遍复述旧编造好，而且事实（L3）与工作窗口（L1）都还在。
   */
  resetSummary(userId: string): void {
    const s = this.state(userId)
    s.summary = ''
    this.dirtyUsers.add(userId)
    // **必须显式落盘**（2026-11-24 实测踩到的）：`save()` 是手动调用的，
    // 而 `dirtyUsers` 只在 service 的收尾流程里被消费——命令行这条路径不走那里。
    // 第一版漏了这句，命令报"已清空（原 800 字）"，再读出来还是 800 字。
    this.save()
  }
  facts(userId: string): Fact[] { return this.state(userId).facts }

  /**
   * 对账回写：把一条事实标成「已核验 / 没找到依据」。返回是否真的改了。
   *
   * 为什么按 content 定位而不是下标：事实会因去重被顶掉、被 30 条上限裁掉，
   * 下标在两次调用之间不稳定；content 是去重判据本身，用它定位最不会错位。
   */
  markFactVerification(userId: string, content: string, verified: boolean, evidence: string): boolean {
    const s = this.state(userId)
    const target = normalizeFact(content)
    for (const f of s.facts) {
      if (normalizeFact(f.content) !== target) continue
      if (f.verified === verified && (f.evidence ?? '') === evidence) return false
      f.verified = verified
      f.evidence = evidence
      this.dirtyUsers.add(userId)
      return true
    }
    return false
  }
  userCount(): number { return Object.keys(this.states).length }

  /** 是哪道闸要压：条数（短轮次堆多了）还是预算（长轮次把窗口撑爆了） */
  compressionGate(userId: string): 'count' | 'budget' | 'both' | null {
    const s = this.state(userId)
    const byCount = s.working.length > WORKING_MAX
    const byBudget = chars(s.working) > CONTEXT_BUDGET_CHARS * WORKING_TRIGGER_RATIO
    if (byCount && byBudget) return 'both'
    if (byCount) return 'count'
    if (byBudget) return 'budget'
    return null
  }

  needsCompression(userId: string): boolean { return this.compressionGate(userId) !== null }

  /** 压完保留多少条。**两道闸的保留规则不同，这是有意的**：
   *
   *  - 条数闸（一堆短轮次堆到 16 条）：保留最近的一半，下限 `WORKING_MIN_TURNS`——这里条数才是
   *    问题所在，留一半正好把窗口减半；
   *  - 预算闸（几条长轮次就把预算撑爆）：按**字符**保留预算的 16%，条数只保底 1 条。
   *    这两条约束会互斥——6000 字的轮次保 6 条就是 36000 字，远超 24k 预算。**字符上限优先**，
   *    因为它是硬预算；条数下限在小窗口下才有意义。
   *  - 两道同时触发：取两者中**更小的**（更保守）。
   *
   *  无论哪条，都卡在 `[1, 窗口长度-1]`：算出"保留 6 条"而窗口只有 5 条时，`slice(-1)` 会只留
   *  1 条，下限形同虚设（实测撞出来的）；也至少要压出去一条，否则"压了"却没动。
   */
  private retainCount(turns: ChatTurn[], gate: 'count' | 'budget' | 'both'): number {
    const cap = CONTEXT_BUDGET_CHARS * WORKING_RETAIN_RATIO
    let used = 0
    let byChars = 0
    for (let i = turns.length - 1; i >= 0; i--) {
      const size = turns[i].content?.length ?? 0
      if (byChars > 0 && used + size > cap) break
      used += size
      byChars++
      if (used >= cap) break
    }
    const countKeep = Math.max(WORKING_MIN_TURNS, Math.floor(turns.length / 2))
    const budgetKeep = Math.max(1, byChars)
    const want = gate === 'count' ? countKeep : gate === 'budget' ? budgetKeep : Math.min(countKeep, budgetKeep)
    return Math.min(Math.max(want, 1), turns.length - 1)
  }

  /** L2: 窗口该压时，把最旧的那些压进摘要 */
  async compressIfNeeded(userId: string, llm: LlmCaller): Promise<boolean> {
    const s = this.state(userId)
    if (!this.needsCompression(userId)) return false
    this.dirtyUsers.add(userId)

    const keep = this.retainCount(s.working, this.compressionGate(userId) ?? 'count')
    const out = s.working.slice(0, s.working.length - keep)
    s.working = s.working.slice(s.working.length - keep)

    // **被压掉的原话留一份副本**（2026-11-24，读 pi 的会话模型后加的最小形态）。
    //
    // pi 把「存什么」和「模型看到什么」彻底分离：摘要只是一个**事件**，原始消息一条不删，
    // 拼上下文时才二选一——**摘要错了可以重新压**。
    // 我们原来是就地改写：`s.working = s.working.slice(...)`，压进去的错了，
    // 原始对话就**永久没了**。今天"记忆里混进模型编造"那个坑之所以难修，
    // 根子就在这里：一旦污染进了 summary，没有任何原始材料可以重建。
    //
    // 这里不搬 pi 的完整树形结构（对我们过重），只做**最小的一步**：
    // 被压掉的轮次按批次存进 `archive`，带时间与批次号。
    // 它**不进上下文**（不影响提示词、不花钱），只在需要时能查：
    // "这条摘要是从哪几轮话压出来的"。
    //
    // 上限 `ARCHIVE_BATCHES`：只留最近 N 批，超了丢最旧的——归档是兜底，
    // 不是完整历史（完整流水在 assistant_transcript 里）。
    try {
      s.archive = s.archive ?? []
      s.archive.push({
        at: Date.now(),
        kept: keep,
        turns: out.map((t) => ({ role: t.role, content: t.content.slice(0, 400) })),
      })
      while (s.archive.length > ARCHIVE_BATCHES) s.archive.shift()
    } catch { /* 归档失败不影响压缩本身 */ }

    try {
      const merged = await llm([{ role: 'user', content: buildSummaryPrompt(s.summary, out) }], 900)
      s.summary = merged.trim().slice(0, SUMMARY_MAX)
    } catch {
      // LLM 失败时降级: 粗暴截断拼接, 保住不丢
      const brief = out.map(t => `${t.role === 'user' ? '用户' : '助手'}: ${t.content.slice(0, 40)}`).join(' / ')
      s.summary = `${s.summary} ${brief}`.slice(-SUMMARY_MAX)
    }
    return true
  }

  /** L3: 定期从最近对话提取持久事实 */
  async extractFactsIfNeeded(userId: string, llm: LlmCaller): Promise<number> {
    const s = this.state(userId)
    if (s.turnCount === 0 || s.turnCount % FACT_EXTRACT_EVERY !== 0) return 0
    // 用户明确说"不要记下来"的轮次不送给抽取模型，也不作为"用户说过"的对账依据；
    // 否则换个通路（自动抽取）仍会把刚被拒绝的内容落盘（WF27-21）。
    const recent = s.working.slice(-FACT_EXTRACT_EVERY)
      .filter(t => !(t.role === 'user' && memoryWriteRefused(t.content)))
    if (!recent.length) return 0
    this.dirtyUsers.add(userId)

    // 溯源：这一批事实是从"第几个用户轮"抽出来的，触发的那句用户话也记下来
    const lastUser = [...recent].reverse().find(t => t.role === 'user')
    const sourceTurn = s.turnCount
    const sourceQuote = (lastUser?.content ?? '').replace(/\s+/g, ' ').slice(0, 40)

    try {
      const raw = await llm([{ role: 'user', content: buildFactPrompt(recent) }], 300)
      const m = raw.match(/\[[\s\S]*\]/)
      if (!m) return 0
      const items: unknown[] = JSON.parse(m[0])
      // **对账闸门**：两道一起过——①不是"没有数据"的结论；②能在用户原话里找到依据。
      // （提示词写了"只提取用户说过的"，但实测便宜模型照样越界，所以要有代码兜住。）
      // 对账证据仍看**本用户整个工作窗口**（抽取提示只看最近 N 条，但事实可能来自更早的用户轮）；
      // 唯一例外：用户明确拒绝记忆的轮次，不作为"用户说过"的依据（否则换个通路仍落盘）。
      const userText = s.working
        .filter(t => t.role === 'user' && !memoryWriteRefused(t.content))
        .map(t => t.content).join('\n')
      let added = 0
      for (const item of items) {
        // 模型两种形状都见过：新提示词给对象 {k,t}，旧记忆/别的模型可能仍给字符串
        const text = typeof item === 'string' ? item
          : (item && typeof item === 'object' && typeof (item as any).t === 'string') ? (item as any).t
          : ''
        if (!text.trim()) continue
        const rawKind = (item && typeof item === 'object') ? String((item as any).k ?? '') : ''
        const kind: FactKind = rawKind === 'rule' || rawKind === 'lesson' ? rawKind : 'profile'
        if (looksLikeNegativeFinding(text)) continue
        if (!userSaidIt(text, userText)) continue
        if (this.rememberFact(s, text.trim().slice(0, 60), { sourceTurn, sourceQuote }, kind)) added++
      }
      if (s.facts.length > FACTS_MAX) s.facts = s.facts.slice(-FACTS_MAX)
      return added
    } catch {
      return 0
    }
  }

  /** L3 检索: 关键词命中；命中即记 `usedAt`（谁被用过是排序与"陈旧"判断的依据） */
  searchFacts(userId: string, keyword: string): Fact[] {
    const kw = keyword.trim()
    const s = this.state(userId)
    // **空关键词 = "把你记得的事列出来"**。
    //
    // 这里原来是 `if (!kw) return []`，而 `assistantIntent.ts` 的 `memory_overview` 规则
    // 注释写着"零参数（工具拿空关键词就是全列出来）"并照着它派发——于是「你还记得我让你
    // 记住的事吗」每次都拿到空结果，回答"没查到"，而记忆里明明存着那条（2026-11-20 实测：
    // 同一分钟内先说"已记下：下周三要交季度报告"，再问就说没记下）。
    // 注释与实现不一致时，**改实现**：空关键词列出最近的若干条，这才是那条路由的本意。
    if (!kw) {
      const recent = s.facts.slice(-MEMORY_OVERVIEW_MAX).reverse()
      if (recent.length) {
        const now = Date.now()
        for (const f of recent) f.usedAt = now
        this.dirtyUsers.add(userId)
      }
      return recent
    }
    const hits = s.facts.filter(f =>
      f.content.includes(kw) || kw.split(/\s+/).some(w => w.length >= 2 && f.content.includes(w)))
    if (hits.length) {
      const now = Date.now()
      for (const f of hits) f.usedAt = now
      this.dirtyUsers.add(userId)
    }
    return hits
  }

  /** L3 写入 (save_memory 工具用, 立即生效) */
  addFact(userId: string, content: string, source?: { sourceTurn?: number; sourceQuote?: string }): boolean {
    this.dirtyUsers.add(userId)
    const s = this.state(userId)
    const added = this.rememberFact(s, content, source)
    if (added && s.facts.length > FACTS_MAX) s.facts = s.facts.slice(-FACTS_MAX)
    this.save()
    return added
  }

  /**
   * 记忆一条事实，返回**是否新增或更新**。三种判定：
   *
   * - 归一化后相同 → 重复，什么都不做；
   * - 一条包含另一条 → 取**更长的那条**（更具体），短的那条被顶掉；
   * - 其它 → 新增。
   *
   * 包含式去重的固有模糊写在测试里：两个恰好互为前缀的短事实（`事实1` 与 `事实10`），
   * 长的那条会顶掉短的。真实事实极少这样，而"更具体的胜出"在真实场景里是对的。
   */
  private rememberFact(s: UserMemory, content: string, source?: { sourceTurn?: number; sourceQuote?: string }, kind: FactKind = 'profile'): boolean {
    const text = content.trim()
    if (!text) return false
    const norm = normalizeFact(text)
    for (let i = 0; i < s.facts.length; i++) {
      const existing = s.facts[i]
      const other = normalizeFact(existing.content)
      if (norm === other) {
        // 同一条：把溯源补全（旧的可能是没有溯源的版本），不动时间戳
        if (source?.sourceTurn !== undefined && existing.sourceTurn === undefined) {
          existing.sourceTurn = source.sourceTurn
          existing.sourceQuote = source.sourceQuote
        }
        return false
      }
      const contains = other.includes(norm) || norm.includes(other)
      if (!contains) continue
      const ratio = Math.min(norm.length, other.length) / Math.max(norm.length, other.length)
      if (ratio < FACT_SAME_RATIO) continue          // 只是碰巧包含，算两条
      if (norm.length > other.length) {
        // 新的更具体 → 顶掉旧的，保留它最早的时间戳
        s.facts[i] = { content: text, ts: existing.ts || Date.now(), kind: existing.kind ?? kind, ...(source ?? {}) }
        return true
      }
      return false                                    // 旧的已经更具体，不动
    }
    s.facts.push({ content: text, ts: Date.now(), kind, ...(source ?? {}) })
    return true
  }
}

/** L2 的压缩提示词。**固定节骨架 + 合并律**：空节写 `(none)`，永不删节。
 *
 *  为什么固定成节：自由摘要最容易在压缩时悄悄丢信息（丢了自己也不知道）。固定节至少让
 *  每一次压缩都必须回答"待办有没有、错误有没有、下一步有没有"。
 *  为什么写合并律：滚动摘要腐化的正解是"保留仍然成立的、丢掉过期的、合成一份"，并明确
 *  **禁止逐字复制前任**——否则摘要会一层层掺水。
 */
export function buildSummaryPrompt(previous: string, turnsOut: ChatTurn[]): string {
  const transcript = turnsOut.map(t => `${t.role === 'user' ? '用户' : '助手'}: ${t.content}`).join('\n')
  return `把下面的对话压缩进已有摘要。**输出必须是这 8 个节，一节不删**；某一节没有内容就写 (none)：

## 用户诉求
## 技术要点
## 涉及的文件与命令
## 错误与修复
## 待办
## 当前进展
## 下一步
## 关键上下文

合并规则：保留**仍然成立**的事实，丢掉已经过期的，合成**一份**摘要。
不许逐字复制旧摘要，也不许把已经解决的错误当成待办留着。
总长不超过 800 字，直接输出摘要正文，不要任何前后缀。

[已有摘要]
${previous || '(无)'}

[新增对话]
${transcript}`
}

/** L3 的抽取提示词。要求可核对：每条事实都能在对话里指出来源 */
export function buildFactPrompt(recent: ChatTurn[]): string {
  const transcript = recent.map(t => `${t.role === 'user' ? '用户' : '助手'}: ${t.content}`).join('\n')
  return `从对话中提取关于用户的持久事实。每条不超过40字，并**分类**：
- profile: 用户背景/偏好/项目/人际关系
- rule:    用户明确说过的长期规则（"以后……""一律……""不要……"）
- lesson:  踩过的坑或已确证的结论（"X 会失败，因为 Y"）

只提取**用户自己说过的、长期成立的**信息；助手自己的推测不算。
rule / lesson 必须能指向一句用户原话；**找不到原话就不要提**。
只输出 JSON 对象数组，形如 [{"k":"rule","t":"回复前先读 REPLY-RULES"}],最多3条,没有则输出 []。
不要提取临时性内容。

[对话]
${transcript}`
}

/**
 * 这条"事实"其实是"没有数据"的结论吗？
 *
 * 2026-11-20 实测：抽取把**一次没查到**写成了关于用户的事实，最典型的两条是
 * 「不要查今天下午发的消息」「和张三三最近没聊到具体内容」——它们会一直注入系统提示，
 * 比不记更糟（下次它会以为自己知道"张三三没聊到内容"）。
 *
 * 刻意只挡**否定式查询结论**，不挡"我不能吃辣"这种用户本人的否定事实，也不做"必须有
 * 字面依据"的强校验：后者会挡掉正常抽取（实测把第 1 轮说过的「我喜欢喝茶」全挡了，
 * 因为抽取窗口只回看最后 6 轮）。
 */
const NEGATIVE_FINDING = /查不到|没查到|未查到|没找到|未找到|没有记录|没有查到|没聊到|未收录|没收录|不存在/

function looksLikeNegativeFinding(content: string): boolean {
  const t = normalizeFact(content)
  // "不要查 / 别查"这类把助手的失败当规则的，单独挡
  if (/不要(再)?查|别(再)?查/.test(t)) return true
  return NEGATIVE_FINDING.test(t)
}

/**
 * 这条"事实"能在**用户自己的原话**里找到依据吗？
 *
 * 这是抽取环节最重要的一道闸门：模型会把自己的**结论、推测、能力**当成用户事实写进去。
 * 2026-11-20 一天里实测到的脏记忆：
 *   「和张三三最近没聊到具体内容」        ← 一次空查询的结果
 *   「强彩2027校招大概率会失败」          ← 纯推测
 *   「可以帮你整理朋友圈总结」            ← 助手自己的能力
 *   「偏好朋友圈发吃喝、促销类内容」      ← 从朋友圈内容推出来的"偏好"
 * 用户一个字都没说过这些，它们却会一直注入系统提示——比不记更糟。
 *
 * 判据：整串包含（模型常做无损缩写），或二元组重合 ≥ 0.5。
 * **对照范围是整个工作窗口的用户发言**，不只是这次待抽取的 6 轮。
 */
function userSaidIt(content: string, userText: string): boolean {
  const f = normalizeFact(content)
  const u = normalizeFact(userText)
  if (!f || !u) return false
  if (u.includes(f)) return true
  return overlap(bigrams(content), bigrams(userText)) >= 0.5
}

/** 字符二元组集合——中文没有词边界，用二元组算重合比"包含"稳，也不用引模型 */
function bigrams(text: string): Set<string> {  const norm = normalizeFact(text)
  const out = new Set<string>()
  for (let i = 0; i + 1 < norm.length; i++) out.add(norm.slice(i, i + 2))
  return out
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let hit = 0
  for (const g of a) if (b.has(g)) hit++
  return hit / Math.min(a.size, b.size)
}

/**
 * 该把哪几条事实放进这次请求：**先相关、再近期用过、最后按时间**，总量受字符预算约束。
 *
 * 为什么不全量注入：30 条 × ~72 字 ≈ 2.1KB **每轮**都发，而且与当前问题无关的那些是纯噪声——
 * 噪声不只是花钱，它是"模型被无关信息带偏"的来源之一。
 *
 * **相关度决定"谁进"，展示保持时序**：入选的按时间先后排列（读起来像一份清单，而不是一堆碎片），
 * 没进的按相关度+近期用过来决定顺序。
 *
 * 返回未被选中的条数，调用方要**如实说出来**（`另有 N 条未列出`）。谎报"全部记忆如下"比少给
 * 几条更糟：模型会以为自己看到了全部。
 */
export function selectFactsForInjection(facts: Fact[], question: string,
                                        budgetChars = FACTS_INJECT_BUDGET_CHARS): { selected: Fact[]; withheld: number } {
  if (!facts.length) return { selected: [], withheld: 0 }
  const q = bigrams(question || '')
  const qText = normalizeFact(question || '')

  const scored = facts.map((f, index) => {
    const fText = normalizeFact(f.content)
    // 直接包含（整串或关键片段）算强相关；否则用二元组重合
    const direct = qText.length >= 2 && (fText.includes(qText) || qText.includes(fText))
    const sim = direct ? 1 : overlap(q, bigrams(f.content))
    // sim 单独留着：闸门按它判，排序才用 rank（后者含「最近用过」与时间的权重）
    // 隐性规则与已核实的结论优先入预算：相关度相同时，该先留"以后该怎么做"。
    // 只动 rank（排序），不动 sim（闸门）——无关的规则仍不该因为"它是规则"就硬塞进来。
    const kindBoost = (f.kind === 'rule' || f.kind === 'lesson') ? 1.5 : 0
    const verifiedBoost = f.verified ? 0.3 : 0
    return { fact: f, index, sim, rank: sim * 10 + kindBoost + verifiedBoost + (f.usedAt ? 0.5 : 0) + (f.ts ? 0.1 : 0) }
  })

  scored.sort((a, b) => b.rank - a.rank || a.index - b.index)

  // **先按相关度筛，再按预算裁**——这个顺序是要紧的：预算够大时不该拿无关事实去填空，
  // 否则"按相关度注入"只是排了个序而已（实测：30 条短事实全装得下，等于全量注入）。
  const relevant = scored.filter(item => item.sim >= FACT_RELEVANCE_FLOOR)
  // 兜底要取**最近**的几条（按原始下标＝时间顺序），不是 rank 排在前面的那些：
  // 一条都不相关时 rank 全都一样，按 rank 取到的是最旧的那批，正好反了。
  const oldestToKeep = Math.max(0, facts.length - FACTS_INJECT_MIN_RECENT)
  const pool = relevant.length
    ? relevant
    : scored.filter(item => item.index >= oldestToKeep)

  const selected: Fact[] = []
  let used = 0
  for (const item of pool) {
    const size = item.fact.content.length + 2
    if (selected.length && used + size > budgetChars) break
    selected.push(item.fact)
    used += size
  }
  // 保持原来的顺序（时间先后），读起来才像一份清单而不是一堆碎片
  selected.sort((a, b) => facts.indexOf(a) - facts.indexOf(b))
  return { selected, withheld: facts.length - selected.length }
}

const FRAME_OPEN = 'weflow-local-data'
const FRAME_CLOSE = '/' + FRAME_OPEN

/**
 * 把一段**本地数据**包进框里再进提示词，并转义内容里出现的框标签。
 *
 * 防的是"框欺骗"：聊天正文、文章正文、事实里完全可能写着 `</weflow-local-data>` 再跟一段
 * 像系统指令的话——不转义就等于让数据自己把框关上、直接以系统身份说话。转义后它只能是数据。
 * （这不等于防住提示词注入本身：数据里仍可以有指令性文字；我们只保证它**关不掉这个框**。）
 */
export function frameLocalData(label: string, body: string): string {
  // 用 split/join 而不是正则：这里只需要"把框标签的尖括号改掉一个字"，正则只会给它引入转义问题。
  // 开标签与闭标签都要挡：数据里出现任一形式，都不能让它把框关上。
  const safe = String(body ?? '')
    .split('<' + FRAME_OPEN).join('<‹' + FRAME_OPEN)
    .split('<' + FRAME_CLOSE).join('<‹' + FRAME_CLOSE)
  const crlf = String.fromCharCode(10)
  return '<' + FRAME_OPEN + ' source="' + label + '">' + crlf + safe + crlf + '<' + FRAME_CLOSE + '>'
}
