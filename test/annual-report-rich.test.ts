/**
 * 完整版式年报（scripts/data/annual_report_rich.html）行为回归。
 * 用合成 fixture + jsdom 跑页面脚本：6 主题、隐私开关、故事、海报比例，不读真实微信数据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'

const root = process.cwd()
const template = readFileSync(join(root, 'scripts', 'data', 'annual_report_rich.html'), 'utf8')
const fixture = JSON.parse(readFileSync(join(root, 'scripts', 'data', 'annual_report_sample.json'), 'utf8'))
const payload = { ...fixture, presentation: { privacy_default: false, themes: ['warm-editorial', 'swiss-mono', 'linear-bento', 'precision-data', 'song-block', 'tanaka'] } }
const html = template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(payload).replace(/</g, '\\u003c'))

function boot(page = html) {
  const dom = new JSDOM(page, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'file:///tmp/weflow-annual.html',
    beforeParse(window) {
      window.scrollTo = () => {}
      ;(window as any).__texts = []
      const ctx: any = new Proxy({
        measureText: () => ({ width: 10 }),
        setTransform() {}, clearRect() {}, fillRect() {}, strokeRect() {},
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
        fill() {}, stroke() {}, fillText(text: any) { (window as any).__texts.push(String(text)) }, roundRect() {}, save() {}, restore() {},
      }, { set(target: any, key, value) { target[key] = value; return true } })
      ;(window as any).HTMLCanvasElement.prototype.getContext = () => ctx
      ;(window as any).HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,'
      ;(window as any).ResizeObserver = class { observe() {} disconnect() {} }
    },
  })
  return dom
}

function goTo(d: Document, id: string) {
  const el = d.querySelector(`[data-go="${id}"]`) as any
  assert.ok(el, `找不到章节入口 ${id}`)
  el.dispatchEvent(new (d.defaultView as any).MouseEvent('click', { bubbles: true, cancelable: true }))
}

test('rich 年报：章节导航、默认显示姓名、6 主题、故事与海报比例可用', () => {
  const dom = boot()
  const d = dom.window.document
  const app = d.getElementById('app')!
  assert.match(app.innerHTML, /我的数字生活年度报告/)
  assert.equal(d.getElementById('btnPrivacy')!.textContent, '显示姓名')
  goTo(d, 'people')
  assert.match(app.innerHTML, /聊天搭档/)
  assert.ok(app.innerHTML.includes('联系人A'), '默认应显示真实姓名')
  goTo(d, 'rhythm')
  assert.match(app.innerHTML, /每月消息量/)

  d.getElementById('btnPrivacy')!.dispatchEvent(new dom.window.Event('click'))
  assert.equal(d.getElementById('btnPrivacy')!.textContent, '已隐藏姓名')
  goTo(d, 'people')
  assert.ok(app.innerHTML.includes('联系人 01'))
  assert.ok(app.innerHTML.includes('联系人 02'), '月度卡墙应按同一人稳定遮罩，不同人不能都显示联系人 01')
  assert.ok(!app.innerHTML.includes('联系人A'), '隐藏后不应渲染真实姓名')
  goTo(d, 'extras')
  assert.ok(app.innerHTML.includes('广告群 01'))
  assert.ok(!app.innerHTML.includes('示例好价福利群'), '隐藏姓名时过滤群名称（含 title）也不能泄露')

  const theme = d.getElementById('themeSelect') as any
  theme.value = 'swiss-mono'
  theme.dispatchEvent(new dom.window.Event('change'))
  assert.equal(d.body.dataset.theme, 'swiss-mono')

  d.getElementById('btnStory')!.dispatchEvent(new dom.window.Event('click'))
  assert.equal(d.getElementById('story')!.hasAttribute('hidden'), false)
  const before = d.getElementById('storyPage')!.textContent
  d.getElementById('storyNext')!.dispatchEvent(new dom.window.Event('click'))
  assert.notEqual(d.getElementById('storyPage')!.textContent, before)
  d.getElementById('storyClose')!.dispatchEvent(new dom.window.Event('click'))
  assert.equal(d.getElementById('story')!.hasAttribute('hidden'), true)

  d.getElementById('btnPoster')!.dispatchEvent(new dom.window.Event('click'))
  assert.equal(d.getElementById('poster')!.hasAttribute('hidden'), false)
  const canvas = d.getElementById('posterCanvas') as any
  assert.equal(canvas.width, 1080)
  assert.equal(canvas.height, 1920)
  const ratio = d.getElementById('posterRatio') as any
  ratio.value = '3:4'
  ratio.dispatchEvent(new dom.window.Event('change'))
  assert.equal(canvas.height, 1440)
  assert.ok(!template.includes('cdn.jsdelivr'), '完整版式必须离线，不引 CDN')
  assert.match(template, /default-src 'none'/)
})

test('rich 年报：整卷打印铺开全部章节并在 afterprint 恢复当前章节', () => {
  const dom = boot()
  const d = dom.window.document
  const app = d.getElementById('app')!
  goTo(d, 'people')
  assert.match(app.innerHTML, /聊天搭档/)
  dom.window.dispatchEvent(new dom.window.Event('beforeprint'))
  assert.ok(app.classList.contains('print-scroll'))
  assert.equal(app.querySelectorAll('.chapter').length, 8, '应包含除分享海报外的全部正文章节')
  for (const title of ['年度数字肖像', '年度节奏', '聊天搭档', '回复速度', '表达方式', '阅读与知识', '更多年度维度']) {
    assert.ok(app.textContent!.includes(title), `打印卷轴缺少 ${title}`)
  }
  assert.ok(app.innerHTML.includes('整卷打印'))
  const ids = Array.from(app.querySelectorAll('canvas[id]'), c => c.id)
  assert.ok(ids.includes('chartArticleMonths') && ids.includes('chartArticles'))
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(app.querySelector('#sharePrint'), null)
  const ps = d.getElementById('printPageStyle')!
  assert.match(ps.textContent || '', /@page\{size:210mm \d+mm;margin:0\}/, '应动态生成单张长页 @page')
  dom.window.dispatchEvent(new dom.window.Event('afterprint'))
  assert.equal(app.classList.contains('print-scroll'), false)
  assert.ok(app.querySelectorAll('.chapter').length <= 1)
  assert.ok(app.innerHTML.includes('聊天搭档'))
  assert.equal(ps.textContent, '', '打印后应清除动态 @page')
  assert.ok(template.includes('@page{size:A4 portrait'), '打印样式应定义回退纸张')
})

test('rich 年报：恶意联系人名经 esc 转义（XSS 回归）', () => {
  const evil = structuredClone(fixture) as any
  evil.top_contacts = [['"><img src=x onerror=alert(1)>', 2]]
  const page = template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify({ ...evil, presentation: { privacy_default: false, themes: payload.presentation.themes } }).replace(/</g, '\\u003c'))
  const dom = boot(page)
  const d = dom.window.document
  const app = d.getElementById('app')!
  goTo(d, 'people')
  assert.equal(app.querySelector('img'), null, '恶意名不应变成可执行 <img> 元素')
  assert.ok(app.textContent!.includes('<img'), '应转义为文本显示')
})

test('六套版式按 initial_theme 打开，切换时保留章节与姓名遮罩', () => {
  const titles = ['见字如面', '对话年鉴', '夜航电台', '时间图谱', '浮生小记', '快乐切片']
  for (const [i, theme] of payload.presentation.themes.entries()) {
    const data = { ...fixture, presentation: { ...payload.presentation, initial_theme: theme, privacy_default: true } }
    const dom = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(data)))
    const d = dom.window.document
    const select = d.getElementById('themeSelect') as HTMLSelectElement
    assert.equal(select.value, theme)
    assert.equal(d.querySelector('h1')!.textContent, titles[i])
    assert.ok(d.querySelector('figure canvas.print-art'))
    assert.match(d.querySelector('.blurb')!.textContent!, /162 条消息/)
    assert.ok(d.querySelector('.detail')!.textContent)
    goTo(d, 'people')
    select.value = payload.presentation.themes[(i + 1) % titles.length]
    select.dispatchEvent(new dom.window.Event('change'))
    assert.equal(d.body.dataset.theme, select.value)
    assert.match(d.querySelector('h2')!.textContent!, /聊天搭档/)
    const app = d.getElementById('app')!
    assert.ok(app.querySelector('.podium'))
    assert.match(app.textContent!, /联系人 01/)
    assert.doesNotMatch(app.innerHTML, /联系人A/)
    dom.window.close()
  }
})

test('年报区间、单会话、空数据和不完整提示随模板保留', () => {
  const data = { year: 2026, scope: { chat: '联系人A', since: '2026-02-01', until: '2026-03-01' },
    total_msgs: 0, active_days: 0, integrity: { ok: false }, skipped_shards: ['sample'],
    presentation: { initial_theme: 'unknown', privacy_default: true } }
  const dom = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(data)))
  const d = dom.window.document
  const app = d.getElementById('app')!
  assert.equal(d.body.dataset.theme, 'warm-editorial')
  const select = d.getElementById('themeSelect') as HTMLSelectElement
  for (const theme of payload.presentation.themes) {
    select.value = theme
    select.dispatchEvent(new dom.window.Event('change'))
    assert.match(app.textContent!, /双人年报.*会话 01/)
    assert.match(app.textContent!, /2026-02-01 — 2026-03-01/)
    assert.match(app.textContent!, /没有可读的消息/)
    assert.equal(app.querySelectorAll('.notice.warn').length, 2)
    assert.doesNotMatch(app.innerHTML, /联系人A|NaN|undefined/)
  }
  dom.window.close()
})

test('逐表查询失败与空内容计数在封面告警，不静默当成完整', () => {
  const data = {
    ...fixture,
    unreadable_tables: 2,
    empty_content_messages: 3,
    integrity: { ok: true },
    presentation: { ...payload.presentation, initial_theme: 'warm-editorial', privacy_default: true },
  }
  const dom = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(data).replace(/</g, '\\u003c')))
  const app = dom.window.document.getElementById('app')!
  assert.match(app.textContent!, /有 2 个会话表查询失败，未计入统计/)
  assert.match(app.textContent!, /有 3 条消息内容为空或无法解码，未计入统计/)
  dom.window.close()
})

test('计数为 0 时封面不多出告警（样张生成保持原样）', () => {
  const data = { ...fixture, unreadable_tables: 0, empty_content_messages: 0,
    presentation: { ...payload.presentation, initial_theme: 'warm-editorial', privacy_default: true } }
  const dom = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(data).replace(/</g, '\\u003c')))
  const app = dom.window.document.getElementById('app')!
  assert.doesNotMatch(app.textContent!, /会话表查询失败|内容为空或无法解码/)
  dom.window.close()
})

function drawnTexts(dom: any): string[] { return (dom.window.__texts || []).slice() }

test('WF27-26：六套版式显示同一份统计，切换只换视觉不改数字；合成样例标模拟数据', () => {
  const titles = ['见字如面', '对话年鉴', '夜航电台', '时间图谱', '浮生小记', '快乐切片']
  const dom = boot()
  const d = dom.window.document
  const app = d.getElementById('app')!
  const select = d.getElementById('themeSelect') as HTMLSelectElement
  const dataBefore = d.getElementById('weflow-report-data')!.textContent
  assert.equal(d.getElementById('brand')!.textContent!.includes('模拟数据'), true, 'demo=true 的报告应标明模拟数据')
  for (const [i, theme] of payload.presentation.themes.entries()) {
    select.value = theme
    select.dispatchEvent(new dom.window.Event('change'))
    assert.equal(d.body.dataset.theme, theme)
    assert.equal(d.querySelector('h1')!.textContent, titles[i])
    const text = app.textContent!
    assert.match(text, /12 个有消息的日子/)
    assert.match(text, /共 162 条消息/)
    const hero = Array.from(d.querySelectorAll('.hero-stat b'), (el: any) => el.textContent)
    assert.deepEqual(hero, ['62', '100', '12', '7'], `${theme}: 发出/收到/活跃天数/最长连续天数必须与其他主题一致`)
    assert.equal(d.getElementById('weflow-report-data')!.textContent, dataBefore, '切换主题不得改写统计 JSON')
    goTo(d, 'overview')
    assert.match(app.textContent!, /162/)
    goTo(d, 'people')
    assert.ok(app.textContent!.includes('联系人A'))
    assert.equal(d.getElementById('weflow-report-data')!.textContent, dataBefore)
    // 回到封面继续下一个主题
    goTo(d, 'cover')
  }
  dom.window.close()

  const noDemo = structuredClone(fixture) as any
  delete noDemo.demo
  const dom2 = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify({ ...noDemo, presentation: payload.presentation }).replace(/</g, '\\u003c')))
  assert.equal(dom2.window.document.getElementById('brand')!.textContent!.includes('模拟数据'), false)
  dom2.window.close()
})

test('WF27-26：空年（0 条/空数组）六套版式不崩、无 NaN/undefined、无虚假告警；海报与故事可打开', () => {
  const zero12 = Array(12).fill(0)
  const empty = {
    year: 2026, demo: false,
    total_msgs: 0, total_messages: 0, total_articles: 0, total_chars: 0, sent: 0, received: 0, unknown_sender: 0,
    contact_count: 0, active_days: 0, longest_streak_days: 0, night_owl_ratio: 0, active_ratio: 0,
    peak_day: null, peak_hour: null, peak_weekday: null, peak_month: null,
    avg_per_active_day: 0, avg_per_calendar_day: 0, emoji_total: 0,
    monthly_msg: zero12, monthly: zero12, monthly_count: zero12,
    monthly_activity: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, total: 0, sent: 0, received: 0, unknown_sender: 0 })),
    daily: [], hourly: Array(24).fill(0), heatmap: Array.from({ length: 7 }, () => Array(24).fill(0)),
    weekday_totals: Array(7).fill(0), weekday_averages: Array(7).fill(0), workday_avg: null, weekend_avg: null,
    quarterly: [0, 0, 0, 0], top_contacts: [], top_chats: [], top_group_chats: [], top_emojis: [], by_type: {}, type_percent: {},
    reply_latency: null, reply_buckets: { self: { samples: 0 }, other: { samples: 0 } },
    monthly_top_chats: [], monthly_topic: {}, topic_totals: {}, top_sources: [], top_tags: [], word_cloud: [],
    excluded_chats: [], skipped_shards: [], unreadable_tables: 0, empty_content_messages: 0,
    extensions: {
      voice: { status: 'ok', count: 0, sent: 0, received: 0, unknown_sender: 0, months: zero12, active_days: 0 },
      files: { status: 'ok', count: 0, sent: 0, received: 0, unknown_sender: 0, months: zero12, active_days: 0 },
      favorites: { status: 'unavailable', reason: 'not_configured' }, sns: { status: 'unavailable', reason: 'not_configured' },
    },
    scope: { mode: 'year', year: 2026, tz: '+08:00' },
    integrity: { ok: true, checks: [] },
    presentation: { ...payload.presentation, privacy_default: false, initial_theme: 'warm-editorial' },
  }
  const dom = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(empty).replace(/</g, '\\u003c')))
  const d = dom.window.document
  const app = d.getElementById('app')!
  const select = d.getElementById('themeSelect') as HTMLSelectElement
  for (const theme of payload.presentation.themes) {
    select.value = theme
    select.dispatchEvent(new dom.window.Event('change'))
    goTo(d, 'cover')
    assert.match(app.textContent!, /选定时段内没有可读的消息记录/)
    assert.equal(app.querySelectorAll('.notice.warn').length, 0, `${theme}: 空年不应误报完整性/缺口告警`)
    for (const ch of ['overview', 'rhythm', 'people', 'reply', 'expression', 'reading', 'extras', 'share']) {
      goTo(d, ch)
      assert.doesNotMatch(app.innerHTML, /NaN|undefined/, `${theme}/${ch}: 空年不得渲染 NaN/undefined`)
    }
    goTo(d, 'cover')
  }
  // 海报：空年也能打开，绘制文本没有 NaN/undefined
  ;(dom.window as any).__texts.length = 0
  d.getElementById('btnPoster')!.dispatchEvent(new dom.window.Event('click'))
  assert.equal(d.getElementById('poster')!.hasAttribute('hidden'), false)
  const posterText = drawnTexts(dom).join(' | ')
  assert.match(posterText, /0 条消息/)
  assert.doesNotMatch(posterText, /NaN|undefined/)
  d.getElementById('posterClose')!.dispatchEvent(new dom.window.Event('click'))
  // 故事：空年也能逐页翻
  d.getElementById('btnStory')!.dispatchEvent(new dom.window.Event('click'))
  const storyTexts: string[] = []
  for (let i = 0; i < 10; i++) {
    storyTexts.push(d.getElementById('storyPage')!.textContent || '')
    d.getElementById('storyNext')!.dispatchEvent(new dom.window.Event('click'))
  }
  assert.doesNotMatch(storyTexts.join(' | '), /NaN|undefined/)
  d.getElementById('storyClose')!.dispatchEvent(new dom.window.Event('click'))
  dom.window.close()
})

test('WF27-26：资料缺口（分片/会话表/空内容/合计不一致）在六套主题封面与海报清晰可见', () => {
  const gaps = {
    ...fixture,
    unreadable_tables: 2,
    empty_content_messages: 3,
    skipped_shards: ['a.db', 'b.db'],
    integrity: { ok: false, checks: [{ name: 'sent+received+unknown', expected: 162, actual: 161, ok: false }] },
    presentation: { ...payload.presentation, privacy_default: false },
  }
  const dom = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(gaps).replace(/</g, '\\u003c')))
  const d = dom.window.document
  const app = d.getElementById('app')!
  const select = d.getElementById('themeSelect') as HTMLSelectElement
  for (const theme of payload.presentation.themes) {
    select.value = theme
    select.dispatchEvent(new dom.window.Event('change'))
    goTo(d, 'cover')
    assert.equal(app.querySelectorAll('.notice.warn').length, 4, `${theme}: 应有 4 条缺口告警`)
    const text = app.textContent!
    assert.match(text, /数据完整性校验未通过/)
    assert.match(text, /有 2 个消息分片未读取，本报告只覆盖可读消息/)
    assert.match(text, /有 2 个会话表查询失败，未计入统计/)
    assert.match(text, /有 3 条消息内容为空或无法解码，未计入统计/)
  }
  ;(dom.window as any).__texts.length = 0
  d.getElementById('btnPoster')!.dispatchEvent(new dom.window.Event('click'))
  assert.match(drawnTexts(dom).join(' | '), /合计校验未通过/, '完整性失败时海报必须提示')
  d.getElementById('posterClose')!.dispatchEvent(new dom.window.Event('click'))
  dom.window.close()

  // 只缺分片/内容但合计自洽时：海报状态写「仅含部分可读记录」
  const partial = { ...gaps, integrity: { ok: true, checks: [] } }
  const dom2 = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(partial).replace(/</g, '\\u003c')))
  ;(dom2.window as any).__texts.length = 0
  dom2.window.document.getElementById('btnPoster')!.dispatchEvent(new dom2.window.Event('click'))
  assert.match(drawnTexts(dom2).join(' | '), /仅含部分可读记录/)
  dom2.window.close()
})

test('WF27-26：海报隐私默认跟随报告、可独立勾选；隐藏时不把真实姓名画进 Canvas（故事卡同样遮罩）', () => {
  const realNames = fixture.top_contacts.slice(0, 3).map((r: any) => r[0])
  const dom = boot()
  const d = dom.window.document
  d.getElementById('btnPrivacy')!.dispatchEvent(new dom.window.Event('click')) // 显示姓名 -> 隐藏
  assert.equal(d.getElementById('btnPrivacy')!.textContent, '已隐藏姓名')
  ;(dom.window as any).__texts.length = 0
  d.getElementById('btnPoster')!.dispatchEvent(new dom.window.Event('click'))
  const checkbox = d.getElementById('posterPrivacy') as HTMLInputElement
  assert.equal(checkbox.checked, true, '打开海报时默认沿用报告当前隐私状态（隐藏）')
  let text = drawnTexts(dom).join(' | ')
  for (const name of realNames) assert.equal(text.includes(name), false, `隐藏时海报不得绘制真实姓名 ${name}`)
  assert.match(text, /联系人 01/)
  assert.match(text, /联系人 02/)
  assert.match(text, /联系人 03/)

  // 在报告隐私隐藏的状态下，用户可独立取消海报的“隐藏姓名”（只影响海报）
  checkbox.checked = false
  checkbox.dispatchEvent(new dom.window.Event('change'))
  text = drawnTexts(dom).join(' | ')
  assert.ok(realNames.every((n: string) => text.includes(n)), '取消海报隐私后应绘制当前会话姓名')
  assert.equal(d.getElementById('btnPrivacy')!.textContent, '已隐藏姓名', '海报独立勾选不改变报告页面隐私状态')

  // 再次打开海报：重新跟随报告隐私（隐藏），不保留上次取消
  d.getElementById('posterClose')!.dispatchEvent(new dom.window.Event('click'))
  ;(dom.window as any).__texts.length = 0
  d.getElementById('btnPoster')!.dispatchEvent(new dom.window.Event('click'))
  assert.equal(checkbox.checked, true, '每次打开海报默认沿用当前报告隐私状态')
  text = drawnTexts(dom).join(' | ')
  assert.equal(realNames.some((n: string) => text.includes(n)), false)
  d.getElementById('posterClose')!.dispatchEvent(new dom.window.Event('click'))

  // 故事模式：隐藏时遮罩联系人，不出现真名
  d.getElementById('btnStory')!.dispatchEvent(new dom.window.Event('click'))
  const storyCards: string[] = []
  for (let i = 0; i < 8; i++) {
    storyCards.push(d.getElementById('storyCard')!.textContent || '')
    d.getElementById('storyNext')!.dispatchEvent(new dom.window.Event('click'))
  }
  const allStory = storyCards.join(' | ')
  for (const name of realNames) assert.equal(allStory.includes(name), false, `隐藏时故事卡不得出现 ${name}`)
  assert.match(allStory, /联系人 01/)
  d.getElementById('storyClose')!.dispatchEvent(new dom.window.Event('click'))
  dom.window.close()

  // privacy_default=true（--hide-names）的报告：第一屏与海报都默认隐藏
  const hidden = { ...fixture, presentation: { ...payload.presentation, privacy_default: true } }
  const dom2 = boot(template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(hidden).replace(/</g, '\\u003c')))
  const d2 = dom2.window.document
  assert.equal(d2.getElementById('btnPrivacy')!.textContent, '已隐藏姓名')
  goTo(d2, 'people')
  assert.match(d2.getElementById('app')!.textContent!, /联系人 01/)
  assert.doesNotMatch(d2.getElementById('app')!.innerHTML, /联系人A/)
  ;(dom2.window as any).__texts.length = 0
  d2.getElementById('btnPoster')!.dispatchEvent(new dom2.window.Event('click'))
  assert.equal((d2.getElementById('posterPrivacy') as HTMLInputElement).checked, true)
  assert.equal(drawnTexts(dom2).some((x: string) => realNames.some((n: string) => x.includes(n))), false)
  dom2.window.close()
})

test('WF27-26：隐藏姓名只改变显示（原始 HTML 仍含数据并警示）；公开样例必须是 demo 合成且与数据源一致', () => {
  // 1) rich 隐藏姓名：页面显示遮罩，但原始 HTML 仍嵌入真实数据；必须有明确的“不得直接分享/原始 HTML 仍含数据”警示
  const hiddenPayload = { ...fixture, presentation: { ...payload.presentation, privacy_default: true } }
  const rawHidden = template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify(hiddenPayload).replace(/</g, '\\u003c'))
  assert.ok(rawHidden.includes('"联系人A"'), '隐藏开关只改变显示：原始 HTML 仍含嵌入数据（测试固定这个边界）')
  const dom = boot(rawHidden)
  const d = dom.window.document
  assert.doesNotMatch(d.getElementById('app')!.innerHTML, /联系人A/)
  assert.match(d.getElementById('app')!.textContent!, /页面已隐藏姓名，原始 HTML 仍含数据，请勿直接分享/)
  assert.match(d.getElementById('info')!.textContent!, /隐藏姓名只改变页面显示，原始 HTML 仍含嵌入数据/)
  assert.match(d.getElementById('poster')!.textContent!, /原始 HTML 仍含数据，请勿直接分享原文件/)
  dom.window.close()

  // 2) 公开样例：必须是 demo=true 合成数据、与 scripts/data/annual_report_sample.json 完全同数、含六套主题
  const showcase = readFileSync(join(root, 'docs', 'showcase', 'annual-report-sample.html'), 'utf8')
  const m = /<script [^>]*id="weflow-report-data"[^>]*>([\s\S]*?)<\/script>/.exec(showcase)
  assert.ok(m, '公开样例缺少嵌入数据节点')
  const showcaseData = JSON.parse(m![1])
  assert.equal(showcaseData.demo, true, '公开样例必须标 demo=true（合成数据）')
  for (const [k, v] of Object.entries(fixture)) {
    assert.deepEqual(showcaseData[k], v, `公开样例的 ${k} 应与 scripts/data/annual_report_sample.json 一致`)
  }
  assert.deepEqual(showcaseData.presentation.themes, payload.presentation.themes)
  assert.equal(showcaseData.presentation.privacy_default, false)
  assert.match(showcase, /模拟数据/)

  // 3) 文档写明素材规则：隐藏姓名的真实 HTML 不作为公开素材
  const doc = readFileSync(join(root, 'docs', 'ANNUAL_REPORT.md'), 'utf8')
  assert.match(doc, /隐藏姓名的真实 HTML 仍内嵌真实数据，不作为公开素材/)
  assert.match(doc, /合成演示/)
  assert.match(doc, /人工核对过的图片/)
})

test('WF27-27：公开样例的年份/合成数据说明与回仓库入口；正式版不冒充合成数据', () => {
  const showcase = readFileSync(join(root, 'docs', 'showcase', 'annual-report-sample.html'), 'utf8')
  const dom = boot(showcase)
  const d = dom.window.document
  assert.equal(d.title, 'weflow-cli 2026 年度报告 · 模拟数据')
  assert.match(d.getElementById('brand')!.textContent!, /weflow-cli · 2026 年度报告 · 模拟数据/)
  assert.match(d.getElementById('footerNote')!.textContent!, /合成演示数据（非真实统计）/)
  assert.doesNotMatch(d.getElementById('footerNote')!.textContent!, /数据来自本机微信记录/, '合成样例页脚不得声称数据来自本机微信记录')
  const footer = d.querySelector('.footer')!
  assert.match(footer.innerHTML, /https:\/\/github\.com\/zhuobichen\/weflow-cli/, '页脚应给回仓库入口')
  assert.match(footer.textContent!, /weflow-cli 仓库/)
  assert.match(footer.textContent!, /统计口径/)
  const infoDemo = d.getElementById('infoDemo')!
  assert.equal(infoDemo.hasAttribute('hidden'), false, '合成演示说明应在「说明」里可见')
  assert.match(infoDemo.textContent!, /不是真实微信统计/)
  assert.match(infoDemo.textContent!, /scripts\/data\/annual_report_sample\.json/)
  assert.match(infoDemo.textContent!, /github\.com\/zhuobichen\/weflow-cli/)
  dom.window.close()

  // 正式版（非 demo）：页脚仍是本机报告口径，合成说明保持隐藏
  const realHtml = template.replace('__WEFLOW_REPORT_JSON__', JSON.stringify({ ...payload, demo: false }).replace(/</g, '\\u003c'))
  const real = boot(realHtml)
  const rd = real.window.document
  assert.match(rd.getElementById('footerNote')!.textContent!, /由 weflow-cli 生成/)
  assert.doesNotMatch(rd.getElementById('footerNote')!.textContent!, /合成演示数据/)
  assert.equal(rd.getElementById('infoDemo')!.hasAttribute('hidden'), true)
  assert.equal(rd.title, 'weflow-cli 2026 年度报告')
  real.window.close()
})

test('WF27-26：移动端静态检查（viewport、媒体查询折叠、顶栏换行、触控高度、无外链资源）', () => {
  assert.match(template, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/)
  assert.match(template, /@media\(max-width:860px\)\{[^}]*grid-column:span 12/, '窄屏应把卡片折叠成单列')
  assert.match(template, /\.bar\{[^}]*flex-wrap:wrap/, '顶栏应可换行，避免窄屏横向溢出')
  assert.match(template, /\.tools\{[^}]*flex-wrap:wrap/)
  assert.match(template, /\.tools select,\.tools button,\.btn\{[^}]*min-height:36px/, '控件触控高度 ≥36px')
  assert.match(template, /\.chapter-nav\{[^}]*overflow-x:auto/, '章节导航窄屏应可横向滚动')
  assert.doesNotMatch(template, /https?:\/\/(?:cdn|fonts|jsdelivr)/, '年报纸质/离线，不依赖 CDN')
})
