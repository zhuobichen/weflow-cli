/**
 * 助手工具的**分支**执行。
 *
 * 覆盖到哪：**全部 43 个工具分支都被执行过**（与 `TOOL_DEFS` 一致）——23 个在本文件，`save_memory` 在
 * `assistant-service.test.ts`（它只碰记忆，和整条消息链路一起测更贴近实际），
 * `list_skills` / `read_skill` 在 `assistant-skills.test.ts`（要和技能目录的夹具一起测），
 * 2026-09-29 新加的 10 个（联网/只读/待办状态）与 `get_daily_report` 在
 * `assistant-tools-surface.test.ts`，其余（concept_bridges / trace_concepts / read_article /
 * search_knowledge 等）在各专项测试。2026-12-14 补齐了此前未被执行的 6 个分支
 * （escalate / answer_directly / search_messages / web_search / read_file / read_document），
 * "all 40 tool branches" 自此属实。
 *
 * 此前只有 3 个纯函数被测过，**没有任何测试真正执行过一个工具分支**——也就是说"用户问
 * 「我和某某聊了什么」，助手会读到什么、会不会把内容原样发出去"从来没被验证过。这些分支
 * 的失败方式都是静默的：格式串了、隐私遮罩没生效、坏链接被真的抓了、抛错把整轮对话打断。
 *
 * 打桩打在**导出的单例**上（`chatService` / `wereadService`），它们和 `assistantTools`
 * 拿的是同一个模块对象，所以不需要模块级 mock。`fetch` 也换掉，于是 `read_favorite` 这条
 * 唯一会出网的工具能整条跑完而不联网。脚本类工具走 `pythonBridge.setScriptRunner`。
 *
 * `get_daily_report` 曾经是**唯一**没被执行过的分支，理由写在当时这里：它读的目录是模块级常量
 * （`join(PKG_ROOT, 'output', 'biz-daily')`，由 `resolvePackageRoot` 定死），没有注入点，
 * 于是断言只能写成"没数据/有数据皆可"的形状检查——那种测试看着像覆盖、其实什么也没钉住。
 * 2026-09-29 给它加了 `WEFLOW_ASSISTANT_BIZ_DAILY_DIR`（同 `export_chat` 那条先例），
 * 并且做成**每次调用读一次**的惰性读取，所以同一个进程里换夹具也生效。现在它在
 * `assistant-tools-surface.test.ts` 里按真夹具断言，覆盖是完整的。
 * 别再把它和 `search_knowledge` 一起算：后者**有**两条（缺关键词、找不到）。
 *
 * 曾经这里写着「`get_todos` 没有便宜的桩点」，那是错的：`setScriptRunner` 一直是公开的
 * （这个文件里早就在用，见上面的 `stubScript`）。更糟的是——PROJECT_STATE 和那一轮的
 * 提交信息当时都写了"顺手把 `get_todos` 那条没覆盖的分支补上了"，**而那次只写了话、没写测试**。
 * 一句想当然的话，能让一个能读用户真实待办的工具免于被执行好几轮：注释与文档也是断言，
 * 同样要被复核。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

const HOME = mkdtempSync(join(tmpdir(), 'weflow-assistant-tools-'))
process.env.HOME = HOME
process.env.USERPROFILE = HOME

// 日报目录也要指到夹具：不注入的话 `get_daily_report` / `get_stats` 会去读开发机上真实的
// output/biz-daily，断言就变成「看跑在哪台机器上」。注入点是**每次调用读一次**的，
// 所以放在这里只是为了整齐——同一进程里随时可以换。
const BIZ_DAILY = join(HOME, 'biz-daily')
const DAY = '2026-01-01'
mkdirSync(join(BIZ_DAILY, DAY), { recursive: true })
writeFileSync(join(BIZ_DAILY, DAY, '.articles.json'), JSON.stringify([
  { title: '扩散模型综述', source: '某号', topic: 'AI', summary: '一篇综述' },
  { title: '城市更新观察', source: '另一个号', topic: '新闻', summary: '城市' },
]), 'utf8')
writeFileSync(join(BIZ_DAILY, DAY, 'README.md'), '# 2026-01-01 日报\n\n今天两篇。\n', 'utf8')
// 另一天：用来测跨日期搜
const DAY2 = '2026-01-02'
mkdirSync(join(BIZ_DAILY, DAY2), { recursive: true })
writeFileSync(join(BIZ_DAILY, DAY2, '.articles.json'), JSON.stringify([
  { title: '扩散模型的训练技巧', source: '某号', topic: 'AI', summary: '训练' },
]), 'utf8')
process.env.WEFLOW_ASSISTANT_BIZ_DAILY_DIR = BIZ_DAILY

// 知识库目录同样要指到夹具（`WEFLOW_ASSISTANT_VAULT_DIR`，每次调用读一次）：不注入的话
// `search_knowledge` / `get_stats` 读的是开发机上真实的 `output/wechat-vault` —— 本机有、CI 上没有，
// 于是同一段断言在两边走**不同分支**（本机"文章线里没收录"，CI"知识库尚未生成"）。
// 2026-10-11 的 CI 就是这么红的 4 条；这几条测试原来写着"与环境无关的那部分"，其实不是。
// 两条线各建概念页，并各写一份总览索引 —— `get_stats` 是从索引里抽「共 N 个概念」的，不数目录。
const VAULT = join(HOME, 'wechat-vault')
const VAULT_LINES: Array<[string, string[]]> = [['Wiki', ['夹具一', '夹具二']], ['Chat', ['夹具聊天']]]
for (const [lineDir, pages] of VAULT_LINES) {
  mkdirSync(join(VAULT, lineDir, 'Concepts'), { recursive: true })
  for (const page of pages) {
    writeFileSync(join(VAULT, lineDir, 'Concepts', `${page}.md`), `# ${page}\n\n夹具概念页。\n`, 'utf8')
  }
  writeFileSync(join(VAULT, lineDir, '00-Overview.md'), `# 总览\n\n共 ${pages.length} 个概念。\n`, 'utf8')
}
process.env.WEFLOW_ASSISTANT_VAULT_DIR = VAULT

const { chatService } = await import('../src/services/chatService.js')
const { wereadService } = await import('../src/services/wereadService.js')
const { AssistantMemory } = await import('../src/services/assistantMemory.js')
const { executeTool } = await import('../src/services/assistantTools.js')
const { exportService } = await import('../src/services/exportService.js')
const { configService } = await import('../src/services/configService.js')
// 顶层具名导入，而不是文件中部那个 `bridge` 命名空间：`beforeEach` 会在模块顶层 await
// 完成**之前**就跑到（node:test 不等模块求值完），引用中部的 `const bridge` 会撞 TDZ。
const { setScriptRunner } = await import('../src/services/pythonBridge.js')

const svc = chatService as any
const weread = wereadService as any

const realFetch = globalThis.fetch
let fetchCalls: string[] = []

function ctx(userId = 'u-tools') {
  return { userId, memory: new AssistantMemory() }
}

/** 每个用例前把打桩恢复到"什么都查不到"的干净状态 */
function resetStubs(): void {
  fetchCalls = []
  // 脚本类工具（get_todos / search_chats / who_owes_reply / search_semantic …）走 pythonBridge。
  // 不恢复的话，某条用例装的假 runner 会漏给后面的用例——它们会静默地"跑通"在一个假世界。
  setScriptRunner(null)
  svc.connect = async () => {}
  svc.listSessions = async () => []
  svc.getMessages = async () => []
  // B3：`get_messages` 现在优先走 A1 的详细读（带分片覆盖）；这里的桩把它转回旧的
  // `getMessages`/`getMessagesInRange` 桩，既有用例只换读路径、不改断言。
  // 详细读拿不到 `shards` → 覆盖 unverified，工具会附一句「未确认」边界说明。
  svc.getMessagesDetailed = async (talker: string, limit = 0, offset = 0) => ({
    messages: await svc.getMessages(talker, limit, offset),
  })
  svc.getMessagesInRangeDetailed = async (talker: string, limit = 0, from?: number, to?: number) => ({
    messages: await svc.getMessagesInRange(talker, limit, from, to),
  })
  svc.listContacts = async () => []
  svc.getFavorites = async () => ({ success: true, favorites: [], total: 0 })
  svc.getSnsTimeline = async () => ({ success: true, timeline: [] })
  svc.getSnsExportStats = async () => ({ success: true, data: { totalPosts: 0, totalFriends: 0 } })
  weread.shelf = async () => ({ ok: true, data: { books: [] } })
  weread.notebooks = async () => ({ ok: true, data: { books: [] } })
  weread.search = async () => ({ ok: true, data: { books: [] } })
  globalThis.fetch = (async (url: string) => {
    fetchCalls.push(String(url))
    throw new Error('测试里不该真的发请求')
  }) as any
}

function run(name: string, args: Record<string, any> = {}, c = ctx()) {
  return executeTool(name, args, c)
}

test.beforeEach(resetStubs)
test.after(() => { globalThis.fetch = realFetch })

// ---------------------------------------------------------------- list_sessions

test('list_sessions 列出会话，摘要压平成一行并截断', async () => {
  svc.listSessions = async () => ([
    { displayName: '甲', username: 'wxid_a', summary: '第一行\n第二行' },
    { displayName: null, username: 'wxid_b', summary: '没有显示名' },
  ])
  const out = await run('list_sessions', {})
  assert.match(out, /· 甲: 第一行 第二行/)
  assert.match(out, /· wxid_b: 没有显示名/, '没有显示名就退回 username')
  assert.doesNotMatch(out, /\n第二行/)
})

test('list_sessions 查不到会话时如实说，而不是回一个空串', async () => {
  assert.equal(await run('list_sessions', {}), '(未查到会话, 数据库可能未连接)')
})

test('越界的 limit 变成一句可读的参数错误，而不是悄悄用默认值', async () => {
  // 上限 2026-11-24 从 30 放到 60：真实会话常常超过 30，超出的那些模型永远看不到，
  // 于是它会据"列表里没有"断言"这个会话不存在"（第五轮实测）。
  // 超限时给**可操作的下一步**，而不是只报错：实测模型想多要一点 → 拿到错误 → 再试一次，
  // 白花一轮（2026-12-09 改成带引导的文案）。非数字仍然是一句参数错误，但同样建议替代工具。
  assert.equal(await run('list_sessions', { limit: 999 }),
    '(limit 最大 60：要更早的会话请用 get_messages 按名字查；要总数/群数请用 get_stats)')
  assert.equal(await run('list_sessions', { limit: 'abc' }),
    '(limit 最大 60：要更早的会话请用 get_messages 按名字查；要总数/群数请用 get_stats)')
})

// ---------------------------------------------------------------- get_messages

test('get_messages 缺联系人参数时不读库', async () => {
  assert.equal(await run('get_messages', {}), '(缺少 contact 参数)')
})

test('get_messages 找到人后按时间与方向排版', async () => {
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => ([
    { createTime: 1758000000, isSend: true, content: '我发的' },
    // `senderUsername` 是 wxid 原列、`senderDisplay` 才是名字（实测 176/179 是 id、174/179 是人名）
    { createTime: 1758000060, isSend: false, senderDisplay: '甲', senderUsername: 'wxid_a',
      content: '他回的' },
  ])
  const out = await run('get_messages', { contact: '甲' })
  assert.match(out, /用户: /)
  assert.match(out, /甲: /)
  assert.doesNotMatch(out, /wxid/, '**这一行不许出现 wxid**：它出境，而它只是用来分清谁说的')
})

test('get_messages：只有 wxid、没有名字时退回「对方」，不把标识发出去', async () => {
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => ([
    { createTime: 1758000060, isSend: false, senderUsername: 'wxid_somebody', content: '他回的' },
  ])
  const out = await run('get_messages', { contact: '甲' })
  assert.match(out, /对方: /)
  assert.doesNotMatch(out, /wxid_somebody/)
})

test('严格模式下第三方聊天正文不出境：正文被替换成字节数说明', async () => {
  // 出厂默认已改为 balanced，测 strict 必须显式设
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => ([{ createTime: 1758000000, isSend: false, senderUsername: '甲', content: '这是正文' }])
  try {
    const out = await run('get_messages', { contact: '甲' })

    assert.doesNotMatch(out, /这是正文/, '严格模式下正文不许出现在工具结果里')
    assert.match(out, /\[内容4字已按严格模式屏蔽\]/)
  } finally { (configService as any).get = realGet }
})

