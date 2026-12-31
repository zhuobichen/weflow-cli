/**
 * CLI 共享运行时（WP4）：从 bin/weflow-cli.ts 抽出的跨域 helper。
 * 仅跨多个命令域复用的函数/常量放这里；域内私有 helper 留在对应 bin/commands/*.ts。
 */
import chalk from 'chalk'
import { prompt } from '../src/utils/interactivePrompt.js'
import { join } from 'path'
import { existsSync, readFileSync, unlinkSync } from 'fs'
import { homedir, tmpdir } from 'os'
import { configService } from '../src/services/configService.js'
import { mergeKeyMap, ntPathsFromScan } from '../src/utils/keyMapMerge.js'
import { type PipelineStepResult } from './outputReceipts.js'
import { getPythonCommand } from '../src/utils/python.js'
import { createPythonProcessEnv, safeSubprocessError } from '../src/utils/pythonProcessEnv.js'
import { pythonFailureMessage, runPythonCli } from './cliHelpers.js'
import { resolvePackageRoot } from './cliShared.js'

/**
 * 解出这一轮该用哪个 AI key。
 *
 * **必须只有这一处。** 2026-11-15 换到千问时踩过：`daily` 与另一条路径各自写了一份
 * `get('deepseekApiKey')`，只改了一处，于是 `daily` 把 DeepSeek 的 key 发去了
 * 通义端点——373 篇摘要全部 HTTP 401，而失败被主循环的兜底吞掉，产物看起来
 * "有摘要、但主题全变成默认值"。这种错法不报错，只能靠人肉对比两天的 md 才发现。
 *
 * 顺序：显式参数 > 环境变量 > （配了 aiBaseUrl 时）aiApiKey > deepseekApiKey。
 * 配了 aiBaseUrl 却没配 aiApiKey 时仍退回 deepseekApiKey——那是"换端点不换 key"
 * 的老用法，不能因为新增字段就把它弄坏。
 */
export function resolveAiKey(explicit?: string): string {
  const picked = explicit || process.env.DEEPSEEK_API_KEY
    || (configService.get('aiBaseUrl') ? configService.get('aiApiKey') : '')
    || configService.get('deepseekApiKey') || ''
  return picked
}

/** D2：pipeline 用私有环境变量把本次各步骤结果写到临时 JSON（不改公开参数/协议）。 */
export function makePipelineResultFile(): string {
  return join(tmpdir(), `weflow-pipeline-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`)
}

export function readPipelinePayload(file: string): {
  steps?: PipelineStepResult[]; success?: boolean; cleanup?: unknown; failedSteps?: string[]
} | undefined {
  try {
    if (!existsSync(file)) return undefined
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!data || typeof data !== 'object') return undefined
    return {
      ...(Array.isArray(data.steps) ? { steps: data.steps } : {}),
      ...(typeof data.success === 'boolean' ? { success: data.success } : {}),
      ...(data.cleanup !== undefined ? { cleanup: data.cleanup } : {}),
      ...(Array.isArray(data.failedSteps) ? { failedSteps: data.failedSteps } : {}),
    }
  } catch { return undefined }
}

export function removeTempFile(file: string): void {
  try { unlinkSync(file) } catch { /* 临时文件清理失败不影响结果 */ }
}

export const PIPELINE_STEP_LABELS: Record<string, string> = {
  ok: '完成', failed: '失败', skipped: '跳过', not_requested: '未请求',
}

export function formatPipelineSteps(steps: PipelineStepResult[]): string[] {
  const mark: Record<string, string> = { ok: '✓', failed: '✗', skipped: '-', not_requested: '·' }
  return steps.map(step => {
    const status = String(step.status || '')
    const label = PIPELINE_STEP_LABELS[status] || status || '未知'
    return `  ${mark[status] || '?'} ${step.name || step.id || ''} · ${label}`
  })
}

/**
 * Version reported by `--version` and `capabilities`.
 *
 * Read from package.json instead of written here. A literal has to be updated
 * by hand on every release, and when that is forgotten `--version` lies about
 * what is installed - which is exactly what happened: the 1.6.0 package
 * shipped a hardcoded `1.5.1`, so a user's bug report could not be told apart
 * from a stale install, and diagnosing it needed a clean install to disprove.
 */
export function resolveCliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(resolvePackageRoot(), 'package.json'), 'utf8'))
    return String(pkg.version || '0.0.0')
  } catch {
    return '0.0.0'
  }
}

export const CLI_VERSION = resolveCliVersion()

