/**
 * project-graph 命令域：项目模块依赖图谱（只读源码，生成可交互 HTML，便于管理项目）。
 *
 * 与 `wiki graph`（知识库概念图）分工不同：这张图画的是**本项目代码模块的 import 依赖**——
 * 谁依赖谁、哪些模块是核心枢纽、哪些是 god-file。双击生成的 HTML 即可看（自包含、离线）。
 * 脚本只解析 import 与行数，不执行项目代码、不联网。
 */
import type { Command } from 'commander'
import { getPythonCommand } from '../../src/utils/python.js'
import { resolvePackageRoot } from '../cliShared.js'
import { join } from 'path'

export function registerProjectGraphCommands(program: Command): void {
  program
    .command('project-graph')
    .description('项目模块依赖图谱（只读源码）：扫 src/bin/scripts 的 import，生成可交互 HTML，便于管理项目')
    .option('--out <path>', '输出 HTML 路径（默认 output/project-graph.html）')
    .option('--json', '只输出图数据 JSON（节点/边/统计），不写 HTML')
    .option('--open', '生成后用默认浏览器打开')
    .option('--deps <module>', '查一个模块的直接依赖与被依赖（JSON，供 Agent 维护时查依赖）')
    .option('--impact <module>', '改一个模块的传递影响面：哪些模块直接/间接受影响（JSON，供 Agent 改前评估波及面）')
    .option('--summary', '项目结构概览（一段可读文本，供 Agent 快速建立全局印象）')
    .action(async (opts) => {
      const { spawn } = await import('child_process')
      const script = join(resolvePackageRoot(), 'scripts', 'project_graph.py')
      const args = [script]
      if (opts.out) args.push('--out', String(opts.out))
      if (opts.json) args.push('--json')
      if (opts.open) args.push('--open')
      if (opts.deps) args.push('--deps', String(opts.deps))
      if (opts.impact) args.push('--impact', String(opts.impact))
      if (opts.summary) args.push('--summary')
      const child = spawn(getPythonCommand(), args, { stdio: 'inherit', windowsHide: true })
      child.on('exit', (code) => process.exit(code || 0))
    })
}
