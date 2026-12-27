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
      const ctx: any = new Proxy({
        measureText: () => ({ width: 10 }),
        setTransform() {}, clearRect() {}, fillRect() {}, strokeRect() {},
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {},
        fill() {}, stroke() {}, fillText() {}, roundRect() {}, save() {}, restore() {},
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
