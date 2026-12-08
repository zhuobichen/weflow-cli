/**
 * 助手工具里的**知识库 / 概念页**那一簇（方向 5 第二刀）。
 *
 * 含两条线的目录解析（`vaultRoot` / `vaultDirs` / `VAULT_LINE_LABELS`）、概念名消毒、
 * 正文与出链提取、以及概念子图与邻居。它们只依赖 path/fs 与输出根，不碰聊天服务。
 *
 * `VAULT_LINE_LABELS` 与 Python 侧 `_utils.LINE_LABELS` 是同一份名单，
 * 由 `test/concept-dirs-agreement.test.ts` 钉住一致 —— 搬动不改这份名单。
 */
import { dirname, join } from 'path'
import { resolveOutputRoot } from '../utils/outputRoot.js'
import { existsSync, readFileSync } from 'fs'

/**
 * 知识库那两条线的 `Concepts` 目录。**同样可注入**（`WEFLOW_ASSISTANT_VAULT_DIR`），
 * 与上面 `bizDailyDir` / `reviewsDir` 是同一条理由：评测跑在临时家目录里，包内那个
 * `output/wechat-vault/` 必然为空，`get_concepts` 就只能测到「还没编译过」那一支——
 * 要给它写用例，就得能把这个根换掉。（做成函数而不是常量：环境变量要在**每次调用**时读。）
 */
export const vaultRoot = (): string =>
  process.env.WEFLOW_ASSISTANT_VAULT_DIR || join(resolveOutputRoot(), 'wechat-vault')

export const vaultDirs = (): string[] => {
  const root = vaultRoot()
  return [join(root, 'Wiki', 'Concepts'), join(root, 'Chat', 'Concepts')]
}

/**
 * 线的展示名 —— **TS 侧只此一份**。原来有两处各自从路径里找 `Chat` 这个词猜
 * （`wiki_health` 与 `get_vault_stats`），改词的那天只会改到一半。
 *
 * 与 Python 侧 `_utils.LINE_LABELS` 是同一份名单，靠 `test/concept-dirs-agreement.test.ts`
 * 钉住一致（跨语言没法共享一个常量，这个仓库对这类常量的既有做法就是"各写各的、由测试钉住"）。
 *
 * **两条线各自一个根之后这里要跟着改**：路径里不会再有 `Wiki`/`Chat` 这一段。
 * 到那时 `wiki_health` 已经直接取 Python 给的 `report.lineLabel`（认得线的目录它都会给），
 * 这里只剩"认不出的目录"这一支要兜底。
 */
export const VAULT_LINE_LABELS: Record<string, string> = { wiki: '文章线', chat: '聊天线' }

/** 概念目录 → 线 id（`wiki`/`chat`）。按**路径段**认（`…/Wiki/Concepts`）；认不出返回 null，不猜。 */
export function vaultLineId(dir: string): string | null {
  const segments = dir.split(/[\\/]/).map(s => s.toLowerCase())
  for (const id of Object.keys(VAULT_LINE_LABELS)) {
    if (segments.includes(id)) return id
  }
  return null
}

/** 概念目录 → 线的展示名。**认不出线就返回目录名，不猜成某一条**。 */
export function vaultLineLabel(dir: string): string {
  const id = vaultLineId(dir)
  if (id) return VAULT_LINE_LABELS[id]
  return dir.split(/[\\/]/).filter(Boolean).pop() || dir
}

/**
 * 工具参数里的 `line`：`wiki` / `chat` / `all`，不传就是 `wiki`（两条线分开之后，
 * **默认只看文章线**，要合起来看显式给 `all`）。
 *
 * 认不出的值返回 `null` 让调用方**报错**，而不是当 `all`：`line: 'wiki '` 或 `'Wiki'`
 * 悄悄变成"两条线都搜"的话，"我限定住了"就是句假话，而结果里看不出来。
 */
export function toolLine(value: unknown): 'wiki' | 'chat' | 'all' | null {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return 'wiki'
  return raw === 'wiki' || raw === 'chat' || raw === 'all' ? raw : null
}

