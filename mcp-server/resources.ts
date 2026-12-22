/**
 * MCP **Resources**（只读文档/日报的统一入口，2026-12 生态调研 P0-1）。
 *
 * 资源只暴露**已经生成在本机 output 根下的成品**（知识库总览、公众号日报），不直接查询微信库：
 * 查询类继续走工具（`wechat.get_daily` / `wechat.get_concept`），资源是给支持 Resources 的
 * 客户端用来"先挂上下文"的只读入口。URI 固定，不返回本机绝对路径。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { safeChildPath, safeDate } from '../src/utils/mcpSecurity.js'

const DAILY_DIR = 'biz-daily'

export interface StaticResource {
  uri: string
  name: string
  description: string
  mimeType: string
}

export interface ResourceTemplate {
  uriTemplate: string
  name: string
  description: string
  mimeType: string
}

export function listStaticResources(): StaticResource[] {
  return [
    {
      uri: 'weflow://vault/overview',
      name: '知识库总览',
      description: '公众号文章知识库的 00-Overview.md（output/wechat-vault/Wiki/）',
      mimeType: 'text/markdown',
    },
    {
      uri: 'weflow://daily/latest',
      name: '最新公众号日报',
      description: 'output/biz-daily 下最新一天的 README.md',
      mimeType: 'text/markdown',
    },
  ]
}

export function listResourceTemplates(): ResourceTemplate[] {
  return [
    {
      uriTemplate: 'weflow://daily/{date}',
      name: '指定日期公众号日报',
      description: 'YYYY-MM-DD；例如 weflow://daily/2026-01-01',
      mimeType: 'text/markdown',
    },
  ]
}

function latestDailyDate(root: string): string {
  const dir = join(root, DAILY_DIR)
  if (!existsSync(dir)) return ''
  const dates: string[] = []
  for (const name of readdirSync(dir)) {
    if (!safeDate(name)) continue
    try {
      if (statSync(join(dir, name)).isDirectory()) dates.push(name)
    } catch { /* 忽略单个坏条目 */ }
  }
  return dates.sort().reverse()[0] || ''
}

function readDaily(date: string, root: string): string {
  if (!safeDate(date)) throw new Error('日期格式应为 YYYY-MM-DD')
  const readme = safeChildPath(join(root, DAILY_DIR), join(date, 'README.md'))
  if (!readme || !existsSync(readme)) throw new Error(`未找到 ${date} 的公众号日报`)
  return readFileSync(readme, 'utf-8')
}

export interface ResourceContent {
  uri: string
  mimeType: string
  text: string
}

/** 读取一个资源；失败时抛出**不含本机路径**的错误。 */
export function readStaticResource(uri: string, root: string): ResourceContent {
  if (uri === 'weflow://vault/overview') {
    const path = join(root, 'wechat-vault', 'Wiki', '00-Overview.md')
    if (!existsSync(path)) throw new Error('知识库总览还不存在（先运行知识库相关命令生成 output/wechat-vault/Wiki/00-Overview.md）')
    return { uri, mimeType: 'text/markdown', text: readFileSync(path, 'utf-8') }
  }
  if (uri === 'weflow://daily/latest') {
    const date = latestDailyDate(root)
    if (!date) throw new Error('还没有公众号日报（先运行 weflow-cli daily）')
    return { uri, mimeType: 'text/markdown', text: readDaily(date, root) }
  }
  const prefix = 'weflow://daily/'
  if (uri.startsWith(prefix)) {
    const date = decodeURIComponent(uri.slice(prefix.length)).trim()
    return { uri, mimeType: 'text/markdown', text: readDaily(date, root) }
  }
  throw new Error('未知资源 URI（支持 weflow://vault/overview、weflow://daily/latest、weflow://daily/YYYY-MM-DD）')
}
