/**
 * MCP **Prompts**（可复用的提示词模板，2026-12 生态调研 P0-1）。
 *
 * 只是提示词文本，不直接执行工具；参数做长度与格式校验，避免把超长/越界内容拼进提示。
 * 涉及会发到云端的工具（`who_owes_reply` 等）时，模板里明确提醒需要用户确认。
 */
import { safeDate } from '../src/utils/mcpSecurity.js'
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js'

export interface PromptArgument {
  name: string
  description: string
  required?: boolean
}

export interface PromptDescriptor {
  name: string
  description: string
  arguments: PromptArgument[]
}

export type PromptMessageResult = GetPromptResult

function cleanArg(value: unknown, max = 120): string {
  return String(value ?? '').trim().slice(0, max)
}

function requireArg(args: Record<string, string> | undefined, name: string): string {
  const value = cleanArg(args?.[name])
  if (!value) throw new Error(`缺少必填参数 ${name}`)
  return value
}

export function listStaticPrompts(): PromptDescriptor[] {
  return [
    {
      name: 'daily_brief',
      description: '把某天的公众号日报整理成简报（用 wechat.get_daily 读取）',
      arguments: [{ name: 'date', description: 'YYYY-MM-DD，缺省为最新一天', required: false }],
    },
    {
      name: 'chat_brief',
      description: '整理某会话近况：待回复、答应过的事、待确认的问题（每条带原话）',
      arguments: [
        { name: 'contact', description: '会话名称或 ID', required: true },
        { name: 'since', description: '时间范围，如 7d / 30d（默认 7d）', required: false },
      ],
    },
    {
      name: 'concept_lesson',
      description: '讲清一个概念页，并串起它与相关概念的关系',
      arguments: [{ name: 'name', description: '概念名', required: true }],
    },
    {
      name: 'who_owes_reply',
      description: '看看谁在等我回话（注意：会把部分会话文本发给云端判断模型，需要用户确认）',
      arguments: [{ name: 'days', description: '最近多少天（默认 14）', required: false }],
    },
    {
      name: 'annual_report',
      description: '生成某年的本地年度报告统计（用 wechat.annual_report；纯本地、不调用 AI）',
      arguments: [{ name: 'year', description: '年份 YYYY（默认今年）', required: false }],
    },
  ]
}

export function getStaticPrompt(name: string, args?: Record<string, string>): PromptMessageResult {
  if (name === 'daily_brief') {
    const date = cleanArg(args?.date, 20)
    if (date && !safeDate(date)) throw new Error('date 必须是有效的 YYYY-MM-DD 日期')
    const text = date
      ? `请用 wechat.get_daily 读取 ${date} 的公众号日报，按主题分组挑出 3-5 条最值得看的，记下来源与原文链接。只依据返回内容，不要编造。`
      : '请用 wechat.get_daily 读取最新一天的公众号日报，按主题分组挑出 3-5 条最值得看的，记下来源与原文链接。只依据返回内容，不要编造。'
    return { description: '公众号日报简报', messages: [{ role: 'user', content: { type: 'text', text } }] }
  }
  if (name === 'chat_brief') {
    const contact = requireArg(args, 'contact')
    const since = cleanArg(args?.since, 20) || '7d'
    if (!/^(?:\d{1,4}(?:d|h|w|m|y)|[0-9]{4}-[0-9]{2}-[0-9]{2})$/.test(since)) {
      throw new Error('since 要写成相对时间（如 7d / 12h / 2w）或 YYYY-MM-DD')
    }
    const text = `请只读本机数据，用 wechat.search_messages 或 wechat.get_messages 读取与「${contact}」近 ${since} 的消息，整理：还没回的事、答应过的事、待确认的问题。每条给原话与时间；查不到就直说，不要编。`
    return { description: '会话近况简报', messages: [{ role: 'user', content: { type: 'text', text } }] }
  }
  if (name === 'concept_lesson') {
    const concept = requireArg(args, 'name')
    const text = `请用 wechat.get_concept 读取「${concept}」的概念页，再用 wechat.trace_concepts 查它到相关概念的路径，用 5 句话讲清它是什么、和什么相连。只依据返回内容。`
    return { description: '概念讲解', messages: [{ role: 'user', content: { type: 'text', text } }] }
  }
  if (name === 'who_owes_reply') {
    const days = cleanArg(args?.days, 6) || '14'
    if (!/^\d{1,3}$/.test(days)) throw new Error('days 必须是 1-999 的整数')
    const text = `如果用户同意把部分会话文本发给云端判断模型，请带 confirm:true 调用 wechat.who_owes_reply（days: ${days}），把结果按等待最久的会话排序并给出建议；如果用户没同意，先只说明这个工具会外发什么，不要调用。`
    return { description: '待回复会话检查', messages: [{ role: 'user', content: { type: 'text', text } }] }
  }
  if (name === 'annual_report') {
    const raw = cleanArg(args?.year, 6)
    const year = raw || String(new Date().getFullYear())
    if (!/^\d{4}$/.test(year) || Number(year) < 1970 || Number(year) > 2100) {
      throw new Error('year 必须是 1970-2100 的年份（YYYY）')
    }
    const text = `请调用 wechat.annual_report（year: ${year}）获取本地年度统计，按：活跃天数/最长连续/夜猫比例、高峰时段、月度趋势、消息类型与常用表情、最常聊的私聊/群、回复时长（若为 null 就说明本地库缺少自己的 sender id）组织一段 200-300 字的总结。只依据返回数据，不要编造；不要生成或发送任何文件。`
    return { description: '年度报告统计', messages: [{ role: 'user', content: { type: 'text', text } }] }
  }
  throw new Error('未知提示词（支持 daily_brief、chat_brief、concept_lesson、who_owes_reply、annual_report）')
}
