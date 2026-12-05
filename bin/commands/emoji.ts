/**
 * emoji 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { getPythonCommand } from '../../src/utils/python.js'
import { createPythonProcessEnv } from '../../src/utils/pythonProcessEnv.js'
import { pythonFailureMessage } from '../cliHelpers.js'
import { resolvePackageRoot } from '../cliShared.js'
import { join } from 'path'

export function registerEmojiCommands(program: Command): void {
  // ==================== emoji（表情包）====================
  const emojiCmd = program
    .command('emoji')
    .description('表情包：按专辑导出表情本体，以及收藏表情')

  emojiCmd
    .command('export')
    .description('导出表情包专辑与收藏表情（需管理员终端：seed 要扫进程内存）')
    .option('-o, --output <dir>', '输出目录', './output/emoji')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const { execFile: execFileAsync } = await import('child_process')
      const { promisify: promisifyFn } = await import('util')
      try {
        const { stdout } = await promisifyFn(execFileAsync)(
          getPythonCommand(),
          [join(resolvePackageRoot(), 'scripts', 'emoji_export.py'), '--out', opts.output],
          { timeout: 900_000, maxBuffer: 8 * 1024 * 1024, env: createPythonProcessEnv({}) },
        )
        const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? '{}'
        const r = JSON.parse(line)
        if (opts.json) {
          console.log(JSON.stringify(r, null, 2))
          if (!r.success) process.exit(1)
          return
        }
        if (!r.success) {
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'EMOJI_EXPORT_FAILED', error: r.error || '导出失败' }))
          console.log(chalk.red(`✗ ${r.error || '导出失败'}`))
          process.exit(1)
        }
        console.log(chalk.green(`✓ 表情已导出: ${r.path}`))
        console.log(chalk.gray(`  收藏 ${r.favourites} 个 ｜ 专辑 ${r.packs} 个`))
        if (r.notes) console.log(chalk.gray(`  ${r.notes} 条说明写在 manifest.json 里`))
        console.log(chalk.gray('  打开 index.html 可离线浏览'))
      } catch (e: any) {
        const msg = pythonFailureMessage(e, '表情导出失败')
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'EMOJI_EXPORT_FAILED', error: msg }))
        else console.log(chalk.red(`✗ ${msg}`))
        process.exit(1)
      }
    })
}
