/**
 * wiki_more 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import type { GraphResult } from '../../src/types/pythonOutputs.js'
import chalk from 'chalk'
import { join } from 'path'
import { parseCliInteger, runPythonCli, runPythonCliJson } from '../cliHelpers.js'
import { resolvePackageRoot, openLocalUrl } from '../cliShared.js'

export function registerWikiMoreCommands(program: Command): void {
// wiki graph：把概念图谱导成一张**自包含**的 3D 页面（全本地：只读 Vault、不联网、不调用模型）
  //
  // 自包含是硬要求，不是顺手：页面用 `file://` 双击打开，那时 `fetch` 会被 CORS 挡死，
  // 所以库、数据、坐标全部内联进去 —— 也因此三个库随 npm 包发（见 resources/js/graph3d/NOTICE.txt）。
  // 布局（250 tick 实测 55 秒）在构建期用 Node 算完并缓存，打开页面即用。
  program.commands.find(c => c.name() === 'wiki')?.addCommand(
    new Command('graph')
      .description('把概念图谱导成一张自包含的图谱页面（只读本地、不联网；生成的 HTML 双击就能逛）。--flat 出 2D 版')
      .option('--vault <dir>', 'Vault 根目录（默认 output/wechat-vault）')
      .option('-o, --out <file>', '页面写到哪（默认 output/knowledge-graph-3d.html）')
      .option('--ticks <n>', '力导向迭代次数（默认 250，越多越舒展也越慢）')
      .option('--cache <dir>', '布局缓存目录（派生数据；测试/多份图分开放时用）')
      .option('--flat', '2D 版：平面图（更像 Obsidian 那种），canvas 渲染，输出默认 knowledge-graph-2d.html')
      .option('--min-degree <n>', '只画在原图里连接数 ≥N 的概念（去掉细枝看骨架；0 = 全画）')
      .option('--line <which>', '只画一条线：all / wiki / chat')
      .option('--dry-run', '只报概念与链接数：不写文件、也不算布局（本地，零改动）')
      .option('--open', '生成后用默认浏览器打开它')
      .option('--json', '输出机器可读结果')
      .action(async (opts) => {
        // 2D 与 3D 是**两个入口脚本**：图怎么建共用（graph_2d 直接 import graph_3d），
        // 换的是布局维度与渲染器 —— 两套渲染器塞一个文件就没人看得完了。
        const script = join(resolvePackageRoot(), 'scripts', opts.flat ? 'graph_2d.py' : 'graph_3d.py')
        const ticks = opts.ticks === undefined ? undefined : parseCliInteger(opts.ticks, 'ticks', 1, 100000, !!opts.json)
        // `--json` 一律要：CLI 要拿到 out 路径与计数，才决定怎么印。开关只决定**给谁看**。
        const minDegree = opts.minDegree === undefined
          ? undefined : parseCliInteger(opts.minDegree, 'min-degree', 0, 100000, !!opts.json)
        const args = [script,
                      ...(opts.vault ? ['--vault', opts.vault] : []),
                      ...(opts.out ? ['--out', opts.out] : []),
                      ...(opts.cache ? ['--cache', opts.cache] : []),
                      ...(ticks === undefined ? [] : ['--ticks', String(ticks)]),
                      ...(minDegree === undefined || minDegree === 0 ? [] : ['--min-degree', String(minDegree)]),
                      ...(opts.line ? ['--line', opts.line] : []),
                      ...(opts.dryRun ? ['--dry-run'] : []),
                      '--json']
        const body = await runPythonCliJson<GraphResult>('graph_2d.py', args.slice(1), {
          json: !!opts.json,
          code: 'GRAPH_FAILED',
          humanLabel: '生成失败',
          timeoutMs: 900_000,
        })
        if (!body) return
        if (opts.json) {
          console.log(JSON.stringify(body))
        } else if (body.dryRun) {
          console.log(`概念 ${body.nodes} 个、链接 ${body.links} 条（--dry-run：没有写文件）`)
        } else {
          console.log(chalk.green(`✓ 已生成 ${body.out}`))
          console.log(chalk.gray(`  概念 ${body.nodes} / 链接 ${body.links} / ${body.mb} MB · ${opts.flat ? '2D' : '3D'} · 双击就能逛，不需要服务器`))
        }
        if (!opts.dryRun && opts.open && body.out) await openLocalUrl(body.out)
      })
  )

// wiki lint：知识库体检（全本地：不联网、不调用模型）
  program.commands.find(c => c.name() === 'wiki')?.addCommand(
    new Command('lint')
      .description('知识库体检：断链、孤儿、空页、同名（本地，不联网）')
      // 不给默认值：不传 `--dir` 时体检脚本自己的默认（清单里的**全部线**）。
      // 这里曾经默认只给文章线，而脚本默认两条线都体检 ⇒"半开半合"：命令行跑出来
      // 与脚本跑出来口径不同，而两边都不报错。
      .option('--dir <dirs...>', '概念页目录（可重复；不传则体检清单里的全部线）')
      .option('--json', '输出机器可读结果')
      .action(async (opts) => {
        const dirs = Array.isArray(opts.dir) ? opts.dir : (opts.dir ? [opts.dir] : [])
        const args = [...dirs.flatMap((d: string) => ['--dir', String(d)]),
          ...(opts.json ? ['--json'] : [])]
        // 超时给足：实测 4.8 万页冷缓存要 101.7 秒（2026-11-11，真实 vault），
        // 原来的 120 秒只够"刚好跑完"，再大一点或磁盘慢一点就会变成"执行超时或被终止"——
        // 而用户看到的那句话完全没提示"是页面太多"，只会以为功能坏了。
        const LINT_TIMEOUT_MS = 600_000
        // 超时给足：实测 4.8 万页冷缓存要 101.7 秒；超时提示由适配器统一给出。
        await runPythonCli('wiki_lint.py', args, {
          json: !!opts.json,
          code: 'WIKI_LINT_FAILED',
          humanLabel: '体检失败',
          timeoutMs: LINT_TIMEOUT_MS,
        })
      }))
}
