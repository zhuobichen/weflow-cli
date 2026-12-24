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

test('rich 年报：章节导航、默认隐藏姓名、6 主题、故事与海报比例可用', () => {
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
