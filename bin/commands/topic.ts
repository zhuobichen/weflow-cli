/**
 * topic 命令域：专题空间。
 *
 * 核心对象是"一件正在进行的事"（数学建模竞赛 / 毕业论文 / 求职），而不是数据来源。
 * 所有来源都是本地只读（聊天 FTS、biz-daily、收藏、待办），不联网、不复制原始数据。
 * 逻辑全在 `scripts/topic_space.py`，这里只做参数转发与人类可读排版。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { runPythonCliJson } from '../cliHelpers.js'

interface TopicItem {
  key: string
  source: string
  /** 在完整可见列表里的位置（与 dismiss 的序号一致；--new 过滤视图沿用完整列表序号）。 */
  index?: number
  title?: string
  text?: string
  when?: number | null
  ref?: Record<string, unknown>
  why?: string
  read?: boolean
}

interface TopicSummary {
  id: string
  name: string
  status: string
  keywords: string[]
  talkers: string[]
  total: number
  newCount: number
  mode?: string
  lastScanAt?: string | null
  lastViewedAt?: string | null
  items?: TopicItem[]
}

interface TopicListResult {
  success: boolean
  dir: string
  topics: TopicSummary[]
}

interface TopicScanResult {
  success: boolean
  results: Array<{
    id: string
    name?: string
    new?: number
    total?: number
    bySource?: Record<string, number>
    errors?: string[]
    skipped?: string
  }>
}

const SRC_LABEL: Record<string, string> = {
  chat: '聊天',
  article: '公众号',
  todo: '待办',
  favorite: '收藏',
}

