/**
 * check 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { join } from 'path'
import { existsSync, readFileSync, statSync } from 'fs'
import { configService } from '../../src/services/configService.js'
import { nextSteps, renderDiagnosticReport } from '../../src/services/diagnosticReport.js'
import { buildTaskReadiness, type MessageReadProbe, type SearchIndexProbe } from '../../src/services/taskReadiness.js'
import { getPythonCommand, reprobePythonCommand } from '../../src/utils/python.js'
import { resolvePackageRoot } from '../cliShared.js'
import { detectWechatClient, samePath } from '../../src/services/wechatClient.js'
import { WECHAT_VERIFIED, compareWechatVersions, describeCompatVerdict, describeUnknownVersionReason } from '../../src/services/wechatCompat.js'
import { resolveAiKey, CLI_VERSION } from '../cliRuntime.js'

export function registerCheckCommands(program: Command): void {
// ==================== check ====================
program
  .command('check')
  .description('检查运行环境（Python、pip 依赖、数据库配置）')
  .option('--json', '输出 JSON 格式，不包含数据库路径或密钥')
  .option('--report', '输出一段可直接粘贴给 AI / 贴进 issue 的诊断结论（已脱敏：用户名与 wxid 换占位符，不含密钥与聊天内容）')
  .option('--fix', '把能确定的一步替你执行（目前只处理"已找到数据目录但还没初始化/上次 init 失败"）：先打印命令再确认')
  .option('--yes', '配合 --fix：跳过确认（脚本用；手动运行时别加）')
  .option('--deep', '额外只读扫描消息分片（每片可读性/条数/时间范围/解码异常/shard_errors；较慢；仅影响 --json 与人读输出，--report 不含）')
  .action(async (opts) => {
    // 微信客户端的**版本**与它自报的**数据目录**：两个分支都要用，所以在这里算一次。
    // 判据见 `wechatClient.ts`（版本取活进程的 `--user-lib-dir`；取不到就是"未知"，不是"没问题"）。
    const client = await detectWechatClient()
    // 客户端自报的数据目录 vs 配置里那个数据库推出来的根：**只比是不是同一份**，
    // 路径本身不进机器可读输出（`wechat-check/v1` 一直是不含路径的）。
    //
    // **只在 4.x 上比**：这个根是从 `ntDbPath`（4.x 的库）推的，而客户端自报的那条来自 4.x 客户端
    // —— 只用 3.x 的用户（`dbPath3x`）比出来的"不是同一份"没有意义，而这句话**只在 false 时打印**
    // ⇒ 那就是一条假警告。判据不成立时给 null（"不知道"），不是 false。
    const { dirname } = await import('node:path')
    // **四层**：`…/xwechat_files/<wxid>/db_storage/message/message_0.db`
    // → message → db_storage → <wxid> → xwechat_files。少一层就退到 `<wxid>` 目录，
    // 于是两个路径永远不相等、永远报"不是同一份"（一个看着很合理的假警告）。
    const dbPathConfigured = String(configService.get('dataVersion') || '') === '4.x'
      ? String(configService.get('ntDbPath') || '')
      : ''
    const configuredRoot = dbPathConfigured
      ? dirname(dirname(dirname(dirname(dbPathConfigured))))
      : ''
    const dataDirMatchesConfig = (client.dataDirs.length && configuredRoot)
      ? client.dataDirs.some(dir => samePath(dir, configuredRoot))
      : null
    // 最近一次 `collectCheckData()` 实际用的解释器：`--deep` 与检索索引探测沿用同一个，
    // 避免“依赖探测用重探测后的新解释器，分片扫描还用旧缓存”这种自相矛盾。
    let effectivePythonCommand = ''
    // `--json`（给机器）与 `--report`（给人/AI）用的是**同一份事实**，所以只探测一次：
    // 两个分支各写一份探测，迟早会出现"JSON 说 Python 可用、报告说不可用"这种自相矛盾。
    const collectCheckData = async () => {
      const { execFileSync } = await import('child_process')
      const requiredDependencies = ['sqlcipher3', 'html2text', 'zstandard', 'cryptography']
      // 可选依赖按功能分组：缺了只是对应功能不可用，不该让整个 check 变红。
      // PIL / requests / fitz / pyzipper 分别服务图片与头像、面板抓取、PDF 渲染、
      // `export --zip --password`（WinZip AES-256）。pyzipper 是 2026-12-05 真机补上的：
      // 它在 requirements.txt 里，但 check 的清单里没有，于是"打包加密为什么报缺包"
      // 在 check 输出里找不到任何线索。
      const optionalDependencies = ['scrapling', 'PIL', 'requests', 'fitz', 'pyzipper']
      const probeRuntime = (command: string) => {
        let version = ''
        try {
          version = execFileSync(command, ['--version'], { windowsHide: true, encoding: 'utf8', timeout: 5000 }).trim()
        } catch {}
        const has = (name: string): boolean => {
          if (!version) return false
          try {
            execFileSync(command, ['-c', `import ${name}`], { windowsHide: true, stdio: 'ignore', timeout: 5000 })
            return true
          } catch {
            return false
          }
        }
        return {
          command,
          version,
          required: Object.fromEntries(requiredDependencies.map(name => [name, has(name)])),
          optional: Object.fromEntries(optionalDependencies.map(name => [name, has(name)])),
        }
      }
      let probe = probeRuntime(getPythonCommand())
      // 旧解释器缓存可能还指向“可执行但缺依赖”的旧 Python（缓存指纹一致、但包被卸了 /
      // 环境切换未被指纹覆盖）。依赖探测失败时最多强制重探测一次；换了解释器就用新的重测一次。
      if (!probe.version || Object.values(probe.required).some(ok => !ok)) {
        const reprobe = reprobePythonCommand()
        if (reprobe.changed) probe = probeRuntime(reprobe.command)
      }
      effectivePythonCommand = probe.command
      const pythonVersion = probe.version
      let daemonAlive = false
      try {
        const { isDaemonAlive } = await import('../../src/services/assistantDaemon.js')
        daemonAlive = isDaemonAlive().alive
      } catch {}
      const engine = String(configService.get('aiEngine') || 'deepseek')
      const { buildDbCoverage } = await import('../../src/services/dbCoverage.js')
      const { parseKeyProviders } = await import('../../src/services/keyProviderService.js')
      const fsProbe = await import('node:fs')
      const statSize = (p: string): number | null => {
        try { return p && fsProbe.existsSync(p) ? fsProbe.statSync(p).size : null } catch { return null }
      }
      const providerParse = parseKeyProviders(configService.get('keyProviders'))
      const msgDbPath = String(configService.get('ntDbPath') || '')
      const contactDbPath = String(configService.get('contactDbPath') || '')
      const snsDbPath = String(configService.get('snsDbPath') || '')
      const favDbPath = String(configService.get('favDbPath') || '')
      const coverage = buildDbCoverage({
        clientVersion: client.version || null,
        dataVersion: String(configService.get('dataVersion') || ''),
        providerCount: providerParse.valid.length,
        dbs: {
          message: {
            path: msgDbPath,
            exists: msgDbPath ? fsProbe.existsSync(msgDbPath) : undefined,
            size: statSize(msgDbPath),
            key: String(configService.get('ntKey') || ''),
            salt: String(configService.get('ntSalt') || ''),
          },
          contact: {
            path: contactDbPath,
            exists: contactDbPath ? fsProbe.existsSync(contactDbPath) : undefined,
            size: statSize(contactDbPath),
            key: String(configService.get('contactKey') || ''),
            salt: String(configService.get('contactSalt') || ''),
          },
          sns: {
            path: snsDbPath,
            exists: snsDbPath ? fsProbe.existsSync(snsDbPath) : undefined,
            size: statSize(snsDbPath),
            key: String(configService.get('snsKey') || ''),
            salt: String(configService.get('snsSalt') || ''),
          },
          favorites: {
            path: favDbPath,
            exists: favDbPath ? fsProbe.existsSync(favDbPath) : undefined,
            size: statSize(favDbPath),
            key: String(configService.get('favKey') || ''),
            passphrase: String(configService.get('favPassphrase') || ''),
          },
        },
      })
      const data = {
        success: true,
        schema: 'weflow-check/v1',
        runtime: {
          node: { available: true, version: process.versions.node },
          python: { available: !!pythonVersion, version: pythonVersion },
        },
        dependencies: {
          required: probe.required,
          optional: probe.optional,
        },
        configuration: {
          initialized: configService.isConfigured(),
          messageDatabase: !!configService.get('ntDbPath') && existsSync(configService.get('ntDbPath')),
          momentsDatabase: !!configService.get('snsDbPath') && existsSync(configService.get('snsDbPath')),
          favoritesDatabase: !!configService.get('favDbPath') && existsSync(configService.get('favDbPath')),
          // `favoritesDatabase` only says the file is there. Reading it also
          // needs a key, and a caller that took the former for "usable" would
          // attempt favorites and always fail.
          favoritesReady: !!configService.get('favDbPath')
            && existsSync(configService.get('favDbPath'))
            && (!!configService.get('favKey') || !!configService.get('favPassphrase')),
        },
        assistant: {
          engine,
          localInference: ['ollama', 'lmstudio'].includes(engine),
          aiConfigured: ['ollama', 'lmstudio'].includes(engine) || !!resolveAiKey(),
          messageChannelLoggedIn: !!configService.get('wechatOcToken'),
          daemonRunning: daemonAlive,
        },
        coverage,
        keyProviders: { configured: providerParse.valid.length, invalid: providerParse.invalid.length },
        // `version` 只从活进程取；取不到就是 null + 一句 `note`（**不是**"没问题"）。
        // `unusableVersionDirs` 是磁盘上的残留版本目录（没有 `Weixin.dll`）—— 指向它们的加载会失败。
        wechatClient: {
          running: client.running,
          version: client.version,
          loadedDirs: client.loadedDirs,
          // 客户端自报的构建 token（并列的第二来源；**不拿它推版本号**，编码规则没解出来）
          versionTokens: client.versionTokens,
          note: client.note,
          unusableVersionDirs: client.unusableVersionDirs,
          // 客户端**自己说**数据目录在哪（与配置不一致时说明两边不是同一份库）
          dataDirs: client.dataDirs,
          // 只报结论（true/false/null），**不带路径** —— 这条 schema 一直是不含路径的
          dataDirMatchesConfig,
          // `update.data` 在场 ⇒ 加载路径可能不由命令行决定：这条不确定必须跟着版本一起出去
          updateData: client.updateData,
          // 只报条数与最近时间（不读崩溃内容）
          crashRecords: client.crashRecords,
          caveats: client.caveats,
          // D-130：本机实际加载的版本 vs 本包验证过的版本（判定只有这一份实现）
          compatibility: {
            verifiedVersion: WECHAT_VERIFIED.version,
            verifiedAt: WECHAT_VERIFIED.verifiedAt,
            verdict: compareWechatVersions(client.version, WECHAT_VERIFIED.version),
          },
        },
      }
      return data
    }

    /**
     * 把 `collectCheckData()` 的结果转成诊断输入。
     *
     * 抽出来是因为**两份输出要用同一份判定**：`--report` 渲染成人读的文本，
     * `--json` 要带上同一套 `nextSteps` 给 Agent。以前只有 `--report` 那份构造了输入，
     * 于是"报告里说下一步是 A、JSON 里什么都没有"——Agent 只能猜。
     */
    const buildDiagnosticInput = (data: Awaited<ReturnType<typeof collectCheckData>>) => ({
      cliVersion: CLI_VERSION,
      // 本地时间：用户对照日志/截图时要能直接对上，UTC 会多一步换算
      generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.versions.node,
      python: {
        command: getPythonCommand(),
        available: !!data.runtime.python.available,
        version: String(data.runtime.python.version || ''),
      },
      dependencies: data.dependencies,
      configuration: data.configuration,
      keys: {
        messageKeyConfigured: !!configService.get('ntKey') || !!configService.get('decryptKey'),
        passphraseConfigured: !!configService.get('favPassphrase'),
      },
      wechatClient: {
        running: data.wechatClient.running,
        version: data.wechatClient.version,
        note: data.wechatClient.note,
        dataDirMatchesConfig: data.wechatClient.dataDirMatchesConfig,
        dataDirs: data.wechatClient.dataDirs,
        unusableVersionDirs: data.wechatClient.unusableVersionDirs,
        compatibility: data.wechatClient.compatibility,
      },
      coverage: data.coverage,
    })

    // `--deep`：只读扫描每个消息分片（可读性/条数/时间范围/zstd 解码异常/shard_errors）。
    // 单独跑 Python，失败只挂在 databaseStatus 里，不改变 check 的退出语义。
    const collectDeepStatus = async (): Promise<any> => {
      const { execFileSync } = await import('child_process')
      try {
        const raw = execFileSync(effectivePythonCommand || getPythonCommand(), [join(resolvePackageRoot(), 'scripts', 'messages_status.py'), '--json'], {
          windowsHide: true, encoding: 'utf-8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024,
        })
        return JSON.parse(raw)
      } catch (e: any) {
        // Python 的失败信封（_cli.fail）写在 stdout；先解析它，既拿到 code 也避免把
        // execFileSync 的 "Command failed: python <绝对路径>/scripts/..." 漏进 JSON。
        try {
          const lines = String(e?.stdout || '').trim().split(/\r?\n/)
          const envelope = JSON.parse(lines[lines.length - 1] || '')
          if (envelope && typeof envelope === 'object') {
            return {
              success: false,
              schema: 'weflow-message-status/v1',
              coverage: 'unavailable',
              code: envelope.code || 'MESSAGE_STATUS_FAILED',
              error: String(envelope.error || '读取失败').slice(0, 300),
            }
          }
        } catch { /* 非 JSON 输出按下面的脱敏兜底 */ }
        const raw = e?.stderr ? String(e.stderr).trim() : (e?.message || String(e))
        const msg = raw.replace(/(?:[A-Za-z]:[\\/]|\/)[^\s"'`]+/g, '<path>').slice(0, 300)
        return { success: false, schema: 'weflow-message-status/v1', coverage: 'unavailable', error: msg }
      }
    }

    // 检索索引状态探测（只读 `search_index.py --status --json`，不建索引、不读聊天正文）。
    // 只把 built/stale/skipped 计数交给 readiness；路径（status 里有）不进对外 JSON。
    const collectSearchIndexStatus = async (): Promise<SearchIndexProbe> => {
      const { execFileSync } = await import('child_process')
      try {
        const raw = execFileSync(
          effectivePythonCommand || getPythonCommand(),
          [join(resolvePackageRoot(), 'scripts', 'search_index.py'), '--status', '--json'],
          { windowsHide: true, encoding: 'utf-8', timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
        )
        const lines = String(raw || '').trim().split(/\r?\n/).filter(line => line.trim())
        const parsed = JSON.parse(lines[lines.length - 1] || '{}')
        if (!parsed || typeof parsed !== 'object') return { executed: true, success: false, code: 'INDEX_STATUS_FAILED' }
        return {
          executed: true,
          success: parsed.success !== false,
          built: parsed.built === true,
          stale: parsed.stale === true,
          needsRebuild: parsed.needsRebuild === true,
          skippedShards: Array.isArray(parsed.skippedShards) ? parsed.skippedShards.length : 0,
          ...(typeof parsed.rows === 'number' ? { rows: parsed.rows } : {}),
        }
      } catch (e: any) {
        let code = 'INDEX_STATUS_FAILED'
        try {
          const lines = String(e?.stdout || '').trim().split(/\r?\n/)
          const envelope = JSON.parse(lines[lines.length - 1] || '')
          if (envelope && typeof envelope.code === 'string' && envelope.code) code = envelope.code
        } catch { /* 非 JSON 输出只保留稳定错误码 */ }
        return { executed: true, success: false, code }
      }
    }

    // `check --deep` 的分片实读结果 → readiness 的 messageRead 探测摘要（只留计数，不带路径/错误原文）。
    const summarizeMessageRead = (deep: any): MessageReadProbe => {
      if (!deep || typeof deep !== 'object') return { executed: false }
      const totals = deep.totals && typeof deep.totals === 'object' ? deep.totals : {}
      return {
        executed: true,
        success: deep.success !== false,
        coverage: String(deep.coverage || (deep.success === false ? 'unavailable' : 'unknown')),
        ...(typeof totals.opened === 'number' ? { opened: totals.opened } : {}),
        ...(typeof totals.failed === 'number' ? { failed: totals.failed } : {}),
        ...(typeof totals.shards === 'number' ? { shards: totals.shards } : {}),
        ...(typeof deep.code === 'string' && deep.code ? { code: deep.code } : {}),
      }
    }

    if (opts.json) {
      const data = await collectCheckData()
      if (opts.deep) (data as any).databaseStatus = await collectDeepStatus()
      // `--json` 是给 Agent 读的：它下一步要做什么，不该只能靠人去读 `--report` 的文本。
      // 这里带上同一套 nextSteps（纯函数，与报告同源），避免两处各说一套。
      const diagInput = buildDiagnosticInput(data)
      // 按任务就绪：顶层 success 仍只表示“诊断本身执行成功”；任务级结论在 readiness.tasks。
      // 未执行实读/索引探测时任务只能是 unverified，不能推断为通过。
      const searchIndex: SearchIndexProbe = data.runtime.python.available
        ? await collectSearchIndexStatus()
        : { executed: false }
      const readiness = buildTaskReadiness({
        python: diagInput.python,
        dependencies: diagInput.dependencies,
        configuration: diagInput.configuration,
        keys: diagInput.keys,
        coverage: diagInput.coverage,
        messageRead: opts.deep ? summarizeMessageRead((data as any).databaseStatus) : { executed: false },
        searchIndex,
      })
      console.log(JSON.stringify({
        ...data,
        nextSteps: nextSteps(diagInput),
        readiness,
      }, null, 2))
      return
    }

    // `--report`：一段**可整段复制**的诊断块（脱敏后）。这是"用户说不清、我们又猜不准"
    // 那个循环的出口 —— issue #3/#9/#10 与 2026-10-18 那封邮件都是同一个根因被描述成四种现象。
    if (opts.report) {
      const data = await collectCheckData()
      console.log(renderDiagnosticReport(buildDiagnosticInput(data)))
      return
    }

    console.log(chalk.cyan('🔍 WeFlow CLI 环境检查\n'))

    // 1. Node.js
    console.log(chalk.white('Node.js:'), chalk.green(`v${process.versions.node}`))

    // 2. Python
    const { execFileSync } = await import('child_process')
    const pythonCommand = getPythonCommand()
    let pythonOk = false
    try {
      const pyVer = execFileSync(pythonCommand, ['--version'], { windowsHide: true, encoding: 'utf-8', timeout: 5000 }).trim()
      // 版本号之外**必须**报路径：2026-12-05 在 macOS 真机上踩过——用户先把依赖装进 venv、
      // 再让 PATH 优先它，但 `~/.weflow-cli/python-cmd.json` 里缓存着更早探测到的
      // /usr/bin/python3，于是 check 一直报"缺少 zstandard"，而那个包明明已经装好了。
      // 只报版本时，这句话看起来像是包没装对。
      console.log(chalk.white('Python: '), chalk.green(pyVer), chalk.gray(`(${pythonCommand})`))
      pythonOk = true
    } catch {
      console.log(chalk.white('Python: '), chalk.red('✗ 未找到'))
    }

    // 3. Pip dependencies
    if (pythonOk) {
      const deps = ['sqlcipher3', 'html2text', 'zstandard', 'cryptography']
      console.log(chalk.white('\nPython 依赖:'))
      let allOk = true
      for (const dep of deps) {
        try {
          execFileSync(pythonCommand, ['-c', `import ${dep}`], { windowsHide: true, stdio: 'ignore', timeout: 5000 })
          console.log(`  ${dep.padEnd(20)} ${chalk.green('✓')}`)
        } catch {
          console.log(`  ${dep.padEnd(20)} ${chalk.red('✗ 缺失')}`)
          allOk = false
        }
      }
      if (!allOk) {
        console.log(chalk.yellow('\n⚠️  运行以下命令安装缺失依赖：'))
        if (process.platform === 'linux') {
          console.log(chalk.gray('  推荐: pip3 install --user -r requirements-lock-linux.txt（或 weflow-cli setup；预编译轮无需系统 C 库）'))
          console.log(chalk.gray('  pip3 install --user sqlcipher3 html2text zstandard cryptography'))
          console.log(chalk.gray('  （sqlcipher3 编译需先: sudo apt install libsqlcipher-dev）'))
          // Ubuntu 23.04+ / Debian 12+ 把系统 Python 标成 externally-managed（PEP 668），
          // 上面那条 --user 会被直接拒绝；不给替代方案，用户会以为是自己环境坏了。
          console.log(chalk.gray('  若提示 externally-managed-environment（PEP 668），二选一：'))
          console.log(chalk.gray('    加 --break-system-packages，或 python3 -m venv ~/.weflow-venv'))
        } else if (process.platform === 'darwin') {
          // 真机实测（2026-12-05）：macOS 上 sqlcipher3 能直接 pip 装上，**不需要 brew**。
          // 之前装不上的真凶是同一批里的 cryptography（最新版要 Rust）导致 pip 整批回滚。
          console.log(chalk.gray('  推荐: weflow-cli setup   （自建 venv，macOS 上会把 cryptography 钉到 <42）'))
          console.log(chalk.gray('  或:   pip install -r requirements-lock-macos.txt（与 setup 同一份平台锁文件）'))
          console.log(chalk.gray('  手工: python3 -m venv ~/.weflow-venv 然后 ~/.weflow-venv/bin/pip install'))
          console.log(chalk.gray('          sqlcipher3 html2text zstandard "cryptography<42"'))
        } else {
          console.log(chalk.gray('  推荐: pip install -r requirements-lock-win.txt（或 weflow-cli setup）'))
          console.log(chalk.gray('  pip install sqlcipher3 html2text zstandard cryptography'))
        }
        // 同一个坑的另一半：包明明装进了别的环境。解释器选择会缓存（见 src/utils/python.ts），
        // 不点明"你刚装完却还报缺"该怎么查，用户只能怀疑包。
        console.log(chalk.gray(`  探测用的解释器: ${pythonCommand}`))
        console.log(chalk.gray('  若你已把依赖装进别的环境（如 venv）却仍报缺失：删掉缓存后重试'))
        console.log(chalk.gray('    rm ~/.weflow-cli/python-cmd.json   （Windows: del %USERPROFILE%\.weflow-cli\python-cmd.json）'))
        console.log(chalk.gray('    或让 weflow-cli 自管环境: weflow-cli setup'))
      }
      // 可选依赖
      // 与 optionalDependencies 同源：缺了只是对应功能不可用，
      // 提示里要写**这个包**的安装命令（之前写死成 scrapling，扩列表时会骗人）。
      const optDeps: Array<[string, string]> = [
        ['scrapling', 'scrapling'],
        ['PIL', 'pillow'],
        ['requests', 'requests'],
        ['fitz', 'pymupdf'],
        ['pyzipper', 'pyzipper'],
      ]
      console.log(chalk.white('\n可选依赖（按功能需要，缺了对应命令会提示安装）:'))
      for (const [dep, pkgName] of optDeps) {
        try {
          execFileSync(pythonCommand, ['-c', `import ${dep}`], { windowsHide: true, stdio: 'ignore', timeout: 5000 })
          console.log(`  ${dep.padEnd(20)} ${chalk.green('✓')}`)
        } catch {
          console.log(`  ${dep.padEnd(20)} ${chalk.gray(`○ (pip install ${pkgName})`)}`)
        }
      }
    }

    // 3.5 微信版本兼容（D-130）：本机加载的 vs 本包验证过的
    {
      const verdict = compareWechatVersions(client.version, WECHAT_VERIFIED.version)
      const mark = verdict === 'verified' ? chalk.green('✓') : verdict === 'newer-than-verified' ? chalk.yellow('⚠') : chalk.gray('·')
      console.log(chalk.white('\n微信版本兼容:'))
        // 原因措辞的单一来源：三种“不知道”（视图隔离 / 平台不支持探测 / 客户端没开）
        // 必须分开说，否则 Linux 上会把“探测不支持”讲成“微信没在运行”（D-145）。
        const { reason: unknownReason, compatReason } =
          describeUnknownVersionReason({ platform: process.platform, viewFiltered: client.viewFiltered })
      console.log(`  ${mark} ${client.version ?? unknownReason} · ${describeCompatVerdict(verdict, WECHAT_VERIFIED.version, compatReason)}`)
    }

    // 4. Config
    console.log(chalk.white('\n配置状态:'))
    const configured = configService.isConfigured()
    const hasKey = !!configService.get('ntKey') || !!configService.get('decryptKey')
      if (configured && hasKey) {
        // "配置齐了"不等于"这台机器上能用"：从 Windows 拷过来的 config.json
        // 路径全是 C:\…，在 Linux 上一个都不存在。只报"✓ 已初始化"会让人
        // 以为一切正常（2026-11-01 实测：数据目录全不存在仍报已初始化）。
        const configuredPaths = [
          configService.get('ntDbPath'), configService.get('dbPath'), configService.get('dbPath3x'),
        ].filter((v): v is string => !!v)
        const missing = configuredPaths.filter((v) => !existsSync(v))
        if (missing.length > 0) {
          console.log(chalk.yellow('  ○ 已配置，但数据目录在本机不存在'))
          console.log(chalk.gray('    可能是从另一台机器拷来的配置（例如 Windows 的 C: 路径）。'))
          console.log(chalk.gray('    在本机重新运行: weflow-cli init'))
        } else {
          console.log(chalk.green('  ✓ 已初始化 — 可以运行 weflow-cli'))
        }
      } else {
        const { readInitFailure, describeInitFailure } = await import('../../src/services/initState.js')
        const lastFailure = readInitFailure()
        const lines = describeInitFailure(lastFailure)
        if (lines) {
          // 跑到这里说明用户**试过** init 但没成功。只报"未初始化"会让人以为
          // 是密钥取不到（issue #13 就是这样被理解的）。把上次的原因摆出来。
          for (const line of lines) console.log(chalk.yellow(line))
        } else {
          console.log(chalk.yellow('  ○ 未初始化 — 运行 weflow-cli init'))
        }
        if (opts.fix) {
          // 推断能确定的那一步，但**先打印、再确认**（见 src/services/initFix.ts）。
          const { planInitFix } = await import('../../src/services/initFix.js')
          const detectedRoot = (client as any)?.dataDir || configService.get('dbPath') || null
          const plan = planInitFix({
            configured,
            detectedPath: detectedRoot,
            lastInitError: lastFailure ? { message: lastFailure.message } : null,
          })
          if (!plan) {
            // P1-5：消息库缺密钥且用户配置了 keyProviders 时，建议并（确认后）执行 provider 取钥
            const { buildDbCoverage } = await import('../../src/services/dbCoverage.js')
            const { parseKeyProviders } = await import('../../src/services/keyProviderService.js')
            const probe = await import('node:fs')
            const providers = parseKeyProviders(configService.get('keyProviders'))
            const msgPath = String(configService.get('ntDbPath') || '')
            const size = msgPath && probe.existsSync(msgPath) ? probe.statSync(msgPath).size : null
            const cov = buildDbCoverage({
              clientVersion: client.version || null,
              dataVersion: String(configService.get('dataVersion') || ''),
              providerCount: providers.valid.length,
              dbs: {
                message: {
                  path: msgPath,
                  exists: msgPath ? probe.existsSync(msgPath) : undefined,
                  size,
                  key: String(configService.get('ntKey') || ''),
                  salt: String(configService.get('ntSalt') || ''),
                },
              },
            })
            const msgCov = cov.find(c => c.db === 'message')
            if (msgCov?.state === 'missing_key' && providers.valid.length > 0) {
              console.log(chalk.cyan('\n我准备执行：'))
              console.log(chalk.gray('  weflow-cli key-provider resolve --yes'))
              console.log(chalk.gray(`  原因：配置了 ${providers.valid.length} 个 keyProviders，消息库缺少密钥`))
              const { createInterface } = await import('node:readline/promises')
              let proceed = Boolean(opts.yes)
              if (!proceed) {
                const rl = createInterface({ input: process.stdin, output: process.stdout })
                const answer = (await rl.question('  继续？[y/N] ')).trim().toLowerCase()
                rl.close()
                proceed = answer === 'y' || answer === 'yes'
              }
              if (!proceed) {
                console.log(chalk.gray('  已取消，配置未改动。'))
              } else {
                const { spawn } = await import('node:child_process')
                const child = spawn(process.execPath, [process.argv[1], 'key-provider', 'resolve', '--yes'], { stdio: 'inherit', windowsHide: true })
                await new Promise<void>((resolve) => child.on('exit', (code) => { process.exitCode = code || 0; resolve() }))
              }
            } else {
              console.log(chalk.gray('  --fix：没有可以替你执行的一步（探测不到数据目录，或配置已可用）'))
            }
          } else {
            console.log(chalk.cyan('\n我准备执行：'))
            console.log(chalk.gray(`  ${plan.command}`))
            console.log(chalk.gray(`  原因：${plan.reason}`))
            const { createInterface } = await import('node:readline/promises')
            let proceed = Boolean(opts.yes)
            if (!proceed) {
              const rl = createInterface({ input: process.stdin, output: process.stdout })
              const answer = (await rl.question('  继续？[y/N] ')).trim().toLowerCase()
              rl.close()
              proceed = answer === 'y' || answer === 'yes'
            }
            if (!proceed) {
              console.log(chalk.gray('  已取消，配置未改动。'))
            } else {
              const { spawn } = await import('node:child_process')
              const child = spawn(process.execPath, [process.argv[1], ...plan.args], { stdio: 'inherit', windowsHide: true })
              await new Promise<void>((resolve) => child.on('exit', (code) => { process.exitCode = code || 0; resolve() }))
            }
          }
        }
      }


      // 4.5 数据可读性：把“配置对不对”升级成“到底能读几个库”。
      // Linux 上自动提密钥走不通（4.1.12.26+ 用口令 + 每分片派生），用户最需要的
      // 就是这句话；没有凭据时安静跳过，不制造无谓的 Python 冷启动。
      // 没有凭据时**更要**说这一句：Linux 上“什么都没配”正是用户当前的处境，
      // 安静跳过会让人以为 check 通过了、只是数据没写。key-status 在无凭据时
      // 不跑 PBKDF2，代价只有一次 Python 启动。
      if (!opts.json) {
        try {
          const { execFile } = await import('child_process')
          const { promisify } = await import('util')
          const { stdout } = await promisify(execFile)(
            getPythonCommand(),
            [join(resolvePackageRoot(), 'scripts', 'nt_decrypt.py'), 'key-status', '--json'],
            { timeout: 180_000, maxBuffer: 5 * 1024 * 1024 })
          const line = (stdout || '').split('\n').filter((l) => l.trim().startsWith('{')).pop()
          if (line) {
            const st = JSON.parse(line) as { mode: string; total: number; matched: number; verdict: string }
            const label = st.mode === 'passphrase' ? '口令' : '密钥'
            if (st.mode === 'none') {
              console.log(chalk.yellow(`  数据可读性: 未配置凭据（${st.total} 个库都读不了）`))
            } else if (st.verdict === 'no-databases' || st.total === 0) {
              // 一个库都没找到 ≠ 密钥不对。混着说会让人去换口令，
              // 而真因是数据目录路径或权限（2026-11-01 在迁移配置上实测踩到）。
              console.log(chalk.yellow('  数据可读性: 没找到可读的数据库（检查数据目录路径与权限）'))
            } else if (st.verdict === 'ok') {
              console.log(chalk.green(`  数据可读性: ${label}可解开 ${st.matched}/${st.total} 个库`))
            } else {
              console.log(chalk.yellow(`  数据可读性: 只有 ${st.matched}/${st.total} 个库可读 —— ${label}可能不对`))
              console.log(chalk.gray('    先验证: python3 scripts/nt_decrypt.py key-status'))
            }
          }
        } catch {
          // 这一步属于“锦上添花”：跑不起来（没装依赖、脚本缺失）不能把 check 弄挂。
        }
      }
    // 4.6 联系人名称是否可用：昵称显示成 id 时，用户会以为是"分组/改名"，其实是
    // 联系人库没打开。这里先给结论，避免他去猜。判断只看"有没有可用密钥"，
    // 不打开库（打开一次要起 Python，check 不该为它变慢）。
    {
      const contactPath = configService.get('contactDbPath')
      if (!opts.json && contactPath && existsSync(contactPath)) {
        const hasFieldKey = !!(configService.get('contactKey') && configService.get('contactSalt'))
        let hasMappedKey = false
        try {
          const rawMap = configService.get('dbKeyMap')
          const map = rawMap ? JSON.parse(String(rawMap)) : {}
          const header = readFileSync(contactPath).subarray(0, 16).toString('hex')
          hasMappedKey = Boolean((map as Record<string, string>)[header])
        } catch { /* 读不到库头就当没有 */ }
        if (hasFieldKey || hasMappedKey) {
          console.log(chalk.green('  联系人名称: 可用'))
        } else {
          console.log(chalk.yellow('  联系人名称: 未就绪 —— 昵称会显示成 id（运行 weflow-cli dbkey --scan --save）'))
        }
      }
    }

    // 5. Databases & extensions
    const dbRows: Array<[string, string, boolean]> = [
      ['消息数据库', configService.get('ntDbPath'), true],
      ['朋友圈数据库', configService.get('snsDbPath'), true],
      ['收藏数据库', configService.get('favDbPath'), true],
    ]
    for (const [label, path, keyRequired] of dbRows) {
      if (path && existsSync(path)) {
        const stat = (await import('fs')).statSync(path)
        const mb = (stat.size / 1024 / 1024).toFixed(0)
        console.log(chalk.white(`  ${label}: ${path} (${mb}MB)`))
        // 微信"存储位置"设到别的盘时，用户目录下那个是**junction**：显示的是 C 盘路径，
        // 数据其实在 D 盘。不点出来的话，用户会以为配置指错了地方（2026-10-19 实测：
        // `C:\Users\…\xwechat_files` → `D:\微信\xwechat_files`）。
        try {
          const { realpathSync } = await import('fs')
          const real = realpathSync(path)
          if (real.toLowerCase() !== path.toLowerCase()) {
            console.log(chalk.gray(`    ↳ 软链指向 ${real}`))
          }
        } catch { /* 解析不了就不说，别拿它当错误 */ }
      } else {
        const hint = keyRequired ? ' (可选, init 或 sns/fav 命令配置)' : ''
        console.log(chalk.gray(`  ${label}: 未配置${hint}`))
      }
    }

    // 6. 微信客户端版本（`client` / `dataDirMatchesConfig` 在 action 开头已经算过）
    console.log(chalk.white('\n微信客户端:'))
    if (client.version) {
      // 并列报上客户端自报的构建 token：这是"哪个构建"的第二个来源（**不用它推版本号**）
      const token = client.versionTokens.length ? chalk.gray(`  · 自报构建 ${client.versionTokens.join('、')}`) : ''
      // Linux 没有"已加载的版本目录"（那是 Windows 的模块扫描结果），
      // 以前这里会印出 `(undefined)`——真实输出里很难看。
      const loadedDir = client.loadedDirs[0]
      console.log(chalk.green(`  ✓ 运行时加载 ${client.version}`)
        + (loadedDir ? chalk.gray(` (${loadedDir})`) : '') + token)
    } else {
      // **说"未知"而不是"没问题"**：取不到就说取不到，别给人一个假的安心
      console.log(chalk.gray(`  ○ 版本未知 — ${client.note}`))
    }
    for (const dead of client.unusableVersionDirs) {
      console.log(chalk.yellow(`  ! 残留版本目录 ${dead.dir}：只剩 ${dead.files} 个文件（没有 Weixin.dll）`))
      console.log(chalk.gray('    指向它的加载会失败；如果客户端起不来，先看这里'))
    }
    // `update.data` 在场时上面那个版本**未必**是加载的那个 —— 这句话要跟着它一起出现
    for (const caveat of client.caveats) {
      console.log(chalk.yellow(`  ⚠ ${caveat}`))
    }
    if (client.dataDirs.length) {
      console.log(chalk.gray(`  · 客户端自报数据目录: ${client.dataDirs.join('、')}`))
      if (dataDirMatchesConfig === false) {
        // 不一致 = 两边可能不是同一份库（本机数据目录还有 D 盘软链，这条已经按真身比过）
        console.log(chalk.yellow('    ⚠ 与配置里那个数据库推出来的根**不是同一份** —— 先确认你在读的是客户端正在写的那份'))
      }
    }
    const crashes = client.crashRecords.reports + client.crashRecords.records
    if (crashes > 0) {
      const when = client.crashRecords.newest ? client.crashRecords.newest.slice(0, 16).replace('T', ' ') : '时间读不到'
      console.log(chalk.gray(`  · 客户端崩溃记录 ${crashes} 份（最近 ${when}）—— 客户端崩过时数据读不出来，先看这条`))
    }

    // 7. Assistant (第二大脑)
    console.log(chalk.white('\n第二大脑 Agent:'))
    const aiKey = resolveAiKey()
    const aiBase = configService.get('aiBaseUrl')
    const engine = String(configService.get('aiEngine') || 'deepseek')
    if (['ollama', 'lmstudio'].includes(engine)) {
      console.log(chalk.green(`  AI 引擎: ${engine} (本地推理, 数据不出网)`))
    } else if (aiKey) {
      console.log(chalk.green(`  AI 引擎: ${aiBase ? `自定义端点 (${configService.get('aiModel') || 'deepseek-chat'})` : 'DeepSeek'}`))
    } else {
      console.log(chalk.gray('  AI 引擎: 未配置 (config set deepseekApiKey <key>)'))
    }
    const ocToken = configService.get('wechatOcToken')
    console.log(ocToken
      ? chalk.green('  消息通道: 已登录 (login-wechat)')
      : chalk.gray('  消息通道: 未登录 (weflow-cli login-wechat)'))
    try {
      const { isDaemonAlive } = await import('../../src/services/assistantDaemon.js')
      const { alive, pid } = isDaemonAlive()
      console.log(alive
        ? chalk.green(`  守护进程: 运行中 (pid ${pid})`)
        : chalk.gray('  守护进程: 未运行 (weflow-cli assistant start)'))
    } catch { /* daemon 模块不可用时跳过 */ }

    if (opts.deep) {
      const deep = await collectDeepStatus()
      console.log(chalk.white('\n消息分片深度状态（--deep）:'))
      if (!deep?.success) {
        console.log(chalk.yellow(`  ! ${deep?.error || '读取失败'}`))
      } else {
        const t = deep.totals || {}
        console.log(chalk.gray(`  coverage=${deep.coverage} · 分片 ${t.shards ?? 0}（可读 ${t.opened ?? 0} / 失败 ${t.failed ?? 0}）· 消息 ${t.messages ?? 0} · 解码异常 ${t.decodeErrors ?? 0}`))
        for (const s of deep.shards || []) {
          const mark = s.state === 'ready' ? chalk.green('✓') : chalk.yellow('!')
          console.log(`  ${mark} ${s.name}: ${s.state} · ${s.messages} 条 · 解码异常 ${s.decodeErrors}`)
        }
        for (const err of deep.shard_errors || []) {
          console.log(chalk.yellow(`  ! ${err.name}: ${err.reason}`))
        }
      }
    }
    console.log()
  })
}
