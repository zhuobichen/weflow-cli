/**
 * daily_server 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { getPythonCommand } from '../../src/utils/python.js'
import { parseCliInteger, requireCliDate } from '../cliHelpers.js'
import { defaultDailyDate, getDailyReaderStatus, openLocalUrl, pythonProcessEnv, resolvePackageRoot,
         startDetachedDailyReader } from '../cliShared.js'
import { join } from 'path'

export function registerDailyServerCommands(program: Command): void {
  // ==================== daily-server ====================
  program
    .command('daily-server')
    .description('启动本地日报阅读器（浏览器浏览 + 收藏 + 笔记）')
    .option('-d, --date <YYYY-MM-DD>', '日期')
    .option('-p, --port <n>', '端口', '8765')
    .option('--open', '自动打开浏览器')
    .option('--status', '仅检查阅读器状态，不启动服务')
    .option('--dry-run', '仅预览，不启动服务或打开浏览器')
    .option('--yes', '确认启动本地阅读器')
    .option('--json', '输出机器可读状态；启动仍需 --yes')
    .action(async (opts) => {
      const { spawn } = await import('child_process')
      const pkgRoot = resolvePackageRoot()
      const favServer = join(pkgRoot, 'scripts', 'fav_server.py')
      const port = parseCliInteger(opts.port, 'port', 1, 65535, opts.json)
      if (opts.date) requireCliDate(opts.date, opts.json)

      if (opts.status) {
        try {
          const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(2000) })
          const status = await response.json() as { ok?: boolean; service?: string; date?: string }
          const data = { success: response.ok && status.ok === true, running: response.ok, port, date: status.date || null }
          if (opts.json) console.log(JSON.stringify(data, null, 2))
          else console.log(data.running ? chalk.green(`阅读器正在运行 (${data.date || '日期未知'})`) : chalk.gray('阅读器未运行'))
        } catch {
          const data = { success: true, running: false, port, date: null }
          if (opts.json) console.log(JSON.stringify(data, null, 2))
          else console.log(chalk.gray('阅读器未运行'))
        }
        return
      }

      const date = opts.date || defaultDailyDate()
      const preview = {
        success: true,
        dryRun: true,
        action: 'daily-reader.start',
        date,
        port,
        loopbackOnly: true,
        opensBrowser: Boolean(opts.open),
      }
      if (opts.dryRun) {
        if (opts.json) console.log(JSON.stringify(preview))
        else console.log(chalk.cyan(`阅读器启动预览：${date}，本机端口 ${port}${opts.open ? '，并打开浏览器' : ''}。`))
        return
      }
      if (opts.json && !opts.yes) {
        console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'CONFIRMATION_REQUIRED' }))
        process.exit(1)
      }
      if (opts.json) {
        const result = await startDetachedDailyReader(favServer, date, port)
        if (result.success && opts.open) await openLocalUrl(`http://localhost:${port}`)
        console.log(JSON.stringify({
          ...result,
          action: 'daily-reader.start',
          date,
          port,
          openedBrowser: result.success && Boolean(opts.open),
        }))
        if (!result.success) process.exit(1)
        return
      }
      console.log(chalk.cyan(`⭐ 启动日报阅读器\n`))
      console.log(chalk.gray(`  日期: ${date}`))
      console.log(chalk.gray(`  地址: http://localhost:${port}`))
      console.log()

      // **先起服务、再开浏览器**。原来的顺序反了：`openLocalUrl` 在 spawn 之前，
      // 浏览器拿到的是一秒前还没开始监听的端口——Safari/Chrome 会直接给一个
      // "无法连接到服务器"的页面，而终端里一切看起来正常（`--json` 那条路反而是对的，
      // 它把 openedBrowser 挂在 result.success 上）。真机（macOS）上用 `--open` 才会撞到。
      const child = spawn(getPythonCommand(), [favServer, '--date', date, '--port', String(port)], {
        windowsHide: true,
        stdio: 'inherit',
        env: pythonProcessEnv(),
      })
      process.on('SIGINT', () => child.kill())

      if (opts.open) {
        // 有界等待：最多 ~5 秒。等不到也照样打开（用户能看到连接失败，比什么都不发生好），
        // 但先把"没起来"这件事说清楚，不让人以为是阅读器坏了。
        let ready = false
        for (let attempt = 0; attempt < 25 && !ready; attempt++) {
          if (child.exitCode !== null) break
          ready = (await getDailyReaderStatus(port)).running
          if (!ready) await new Promise((resolve) => setTimeout(resolve, 200))
        }
        if (!ready) {
          console.log(chalk.yellow('  ⚠ 阅读器还没起来就打开了浏览器；若看到连接失败，等一两秒刷新即可。'))
        }
        await openLocalUrl(`http://localhost:${port}`)
      }
    })
}
