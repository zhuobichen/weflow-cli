/**
 * 调用级回执与写工具实现（Harness A–F）。
 *
 * 从 `assistantTools.ts` 拆出来：god-file 只许变小（`assistant-tools-split` 守卫），
 * 回执 helper、收藏读取（失败/未命中/仅摘要/正文 + 回执）、`save_memory` 与
 * `set_todo_status` 的写入确认都放在这里；`executeTool` 只留登记与调用点。
 */
import { chatService } from './chatService.js'
import { privacyGate } from './assistantPrivacy.js'
import { boundedToolInteger } from './assistantToolArgs.js'
import { runPythonJson } from './pythonBridge.js'
import { articleTextFromHtml, fetchArticleHtml, isSafeUrl } from './assistantToolText.js'
import {
  scopeFromKey, type Coverage, type Receipt, type ReadReceipt, type WriteReceipt,
} from './assistantReceipts.js'
import type { TodoListMeta, TodoMutationResult } from '../types/pythonOutputs.js'
import type { ToolContext } from './assistantTools.js'
import { memoryWriteRefused } from './assistantMemory.js'

/** 回执 scope：同一轮里同一规范化查询对象/来源/时间范围得到同一编号，不同查询分开。 */
export function receiptScope(tool: string, key: unknown): number {
  let body: string
  try { body = JSON.stringify(key) } catch { body = String(key) }
  return scopeFromKey(`${tool}|${body}`)
}

export function pushReceipt(ctx: ToolContext, r: Receipt): void {
  ;(ctx.receipts ??= []).push(r)
}

export function readReceipt(
  ctx: ToolContext, tool: string, scope: number, state: ReadReceipt['state'],
  coverage: Coverage, extra: { mayHaveMore?: boolean; fullText?: boolean; subject?: string } = {},
): void {
  const r: ReadReceipt = { kind: 'read', tool, scope, state, coverage }
  if (extra.mayHaveMore !== undefined) r.mayHaveMore = extra.mayHaveMore
  if (extra.fullText !== undefined) r.fullText = extra.fullText
  const subject = String(extra.subject ?? '').trim().slice(0, 80)
  if (subject) r.subject = subject
  pushReceipt(ctx, r)
}

export function writeReceipt(ctx: ToolContext, tool: string, scope: number,
                      effect: WriteReceipt['effect']): void {
  pushReceipt(ctx, { kind: 'write', tool, scope, effect })
}

/** 从工具边界渲染的覆盖附注反推覆盖等级（旧边界未给结构化字段时的兜底）。 */
export function coverageFromNote(note: string | undefined): Coverage {
  const s = String(note ?? '')
  if (s.includes('覆盖完整')) return 'complete'
  if (s.includes('覆盖不完整')) return 'partial'
  return 'unverified'
}

/** 与 executeTool 的 fail 同一个口径：优先根因，其次拼接，并过隐私脱敏。 */
function failText(what: string, result: { error?: string; stderr?: string }): string {
  const error = String(result.error ?? '').trim()
  const stderr = String(result.stderr ?? '').trim()
  const rootCause = (error + '\n' + stderr)
    .split(/[\n·|]+/)
    .map(s => s.trim())
    .find(s => /(Connection refused|ECONNREFUSED|连不上|timed out|超时|No such file|ModuleNotFound|Permission denied|ECONNRESET)/i.test(s))
  const { safe } = privacyGate.redact(rootCause || [error, stderr].filter(Boolean).join(' · '))
  return `(${what}${safe ? ': ' + safe.slice(0, 160) : ''})`
}

