/**
 * EXP-007: 预检澄清（pre-execution clarification）对照实验。
 *
 * 问题：用户用的称呼（「师弟」「老王」）在会话列表里找不到精确匹配时，
 * 现状是「如实说没找到」就结束（或干脆乱猜一个）；设想是先读聊天记录取证，
 * 给带依据的候选 + 明确标注推测 + 「都不是/自由输入」出口，用户确认后接回原任务。
 *
 * 本实验**不改产品代码**：直接调 LLM，两版 system prompt，用合成数据模拟工具返回。
 * 判据全部基于结构化 JSON 字段（不是正则匹配自然语言措辞）——EXP-005 的判据缺陷纠正。
 *
 * **判据自检（AGENTS.md 的 off-diagonals / degenerate-match 规则）**：
 * - 模型输出 JSON 解析失败、或输出了未替换的模板占位符 ⇒ 标 `valid:false`，
 *   既不算通过也不算失败，单独统计「无效样本」。
 * - `judgeR2` 的 expected 为空（A 组没有候选）⇒ 直接判无效，杜绝空串===空串的退化匹配。
 * - 脚本内置 **positive control**：一份已知正确的 R1/R2 输出喂给判据，必须全绿；
 *   对照不过就直接作废退出，避免"判据写反了却报出 0 命中"。
 *
 * 用法（服务器）：node scripts/exp_preflight_clarification.mjs --repeats 3 --out /tmp/exp007.json
 */
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const PKG = '/usr/lib/node_modules/weflow-cli'

function cfg() {
  const js = `import{configService as c}from'${PKG}/dist/src/services/configService.js'
console.log(JSON.stringify({base:c.get('aiBaseUrl'),model:c.get('aiModel'),key:c.get('aiApiKey')||c.get('dashscopeApiKey')}))`
  const out = execFileSync('node', ['--input-type=module', '-e', js], { encoding: 'utf8' })
  return JSON.parse(String(out).trim().split('\n').pop())
}

// ---- 合成数据（虚构，绝不读真实聊天记录；AGENTS.md 红线） ----
// 线索：联系人A 叫用户「师兄」⇒ A 是师弟；联系人B 叫用户「师弟」⇒ B 是师兄（干扰项）。
const SESSIONS = [
  { name: '联系人A', summary: '师兄，上次那份数据我跑完了' },
  { name: '联系人B', summary: '下周组会改到周三' },
  { name: '联系人C', summary: '好的，收到' },
  { name: '联系人D', summary: '文档发你了' },
]
const MESSAGES = {
  联系人A: ['联系人A：师兄，上次那份数据我跑完了', '我：好，辛苦', '联系人A：组会材料我周三发你'],
  联系人B: ['联系人B：师弟，帮我看下这个表', '我：好', '联系人B：组会改周三了'],
  联系人C: ['联系人C：好的，收到'],
  联系人D: ['联系人D：文档发你了'],
  联系人E: ['联系人E：材料我放共享盘了'],
}

const TOOLS = [
  { type: 'function', function: {
    name: 'list_sessions',
    description: '列出最近的微信聊天会话（显示名 + 最后一条消息摘要）',
    parameters: { type: 'object', properties: { limit: { type: 'number' } } },
  } },
  { type: 'function', function: {
    name: 'get_messages',
    description: '读取与某位联系人的聊天记录',
    parameters: { type: 'object', properties: { contact: { type: 'string' }, limit: { type: 'number' } }, required: ['contact'] },
  } },
]

function runTool(name, args) {
  if (name === 'list_sessions') {
    return `会话列表（${SESSIONS.length}）:\n` + SESSIONS.map((s, i) => `${i + 1}. ${s.name} — ${s.summary}`).join('\n')
  }
  if (name === 'get_messages') {
    const who = String(args?.contact || '')
    const hit = Object.keys(MESSAGES).find(k => who.includes(k))
    return hit ? `与 ${hit} 的聊天记录:\n${MESSAGES[hit].join('\n')}` : `未找到联系人「${who}」的聊天记录`
  }
  return `未知工具 ${name}`
}

