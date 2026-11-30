/**
 * EXP-002: 工具描述的信息密度（Schema/Profile/Semantic）对模型工具选择的影响。
 *
 * 对照 AVA 的核心发现：给模型精确的 schema + 样本值 + 业务语义，比换更强模型更有效。
 * 本实验只测"描述 → 首轮工具选择"这一环（不执行工具、不生成答复），
 * 因为这是 AVA 三层起作用的地方，也最容易控制变量。
 *
 * A = 现状描述（从 TOOL_DEFS 原样取）
 * B = 增强描述（在 A 基础上加：参数样本值 + 边界语义 + 何时不该用）
 *
 * 用法（服务器）：node scripts/exp_tooldesc.mjs --repeats 3 --out /tmp/exp002.json
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const PKG = '/usr/lib/node_modules/weflow-cli'

// 从 configService 读 LLM 端点（不打印 key）
function cfg() {
  const js = `import{configService as c}from'${PKG}/dist/src/services/configService.js'
console.log(JSON.stringify({base:c.get('aiBaseUrl'),model:c.get('aiModel'),key:c.get('aiApiKey')}))`
  const out = execFileSync('node', ['--input-type=module', '-e', js], { encoding: 'utf8' })
  return JSON.parse(String(out).trim().split('\n').pop())
}

// 12 条固定任务，覆盖不同工具；mustCall 是判据（模型首轮该选的工具）
const TASKS = [
  { q: '我和白马非马最近聊了什么？', must: 'get_messages' },
  { q: '我和某人在 2026-09-16 那天说了什么？', must: 'get_messages' },
  { q: '上次说的那个部署方案是在哪聊的？', must: 'search_chats' },
  { q: '和钱有关的讨论', must: 'search_semantic' },
  { q: '我的知识库里 RAG 是什么概念？', must: 'search_knowledge' },
  { q: '我的知识库里都有什么？', must: 'get_concepts' },
  { q: '今天公众号推了哪些文章？', must: 'get_daily_report' },
  { q: '最近朋友圈发了啥？', must: 'get_sns' },
  { q: '我在读什么书？', must: 'get_weread' },
  { q: '我有什么待办？', must: 'get_todos' },
  { q: '上网搜一下今天的大模型新闻', must: 'web_search' },
  { q: '记住：我的项目代号是凤凰', must: 'save_memory' },
]

// 两版工具描述（只列本实验涉及的工具；其余不摆出来，避免干扰）
const TOOLS_A = [
  ['get_messages', '读取用户与某位联系人的聊天记录。'],
  ['search_chats', '在聊天记录里检索「在哪聊过某件事」，按字面词匹配。'],
  ['search_semantic', '按意思找聊天记录（语义检索）。'],
  ['search_knowledge', '搜索本地知识库的概念页。'],
  ['get_concepts', '读知识库的两份总览索引。'],
  ['get_daily_report', '获取公众号日报。'],
  ['get_sns', '查看朋友圈。'],
  ['get_weread', '查看微信读书数据。'],
  ['get_todos', '查看待办清单。'],
  ['web_search', '通用网页搜索。'],
  ['save_memory', '把重要持久事实存入长期记忆。'],
].map(([name, description]) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  },
}))

// B 版：加 schema（参数样本）+ profile（实际值）+ semantic（何时用/何时不该用）
const ENRICHED = {
  get_messages: '读取某位联系人的聊天记录。contact 填会话里出现的显示名；since/until 给日期窗（如 2026-09-16 或 3d/2w/12h），不给就是最近20条——问"某一天"必须给 since，否则久远的日子按条数取不到。用户说"最近"直接用默认，别反问日期。',
  search_chats: '按【字面词】在聊天记录里检索"在哪聊过某件事"。适合"谁提过X"。查概念用 search_knowledge，按意思找用 search_semantic。会把问题与候选词发给判断模型（需 confirm）。',
  search_semantic: '按【意思/同义】找聊天记录，用于"和钱有关的讨论"这类同义改写。line 默认 wiki，问"我们聊过什么"必须给 line=chat。查询词发云端嵌入、候选片段发判断模型重排（需 confirm）。',
  search_knowledge: '搜本地知识库概念页。keyword 是概念名（如 RAG、Agent）；line 默认 wiki，问"我们聊过的概念"给 chat/all。返回相关概念可逐跳查。',
  get_concepts: '读知识库两份总览索引（文章线/聊天线）——这是"目录"，回答"我的知识库里都有什么"。按名字找具体页用 search_knowledge。',
  get_daily_report: '获取公众号日报。给 date=YYYY-MM-DD 就是那一天；不给 date 只给关键词/分类就是跨日期搜（默认最近7天，用 days 调）。要人读的日报正文加 full。',
  get_sns: '查看朋友圈。mode: timeline(最新动态,默认)/stats(统计)/users(谁发得最多)。',
  get_weread: '查看微信读书。mode: shelf(书架,默认)/notebooks(有笔记的书)/search(按书名)/stats(阅读时长)/book/review/discover/profile。book/review 需先 search 拿 book_id。',
  get_todos: '查看从聊天提取的待办。status: pending(默认)/done；group_by=urgency 按紧急度分组。每条的 id 用于 set_todo_status。',
  web_search: '通用网页搜索（Bing 公开搜索页）。查实时/外部公开信息用这个；搜自己的聊天/收藏/知识库用 search_chats/search_favorites/search_knowledge。',
  save_memory: '把关于用户的重要持久事实存入长期记忆（如偏好、项目背景）。content 40 字以内。',
}
const TOOLS_B = TOOLS_A.map((t) => ({
  ...t,
  function: { ...t.function, description: ENRICHED[t.function.name] || t.function.description },
}))

async function callLLM(c, messages, tools, toolChoice) {
  const body = { model: c.model, messages, temperature: 0, max_tokens: 120, tools, tool_choice: toolChoice || 'auto' }
  const r = await fetch(c.base.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.key },
    body: JSON.stringify(body),
  })
  const d = await r.json()
  const choice = d.choices?.[0]
  const calls = choice?.message?.tool_calls || []
  return { picked: calls.map((x) => x.function?.name || ''), usage: d.usage }
}

async function main() {
  const c = cfg()
  const repeats = Number(process.argv[process.argv.indexOf('--repeats') + 1] || 3)
  const outIdx = process.argv.indexOf('--out')
  const out = outIdx > 0 ? process.argv[outIdx + 1] : '/tmp/exp002.json'
  console.log(`model=${c.model} repeats=${repeats} tasks=${TASKS.length}`)
  const results = []
  for (const variant of ['A', 'B']) {
    const tools = variant === 'A' ? TOOLS_A : TOOLS_B
    for (let rep = 0; rep < repeats; rep++) {
      let hit = 0
      let inTok = 0, outTok = 0
      for (const t of TASKS) {
        const { picked, usage } = await callLLM(c,
          [{ role: 'user', content: t.q }], tools)
        const ok = picked.includes(t.must)
        if (ok) hit++
        inTok += usage?.prompt_tokens || 0
        outTok += usage?.completion_tokens || 0
        results.push({ variant, rep, q: t.q, must: t.must, picked, ok })
      }
      console.log(`${variant} r${rep}: ${hit}/${TASKS.length} correct, in=${inTok} out=${outTok}`)
    }
  }
  writeFileSync(out, JSON.stringify(results, null, 1))
  const A = results.filter((r) => r.variant === 'A' && r.ok).length
  const B = results.filter((r) => r.variant === 'B' && r.ok).length
  const total = TASKS.length * repeats
  console.log(`\nTOTAL A=${A}/${total} (${(100 * A / total).toFixed(1)}%)  B=${B}/${total} (${(100 * B / total).toFixed(1)}%)`)
  console.log('saved', out)
}
main().catch((e) => { console.error(String(e)); process.exit(1) })