export async function readFavoriteTool(args: Record<string, any>, ctx: ToolContext): Promise<string> {
  await chatService.connect()
  const keyword = String(args.keyword || '')
  if (!keyword) return '(缺少 keyword 参数)'
  const maxChars = boundedToolInteger(args.max_chars, 3000, 6000, 'max_chars')
  const favScope = receiptScope('read_favorite', { keyword: keyword.trim() })
  // 失败 / 无匹配 / 只有摘要 / 取得正文：四种结果分别留回执，不能都压成一句"未找到"。
  let r: any
  try {
    r = await chatService.getFavorites({ keyword, limit: 5 })
  } catch (e: any) {
    const why = privacyGate.redact(String(e?.message ?? e)).safe.replace(/\s+/g, ' ').slice(0, 120)
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(收藏库读取失败：${why || '未知原因'}；读不到不能当作未找到)`
  }
  if (!r?.success) {
    const why = privacyGate.redact(String(r?.error ?? '')).safe.replace(/\s+/g, ' ').slice(0, 120)
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(收藏库读取失败：${why || '未知原因'}；读不到不能当作未找到)`
  }
  if (!r.favorites?.length) {
    readReceipt(ctx, 'read_favorite', favScope, 'miss', 'complete', { mayHaveMore: false, fullText: false, subject: keyword.trim() })
    return `(收藏中未找到「${keyword}」)`
  }
  const art = r.favorites.find((f: any) => f.link) || r.favorites[0]
  if (!art.link) {
    const txt = (art.desc || art.content || '').trim()
    if (!txt) {
      readReceipt(ctx, 'read_favorite', favScope, 'miss', 'complete', { mayHaveMore: false, fullText: false, subject: keyword.trim() })
      return `(「${art.title}」没有可读的链接和内容)`
    }
    // 只有摘要/描述：命中，但没有正文（fullText=false）。
    readReceipt(ctx, 'read_favorite', favScope, 'hit', 'complete', { mayHaveMore: false, fullText: false, subject: keyword.trim() })
    return `「${art.title || '无标题'}」内容:\n${txt.slice(0, maxChars)}`
  }
  if (!isSafeUrl(art.link)) {
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(链接不安全, 拒绝抓取: ${art.link.slice(0, 60)})`
  }
  // 微信内置浏览器 UA + Referer 绕 WAF（与 biz_daily.py 同策略）；
  // 这段与 fetch_article 是同一份实现——两处各写一份必然会漂
  let status = 0
  let html = ''
  try {
    const fetched = await fetchArticleHtml(art.link)
    status = fetched.status
    html = fetched.html
  } catch (e: any) {
    const why = privacyGate.redact(String(e?.message ?? e)).safe.replace(/\s+/g, ' ').slice(0, 100)
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(抓取失败：${why || '网络错误'}；没有取到正文)`
  }
  if (!html) {
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(抓取失败 HTTP ${status})`
  }
  const text = articleTextFromHtml(html, maxChars)
  if (html.includes('已被发布者删除')) {
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(「${art.title}」已被发布者删除)`
  }
  if (!text.trim() || (text.match(/[\u4e00-\u9fff]/g) || []).length < 20) {
    readReceipt(ctx, 'read_favorite', favScope, 'failed', 'unverified', { fullText: false, subject: keyword.trim() })
    return `(「${art.title}」正文提取失败, 可能是纯图片文章或已被删除)`
  }
  readReceipt(ctx, 'read_favorite', favScope, 'hit', 'complete', { mayHaveMore: false, fullText: true, subject: keyword.trim() })
  return `「${art.title || '无标题'}」(${art.source_name || '未知来源'}) 正文:\n${text}`
}

export function saveMemoryTool(args: Record<string, any>, ctx: ToolContext): string {
  const content = String(args.content || '').trim().slice(0, 60)
  const memScope = receiptScope('save_memory', { content })
  if (!content) {
    writeReceipt(ctx, 'save_memory', memScope, 'refused')
    return '(内容为空, 未保存)'
  }
  // 用户这一轮明确拒绝记忆（「不要记下来」「别写进记忆」…）：模型再调 save_memory 也拒绝，
  // 既不写内存也不写盘（WF27-21「拒绝后不落盘」）。
  if (String(ctx.userText ?? '').trim() && memoryWriteRefused(String(ctx.userText))) {
    writeReceipt(ctx, 'save_memory', memScope, 'refused')
    return '(用户已明确表示不要记下来，未保存)'
  }
  const beforeErr = ctx.memory.lastSaveError
  const added = ctx.memory.addFact(ctx.userId, content)
  const saveErr = ctx.memory.lastSaveError
  if (added) {
    if (saveErr) {
      // 内存里有了，但没写进磁盘：不能承诺重启后还在（Harness A–F）。
      writeReceipt(ctx, 'save_memory', memScope, 'unknown')
      if (ctx.turnState) ctx.turnState.memorySaveFailed = true
      const why = privacyGate.redact(saveErr).safe.slice(0, 100)
      return `(没有保存成功：${why}；这条只在当前进程内存里，重启后可能丢失——不能告诉用户已经稳妥记住)`
    }
    writeReceipt(ctx, 'save_memory', memScope, 'changed')
    return '(已存入长期记忆)'
  }
  if (saveErr) {
    writeReceipt(ctx, 'save_memory', memScope, 'unknown')
    if (ctx.turnState) ctx.turnState.memorySaveFailed = true
    const why = privacyGate.redact(saveErr).safe.slice(0, 100)
    return `(与已有记忆重复，但落盘仍失败：${why}；重启后可能丢失)`
  }
  if (beforeErr) {
    // 上一次内存有、盘上没有；这次重试把盘写成了——磁盘状态确实变了。
    writeReceipt(ctx, 'save_memory', memScope, 'changed')
    return '(已存入长期记忆)'
  }
  writeReceipt(ctx, 'save_memory', memScope, 'unchanged')
  return '(与已有记忆重复, 未保存)'
}

