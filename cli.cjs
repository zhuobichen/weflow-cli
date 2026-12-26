#!/usr/bin/env node
// WeFlow CLI entry point — compiled TypeScript → dist/bin/weflow-cli.js
//
// B2（D-257）：单独 `-V` / `--version` 不加载整个 CLI（原来要先加载 84 个顶层命令、
// inquirer、MCP SDK 等约 650 个模块才打印一行版本号）。版本仍从本目录 package.json 读取，
// 与开发入口 `bin/weflow-cli.ts` 的 `resolveCliVersion()` 同源。只精确匹配「单独的
// -V/--version」：带其它参数（如 `--version --json`）、`--` 之后出现、以及非法的
// WEFLOW_OUTPUT_FORMAT（完整入口原来会先报 INVALID_FORMAT）都继续走完整入口，行为不变。
// 这里**不要**加速 `--help`：帮助内容来自完整的命令注册表，必须真实加载命令定义。
const args = process.argv.slice(2)
const envFormat = String(process.env.WEFLOW_OUTPUT_FORMAT ?? '').trim().toLowerCase()
const envFormatValid = envFormat === '' || envFormat === 'json' || envFormat === 'text'
if (args.length === 1 && (args[0] === '-V' || args[0] === '--version') && envFormatValid) {
  let version = '0.0.0'
  try {
    version = String(require('./package.json').version || '0.0.0')
  } catch {}
  process.stdout.write(version + '\n')
  process.exit(0)
}
require('./dist/bin/weflow-cli.js')