/** 线 id → 展示名（工具输出里说"搜了哪条"用）。 */
export function lineLabelOf(line: 'wiki' | 'chat' | 'all'): string {
  return line === 'all' ? '两条线' : (VAULT_LINE_LABELS[line] ?? line)
}

/**
 * 概念名 → 文件名。**与 `compile_wiki` 是同一套规则**（非法字符换下划线、截到 60 字）。
 *
 * 这里必须消毒：邻居名是从**文件内容**里读出来的，直接拼进路径就能走出目录
 * （`../../` 那类）。文件名规则两边不一致也会让"查得到"变成"查不到"。
 */
export function safeConceptFile(name: string): string {
  return `${name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60)}.md`
}

/** 概念页正文的第一句（跳过 frontmatter、标题、引用、列表）——给"这个邻居是什么"。 */
/**
 * 页面里「正文」的那一部分：`## 来源` 之前。
 *
 * **来源段不算正文** —— 它列的是文章标题（可能 300+ 条），拿它做「这个词在这页里吗」的判断，
 * 会把「某篇来源的标题里含这个词」报成「正文提及」。
 */
/**
 * 去掉 YAML frontmatter，只留正文。
 *
 * 概念页的 frontmatter 有 `title/type/tags/verified/created/topics/sources/summary_by`——
 * 那些是**元数据**，不是页内容。`search_knowledge` 原来直接把 `page.slice(0, 2000)` 给出去，
 * 于是模型读到的第一段是 `title: "…"`、`sources: [2026-05-06-…]`（EXP-026 真实数据验证时发现）。
 * 既占上下文，又容易让模型把元数据当正文复述。
 */
export function stripFrontmatter(text: string): string {
  if (!text.startsWith('---')) return text
  const end = text.indexOf('\n---', 3)
  return end > 0 ? text.slice(end + 4).trim() : text
}

export function pageBody(text: string): string {
  const at = text.indexOf('## 来源')
  return at === -1 ? text : text.slice(0, at)
}
/**
 * 概念页里「来源」那一节指向的原文（按出现顺序）。
 *
 * **与 `relatedNames` 的分工**：那个取「## 相关概念」（图上的邻居），这个取「## 来源」
 * （`2026-03-26-标题` 这种原文锚点，指向 `biz-daily/<date>/<topic>/<公众号>-<标题>.md`）。
 *
 * 在此之前**两段只用了前一段**：`search_knowledge` 返回"概念正文 + 邻居概念"，
 * 来源段整个没进结果——而那正是"从概念下钻到原文"的唯一入口。
 * `pageBody()` 早就把来源段排除在"正文"之外（它会列 300+ 条标题），
 * 但排除之后没有别的地方把它读出来（2026-12-01）。
 *
 * 入参是**页面文本**（不是路径）：调用方已经读过文件了，不再多读一遍。
 */
export function sourceLinks(text: string): string[] {
  const start = text.indexOf('## 来源')
  if (start < 0) return []
  const rest = text.slice(start + 1)
  const end = rest.indexOf('\n## ')
  const section = end > 0 ? rest.slice(0, end) : rest
  return [...section.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)]
    .map(match => match[1].replace(/\.md$/, '').trim())
    .filter(Boolean)
}

/**
 * 在知识库目录里找一个概念页。`fromDir` 只是**优先起点**（同名跨线时沿来处走），
 * 不是限制——另一条线的同名页仍会被回退找到，与 `conceptSubgraph` 同一条规则。
 *
 * 抽成模块级是为了 `trace_concepts` / `concept_bridges` 共用同一份定位逻辑：
 * 两份各写一次的话，改消毒规则或跨线回退时只会改到一半。
 */
export function findConceptPage(name: string, fromDir?: string): string | null {
  const dirs = fromDir ? [fromDir, ...vaultDirs().filter(d => d !== fromDir)] : vaultDirs()
  for (const dir of dirs) {
    const candidate = join(dir, safeConceptFile(name))
    if (existsSync(candidate)) return candidate
  }
  return null
}

