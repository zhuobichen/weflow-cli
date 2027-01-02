'use strict'

// No chat history, remote endpoint, automatic scans or model calls. Dispose on close.
function mountTopicPreview(host) {
  const get = id => document.getElementById(id)
  const view = get('topic-window')
  const open = get('show-topics')
  if (!view || !open || !view.showModal) return null
  const list = get('tp-list')
  const page = get('tp-page')
  const search = get('tp-search')
  const draft = get('tp-draft')
  const foot = draft.parentElement
  const labels = { chat: '聊天', article: '公众号', todo: '待办', favorite: '收藏' }
  const say = get('tp-say')
  let sequence = 0, controller, identity, selected = '', names = [], limited = false
  let ready = false, detail, unread = false, previous
  function el(tag, cls, text) {
    const node = document.createElement(tag)
    node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  function button(cls, label, click) {
    const b = el('button', cls, label)
    b.type = 'button'
    b.addEventListener('click', click)
    return b
  }
  function invalidate() {
    sequence++
    controller?.abort()
    controller = null
  }
  function clearPage() {
    page.replaceChildren()
    foot.hidden = true
    get('tp-note').textContent = ''
    say.textContent = ''
    detail = undefined
  }
  function reset() {
    invalidate()
    if (view.open) view.close()
    names = []
    limited = unread = false
    selected = search.value = ''
    previous = undefined
    view.classList.remove('tp-inside')
    open.hidden = !host.local()
    list.replaceChildren()
    clearPage()
  }
  function status(bucket, start, configured) {
    const next = JSON.stringify([bucket, start])
    if (identity !== undefined && identity !== next) reset()
    identity = next
    ready = configured
    if (detail) updateFoot()
  }
  function empty(title, line) {
    const box = el('div', 'tp-empty')
    box.append(el('strong', '', title), el('p', '', line))
    return box
  }
  function intro() {
    page.append(empty('选一个专题，接着看', '核对上次收录的资料。预览不会重新扫描，也不会把未读变成已读。'))
  }
  function updateFoot() {
    const enabled = ready && host.canFill()
    draft.disabled = !enabled
    get('tp-note').textContent = !ready ? '当前可预览。配置模型后可提问。'
      : !enabled ? '已保留原草稿，请先处理输入框中的内容。'
        : '只填入问题和专题编号。发送后，模型可能收到相关资料。'
  }
  function scanTime(stamp) {
    if (!stamp) return '尚无扫描时间'
    const d = Date.parse(stamp)
    if (!/(Z|[+-]\d\d:\d\d)$/.test(stamp) || !Number.isFinite(d)) return '扫描时间待核'
    return '上次扫描 ' + new Date(d + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') + ' · 北京时间'
  }
  function showList() {
    list.replaceChildren()
    if (!names.length) {
      list.append(limited ? empty('部分专题无法显示', '请在终端核对专题列表。')
        : empty('还没有可见专题', '在终端用 weflow-cli topic create --help 查看创建方法。'))
      return
    }
    const key = search.value.trim().toLowerCase()
    for (const row of names.filter(n => n.name.toLowerCase().includes(key))) {
      const b = button('tp-row', '', () => { previous = b; void show(row.id, false) })
      b.dataset.id = row.id
      b.setAttribute('aria-current', String(selected === row.id))
      b.append(el('strong', '', row.name), el('small', '', (row.total ?? '—') + ' 条'),
        el('span', row.unread ? 'tp-count' : 'tp-dim', row.unread == null ? '读态未知' : row.unread + ' 未读'))
      list.append(b)
    }
    if (!list.childElementCount) list.append(empty('没有匹配的专题', '试试更短的名称。'))
    if (limited) list.append(el('p', 'tp-dim', '只列出部分专题，最多 200 个。'))
  }
  async function load(body, node, retry) {
    invalidate()
    const seq = sequence
    const pending = controller = new AbortController()
    const timer = setTimeout(() => pending.abort(), 32000)
    const current = () => seq === sequence && view.open && host.local()
    node.replaceChildren(el('p', 'tp-wait', '正在读取本机专题…'))
    say.textContent = '正在读取'
    try {
      const r = await fetch('/api/local/topics', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Weflow-Target': 'local' },
        redirect: 'error', signal: pending.signal, body: JSON.stringify(body) })
      const data = await r.json()
      if (!current()) return null
      if (!r.ok || data?.ok !== true || (body.id
        ? data.topic?.id !== body.id || !Array.isArray(data.items)
        : !Array.isArray(data.topics))) throw Error()
      return data
    } catch {
      if (!current()) return null
      const box = empty('暂时读不到专题', '请检查本机服务和专题是否仍然可用。')
      box.append(button('tp-retry', '重试', retry))
      node.replaceChildren(box)
      say.textContent = '读取失败，可重试'
      return null
    } finally { clearTimeout(timer) }
  }
  async function browse() {
    search.disabled = true
    const data = await load({}, list, browse)
    if (!data || !view.open || !host.local()) return
    names = data.topics
    limited = data.limited
    search.disabled = false
    showList()
    say.textContent = '可选专题 ' + names.length + ' 个'
  }
  function card(item) {
    const row = el('article', 'tp-card' + (item.read ? ' tp-read' : ''))
    const head = el('div', 'tp-meta')
    head.append(el('span', 'tp-mark', item.read ? '✓ 已读' : '● 未读'),
      el('span', '', labels[item.source] || '其他'))
    if (item.when > 0 && item.when < 253402214400)
      head.append(el('time', '', new Date((item.when + 28800) * 1000).toISOString().slice(0,10)))
    row.append(head, el('h3', '', item.title || '无标题'))
    if (item.excerpt) row.append(el('p', '', item.excerpt))
    return row
  }
  function render(d) {
    const heading = el('div', 'tp-caption')
    heading.append(el('h2', '', d.topic.name), el('p', 'tp-date', scanTime(d.topic.lastScan)))
    const keys = Object.keys(labels)
    const gaps = keys.filter(k => ['failed', 'unavailable'].includes(d.health?.[k]))
    const unknown = keys.filter(k => !gaps.includes(k) && d.health?.[k] !== 'attempted')
    const note = [...(gaps.length ? [gaps.map(k => labels[k]).join('、') + '未核实'] : []),
      ...(unknown.length ? [unknown.length === keys.length ? '扫描覆盖未知'
        : unknown.map(k => labels[k]).join('、') + '覆盖未知'] : [])].join(' · ')
    heading.append(el('div', note ? 'tp-gap' : 'tp-ok', note || '已尝试扫描各来源，范围有限'))
    const tabs = el('div', 'tp-tabs')
    for (const [value, title] of [[false, '全部 ' + d.topic.total], [true, '未读 ' + d.topic.unread]]) {
      const b = button('', title, () => { if (unread !== value) void show(selected, value, true) })
      b.setAttribute('aria-pressed', String(unread === value))
      tabs.append(b)
    }
    heading.append(tabs)
    page.replaceChildren(heading)
    page.scrollTop = 0
    if (!d.items.length) {
      page.append(empty(unread ? '已收录的资料没有未读' : '没有可见条目', '这不能说明最近没有变化。'))
    } else {
      page.append(...d.items.map(card))
      if (d.limited) page.append(el('p', 'tp-dim', '只展示前 100 条。可在终端打开专题核对其余条目。'))
      foot.hidden = false
      updateFoot()
    }
    say.textContent = '已显示 ' + d.items.length + ' 条'
  }
  async function show(id, filter, keepFocus = false) {
    if (!view.open || !host.local()) return
    clearPage()
    selected = id
    unread = filter
    for (const b of list.querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.id === id))
    view.classList.add('tp-inside')
    page.focus()
    const d = await load({ id, unread: filter }, page, () => show(id, filter))
    if (!d || !view.open || !host.local() || selected !== id || unread !== filter) return
    detail = d
    const listed = names.findIndex(row => row.id === id)
    if (listed >= 0 && (names[listed].name !== d.topic.name || names[listed].total !== d.topic.total ||
      names[listed].unread !== d.topic.unread)) {
      names[listed] = d.topic
      showList()
      previous = [...list.querySelectorAll('button')].find(b => b.dataset.id === id)
    }
    render(d)
    if (keepFocus) page.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true })
  }
  get('tp-back').addEventListener('click', () => {
    invalidate()
    view.classList.remove('tp-inside')
    clearPage()
    intro()
    if (previous?.isConnected) previous.focus()
    else search.focus()
  })
  draft.addEventListener('click', () => {
    if (!detail || !view.open || !host.local() || !ready || !host.canFill()) return
    const text = '请核对编号为「' + selected + '」的专题中' + (unread ? '未读的' : '已收录的')
      + '资料，列出有依据的变化和仍需确认的事项。注明来源与扫描时间，不要刷新或改已读。'
    reset()
    host.fill(text)
  })
  open.addEventListener('click', () => {
    if (!host.local() || view.open) return
    host.prepare()
    view.showModal()
    intro()
    void browse()
  })
  search.addEventListener('input', showList)
  get('tp-close').addEventListener('click', reset)
  view.addEventListener('cancel', e => { e.preventDefault(); reset() })
  view.addEventListener('close', () => { if (!view.open) reset() })
  window.addEventListener('pagehide', reset)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() })
  open.hidden = !host.local()
  return { status, reset }
}