export async function setTodoStatusTool(args: Record<string, any>, ctx: ToolContext): Promise<string> {
  const status = String(args.status || '')
  if (status !== 'done' && status !== 'pending') {
    writeReceipt(ctx, 'set_todo_status',
      receiptScope('set_todo_status', { id: args.id, status }), 'refused')
    return '(参数错误: status 只能是 done（已完成）或 pending（取消完成）)'
  }
  const id = String(args.id || '').trim()
  const task = String(args.task || '').trim()
  const todoScope = receiptScope('set_todo_status', { id, task, status })
  const userText = String(ctx.userText ?? '')
  if (!id && !task) {
    writeReceipt(ctx, 'set_todo_status', todoScope, 'refused')
    return '(参数错误: 要给 id 或 task 指到哪一条待办)'
  }
  // C（Harness A–F）：写入回执只能来自实际执行分支。先把"目标是否唯一、是否用户明确选定"
  // 核清楚：模型在用户尚未确认的多条同名候选里自行挑 id 时必须拒绝，不能悄悄改一条。
  const normTodo = (s: unknown) => String(s || '').replace(/\s+/g, '')
  const listTodos = async (): Promise<any[] | null> => {
    const listed = await runPythonJson<TodoListMeta | Array<Record<string, unknown>>>(
      'extract_todos.py', ['list', '--json'])
    if (!listed.ok) return null
    return Array.isArray(listed.data) ? listed.data : (listed.data?.items || [])
  }
  const taskCandidates = (items: any[]): any[] => {
    // 用户原话里引号括起来的词（"把「牛奶」那条…"）优先；没引号只认原话直接写出的完整任务名。
    const quoted = userText.match(/[「『"“]([^」』"”]{1,30})[」』"”]/)?.[1]?.trim() || ''
    if (quoted) return items.filter(t => normTodo(t?.task).includes(normTodo(quoted)))
    const flatUser = normTodo(userText)
    return items.filter(t => {
      const name = normTodo(t?.task)
      return name.length >= 2 && flatUser.includes(name)
    })
  }
  const userGaveId = (target: string): boolean => {
    if (!target) return false
    if (userText.includes(target)) return true
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(userText)
  }
  let target = id
  let listedItems: any[] | null = null
  if (!target) {
    // 按任务文字找：**只认唯一**。命中 0 条或 ≥2 条都拒绝——
    // 猜错条目比拒绝更糟（用户会以为自己的待办被改了，而改的是另一条）
    listedItems = await listTodos()
    if (!listedItems) {
      writeReceipt(ctx, 'set_todo_status', todoScope, 'unknown')
      return '(待办读取失败，未修改任何待办；请稍后重试)'
    }
    const hit = listedItems.filter(t => normTodo(t.task).includes(normTodo(task)))
    if (!hit.length) {
      writeReceipt(ctx, 'set_todo_status', todoScope, 'refused')
      return `(没有任务文字包含「${task}」的待办)`
    }
    if (hit.length > 1) {
      if (ctx.turnState) {
        ctx.turnState.todoAmbiguous = {
          ids: hit.slice(0, 5).map(t => String(t.id ?? '')).filter(Boolean), task,
        }
      }
      writeReceipt(ctx, 'set_todo_status', todoScope, 'refused')
      return `(「${task}」匹配到 ${hit.length} 条待办，不能确定是哪一条，请用 id 指定:\n`
        + hit.slice(0, 5).map(t => `· ${t.task}${t.id ? `（id: ${t.id}）` : ''}`).join('\n') + ')'
    }
    if (!hit[0].id) {
      writeReceipt(ctx, 'set_todo_status', todoScope, 'refused')
      return '(这条待办没有 id——本机的待办文件格式比预期旧，请在电脑上用 `todos done` 处理)'
    }
    target = String(hit[0].id)
  } else {
    // 始终列一次：既核对"是否在多个同名候选里自行挑选"，也拿到修改前状态区分已改/未改。
    listedItems = await listTodos()
    if (!listedItems) {
      writeReceipt(ctx, 'set_todo_status', todoScope, 'unknown')
      return '(待办读取失败，无法核对目标，本次未修改)'
    }
    if (!userGaveId(target)) {
      const prior = ctx.turnState?.todoAmbiguous
      if (prior && prior.ids.includes(target)) {
        writeReceipt(ctx, 'set_todo_status', todoScope, 'refused')
        return `(「${prior.task}」匹配到多条待办，用户还没有确认是哪一条，不能自行挑选 id（${target}）。`
          + '请先把候选列给用户、问清要改哪一条，再按用户指定的 id 操作；本次未修改。)'
      }
      const refs = taskCandidates(listedItems)
      if (refs.length > 1 && refs.some(t => String(t.id) === target)) {
        if (ctx.turnState) {
          ctx.turnState.todoAmbiguous = {
            ids: refs.slice(0, 5).map(t => String(t.id ?? '')).filter(Boolean),
            task: String(refs[0]?.task ?? ''),
          }
        }
        writeReceipt(ctx, 'set_todo_status', todoScope, 'refused')
        return `(用户指的是「${refs[0]?.task || ''}」这一类，匹配到 ${refs.length} 条待办，尚未确认是哪一条，`
          + `不能自行挑选 id（${target}）。请先列出候选并问清用户，再按其指定操作；本次未修改:\n`
          + refs.slice(0, 5).map(t => `· ${t.task}（id: ${t.id}）`).join('\n') + ')'
      }
    }
  }
  // 修改前状态：用来区分「改成了」和「本来就是」；拿不到就按脚本返回的 changed/status 判。
  const beforeItem = listedItems?.find(t =>
    String(t.id ?? '') === target || String(t.id ?? '').startsWith(target))
  const beforeStatus = typeof beforeItem?.status === 'string' ? beforeItem.status : undefined
  const r = await runPythonJson<TodoMutationResult>('extract_todos.py',
    [status === 'done' ? 'done' : 'undone', target, '--json'])
  if (!r.ok) {
    // 非零退出不能单独当作"没写成"：脚本可能中途失败，结果不明。
    writeReceipt(ctx, 'set_todo_status', todoScope, 'unknown')
    return failText(status === 'done' ? '标记完成失败' : '取消完成失败', r)
  }
  const data: any = r.data ?? {}
  const afterStatus = typeof data.status === 'string' ? data.status
    : typeof data.todo?.status === 'string' ? data.todo.status : undefined
  let effect: 'changed' | 'unchanged' | 'refused' | 'unknown'
  if (data.success === false) effect = 'refused'
  else if (data.changed === true) effect = beforeStatus === status ? 'unchanged' : 'changed'
  else if (data.changed === false) effect = 'unchanged'
  else if (afterStatus !== undefined) {
    effect = afterStatus !== status ? 'refused' : (beforeStatus === status ? 'unchanged' : 'changed')
  } else effect = 'unknown'
  writeReceipt(ctx, 'set_todo_status', todoScope, effect)
  if (effect === 'refused') {
    return `(未修改：没有找到 id 为 ${target} 的待办，或脚本拒绝了这次修改)`
  }
  if (effect === 'unknown') {
    return `(结果不明：已请求修改 ${target}，但脚本没有返回可核对的结果；请用 get_todos 核对或在电脑上检查)`
  }
  // 括号开头 = "没有产出内容"（本仓的约定，见 producedContent）：这条只报告动作做成了
  return status === 'done' ? `(已标记完成: ${target})` : `(已取消完成标记: ${target})`
}