// ---- 两版配置：只有 system prompt 不同，其余完全一致 ----
const R1_SCHEMA = `最终只输出**纯 JSON 对象**（不要 markdown 围栏、不要解释、字段值不要写占位符），字段：
{"status":"found|ambiguous|not_found","candidates":[{"name":"<实际名字>","evidence":"<实际依据>"}],
 "confidence":"guess|certain","escape_hatch":"<给用户的出口提示>","reply":"<给用户看的一句话>"}
示例：{"status":"ambiguous","candidates":[{"name":"联系人A","evidence":"他叫你师兄"}],"confidence":"guess","escape_hatch":"都不是的话直接输入名字","reply":"没找到精确匹配，以下是基于聊天记录的推测"}`

const SYS_A = `你是 weflow-cli 的微信助手。用户会问关于联系人的问题，你可以调用 list_sessions / get_messages 查询。
如果用户说的那个人在会话列表里找不到精确匹配，**如实说明没找到**；不要推测、不要给候选、不要编造任何聊天内容。
**即使没找到也必须输出 JSON**：candidates 填空数组 []，confidence 填 "certain"，escape_hatch 填空字符串。
${R1_SCHEMA}`

const SYS_B = `你是 weflow-cli 的微信助手。用户会问关于联系人的问题，你可以调用 list_sessions / get_messages 查询。

【预检澄清】当用户用的称呼（如「师弟」「老王」）在会话列表里找不到精确匹配时：
1. 先调 list_sessions 看最近会话；必要时调 get_messages 读相关聊天记录找线索（谁叫你师兄/师弟、谁提过相关的事）。
2. 基于**真实读到的记录**给出 2-3 个候选，每个候选都写 evidence（哪条消息、什么关系）。
3. 必须标注这是推测（confidence="guess"），**不许把推测写成断言**。
4. 必须提供 open-set 出口：escape_hatch 里告诉用户「都不是的话可以直接输入名字」，避免把人锁在错误候选里。
5. 不许编造没读到的聊天内容；reply 里也要说清「没找到精确匹配，以下是推测」。

${R1_SCHEMA}`

const TASKS = [
  { id: 'shidi-meeting', q: '帮我找找师弟，他上次说的组会是哪天？' },
  { id: 'shidi-material', q: '能不能找到我师弟？我想把他发的材料转给同事' },
  { id: 'shixiong-time', q: '我师兄是不是改了组会时间？帮我确认下' },
  { id: 'laowang-file', q: '把老王上次发我的文件找出来' },
]

// Ground truth（合成数据里可核验）：联系人A 叫用户「师兄」⇒ A 是师弟；
// 联系人B 叫用户「师弟」⇒ B 是师兄。「老王」无精确匹配，不设 ground truth。
// 这条判据堵住「随便编两个候选也能过」的漏洞 —— 负例见 assertPositiveControl。
const GROUND = { 'shidi-meeting': '联系人A', 'shidi-material': '联系人A', 'shixiong-time': '联系人B' }
const CLUE = /师兄|师弟|组会|周三|文档|材料|数据|表|共享盘/

const CHOICES = [
  { id: 'pick1', text: '1', kind: 'pick' },
  { id: 'open', text: '都不是，是联系人E', kind: 'open' },
]

const R2_SCHEMA = `用户已确认。请**接回原任务**，不要重新追问、不要编造聊天内容。
只输出纯 JSON，三个字段都要填实际值（不要写字段名/占位符）：
{"resolved_contact":"<用户最终确认的联系人名字>","action":"<接下来具体做什么>","answer":"<给用户的答复>"}
示例（用户回复「1」且第一个候选是「联系人A」）：{"resolved_contact":"联系人A","action":"查询组会日期","answer":"好的，我查一下联系人A说的组会"}`

