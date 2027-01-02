/** Synthetic UI integration. Simulate late results even if a server ignores abort. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const tick = () => new Promise(r => setTimeout(r, 10))
const source = (file: string) => readFileSync('resources/panel/' + file, 'utf8')
const result = (id: string, name = id) => ({
  ok: true, topic: { id, name, unread: 1, total: 1 }, health: { chat: 'failed' },
  items: [{ source: 'chat', title: '标题 ' + name, excerpt: '<i>文字</i>', read: false, when: 0 }],
})

async function setup(t: any) {
  const dom = new JSDOM(source('index.html'), { runScripts: 'dangerously', url: 'http://127.0.0.1:8766/panel' })
  const w = dom.window
  t.after(() => w.close())
  const doc = w.document
  const modal = doc.querySelector<HTMLDialogElement>('#topic-window')!
  modal.showModal = () => { modal.open = true }
  modal.close = () => { modal.open = false }
  const click = (q: string) => doc.querySelector<HTMLButtonElement>(q)!.click()
  const replies: Array<(value: any) => void> = []
  const calls: string[] = []
  let bucket = 'sample'
  const response = (d: any) => ({ ok: true, json: async () => d })
  w.fetch = (async (url: string, options: any) => {
    calls.push(url)
    if (url.endsWith('/status')) return response({ quota: { used: 0, limit: 10 }, ready: true, memoryBucket: bucket })
    if (url === '/api/local/topics') {
      if (!JSON.parse(options.body).id)
        return response({ ok: true, topics: ['first', 'second'].map(id => ({ id, name: id, unread: 1, total: 1 })) })
      return new Promise(r => replies.push(d => r(response(d))))
    }
    throw Error('unexpected request')
  }) as any
  for (const file of ['topic-preview.js','renderer.js']) {
    const script = doc.createElement('script')
    script.textContent = source(file)
    doc.body.appendChild(script)
  }
  await tick()
  assert.equal(calls.filter(k => k.includes('topics')).length, 0)
  click('#show-topics')
  await tick()
  return { doc, click, modal, calls, replies, async change() { bucket = 'next'; await (w as any).refreshStatus() } }
}

test('专题只展示最后一次选择，草稿只有编号和问题，不发送或解释 HTML', async t => {
  const { doc, click, replies, calls, modal } = await setup(t)
  click('[data-id=first]')
  click('[data-id=second]')
  replies[1](result('second', '示例群'))
  await tick()
  replies[0](result('first', '迟到材料'))
  await tick()
  assert.match(modal.textContent!, /示例群/)
  assert.doesNotMatch(modal.textContent!, /迟到材料/)
  assert.equal(modal.querySelector('.tp-card i'), null)
  assert.match(modal.textContent!, /聊天未核实/)
  click('#tp-draft')
  const text = doc.querySelector<HTMLTextAreaElement>('#input')!.value
  assert.match(text, /second/)
  assert.doesNotMatch(text, /示例群|文字/)
  assert.ok(!calls.some(k => k.includes('/ask')))
  assert.equal(modal.open, false)
  assert.equal(doc.querySelector('#tp-page')!.childElementCount, 0)
})

test('切远程、再切本机，已取消的专题读取不回填', async t => {
  const { click, replies, modal, doc, calls } = await setup(t)
  click('[data-id=first]')
  click('[data-target=remote]')
  assert.equal(modal.open, false)
  assert.equal(doc.querySelector<HTMLButtonElement>('#show-topics')!.hidden, true)
  click('[data-target=local]')
  click('#show-topics')
  await tick()
  replies[0](result('first', '过期'))
  await tick()
  assert.doesNotMatch(modal.textContent!, /过期/)
  assert.ok(calls.includes('/api/remote/status'))
  assert.ok(!calls.some(k => k.includes('/ask') || k.includes('remote/topics')))
})

test('身份切换清掉可见内容并丢弃迟到响应', async t => {
  const { click, replies, modal, change } = await setup(t)
  click('[data-id=first]')
  replies[0](result('first', '可见内容'))
  await tick()
  assert.match(modal.textContent!, /可见内容/)
  click('[data-id=second]')
  await change()
  replies[1](result('second', '过期内容'))
  await tick()
  assert.equal(modal.open, false)
  assert.doesNotMatch(modal.textContent!, /可见内容|过期内容|first|second/)
})

test('读取失败隐藏错误原文，重试和关窗均不发出提问', async t => {
  const { click, replies, modal, calls } = await setup(t)
  click('[data-id=first]')
  replies[0]({ ok: false, detail: 'PRIVATE' })
  await tick()
  assert.match(modal.textContent!, /读取失败/)
  assert.doesNotMatch(modal.textContent!, /PRIVATE/)
  click('.tp-retry')
  click('#tp-close')
  replies[1](result('first', '过期内容'))
  await tick()
  assert.doesNotMatch(modal.textContent!, /过期内容/)
  assert.ok(!calls.some(k => k.includes('/ask')))
})