export async function runConfirmedPythonMutation(options: {
  action: string
  script: string
  args: string[]
  cliOptions: { dryRun?: boolean; yes?: boolean; json?: boolean }
  preview: Record<string, unknown>
  confirmationMessage: string
  apiKey?: string
  apiKeyVariable?: string
  timeout?: number
}): Promise<void> {
  const preview = { success: true, dryRun: true, action: options.action, ...options.preview }
  if (options.cliOptions.dryRun) {
    if (options.cliOptions.json) console.log(JSON.stringify(preview))
    else console.log(chalk.cyan(options.confirmationMessage.replace(/^确认/, '预览：')))
    return
  }
  if (!options.cliOptions.yes) {
    if (options.cliOptions.json) {
      console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'CONFIRMATION_REQUIRED' }))
      process.exit(1)
    }
    const { confirmed } = await prompt([{
      type: 'confirm',
      name: 'confirmed',
      message: options.confirmationMessage,
      default: false,
    }])
    if (!confirmed) {
      console.log(chalk.gray('已取消'))
      return
    }
  }

  const { runPythonScriptAt } = await import('../src/services/pythonBridge.js')
  const result = await runPythonScriptAt(options.script, options.args, {
    timeoutMs: options.timeout || 120_000,
    env: options.apiKey ? { [options.apiKeyVariable || 'DEEPSEEK_API_KEY']: options.apiKey } : undefined,
  })
  if (result.ok) {
    if (options.cliOptions.json) console.log(JSON.stringify({ success: true, action: options.action }))
    else if (result.stdout) process.stdout.write(result.stdout.endsWith('\n') ? result.stdout : result.stdout + '\n')
    return
  }
  const detail = [result.error, result.stderr.trim()].filter(Boolean).join('\n')
  if (options.cliOptions.json) {
    console.log(JSON.stringify({ success: false, code: 'PYTHON_MUTATION_FAILED', action: options.action,
                                error: safeSubprocessError(new Error(detail)) }))
  } else {
    console.error(chalk.red(`\n✗ ${safeSubprocessError(new Error(detail))}`))
  }
  process.exit(1)
}

/**
 * 尝试从 WeFlow 桌面版配置中读取已保存的密钥
 */
export function tryReadWeFlowKey(): string | null {
  const candidates = [
    join(homedir(), 'AppData', 'Roaming', 'WeFlow', 'WeFlow-config.json'),
    join(homedir(), 'AppData', 'Roaming', 'weflow', 'WeFlow-config.json'),
    join(homedir(), '.weflow', 'config.json'),
  ]

  for (const configPath of candidates) {
    try {
      if (!existsSync(configPath)) continue
      const raw = readFileSync(configPath, 'utf8')
      const config = JSON.parse(raw)

      // WeFlow 使用 electron-store，decryptKey 可能是明文或加密的
      let key = config.decryptKey || ''
      // 如果是 lock: 前缀，说明是加密的，无法直接使用
      if (typeof key === 'string' && key.startsWith('lock:')) {
        continue
      }
      // 如果是 safe: 前缀，说明是 safeStorage 加密的，也无法直接使用
      if (typeof key === 'string' && key.startsWith('safe:')) {
        continue
      }
      // 明文 key
      if (typeof key === 'string' && key.length === 64) {
        return key
      }

      // 检查 wxidConfigs 中的 key
      const wxidConfigs = config.wxidConfigs || {}
      for (const [_wxid, cfg] of Object.entries(wxidConfigs) as [string, any][]) {
        const cfgKey = cfg.decryptKey || ''
        if (typeof cfgKey === 'string' && cfgKey.length === 64 && !cfgKey.startsWith('lock:') && !cfgKey.startsWith('safe:')) {
          return cfgKey
        }
      }
    } catch {
      continue
    }
  }
  return null
}

