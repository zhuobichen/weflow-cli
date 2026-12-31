/**
 * 机器模式的进程级 JSON 错误兜底（WP5）。
 *
 * 必须是入口的**第一个 import**：`bin/commands/*.ts` 在模块求值阶段就会调用
 * `resolveOutputRoot()`（生成选项默认值），输出目录不可写时会在任何 action 之前抛错；
 * 若等到入口正文才注册 handler，错误已经以裸堆栈打出去了，stdout 没有任何 JSON。
 *
 * 仅机器模式（`--json` / `--json-result` / `--format json` / `WEFLOW_OUTPUT_FORMAT=json`）
 * 生效；人类模式完全不变。信封不泄露绝对路径/堆栈（堆栈只写 stderr，供本地排查）。
 */
import { writeSync } from 'node:fs'

function machineMode(): boolean {
  const args = process.argv.slice(2)
  if (args.includes('--json') || args.includes('--json-result')) return true
  if (args.includes('--format=json')) return true
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--format' && String(args[i + 1] || '').trim().toLowerCase() === 'json') return true
  }
  return String(process.env.WEFLOW_OUTPUT_FORMAT || '').trim().toLowerCase() === 'json'
}

const FS_CODES = new Set(['EEXIST', 'ENOTDIR', 'EACCES', 'EROFS', 'EPERM', 'ENOSPC'])
let fired = false

export function failJsonOnce(err: any): never {
  if (fired) process.exit(1)
  fired = true
  const raw = String(err?.code || '')
  const isFs = FS_CODES.has(raw)
  const code = isFs ? 'OUTPUT_UNWRITABLE' : 'INTERNAL_ERROR'
  const error = isFs
    ? '输出目录不可写或路径冲突；请检查输出位置后重试'
    : '内部错误：命令执行中断（详情见 stderr）'
  try {
    if (err?.stack) process.stderr.write(String(err.stack).slice(0, 2000) + '\n')
  } catch { /* stderr 不可写也不影响 JSON 出口 */ }
  const line = JSON.stringify({ success: false, code, error }) + '\n'
  try { writeSync(1, line) } catch { try { process.stdout.write(line) } catch { /* 无输出可写 */ } }
  process.exit(1)
}

function install(): void {
  if (!machineMode()) return
  process.on('unhandledRejection', failJsonOnce)
  process.on('uncaughtException', failJsonOnce)
}

install()
