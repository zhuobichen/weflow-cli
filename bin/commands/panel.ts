/**
 * panel 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { resolvePackageRoot, openLocalUrl } from '../cliShared.js'

export function registerPanelCommands(program: Command): void {
/**
 * 本机面板：不登录微信也能跟助手说话的入口。
 *
 * **它只是客户端**：消息走守护进程的回环端点，于是两个入口共用一个大脑
 * （同一份记忆、同一条配额、同一条串行队列）。面板自己起一个 `AssistantService` 会变成
 * 第二个大脑——那是这个功能最容易走错的一步。
 */
program
  .command('panel')
  // 文案要按平台说：Windows 上是 Edge/Chrome 的 `msedge.exe --app`，macOS 上根本没有
  // Program Files，找的是 /Applications 里 app bundle 内的可执行文件（2026-12-05 真机修）。
  .description('打开本机面板窗口 (' + (process.platform === 'darwin'
    ? 'Electron 窗口；没有 Electron 就降级用 Chrome/Edge 的 --app 窗口'
    : 'Electron 悬浮球；没有 Electron 就降级用 Edge --app') + ')')
  .option('--status', '只看状态，不打开窗口')
  .option('--ask <text>', '在命令行里问一句（面板减去像素）')
  .option('--scene <id>', '只给本次 --ask 使用的场景，不改变会话绑定')
  .option('--dry-run', '仅预览，不启动窗口或守护进程')
  .option('--yes', '确认打开')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    const { readEndpoint, endpointFile } = await import('../../src/panel/endpoint.js')
    const { panelStatus, panelAsk, panelPair } = await import('../../src/panel/client.js')

    if (opts.scene !== undefined && opts.ask === undefined) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', error: '--scene 只能与 --ask 一起使用' }))
      else console.log(chalk.red('--scene 只能与 --ask 一起使用'))
      process.exit(1)
    }

    // ---------------------------------------------------------- 只读：状态
    if (opts.status) {
      const endpoint = readEndpoint()
      if (!endpoint) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'PANEL_NOT_RUNNING', error: '本机入口没在运行（先 weflow-cli assistant start）' }))
        else console.log(chalk.gray('本机入口没在运行（先 weflow-cli assistant start）'))
        process.exit(1)
      }
      const r = await panelStatus(endpoint)
      if (opts.json) {
        console.log(JSON.stringify(r.ok
          ? { success: true, port: endpoint.port, ...r.data }
          : { success: false, code: r.code }))
        return
      }
      if (!r.ok) { console.log(chalk.yellow(`读状态失败: ${r.code}`)); return }
      const d = r.data
      console.log(`本机入口: ${chalk.green(`http://127.0.0.1:${endpoint.port}`)}`)
      console.log(`接入: ${d.channelActive ? '微信 + 本机' : '仅本机入口'}｜今日 ${d.quota.used}/${d.quota.limit}｜LLM ${d.aiConfigured ? '已配置' : '未配置'}`)
      console.log(chalk.gray(`记忆桶: ${d.memoryBucket}`))
      if (d.memoryNote) console.log(chalk.gray(`  ${d.memoryNote}`))
      return
    }

    // ---------------------------------------------------------- 在命令行里问一句
    if (opts.ask !== undefined) {
      const text = String(opts.ask || '').trim()
      if (!text) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', error: '--ask 不能为空' }))
        else console.log(chalk.red('--ask 不能为空'))
        process.exit(1)
      }
      const sceneId = String(opts.scene ?? '').trim()
      if (opts.scene !== undefined && !sceneId) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_ARGUMENT', error: '--scene 不能为空' }))
        else console.log(chalk.red('--scene 不能为空'))
        process.exit(1)
      }
      if (opts.json && !opts.yes) {
        console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '这会真的问助手（可能调用 AI 并占用配额），用 --yes 确认' }))
        process.exit(1)
      }
      const endpoint = readEndpoint()
      if (!endpoint) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'PANEL_NOT_RUNNING', error: '本机入口没在运行（先 weflow-cli assistant start）' }))
        else console.log(chalk.yellow('本机入口没在运行（先 weflow-cli assistant start）'))
        process.exit(1)
      }
      const r = await panelAsk(endpoint, text, sceneId || undefined)
      if (opts.json) {
        console.log(JSON.stringify(r.ok
          ? { success: true, status: r.data.status, reply: r.data.reply }
          : { success: false, code: r.code, error: r.error }))
        if (!r.ok) process.exit(1)
        return
      }
      console.log(r.ok ? r.data.reply : chalk.yellow(`没成: ${r.code}`))
      return
    }

    // ---------------------------------------------------------- 打开窗口
    const { resolveElectronBinary, resolveBrowserBinary, electronLaunchArgs,
            browserLaunchArgs, browserProfileDir,
            electronLaunchArgsNoSandbox, electronLaunchArgsWithProfile }
        = await import('../../src/panel/launch.js')
    const { isDaemonAlive, startDaemon } = await import('../../src/services/assistantDaemon.js')
    const { weflowHome } = await import('../../src/panel/endpoint.js')

    const electron = resolveElectronBinary({
      packageRoot: resolvePackageRoot(),
      localAppData: process.env.LOCALAPPDATA,
      programFiles: process.env.ProgramFiles,
    })
    const browser = electron.found ? { found: null } : resolveBrowserBinary({
      programFiles: process.env.ProgramFiles,
      programFilesX86: process.env['ProgramFiles(x86)'],
      localAppData: process.env.LOCALAPPDATA,
    })
    const shell: 'electron' | 'browser' | 'none' = electron.found ? 'electron' : browser.found ? 'browser' : 'none'
    const running = isDaemonAlive().alive

    const preview = {
      action: 'panel.open',
      shell,
      daemonRunning: running,
      // 明确声明后果：面板会需要一个守护进程；关掉窗口**不会**顺手把它停掉
      willStartDaemon: !running,
      keepsRunningAfterClose: true,
      endpointFile: endpointFile(),
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...preview }))
      else console.log(chalk.cyan(`将打开面板（${shell === 'none' ? '没有可用的窗口程序，只会打印地址' : shell}）`
        + `${running ? '' : '，并启动本机助手守护进程'}`))
      return
    }
    if (opts.json && !opts.yes) {
      console.log(JSON.stringify({ success: false, code: 'CONFIRMATION_REQUIRED', error: '使用 --yes 确认打开面板', ...preview }))
      process.exit(1)
    }

    // 守护进程没起来就先起，并**轮询到真的就绪**——不要相信 spawn 的返回值
    // （`startDaemon` 里没有 `child.unref()`，stdio 又是 pipe；照抄 daily-reader 的 30×100ms 循环）
    if (!running) {
      const started = await startDaemon()
      if (!started.started && !started.error?.includes('已经运行')) {
        const msg = `本机助手启动失败: ${started.error ?? '未知原因'}`
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'ASSISTANT_START_FAILED', error: msg, ...preview }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
    }
    let endpoint = readEndpoint()
    for (let attempt = 0; attempt < 30 && !endpoint; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      endpoint = readEndpoint()
    }
    if (!endpoint) {
      const msg = '本机入口还没就绪（看 weflow-cli assistant log 里的“本机入口启动失败”，端口可能被占）'
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'PANEL_NOT_READY', error: msg, ...preview }))
      else console.log(chalk.red(msg))
      process.exit(1)
    }

    const { spawn } = await import('child_process')
    let launched: string
    let url: string | null = null
    /** 没有 Electron/Chromium 时，有没有成功交给系统默认浏览器打开 */
    let systemOpened = false
    if (electron.found) {
      // argv 里**什么都没有**：不带 token、不带端口、不带 URL（命令行对同机任何进程可见）
      //
      // **不能 spawn 完就宣布成功**：某些 Windows 环境里 Chromium 沙箱初始化失败，
      // 进程以 0x80000003 立刻退出、窗口根本不出现，而 CLI 已经打印了"✓ 面板已启动"。
      // 所以先观察一个短窗口：真退出了，就用 --no-sandbox 重试一次；仍退出就如实报错。
      const panelDir = join(resolvePackageRoot(), 'resources', 'panel')
      // 捕获 stderr：Chromium 起不来时**原因全在 stderr**（例如
      // `Lock file can not be created! Error code: 5`）。原来 `stdio: 'ignore'`
      // 把它丢掉了，失败只剩一个看不懂的退出码。
      const attempt = async (args: string[]) => {
        const child = spawn(electron.found as string, args, {
          detached: true, stdio: ['ignore', 'ignore', 'pipe'] as const, windowsHide: true,
        })
        let exitCode: number | null = null
        let tail = ''
        child.stderr?.on('data', (buf: Buffer) => {
          tail = (tail + buf.toString('utf8')).slice(-600)
        })
        child.on('exit', (code) => { exitCode = code ?? -1 })
        await new Promise((r) => setTimeout(r, 1200))
        return { child, exitCode: exitCode as number | null, tail: tail.trim() }
      }
      // 用正则而不是 '\n' 字面量：这一行涉及多层转义，正则不受影响。
      const lastLine = (t: string) => t.split(/\r?\n/).filter(Boolean).slice(-1)[0] || ''
      // 换行用显式常量：这一行前后有多层转义，字面量反斜杠-n 会被逐层吃掉变成真换行。
      const NL = String.fromCharCode(10)

      const profileOverride = (process.env.WEFLOW_PANEL_USER_DATA_DIR || '').trim()
      const chain: Array<{ label: string; args: string[] }> = [
        { label: '默认参数', args: electronLaunchArgs(panelDir) },
        { label: '--no-sandbox', args: electronLaunchArgsNoSandbox(panelDir) },
      ]
      if (profileOverride) {
        // 有些机器在 C: 上禁止 Chromium 建单例锁（`Lock file can not be created`）。
        // 这条是配置项而不是自动猜测：猜错盘会把面板缓存写到用户没想到的地方。
        chain.push({
          label: `--no-sandbox + --user-data-dir=${profileOverride}`,
          args: electronLaunchArgsWithProfile(panelDir, profileOverride),
        })
      }

      let started = false
      let lastCode: number | null = null
      let lastError = ''
      for (const step of chain) {
        const r = await attempt(step.args)
        if (r.exitCode === null) {
          if (step.label !== '默认参数') {
            console.log(chalk.gray(`${NL}（默认启动失败，已用 ${step.label} 重试成功）`))
          }
          // **必须先断开 stderr 管道**：`unref()` 只让进程句柄不再保活，
          // 但那个 pipe 还挂在事件循环上，CLI 会一直不返回（实测过）。
          r.child.stderr?.destroy()
          r.child.removeAllListeners()
          r.child.unref()
          started = true
          break
        }
        lastCode = r.exitCode
        lastError = lastLine(r.tail)
      }

      if (!started) {
        const hint = profileOverride
          ? ''
          : '；若它是 `Lock file can not be created`，说明系统禁止在 C: 上建 Chromium 单例锁，'
            + '可设 WEFLOW_PANEL_USER_DATA_DIR 指到另一个可写盘（例如 D:/weflow-panel-profile）'
        const msg = `面板进程启动失败（退出码 ${lastCode}）。`
          + (lastError ? ` 原始错误：${lastError}` : '') + hint
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'PANEL_EXITED', error: msg, ...preview }))
        else console.log(chalk.red(`${NL}${msg}${NL}`))
        process.exit(1)
      }
      launched = 'electron'
    } else if (browser.found) {
      // 浏览器那条路只能靠一次性口令：它单次使用、60 秒过期，所以进命令行与浏览器历史都不算泄漏
      const pair = await panelPair(endpoint)
      if (!pair.ok) {
        const msg = `换一次性口令失败: ${pair.code}`
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'PAIR_FAILED', error: msg, ...preview }))
        else console.log(chalk.red(msg))
        process.exit(1)
      }
      url = pair.data.url
      const child = spawn(browser.found, browserLaunchArgs({ url, profileDir: browserProfileDir(weflowHome()) }), {
        detached: true, stdio: 'ignore', windowsHide: true,
      })
      child.unref()
      launched = 'browser'
    } else {
      // 两条路都没有窗口程序：**先用系统默认浏览器打开**，再把地址交出去兜底。
      // 为什么以前只打印地址：担心"交给用户时口令已过期"。但真机（macOS）实测的体验正好相反——
      // 用户复制粘贴那串带一次性口令的 URL，超过 60 秒后拿到的是 401，而屏幕上没有任何提示
      // 说明它有时效。系统级 `open`/`xdg-open`/`rundll32` 是逐平台的（见 cliShared.openLocalUrl），
      // 所以这里直接用，成功就不需要用户碰命令行。
      const pair = await panelPair(endpoint)
      url = pair.ok ? pair.data.url : `http://127.0.0.1:${endpoint.port}/panel`
      launched = 'none'
      try {
        await openLocalUrl(url)
        systemOpened = true
      } catch {
        systemOpened = false
      }
    }

    if (opts.json) {
      // 展开在前、实际结果在后：`preview.shell` 是"打算用哪个"，这里是"实际用了哪个"，
      // 两者可能不同（例如打算用 Electron 但 spawn 之后没起来）——以后者为准
      console.log(JSON.stringify({ ...preview, success: true, shell: launched, port: endpoint.port, url,
                                   systemOpened: launched === 'none' ? systemOpened : false }))
      return
    }
    if (launched === 'electron') {
      console.log(chalk.green(`✓ 面板已启动（记忆桶 ${endpoint.memoryBucket}）`))
      console.log(chalk.gray('  关掉窗口只是隐藏；助手仍在后台跑，要停它用 weflow-cli assistant stop'))
    } else if (launched === 'browser') {
      console.log(chalk.green('✓ 已用浏览器打开面板窗口'))
      console.log(chalk.yellow('  注意：这条路给不了悬浮球——浏览器窗口不能无边框/置顶，也没有托盘与快捷键。'))
      console.log(chalk.gray('  想要真·悬浮球：npm i -g electron 之后再跑一次'))
    } else {
      if (systemOpened) {
        console.log(chalk.green('✓ 已用系统默认浏览器打开面板'))
      } else {
        console.log(chalk.yellow('没找到 Electron，也没找到 Edge/Chrome，也不方便调系统浏览器。自己打开这个地址：'))
      }
      console.log(chalk.cyan(`  ${url}`))
      // 这句话是必须的：URL 里带的是**一次性口令**，只活 60 秒。以前不说，用户晚一步打开
      // 就得到 401，而屏幕上没有"它过期了"的任何线索（真机上就是这么被绊住的）。
      console.log(chalk.gray('  链接里是一次性口令，60 秒内有效；过期了重跑一次 weflow-cli panel 拿新的。'))
      console.log(chalk.gray('  想要悬浮球：npm i -g electron'))
    }
  })
}