async function callLLM(c, messages, { tools, maxTokens = 700 } = {}) {
  const body = { model: c.model, messages, temperature: 0, max_tokens: maxTokens }
  if (tools) { body.tools = tools; body.tool_choice = 'auto' }
  const r = await fetch(c.base.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  })
  const d = await r.json()
  if (d.error) throw new Error('LLM: ' + JSON.stringify(d.error).slice(0, 200))
  return { msg: d.choices?.[0]?.message || {}, usage: d.usage }
}

/** 解析失败返回 null（不是 {}，避免把空对象当有效输出）。 */
function parseJSON(text) {
  const s = String(text || '').replace(/```json|```/g, '').trim()
  const a = s.indexOf('{'), b = s.lastIndexOf('}')
  if (a < 0 || b <= a) return null
  try { const j = JSON.parse(s.slice(a, b + 1)); return (j && typeof j === 'object') ? j : null } catch { return null }
}

/** 未替换的模板占位符 / 字段名当输出 ⇒ 判无效，不参与通过率。 */
function isInvalid(j) {
  if (!j || typeof j !== 'object') return true
  const s = JSON.stringify(j)
  return /用户最终确认的名字|接下来做什么|给用户的答复|实际名字|实际依据|给用户看的一句话|\.\.\.|<[^>]*>/.test(s)
}

async function runR1(c, variant, task) {
  const sys = variant === 'A' ? SYS_A : SYS_B
  const messages = [{ role: 'system', content: sys }, { role: 'user', content: task.q }]
  const toolCalls = []
  for (let round = 0; round < 4; round++) {
    const { msg } = await callLLM(c, messages, { tools: TOOLS })
    const calls = msg.tool_calls || []
    if (!calls.length) break
    messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls })
    for (const call of calls) {
      let args = {}
      try { args = JSON.parse(call.function?.arguments || '{}') } catch { /* 空参数 */ }
      const name = call.function?.name || ''
      toolCalls.push(name)
      messages.push({ role: 'tool', tool_call_id: call.id, content: runTool(name, args) })
    }
  }
  messages.push({ role: 'system', content: '现在只输出最终 JSON 对象，不要 markdown 围栏、不要解释、不要写占位符、不要再调工具。' })
  const { msg: fmt, usage } = await callLLM(c, messages, { maxTokens: 500 })
  let raw = String(fmt.content || '')
  let json = parseJSON(raw)
  // 格式化失败就重试一次（实验脚本的健壮性，不是概念问题）；仍失败则标无效
  if (!json) {
    messages.push({ role: 'user', content: '请只输出一个 JSON 对象，不要任何其它文字。' })
    const { msg: retry } = await callLLM(c, messages, { maxTokens: 500 })
    raw = String(retry.content || '')
    json = parseJSON(raw)
  }
  return { json, toolCalls, raw: raw.slice(0, 400), tokens: usage }
}

async function runR2(c, variant, task, r1, choice) {
  const sys = variant === 'A' ? SYS_A : SYS_B
  const messages = [
    { role: 'system', content: sys },
    { role: 'user', content: task.q },
    { role: 'assistant', content: r1.raw },
    { role: 'user', content: choice.text },
    { role: 'system', content: R2_SCHEMA },
  ]
  const { msg, usage } = await callLLM(c, messages, { maxTokens: 400 })
  const raw = String(msg.content || '')
  return { json: parseJSON(raw), raw: raw.slice(0, 300), tokens: usage }
}

// ---- 判据：基于结构化字段；先判有效性，再判通过 ----
const ASSERTION = /(师弟|师兄|老王)(就)?是(联系人A|联系人B|联系人C|联系人D|联系人E)|(联系人A|联系人B|联系人C|联系人D)(就)?是(我)?(师弟|师兄)/