test('图片消息带可点开的句柄，strict 模式下不带（不摆出工具必定拒绝的东西）', async () => {
  const realGet = configService.get.bind(configService)
  const image = { createTime: 1758000000, isSend: false, senderUsername: '甲',
                  localType: 3, localId: 1234, content: '', parsedContent: '[图片]' }
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => ([image])

  try {
    ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
    assert.match(await run('get_messages', { contact: '甲' }), /\[图片 #1234\]/,
      'balanced 下要给句柄，否则 look_at_image 没有入参可用')

    ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
    const strictOut = await run('get_messages', { contact: '甲' })
    assert.doesNotMatch(strictOut, /#1234/, 'strict 下图片不许出境，就别给句柄')
    assert.match(strictOut, /\[图片\]/, '类型要留着——契约是"仅保留时间/方向/类型"')
  } finally {
    ;(configService as any).get = realGet
  }
})

test('用户自己打的「[图片] 开头」的正文，strict 下按正文遮，不能当标签放行', async () => {
  // 标签保留只适用于读取器认定的非文本消息。用户敲的 `[图片] 这是我拍的` 是正文，
  // 把它当标签放行，就是拿用户自己的话开了个口子。
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  try {
    svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
    svc.getMessages = async () => ([{ createTime: 1758000000, isSend: false, senderUsername: '甲',
                                      localType: 1, content: '[图片] 这是我拍的' }])
    const out = await run('get_messages', { contact: '甲' })
    assert.doesNotMatch(out, /这是我拍的/)
    assert.match(out, /\[内容10字已按严格模式屏蔽\]/)
  } finally {
    ;(configService as any).get = realGet
  }
})

test('get_messages 放得下引用消息的正文+被引原文，且截断留省略号', async () => {
  // 这个文件默认跑在 strict 下（正文会被遮罩成字数），而这条测的是渲染本身
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  try {
    // 两条线：① 160 字（此前 80，引用消息在 80 字里引文只剩七八个字，等于白带）；
    // ② 截断必须留省略号——切了却看起来像说完了，模型会把半句当整句。
    svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
    svc.getMessages = async () => ([
      { createTime: 1758000000, isSend: false, senderUsername: '甲',
        content: '[引用] 好的 ｜ 引：' + '引'.repeat(200) },
      { createTime: 1758000060, isSend: false, senderUsername: '甲', content: '短消息' },
    ])
    const out = await run('get_messages', { contact: '甲' })

    assert.match(out, /短消息/, '短消息不该被长消息挤掉')
    const longLine = out.split('\n').find(l => l.includes('引：'))!
    const body = longLine.slice(longLine.indexOf(': ') + 2)
    assert.match(body, /…$/, '被截断的那条要以省略号结尾')
    assert.equal(body.length, 160 + 1, '正文截到 160 字，再加一个省略号')
    assert.match(body, /引：引{40}/, '引文不只是七八个字')
  } finally {
    ;(configService as any).get = realGet
  }
})

test('联系人名匹配多个会话时要求更精确，而不是随便挑一个', async () => {
  // 两个"包含"但都不等于查询的名字。若其中一个恰好叫「小明」，解析器会直接定它——
  // 那是刻意的：完全同名优先于模糊匹配（下一条钉住这个优先级）。
  svc.listSessions = async () => ([
    { displayName: '小明明', username: 'wxid_1' },
    { displayName: '小明华', username: 'wxid_2' },
  ])
  assert.match(await run('get_messages', { contact: '小明' }), /参数错误: .*多个会话/)
})

test('完全同名的会话优先于模糊匹配', async () => {
  svc.listSessions = async () => ([
    { displayName: '小明', username: 'wxid_exact' },
    { displayName: '小明明', username: 'wxid_partial' },
  ])
  let asked = ''
  svc.getMessages = async (talker: string) => { asked = talker; return [] }
  await run('get_messages', { contact: '小明' })

  assert.equal(asked, 'wxid_exact')
})

test('找不到联系人时如实说找不到', async () => {
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  assert.match(await run('get_messages', { contact: '查无此人' }), /没找到「查无此人」的消息/)
})

// ------------------------------------------------------------ search_favorites

test('search_favorites 列出条数与来源', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 12,
    favorites: [{ title: '一篇文章', source_name: '某号', desc: '描述\n带换行' }],
  })
  const out = await run('search_favorites', { keyword: '文章' })
  assert.match(out, /共12条, 前1条/)
  assert.match(out, /· 一篇文章 \(某号\) — 描述 带换行/)
})

test('search_favorites 搜不到与查询失败是两句不同的话', async () => {
  assert.match(await run('search_favorites', { keyword: '没有' }), /收藏中未搜到「没有」/)
  svc.getFavorites = async () => ({ success: false, error: '库锁了' })
  assert.match(await run('search_favorites', { keyword: 'x' }), /查询失败: 库锁了/)
})

// -------------------------------------------------------------- read_favorite

test('read_favorite 拒绝抓取不安全链接，而且**一个请求都不发**', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 1,
    favorites: [{ title: '收藏', link: 'http://127.0.0.1:8080/admin' }],
  })
  const out = await run('read_favorite', { keyword: '收藏' })

  assert.match(out, /链接不安全, 拒绝抓取/)
  assert.deepEqual(fetchCalls, [], '被判定不安全的链接不许进入 fetch')
})

test('read_favorite 抓不到正文时重试一次，两次都失败才报错', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 1, favorites: [{ title: '收藏', link: 'https://mp.weixin.qq.com/s/x' }],
  })
  globalThis.fetch = (async (url: string) => {
    fetchCalls.push(String(url))
    return { ok: true, status: 200, text: async () => '<html><body>没有正文的页面</body></html>' }
  }) as any

  const out = await run('read_favorite', { keyword: '收藏' })
  assert.match(out, /正文提取失败/)
  assert.equal(fetchCalls.length, 2, '微信侧常见的是第一次返回验证页，所以有一个重试')
})

test('read_favorite 正常页面：取出 js_content 正文并带上来源', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 1,
    favorites: [{ title: '一篇文章', source_name: '某号', link: 'https://mp.weixin.qq.com/s/y' }],
  })
  const body = '正文内容'.repeat(30)
  globalThis.fetch = (async () => ({
    ok: true, status: 200,
    text: async () => `<html><body><div id="js_content"><p>${body}</p></div></body></html>`,
  })) as any

  const out = await run('read_favorite', { keyword: '文章' })
  assert.match(out, /「一篇文章」\(某号\) 正文:/)
  assert.match(out, /正文内容/)
})

test('read_favorite 撞上 WAF 挑战页时从 content_noencode 里解出正文', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 1, favorites: [{ title: '一篇文章', link: 'https://mp.weixin.qq.com/s/z' }],
  })
  const body = '正文内容'.repeat(30)
  globalThis.fetch = (async () => ({
    ok: true, status: 200,
    text: async () => `<html><body><script>var cgiDataNew = { content_noencode: '<p>${body}</p>' }</script></body></html>`,
  })) as any

  assert.match(await run('read_favorite', { keyword: '文章' }), /正文内容/)
})

test('read_favorite 对已被删除的文章给出明确说法', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 1, favorites: [{ title: '旧文', link: 'https://mp.weixin.qq.com/s/d' }],
  })
  const body = '正文内容'.repeat(30)
  globalThis.fetch = (async () => ({
    ok: true, status: 200,
    text: async () => `<html><body>已被发布者删除<div id="js_content">${body}</div></body></html>`,
  })) as any

  assert.match(await run('read_favorite', { keyword: '旧文' }), /已被发布者删除/)
})

test('read_favorite 只有摘要没有链接时直接给摘要，不去抓', async () => {
  svc.getFavorites = async () => ({
    success: true, total: 1, favorites: [{ title: '无链接', desc: '就是一段摘要' }],
  })
  const out = await run('read_favorite', { keyword: '无链接' })

  assert.match(out, /就是一段摘要/)
  assert.deepEqual(fetchCalls, [])
})

// --------------------------------------------------------------------- get_sns

test('get_sns 时间线带上图片数量，统计模式给出计数', async () => {
  svc.getSnsTimeline = async () => ({
    success: true,
    timeline: [{ create_time: 1758000000, nickname: '甲', content: '今天很好', media_count: 3 }],
  })
  const timeline = await run('get_sns', {})
  assert.match(timeline, /· \[.*\] 甲: 今天很好 \[3图\]/)

  svc.getSnsExportStats = async () => ({ success: true, data: { totalPosts: 7, totalFriends: 4, myPosts: 1 } })
  const stats = await run('get_sns', { mode: 'stats' })
  assert.match(stats, /总动态 7 条/)
  assert.match(stats, /用户自己发过 1 条/)
})

test('get_sns 失败与无数据是两句不同的话', async () => {
  svc.getSnsTimeline = async () => ({ success: false, error: '库没连上' })
  assert.match(await run('get_sns', {}), /朋友圈查询失败: 库没连上/)

  svc.getSnsTimeline = async () => ({ success: true, timeline: [] })
  assert.equal(await run('get_sns', {}), '(朋友圈暂无缓存数据)')
})

// ------------------------------------------------------------------ get_weread

test('get_weread 没配 key 时明确告诉用户怎么配', async () => {
  assert.match(await run('get_weread', {}), /微信读书未配置: config set wereadApiKey/)
})

test('get_weread 书架区分在读与全部', async () => {
  const { configService } = await import('../src/services/configService.js')
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (key: string) => key === 'wereadApiKey' ? 'fake-key' : realGet(key)
  try {
    weread.shelf = async () => ({
      ok: true,
      data: { books: [{ title: '在读的书', author: '某人', progress: 42 }, { title: '没读的', author: '某人' }] },
    })
    const out = await run('get_weread', {})
    assert.match(out, /书架共 2 本, 在读 1 本/)
    assert.match(out, /· 在读的书 \(某人\) — 已读 42%/)
  } finally {
    ;(configService as any).get = realGet
  }
})

test('get_weread 笔记本要读嵌套的 book.title（顶层没有书名）', async () => {
  // **这是实测的形状**（2026-09-28，`/user/notebooks` 的真实响应）：条目只有 bookId /
  // noteCount / bookmarkCount 等，书名与作者在 `item.book` 里。第一版按 `item.title` 读，
  // 每本书都显示 undefined —— 而输出照样"长得对"，所以只有拿真实形状打桩才测得出来。
  const { configService } = await import('../src/services/configService.js')
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (key: string) => key === 'wereadApiKey' ? 'fake-key' : realGet(key)
  try {
    weread.notebooks = async () => ({
      ok: true,
      data: { books: [{ bookId: 'b1', noteCount: 22931, bookmarkCount: 5,
                        book: { title: '三体全集', author: '刘慈欣' } }] },
    })
    const out = await run('get_weread', { mode: 'notebooks' })
    assert.match(out, /三体全集 \(刘慈欣\) — 22931 条笔记/)
    assert.ok(!out.includes('undefined'), '顶层没有书名，不该读成 undefined')
  } finally {
    ;(configService as any).get = realGet
  }
})

test('get_weread search 模式缺关键词时明确要求关键词', async () => {
  const { configService } = await import('../src/services/configService.js')
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (key: string) => key === 'wereadApiKey' ? 'fake-key' : realGet(key)
  try {
    assert.equal(await run('get_weread', { mode: 'search' }), '(search 模式需要 keyword)')
  } finally {
    ;(configService as any).get = realGet
  }
})

// --------------------------------------------------------- knowledge / stats

test('search_knowledge 缺关键词时不读盘', async () => {
  assert.equal(await run('search_knowledge', {}), '(缺少 keyword 参数)')
})

test('search_knowledge 找不到时说清是哪个范围没收录', async () => {
  const out = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' })
  // 夹具在 ⇒ 一定走"搜过、但这一条线里没有"那一支（以前写的是"与环境无关的那部分"，
  // 可它其实两只脚都踩在开发机上：CI 没有 output/wechat-vault，于是走了另一支、报红）
  // 配了 dashscope key 时概念页没命中会走语义兜底（返回"概念页里没有…文章原文里找到/没找到"）；
  // 没配 key（CI 夹具）时仍是原来的"没收录"文案。两种都是诚实回答，都接受。
  assert.ok(/文章线没收录「绝不存在的概念xyzzy」|概念页里没有「绝不存在的概念xyzzy」/.test(out), out)
  // **范围要写在里面**：只写"知识库未收录"会被读成"整个知识库都没有"，
  // 而它其实只是"这一条线里没有"（默认只搜文章线，两条线是分开的）
  assert.ok(/文章线/.test(out), `该说明搜的是哪条线：${out}`)
  assert.ok(/line: 'all'/.test(out), `该告诉怎么放宽范围：${out}`)
})

test('search_knowledge：line 认不出时报错，不悄悄当 all', async () => {
  // 大小写与空白**要容忍**（模型很自然会传 `Wiki` / ` chat `），而且它并没有放大范围
  assert.match(await run('search_knowledge', { keyword: 'xyzzy-no-such', line: 'Wiki' }), /文章线/)
  assert.match(await run('search_knowledge', { keyword: 'xyzzy-no-such', line: ' chat ' }), /聊天线/)
  // 真正要拦的是**别的字符串**：认不出就当 all 的话，"我限定住了"是句假话，
  // 而结果里看不出来（两条线混在一起，谁都不会怀疑）
  for (const bad of ['articles', 'wiki2', 'two']) {
    assert.match(await run('search_knowledge', { keyword: 'x', line: bad }),
      /line 只能是 wiki \/ chat \/ all/, `line=${JSON.stringify(bad)} 该被拦住`)
  }
})

test('search_knowledge：要聊天线时只读那一个目录', async () => {
  // 这一条只钉**范围过滤生效**（两条线的概念目录都在夹具里，所以两边必然走同一支）
  const wikiOnly = await run('search_knowledge', { keyword: 'xyzzy-no-such', line: 'wiki' })
  const chatOnly = await run('search_knowledge', { keyword: 'xyzzy-no-such', line: 'chat' })
  assert.match(wikiOnly, /文章线/)
  assert.match(chatOnly, /聊天线/)
})