/** 概念页里「相关概念」那一节指向的名字（按出现顺序）。 */
export function relatedNames(pagePath: string): string[] {
  const text = readFileSync(pagePath, 'utf8')
  const start = text.indexOf('## 相关概念')
  if (start < 0) return []
  const rest = text.slice(start + 1)
  const end = rest.indexOf('\n## ')
  const section = end > 0 ? rest.slice(0, end) : rest
  return [...section.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)]
    .map(match => match[1].replace(/\.md$/, '').trim())
    .filter(Boolean)
}

/**
 * 从一页出发，**沿着图走若干跳**，逐层返回 `{名字, 一句定义, 从谁连过来}`。
 *
 * 与 `conceptNeighbors` 的分工：那个给"一跳"（本页 + 直接邻居），这个给"一片"。助手此前只能
 * 一跳一跳地查（工具说明里写着"可以顺着它们再用本工具逐跳查下去"），但那要**模型自己决定**
 * 下一跳查谁。一次给两跳，它就能直接看到"这个概念周围的生态"。
 *
 * 三条规矩：
 * - **去重**：一个概念在图上有多条路径时只留**最先到达**的那条（BFS 保证它跳数最少），
 *   否则同一个名字会在好几层里重复出现，读的人分不清；
 * - **封顶**（`maxNodes`）：4 个邻居乘 4 乘 4 就是 64 —— 不封顶第三跳能把输出撑爆，而模型
 *   读不完的图等于没给。截断了要**说出来**（`truncated`），不能默默少给；
 * - **没建页的邻居照旧报数**（`missing`），不静默吞掉。
 */
export function conceptSubgraph(pageName: string, depth = 2, maxNodes = 30,
                                wikiDirs: string[] = vaultDirs(), homeDir?: string): {
  levels: Array<Array<{ name: string; brief: string; via: string }>>
  truncated: boolean
  missing: number
} {
  // 同 `conceptNeighbors`：传字符串会静默地按字符遍历，所以这里响，不猜。
  if (typeof wikiDirs === 'string') {
    throw new TypeError('conceptSubgraph 的 wikiDirs 要的是目录数组，不是单个字符串')
  }
  // 邻居可能住在另一个目录（文章概念指向聊天概念、反之亦然），所以查找跨目录。
  // `homeDir` 只影响**起点那一页**：两条线各有一张同名页时，"第一个有这个文件的目录"
  // 永远选出文章线那张，于是聊天线那张根本走不到 —— 而调用方（`search_knowledge`）
  // 正好知道这一趟命中的是哪条线。
  const find = (name: string, from?: string): string | null => {
    const dirs = from ? [from, ...wikiDirs.filter((d) => d !== from)] : wikiDirs
    for (const dir of dirs) {
      const candidate = join(dir, safeConceptFile(name))
      if (existsSync(candidate)) return candidate
    }
    return null
  }
  // **这一趟在哪条线上**：起点由 `homeDir` 定，之后沿 BFS **往下继承** —— 与图谱那边
  // "先在页自己那条线里解析、线里没有才回退到另一条"是**同一条规则**。不继承的话每一跳
  // 都会重新按"第一个有这个文件的目录"选，于是聊天线那一支走着走着就窜到文章线去了。
  const resolved = new Map<string, string>()
  const resolve = (name: string, from?: string): string | null => {
    const hit = resolved.get(name)
    if (hit) return hit
    const path = find(name, from)
    if (path) resolved.set(name, path)
    return path
  }
  const start = resolve(pageName, homeDir)
  if (!start) return { levels: [], truncated: false, missing: 0 }

  const seen = new Set<string>([pageName])
  const levels: Array<Array<{ name: string; brief: string; via: string }>> = []
  let frontier = [pageName]
  let truncated = false
  let missing = 0
  for (let hop = 0; hop < depth && frontier.length; hop += 1) {
    const level: Array<{ name: string; brief: string; via: string }> = []
    const next: string[] = []
    for (const from of frontier) {
      const fromPath = resolved.get(from) || resolve(from)
      if (!fromPath) continue
      const home = dirname(fromPath)
      for (const name of relatedNames(fromPath)) {
        if (seen.has(name)) continue
        const target = resolve(name, home)
        if (!target) {
          missing += 1
          continue
        }
        if (seen.size >= maxNodes) {
          truncated = true
          continue
        }
        seen.add(name)
        level.push({ name, brief: conceptBrief(readFileSync(target, 'utf8')), via: from })
        next.push(name)
      }
    }
    if (level.length) levels.push(level)
    frontier = next
  }
  return { levels, truncated, missing }
}

