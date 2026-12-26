/**
 * scene 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { assistantScenes, type Scene, validateSceneId } from '../../src/services/assistantScenes.js'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

export function registerSceneCommands(program: Command): void {
  // ==================== scene (会话场景) ====================
  const pluginCmd = program
    .command('plugin')
    .description('MCP 工具插件：把外部 MCP server 的工具并进本项目的工具面（进程外运行，默认每次调用需确认）')

  /**
   * `pluginService` 会拉起 `@modelcontextprotocol/sdk`（以及 zod / ajv 等约 200 个模块），
   * 只在真的跑 `plugin` 子命令时才加载 —— 否则 `--help` 和所有别的命令都要为它付冷启动。
   * 缓存同一个 Promise，同一进程里多次调用只加载一次。
   */
  let pluginServicePromise: Promise<typeof import('../../src/services/pluginService.js')> | undefined
  const loadPluginService = () => (pluginServicePromise ??= import('../../src/services/pluginService.js'))

  /** 三个动作共用的失败出口：`--json` 时给机器看的错误码，否则给人看的一句话。 */
  function pluginFail(error: unknown, json?: boolean): never {
    const message = error instanceof Error ? error.message : String(error)
    if (json) console.log(JSON.stringify({ success: false, code: 'SCENE_FAILED', error: message }))
    else console.error(chalk.red(message))
    process.exit(1)
  }

  pluginCmd
    .command('list')
    .description('列出已注册的插件')
    .option('--json', 'JSON 输出')
    .action(async (opts) => {
      const { listPlugins } = await loadPluginService()
      // **默认不打印插件目录路径**：机器输出里给路径会把本机用户名带进日志/issue。
      const rows = listPlugins().map(p => ({
        id: p.id,
        name: p.manifest.name,
        version: p.manifest.version,
        kind: p.manifest.kind,
        enabled: p.enabled,
        trusted: p.trusted,
        network: p.manifest.permissions?.network === true,
        description: p.manifest.description || '',
      }))
      if (opts.json) {
        console.log(JSON.stringify({ success: true, total: rows.length, plugins: rows }))
        return
      }
      if (!rows.length) {
        console.log(chalk.gray('还没有注册任何插件'))
        console.log(chalk.gray('装一个：weflow-cli plugin add <插件目录>'))
        return
      }
      for (const r of rows) {
        const flags = [
          r.kind === 'knowledge-source' ? '知识源' : '',
          r.enabled ? '' : '已禁用',
          r.trusted ? '已信任' : '需确认',
          r.network ? '声明联网' : '',
        ].filter(Boolean).join(' · ')
        console.log(`${chalk.cyan(r.id)} v${r.version}  ${r.name}${flags ? chalk.gray('  [' + flags + ']') : ''}`)
        if (r.description) console.log(chalk.gray(`    ${r.description.slice(0, 100)}`))
      }
    })

  pluginCmd
    .command('add <dir>')
    .description('注册一个插件目录（该目录里要有 weflow-plugin.json）')
    .option('--json', 'JSON 输出')
    .action(async (dir, opts) => {
      try {
        const { addPlugin } = await loadPluginService()
        const record = addPlugin(dir)
        if (opts.json) {
          console.log(JSON.stringify({ success: true, id: record.id, name: record.manifest.name, enabled: true, trusted: false }))
          return
        }
        console.log(`${chalk.green('已注册')} ${chalk.cyan(record.id)} ${record.manifest.name}`)
        console.log(chalk.gray('未信任状态：调用它的工具需要带 confirm: true。检查它能不能起来：weflow-cli plugin doctor'))
      } catch (e) {
        pluginFail(e, opts.json)
      }
    })

  pluginCmd
    .command('remove <id>')
    .description('从注册表移除一个插件（不删插件目录本身）')
    .option('--yes', '跳过确认')
    .option('--json', 'JSON 输出')
    .action(async (id, opts) => {
      try {
        if (!opts.yes) {
          if (opts.json) {
            console.log(JSON.stringify({
              success: false,
              code: 'CONFIRMATION_REQUIRED',
              error: '这是本机注册表的写操作：先确认，再加 --yes 执行',
            }))
            process.exit(1)
          }
          const { confirmed } = await prompt([{
            type: 'confirm',
            name: 'confirmed',
            message: `从注册表移除插件 ${id}？（插件目录不会被删除）`,
            default: false,
          }])
          if (!confirmed) {
            console.log(chalk.gray('已取消'))
            return
          }
        }
        const { removePlugin } = await loadPluginService()
        const removed = removePlugin(id)
        if (!removed) {
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'PLUGIN_NOT_FOUND', error: `没有这个插件：${id}` }))
          else console.error(chalk.red(`没有这个插件：${id}`))
          process.exit(1)
        }
        if (opts.json) console.log(JSON.stringify({ success: true, removed: id }))
        else console.log(chalk.green(`已移除 ${id}`))
      } catch (e) {
        pluginFail(e, opts.json)
      }
    })

  for (const [name, enabled] of [['enable', true], ['disable', false]] as const) {
    pluginCmd
      .command(`${name} <id>`)
      .description(`${name === 'enable' ? '启用' : '禁用'}一个插件（${name === 'enable' ? '工具会出现在 MCP 工具表里' : '工具不再出现在 MCP 工具表里'}）`)
      .option('--json', 'JSON 输出')
      .action(async (id, opts) => {
        try {
          const { setPluginFlags } = await loadPluginService()
          const record = setPluginFlags(id, { enabled })
          if (opts.json) console.log(JSON.stringify({ success: true, id: record.id, enabled: record.enabled }))
          else console.log(chalk.green(`${record.enabled ? '已启用' : '已禁用'} ${record.id}`))
        } catch (e) {
          pluginFail(e, opts.json)
        }
      })
  }

  for (const [name, trusted] of [['trust', true], ['untrust', false]] as const) {
    pluginCmd
      .command(`${name} <id>`)
      .description(trusted ? '信任该插件：调用其工具不再需要 confirm' : '取消信任：调用其工具重新需要 confirm')
      .option('--json', 'JSON 输出')
      .action(async (id, opts) => {
        try {
          const { setPluginFlags } = await loadPluginService()
          const record = setPluginFlags(id, { trusted })
          if (opts.json) console.log(JSON.stringify({ success: true, id: record.id, trusted: record.trusted }))
          else if (record.trusted) {
            console.log(chalk.yellow(`已信任 ${record.id}：它的工具将被直接调用，不再逐次确认`))
            console.log(chalk.gray('这是你的判断，不是对插件的评估——它仍然是第三方代码。'))
          } else console.log(chalk.green(`已取消信任 ${record.id}`))
        } catch (e) {
          pluginFail(e, opts.json)
        }
      })
  }

  pluginCmd
    .command('doctor')
    .description('逐个启动插件并报告能否连通、有哪些工具、声明了什么')
    .option('--json', 'JSON 输出')
    .action(async (opts) => {
      const { listPlugins, checkPluginHealth, registryFile, pluginRoot } = await loadPluginService()
      const records = listPlugins()
      if (!records.length) {
        if (opts.json) console.log(JSON.stringify({ success: true, total: 0, plugins: [] }))
        else console.log(chalk.gray('还没有注册任何插件'))
        return
      }
      const results = []
      for (const record of records) results.push(await checkPluginHealth(record))
      if (opts.json) {
        console.log(JSON.stringify({ success: true, total: results.length, plugins: results }))
        return
      }
      for (const r of results) {
        const isSource = r.kind === 'knowledge-source'
        const state = !r.enabled
          ? chalk.gray('已禁用')
          : isSource
            ? chalk.green('就绪')
            : r.ok ? chalk.green('可连通') : chalk.red('连不上')
        const tail = !isSource && r.ok ? chalk.gray(`  ${r.toolCount} 个工具`) : ''
        console.log(`${chalk.cyan(r.id)} v${r.version}  ${state}${tail}`)
        if (r.error) console.log(chalk.red(`    ${r.error}`))
        for (const tool of r.tools) console.log(chalk.gray(`    · ${tool}`))
        for (const warning of r.warnings) console.log(chalk.yellow(`    ⚠ ${warning}`))
        if (r.permissions?.writes?.length) {
          console.log(chalk.gray(`    声明会写：${r.permissions.writes.join('、')}（仅为声明，宿主无法核实）`))
        }
      }
      console.log(chalk.gray(`\n注册表：${registryFile()}`))
      console.log(chalk.gray(`插件目录：${pluginRoot()}`))
    })

  pluginCmd
    .command('run <id>')
    .description('跑一次知识源插件：产出卡片，并交给知识库消费端读一遍')
    .option('--since <date>', '起始日期 YYYY-MM-DD')
    .option('--until <date>', '结束日期 YYYY-MM-DD')
    .option('--input <dir>', '传给插件的输入目录')
    .option('--out <dir>', '卡片输出目录（缺省 output/<id>-notes）')
    .option('--json', 'JSON 输出')
    .action(async (id, opts) => {
      const { listPlugins, runKnowledgeSource, lintCards } = await loadPluginService()
      const record = listPlugins().find(p => p.id === id)
      if (!record) {
        pluginFail(new Error(`没有这个插件：${id}`), opts.json)
        return
      }
      const run = await runKnowledgeSource(record, {
        since: opts.since,
        until: opts.until,
        inputDir: opts.input,
        outDir: opts.out,
      })
      if (!run.ok) {
        const tail = run.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-5).join('\n')
        if (opts.json) {
          console.log(JSON.stringify({
            success: false,
            code: 'PLUGIN_FAILED',
            id,
            error: run.error || '插件失败',
            stderr: tail,
          }))
          process.exit(1)
        }
        console.error(chalk.red(`采集失败：${run.error || '插件失败'}`))
        if (tail) console.error(chalk.gray(tail))
        process.exit(1)
      }

      // 卡片是给消费端读的，不是给人读的：这里真的跑一遍消费端再报结果。
      const lint = await lintCards(run.outDir)
      if (opts.json) {
        console.log(JSON.stringify({
          success: true,
          id,
          outDir: run.outDir,
          cards: lint.cards,
          readable: lint.readable,
          links: lint.links,
          skipped: lint.skipped,
          lintError: lint.error,
        }))
        return
      }
      console.log(`${chalk.green('已采集')} ${chalk.cyan(id)} → ${run.outDir}`)
      if (!lint.ok) {
        console.log(chalk.yellow(`卡片体检没跑成：${lint.error}`))
        return
      }
      console.log(`卡片 ${lint.cards} 张，消费端读出 ${lint.readable} 张（共 ${lint.links} 条概念链接）`)
      for (const skip of lint.skipped.slice(0, 8)) {
        console.log(chalk.yellow(`  ⚠ ${skip.file}：${skip.reason}`))
      }
      if (lint.skipped.length > 8) console.log(chalk.gray(`  …还有 ${lint.skipped.length - 8} 张`))
      if (lint.readable < lint.cards) {
        console.log(chalk.gray('被跳过的卡片不会产生概念页；按上面的原因改插件，然后重跑。'))
      }
    })

  const sceneCmd = program
    .command('scene')
    .description('会话场景：按会话生效的提示词预设（绑定 → 关键词 → 上次用过的）')

  /** 写场景是**本机文件写**，不是 python mutation：同样两段式，措辞照 todos 那条 */
  async function confirmSceneWrite(
    opts: { dryRun?: boolean; yes?: boolean; json?: boolean },
    preview: Record<string, unknown>,
    message: string,
    apply: () => { ok: boolean; reason?: string },
  ): Promise<void> {
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify({ success: true, dryRun: true, ...preview }))
      else console.log(chalk.cyan('预览：') + message)
      return
    }
    if (!opts.yes) {
      if (opts.json) {
        console.log(JSON.stringify({
          success: false,
          code: 'CONFIRMATION_REQUIRED',
          error: '先使用 --dry-run --json 预览，再由用户确认后使用 --yes --json 执行',
        }))
        process.exit(1)
      }
      const { confirmed } = await prompt([{ type: 'confirm', name: 'confirmed', message, default: false }])
      if (!confirmed) {
        console.log(chalk.gray('已取消'))
        return
      }
    }
    const result = apply()
    if (result.ok) assistantScenes.save()
    const saved = result.ok && !assistantScenes.lastSaveError
    if (opts.json) {
      if (!result.ok) {
        console.log(JSON.stringify({ success: false, code: 'SCENE_OPERATION_FAILED', error: result.reason }))
        process.exit(1)
      }
      // 写失败要说出来：`save()` 不抛异常，代价是必须有地方把它讲出来
      console.log(JSON.stringify({
        success: saved,
        ...(saved ? {} : { code: 'SCENE_SAVE_FAILED', error: assistantScenes.lastSaveError }),
        ...preview,
      }))
      if (!saved) process.exit(1)
      return
    }
    if (!result.ok) {
      console.log(chalk.red(`✗ ${result.reason}`))
      process.exit(1)
    }
    if (!saved) console.log(chalk.red(`⚠ 已改动内存，但落盘失败：${assistantScenes.lastSaveError}`))
    else console.log(chalk.green('✓ 完成'))
  }

  sceneCmd
    .command('list')
    .description('列出所有场景')
    .option('--json', 'JSON 输出')
    .action((opts) => {
      const scenes = assistantScenes.list()
      if (opts.json) {
        console.log(JSON.stringify({ success: true, total: scenes.length, scenes }))
        return
      }
      if (!scenes.length) {
        console.log(chalk.gray('还没有场景。加一个：'))
        console.log(chalk.gray('  weflow-cli scene add --id 日报 --keywords 日报,推文 --instruction "按主题分组" --dry-run'))
        return
      }
      for (const s of scenes) {
        console.log(`${s.enabled ? chalk.cyan(s.id) : chalk.gray(s.id + ' [已停用]')}  ${s.name}`)
        if (s.keywords.length) console.log(chalk.gray(`    关键词：${s.keywords.join('、')}`))
        if (s.instruction) console.log(chalk.gray(`    ${s.instruction.split('\n')[0].slice(0, 80)}`))
      }
    })

  sceneCmd
    .command('show')
    .argument('<id>', '场景 id')
    .description('打印一个场景的全部字段')
    .option('--json', 'JSON 输出')
    .action((id, opts) => {
      const scene = assistantScenes.get(id)
      if (!scene) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'SCENE_NOT_FOUND', error: `没有场景「${id}」` }))
        else console.log(chalk.red(`没有场景「${id}」`))
        process.exit(1)
      }
      if (opts.json) {
        console.log(JSON.stringify({ success: true, scene }))
        return
      }
      console.log(`id        ${scene.id}`)
      console.log(`名称      ${scene.name}`)
      console.log(`状态      ${scene.enabled ? '启用' : '已停用'}`)
      console.log(`关键词    ${scene.keywords.join('、') || '（无）'}`)
      console.log(`所需技能  ${scene.skills.join('、') || '（无）'}`)
      console.log(`附加指令  ${scene.instruction || '（无）'}`)
      if (scene.outputSpec) console.log(`输出规范  ${scene.outputSpec}`)
    })

  sceneCmd
    .command('add')
    .description('新增一个场景')
    .requiredOption('--id <id>', '场景 id（字母数字开头，可用 . _ -）')
    .option('--name <name>', '显示名（默认用 id）')
    .option('--keywords <list>', '关键词，逗号分隔')
    .option('--instruction <text>', '附加指令（长文本用 --from-file）')
    .option('--from-file <path>', '从文件读附加指令（多行中文走这条）')
    .option('--output-spec <text>', '输出规范')
    .option('--skills <list>', '所需技能 id，逗号分隔')
    .option('--dry-run', '仅预览，不写入')
    .option('--yes', '确认写入')
    .option('--json', 'JSON 输出')
    .action(async (opts) => {
      const id = String(opts.id || '').trim()
      const idError = validateSceneId(id)
      if (idError) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'INVALID_SCENE_ID', error: idError }))
        else console.log(chalk.red(idError))
        process.exit(1)
      }
      let instruction = String(opts.instruction || '')
      if (opts.fromFile) {
        const path = String(opts.fromFile)
        if (!existsSync(path)) {
          if (opts.json) console.log(JSON.stringify({ success: false, code: 'FILE_NOT_FOUND', error: `读不到 ${path}` }))
          else console.log(chalk.red(`读不到 ${path}`))
          process.exit(1)
        }
        instruction = readFileSync(path, 'utf8')
      }
      const splitList = (v: unknown): string[] => String(v || '').split(/[,;]/).map(s => s.trim()).filter(Boolean)
      const scene: Scene = {
        id,
        name: String(opts.name || '').trim() || id,
        keywords: splitList(opts.keywords),
        instruction,
        outputSpec: String(opts.outputSpec || ''),
        skills: splitList(opts.skills),
        enabled: true,
      }
      await confirmSceneWrite(opts, { action: 'scene.add', scene: { ...scene, instruction: `(${instruction.length} 字)` } },
        `确认新增场景「${scene.name}」？`, () => assistantScenes.add(scene))
    })

  sceneCmd
    .command('remove')
    .argument('<id>', '场景 id')
    .description('删除一个场景（连同指向它的绑定）')
    .option('--dry-run', '仅预览，不删除')
    .option('--yes', '确认删除')
    .option('--json', 'JSON 输出')
    .action(async (id, opts) => {
      const scene = assistantScenes.get(id)
      if (!scene) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'SCENE_NOT_FOUND', error: `没有场景「${id}」` }))
        else console.log(chalk.red(`没有场景「${id}」`))
        process.exit(1)
      }
      await confirmSceneWrite(opts, { action: 'scene.remove', id }, `确认删除场景「${scene.name}」？`,
        () => { assistantScenes.remove(id); return { ok: true } })
    })

  const toggleScene = (on: boolean) => async (id: string, opts: { dryRun?: boolean; yes?: boolean; json?: boolean }) => {
    const scene = assistantScenes.get(id)
    if (!scene) {
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'SCENE_NOT_FOUND', error: `没有场景「${id}」` }))
      else console.log(chalk.red(`没有场景「${id}」`))
      process.exit(1)
    }
    await confirmSceneWrite(opts, { action: on ? 'scene.enable' : 'scene.disable', id },
      `确认${on ? '启用' : '停用'}场景「${scene.name}」？`,
      () => ({ ok: assistantScenes.setEnabled(id, on) }))
  }

  sceneCmd.command('enable')
    .argument('<id>', '场景 id')
    .description('启用一个场景')
    .option('--dry-run', '仅预览').option('--yes', '确认').option('--json', 'JSON 输出')
    .action(toggleScene(true))

  sceneCmd.command('disable')
    .argument('<id>', '场景 id')
    .description('停用一个场景（它不再参与匹配）')
    .option('--dry-run', '仅预览').option('--yes', '确认').option('--json', 'JSON 输出')
    .action(toggleScene(false))

  sceneCmd
    .command('bind')
    .argument('<conversation>', '会话 id（微信里就是 conversationId；本机面板用它的记忆桶）')
    .requiredOption('--scene <id>', '要绑定的场景 id')
    .description('把某个场景固定绑到一个会话')
    .option('--dry-run', '仅预览').option('--yes', '确认').option('--json', 'JSON 输出')
    .action(async (conversation, opts) => {
      const id = String(opts.scene || '').trim()
      await confirmSceneWrite(opts, { action: 'scene.bind', conversation, scene: id },
        `确认把场景「${id}」绑到会话 ${conversation}？`,
        () => assistantScenes.bind(conversation, id))
    })

  sceneCmd
    .command('unbind')
    .argument('<conversation>', '会话 id')
    .description('解绑：这个会话回到按关键词自动挑')
    .option('--dry-run', '仅预览').option('--yes', '确认').option('--json', 'JSON 输出')
    .action(async (conversation, opts) => {
      await confirmSceneWrite(opts, { action: 'scene.unbind', conversation },
        `确认解绑会话 ${conversation}？`,
        () => assistantScenes.bind(conversation, null))
    })
}