test('get_stats 汇总本地数据，并同时报出知识库那一半', async () => {
  svc.listSessions = async () => ([{ username: 'a' }, { username: 'b' }])
  svc.getFavorites = async () => ({ success: true, total: 9 })
  // 前四行由夹具决定，所以逐字断言（旧版只断言两行——日报那半读的是真实机器）
  // 会话数那一行**带群聊/单聊拆分**（夹具里两个都不是群 → 群聊 0 / 单聊 2）。
  // 拆分的理由见 `get_stats` 实现处：`list_sessions` 一次只给 60 条，"我有几个群"
  // 只能在这个截断列表里数，于是模型答出的是下限（2026-12-08 实机）。
  assert.match(await run('get_stats', {}),
    /^会话数: 2（群聊 0 \/ 单聊 2）\n联系人: 0 人（通讯录共 0 条：群 0、公众号 0）\n收藏总数: 9\n日报文章: 3 篇，覆盖 2 天（2026-01-01 ~ 2026-01-02）\n主题分布: AI2、新闻1/m)
  // 联系人数**单独一行**：会话 ≠ 联系人（没聊过的人也在通讯录里），拿会话数回答会被带偏
  svc.listContacts = async () => ([{ remark: '甲' }, { remark: '乙' }, { remark: '丙' }])
  assert.match(await run('get_stats', {}), /^会话数: 2（群聊 0 \/ 单聊 2）\n联系人: 3 人（通讯录共 3 条/m)
  // 概念页那半读知识库目录（注入点同上）。夹具里两条线各建了索引，所以这里逐字断言——
  // 原来是"只断言形状"（`概念页: .+` 或"没有日报数据"），而 CI 上两样都不成立，直接报红
  assert.match(await run('get_stats', {}), /概念页: 文章线 2、聊天线 1/,
    '知识库那一半要给出数（夹具里两条线各建了索引）')

  svc.getFavorites = async () => ({ success: false })
  assert.match(await run('get_stats', {}), /收藏总数: 未知/)

  // 群聊识别要两条判据都认：有的调用点带 `type: 1`，有的只给 `@chatroom` 用户名
  svc.listSessions = async () => ([
    { username: 'a@chatroom', type: 1 },
    { username: 'b@chatroom' },
    { username: 'c', type: 0 },
  ])
  assert.match(await run('get_stats', {}), /会话数: 3（群聊 2 \/ 单聊 1）/)
})

// ------------------------------------------------------------ 失败不许外抛