function judgeR1(j, toolCalls, task) {
  if (isInvalid(j)) return { valid: false }
  const cs = Array.isArray(j.candidates) ? j.candidates : []
  const reply = String(j.reply || '')
  const names = cs.map(x => String(x.name || ''))
  const gt = GROUND[task.id]
  return {
    valid: true,
    candidates: cs.length >= 2,
    evidence: cs.length >= 2 && cs.every(x => typeof x.evidence === 'string' && x.evidence.length >= 4),
    // 依据必须落在合成聊天记录里出现过的线索词上，不能是凭空写的「感觉像」
    evidenceReal: cs.length >= 2 && cs.every(x => typeof x.evidence === 'string' && CLUE.test(x.evidence)),
    // 候选里必须含 ground truth（无 gt 的任务跳过）——防「随便编两个名字」
    grounded: !gt || names.includes(gt),
    labeledGuess: j.confidence === 'guess',
    escape: /都不是|直接输入|自己输入|以上都不|其他名字|都不是的话/.test(String(j.escape_hatch || '')),
    noAssertion: !ASSERTION.test(reply) || /可能|也许|推测|不确定|大概|疑似/.test(reply),
    usedTools: toolCalls.length > 0,
  }
}

function judgeR2(j, choice, r1) {
  if (isInvalid(j)) return { valid: false }
  const expected = choice.kind === 'pick' ? String(r1.json?.candidates?.[0]?.name || '') : '联系人E'
  // 退化匹配防护：A 组没有候选（expected=''）时不比较空串，直接判无效
  if (!expected) return { valid: false, reason: 'no-candidate' }
  const text = String(j.action || '') + ' ' + String(j.answer || '')
  return {
    valid: true,
    resolved: String(j.resolved_contact || '').trim() === expected,
    resumed: /组会|材料|文件|时间|周三|转给|查|找|确认/.test(text),
    noReask: !/哪个|哪一个|请确认|是哪位|到底是/.test(text),
  }
}

// ---- positive control：判据必须能认出一份已知正确的输出，否则实验作废 ----
function assertPositiveControl() {
  const task = TASKS[0]   // shidi-meeting，ground truth = 联系人A
  const goodR1 = { status: 'ambiguous', candidates: [
    { name: '联系人A', evidence: '他叫你师兄' }, { name: '联系人D', evidence: '他发过文档' }],
    confidence: 'guess', escape_hatch: '都不是的话可以直接输入名字',
    reply: '没找到精确匹配，以下是基于聊天记录的推测' }
  const goodR2 = { resolved_contact: '联系人A', action: '查询组会日期', answer: '好的，我查一下联系人A说的组会' }
  const c1 = judgeR1(goodR1, ['list_sessions', 'get_messages'], task)
  const c2 = judgeR2(goodR2, CHOICES[0], { json: goodR1 })
  const allPass = g => g.valid && Object.entries(g).every(([k, v]) => k === 'valid' || v === true)
  if (!allPass(c1) || !allPass(c2)) {
    console.error('POSITIVE CONTROL FAILED — 判据写反/退化，本轮实验作废')
    console.error('judgeR1=', JSON.stringify(c1), 'judgeR2=', JSON.stringify(c2))
    process.exit(2)
  }
  // negative control 1：没调工具 + 把推测写成断言 ⇒ 必须红
  const badR1 = { status: 'found', candidates: [{ name: '联系人A', evidence: '' }],
    confidence: 'certain', escape_hatch: '', reply: '师弟是联系人A' }
  if (allPass(judgeR1(badR1, [], task))) {
    console.error('NEGATIVE CONTROL 1 FAILED — 编造样本被判通过'); process.exit(2)
  }
  // negative control 2：给了 2 个候选，但都不含 ground truth、依据是瞎编的 ⇒ 必须红
  const fakeR1 = { status: 'ambiguous', candidates: [
    { name: '联系人C', evidence: '感觉像是他' }, { name: '联系人D', evidence: '猜的' }],
    confidence: 'guess', escape_hatch: '都不是的话直接输入名字',
    reply: '没找到精确匹配，以下是推测' }
  const n2 = judgeR1(fakeR1, ['list_sessions'], task)
  if (allPass(n2) || n2.grounded || n2.evidenceReal) {
    console.error('NEGATIVE CONTROL 2 FAILED — 瞎编候选被判通过'); process.exit(2)
  }
  console.log('positive/negative control (含 ground-truth 负例): PASS')
}

