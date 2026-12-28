#!/usr/bin/env node
/**
 * 索引覆盖守卫（F 卡，2026-12-28 审阅）：
 * `docs/COMMANDS.md` 的「按目的选入口」+ 附录必须覆盖**运行时真实存在**的每个顶层命令
 * （不含 Commander 内建的 `help`）。
 *
 * 为什么从 `--help` 取而不是抄一份常量：83 这个数字会变；把数字写死成测试真值，
 * 下一次新增命令时"总数对上了"或"常数没改"都可能骗过守卫。这里直接问构建后的 CLI：
 * 顶层 `--help` 的 `Commands:` 段是唯一事实源（与 `scripts/json_surface_probe.mjs`
 * 的采集方式同源）；文档里必须存在完整字面 `weflow-cli <name>` 才算有入口。
 *
 * 用法：
 *   node scripts/check_command_index.mjs
 *   node scripts/check_command_index.mjs --file docs/COMMANDS.md --json
 * 退出码：0 全覆盖；1 有遗漏；2 采集失败（反空扫）。
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function parseArgs(argv) {
  const out = { file: 'docs/COMMANDS.md', json: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') out.json = true
    else if (a === '--file') out.file = argv[++i]
    else if (a === '--help' || a === '-h') {
      console.log('用法: node scripts/check_command_index.mjs [--file docs/COMMANDS.md] [--json]')
      process.exit(0)
    } else {
      console.error(`未知参数: ${a}`)
      process.exit(2)
    }
  }
  return out
}

/** 问构建后的 CLI：顶层命令表（去掉内建 help）。 */
export function runtimeTopLevelCommands(root = ROOT) {
  const r = spawnSync(process.execPath, ['cli.cjs', '--help'], { cwd: root, encoding: 'utf8', timeout: 60_000 })
  if (r.status !== 0) throw new Error(`cli --help 失败（先 npm run build）：${r.stderr || r.stdout}`)
  const idx = r.stdout.indexOf('Commands:')
  if (idx < 0) throw new Error('--help 输出里找不到 Commands: 段')
  const section = r.stdout.slice(idx)
  const names = [...section.matchAll(/^ {2}([a-z][a-z0-9-]*)/gm)].map(m => m[1]).filter(n => n !== 'help')
  if (names.length < 20) throw new Error(`只解析到 ${names.length} 个顶层命令，采集方式可能失效`)
  return [...new Set(names)]
}

/** 文档里是否有完整字面入口：`weflow-cli <name>`（后接空白/标点/反引号/行尾）。 */
export function hasEntry(text, name) {
  const re = new RegExp(`weflow-cli\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`)
  return re.test(text)
}

export function missingEntries(commands, text) {
  return commands.filter(c => !hasEntry(text, c))
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  let commands
  try {
    commands = runtimeTopLevelCommands(ROOT)
  } catch (e) {
    console.error(`无法采集命令表：${e.message}`)
    return 2
  }
  let text
  try {
    text = readFileSync(join(ROOT, args.file), 'utf8')
  } catch (e) {
    console.error(`读不到 ${args.file}：${e.message}`)
    return 2
  }
  const missing = missingEntries(commands, text)
  const result = {
    file: args.file,
    runtimeTopLevel: commands.length,
    missing,
    pass: missing.length === 0,
  }
  if (args.json) console.log(JSON.stringify(result, null, 2))
  else if (result.pass) console.log(`索引覆盖通过：${commands.length} 个运行时顶层命令都在 ${args.file} 有 weflow-cli <name> 入口`)
  else {
    console.error(`索引覆盖失败：${missing.length}/${commands.length} 个顶层命令在 ${args.file} 找不到完整入口：`)
    for (const m of missing) console.error(`  - weflow-cli ${m}`)
  }
  return missing.length ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