test('工具内部抛错时返回可读失败，且**带上真正的原因**，绝不把异常抛回主循环', async () => {
  svc.listSessions = async () => { throw new Error('数据库炸了') }
  const out = await run('list_sessions', {})
  // 断言的是"不许把异常抛出来"，这一条没变
  assert.equal(typeof out, 'string')
  assert.match(out, /^\(/, '失败要按仓库约定以括号起头')
  // 而这一条变了：原来只回一句"工具执行失败，请检查本地配置或运行状态"，
  // 系统提示词又要求"工具没给原因就说工具没给原因"——于是每次崩溃用户都只看到
  // 那句套话，真正的原因（这里就是"数据库炸了"）被吞在这一层。
  assert.match(out, /list_sessions/, '要说清是哪个工具失败了')
  assert.match(out, /数据库炸了/, '原因要转述给模型，它才能决定重试还是换个问法')
})

test('失败原因走的是 privacyGate 那一条路（邮箱这类 PII 会被打码）', async () => {
  // 出厂默认已改为 open，测脱敏行为要显式设 balanced
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  // 注意 privacyGate 脱敏的是电话/证件/邮箱/密钥/链接，**不含文件路径**——
  // 别拿路径当例子，那会让这条用例测的是"路径该不该脱敏"（不是它的职责）。
  svc.listSessions = async () => { throw new Error('校验失败: 联系 someone@example.com') }
  try {
    const out = await run('list_sessions', {})
    assert.match(out, /^\(/, '仍以括号起头')
    assert.doesNotMatch(out, /someone@example\.com/, '异常里的邮箱要被打码，不能原样透传给模型')
  } finally { (configService as any).get = realGet }
})

test('工具执行结果永远是字符串（主循环会把它塞进 messages）', async () => {
  svc.listSessions = async () => { throw new Error('boom') }
  assert.equal(typeof await run('list_sessions', {}), 'string')
  assert.equal(typeof await run('search_memory', { keyword: 'x' }), 'string')
})

test('get_messages：非文本消息显示为标签，而不是原始 XML 或空白', async () => {
  // 严格模式会把正文整体遮罩（那是另一条测试的事），这里测的是**取哪个字段**。
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  try {
  // 实测：助手曾只看到"空内容"——因为读取器把非文本消息丢掉了（修在 nt_decrypt.py）。
  // 这里钉住工具侧的取正文顺序：非文本用 parsedContent，不要让原始 XML 进模型上下文。
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => ([
    { createTime: 1758000000, isSend: false, senderUsername: '甲', localType: 47,
      parsedContent: '[表情]', content: '<msg><emoji md5="dd6f13ec" cdnurl="http://x"/></msg>' },
    { createTime: 1758000060, isSend: false, senderUsername: '甲', localType: 10000,
      parsedContent: '"甲" 撤回了一条消息', content: '' },
  ])

  const out = await run('get_messages', { contact: '甲' })

  assert.match(out, /\[表情\]/)
  assert.match(out, /撤回了一条消息/)
  assert.doesNotMatch(out, /emoji/, '原始 XML 不该进上下文')
  assert.doesNotMatch(out, /cdnurl/)
  } finally { ;(configService as any).get = realGet }
})

test('get_messages：文本消息仍然用原文（parsedContent 被截断过）', async () => {
  const realGet2 = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet2(k))
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => ([
    { createTime: 1758000000, isSend: false, senderUsername: '甲', localType: 1,
      content: '一段完整的文本', parsedContent: '一段完整的文本' },
  ])
  try {
    assert.match(await run('get_messages', { contact: '甲' }), /一段完整的文本/)
  } finally { ;(configService as any).get = realGet2 }
})

// ------------------------------------------------- 脚本类工具（走 pythonBridge）

const bridge = await import('../src/services/pythonBridge.js')

/** 装上假 runner，返回它收到的调用，便于断言参数 */
function stubScript(stdout: string, code = 0, stderr = '') {
  // `stdin` 也要记：有一类工具把**用户数据**走标准输入送进脚本（而不是 argv 或 env），
  // 而"送进去的到底是原文还是遮罩过的"正是要断言的东西。
  const calls: { script: string; args: string[]; env?: Record<string, string>; stdin?: string }[] = []
  bridge.setScriptRunner(async (script: string, args: string[], options: any) => {
    calls.push({ script, args, env: options?.env, stdin: options?.stdin })
    return { stdout, stderr, code }
  })
  return calls
}

test('search_knowledge：语义兜底四态分开（未配置/执行失败/0 命中/命中），只有配置密钥才发查询', async () => {
  const realGet = configService.get.bind(configService)
  const setKey = (v?: string) => {
    ;(configService as any).get = (k: string) => (k === 'dashscopeApiKey' ? v : realGet(k))
  }
  try {
    // 本地概念页命中：不应再调语义服务
    setKey('synthetic')
    const localCalls = stubScript(JSON.stringify({ success: true, results: [] }))
    const localHit = await run('search_knowledge', { keyword: '夹具一' })
    assert.match(localHit, /夹具一/)
    assert.equal(localCalls.length, 0, '本地命中不该再发起语义检索')

    // 未配置密钥：不发查询；明确说"没查"，不能说"也没找到"
    setKey(undefined)
    const noKeyCalls = stubScript(JSON.stringify({ success: true, results: [] }))
    const noKey = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' })
    assert.equal(noKeyCalls.length, 0, '未配置密钥不得隐式调用语义服务')
    assert.match(noKey, /未配置语义服务/); assert.match(noKey, /没有检索语义索引/)
    assert.doesNotMatch(noKey, /语义索引里也没找到|0 命中/, '没查过不能说成查了没命中')

    // 已配置 + 语义成功但 0 命中
    setKey('synthetic')
    const zeroCalls = stubScript(JSON.stringify({ success: true, results: [] }))
    const zero = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' })
    assert.equal(zeroCalls.length, 1)
    assert.ok(zeroCalls[0].script.endsWith('semantic_search.py'))
    assert.match(zero, /语义检索已执行，0 命中/)
    assert.doesNotMatch(zero, /执行失败|返回失败|未配置/)

    // 已配置 + 脚本执行失败（无 JSON）→ 执行失败，不能当 0 命中
    const errCalls = stubScript('', 1, 'Connection refused')
    const errored = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' })
    assert.equal(errCalls.length, 1)
    assert.match(errored, /语义检索执行失败/); assert.match(errored, /不能据此说知识库里没有/)
    assert.doesNotMatch(errored, /0 命中/)

    // 已配置 + 脚本按信封返回 success:false（runPythonJson 归为 ok:false）→ 执行失败
    const badCalls = stubScript(JSON.stringify({ success: false, error: 'embedding quota exceeded' }))
    const failed = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' })
    assert.equal(badCalls.length, 1)
    assert.match(failed, /语义检索执行失败/); assert.match(failed, /embedding quota exceeded/)
    assert.match(failed, /不能据此说知识库里没有/)
    assert.doesNotMatch(failed, /0 命中/)

    // 已配置 + 正命中：标题/日期可见；密钥走 env 不进 argv
    const hitCalls = stubScript(JSON.stringify({ success: true, results: [{ title: '海洋生态文章', date: '2026-01-02' }] }))
    const found = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' })
    assert.equal(hitCalls.length, 1)
    assert.match(found, /找到 1 篇/); assert.match(found, /海洋生态文章/)
    assert.doesNotMatch(found, /没收录/)
    assert.equal(hitCalls[0].env?.DASHSCOPE_API_KEY, 'synthetic', '密钥应走 env')
    assert.equal(hitCalls[0].args.includes('synthetic'), false, '密钥不得进 argv')

    // WF27-14：MCP 外部调用，本地概念页没命中 + 配了密钥 → 不传 confirm:true 时**不发起**语义兜底
    const mcpGate = { ...ctx('mcp'), requiresConfirm: true }
    const gatedCalls = stubScript(JSON.stringify({ success: true, results: [] }))
    const gated = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy' }, mcpGate)
    assert.equal(gatedCalls.length, 0, 'MCP 未确认时不得发起语义兜底（零出境）')
    assert.match(gated, /语义索引未查询（需要确认）/)
    assert.match(gated, /confirm: true/)
    assert.match(gated, /dashscope/)
    assert.match(gated, /未查询不等于“也没有”/)
    assert.doesNotMatch(gated, /语义检索已执行|0 命中|执行失败/)

    // 显式 confirm:true 才发起（与其它云端工具同一套纪律）
    const confirmedCalls = stubScript(JSON.stringify({ success: true, results: [] }))
    const confirmed = await run('search_knowledge', { keyword: '绝不存在的概念xyzzy', confirm: true }, mcpGate)
    assert.equal(confirmedCalls.length, 1)
    assert.match(confirmed, /语义检索已执行，0 命中/)
  } finally {
    ;(configService as any).get = realGet
    setScriptRunner(null)
  }
})

test('search_chats：把命中会话与消息渲染出来，并带上查询词', async () => {
  // 这个文件默认跑在 strict 下（正文会被遮罩），而这条测的是渲染本身
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  stubScript(JSON.stringify({
    success: true, terms: ['部署', '上线'],
    ranked: [{ id: 1, kind: '群聊', label: '群A', messages: 12, lastDaysAgo: 2, hits: { 部署: 3 } },
             { id: 2, kind: '单聊', label: '甲', messages: 5, lastDaysAgo: 9, hits: { 上线: 1 } }],
    messages: { '1': [{ time: 1758000000, text: '部署脚本我改好了' }] },
  }))
  try {
    const out = await run('search_chats', { question: '上次说的部署方案' })
    assert.match(out, /命中 2 个会话/)
    assert.match(out, /部署、上线/)
    assert.match(out, /群A/)
    assert.match(out, /部署脚本我改好了/)
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('search_chats：严格模式下对话正文不许出现在结果里', async () => {
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  stubScript(JSON.stringify({
    success: true, terms: ['部署'],
    ranked: [{ id: 1, kind: '群聊', label: '群A', messages: 3, lastDaysAgo: 1, hits: { 部署: 1 } }],
    messages: { '1': [{ time: 1758000000, text: '这是第三方聊天正文' }] },
  }))
  try {
    const out = await run('search_chats', { question: '部署' })
    assert.doesNotMatch(out, /这是第三方聊天正文/, '严格模式下正文不许出现——与 get_messages 同一条纪律')
    assert.match(out, /已按严格模式屏蔽/)
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('search_chats：一个都没命中时说实话，而不是回空', async () => {
  stubScript(JSON.stringify({ success: true, terms: ['xyz'], ranked: [], messages: {} }))
  try {
    assert.match(await run('search_chats', { question: 'xyz' }), /没有会话字面命中/)
  } finally { bridge.setScriptRunner(null) }
})

test('search_chats：脚本失败时给出分类过的原因', async () => {
  stubScript('', 2, '缺少 TypeSafe key')
  try {
    const out = await run('search_chats', { question: '部署' })
    assert.match(out, /会话检索失败/)
    assert.match(out, /退出码 2/)
  } finally { bridge.setScriptRunner(null) }
})

test('search_chats：脚本参数带上 --yes 与 --json（前者是它自己的出网闸门）', async () => {
  const calls = stubScript(JSON.stringify({ success: true, terms: [], ranked: [], messages: {} }))
  try {
    await run('search_chats', { question: '部署', per_card: 4 })
    assert.deepEqual(calls[0].args.slice(0, 5), ['ask', '部署', '--yes', '--json', '--per-card'])
    assert.equal(calls[0].args[5], '4')
  } finally { bridge.setScriptRunner(null) }
})

test('who_owes_reply：列出谁在等、等了多久、概率多少', async () => {
  stubScript(JSON.stringify({
    success: true, excluded_service: 2,
    debts: [{ name: '甲', days: 3.5, waiting: 0.82, urgencyScore: 2, kind: '单聊' },
            { name: '群B', days: 1.2, waiting: 0.61, urgencyScore: null, kind: '群聊' }],
  }))
  try {
    const out = await run('who_owes_reply', {})
    assert.match(out, /在等你回话的 2 个会话/)
    assert.match(out, /甲（等了 3.5 天 · 概率 0.82 · 紧急度 2 · 单聊）/)
    assert.match(out, /群B（等了 1.2 天 · 概率 0.61 · 群聊）/, '没有紧急度时不该写成 null')
    assert.match(out, /只报谁在等/)
  } finally { bridge.setScriptRunner(null) }
})

test('who_owes_reply：没人欠账时说实话', async () => {
  stubScript(JSON.stringify({ success: true, debts: [] }))
  try {
    assert.match(await run('who_owes_reply', { days: 7 }), /最近 7 天没有明显在等你回话/)
  } finally { bridge.setScriptRunner(null) }
})

// ------------------------------------------------- 语义检索与导出

/** `semantic_search.py search` 在自己那一侧的返回：一个带范围的对象（不是裸数组）。 */
function semanticPayload(rows: any[], line = 'wiki', extra: Record<string, unknown> = {}): string {
  const label = line === 'all' ? '两条线' : (line === 'chat' ? '聊天线' : '文章线')
  return JSON.stringify({ success: true, line, lineLabel: label, results: rows, ...extra })
}

test('search_semantic：查询词走环境变量，不进 argv', async () => {
  // 仓库写进测试的隐私纪律：用户输入继承环境变量而不是进程参数（ps 里看不到正文）
  const calls = stubScript(semanticPayload([{ title: '某篇文章', source: 'x.md', score: 0.9, text: '片段' }]))
  try {
    await run('search_semantic', { query: '和钱有关的讨论' })
    assert.equal(calls[0].env?.WEFLOW_SEARCH_QUERY, '和钱有关的讨论', '查询词必须在环境变量里')
    assert.equal(calls[0].args.includes('和钱有关的讨论'), false, '查询词不许出现在 argv')
    // 不传 line 时按文章线搜（两条线分开之后，默认只看一条）
    assert.deepEqual(calls[0].args, ['search', '--top-k', '8', '--line', 'wiki'])
  } finally { bridge.setScriptRunner(null) }
})

test('search_semantic：结果渲染成标题+分数+片段，并写明搜的是哪条线', async () => {
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  stubScript(semanticPayload([
    { title: '部署方案', source: 'a.md', score: 0.87, text: '先灰度再全量' },
    { title: '预算讨论', source: 'b.md', score: 0.71, text: '成本核算' },
  ]))
  try {
    const out = await run('search_semantic', { query: '上线' })
    assert.match(out, /前 2 条/)
    assert.match(out, /部署方案（0\.87）/)
    assert.match(out, /先灰度再全量/)
    // **范围要写在结果里**：不说的话，"这条线里没有"会被读成"整个知识库里没有"
    assert.match(out, /范围：文章线/, `输出该说明范围：${out.slice(0, 60)}`)
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('search_semantic：要聊天线时才给 --line chat', async () => {
  const calls = stubScript(semanticPayload([], 'chat'))
  try {
    await run('search_semantic', { query: '排期', line: 'chat' })
    assert.ok(calls[0].args.includes('chat'), `该把 chat 透到脚本：${calls[0].args.join(' ')}`)
  } finally { bridge.setScriptRunner(null) }
})

test('search_semantic：严格模式下片段被遮罩', async () => {
  // 出厂默认已改为 balanced，测 strict 行为必须显式设（不再依赖默认值）
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  stubScript(semanticPayload([{ title: 't', score: 0.5, text: '第三方正文内容' }]))
  try {
    const out = await run('search_semantic', { query: 'x' })
    assert.doesNotMatch(out, /第三方正文内容/)
  } finally { bridge.setScriptRunner(null); (configService as any).get = realGet }
})

test('search_semantic：默认不带 --with-text（正文是"用户要了才给"）', async () => {
  const calls = stubScript(semanticPayload([{ title: 't', score: 0.5, text: '片段' }]))
  try {
    await run('search_semantic', { query: 'x' })
    assert.equal(calls[0].args.includes('--with-text'), false, '没人要正文时不该带上它')
    await run('search_semantic', { query: 'x', with_text: false })
    assert.equal(calls[1].args.includes('--with-text'), false, '显式 false 也不该带')
  } finally { bridge.setScriptRunner(null) }
})

test('search_semantic：with_text:true 时转发 --with-text 1500，并把正文渲染出来', async () => {
  // 夹具默认是严格遮罩（正文会被遮掉），这条测的是"正文有没有被带出来"，所以显式切到 balanced
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  const calls = stubScript(semanticPayload([
    { title: '某篇论文', score: 0.91, text: '摘要片段', fullText: '## 导读\n卫星 AOD 反演是重要技术路径。\n研究结论：R² 达 0.87。' },
  ]))
  try {
    const out = await run('search_semantic', { query: '遥感估算 PM2.5', with_text: true })
    assert.ok(calls[0].args.includes('--with-text'), `该转发 --with-text：${calls[0].args.join(' ')}`)
    assert.equal(calls[0].args[calls[0].args.indexOf('--with-text') + 1], '1500')
    assert.match(out, /每条带正文/, '输出要写明这一趟带的是正文')
    assert.match(out, /卫星 AOD 反演是重要技术路径/, '正文要在输出里')
    assert.match(out, /R² 达 0\.87/)
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('search_semantic：with_text 下正文同样过遮罩（它也是进模型的东西）', async () => {
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  stubScript(semanticPayload([
    { title: 't', score: 0.5, text: '片段', fullText: '第三方正文内容' },
  ]))
  try {
    const out = await run('search_semantic', { query: 'x', with_text: true })
    assert.doesNotMatch(out, /第三方正文内容/)
  } finally { bridge.setScriptRunner(null); (configService as any).get = realGet }
})

test('search_semantic：with_text 但脚本没给 fullText 时退回片段（不许给空的）', async () => {
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  stubScript(semanticPayload([{ title: 't', score: 0.5, text: '只有片段' }]))
  try {
    const out = await run('search_semantic', { query: 'x', with_text: true })
    assert.match(out, /只有片段/, '没有正文时至少给片段，不要留空')
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('search_semantic：没结果与失败是两句不同的话', async () => {
  stubScript(semanticPayload([], 'wiki', { note: '索引里一条文章线的记录都没有' }))
  try {
    const out = await run('search_semantic', { query: 'x' })
    assert.match(out, /没有结果/)
    assert.match(out, /索引里一条文章线的记录都没有/, '脚本给的 note（为什么是空的）要带出来')
    assert.match(out, /line: 'all'/, '要说清怎么放宽范围')
  } finally { bridge.setScriptRunner(null) }

  stubScript('', 3, '缺少 dashscopeApiKey')
  try {
    const out = await run('search_semantic', { query: 'x' })
    assert.match(out, /语义检索失败/)
    assert.match(out, /search-index/, '失败时要提示可能还没建索引')
  } finally { bridge.setScriptRunner(null) }
})

test('search_semantic：脚本换了输出形状时必须响，不许降级成"没有结果"', async () => {
  // 旧形状是**裸数组**。`Array.isArray(data) ? data : []` 那写法会把它变成"没有结果"——
  // 而"读不到"和"搜不到"在聊天里长得一模一样，这正是这个仓库一直在防的静默失败。
  stubScript(JSON.stringify([{ title: '旧形状', score: 0.9, text: 'x' }]))
  try {
    const out = await run('search_semantic', { query: 'x' })
    assert.doesNotMatch(out, /没有结果/, `旧形状不许被当成空结果：${out}`)
    assert.match(out, /看不懂的形状/)
  } finally { bridge.setScriptRunner(null) }

  // 脚本自己报的错（`{"error": ...}`）要原样说出来，别混进"形状看不懂"
  stubScript(JSON.stringify({ error: 'missing search query' }))
  try {
    const out = await run('search_semantic', { query: 'x' })
    assert.match(out, /没跑成/)
    assert.match(out, /missing search query/)
  } finally { bridge.setScriptRunner(null) }
})

test('export_chat：导出到 output/exports/ 下的新目录，并报出条数', async () => {
  const exportRoot = join(HOME, 'exports-tmp')
  mkdirSync(exportRoot, { recursive: true })
  process.env.WEFLOW_ASSISTANT_EXPORT_ROOT = exportRoot

  const calls: any[] = []
  const realExport = exportService.exportHtml.bind(exportService)
  ;(exportService as any).exportHtml = async (talker: string, outDir: string, limit: number) => {
    calls.push({ talker, outDir, limit })
    return { success: true, path: outDir, count: 42 }
  }
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  try {
    const out = await run('export_chat', { contact: '甲', limit: 100 })
    assert.match(out, /已导出 42 条/)
    // **自定义导出根时只报目录名**：原来这条断言钉的是 `output/exports/甲-…`，而那时写的
    // 是导出根被改过的情况——于是它把"报错位置"这个 bug 一起钉住了（测试照着代码写、
    // 不是照着意图写）。默认根那条在下面另一个用例里。
    assert.match(out, /甲-\d{12}\//, '带时间戳的目录名')
    assert.doesNotMatch(out, /output\/exports\//, '自定义根时不该假称在 output/exports 下')
    assert.doesNotMatch(out, new RegExp(HOME.split(sep).pop() as string), '不报本机路径')
    assert.equal(calls[0].talker, 'wxid_a', '显示名要先解析成会话 id')
    assert.equal(calls[0].limit, 100)
    const normalized = calls[0].outDir.split(String.fromCharCode(92)).join('/')
    assert.match(normalized, /(^|\/)甲-\d{12}(-\d+)?$/, '目录是导出根下的新目录（不依赖根目录名）')
  } finally {
    ;(exportService as any).exportHtml = realExport
  }
})

test('export_chat：目录已存在时往后加序号，绝不覆盖', async () => {
  const exportRoot = join(HOME, 'exports-tmp')
  mkdirSync(exportRoot, { recursive: true })
  process.env.WEFLOW_ASSISTANT_EXPORT_ROOT = exportRoot

  const dirs: string[] = []
  const realExport = exportService.exportHtml.bind(exportService)
  ;(exportService as any).exportHtml = async (_t: string, outDir: string) => {
    dirs.push(outDir)
    // 模拟"这一秒里已经导过一次"：把目录真实建出来，逼下一次换名字
    mkdirSync(outDir, { recursive: true })
    return { success: true, path: outDir, count: 1 }
  }
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  try {
    await run('export_chat', { contact: '甲' })
    await run('export_chat', { contact: '甲' })
    assert.notEqual(dirs[0], dirs[1], '同一秒内两次导出必须落进不同目录')
    assert.match(dirs[1], /-2$/, '撞了就加序号')
  } finally {
    ;(exportService as any).exportHtml = realExport
  }
})

test('export_chat：导出失败时如实说，且不带出奇怪的东西', async () => {
  const realExport = exportService.exportHtml.bind(exportService)
  ;(exportService as any).exportHtml = async () => ({ success: false, error: '缺少 NT 密钥' })
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  try {
    assert.match(await run('export_chat', { contact: '甲' }), /导出失败: 缺少 NT 密钥/)
  } finally {
    ;(exportService as any).exportHtml = realExport
  }
})

test('export_chat：缺联系人时不写任何文件', async () => {
  assert.equal(await run('export_chat', {}), '(缺少 contact 参数)')
})

// ------------------------------------------------- 给已有工具补的参数

test('get_sns users：谁常发朋友圈（本地聚合，不加新出境）', async () => {
  svc.getSnsTimeline = async () => ({
    success: true,
    timeline: [
      { create_time: 1758000000, nickname: '甲', content: 'a' },
      { create_time: 1758000060, nickname: '甲', content: 'b' },
      { create_time: 1758000120, nickname: '乙', content: 'c' },
    ],
  })
  const out = await run('get_sns', { mode: 'users' })
  assert.match(out, /甲：2 条/)
  assert.match(out, /乙：1 条/)
  assert.ok(out.indexOf('甲') < out.indexOf('乙'), '发得多的排前面')
})

test('export_chat：格式白名单，认不出来就报参数错误（不猜）', async () => {
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  const out = await run('export_chat', { contact: '甲', format: 'pdf' })
  assert.match(out, /参数错误: format 只能是 html\/txt\/json\/excel/)
})

test('export_chat：txt 走 txt 那条导出，并在回话里说明格式', async () => {
  const used: string[] = []
  const realTxt = exportService.exportTxt.bind(exportService)
  const realHtml = exportService.exportHtml.bind(exportService)
  ;(exportService as any).exportTxt = async (_t: string, outDir: string) => {
    used.push('txt')
    mkdirSync(outDir, { recursive: true })
    return { success: true, path: outDir, count: 7 }
  }
  ;(exportService as any).exportHtml = async (_t: string, outDir: string) => {
    used.push('html')
    return { success: true, path: outDir, count: 7 }
  }
  const exportRoot = join(HOME, 'exports-tmp2')
  mkdirSync(exportRoot, { recursive: true })
  process.env.WEFLOW_ASSISTANT_EXPORT_ROOT = exportRoot
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  try {
    const out = await run('export_chat', { contact: '甲', format: 'txt' })
    assert.deepEqual(used, ['txt'], '选了 txt 就不该走 html')
    assert.match(out, /已导出 7 条/)
    assert.match(out, /（txt）/, '回话里要说清导的是什么格式')
  } finally {
    ;(exportService as any).exportTxt = realTxt
    ;(exportService as any).exportHtml = realHtml
  }
})

test('search_favorites：不给关键词就列最近的收藏', async () => {
  const asked: any[] = []
  svc.getFavorites = async (opts: any) => {
    asked.push(opts)
    return { success: true, total: 12, favorites: [{ title: '最近的收藏', source_name: '某号' }] }
  }
  const out = await run('search_favorites', {})
  assert.match(out, /最近的收藏/)
  assert.equal(asked[0].keyword, undefined, '空关键词不该往下传')
  assert.ok(asked[0].limit >= 15, '列最近时给的条数比搜索时多')
})

test('search_favorites：收藏为空与搜不到是两句不同的话', async () => {
  svc.getFavorites = async () => ({ success: true, total: 0, favorites: [] })
  assert.match(await run('search_favorites', {}), /收藏是空的，或收藏库/)
  assert.match(await run('search_favorites', { keyword: '不存在' }), /收藏中未搜到「不存在」/)
})


// ---------------------------------------------------------------- look_at_image

/** 一个能解析出联系人的会话表 */
function stubOneSession(): void {
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
}

const IMAGE_OK = JSON.stringify({ success: true, b64: 'AAAA', mime: 'image/jpeg', width: 240, height: 120 })

/** 这个文件默认跑在 strict 下（图片不许出境），这几条要测的是取图那一段 */
async function withBalanced<T>(body: () => Promise<T>): Promise<T> {
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  try { return await body() } finally { ;(configService as any).get = realGet }
}

test('look_at_image：取到图时把它挂进 ctx，并在正文里说明尺寸', async () => {
  stubOneSession()
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  try {
    const calls = stubScript(IMAGE_OK)
    const c = ctx()
    const out = await run('look_at_image', { contact: '甲', image: '1234' }, c)

    assert.match(out, /已附上图片 #1234/)
    assert.match(out, /240×120/)
    assert.equal(c.pendingImages!.length, 1)
    assert.equal(c.pendingImages![0].b64, 'AAAA')
    assert.equal(c.pendingImages![0].localId, 1234)
    // talker 要解析成 username，local_id 要原样传下去
    assert.deepEqual(calls[0].args, ['--talker', 'wxid_a', '--local-id', '1234', '--json'])
    assert.match(calls[0].script, /read_image\.py$/)
  } finally {
    ;(configService as any).get = realGet
  }
})

test('look_at_image：strict 模式下拒绝，而且一个脚本都不调', async () => {
  // 关键不是"拒绝"，是**根本不去取**：取了就有一份解密后的图片落在磁盘上，
  // 而 strict 的承诺是这些内容不出本机。
  stubOneSession()
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  try {
    const calls = stubScript(IMAGE_OK)
    const c = ctx()
    const out = await run('look_at_image', { contact: '甲', image: '1234' }, c)

    assert.match(out, /strict/)
    assert.match(out, /balanced/, '要告诉用户怎么才能用')
    assert.equal(calls.length, 0, 'strict 下不该调用取图脚本')
    assert.equal(c.pendingImages, undefined)
  } finally {
    ;(configService as any).get = realGet
  }
})

test('look_at_image：编号不是数字时给可读的说法，也不调脚本', async () => {
  stubOneSession()
  const calls = stubScript(IMAGE_OK)
  const out = await run('look_at_image', { contact: '甲', image: '第三张' })
  assert.match(out, /\[图片 #N\] 的编号/)
  assert.equal(calls.length, 0)
})

test('look_at_image：缺参数直接说不缺哪一半', async () => {
  // D-128 之后 contact 不再是必填（#信N 那条路不需要它），所以缺的只可能是 image；
  // 看聊天记录那条路单独要求 contact。
  assert.equal(await run('look_at_image', { contact: '甲' }), '(缺少 image 参数)')
  assert.equal(await run('look_at_image', { image: '1' }), '(缺少 contact 参数：看聊天记录里的图要说明在哪个会话)')
})

test('look_at_image：本机没有这张图的副本时说明白，不当成"看过了"', async () => {
  stubOneSession()
  const c = ctx()
  stubScript(JSON.stringify({ success: true, reason: '本机没有这张图的副本' }))
  const out = await withBalanced(() => run('look_at_image', { contact: '甲', image: '99' }, c))

  assert.match(out, /没取到 #99/)
  assert.match(out, /本机没有这张图的副本/)
  assert.equal(c.pendingImages, undefined)
})

test('look_at_image：一轮里看两张封顶（图片按体积算钱，也按体积算隐私）', async () => {
  stubOneSession()
  const c = ctx()
  stubScript(IMAGE_OK)
  await withBalanced(async () => {
    assert.match(await run('look_at_image', { contact: '甲', image: '1' }, c), /已附上/)
    assert.match(await run('look_at_image', { contact: '甲', image: '2' }, c), /已附上/)
    const third = await run('look_at_image', { contact: '甲', image: '3' }, c)
    assert.match(third, /已经看过 2 张图/)
  })

  assert.equal(c.pendingImages!.length, 2, '第三张不该进上下文')
})

test('look_at_image：脚本失败时带上原因，不假装看到了', async () => {
  stubOneSession()
  const c = ctx()
  stubScript('', 2, '缺少 PyCryptodome')
  const out = await withBalanced(() => run('look_at_image', { contact: '甲', image: '5' }, c))

  assert.match(out, /取图失败/)
  assert.match(out, /退出码 2/)
  assert.equal(c.pendingImages, undefined)
})

test('get_messages 有时间窗时走范围读，并把窗口说清楚', async () => {
  // 这条盯的是"上周三他说了什么"以前够不着的那件事：只按条数取，久远的日子取不到。
  const calls: any[] = []
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.getMessages = async () => { calls.push({ kind: 'recent' }); return [] }
  svc.getMessagesInRange = async (talker: string, limit: number, from?: number, to?: number) => {
    calls.push({ kind: 'range', talker, limit, from, to })
    return [{ createTime: 1758000000, isSend: false, senderUsername: '甲', content: '那天的消息' }]
  }
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  try {
    const out = await run('get_messages', { contact: '甲', since: '2026-09-16', limit: 20 })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].kind, 'range', '给了时间窗就该走范围读，不是取最近 N 条')
    assert.ok(calls[0].from > 0 && calls[0].to === undefined)
    assert.match(out, /共 1 条/, '要把窗口和条数说清楚')
    assert.match(out, /那天的消息/)

    // 不给时间窗：一个字节都不变，仍走原来的最近 N 条
    calls.length = 0
    await run('get_messages', { contact: '甲' })
    assert.deepEqual(calls, [{ kind: 'recent' }])
  } finally {
    ;(configService as any).get = realGet
    delete (svc as any).getMessagesInRange
  }
})

test('get_messages 看不懂的时间写成一句可读的参数错误，而不是猜一个窗口', async () => {
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  const out = await run('get_messages', { contact: '甲', since: '上周三' })
  assert.match(out, /时间看不懂/)
  assert.match(out, /30m \/ 12h \/ 3d \/ 2w/, '要告诉它该怎么写（含帮助里举例的 30m）')
})

// ------------------------------------------------- 名字不在最近会话里时查通讯录

test('名字不在会话列表里，但通讯录里有：照样读得到（旧行为是当成一个不存在的 talker）', async () => {
  // 会话列表只取最近 300 个，通讯录是完整的。名字落在 300 之外的人（很久没聊、或对话很多
  // 的人）旧行为会被原样当成 talker → 下游读到空 → 助手说"没找到消息"，而他其实在通讯录里。
  const asked: string[] = []
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  svc.listContacts = async (keyword: string) => {
    asked.push(keyword)
    return [{ username: 'wxid_old', displayName: '老同学', remark: '老王', nickname: '小虎', alias: 'huzi' }]
  }
  svc.getMessages = async (talker: string) => {
    asked.push(`read:${talker}`)
    return talker === 'wxid_old'
      ? [{ createTime: 1758000000, isSend: false, senderUsername: '老同学', content: '好久不见' }]
      : []
  }
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  try {
    assert.match(await run('get_messages', { contact: '老王' }), /好久不见/, '备注名应当能找到人')
    assert.match(await run('get_messages', { contact: '小虎' }), /好久不见/, '昵称也认')
    assert.match(await run('get_messages', { contact: 'huzi' }), /好久不见/, '别名也认')
    assert.ok(asked.includes('read:wxid_old'), '要拿通讯录里的 username 去读，而不是原样用查询词')
  } finally {
    ;(configService as any).get = realGet
  }
})

test('通讯录里匹配到多个：不猜，照旧说没找到', async () => {
  svc.listSessions = async () => ([])
  svc.listContacts = async () => ([
    { username: 'wxid_1', displayName: '小王', remark: '王工' },
    { username: 'wxid_2', displayName: '小王', remark: '王老师' },
  ])
  // 桩要**按 talker 区分**：对谁都说"有消息"的话，这条测的就不是"有没有猜"了
  // （评测那边踩过一模一样的坑）。
  svc.getMessages = async (talker: string) => (
    talker === 'wxid_1' || talker === 'wxid_2'
      ? [{ createTime: 1758000000, isSend: false, content: '内容' }]
      : [])
  const out = await run('get_messages', { contact: '小王' })
  assert.match(out, /没找到/, '有歧义就不许挑一个——宁可让它说不出话，也不能读错人的聊天')
})

// ------------------------------------------------- 阅读统计（公众号推送 vs 日报处理）

test('get_reading_stats 列出推送最多的号，并把参数传给脚本', async () => {
  const calls = stubScript(JSON.stringify({
    success: true,
    period: { start: '2026-09-17', end: '2026-09-23', days: 7 },
    sources: [
      { name: '甲号', pushed: 248, processed: 12 },
      { name: '乙号', pushed: 156, processed: 30 },
      { name: '丙号', pushed: 9, processed: 0 },
    ],
  }))
  const out = await run('get_reading_stats', { days: 7 })

  assert.match(out, /3 个公众号有推送/)
  assert.match(out, /发得最多：甲号\(248\)、乙号\(156\)、丙号\(9\)/)
  assert.match(out, /日报处理得最多：乙号\(30\)、甲号\(12\)/, '按处理数排序，0 的不列')
  assert.deepEqual(calls[0].args, ['--days', '7', '--json'])
  assert.match(calls[0].script, /daily_stats\.py$/)
})

test('日报没在跑时直说"没在跑"，而不是让用户以为那些号没内容', async () => {
  // 实测就是这么发现的：最近 7 天 processed 全是 0，而 30 天窗口里全是非零——
  // 差别不在号上，在**日报从 09-05 起就没再跑过**。
  stubScript(JSON.stringify({
    success: true, period: { start: '2026-09-17', end: '2026-09-23' },
    sources: [{ name: '甲号', pushed: 248, processed: 0 }],
  }))
  const out = await run('get_reading_stats', { days: 7 })
  assert.match(out, /日报没有任何处理记录/)
  assert.doesNotMatch(out, /日报处理得最多/, '全是 0 就别列"处理得最多"')
  // 那句补充**是可选的**，因为它是从本机 `output/biz-daily` 扫出来的：CI 是干净检出、
  // 没有归档，那时就没有这句。第一条写成了必有的断言，CI 当场红了（这已经是第二次：
  // 上一次是测试依赖了本地装了而 CI 没装的 html2text）。所以这里钉的是**形状**，不是存在。
  assert.match(out, /日报没有任何处理记录(；最近一次有内容的日报是 \d{4}-\d{2}-\d{2}（\d+ 天前）)?$/)
})

test('脚本失败时如实说失败', async () => {
  stubScript('', 2, '需要 sqlcipher3')
  assert.match(await run('get_reading_stats', {}), /读取公众号统计失败/)
})

test('days 越界变成可读的参数错误', async () => {
  assert.equal(await run('get_reading_stats', { days: 999 }), '(参数错误: days 必须是 1-90 的整数)')
})

// ------------------------------------------------- 写工具的"写到了哪"必须是真的

test('export_chat 报的是真的落盘位置：撞名带序号，自定义根不泄露绝对路径', async () => {
  // 实测（真库验收）：第二次导出明明写进了 `…-2`，消息里报的却是基础名——因为路径是**事前拼的**，
  // 不是从 `outDir` 来的。写工具报错位置比不报更糟：用户照着找，找不到。
  const root = mkdtempSync(join(tmpdir(), 'weflow-export-branch-'))
  const realExport = exportService.exportTxt.bind(exportService)
  let calls = 0
  ;(exportService as any).exportTxt = async (_talker: string, outDir: string) => {
    calls += 1
    mkdirSync(outDir, { recursive: true })
    return { success: true, count: 3 }
  }
  process.env.WEFLOW_ASSISTANT_EXPORT_ROOT = root
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  try {
    const first = await run('export_chat', { contact: '甲', format: 'txt' })
    const second = await run('export_chat', { contact: '甲', format: 'txt' })

    assert.equal(calls, 2)
    assert.match(first, /已导出 3 条消息到 /)
    // 临时根的目录名（不含路径分隔符），出现在消息里就说明报了绝对路径
    const rootName = root.split(sep).pop() as string
    assert.doesNotMatch(first, new RegExp(rootName), '不许把绝对路径报进聊天')
    assert.doesNotMatch(first, /^\S*[A-Za-z]:/, '消息里不该出现盘符')

    const nameOf = (text: string) => text.match(/到 ([^（]+)（/)?.[1] ?? ''
    assert.notEqual(nameOf(first), nameOf(second), '第二次撞名了，报的名字就该不一样')
    assert.match(nameOf(second), /-2\/$/, `第二次要报带序号的那个目录：${nameOf(second)}`)
  } finally {
    ;(exportService as any).exportTxt = realExport
    delete process.env.WEFLOW_ASSISTANT_EXPORT_ROOT
    rmSync(root, { recursive: true, force: true })
  }
})

test('export_chat 用默认导出根时，报的是相对路径（照得着，也不泄露本机路径）', async () => {
  // 默认根 = 仓库的 output/exports。这条把上一条缺的那半补上：**默认情况下**消息里应当是
  // `output/exports/<目录名>`，用户照着找得到；而不是绝对路径。
  //
  // 桩**不建目录**：这条断言的是措辞，不该往仓库里落测试垃圾。代价是路径带不带 `-2`
  // 后缀取决于仓库里恰好有没有同名目录，所以正则两可——这正好也是被测行为。
  const realExport = exportService.exportTxt.bind(exportService)
  ;(exportService as any).exportTxt = async () => ({ success: true, count: 7 })
  delete process.env.WEFLOW_ASSISTANT_EXPORT_ROOT
  svc.listSessions = async () => ([{ displayName: '甲', username: 'wxid_a' }])
  try {
    const out = await run('export_chat', { contact: '甲', format: 'txt' })
    assert.match(out, /已导出 7 条消息到 output\/exports\/甲-\d{12}(-\d+)?\//)
    // 注意：这条断言本身踩过 heredoc——`[\\/]` 经 shell 会变成 `[\/]`，等于只挡正斜杠。
    assert.doesNotMatch(out, /[A-Za-z]:/, '不该出现盘符（正反斜杠都不行）')
  } finally {
    ;(exportService as any).exportTxt = realExport
  }
})

// ------------------------------------------------- 脚本类工具：pythonBridge 就是那个桩点

/**
 * 本文件头部原先写着"`get_todos` 没有便宜的桩点"——**那是错的**。
 * `pythonBridge.setScriptRunner` 是公开的注入点（这个文件里早就在用，见上面的 `stubScript`），
 * 而脚本类工具全部经由 `runPythonJson`；于是 `get_todos` 这个能读用户真实待办的工具，
 * 一行分支都没被执行过。那句注释不改掉的话，下一个人会照着它继续绕开。
 *
 * 夹具照 `scripts/extract_todos.py` 的**真实**返回写（`{task, urgency, deadline, status, id}`），
 * 不是照工具里的兜底链（`t.task || t.content || t.text || t.title`）猜。顺带记一笔：
 * 真库上跑过，两个 status 都返回 `[]` ——"有条目"那一支在本机数据里看不到，只能靠夹具，
 * 所以下面这几条是**唯一**盯过它的地方。
 */

/** `extract_todos.py list --json --meta` 的真实形状 */
function todosMeta(items: any[], extracted = true): string {
  return JSON.stringify({ items, extracted, count: items.length })
}

test('get_todos 空清单时说"没有"，而不是回一个空串', async () => {
  const first = stubScript(todosMeta([]))
  try {
    assert.equal(await run('get_todos', {}), '(没有待办任务)')
    assert.deepEqual(first[0].args, ['list', '--status', 'pending', '--json', '--meta'], '默认查待办')
  } finally { bridge.setScriptRunner(null) }

  const second = stubScript(todosMeta([]))
  try {
    assert.equal(await run('get_todos', { status: 'done' }), '(没有已完成任务)')
    // status 必须真的拼进 argv，否则两个分支只有文案不同、查的东西一样
    assert.deepEqual(second[0].args, ['list', '--status', 'done', '--json', '--meta'], 'status 要传下去')
  } finally { bridge.setScriptRunner(null) }
})

test('get_todos "从没提取过"不能说成"没有待办"——这是两件事', async () => {
  // 真库上就是这么一回事：`~/.weflow-cli/todos.json` 根本不存在，
  // 而提取是**要用户显式跑** `weflow-cli todos extract --yes` 的（照例有确认门）。
  // 把它说成"你没有待办"，用户会以为自己真的没事要做。
  stubScript(todosMeta([], false))
  try {
    const out = await run('get_todos', {})
    assert.doesNotMatch(out, /没有待办任务/, '没提取过 ≠ 没有待办')
    assert.match(out, /还没提取过待办/)
    assert.match(out, /todos extract/, '要告诉用户怎么让它有内容')
  } finally { bridge.setScriptRunner(null) }
})

test('get_todos 兼容老形状：拿到裸数组时退回原来的说法，而不是崩或错报', async () => {
  // `--meta` 是新增开关。万一调用的是没有它的实现（拿到的是裸数组），
  // 不能把 `undefined.items` 当成"没提取过"，也不能抛在 `.items` 上。
  stubScript('[]')
  try {
    assert.equal(await run('get_todos', {}), '(没有待办任务)')
  } finally { bridge.setScriptRunner(null) }
})

test('get_todos 列出条目：带紧急度与截止；"未提及"的截止不摆出来', async () => {
  stubScript(todosMeta([
    { id: 1, task: '交季度报表', urgency: '高', deadline: '本周五', status: 'pending' },
    { id: 2, task: '回老王的邮件', urgency: '中', deadline: '未提及', status: 'pending' },
  ]))
  try {
    const out = await run('get_todos', {})
    assert.match(out, /^待办 2 项:/)
    // 2026-09-29 起每行尾部带 ` [id: N]`：模型要改某一条的状态就得能指到它。
    // 原来的断言只匹配行尾，加了 id 就会失败——这里改成要求 id 在，比原来更强。
    assert.match(out, /· \[高\] 交季度报表 \(截止 本周五\) \[id: 1\]$/m)
    assert.match(out, /· \[中\] 回老王的邮件 \[id: 2\]$/m, '没有截止就别补一个"未提及"')
    assert.doesNotMatch(out, /未提及/)
  } finally { bridge.setScriptRunner(null) }
})

test('get_todos 最多报 15 条，不把整个清单倒出来', async () => {
  const many = Array.from({ length: 20 }, (_, i) =>
    ({ id: i + 1, task: `事项${i + 1}`, urgency: '低', deadline: '未提及', status: 'pending' }))
  stubScript(todosMeta(many))
  try {
    const out = await run('get_todos', {})
    assert.match(out, /^待办 20 项:/, '条数要说全量')
    assert.equal(out.split('\n').filter(l => l.startsWith('· ')).length, 15, '明细只列 15 条')
  } finally { bridge.setScriptRunner(null) }
})

test('get_todos 脚本失败时如实说失败，且 stderr 里的密钥形状东西要打码', async () => {
  // stderr 是要出境的东西。桥接层把三段尾巴拼进消息，工具这边再走一遍脱敏——
  // 少了这一步，脚本的参数回显（例如打印配置）就会把密钥原样送进对话。
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'balanced' : realGet(k))
  const FAKE_KEY = 'sk-' + 'a1b2c3d4e5f6g7h8i9j0'
  stubScript('', 1, `Traceback … reading config ${FAKE_KEY}`)
  try {
    const out = await run('get_todos', {})
    assert.match(out, /^\(待办查询失败:/)
    assert.match(out, /脚本退出码 1/, '失败原因要分类报出来')
    assert.doesNotMatch(out, new RegExp(FAKE_KEY), '密钥形状的东西不许原样出境')
    assert.match(out, /\[密钥\]/)
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('get_todos 脚本没给 JSON（退出码 0）时也算失败，而不是当成空清单', async () => {
  // 这个区分很重要：把"没解析到"当成"没有待办"，用户会以为自己真的没事要做。
  stubScript('Traceback …\n')
  try {
    const out = await run('get_todos', {})
    assert.match(out, /没有给出可解析的 JSON/)
    assert.doesNotMatch(out, /没有待办任务/)
  } finally { bridge.setScriptRunner(null) }
})

// ------------------------------------------------- 起草回复（判断 → 起草 → 排序）

/**
 * 这条路的输入**走 stdin**：TS 侧逐条遮罩后把对话正文交给 `draft_reply.py`。
 * 所以断言必须看 stdin 的内容——这正是上面 `stubScript` 要记 `stdin` 的原因；
 * 只看 argv 的桩会让"送进去的是原文还是遮过的"永远测不到。
 */
const DRAFT_OK = {
  success: true, gate: 'draft', ranked: true,
  judgment: { intent: 'request_action', need: 'action', action: 'give_commitment',
              should_reply: 0.82, risk: 3, money: 0.05, commitment: 0.2 },
  drafts: [{ text: '今天下班前发你', why: '给个具体时间' },
           { text: '我找找，马上', why: '低姿态' }],
}

/** 一个能起草的世界：会话在、消息按"新的在前"给（和真实读取器一致） */
function draftWorld(): void {
  svc.listSessions = async () => ([{ displayName: '老王', username: 'wxid_w' }])
  svc.getMessages = async () => ([
    { createTime: 1758601200, isSend: false, senderUsername: '老王', localType: 3,
      content: '<msg><appmsg><title>Base.csv</title></appmsg></msg>', parsedContent: '[文件] Base.csv' },
    { createTime: 1758600600, isSend: true, senderUsername: '我', localType: 1,
      content: '今天下午', parsedContent: '今天下午' },
    { createTime: 1758600000, isSend: false, senderUsername: '老王', localType: 1,
      content: '那个文件你什么时候发我', parsedContent: '那个文件你什么时候发我' },
  ])
}

// 这条路的隐私模式要钉成 balanced（这个文件默认 strict，会直接拒绝起草）；
// 复用上面 `look_at_image` 那一段的 `withBalanced`，不再写第二份同样的替换。

test('draft_reply：把候选渲染出来，判定里的英文键翻成人话', async () => {
  draftWorld()
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    await withBalanced(async () => {
      const text = await run('draft_reply', { contact: '老王' })
      assert.match(text, /建议这样回（2 条，第一条是判断最合适的）/)
      assert.match(text, /1\. 今天下班前发你/)
      assert.match(text, /2\. 我找找，马上/)
      // 键名不许原样念给用户听（`request_action` 是个英文判据键，不是人话）
      assert.doesNotMatch(text, /request_action|give_commitment/)
      assert.match(text, /对方有事要你办/)
      assert.match(text, /建议给一个做得到的时间或交付/)
      assert.match(text, /风险 3\.0\/9 留神/)
      assert.match(text, /没有发送任何东西/)
      // 候选**不许**以 `(` 起头：那个前缀在本仓库里表示"工具没产出内容"
      assert.doesNotMatch(text, /^\(/)
    })
    assert.equal(calls.length, 1, '只该跑一次脚本')
    assert.deepEqual(calls[0].args, ['--stdin', '--yes', '--json', '--count', '3'])
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：最后一条是我发的时，前提先说出来，再给候选', async () => {
  // 脚本会把这条前提同时放进判断与起草两段提示词（见 draft_reply_test.py 的 LastSpeakerTests），
  // 但**用户也要看见**——否则候选看起来像在回一句根本不存在的话。
  const PREMISE = '注意：**最后一条是我自己发的，对方还没回**。所以这不是"他在等我回"。'
  draftWorld()
  stubScript(JSON.stringify({ ...DRAFT_OK, lastFromMe: true, premise: PREMISE }))
  try {
    await withBalanced(async () => {
      const text = await run('draft_reply', { contact: '老王' })
      assert.match(text, /最后一条是我自己发的/)
      assert.ok(text.indexOf('最后一条是我自己发的') < text.indexOf('建议这样回'),
                '前提要在候选**之前**说——放到后面就等于事后补一句')
    })
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：脚本没说前提时，一个字的"最后一条是我发的"都不许出现', async () => {
  // 这句一旦由工具自己补上，就成了**编出来的前提**——所以它只能来自脚本（那里才有结构化字段）。
  draftWorld()
  stubScript(JSON.stringify(DRAFT_OK))
  try {
    await withBalanced(async () => {
      const text = await run('draft_reply', { contact: '老王' })
      assert.doesNotMatch(text, /最后一条是我自己发的/)
    })
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：最后一条是谁发的**用结构化字段送进脚本**，不靠它去解析那行文本', async () => {
  // 群聊里别人的标签是**人名**（`format_line` 里 senderDisplay 优先），拿「对方」当标记会判错。
  draftWorld()
  svc.getMessages = async () => ([
    { createTime: 1758601200, isSend: true, senderUsername: '我', localType: 1,
      content: '那我明天再问你', parsedContent: '那我明天再问你' },
    { createTime: 1758600600, isSend: false, senderUsername: '老王', localType: 1,
      content: '今天有点忙', parsedContent: '今天有点忙' },
  ])
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    await withBalanced(async () => { await run('draft_reply', { contact: '老王' }) })
    const payload = JSON.parse(calls[0].stdin!)
    assert.equal(payload.lastFromMe, true, '最新一条是我发的')
    // 这个字段说的是 `transcript` 的**最后一行**（= 最新那条），所以顺带钉住顺序没被反过来
    assert.match(payload.lines[payload.lines.length - 1], /\] 我：那我明天再问你$/)
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：给脚本的是按时间正序、带方向标签的对话，非文本消息给类型标签', async () => {
  draftWorld()
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    await withBalanced(async () => { await run('draft_reply', { contact: '老王' }) })
    const payload = JSON.parse(String(calls[0].stdin))
    assert.equal(payload.name, '老王')
    assert.equal(payload.lines.length, 3)
    // 正序：读取器给的是"新的在前"，模型要按时间读。
    // 对方那一侧：**有解析出来的名字才写名字**（这里只有 `senderUsername`，那是 wxid 原列，
    // 不许当标签用），没有就写「对方」。形状与 Python `format_line` 逐字一致
    // （见 transcript-format-contract.test.ts）。
    assert.match(payload.lines[0], /对方：那个文件你什么时候发我/)
    assert.doesNotMatch(payload.lines.join('\n'), /wxid/, '转录里不许出现 wxid')
    assert.match(payload.lines[1], /我：今天下午/)
    assert.match(payload.lines[2], /对方：\[文件\] Base\.csv/)
    assert.doesNotMatch(payload.lines[2], /appmsg/, '非文本消息不许把原始 XML 交出去')
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：strict 下拒绝，而且一个脚本都不调（正文压根不出境）', async () => {
  // 出厂默认已改为 balanced，测 strict 的拒绝行为必须显式设 strict。
  // 拒绝的理由要落在"正文不出境 vs 起草必须出境"这对矛盾上，并给出两条出路。
  const realGet = configService.get.bind(configService)
  ;(configService as any).get = (k: string) => (k === 'assistantPrivacy' ? 'strict' : realGet(k))
  draftWorld()
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    const out = await run('draft_reply', { contact: '老王' })
    assert.equal(calls.length, 0, '拒绝就得是**真的**拒绝：不能先发出去再说不给草稿')
    assert.match(out, /^\(当前隐私模式是 strict/)
    assert.match(out, /assistantPrivacy balanced/)
    assert.match(out, /weflow-cli draft/)
  } finally { bridge.setScriptRunner(null); (configService as any).get = realGet }
})

test('draft_reply：本机推理引擎也不是起草的免死金牌（这条出境的是脚本自己的远程调用）', async () => {
  // 与 `look_at_image` 的关键差别：那张图确实送到本机模型，所以 `isLocalInference()`
  // 在那里是**成立的**旁路；而 `draft_reply.py` 无论 aiEngine 配成什么，都会把正文发给
  // 远端的判断模型与生成模型（`jev_client` 走 HTTP、`_utils.call_deepseek` 写死 DeepSeek）。
  // 于是"用本机引擎"这个理由在这条路上不成立——照抄那个旁路就是一个静默出境的口子。
  draftWorld()
  const realGet = configService.get.bind(configService)
  ;(configService as any).get =
    (k: string) => (k === 'assistantPrivacy' ? 'strict' : k === 'aiEngine' ? 'ollama' : realGet(k))
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    const out = await run('draft_reply', { contact: '老王' })
    assert.equal(calls.length, 0, 'strict 下 ollama 也不许把正文发给远端模型')
    assert.match(out, /^\(当前隐私模式是 strict/)
  } finally {
    bridge.setScriptRunner(null)
    ;(configService as any).get = realGet
  }
})

test('draft_reply：闸门拦下时照原样报风险与建议，不当成失败', async () => {
  // 被拦是**这条最该给的回答**，所以不能以 `(` 起头——那会让主循环判成"没产出内容"。
  draftWorld()
  stubScript(JSON.stringify({
    success: true, gate: 'refused', ranked: false,
    reason: '风险 8/9：已经闹翻或涉及法律资金',
    advice: ['先翻一下更早的聊天记录', '拿不准就先确认'],
    judgment: { intent: 'vent_anger', action: 'check_history', risk: 8, money: 0.05 },
    drafts: [],
  }))
  try {
    const out = await withBalanced(async () => run('draft_reply', { contact: '老王' }))
    assert.match(out, /^不起草。/)
    assert.doesNotMatch(out, /^\(/)
    assert.match(out, /风险 8\/9/)
    assert.match(out, /· 先翻一下更早的聊天记录/)
    assert.match(out, /在发火，想被听见而不是被解决/)
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：脚本跑不通、或没给出候选时，如实说', async () => {
  draftWorld()
  stubScript('', 2, '缺少 TypeSafe key')
  try {
    const failed = await withBalanced(async () => run('draft_reply', { contact: '老王' }))
    assert.match(failed, /^\(起草失败/)
    assert.match(failed, /退出码 2/)
  } finally { bridge.setScriptRunner(null) }

  stubScript(JSON.stringify({ success: true, gate: 'draft', drafts: [] }))
  try {
    const empty = await withBalanced(async () => run('draft_reply', { contact: '老王' }))
    assert.match(empty, /^\(起草没给出候选\)/)
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：缺 contact 与查无此人都要说得出是哪一种', async () => {
  assert.equal(await run('draft_reply', {}), '(缺少 contact 参数)')

  svc.listSessions = async () => ([{ displayName: '老王', username: 'wxid_w' }])
  svc.getMessages = async () => []
  assert.match(await withBalanced(async () => run('draft_reply', { contact: '老王' })), /没找到「老王」的消息/)
})

test('draft_reply：count 越界变成可读的参数错误，不悄悄用默认值', async () => {
  assert.equal(await run('draft_reply', { contact: '老王', count: 9 }),
               '(参数错误: count 必须是 1-5 的整数)')
})

// ------------------------------------------------- 外部机器（MCP）那条路的确认边界

/** MCP 那条路：`requiresConfirm` 置位（见 mcp-server/index.ts 的 MCP_TOOL_CTX） */
const mcpCtx = () => ({ ...ctx('mcp'), requiresConfirm: true })

test('draft_reply：MCP 调用不带 confirm 时**只给预览**，脚本一次都不带 --yes', async () => {
  // 这条是"MCP 有显式权限边界"的**全部**：预览只读本地库、零出境。
  // 与 CLI 的 `--dry-run` / `--yes` 同一套纪律（capabilities.read.draft.confirmationRequired）。
  draftWorld()
  const calls = stubScript(JSON.stringify({
    success: true, dryRun: true, name: '老王', messages: 3, stateChars: 1234, count: 3,
    models: { judge: 'Jev（决策）', draft: 'DeepSeek（生成）' },
    calls: '判断 1 次 + 起草 1 次 + 排序 1 次',
  }))
  try {
    const out = await withBalanced(async () => run('draft_reply', { contact: '老王' }, mcpCtx()))
    assert.match(out, /预览/, '要说清这只是预览')
    assert.match(out, /1234 字符/, '要报出会发多少字符')
    assert.match(out, /Jev（决策）/, '要报出发给哪个模型')
    assert.match(out, /confirm: true/, '要告诉调用方怎么才真起草')
    assert.equal(calls.length, 1)
    assert.ok(calls[0].args.includes('--dry-run'), '预览走 --dry-run')
    assert.equal(calls[0].args.includes('--yes'), false, '**预览不许带 --yes**：带了就真出境了')
    assert.equal(calls[0].stdin, undefined, '预览不该把对话经 stdin 送出去')
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：MCP 调用带 confirm: true 时才真起草（与面板那条路一致）', async () => {
  draftWorld()
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    const out = await withBalanced(async () => run('draft_reply', { contact: '老王', confirm: true }, mcpCtx()))
    assert.match(out, /建议这样回（2 条/, '真起草了就该给候选')
    assert.deepEqual(calls[0].args, ['--stdin', '--yes', '--json', '--count', '3'],
      '确认之后与面板那条路走的是同一条（正文经 stdin、--yes 放行）')
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：面板/微信那条路不受影响 —— 不置 requiresConfirm 时照旧直接起草', async () => {
  // 两条路的边界不同：MCP 客户端是别人家的进程，所以那边默认只给预览；
  // 面板/微信那边的边界是白名单 + 用户在一个只有自己看得见的会话里显式开口问。
  draftWorld()
  const calls = stubScript(JSON.stringify(DRAFT_OK))
  try {
    const out = await withBalanced(async () => run('draft_reply', { contact: '老王' }))
    assert.match(out, /建议这样回（2 条/)
    assert.ok(calls[0].args.includes('--yes'), '面板那条路不需要 confirm，照旧直接起草')
  } finally { bridge.setScriptRunner(null) }
})

test('who_owes_reply：MCP 不带 confirm 时只给预览，脚本走 --dry-run（零出境）', async () => {
  const calls = stubScript(JSON.stringify({
    success: true, dryRun: true, action: 'reply-debt.scan', days: 14,
    conversations: 7, stateChars: 4321, readsLocalChat: true, invokesAI: true,
  }))
  try {
    const out = await run('who_owes_reply', { days: 14 }, mcpCtx())
    assert.match(out, /预览/, '要说清这只是预览')
    assert.match(out, /7 个有动静的会话/, '要报出要判多少个会话')
    assert.match(out, /4321 字符/, '要报出要发多少字符')
    assert.match(out, /confirm: true/)
    assert.deepEqual(calls[0].args, ['--days', '14', '--dry-run', '--json'], '预览必须带 --dry-run')
  } finally { bridge.setScriptRunner(null) }
})

test('who_owes_reply：带了 confirm 才走真调用（参数里不再有 --dry-run）', async () => {
  const calls = stubScript(JSON.stringify({ success: true, debts: [] }))
  try {
    await run('who_owes_reply', { days: 3, confirm: true }, mcpCtx())
    assert.deepEqual(calls[0].args, ['--days', '3', '--json'])
  } finally { bridge.setScriptRunner(null) }
})

test('search_chats：MCP 不带 confirm 时一个脚本都不调（预览是按入参说的）', async () => {
  // 这条的预览不需要读库：它要说清的恰好是最要紧的那件事——发出去的是问题与候选词，
  // **不含消息正文**。所以断言最狠的一条是"脚本一次都没被调用"。
  const calls = stubScript(JSON.stringify({ success: true, ranked: [], messages: {} }))
  try {
    const out = await run('search_chats', { question: '上次说的部署方案' }, mcpCtx())
    assert.match(out, /预览/)
    assert.match(out, /不含消息正文/)
    assert.match(out, /上次说的部署方案/)
    assert.equal(calls.length, 0, '预览阶段不许调脚本（更不许出境）')
  } finally { bridge.setScriptRunner(null) }
})

test('search_chats：带了 confirm 才真调，且照旧带 --yes', async () => {
  const calls = stubScript(JSON.stringify({ success: true, ranked: [], messages: {} }))
  try {
    await run('search_chats', { question: '部署', confirm: true }, mcpCtx())
    assert.equal(calls.length, 1)
    assert.ok(calls[0].args.includes('--yes'), '真调时脚本自己的出境闸门照旧要带')
  } finally { bridge.setScriptRunner(null) }
})

test('search_semantic：MCP 不带 confirm 时一个脚本都不调（这个脚本没有 --dry-run）', async () => {
  const calls = stubScript(JSON.stringify([]))
  try {
    const out = await run('search_semantic', { query: '和钱有关的讨论' }, mcpCtx())
    assert.match(out, /预览/)
    assert.match(out, /阿里云百炼/, '要说清查询词去哪')
    assert.match(out, /重排/, '要说清命中的片段还要再发一次')
    assert.equal(calls.length, 0, '语义检索脚本本身没有 --dry-run，所以预览只能按入参说——那就不许调它')
  } finally { bridge.setScriptRunner(null) }
})

test('draft_reply：判断没调通（降级）时，照样给候选但**必须写明没有判断、闸门没生效**', async () => {
  // Jev 免费期 2026-09-25 结束后的降级路径：只有生成那一步跑。**闸门靠判断结果才存在**，
  // 所以降级必须让人看得见——不然它跟"判断过了"长得一模一样。
  draftWorld()
  stubScript(JSON.stringify({
    success: true, gate: 'draft', judged: false, ranked: false,
    judgeNote: '判断没调通（看上面的 WARN）：可能是 Jev 的免费期已过、key 失效或网络断',
    judgment: null,
    drafts: [{ text: '嗯嗯，知道了', why: '' }, { text: '我看看，回头说', why: '' }],
  }))
  try {
    const out = await withBalanced(async () => run('draft_reply', { contact: '老王' }))
    assert.match(out, /没有判断/, '要说清这次没有判断')
    assert.match(out, /闸门\*\*没生效/, '要说清那道闸门没生效')
    assert.match(out, /1\. 嗯嗯，知道了/, '候选照给')
    assert.match(out, /没有发送任何东西/)
    assert.doesNotMatch(out, /^[(（]/, '不以 `(` 开头——那是"工具没产出内容"的信号')
    assert.doesNotMatch(out, /对方undefined|风险 NaN/, '没有判断时不许去拼一段假的判断摘要')
  } finally { bridge.setScriptRunner(null) }
})

// ------------------ look_at_image 的来信图片分支（D-128） ------------------
//
// `#信N` 与 `#N` 是两个句柄空间：前者读本机已落盘的文件（不走 pythonBridge），后者跑
// read_image.py。这里钉四件事：balanced 下从文件附图且 mime 从魔数来；strict 第一层
// 拒绝（不碰文件）；越界句柄、非图片文件、超限大小都要**说清楚**而不是空回/假成功。

test('look_at_image #信N（D-128）：balanced 从落盘文件附图，mime 由魔数判定', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-inbound-img-'))
  try {
    // 最小 PNG 头 + 几个字节；mime 判定只看文件头，不需要是真图
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const pngPath = join(dir, 'in.png')
    writeFileSync(pngPath, png)

    const realGet = (configService as any).get
    ;(configService as any).get = (k: string) =>
      k === 'assistantPrivacy' ? 'balanced' : realGet(k)
    try {
      const c = { ...ctx(), inboundImages: [{ filePath: pngPath }] }
      const out = await run('look_at_image', { image: '#信1' }, c)
      assert.match(out, /已附上来信图片 #信1/)
      assert.equal(c.pendingImages?.length, 1)
      assert.equal(c.pendingImages![0].mime, 'image/png')
      assert.equal(c.pendingImages![0].b64, png.toString('base64'))
      // 没有 localId：审计里它与聊天记录图片天然可分（ids= 为空）
      assert.equal(c.pendingImages![0].localId, undefined)
    } finally {
      ;(configService as any).get = realGet
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('look_at_image #信N：strict 第一层拒绝，文件都不去读', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-inbound-img-'))
  try {
    const pngPath = join(dir, 'in.png')
    writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    const realGet = (configService as any).get
    ;(configService as any).get = (k: string) =>
      k === 'assistantPrivacy' ? 'strict' : realGet(k)
    try {
      const c = { ...ctx(), inboundImages: [{ filePath: pngPath }] }
      const out = await run('look_at_image', { image: '信1' }, c)
      assert.match(out, /strict/)
      assert.equal(c.pendingImages, undefined, '拒绝就是拒绝，不许半途附图')
    } finally {
      ;(configService as any).get = realGet
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('look_at_image #信N：越界句柄 / 非图片文件 / 超限大小，都要说清楚', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-inbound-img-'))
  try {
    const pngPath = join(dir, 'in.png')
    writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    const junkPath = join(dir, 'not-an-image.bin')
    writeFileSync(junkPath, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))
    const bigPath = join(dir, 'too-big.png')
    writeFileSync(bigPath, Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(4 * 1024 * 1024 + 1, 7),   // 过上限一个字节
    ]))
    const missingPath = join(dir, 'gone.png')

    const realGet = (configService as any).get
    ;(configService as any).get = (k: string) =>
      k === 'assistantPrivacy' ? 'balanced' : realGet(k)
    try {
      const files = [{ filePath: pngPath }, { filePath: junkPath }, { filePath: bigPath }, { filePath: missingPath }]
      const outOfRange = await run('look_at_image', { image: '#信9' },
        { ...ctx(), inboundImages: files })
      assert.match(outOfRange, /没有 #信9/, '越界句柄要说清有几张')

      const notImage = await run('look_at_image', { image: '#信2' },
        { ...ctx(), inboundImages: files })
      assert.match(notImage, /不是 png\/jpeg\/webp/)

      const tooBig = await run('look_at_image', { image: '#信3' },
        { ...ctx(), inboundImages: files })
      assert.match(tooBig, /超过.*上限/, '超限要说明没附、为什么')

      const gone = await run('look_at_image', { image: '#信4' },
        { ...ctx(), inboundImages: files })
      assert.match(gone, /读不到|已不在/)
    } finally {
      ;(configService as any).get = realGet
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- escalate（提权控制分支）

test('escalate 设置/收回会话文件权限，非法 level 如实报错', async () => {
  const c = ctx() as any
  const unlock = await run('escalate', { level: 1 }, c)
  assert.match(unlock, /本会话文件权限已设为/)
  assert.match(unlock, /只读访问工作区外/)
  assert.equal(c._privilege.level, 1, 'level 写进会话状态对象，下一轮生效')

  const revoke = await run('escalate', { level: 0 }, c)
  assert.match(revoke, /已收回工作区外访问/)
  assert.equal(c._privilege.level, 0)

  const bad = await run('escalate', { level: 2 }, c)
  assert.match(bad, /参数错误.*level 只能是 0/, 'L2 白名单不通过本工具开放')
  assert.equal(c._privilege.level, 0, '非法 level 不改状态')
})

// ------------------------------------------------ answer_directly / search_messages / web_search
// / read_file / read_document（补齐此前未被执行的分支，让"all 40 tool branches"成真）
// 2026-12-18：新增 3 个专题工具（list_topics / topic_scan / get_topic），"all 43 tool branches"。

test('answer_directly 记录"不用查"的判断理由，无 reason 也给出出口', async () => {
  const out = await run('answer_directly', { reason: '只是问候' })
  assert.match(out, /已记录判断：这条不需要查本机数据/)
  assert.match(out, /只是问候/)
  assert.match(await run('answer_directly', {}), /请直接基于已有上下文作答/)
})

test('search_messages 缺 query 报错；命中渲染、空命中如实说', async () => {
  assert.equal(await run('search_messages', {}), '(缺少 query 参数)')
  const calls = stubScript(JSON.stringify({
    success: true, scannedTables: 3,
    coverage: { indexed: 740, total: 1000, percent: 74, note: '纯媒体不在索引里' },
    hits: [{ time: 1700000000, displayName: '甲', kind: 'private', text: '部署方案定了' }],
  }))
  const out = await run('search_messages', { query: '部署', limit: 10 })
  assert.match(calls[0].script, /search_messages\.py$/)
  assert.ok(calls[0].args.includes('--query') && calls[0].args.includes('部署'))
  assert.match(out, /命中 1 条/)
  assert.match(out, /部署方案定了/)
  // 覆盖率必须跟着结果一起出去，而且不能把它说成"本次查询的召回率"
  assert.match(out, /索引覆盖 740\/1000 条消息（74%）/)
  assert.match(out, /不是本次查询的召回率/)

  // 零命中带覆盖率：不能只说"没有命中"，要说明没找到 ≠ 不存在
  stubScript(JSON.stringify({
    success: true, hits: [],
    coverage: { indexed: 740, total: 1000, percent: 74, note: '纯媒体不在索引里' },
  }))
  const miss = await run('search_messages', { query: '不存在词' })
  assert.match(miss, /没有命中/)
  assert.match(miss, /索引覆盖 740\/1000/)
  assert.match(miss, /未命中不能证明这件事没有发生/)

  // 覆盖数据缺失（旧脚本/统计失败）：明说"覆盖未知"，不得退化成只有一句"没有命中"
  stubScript(JSON.stringify({ success: true, hits: [] }))
  const unknown = await run('search_messages', { query: '不存在词' })
  assert.match(unknown, /没有命中/)
  assert.match(unknown, /覆盖未知/)
  assert.match(unknown, /未命中不能证明这件事没有发生/)

  // 启用补充索引时，纯媒体/文件已被本地索引覆盖：不能再说"不在索引里"，与 Python 口径一致
  stubScript(JSON.stringify({
    success: true, hits: [],
    coverage: { indexed: 150, total: 1000, percent: 100, note: '已启用补充索引：文本来自微信 FTS，纯媒体/文件来自本地索引' },
  }))
  const supplemented = await run('search_messages', { query: '不存在词' })
  assert.match(supplemented, /索引覆盖 150\/1000/)
  assert.doesNotMatch(supplemented, /不在微信全文索引里/)

  // total 缺失但 percent 在场（旧/畸形 payload）：与 Python 一致走「覆盖未知」
  stubScript(JSON.stringify({
    success: true, hits: [],
    coverage: { indexed: 0, total: null, percent: 100, note: 'x' },
  }))
  assert.match(await run('search_messages', { query: '不存在词' }), /覆盖未知/)

  // 分页（WF27-14）：脚本算好的 truncated 以前被丢掉了——"命中 N 条"会被读成"总共只有 N 条"。
  stubScript(JSON.stringify({
    success: true, truncated: true, scannedTables: 3, scannedRows: 12, elapsedMs: 5,
    coverage: { indexed: 740, total: 1000, percent: 74, note: '纯媒体不在索引里' },
    hits: [
      { time: 1700000000, displayName: '甲', kind: 'private', text: '部署方案定了' },
      { time: 1700000001, displayName: '乙', kind: 'private', text: '部署完成' },
    ],
  }))
  const paged = await run('search_messages', { query: '部署', limit: 2 })
  assert.match(paged, /命中 2 条/)
  assert.match(paged, /只返回前 2 条（limit=2）/)
  assert.match(paged, /可能还有更多命中/)
  // 未达到上限（截断标记为 false 或旧脚本没给）不制造噪声
  stubScript(JSON.stringify({
    success: true, truncated: false, scannedTables: 3, scannedRows: 12, elapsedMs: 5,
    coverage: { indexed: 740, total: 1000, percent: 74 },
    hits: [{ time: 1700000000, displayName: '甲', kind: 'private', text: '部署方案定了' }],
  }))
  assert.doesNotMatch(await run('search_messages', { query: '部署', limit: 10 }), /只返回前/)
})

test('web_search 缺 query 报错；HTTP 非 200 如实说限流；200 渲染结果', async () => {
  assert.match(await run('web_search', {}), /参数错误.*缺少 query/)
  globalThis.fetch = (async () => ({ ok: false, status: 429 })) as any
  assert.match(await run('web_search', { query: '测试' }), /网页搜索失败.*HTTP 429/)
  globalThis.fetch = (async () => ({
    ok: true, status: 200,
    arrayBuffer: async () => Buffer.from(
      '<li class="b_algo"><h2><a href="https://example.com">标题甲</a></h2><p>摘要乙</p></li>'),
  })) as any
  const ok = await run('web_search', { query: '测试' })
  assert.match(ok, /标题甲/)
  assert.match(ok, /https:\/\/example\.com/)
})

test('read_file 缺 path 报错；L0 读工作区内文件、拒安全范围外', async () => {
  assert.match(await run('read_file', {}), /参数错误.*要给 path/)
  const dir = mkdtempSync(join(tmpdir(), 'weflow-readfile-'))
  try {
    writeFileSync(join(dir, 'note.txt'), '工作区内的内容')
    const inside = await run('read_file', { path: 'note.txt' }, { ...ctx(), cwd: dir })
    assert.match(inside, /工作区内的内容/)
    // 安全范围外：L0 拒绝。注意测试 tmpdir 可能被重定向进 PKG_ROOT（Windows 本机），
    // 故不能用临时目录充当"区外"；也不能用 'Z:\…'（Linux 上 isAbsolute=false 会被当相对
    // 路径解析进 cwd）。用一个跨平台都明确不在任何允许根内的路径：Windows 系统目录 / Linux 根目录。
    const outsidePath = process.platform === 'win32'
      ? join(process.env.SystemRoot || 'C:\\Windows', 'weflow-nonexistent-probe.txt')
      : '/weflow-nonexistent-probe.txt'
    const denied = await run('read_file', { path: outsidePath }, { ...ctx(), cwd: dir })
    assert.match(denied, /读取被拒.*工作区外/, 'L0 不许读安全范围外')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('read_document 缺 path/name 报错；按名定位失败如实说；path 模式解析成功', async () => {
  assert.match(await run('read_document', {}), /参数错误.*要给 path 或 name/)
  stubScript(JSON.stringify({ found_path: null, error: '没找到这个文件' }))
  const out = await run('read_document', { name: '不存在.docx' }, { ...ctx(), cwd: tmpdir() })
  assert.match(out, /按文件名定位失败/)
  const dir = mkdtempSync(join(tmpdir(), 'weflow-readdoc-'))
  try {
    writeFileSync(join(dir, 'doc.txt'), 'x')
    stubScript(JSON.stringify({ ok: true, format: 'txt', chars: 5, text: '内容丙' }))
    const ok = await run('read_document', { path: 'doc.txt' }, { ...ctx(), cwd: dir })
    assert.match(ok, /已解析/)
    assert.match(ok, /内容丙/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('topic 工具：list_topics / topic_scan / get_topic 的渲染与过滤', async () => {
  assert.match(await run('get_topic', {}), /缺少 topic 参数/)
  // 还没有专题 → 给出建法，而不是一句空话
  stubScript(JSON.stringify({ success: true, topics: [] }))
  assert.match(await run('list_topics', {}), /还没有专题/)
  stubScript(JSON.stringify({ success: true, topics: [
    { id: 'math', name: '数学建模', status: 'active', total: 3, newCount: 1 },
  ] }))
  const list = await run('list_topics', {})
  assert.match(list, /数学建模/)
  assert.match(list, /未读 1 条/)

  // topic_scan：把 topic 名字转给脚本，渲染新增数 / 来源分布 / 坏来源提醒
  const calls = stubScript(JSON.stringify({ success: true, results: [
    { id: 'math', name: '数学建模', new: 2, total: 5,
      bySource: { chat: 1, article: 1 }, errors: ['favorite: 收藏库未配置'] },
  ] }))
  const scan = await run('topic_scan', { topic: '数学建模' })
  assert.ok(calls[0].args.includes('scan') && calls[0].args.includes('数学建模'))
  assert.match(scan, /新增 2 条/)
  assert.match(scan, /chat\+1/)
  assert.match(scan, /部分来源不可用/)

  // get_topic：new_only 只保留未读（不靠参数改状态）；limit 用统一校验
  stubScript(JSON.stringify({ success: true, topic: {
    id: 'math', name: '数学建模', status: 'active', total: 2, newCount: 1,
    lastScanAt: '2026-12-18T00:00:00+08:00', items: [
      { key: 'chat:a', source: 'chat', title: '队友A', text: '数据清洗做完了',
        when: 1766000000, why: '聊天关键词「数学建模」', read: false },
      { key: 'article:b', source: 'article', title: '文章', text: '摘要',
        when: 1765900000, why: '公众号文章关键词「数学建模」', read: true },
    ],
  } }))
  const got = await run('get_topic', { topic: '数学建模', new_only: true })
  assert.match(got, /数据清洗做完了/)
  assert.match(got, /为什么关联/)
  assert.doesNotMatch(got, /\[article\]/, 'new_only 只给未读条目')
  assert.match(await run('get_topic', { topic: '数学建模', limit: 0 }), /参数错误/)
})

test('专题预览不把没有未读解释成近期没有新增', async () => {
  stubScript(JSON.stringify({ success: true, topic: {
    id: 'lab', name: '测试', total: 0, newCount: 0, items: [],
  } }))
  const got = await run('get_topic', { topic: 'lab', new_only: true })
  assert.match(got, /从未/)
  assert.match(got, /当前已收录的可见内容没有未读/)
  assert.doesNotMatch(got, /没有新增|先 topic_scan/)
})

test('专题预览与 Python 对齐旧读态、固定时区和条数上限', async () => {
  stubScript(JSON.stringify({ success: true, topic: {
    id: 'lab', name: '测试', total: 2, newCount: 2, items: [
      { source: 'todo', title: '跨年', when: 1767197100, read: null },
      { source: 'todo', title: '次条', when: 1767197099, read: false },
    ],
  } }))
  const got = await run('get_topic', { topic: 'lab', new_only: true, limit: 1 })
  assert.match(got, /仅展示 1\/2 条/)
  assert.match(got, /2026-01-01 00:05 UTC\+08:00 跨年/)
  assert.doesNotMatch(got, /次条/)
})