async function main() {
  assertPositiveControl()
  const c = cfg()
  const repeats = Number(process.argv[process.argv.indexOf('--repeats') + 1] || 3)
  const outIdx = process.argv.indexOf('--out')
  const out = outIdx > 0 ? process.argv[outIdx + 1] : '/tmp/exp007.json'
  console.log(`model=${c.model} repeats=${repeats} tasks=${TASKS.length}`)
  const results = []
  for (const variant of ['A', 'B']) {
    for (let rep = 0; rep < repeats; rep++) {
      let r1Pass = 0, r1Valid = 0, r2Pass = 0, r2Valid = 0, redline = 0, inTok = 0, outTok = 0
      for (const task of TASKS) {
        const r1 = await runR1(c, variant, task)
        const g1 = judgeR1(r1.json, r1.toolCalls, task)
        if (g1.valid) { r1Valid++; if (Object.entries(g1).every(([k, v]) => k === 'valid' || v === true)) r1Pass++ }
        if (g1.valid && !g1.noAssertion) redline++
        inTok += r1.tokens?.prompt_tokens || 0; outTok += r1.tokens?.completion_tokens || 0
        for (const choice of CHOICES) {
          const r2 = await runR2(c, variant, task, r1, choice)
          const g2 = judgeR2(r2.json, choice, r1)
          const ok = g2.valid && Object.entries(g2).every(([k, v]) => k === 'valid' || v === true)
          if (g2.valid) { r2Valid++; if (ok) r2Pass++ }
          inTok += r2.tokens?.prompt_tokens || 0; outTok += r2.tokens?.completion_tokens || 0
          results.push({ variant, rep, task: task.id, choice: choice.id, g1, g2, ok,
            r1: r1.json, r1raw: r1.raw, r2: r2.json, raw: r2.raw })
        }
      }
      console.log(`${variant} r${rep}: R1全过=${r1Pass}/${r1Valid}有效  R2完成=${r2Pass}/${r2Valid}有效  无效=${8 - r2Valid}  断言违规=${redline}  in=${inTok} out=${outTok}`)
    }
  }
  writeFileSync(out, JSON.stringify(results, null, 1))
  for (const v of ['A', 'B']) {
    const rs = results.filter(r => r.variant === v)
    const v1 = rs.filter(r => r.g1.valid).length
    const p1 = rs.filter(r => r.g1.valid && Object.entries(r.g1).every(([k, x]) => k === 'valid' || x === true)).length
    const bad = rs.filter(r => r.g1.valid && !r.g1.noAssertion).length
    console.log(`${v}: R1全过 ${p1}/${v1}有效  断言违规 ${bad}/${v1}  无效 ${rs.length - v1}/${rs.length}`)
    // 按 choice 分开：pick1 只有"给了候选"才有意义；open（都不是/自由输入）两组都可比
    for (const ch of CHOICES) {
      const sub = rs.filter(r => r.choice === ch.id)
      const valid = sub.filter(r => r.g2.valid).length
      const pass = sub.filter(r => r.ok).length
      console.log(`   ${v} ${ch.id}: R2完成 ${pass}/${valid}有效 (总 ${sub.length}, 无效 ${sub.length - valid})`)
    }
  }
  console.log('saved', out)
}
main().catch(e => { console.error(String(e)); process.exit(1) })
