/**
 * dbkey 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { readFileSync } from 'fs'
import { keyService } from '../../src/core/keyService.js'
import { NtCore } from '../../src/core/ntCore.js'
import { configService } from '../../src/services/configService.js'
import { mergeKeyMap } from '../../src/utils/keyMapMerge.js'
import { getPythonCommand } from '../../src/utils/python.js'
import { createPythonProcessEnv } from '../../src/utils/pythonProcessEnv.js'
import { parseCliInteger, pythonFailureMessage } from '../cliHelpers.js'
import { resolvePackageRoot } from '../cliShared.js'
import { applyScannedKeys } from '../cliRuntime.js'

export function registerDbkeyCommands(program: Command): void {
// ==================== dbkey ====================
program
  .command('dbkey')
  .description('从运行中的微信进程提取数据库解密密钥 (自动检测版本)')
  .option('-t, --timeout <ms>', '超时时间(毫秒)', '60000')
  .option('--force', '即使已有本地配置也执行捕获')
  .option('--dry-run', '仅预览，不扫描进程内存或捕获密钥')
  .option('--scan', '改用内存扫描取密钥（不注入 DLL、不需要数据库打开事件）')
  .option('--save', '与 --scan 一起用：把「盐 → 密钥」写进配置（dbKeyMap），读库时优先使用')
  .option('--time-budget <sec>', '--scan 的扫描时间上限（秒）', '120')
  .option('--scan-macos', 'macOS 专用：按 salt 反推异或掩码定位密钥 blob（4.x，含 4.2.1）')
  .option('--yes', '确认启动人工密钥捕获流程')
  .option('--json', '输出机器可读预览；实际捕获必须在交互终端执行')
  .action(async (opts) => {
    // 平台门：判定抽在 `src/utils/dbkeyPlatform.ts`（纯函数，可测），这里只负责输出。
    // 真机 macOS Ventura 实测：没有这道门时 `dbkey` 会**挂住不出声**（子进程起不来 + 交互确认
    // 等 stdin，而 stdout 被管道化时提示还不渲染），用户只会以为 CLI 卡死。
    // `--dry-run` 只做预览，不碰任何平台专属东西，所以照旧允许。
    const { dbkeyUnsupportedReason } = await import('../../src/utils/dbkeyPlatform.js')
    // macOS 走的是「找异或掩码保护的 blob」这条路（不需要注入、不等开库事件），
    // 所以 --scan-macos 在 darwin 上是**支持**的；其余组合仍按平台门挡住。
    const macScan = !!(opts as any).scanMacos
    const dbkeyBlocked = opts.dryRun ? null
      : macScan
        ? (process.platform === 'darwin' ? null
          : 'dbkey --scan-macos 只在 macOS 上可用（其它平台用 --scan）')
        : dbkeyUnsupportedReason(process.platform, !!opts.scan)
    if (dbkeyBlocked) {
      if (opts.json) {
        console.log(JSON.stringify({
          success: false, code: 'PLATFORM_UNSUPPORTED', command: 'dbkey', error: dbkeyBlocked,
        }))
      } else {
        console.log(chalk.yellow('⚠ 这条命令在当前平台上不可用。'))
        console.log(chalk.gray(`  ${dbkeyBlocked}`))
        console.log(chalk.gray('  也可以先跑 `weflow-cli check --report` 看当前卡在哪一步。'))
      }
      process.exit(1)
    }
    if (macScan) {
      // macOS：找"被 32 字节掩码保护"的密钥 blob。判据与 Linux/Windows 一致（首页 HMAC）。
      const { execFile: execFileAsync } = await import('child_process')
      const { promisify: promisifyFn } = await import('util')
      const argv = [join(resolvePackageRoot(), 'scripts', 'macos_dbkey_scan.py'), '--json']
      try {
        const { stdout } = await promisifyFn(execFileAsync)('python3', argv, {
          timeout: 1_800_000, maxBuffer: 16 * 1024 * 1024,
        })
        const line = String(stdout).trim().split(String.fromCharCode(10)).filter((x) => x.trim()).pop() || '{}'
        const r = JSON.parse(line)
        if (!r.ok) {
          const msg = r.error || '扫描未命中'
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'DBKEY_SCAN_FAILED', error: msg }))
          else console.log(chalk.red(`✗ ${msg}`))
          process.exit(1)
        }
        if (opts.save && r.keys) {
          const { mergeKeyMap: mergeKeys } = await import('../../src/utils/keyMapMerge.js')
          configService.set('dbKeyMap', JSON.stringify(mergeKeys(configService.get('dbKeyMap'), r.keys)))
          // 老读库路径（nt_*）只认 ntKey/ntSalt 这一对：把种子库（message_0.db）的
          // 盐与密钥也补上，这样 `sessions` 不必等下一次改造就能直接读。
          try {
            const { readFileSync } = await import('fs')
            const seedPath = String(r.seed || '')
            if (seedPath) {
              const salt = readFileSync(seedPath).subarray(0, 16).toString('hex')
              const key = r.keys[salt]
              if (key) {
                configService.set('ntKey', key)
                configService.set('ntSalt', salt)
              }
            }
          } catch { /* 补不上也不影响 dbKeyMap */ }
        }
        if (opts.json) {
          console.log(JSON.stringify({ success: true, ...r }, null, 2))
          return
        }
        console.log(chalk.green(`✓ 拿到 ${r.count} 个库的密钥（共 ${r.dbTotal} 个库）`))
        if (opts.save) console.log(chalk.gray('  已写入 dbKeyMap；接着跑 `weflow-cli sessions`'))
        return
      } catch (e: any) {
        const msg = pythonFailureMessage(e, 'macOS 密钥扫描失败')
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'DBKEY_SCAN_FAILED', error: msg }))
        else console.log(chalk.red(`✗ ${msg}`))
        process.exit(1)
      }
    }
    if (opts.scan) {
      // 内存扫描：不注入 DLL、不等数据库打开事件。微信 4.x 连接常驻，等事件的路径
      // 在"没重启过客户端"时永远等不到（实测 180 秒 1451 次轮询为空）。
      const { execFile: execFileAsync } = await import('child_process')
      const { promisify: promisifyFn } = await import('util')
      const argv = [join(resolvePackageRoot(), 'scripts', 'dbkey_scan.py'),
                    '--json', '--time-budget', String(parseCliInteger(opts.timeBudget, 'time-budget', 5, 900, !!opts.json))]
      try {
        const { stdout } = await promisifyFn(execFileAsync)(getPythonCommand(), argv, {
          timeout: 900_000, maxBuffer: 8 * 1024 * 1024, env: createPythonProcessEnv({}),
        })
        const parts = String(stdout).split(String.fromCharCode(10)).filter((x) => x.trim())
        const line = parts.length ? parts[parts.length - 1] : '{}'
        const r = JSON.parse(line)
        if (opts.json) {
          if (opts.save && r.ok && r.keys) {
            applyScannedKeys(r)
          }
          console.log(JSON.stringify(r, null, 2))
          if (!r.ok) process.exit(1)
          return
        }
        if (!r.ok) {
          console.log(chalk.red(`✗ ${r.error || '扫描未命中'}`))
          if (r.diag) console.log(chalk.gray(`  诊断: ${JSON.stringify(r.diag)}`))
          process.exit(1)
        }
        if (opts.save && r.keys && typeof r.keys === 'object') {
          const applied = applyScannedKeys(r)
          console.log(chalk.gray(`  已写入配置 ${applied} 个库的密钥（dbKeyMap，lock: 加密）`))
          if (configService.get('contactKey')) {
            console.log(chalk.gray('  已补上联系人库密钥（原来为空）'))
          }
        }
        console.log(chalk.green(`✓ 扫描到密钥（${r.path}）`))
        console.log(chalk.gray(`  可解密 ${r.verifiedCount}/${r.saltTotal} 个库 ｜ 扫描 ${r.scannedMb} MB ｜ 候选 ${r.candidates} 个 ｜ ${r.elapsedMs} ms`))
        if (r.derivedCount) console.log(chalk.gray(`  其中 ${r.derivedCount} 个由共享口令派生补全（客户端从未打开过的库不在内存里）`))
        if (Array.isArray(r.uncovered) && r.uncovered.length) console.log(chalk.yellow(`  仍未覆盖: ${r.uncovered.join('、')}`))
        console.log(chalk.gray(`  首个验证库: ${r.verifiedAgainst} ｜ key ${r.keyMasked || '（已隐藏）'}`))
        return
      } catch (e: any) {
        const msg = pythonFailureMessage(e, '内存扫描失败')
        if (opts.json) console.log(JSON.stringify({ ok: false, code: 'DBKEY_SCAN_FAILED', error: msg }))
        else console.log(chalk.red(`✗ ${msg}`))
        process.exit(1)
      }
    }
    const configured = configService.isConfigured()
    const preview = {
      success: true,
      dryRun: true,
      action: 'dbkey.capture',
      interactiveRequired: true,
      scansProcessMemory: true,
      captureRequired: Boolean(opts.force || !configured),
      writesConfiguration: false,
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify(preview))
      else console.log(chalk.cyan(`密钥捕获预览：${preview.captureRequired ? '将扫描运行中的微信进程' : '已有本地配置，默认不会重复捕获'}`))
      return
    }
    if (!opts.force && configured) {
      if (opts.json) {
        console.log(JSON.stringify({ success: true, action: 'dbkey.reuse', captureSkipped: true }))
        return
      }
      console.log(chalk.cyan('🔑 提取微信数据库密钥\n'))
      console.log(chalk.green('✓ 已检测到本地数据库访问配置，未重复捕获密钥。'))
      console.log(chalk.gray('  可直接运行 weflow-cli sessions 验证访问。'))
      console.log(chalk.gray('  仅在需要排障时使用 --force。'))
      return
    }
    if (opts.json) {
      console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'INTERACTIVE_REQUIRED' }))
      process.exit(1)
    }
    if (!opts.yes) {
      const { confirmed } = await prompt([{
        type: 'confirm',
        name: 'confirmed',
        message: '确认启动需要人工配合的数据库密钥捕获流程吗？',
        default: false,
      }])
      if (!confirmed) {
        console.log(chalk.gray('已取消'))
        return
      }
    }
    console.log(chalk.cyan('🔑 提取微信数据库密钥\n'))
    console.log(chalk.gray('请确保微信已登录且正在运行。\n'))

    if (process.platform === 'linux') {
      // Linux：/proc 内存扫描提取 NT 密钥
      const { NtCore } = await import('../../src/core/ntCore.js')
      const result = await NtCore.scan()
      if (result.success && result.matched && result.matched.length > 0) {
        for (const db of result.matched) {
          console.log(chalk.green(`✓ ${db.name} (${(db.size / 1024 / 1024).toFixed(1)}MB)`))
          console.log(chalk.white('  密钥: 已匹配，未显示'))
          console.log(chalk.white('  盐值: 已匹配，未显示'))
        }
        console.log(chalk.gray('\n提示: 运行 weflow-cli init 可自动写入配置'))
      } else if (result.error?.includes('PERMISSION_DENIED')) {
        console.log(chalk.red('✗ 需要 root 或 CAP_SYS_PTRACE 权限'))
        console.log(chalk.gray('  授权: sudo setcap cap_sys_ptrace=ep $(which python3)'))
        process.exit(1)
      } else {
        console.log(chalk.red(`✗ ${result.error || '未匹配到密钥'}`))
        process.exit(1)
      }
      return
    }

    const version = await keyService.detectWeChatVersion()
    if (!version) {
      console.log(chalk.red('未检测到微信进程 (WeChat.exe 或 Weixin.exe)'))
      process.exit(1)
    }
    console.log(chalk.gray(`检测到微信 ${version} 版本\n`))

    if (version === '3.x') {
      const result = await keyService.extract3xKey((msg) => {
        console.log(chalk.gray(`  ${msg}`))
      })
      if (result.success && result.key) {
        console.log(chalk.green('\n✓ 密钥已捕获，未显示'))
        console.log(chalk.green('  账号与消息目录: 已识别，未显示'))
      } else {
        console.log(chalk.red(`\n✗ 失败: ${result.error}`))
        process.exit(1)
      }
    } else {
      // `opts.json` 也要传：这一行在 `--json` 下**不可达**（上面就 `INTERACTIVE_REQUIRED` 退出了），
      // 但少传一个是安静的 —— 规则统一成"校验 helper 一律带上它"，判据才写得出来
      // （`test/json-error-surface.test.ts` 末尾那条静态检查）。
      const timeout = parseCliInteger(opts.timeout, 'timeout', 1000, 600000, opts.json)
      const result = await keyService.autoGetDbKey(timeout, (msg) => {
        console.log(chalk.gray(`  ${msg}`))
      })
      if (result.success && result.key) {
        console.log(chalk.green('\n✓ 密钥已捕获，未显示'))
        console.log(chalk.gray('\n提示: 运行 weflow-cli init 可自动派生并写入各库密钥配置'))
      } else {
        console.log(chalk.red(`\n✗ 失败: ${result.error}`))
        process.exit(1)
      }
    }
  })
}
