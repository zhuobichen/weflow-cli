/**
 * scan 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { dbPathService } from '../../src/core/dbPathService.js'
import { configService } from '../../src/services/configService.js'

export function registerScanCommands(program: Command): void {
  // ==================== scan ====================
  program
    .command('scan')
    .description('扫描微信数据目录中的账号')
    .option('-p, --path <path>', '数据目录路径')
    .option('--json', '输出机器可读摘要，不返回路径、账号标识或昵称')
    .action(async (opts) => {
      const path = opts.path || configService.get('dbPath') || dbPathService.getDefaultPath()
      const wxids = dbPathService.scanWxidCandidates(path)
      if (opts.json) {
        console.log(JSON.stringify({ success: wxids.length > 0, accountCount: wxids.length }))
        return
      }
      console.log(chalk.cyan(`扫描目录: ${path}\n`))
      if (wxids.length === 0) {
        console.log(chalk.gray('未找到账号'))
        return
      }

      console.log(chalk.cyan(`找到 ${wxids.length} 个账号:\n`))
      for (const w of wxids) {
        const time = new Date(w.modifiedTime).toLocaleString('zh-CN')
        const nickname = w.nickname ? ` (${w.nickname})` : ''
        console.log(`  ${w.wxid}${nickname}  ${chalk.gray(time)}`)
      }
    })
}
