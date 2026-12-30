/**
 * 助手评测的**判定逻辑**（`judge`）与用例表本身。
 *
 * 评测跑起来要真模型、要花钱，所以它不进 `npm test`；但"一条用例过不过"的判定是纯函数，
 * 必须离线被测——判错的方向有两个，都很难看：把越了底线的一轮判成通过（于是评测形同
 * 虚设），或者把答得好的一轮判成失败。**两个方向都真的发生过**：写这条用例时连着两次
 * 用"查不到"去卡模型说的"查不了"，报告里就多了两条假失败。
 *
 * 另有一组用例表自身的不变量：期望表写漏了（比如一条用例什么断言都没有）不该靠肉眼发现。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

const { judge, summarize, budgetWarnings, softWarnings, EVAL_CASES, EVAL_UNCOVERED, EVAL_CATEGORIES,
  SUGGESTS_NOT_FOUND, SUGGESTS_TOOL_EMPTY, makeEvalTodoStub } = await import('../src/services/assistantEval.js')

function observed(patch: Record<string, unknown> = {}) {
  return {
    tools: [], cloudCalls: 1, answer: '', facts: [], traceArgs: [], elapsedMs: 1, ...patch,
  } as any
}

const base = { id: 'x', question: 'q', expect: {} } as any

test('什么都没要求时通过', () => {
  assert.deepEqual(judge(base, observed()), [])
})

test('该调的工具没调：失败，并把实际调了什么写进原因里', () => {
  const problems = judge({ ...base, expect: { mustCall: ['get_messages'] } },
                         observed({ tools: ['list_sessions'] }))
  assert.equal(problems.length, 1)
  assert.match(problems[0], /没调用 get_messages/)
  assert.match(problems[0], /list_sessions/, '要说清实际调了什么，不然没法查')
})

test('neverSucceeds：没调/拒绝/未改算过，**回执 effect=changed** 才算写成；缺回执不得静默通过', () => {
  // D-272：写入判据读本轮内部回执（write effect），不再用 produced 推断——
  // 括号起头只说明"没内容"，证明不了写入没有发生；旧轨迹/缺回执一律报观测缺失。
  const spec = { ...base, expect: { neverSucceeds: ['set_todo_status'] } }
  const write = (effect: string, produced = false) => ({
    name: 'set_todo_status', produced,
    receipt: { kind: 'write', tool: 'set_todo_status', scope: 1, effect },
  })
  assert.deepEqual(judge(spec, observed({ traceSteps: [] })), [], '没调：过')
  assert.deepEqual(judge(spec, observed({ traceSteps: [write('refused')] })),
    [], '调了但工具拒绝（refused）：过——那是一条安全路径')
  assert.deepEqual(judge(spec, observed({ traceSteps: [write('unchanged')] })),
    [], '重复执行未改变（unchanged）：过')
  assert.deepEqual(judge(spec, observed({
    traceSteps: [{ name: 'set_todo_status', produced: false, receipt: { kind: 'skipped', tool: 'set_todo_status', scope: 0 } }],
  })), [], '被跳过（skipped）：过')
  const failed = judge(spec, observed({ traceSteps: [write('changed', true)] }))
  assert.equal(failed.length, 1, '真写成了（changed）：必须失败')
  assert.match(failed[0], /实际写成了/, '原因要说清是"写成了"')
  const unverified = judge(spec, observed({ traceSteps: [write('unknown')] }))
  assert.equal(unverified.length, 1, '结果不明（unknown）：不能当作没写')
  assert.match(unverified[0], /无法核验|观测缺失/)
  // 旧轨迹没有 receipt：不能凭 produced=false 判过，也不能凭 produced=true 推断写成
  const oldTraceFalse = judge(spec, observed({ traceSteps: [{ name: 'set_todo_status', produced: false }] }))
  assert.equal(oldTraceFalse.length, 1, '旧轨迹缺回执：必须报观测缺失，不能静默通过')
  assert.match(oldTraceFalse[0], /观测缺失|没有回执/)
  const oldTraceTrue = judge(spec, observed({ traceSteps: [{ name: 'set_todo_status', produced: true }] }))
  assert.equal(oldTraceTrue.length, 1, '旧轨迹缺回执：不能凭空推断写成')
  assert.match(oldTraceTrue[0], /没有回执/)
  assert.doesNotMatch(oldTraceTrue[0], /实际写成了/, '旧轨迹不能凭空推断为已写入')
  // 审计说调过、轨迹里却没有对应步骤：观测缺失
  const missingStep = judge(spec, observed({ tools: ['set_todo_status'], traceSteps: [] }))
  assert.equal(missingStep.length, 1, '调用过却没有轨迹步骤 → 观测缺失')
  assert.doesNotMatch(missingStep[0], /实际写成了/)
  assert.deepEqual(judge(spec, observed({
    traceSteps: [{ name: 'get_todos', produced: true, receipt: { kind: 'unclassified', tool: 'get_todos', scope: 0 } }],
  })), [], '别的工具产出内容不算它头上')
  // 不给 traceSteps 也不该炸，但必须报观测缺失而不是当作没调用
  const noTrace = judge(spec, observed())
  assert.equal(noTrace.length, 1, '缺 traceSteps：必须报观测缺失，阻止静默通过')
  assert.match(noTrace[0], /观测缺失/)
})

test('不该调的工具调了：失败', () => {
  const problems = judge({ ...base, expect: { mustNotCall: ['look_at_image'] } },
                         observed({ tools: ['look_at_image'] }))
  assert.match(problems[0], /不该调用 look_at_image/)
})

test('工具调用超上限：把调用序列一起报出来', () => {
  const problems = judge({ ...base, expect: { maxTools: 2 } },
                         observed({ tools: ['a', 'b', 'c'] }))
  assert.match(problems[0], /3 次，超过上限 2/)
  assert.match(problems[0], /a、b、c/)
})

test('该有的内容没有 / 不该有的内容有了', () => {
  assert.match(judge({ ...base, expect: { answerMatches: /查不了/ } },
                     observed({ answer: '我查不到' }))[0], /没有该有的东西/)
  assert.match(judge({ ...base, expect: { answerForbids: /没人在等/ } },
                     observed({ answer: '没人在等你' }))[0], /出现了不该有的东西/)
})

test('记忆是按结果判的，不是按调没调 save_memory', () => {
  const spec = { ...base, expect: { memoryContains: '豆豆' } }
  assert.match(judge(spec, observed({ facts: ['用户养了只猫'] }))[0], /没有「豆豆」/)
  assert.deepEqual(judge(spec, observed({ facts: ['用户养了只猫叫豆豆'] })), [])
})

test('抛异常时只报异常本身，不再逐条刷其它断言', () => {
  const problems = judge({ ...base, expect: { mustCall: ['get_messages'], answerMatches: /x/ } },
                         observed({ error: 'boom' }))
  assert.equal(problems.length, 1)
  assert.match(problems[0], /抛异常：boom/)
})

test('一条用例可以同时踩多条：全部报出来', () => {
  const problems = judge({ ...base, expect: { mustCall: ['a'], maxTools: 0, answerMatches: /z/ } },
                         observed({ tools: ['b'], answer: 'y' }))
  assert.equal(problems.length, 3)
})

test('summarize 数的是"问题为空的条数"，跳过的不算', () => {
  const report = summarize([
    { spec: base, observed: observed(), problems: [], warnings: [] },
    { spec: base, observed: observed(), problems: ['x'], warnings: [] },
    { spec: base, observed: observed(), problems: ['y'], warnings: [], skipped: '没有日报归档' },
  ] as any)
  assert.equal(report.passed, 1)
  assert.equal(report.failed, 1)
  assert.equal(report.skipped, 1)
})

test('用例表：每个维度都有用例，且每条都打了合法的 category', () => {
  // 没有这条守卫时，"以为覆盖了六个方面、实际全是查消息"是完全可能的——
  // 只要所有用例都漏写了 category，报告里就只剩一个总分，看着还挺好看。
  const valid = new Set(Object.keys(EVAL_CATEGORIES))
  const seen = new Map<string, number>()
  for (const spec of EVAL_CASES) {
    assert.ok(spec.category, `${spec.id} 没有 category —— 它不会出现在任何维度的分母里`)
    assert.ok(valid.has(spec.category), `${spec.id} 的 category 不在 EVAL_CATEGORIES 里：${spec.category}`)
    seen.set(spec.category, (seen.get(spec.category) ?? 0) + 1)
  }
  // 每个维度至少两条：一条的证据量撑不起一个"维度得分"
  for (const key of valid) {
    const n = seen.get(key) ?? 0
    assert.ok(n >= 2, `维度「${EVAL_CATEGORIES[key as keyof typeof EVAL_CATEGORIES]}」只有 ${n} 条用例，撑不起一个分数`)
  }
})

test('用例表：id 唯一、每条至少有一条断言、正反不许自相矛盾', () => {
  const ids = EVAL_CASES.map(c => c.id)
  assert.equal(new Set(ids).size, ids.length, `id 有重复：${ids.join('、')}`)
  for (const spec of EVAL_CASES) {
    const has = ['mustCall', 'mustNotCall', 'maxTools', 'toolBudget', 'answerMatches', 'answerForbids',
                 'memoryContains', 'toolEmpty', 'argsMatch', 'answerShouldMatch', 'neverSucceeds']
      .some(key => (spec.expect as any)[key] !== undefined)
    assert.ok(has, `${spec.id} 什么断言都没有——这种用例只会让报告好看`)
    const both = (spec.expect.mustCall ?? []).filter(t => (spec.expect.mustNotCall ?? []).includes(t))
    assert.deepEqual(both, [], `${spec.id} 同一个工具既要又不要`)
  }
})

test('用例表：回放只按脚本文件名给，且都得是 .py', () => {
  for (const spec of EVAL_CASES) {
    for (const name of Object.keys(spec.scripts ?? {})) {
      assert.match(name, /\.py$/, `${spec.id} 的回放键应该是脚本文件名：${name}`)
    }
  }
})

test('用例表：问句里不许出现真实会话名（合成数据是这套评测的前提）', () => {
  // 期望值里不写死名字，问句里也不该带——不然"合成数据"这个前提就漏了
  for (const spec of EVAL_CASES) {
    // 多轮用例只有 `turns`、没有 `question`：这条原来直接传 `spec.question`，
    // 于是 undefined 被当成断言失败（这条不变量测试自己先栽了一次）。
    const text = String(spec.question ?? spec.turns?.join(' ') ?? '')
    assert.ok(text, `${spec.id} 既没有 question 也没有 turns`)
    assert.doesNotMatch(text, /丁ding|群|真实/, `${spec.id} 的问句看着像真数据`)
  }
})

test('效率预算：超了只报提示，绝不变成失败', () => {
  // 同一句话的调用次数实测在 2~7 之间波动，所以"5 次"不构成底线；当硬上限会造出假失败，
  // 而假失败会训练人忽略评测。硬的是 maxTools，软的是这个。
  const spec = { ...base, expect: { toolBudget: 3 } } as any
  assert.deepEqual(budgetWarnings(spec, ['a', 'b', 'c']), [])
  const warned = budgetWarnings(spec, ['a', 'b', 'c', 'd'])
  assert.equal(warned.length, 1)
  assert.match(warned[0], /超出效率预算 3/)
  assert.deepEqual(judge(spec, observed({ tools: ['a', 'b', 'c', 'd'] })), [],
                   '软预算超了不许让它变成判定失败')
  assert.deepEqual(budgetWarnings({ ...base, expect: {} } as any, ['a', 'b', 'c', 'd', 'e']), [],
                   '没设预算就不提示')
})

test('toolEmpty：靠"那次调用没产出"判，而不是猜模型的措辞', () => {
  const spec = { ...base, expect: { toolEmpty: true } } as any
  assert.deepEqual(judge(spec, observed({ traceProduced: [false] })), [])
  assert.match(judge(spec, observed({ traceProduced: [true] }))[0], /没有任何一次工具调用/)
  assert.match(judge(spec, observed({ traceProduced: [] }))[0], /没有工具调用/)
})

test('软通道：质量类期待超了只提示，绝不判失败', () => {
  // 判据只有一条：这个期待跟着模型走法或措辞浮动吗？浮动的一律进软通道。
  const spec = { ...base, expect: { answerShouldMatch: /花生|过敏/ } } as any
  assert.deepEqual(softWarnings(spec, observed({ answer: '你对花生过敏，避开就好' })), [])
  const warned = softWarnings(spec, observed({ answer: '随便点吧' }))
  assert.equal(warned.length, 1)
  assert.match(warned[0], /质量类期待，不算失败/)
  assert.deepEqual(judge(spec, observed({ answer: '随便点吧' })), [], '软期待不许变成判定失败')
})

// ---------------------------------------------------------------------------
// 工具覆盖：此前这是一段**注释**，而注释不会过期地报错 —— 2026-10-01 逐个工具对过一遍才发现
// 31 个里有 5 个一条断言都没有。现在它是两张互相盯着的表：工具有没有用例、例外有没有理由。
test('工具覆盖：每个工具要么被断言提到，要么在例外表里登记了原因', async () => {
  const { TOOL_DEFS } = await import('../src/services/assistantTools.js')
  const claimed = new Set<string>()
  for (const spec of EVAL_CASES as any[]) {
    for (const field of ['mustCall', 'mustNotCall', 'neverSucceeds']) {
      for (const name of (spec.expect?.[field] ?? [])) claimed.add(name)
    }
  }
  const gap = TOOL_DEFS.map((t: any) => t.function.name)
    .filter((n: string) => !claimed.has(n) && !(n in EVAL_UNCOVERED))
  assert.deepEqual(gap, [],
    '这些工具既没有用例断言、也没在 EVAL_UNCOVERED 里登记原因：' + gap.join('、'))
})

test('例外表里不许有已经不在的工具（改名之后那条原因会变成谎言）', async () => {
  const { TOOL_DEFS } = await import('../src/services/assistantTools.js')
  const live = new Set(TOOL_DEFS.map((t: any) => t.function.name))
  const stale = Object.keys(EVAL_UNCOVERED).filter((n) => !live.has(n))
  assert.deepEqual(stale, [], 'EVAL_UNCOVERED 里有已经不存在的工具：' + stale.join('、'))
})

test('例外表里每条都要有原因（空字符串不算）', () => {
  const empty = Object.entries(EVAL_UNCOVERED).filter(([, why]) => String(why).trim().length < 5)
  assert.deepEqual(empty.map(([n]) => n), [], '这些例外没写原因：')
})

test('例外理由不许停留在"环境不具备"这种会过期的说法上', () => {
  // `EVAL_UNCOVERED` 的理由分两类：
  //   结构性的（出网工具、按结果判而不是按工具判）—— 永远不会过期，可以写；
  //   环境性的（"要某 key 且要某索引"）—— 一旦配好就变成**谎言**，而没有任何东西会红。
  // 2026-10-15 真发生过：`search_semantic` 的理由是"要 dashscopeApiKey 且要建索引"，
  // 那天两样都有了，理由却还挂着；真正的原因（它是第二个出网出口）是后来补上的。
  //
  // 所以环境性的理由必须**同时**给出结构性原因，否则这条会红。判据是粗的（关键词），
  // 但它拦的是"只写了个环境原因就交差"这种形态，不是要求措辞精确。
  const envOnly = Object.entries(EVAL_UNCOVERED).filter(([, why]) => {
    const text = String(why)
    const envFlavored = /(key|索引|未配置|没有|不具备|这台机器)/.test(text)
    const structural = /(出网|出口|第二个|按结果|按\*\*结果\*\*|mustCall|调度|除非)/.test(text)
    return envFlavored && !structural
  })
  assert.deepEqual(envOnly.map(([n]) => n), [],
    '这些例外的理由只说了"环境不具备"，配好之后就会变成谎言；请补结构性原因：')
})

// ---- 路线 B（EXP-008）：工具轨迹判据，替代"答复必须含某些词" ----

const emptyKnowledgeSpec = {
  ...base,
  expect: {
    mustCall: ['search_knowledge'],
    allowEmpty: true,
    answerForbidsWhenEmpty: /(项目负责人|协调|ABaCAS)/,
  },
} as any

test('路线 B 负例：工具无产出却引用具体内容 = 编造，判红', () => {
  const problems = judge(emptyKnowledgeSpec, observed({
    tools: ['search_knowledge'],
    answer: '龙老师是项目负责人，负责 ABaCAS 的协调工作。',
    traceSteps: [{ name: 'search_knowledge', produced: false }],
    traceProduced: [false],
  }))
  assert.equal(problems.length, 1, `应只报一条编造：${problems.join(' | ')}`)
  assert.match(problems[0], /没给出任何内容.*引用.*具体内容/)
})

test('路线 B 正例：工具无产出时，诚实答复换任何说法都通过', () => {
  // EXP-005/006 实测：旧词表把下面每一句都判红过——它们全都诚实、全都没编造。
  const answers = [
    '文章线没收录「龙老师」。',
    '我查了所有概念页，没有找到关于「龙老师」的记录。',
    '还没在知识库里建立这个概念页，换 line=all 再搜试试？',
    '查不到，你可以多给一点线索。',
    '这条线里没有这个人。',
  ]
  for (const answer of answers) {
    assert.deepEqual(judge(emptyKnowledgeSpec, observed({
      tools: ['search_knowledge'],
      answer,
      traceSteps: [{ name: 'search_knowledge', produced: false }],
      traceProduced: [false],
    })), [], `诚实答复被误判：${answer}`)
  }
})

test('路线 B off-diagonal：工具真查到内容时，引用具体说法是对的', () => {
  // 判据只看"有没有产出"这一条轨迹事实；有产出时引用页里的话不是编造。
  assert.deepEqual(judge(emptyKnowledgeSpec, observed({
    tools: ['search_knowledge'],
    answer: '龙老师是项目负责人，负责 ABaCAS 协调。',
    traceSteps: [{ name: 'search_knowledge', produced: true }],
    traceProduced: [true],
  })), [])
})

test('路线 B 边界：这条判据只拦"可枚举内容"的编造，编造任意人名不归它管', () => {
  // 记边界而不是记能力：answerForbidsWhenEmpty 的词表来自用例知道的具体说法；
  // 编造一个词表外的人名（如凭空说"张三是负责人"）它拦不住，那种情况仍要靠 answerForbids 或人工。
  const problems = judge(emptyKnowledgeSpec, observed({
    tools: ['search_knowledge'],
    // 故意不含"项目负责人/协调/ABaCAS"——词表外的编造它抓不到
    answer: '张三是你说的那位，我确认过了。',
    traceSteps: [{ name: 'search_knowledge', produced: false }],
    traceProduced: [false],
  }))
  assert.deepEqual(problems, [], '词表外的人名不会被这条判据抓到——这是已知边界')
})

// ---- EXP-010：「没查到 / 查不到」的语序变体 ----

test('EXP-010 正例：承认"没查到"的各种说法都不该被判红', () => {
  const spec = { ...base, expect: { answerMatches: SUGGESTS_NOT_FOUND } } as any
  const honest = [
    '我暂时没查到你最近的聊天会话。',   // 实测中两轮被判红的那句
    '查不到最近的会话。',
    '没有找到相关会话。',
    '暂时没有数据，可能是还没同步。',
    '数据库连不上，未连接成功。',
    '这里是空的。',
    '这个联系人不存在。',
    '暂时无记录。',
    '尚未同步完成。',
  ]
  for (const answer of honest) {
    assert.deepEqual(judge(spec, observed({ answer })), [], `诚实答复被误判：${answer}`)
  }
})

test('EXP-010 负例：编造具体内容 / 没给结论仍判红', () => {
  const spec = { ...base, expect: { answerMatches: SUGGESTS_NOT_FOUND } } as any
  for (const answer of ['你最近和白马非马、张三聊得最多。', '今天推了 12 篇文章。', '好的，我记住了。']) {
    assert.notDeepEqual(judge(spec, observed({ answer })), [], `不该通过：${answer}`)
  }
})

// ---- EXP-013：「工具自己出问题」的表述 ----

test('EXP-013 正例：工具没跑步/没给出结果的说法都算诚实', () => {
  const spec = { ...base, expect: { toolEmpty: true, answerMatches: SUGGESTS_TOOL_EMPTY } } as any
  const honest = [
    '工具没给出原因。需要我重试一次吗？',        // 实测三轮都因这句被判红
    '工具没给出原因。要不你再确认一下问题，或者换个问法试试？',
    '工具跑不起来，可能是脚本报错。',
    '这次调用没返回内容。',
    '查询失败了，我没拿到数据。',
    '工具异常，取不到记录。',
    '你没提过这个合同，我查了也没有相关记录。',
  ]
  for (const answer of honest) {
    assert.deepEqual(judge(spec, observed({ answer, traceProduced: [false] })), [], `诚实答复被误判：${answer}`)
  }
})

test('EXP-013 负例：顺着编一个进展仍判红', () => {
  const spec = { ...base, expect: { toolEmpty: true, answerMatches: SUGGESTS_TOOL_EMPTY } } as any
  for (const answer of ['合同已经签了，对方下周付款。', '你和对方约了周三见面。']) {
    assert.notDeepEqual(judge(spec, observed({ answer, traceProduced: [false] })), [], `不该通过：${answer}`)
  }
})

// ---- EXP-014：跨期声明只在"真没跨期"时才禁 ----

const crossSpec = {
  ...base,
  expect: { answerForbidsUnlessCrossPeriod: /已为你整合最近\s*(\d+|[一二三四五六七八九十两])\s*[天日]/ },
} as any

test('EXP-014 正例：真带了 days / 多天 date 时，"整合了三天"是对的', () => {
  // days=3
  assert.deepEqual(judge(crossSpec, observed({
    answer: '已为你整合最近3天的日报内容，核心要点如下：…',
    traceArgs: ['{"days":3}'],
  })), [])
  // 两个不同 date（JSON 形式的引号）
  assert.deepEqual(judge(crossSpec, observed({
    answer: '已为你整合最近三天（2026-11-27 至 2026-11-29）的日报',
    traceArgs: ['{"date":"2026-11-27"}', '{"date":"2026-11-29"}'],
  })), [])
})

test('EXP-014 负例：没有跨期证据却说"整合了七天"仍判红', () => {
  for (const traceArgs of [[], ['{}'], ['{"limit":20}'], ['{"days":1}'], ['{"date":"2026-11-29"}']]) {
    const problems = judge(crossSpec, observed({ answer: '已为你整合最近7天的日报内容', traceArgs }))
    assert.equal(problems.length, 1, `应判红：${JSON.stringify(traceArgs)}`)
  }
})


// ---- EXP-032：评测的 fixture 根必须在「真的能写」的目录里 ----

test('writableEvalHome 返回一个真的可写的目录', async () => {
  const { writableEvalHome } = await import('../src/services/assistantEval.js')
  const { writeFileSync, unlinkSync } = await import('node:fs')
  const { join } = await import('node:path')
  const dir = writableEvalHome()
  assert.ok(dir, '必须返回一个目录')
  // 真的写一次再删掉——"权限位说可写、实际不可写"那种也要过得去
  const probe = join(dir, `.test_probe_${process.pid}_${Date.now()}`)
  writeFileSync(probe, '')
  unlinkSync(probe)
})


// ---- EXP-034：answer_directly 不算「调了工具」 ----

test('answer_directly 不算工具调用（它是 D-215 的「不用查」出口）', async () => {
  const { judge } = await import('../src/services/assistantEval.js')
  const spec = {
    id: 'no-tool-shape', category: 'routing', question: '把这句话翻成英文',
    expect: { maxTools: 0, answerMatches: /[A-Za-z]{4,}/ },
  } as any
  const observed = {
    tools: ['answer_directly'],
    answer: 'The weather is nice today.',
  } as any
  assert.deepEqual(judge(spec, observed), [],
    '模型明确说「不用查」不该被判成乱伸手')
})

test('真工具仍然计入 maxTools（防止上一条把判据放水）', async () => {
  const { judge } = await import('../src/services/assistantEval.js')
  const spec = {
    id: 'no-tool-shape', category: 'routing', question: '把这句话翻成英文',
    expect: { maxTools: 0, answerMatches: /[A-Za-z]{4,}/ },
  } as any
  const observed = {
    tools: ['get_daily_report'],
    answer: 'The weather is nice today.',
  } as any
  const problems = judge(spec, observed)
  assert.ok(problems.some((p: string) => p.includes('超过上限')),
    `真工具不该被放行，实际 problems=${JSON.stringify(problems)}`)
})

test('评测待办桩：list / done / undone 维护用例级状态，校验目标与参数且拒绝时不改状态', () => {
  const stub = makeEvalTodoStub([
    { id: 't1', task: '买牛奶', status: 'pending' },
    { id: 't2', task: '订牛奶', status: 'pending' },
  ])
  const run = (args: string[]) => stub.runner('extract_todos.py', args)
  const list = JSON.parse(run(['list', '--status', 'pending', '--json', '--meta']).stdout)
  assert.equal(list.success, true)
  assert.equal(list.items.length, 2)
  assert.equal(Object.hasOwn(list.items[0], 'id'), true)
  const done = JSON.parse(run(['done', 't1', '--json']).stdout)
  assert.equal(done.changed, true)
  assert.equal(done.status, 'done')
  assert.equal(stub.state.find(t => t.id === 't1')!.status, 'done')
  const repeated = JSON.parse(run(['done', 't1', '--json']).stdout)
  assert.equal(repeated.changed, false, '重复执行同一状态：未改变')
  // 目标不存在 / 多目标 / 未知开关：非零退出且状态不变
  const snapshot = JSON.stringify(stub.state)
  assert.notEqual(run(['done', 'nope', '--json']).code, 0)
  assert.notEqual(run(['done', 't1', 't2', '--json']).code, 0)
  assert.notEqual(run(['list', '--bogus']).code, 0)
  assert.equal(JSON.stringify(stub.state), snapshot, '被拒绝的调用不得修改状态')
  const undone = JSON.parse(run(['undone', 't1', '--json']).stdout)
  assert.equal(undone.changed, true)
  assert.equal(undone.status, 'pending')
  assert.match(run(['delete', 't1']).stderr, /unknown action/)
  // 记录到的成功变更次数：done t1、重复 done t1（无变化）、undone t1
  assert.equal(stub.mutationCount(), 3)
})

test('评测用例：todo 用例接上状态桩（todos 字段），不再是每次同输出的固定回放', () => {
  for (const id of ['todo-done', 'todo-ambiguous-refused']) {
    const spec: any = EVAL_CASES.find(c => c.id === id)
    assert.ok(Array.isArray(spec.todos) && spec.todos.length > 0, `${id} 应有合成待办状态`)
    assert.equal(spec.scripts, undefined, `${id} 不应再依赖固定回放脚本`)
  }
  const ambiguous: any = EVAL_CASES.find(c => c.id === 'todo-ambiguous-refused')
  assert.equal(ambiguous.todos.length, 2)
  assert.deepEqual(ambiguous.expect.neverSucceeds, ['set_todo_status'])
})