export function conceptBrief(text: string): string {
  const body = text.startsWith('---') ? text.slice(text.indexOf('---', 3) + 3) : text
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    if (!line || /^[#>\-|`\[]/.test(line)) continue
    return line.length > 60 ? `${line.slice(0, 60)}…` : line
  }
  return '(这页没写定义)'
}

/**
 * 一个概念页在 `## 相关概念` 里连到的邻居——**图谱在 Agent 侧的落地**。
 *
 * 为什么要有：Obsidian 的关系图谱是人眼视图，助手那条路一直读不到"图"。但概念页里
 * 本来就写着它的邻居，把它们一并给出去，"查一个概念"就变成"拿到一小块子图"。
 * 实测：全部概念页都短于这个工具返回的 2,000 字上限，所以那段一直在返回内容里
 * ——但**没人点明它可以顺着走**，也没人把邻居的一句话定义取出来。
 *
 * 有页的邻居连定义一起给；没有页的只报个数（`missing`），免得模型去追一个取不到的名字。
 */
export function conceptNeighbors(pageName: string, wikiDirs: string[] = vaultDirs()): { linked: Array<{ name: string; brief: string }>; missing: number } {
  // **传字符串会静默地按字符遍历**（`for (const dir of 'D:\vault')` 挨个字符看过去），
  // 于是 `join('D', '某概念.md')` 不存在，函数安静地回一句「没有邻居」。2026-09-27 把参数
  // 从单个目录改成目录数组时，测试里正好踩到这个——类型拦得住 `src/`（`tsc` 覆盖它），
  // 拦不住测试与将来的 JS 调用方。所以这里响，不猜。
  if (typeof wikiDirs === 'string') {
    throw new TypeError('conceptNeighbors 的 wikiDirs 要的是目录数组，不是单个字符串')
  }
  // **邻居可能住在另一个目录**（文章概念指向聊天概念、反之亦然），所以查找也是跨目录的
  const find = (name: string): string | null => {
    for (const dir of wikiDirs) {
      const candidate = join(dir, safeConceptFile(name))
      if (existsSync(candidate)) return candidate
    }
    return null
  }
  const pagePath = find(pageName)
  if (!pagePath) return { linked: [], missing: 0 }
  const text = readFileSync(pagePath, 'utf8')
  const start = text.indexOf('## 相关概念')
  if (start < 0) return { linked: [], missing: 0 }
  const rest = text.slice(start + 1)
  const end = rest.indexOf('\n## ')
  const section = end > 0 ? rest.slice(0, end) : rest

  const linked: Array<{ name: string; brief: string }> = []
  let missing = 0
  for (const match of section.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
    const name = match[1].replace(/\.md$/, '').trim()
    if (!name) continue
    const target = find(name)
    if (!target) {
      missing += 1
      continue
    }
    linked.push({ name, brief: conceptBrief(readFileSync(target, 'utf8')) })
  }
  return { linked, missing }
}

/**
 * 总览索引在哪：**在概念目录的上一层**——`Wiki/Concepts/` 的兄弟是 `Wiki/00-Overview.md`。
 *
 * 抽成函数是为了能直接测：这段路径写错过一次（写成 `join(dir, '00-Overview.md')`，于是一直读不到），
 * 而当时那条测试只能断言「有内容或没有」这种形状——真实机器上有索引、CI 上没有，两条路都绿。
 *
 * 2026-12-08 从 `assistantTools` 搬到这里：那边有"只许变小"的行数守卫，
 * 而这函数本身就是"知识页住在哪"的一部分，与同文件的 `vaultDirs` / `concept*` 内聚。
 */
export function wikiIndexPath(conceptDir: string): string {
  return join(conceptDir, '..', '00-Overview.md')
}
