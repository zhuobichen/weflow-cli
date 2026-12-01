/**
 * 概念页的**邻居** —— 图谱在 Agent 侧的落地。
 *
 * Obsidian 的关系图谱是人眼视图，助手那条路一直读不到"图"。概念页里本来就写着它的邻居，
 * 把它们连同各自的一句定义一起给出去，"查一个概念"就变成"拿到一小块子图"。
 *
 * 这里钉两件事：**给出去的东西对不对**（邻居、定义、没页的要报数），以及
 * **名字必须消毒**（邻居名来自文件内容，直接拼进路径就能走出目录）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { conceptNeighbors, conceptBrief, safeConceptFile, pageBody, conceptSubgraph,
  sourceLinks } from '../src/services/assistantTools.js'

function vault(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-'))
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, 'utf8')
  return dir
}

const page = (name: string, neighbors: string[], definition = '这是一句定义。') =>
  `---\ntitle: "${name}"\n---\n\n# ${name}\n\n${definition}\n\n## 相关概念\n\n` +
  neighbors.map(n => `- [[${n}]]\n`).join('')

test('邻居连同各自的一句定义一起给出来', () => {
  const dir = vault({
    '甲.md': page('甲', ['乙', '丙']),
    '乙.md': page('乙', [], '乙是第一个邻居。'),
    '丙.md': page('丙', [], '丙是第二个邻居。'),
  })
  const { linked, missing } = conceptNeighbors('甲', [dir])
  assert.deepEqual(linked, [
    { name: '乙', brief: '乙是第一个邻居。' },
    { name: '丙', brief: '丙是第二个邻居。' },
  ])
  assert.equal(missing, 0)
  rmSync(dir, { recursive: true, force: true })
})

test('没有页的邻居只报数_不返回一个取不到的名字', () => {
  const dir = vault({
    '甲.md': page('甲', ['乙', '还没建页的概念', '另一个也没建']),
    '乙.md': page('乙', [], '乙的定义。'),
  })
  const { linked, missing } = conceptNeighbors('甲', [dir])
  assert.deepEqual(linked.map(l => l.name), ['乙'])
  assert.equal(missing, 2, '没页的要报出来，否则模型会去追一个取不到的名字')
  rmSync(dir, { recursive: true, force: true })
})

test('页里没有相关概念段时不炸', () => {
  const dir = vault({ '甲.md': '---\ntitle: "甲"\n---\n\n# 甲\n\n只有定义。\n' })
  assert.deepEqual(conceptNeighbors('甲', [dir]), { linked: [], missing: 0 })
  assert.deepEqual(conceptNeighbors('不存在', [dir]), { linked: [], missing: 0 })
  rmSync(dir, { recursive: true, force: true })
})

test('定义取的是正文第一句_不是 frontmatter 或标题', () => {
  const text = '---\ntitle: "某概念"\ncreated: 2026-01-01\n---\n\n# 某概念\n\n这才是定义。\n\n## 关键要点\n'
  assert.equal(conceptBrief(text), '这才是定义。')
  // 没有正文定义时如实说，不编
  assert.equal(conceptBrief('---\ntitle: "x"\n---\n\n# x\n'), '(这页没写定义)')
})

test('文件名要消毒_邻居名里带路径分隔符走不出目录', () => {
  // 邻居名是从**文件内容**读出来的，拼进路径前必须消毒
  assert.equal(safeConceptFile('正常名字'), '正常名字.md')
  assert.equal(safeConceptFile('../../etc/passwd'), '.._.._etc_passwd.md')
  assert.equal(safeConceptFile('a/b\\c'), 'a_b_c.md')
  assert.equal(safeConceptFile('x'.repeat(200)).length, 63, '截到 60 字再加 .md')
})

test('顺着图走一跳_能拿到邻居那一页的邻居', () => {
  // 这就是"逐跳把一块知识走开"的最小验证：甲 → 乙 → 丙
  const dir = vault({
    '甲.md': page('甲', ['乙']),
    '乙.md': page('乙', ['丙'], '乙的定义。'),
    '丙.md': page('丙', [], '丙的定义。'),
  })
  const one = conceptNeighbors('甲', [dir])
  const two = conceptNeighbors(one.linked[0].name, [dir])
  assert.equal(two.linked[0].name, '丙')
  assert.equal(two.linked[0].brief, '丙的定义。')
  rmSync(dir, { recursive: true, force: true })
})

test('传单个目录字符串时直接报错_不要按字符遍历', () => {
  // **这个坑真的踩过。** 参数从"一个目录"变成"目录数组"之后，测试里仍传字符串，
  // 于是 `for (const dir of wikiDirs)` 逐个字符地遍历了路径，
  // `join('D', '甲.md')` 自然不存在——函数安静地返回"没有邻居"。
  // 类型能拦住 src 里的调用（`tsc` 覆盖 `src/**`），但测试不被类型检查，运行时也不再报错，
  // 所以这里必须**响**，而不是继续给一个看起来正常的空结果。
  const dir = vault({ '甲.md': page('甲', ['乙']), '乙.md': page('乙', [], '乙的定义。') })
  assert.throws(() => conceptNeighbors('甲', dir as unknown as string[]), /数组/)
  rmSync(dir, { recursive: true, force: true })
})

test('pageBody 只给正文：来源段不算', () => {
  // **这条钉的是一个真问题**：`search_knowledge` 先按文件名找，找不到才退到"全文包含"，
  // 而页面的「来源」段可能列 300+ 条文章标题（2026-09-27 那批改动之后就是这样）—— 于是
  // "某篇来源的**标题**里含这个词"会被报成「**正文**提及」。实测 `Grok-4` 命中 4 张页、
  // 其中 3 张的正文里根本没有它。
  //
  // 这个精度问题**只能在单元层钉**：评测层试过（一条问 `Grok-4` 的场景），但断言站不住 ——
  // 那 3 张"假阳性"页的名字本身就出现在真页 `AdsMind` 的正文里（它的「相关概念」段），
  // 所以模型提到它们是对的，任何基于页名的禁词都会误判。
  const page = '---\ntitle: "某概念"\n---\n\n# 某概念\n\n这是定义。\n\n'
    + '## 来源\n\n- [[某篇]] — 一篇标题里提到 Grok-4 的文章\n'
  const body = pageBody(page)
  assert.ok(body.includes('这是定义。'))
  assert.ok(!body.includes('Grok-4'), '来源段里的词不算"正文提及"')
  assert.ok(!body.includes('## 来源'), '整段来源都不该出现在"正文"里')
})

test('pageBody 对没有来源段的页给全文', () => {
  assert.equal(pageBody('只有正文，没有来源段。'), '只有正文，没有来源段。')
})

test('沿着图走两跳，逐层给出去，并说清是从谁连过来的', () => {
  // 助手此前只能一跳一跳地查（工具说明里写着"顺着它们再用本工具逐跳查下去"），那要**模型
  // 自己决定**下一跳查谁。一次给两跳，它就能看到"这个概念周围的生态"。
  const dir = vault({
    '甲.md': page('甲', ['乙', '丙']),
    '乙.md': page('乙', ['丁'], '乙的定义。'),
    '丙.md': page('丙', [], '丙的定义。'),
    '丁.md': page('丁', [], '丁的定义。'),
  })
  const { levels, truncated, missing } = conceptSubgraph('甲', 2, 30, [dir])
  assert.equal(levels.length, 2)
  assert.deepEqual(levels[0].map(x => x.name), ['乙', '丙'])
  assert.deepEqual(levels[1].map(x => x.name), ['丁'])
  assert.equal(levels[1][0].via, '乙', '要说清这一层是从谁连过来的')
  assert.equal(levels[1][0].brief, '丁的定义。')
  assert.equal(truncated, false)
  assert.equal(missing, 0)
})

test('同一个概念有多条路径时只留最先到达的那条', () => {
  const dir = vault({
    '甲.md': page('甲', ['乙', '丙']),
    '乙.md': page('乙', ['丁']),
    '丙.md': page('丙', ['丁']),        // 丁 有两条进来的路
    '丁.md': page('丁', []),
  })
  const { levels } = conceptSubgraph('甲', 2, 30, [dir])
  const flat = levels.flat()
  assert.equal(flat.filter(x => x.name === '丁').length, 1, '丁 只该出现一次')
  assert.equal(flat.find(x => x.name === '丁')!.via, '乙', 'BFS 给的是跳数最少的那条')
})

test('节点封顶时要明说，不许默默少给', () => {
  // 4 个邻居乘 4 乘 4 就是 64：不封顶第三跳能把输出撑爆，而模型读不完的图等于没给。
  const files: Record<string, string> = { '甲.md': page('甲', ['子0', '子1', '子2', '子3', '子4', '子5']) }
  for (let i = 0; i < 6; i += 1) files['子' + i + '.md'] = page('子' + i, [])
  const { levels, truncated } = conceptSubgraph('甲', 2, 4, [vault(files)])
  assert.equal(truncated, true, '截断了要说出来')
  assert.ok(levels.flat().length <= 4)
})

test('没有页的邻居照旧报数，不静默吞掉', () => {
  // 只放一个没建页的邻居：写 `['乙', '还没建页的概念']` 而库里连 `乙` 也没有时，缺的是**两个**
  const dir = vault({ '甲.md': page('甲', ['还没建页的概念']) })
  const { missing } = conceptSubgraph('甲', 2, 30, [dir])
  assert.equal(missing, 1)
})

test('起始页不存在时给空结果', () => {
  const dir = vault({ '甲.md': page('甲', []) })
  assert.deepEqual(conceptSubgraph('不存在', 2, 30, [dir]),
    { levels: [], truncated: false, missing: 0 })
})

test('两条线各有一张同名页：`homeDir` 决定走哪一条，而且"这条线"沿 BFS 往下继承', () => {
  // 两条线各有一张 `同名`，都连着 `共有`（两条线也都有，**定义不同**）；`第二跳` 只在文章线有，
  // 用来钉"邻居真的缺了才算缺、不是一跨线就报缺"。
  const wikiDir = vault({
    '同名.md': page('同名', ['共有']),
    '共有.md': page('共有', ['第二跳'], '文章线的共有。'),
    '第二跳.md': page('第二跳', [], '第二跳。'),
  })
  const chatDir = vault({
    '同名.md': page('同名', ['共有']),
    // 聊天这张也连 `第二跳`，而 `第二跳` **只在文章线有** ⇒ 用来钉"本线没有就跨线取回来"
    '共有.md': page('共有', ['第二跳'], '聊天线的共有。'),
  })

  const fromWiki = conceptSubgraph('同名', 2, 30, [wikiDir, chatDir], wikiDir)
  assert.equal(fromWiki.levels[0][0].brief, '文章线的共有。')
  assert.deepEqual(fromWiki.levels[1].map(x => x.name), ['第二跳'])
  assert.equal(fromWiki.missing, 0)

  // **起点按 `homeDir` 走，之后按"本线优先"往下继承**：两条线都有 `共有` 时，
  // 从聊天线出发必须拿到聊天线那张（不继承的话每一步都重新按"第一个有这个文件的目录"选，
  // 走着走着就窜到文章线去了 —— 这正是这条断言盯的）
  const fromChat = conceptSubgraph('同名', 2, 30, [wikiDir, chatDir], chatDir)
  assert.equal(fromChat.levels[0][0].brief, '聊天线的共有。',
    '同名时该拿本线那张，不是文章线那张')
  // **而本线没有的邻居照旧跨线取回来**（这是有意的：聊天页会链到只存在于文章线的概念，
  // 实测有 277 条这样的链接）。所以"第二跳"仍在，只是它来自文章线。
  assert.deepEqual(fromChat.levels[1].map(x => x.name), ['第二跳'],
    '邻居只在另一条线有页时该取回来，而不是报成缺页')
  assert.equal(fromChat.missing, 0)

  rmSync(wikiDir, { recursive: true, force: true })
  rmSync(chatDir, { recursive: true, force: true })
})

test('传字符串照样抛（同 conceptNeighbors）', () => {
  assert.throws(() => conceptSubgraph('甲', 2, 30, 'x' as unknown as string[]), /数组/)
})


// ---- EXP-021：概念页的「来源」段（原文锚点） ----

test('sourceLinks 只取「## 来源」段，不混入「## 相关概念」', () => {
  const page = [
    '---', 'title: "X"', '---', '',
    '# X', '',
    '一段定义。', '',
    '## 相关概念', '',
    '- [[邻居甲]]',
    '- [[邻居乙]]', '',
    '## 来源', '',
    '- [[2026-03-26-某篇文章]] — 某篇文章',
    '- [[2026-04-28-另一篇]] — 另一篇', '',
  ].join('\n')
  assert.deepEqual(sourceLinks(page), ['2026-03-26-某篇文章', '2026-04-28-另一篇'],
    '来源段里的文章名要原样取出，且不能把邻居概念混进来')
})

test('sourceLinks：没有来源段时给空数组（不是报错）', () => {
  const page = '# Y\n\n只有定义，没有来源段。\n'
  assert.deepEqual(sourceLinks(page), [])
})

test('sourceLinks：带 .md 后缀与管道符的链接要消毒', () => {
  const page = '## 来源\n\n- [[2026-05-01-标题.md|显示名]]\n'
  assert.deepEqual(sourceLinks(page), ['2026-05-01-标题'])
})

test('pageBody 与 sourceLinks 互不重叠：正文里不能出现来源段内容', () => {
  const page = '# Z\n\n正文定义。\n\n## 相关概念\n\n- [[邻居]]\n\n## 来源\n\n- [[2026-01-01-文章]]\n'
  assert.ok(!pageBody(page).includes('2026-01-01-文章'), '正文判定必须排除来源段')
  assert.deepEqual(sourceLinks(page), ['2026-01-01-文章'], '来源段由 sourceLinks 负责')
})
