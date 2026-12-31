/**
 * setup 命令域（方向 3）：从 bin/weflow-cli.ts **原样搬出**——
 * 命令定义、选项、帮助文案与注册顺序都不变，只是换了文件。
 * 依赖只允许来自 import 与 ../cliHelpers.js；要用 bin 的本地 helper 就先把它挪进共享层。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { planSetup, runSetup } from '../../src/services/setupVenv.js'
import { getPythonCommand } from '../../src/utils/python.js'
import { existsSync } from 'fs'
import { join } from 'path'

export interface SetupCommandOptions {
  dryRun?: boolean
  yes?: boolean
  recreate?: boolean
  with3x?: boolean
  withVoice?: boolean
  nonInteractive?: boolean
  json?: boolean
}

export interface SetupCommandDeps {
  planSetup: typeof planSetup
  runSetup: typeof runSetup
  prompt: typeof prompt
  existsSync: typeof existsSync
  log: (line: string) => void
  errorLog: (line: string) => void
  isNonInteractiveEnv: () => boolean
}

/**
 * `setup` 命令的执行体（A1）。
 *
 * 抽出来是为了用替身安装器测试"进度回调两次 → 成功/失败"两条路径：真实 pip 安装
 * 不该出现在离线测试里，而进度行在 `--json` 下会直接破坏 `JSON.parse(stdout)`。
 * 返回退出码而不是调用 `process.exit`：既让调用方决定如何退出，也避免管道下
 * `console.log` 的异步写入被立即截断。
 */
export async function runSetupCommand(
  opts: SetupCommandOptions,
  overrides: Partial<SetupCommandDeps> = {},
): Promise<{ exitCode: number }> {
  const deps: SetupCommandDeps = {
    planSetup,
    runSetup,
    prompt,
    existsSync,
    log: (line) => console.log(line),
    errorLog: (line) => console.error(line),
    isNonInteractiveEnv: () => Boolean(process.env.WEFLOW_NON_INTERACTIVE),
    ...overrides,
  }

  let plan
  try {
    plan = await deps.planSetup({ recreate: !!opts.recreate, with3x: !!opts.with3x, withVoice: !!opts.withVoice })
  } catch (error: any) {
    if (opts.json) {
      deps.log(JSON.stringify({ success: false, code: 'SETUP_PLAN_FAILED', error: String(error?.message || error).slice(0, 200) }))
    } else {
      deps.errorLog(chalk.red(`✗ 计划失败: ${error?.message || error}`))
    }
    return { exitCode: 1 }
  }

  if (opts.dryRun || !opts.yes) {
    const preview = {
      success: true,
      dryRun: true,
      action: 'setup.venv',
      venvDir: plan.venvDir,
      venvExists: deps.existsSync(plan.venvDir),
      creator: plan.creator,
      requirementFiles: plan.requirementFiles,
      packages: plan.packages,
      substitutions: plan.substitutions,
      recreate: plan.recreate,
      createsUnder: plan.createsUnder,
      network: plan.network,
      // 密钥/数据库一个都不碰：这条命令只写 ~/.weflow-cli/venv
      readsLocalData: false,
    }
    if (opts.dryRun) {
      if (opts.json) {
        deps.log(JSON.stringify(preview))
        return { exitCode: 0 }
      }
      deps.log(chalk.cyan('\nsetup 计划（--dry-run，不执行）'))
      deps.log(chalk.gray(`  venv: ${plan.venvDir}${deps.existsSync(plan.venvDir) ? '（已存在，默认复用）' : ''}`))
      deps.log(chalk.gray(`  创建者: ${plan.creator ?? '未找到可运行的 Python（先装 Python 3.11+，推荐 3.12）'}`))
      deps.log(chalk.gray(`  安装: ${plan.packages.join(' ')}`))
      for (const sub of plan.substitutions) deps.log(chalk.gray(`  替换: ${sub}`))
      for (const warn of plan.warnings) deps.log(chalk.yellow(`  ⚠ ${warn}`))
      deps.log(chalk.gray('  网络请求: pip 访问 PyPI；不读聊天数据、不碰密钥\n'))
      return { exitCode: 0 }
    }
    if (opts.json) {
      deps.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'CONFIRMATION_REQUIRED' }))
      return { exitCode: 1 }
    }
    if (deps.isNonInteractiveEnv() || opts.nonInteractive) {
      deps.errorLog(chalk.red('✗ 非交互模式需要 --yes'))
      return { exitCode: 1 }
    }
    const { confirmed } = await deps.prompt([{
      type: 'confirm',
      name: 'confirmed',
      message: `将在 ${plan.venvDir} 创建虚拟环境并安装 ${plan.packages.length} 个包（pip 需要访问 PyPI）。继续吗？`,
      default: false,
    }])
    if (!confirmed) {
      deps.log(chalk.gray('已取消'))
      return { exitCode: 0 }
    }
  }

  // 机器模式不注册进度回调：安装器的多行进度只能出现在给人看的终端里。
  const result = await deps.runSetup(plan, opts.json ? undefined : (line) => deps.log(chalk.gray(`  ${line}`)))
  if (opts.json) {
    deps.log(JSON.stringify(result))
    return { exitCode: result.success ? 0 : 1 }
  }
  deps.log(chalk.cyan('\nPython 环境 setup'))
  for (const step of result.steps) {
    deps.log(`  ${step.ok ? '✓' : '✗'} ${step.name}${step.detail ? chalk.gray(` — ${step.detail}`) : ''}`)
  }
  if (result.success) {
    deps.log(chalk.green(`\n完成。之后的 Python 工作流会优先用: ${result.venvPython}`))
    deps.log(chalk.gray('  下一步: weflow-cli check 验证环境，weflow-cli init 初始化本地数据'))
    return { exitCode: 0 }
  }
  deps.log(chalk.red(`\n失败（${result.error ?? '见上方步骤'}）。把 --json 输出贴到 issue 里最好排查。`))
  return { exitCode: 1 }
}

export function registerSetupCommands(program: Command): void {
  // ==================== setup（自管 Python venv） ====================
  // Issues 里最大的两类环境噪音（PowerShell 策略 / 商店占位 python 的 9009）里，
  // 后者的根因是"没有能 import sqlcipher3 的 Python"。这条命令一次性解决：
  // 在 ~/.weflow-cli/venv 建 venv 并装 requirements，之后 getPythonCommand() 优先用它。
  program
    .command('setup')
    .description('创建自管 Python 虚拟环境 (~/.weflow-cli/venv) 并安装依赖；之后所有 Python 工作流优先用它')
    .option('--dry-run', '只看计划：venv 位置、用哪个 Python 建、装哪些包（不动任何东西）')
    .option('--yes', '跳过交互确认（机器执行路径）')
    .option('--recreate', '删除现有 venv 后重建（默认已存在则复用）')
    .option('--with-3x', '同时安装 requirements-3x.txt（微信 3.x 旧版密钥提取）')
    .option('--with-voice', '同时安装 requirements-voice.txt（本机语音转写）')
    .option('--non-interactive', '禁止交互提问；与 --yes 配合用于脚本')
    .option('--json', '输出 JSON 格式')
    .action(async (opts) => {
      const outcome = await runSetupCommand(opts)
      if (outcome.exitCode !== 0) process.exitCode = outcome.exitCode
    })
}
