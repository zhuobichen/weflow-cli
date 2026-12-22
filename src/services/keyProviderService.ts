/**
 * 取钥 provider 插件层（P1-5）的 Node 侧包装。
 *
 * provider 是**用户自己在 config.json 的 `keyProviders` 里配置的本地命令**（默认空 = 关闭）；
 * 内置取钥路径保持原样，provider 只在需要时由调用方显式链式调用。协议与校验在
 * `scripts/key_provider.py`；本模块只做解析/调用/结果收敛：
 * - 密钥只在 `resolveProviderKey()` 的返回值里交给调用方（调用方用 configService 加密写入，
 *   不打印、不写日志）；错误文案**不回显** provider 的 stdout/stderr，避免密钥被带进错误/日志。
 * - 纯函数 `parseKeyProviders` 可单测；`run` 可注入（测试不 spawn）。
 */
import { runPythonJson } from './pythonBridge.js'

export interface KeyProviderEntry {
  id: string
  command: string
  args: string[]
  platforms: string[]
  wechatVersions: string[]
}

export interface KeyProviderParse {
  valid: KeyProviderEntry[]
  invalid: Array<{ id: string; reason: string }>
}

const PLATFORM_NAMES = new Set(['win32', 'darwin', 'linux'])

/** 解析配置里的 keyProviders（字符串 JSON 或数组）；与 scripts/key_provider.py 的校验保持一致。 */
export function parseKeyProviders(raw: unknown): KeyProviderParse {
  if (raw === undefined || raw === null || raw === '') return { valid: [], invalid: [] }
  let data: unknown
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return { valid: [], invalid: [{ id: '', reason: 'keyProviders 不是合法 JSON' }] }
  }
  if (!Array.isArray(data)) return { valid: [], invalid: [{ id: '', reason: 'keyProviders 必须是数组' }] }
  const valid: KeyProviderEntry[] = []
  const invalid: Array<{ id: string; reason: string }> = []
  data.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      invalid.push({ id: `#${index}`, reason: '条目不是对象' })
      return
    }
    const obj = item as Record<string, unknown>
    const id = String(obj.id ?? '').trim()
    const command = obj.command
    const args = obj.args ?? []
    const platforms = obj.platforms ?? []
    const wechatVersions = obj.wechatVersions ?? []
    let reason = ''
    if (!id) reason = '缺少 id'
    else if (typeof command !== 'string' || !command.trim()) reason = '缺少 command'
    else if (!Array.isArray(args) || !args.every(a => typeof a === 'string')) reason = 'args 必须是字符串数组'
    else if (!Array.isArray(platforms) || !platforms.every(p => typeof p === 'string')) reason = 'platforms 必须是字符串数组'
    else if (!Array.isArray(wechatVersions) || !wechatVersions.every(v => typeof v === 'string')) reason = 'wechatVersions 必须是字符串数组'
    else if (platforms.length > 0 && !platforms.some(p => PLATFORM_NAMES.has(p))) reason = 'platforms 只支持 win32/darwin/linux'
    if (reason) {
      invalid.push({ id: id || `#${index}`, reason })
      return
    }
    valid.push({
      id,
      command: String(command).trim(),
      args: args as string[],
      platforms: platforms as string[],
      wechatVersions: wechatVersions as string[],
    })
  })
  return { valid, invalid }
}

export function countKeyProviders(raw: unknown): number {
  return parseKeyProviders(raw).valid.length
}

export interface ProviderStatusResult {
  success: boolean
  count?: number
  providers?: Array<{
    id: string
    platforms: string[]
    wechatVersions: string[]
    commandConfigured: boolean
    commandFound: boolean
  }>
  invalid?: Array<{ id: string; reason: string }>
  error?: string
}

export interface ProviderResolveResult {
  success: boolean
  providerId?: string
  db?: string
  key?: string
  salt?: string
  error?: string
  code?: string
  attempted?: Array<{ id: string; result: string }>
}

export async function providerStatus(run: typeof runPythonJson = runPythonJson): Promise<ProviderStatusResult> {
  const r = await run<ProviderStatusResult>('key_provider.py', ['--status', '--json'], { timeoutMs: 30_000 })
  if (!r.ok || !r.data) {
    return { success: false, error: '取钥 provider 状态获取失败（详情在本机，未回显）' }
  }
  return r.data
}

/** 调用 provider 链；返回的 key/salt 只交给调用方保存，本函数不打印/不写日志。 */
export async function resolveProviderKey(
  opts: { dbPath?: string; version?: string; platform?: string; timeoutMs?: number } = {},
  run: typeof runPythonJson = runPythonJson,
): Promise<ProviderResolveResult> {
  const args = [
    '--resolve', '--json',
    '--version', String(opts.version || ''),
    '--platform', String(opts.platform || process.platform),
  ]
  if (opts.dbPath) args.push('--db', String(opts.dbPath))
  const timeoutMs = opts.timeoutMs ?? 20_000
  if (timeoutMs > 0) args.push('--timeout', String(Math.max(1, Math.min(120, Math.round(timeoutMs / 1000)))))
  const r = await run<ProviderResolveResult>('key_provider.py', args, { timeoutMs: timeoutMs + 5_000 })
  if (!r.ok || !r.data) {
    return { success: false, code: 'PROVIDER_FAILED', error: '取钥 provider 调用失败（详情在本机，未回显）' }
  }
  return r.data
}