function fmtWhen(ts?: number | null): string {
  if (!ts) return '?'
  const d = new Date(ts * 1000)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function printTopic(t: TopicSummary, items: TopicItem[] | undefined, onlyNew: boolean): void {
  console.log(chalk.cyan(`\n专题：${t.name}（${t.id}） · ${t.status}`))
  console.log(chalk.gray(`  关键词：${(t.keywords || []).join('、') || '（无）'}  `
    + `联系人/群：${(t.talkers || []).join('、') || '（全部会话）'}`))
  console.log(chalk.gray(`  共 ${t.total} 条，未读 ${t.newCount} 条；`
    + `上次扫描：${t.lastScanAt || '从未'}`))
  if (onlyNew) console.log(chalk.cyan(`  —— 自上次查看以来新增 ${(items || []).length} 条 ——`))
  for (const [i, it] of (items || []).entries()) {
    const mark = it.read === false || (onlyNew && it.read !== true) ? ' [新]' : ''
    const num = typeof it.index === 'number' ? it.index : i + 1
    console.log(`  ${String(num).padStart(3)}.${mark} [${SRC_LABEL[it.source] || it.source}] `
      + `${fmtWhen(it.when)} ${String(it.title || '').slice(0, 60)}`)
    if (it.text) console.log(chalk.gray(`        ${String(it.text).slice(0, 120)}`))
    console.log(chalk.gray(`        key=${it.key}  ${it.why || ''}`))
  }
  if (!items?.length) console.log(chalk.gray('  （没有内容；先 topic scan）'))
  console.log('')
}

export function registerTopicCommands(program: Command): void {
  const topic = program
    .command('topic')
    .description('专题空间：围绕一件正在推进的事（比赛/论文/求职），跨来源（聊天/公众号/收藏/待办）'
      + '汇集信息；本地只读、不联网')

  topic
    .command('create <name>')
    .description('创建一个专题')
    .option('--keywords <list>', '关键词，逗号分隔（必填）')
    .option('--talkers <list>', '限定会话：显示名或 wxid 子串，逗号分隔（可省=全部会话）')
    .option('--json', '输出 JSON')
    .action(async (name: string, opts: any) => {
      const args = ['--json', 'create', '--name', name, '--keywords', opts.keywords || '',
        '--talkers', opts.talkers || '']
      const p = await runPythonCliJson<{ success: boolean; topic: TopicSummary }>('topic_space.py', args, {
        json: !!opts.json, code: 'TOPIC_FAILED', humanLabel: '创建专题失败',
      })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      console.log(chalk.green(`✓ 已创建专题「${p.topic.name}」（${p.topic.id}）`))
      console.log(chalk.gray(`  下一步：weflow-cli topic scan "${p.topic.name}"，然后 topic show "${p.topic.name}"`))
    })

  topic
    .command('list')
    .description('列出所有专题')
    .option('--json', '输出 JSON')
    .action(async (opts: any) => {
      const p = await runPythonCliJson<TopicListResult>('topic_space.py', ['--json', 'list'], {
        json: !!opts.json, code: 'TOPIC_FAILED', humanLabel: '读取专题失败',
      })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      console.log(chalk.cyan(`\n专题空间（${p.dir}）`))
      if (!p.topics.length) {
        console.log(chalk.gray('  （还没有专题。用 weflow-cli topic create "数学建模竞赛" --keywords 数学建模,校赛 创建）'))
      }
      for (const t of p.topics) {
        console.log(`  ${t.id.padEnd(24)} ${t.name}  [${t.status}]  ${t.total} 条（未读 ${t.newCount}）`)
      }
      console.log('')
    })

  topic
    .command('scan [name]')
    .description('扫描专题，把新出现的聊天/公众号/收藏/待办关联进来（增量；已看过的不重复收）')
    .option('--force', '连 paused / archived 状态的专题也扫')
    .option('--json', '输出 JSON')
    .action(async (name: string | undefined, opts: any) => {
      const args = ['--json', 'scan']
      if (name) args.push(name)
      if (opts.force) args.push('--force')
      const p = await runPythonCliJson<TopicScanResult>('topic_space.py', args, {
        json: !!opts.json, code: 'TOPIC_FAILED', humanLabel: '扫描失败',
      })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      for (const r of p.results) {
        if (r.skipped) { console.log(chalk.gray(`  - ${r.name}（${r.id}）：跳过（${r.skipped}）`)); continue }
        const src = Object.entries(r.bySource || {}).map(([k, v]) => `${SRC_LABEL[k] || k} +${v}`).join(' / ')
        console.log(chalk.green(`  + ${r.name}（${r.id}）：新增 ${r.new} 条，共 ${r.total} 条`)
          + chalk.gray(`（${src}）`))
        for (const e of r.errors || []) console.log(chalk.yellow(`      [WARN] ${e}`))
      }
    })

  topic
    .command('show <name>')
    .description('查看一个专题的内容；--new 只看自上次查看以来的新增（看完标已读）')
    .option('--new', '只看新增，并把它们标为已读')
    .option('--json', '输出 JSON')
    .action(async (name: string, opts: any) => {
      const args = ['--json', 'show', name]
      if (opts.new) args.push('--new')
      const p = await runPythonCliJson<{ success: boolean; topic: TopicSummary & { items: TopicItem[] } }>(
        'topic_space.py', args, {
          json: !!opts.json, code: 'TOPIC_NOT_FOUND', humanLabel: '读取专题失败',
        })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      printTopic(p.topic, p.topic.items, !!opts.new)
    })

  topic
    .command('dismiss <name> <item>')
    .description('把一条关联标为"不重要"（移出并记下，之后扫描不再加回）；item 传 key 或 show 里的序号（--new 视图沿用完整列表序号）')
    .option('--json', '输出 JSON')
    .action(async (name: string, item: string, opts: any) => {
      const p = await runPythonCliJson<{ success: boolean; topic: string; key: string }>(
        'topic_space.py', ['--json', 'dismiss', name, item], {
          json: !!opts.json, code: 'TOPIC_NOT_FOUND', humanLabel: '取消失败',
        })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      console.log(chalk.green(`✓ 已从专题 ${p.topic} 移出：${p.key}`))
    })

  topic
    .command('status <name> <status>')
    .description('设置专题状态：active | paused | archived（非 active 的不再被 scan）')
    .option('--json', '输出 JSON')
    .action(async (name: string, status: string, opts: any) => {
      const p = await runPythonCliJson<{ success: boolean; topic: string; status: string }>(
        'topic_space.py', ['--json', 'status', name, status], {
          json: !!opts.json, code: 'TOPIC_FAILED', humanLabel: '设置状态失败',
        })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      console.log(chalk.green(`✓ ${p.topic} → ${p.status}`))
    })

  topic
    .command('delete <name>')
    .description('删除一个专题（只删关联记录，不删原始聊天/文章/收藏/待办）')
    .option('--yes', '确认删除')
    .option('--json', '输出 JSON')
    .action(async (name: string, opts: any) => {
      const args = ['--json', 'delete', name]
      if (opts.yes) args.push('--yes')
      const p = await runPythonCliJson<{ success: boolean; topic: string; deleted: boolean }>(
        'topic_space.py', args, {
          json: !!opts.json, code: 'TOPIC_FAILED', humanLabel: '删除专题失败',
        })
      if (!p) return
      if (opts.json) { console.log(JSON.stringify(p)); return }
      console.log(chalk.green(`✓ 已删除专题 ${p.topic}（原始数据不受影响）`))
    })
}
