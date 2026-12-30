import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const source = (name: string) => readFileSync('resources/panel/' + name, 'utf8')
const frame = () => new Promise(r => setTimeout(r, 10))

async function boot() {
  const dom = new JSDOM(source('index.html'), { runScripts: 'dangerously', url: 'http://127.0.0.1:8766/panel' })
  const w = dom.window
  const doc = w.document
  const field = doc.querySelector<HTMLTextAreaElement>('#input')!
  const form = doc.querySelector<HTMLFormElement>('#composer')!
  const calls: string[] = []
  const copied: string[] = []
  let resolveAsk: (r: any) => void = () => { throw Error('No request pending') }
  const ok = (data: any) => ({ ok: true, json: async () => data })
  w.fetch = (async (path: string, opts: any) => {
    if (path.endsWith('/ask')) {
      calls.push(path + ':' + JSON.parse(opts.body).text)
      return new Promise(r => { resolveAsk = r })
    }
    return ok({ aiConfigured: true, quota: {used:0,limit:100}, ready: true })
  }) as any
  Object.defineProperty(w.navigator, 'clipboard', {value:{writeText:async (text: string)=>{copied.push(text)}}})
  const script = doc.createElement('script')
  script.textContent = source('renderer.js')
  doc.body.appendChild(script)
  await frame()
  function submit(text: string) {
    field.value = text
    field.dispatchEvent(new w.Event('input'))
    form.requestSubmit()
  }
  function click(selector: string) {
    const b = doc.querySelector<HTMLButtonElement>(selector)
    assert.ok(b, selector)
    b.click()
  }
  return { field, doc, calls, copied, submit, click, close: () => w.close(),
    answer: async (reply: string) => { resolveAsk(ok({ok:true,status:'replied',reply})); await frame() },
    fail: async () => { resolveAsk({ok:false,json:async()=>({code:'TIMEOUT'})}); await frame() } }
}
test('本机等回复时可写下一问，按回车不重复发，失败后也不覆盖草稿', async () => {
  const ui = await boot()
  try {
    ui.submit('第一问')
    assert.equal(ui.field.disabled, false)
    ui.submit('第二问')
    assert.deepEqual(ui.calls, ['/api/ask:第一问'])
    await ui.fail()
    assert.equal(ui.field.value, '第二问')
    ui.click('.err button')
    assert.equal(ui.field.value, '第二问')
    ui.field.value = ''
    ui.click('.err button')
    assert.equal(ui.field.value, '第一问')
    assert.equal(ui.calls.length, 1)
  } finally { ui.close() }
})
test('远程只允许撤回排队中的问题，撤回后重新编号并保留其余顺序', async () => {
  const ui = await boot()
  try {
    ui.click('[data-target=remote]')
    await frame()
    ui.submit('正在处理')
    ui.submit('撤回')
    ui.submit('保留')
    assert.equal(ui.doc.querySelectorAll('.withdraw').length, 2)
    ui.click('.withdraw')
    assert.equal(ui.doc.querySelectorAll('.withdraw').length, 1)
    assert.match(ui.doc.querySelectorAll('.pending')[1].textContent!, /第 1 位/)
    await ui.answer('一')
    assert.deepEqual(ui.calls, ['/api/remote/ask:正在处理','/api/remote/ask:保留'])
    assert.equal(ui.doc.querySelectorAll('.withdraw').length, 0)
    await ui.answer('二')
    ui.click('.withheld button')
    assert.equal(ui.field.value, '撤回')
    assert.equal(ui.calls.length, 2)
  } finally { ui.close() }
})
test('回答分段排版保持原文可复制，嵌入标签和 URL 不生成外部资源', async () => {
  const ui = await boot()
  try {
    const text = '## 核对\n- **条目**\n\n| 项 | 值 |\n| --- | --- |\n| 一 | 二 |\n> 引用\n<img src="x"> https://example.invalid'
    ui.submit('排版')
    await ui.answer(text)
    const content = ui.doc.querySelector('.it .turn-text')!
    for (const selector of ['h3','li strong','table td','blockquote']) assert.ok(content.querySelector(selector), selector)
    assert.equal(content.querySelector('img,a,script'), null)
    ui.click('.it .copy')
    await frame()
    assert.deepEqual(ui.copied,[text])
    ui.click('.answer-actions button:last-child')
    assert.equal(ui.field.value, '排版')
    assert.equal(ui.calls.length, 1)
  } finally { ui.close() }
})