// ---- 内存扫描（不注入 DLL、不等数据库打开事件）----
// 4.x 的连接是常驻的：点开聊天/朋友圈不会再 open 一次，等事件的路径在"没重启过客户端"时
// 永远等不到（实测 180 秒 1451 次轮询为空）。所以凡是"取密钥"，都先试这条。
export async function scanKeysViaMemory(budgetSec = 120): Promise<any | null> {
  const { execFile: execFileAsync } = await import('child_process')
  const { promisify: promisifyFn } = await import('util')
  const scriptPath = join(resolvePackageRoot(), 'scripts', 'dbkey_scan.py')
  const argv = [scriptPath, '--json', '--time-budget', String(budgetSec)]
  // 显式把库目录传过去。脚本自己从配置推的路径曾只认 wxid_* 前缀 + 默认布局，
  // 自定义微信号 / 自定义数据目录上直接推空、exit 1 —— init 那 4.66 秒里
  // "内存扫描"根本没跑（issue #9/#13 第二轮）。这里用 init 已写好的 dbPath+wxid。
  const cfgDbPath = configService.get('dbPath')
  const cfgWxid = configService.get('wxid')
  let storageArg = ''
  if (cfgDbPath && cfgWxid) {
    const p = join(cfgDbPath, cfgWxid, 'db_storage')
    if (existsSync(p)) storageArg = p
  }
  if (!storageArg && cfgDbPath) storageArg = cfgDbPath
  if (storageArg) argv.push('--db-storage', storageArg)
  const lastJson = (stdout: unknown): any | null => {
    const lines = String(stdout ?? '').split(String.fromCharCode(10)).filter((x) => x.trim())
    try { return JSON.parse(lines.length ? lines[lines.length - 1] : '{}') } catch { return null }
  }
  try {
    const { stdout } = await promisifyFn(execFileAsync)(getPythonCommand(), argv, {
      timeout: (budgetSec + 60) * 1000,
      maxBuffer: 8 * 1024 * 1024,
      env: createPythonProcessEnv({}),
    })
    return lastJson(stdout)
  } catch (e: any) {
    // 失败不能吞成 null：脚本 exit 1 时 stdout 里仍有结构化 error（找不到 db_storage /
    // 没有 Weixin.exe / 没有候选通过校验）。吞掉它，用户看到的就只有"未知原因"，
    // 与真实原因（往往是路径没推对，不是密钥不在内存里）完全对不上。
    const parsed = lastJson(e?.stdout)
    if (parsed && typeof parsed === 'object') return { ok: false, ...parsed }
    return { ok: false, error: pythonFailureMessage(e, '内存扫描失败') }
  }
}

/** 把扫描结果落进配置：dbKeyMap + ntKey/ntSalt + ntDbPath/contactDbPath（空值才写）。 */
export function applyScannedKeys(r: any): number {
  if (!r || !r.ok || !r.keys) return 0
  const count = Object.keys(r.keys).length
  if (count === 0) return 0
  // 合并而不是覆盖：多账号的库各自一套 salt，同一个 dbKeyMap 能装下所有账号；
  // 覆盖会让"刚扫过 A、又扫 B"时把 A 的密钥抹掉（切回 A 就得重扫）。
  configService.set('dbKeyMap', JSON.stringify(mergeKeyMap(configService.get('dbKeyMap'), r.keys)))
  if (r.primary && !configService.get('ntKey') && !configService.get('ntSalt')) {
    configService.set('ntSalt', String(r.primary.salt))
    configService.set('ntKey', String(r.primary.key))
  }
  // 优先用扫描解析出的真实路径补 ntDbPath/wxid/contactDbPath（issue #24，见 ntPathsFromScan）。
  const fill = ntPathsFromScan(r, {
    wxid: configService.get('wxid'), ntDbPath: configService.get('ntDbPath'),
    contactDbPath: configService.get('contactDbPath'), dbPath: configService.get('dbPath'),
  }, existsSync, join)
  if (fill.wxid) configService.set('wxid', fill.wxid)
  if (fill.ntDbPath) configService.set('ntDbPath', fill.ntDbPath)
  if (fill.contactDbPath) configService.set('contactDbPath', fill.contactDbPath)
  // 联系人库走的是 contactKey/contactSalt 这条独立路径，**不查 dbKeyMap**：
  // 少了这两个字段，contacts 与 sessions 的昵称会静默退回成 wxid/群 id。
  if (!configService.get('contactKey') || !configService.get('contactSalt')) {
    const contactPath = configService.get('contactDbPath')
    if (contactPath && existsSync(contactPath)) {
      try {
        const salt = readFileSync(contactPath).subarray(0, 16).toString('hex')
        const key = (r.keys as Record<string, string>)[salt]
        if (key) {
          configService.set('contactSalt', salt)
          configService.set('contactKey', key)
        }
      } catch { /* 读不到库头就交给后面的命令自己报 */ }
    }
  }
  return count
}

// 辅助函数
  export async function runPythonCmd(script: string, args: string[], apiKey?: string, apiKeyVariable = 'DEEPSEEK_API_KEY',
                              extraEnv?: Record<string, string>) {
    const env = { ...(apiKey ? { [apiKeyVariable]: apiKey } : {}), ...(extraEnv || {}) }
    await runPythonCli(script, args, {
      code: 'PYTHON_COMMAND_FAILED',
      humanLabel: '执行失败',
      timeoutMs: 120_000,
      env: Object.keys(env).length ? env : undefined,
    })
  }

// Helper: run a Python script
  export async function runPython(script: string, args: string[], apiKey?: string): Promise<void> {
    await runPythonCli(join(resolvePackageRoot(), script), args, {
      code: 'PYTHON_COMMAND_FAILED',
      humanLabel: '执行失败',
      timeoutMs: 120_000,
      env: apiKey ? { DEEPSEEK_API_KEY: apiKey } : undefined,
    })
  }
