/**
 * 交互式菜单（无参数启动时）。WP4：从 bin/weflow-cli.ts 迁出；program 由入口传入。
 */
import type { Command } from 'commander'
import chalk from 'chalk'
import { loadInquirer, prompt } from '../src/utils/interactivePrompt.js'
import { join } from 'path'
import { configService } from '../src/services/configService.js'
import { chatService } from '../src/services/chatService.js'
import { getPythonCommand } from '../src/utils/python.js'
import { resolvePackageRoot, pythonProcessEnv } from './cliShared.js'
import { buildMenuInvocation, MENU_ACTION_IDS, type MenuActionId } from './menuPlan.js'
import { resolveAiKey, CLI_VERSION } from './cliRuntime.js'

// ==================== Interactive Menu (no arguments) ====================
/** 菜单路径下 program 尚未解析：每个进程只允许把选择交给公开解析器一次。 */
let menuCommandDispatched = false

async function runMenuArgv(program: Command, argv: string[]): Promise<void> {
  if (menuCommandDispatched) throw new Error('交互菜单每个进程只允许执行一次命令')
  menuCommandDispatched = true
  // 复用公开解析与前置校验：Commander 会校验选项、必填位置参数并执行已注册的 action。
  // 不走 `.action(opts)`（那是注册处理器，不是调用处理器）。
  await program.parseAsync(argv, { from: 'user' })
}

function formatMenuDate(now = new Date()): string {
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export async function showInteractiveMenu(program: Command) {
  // inquirer 只在真的进交互菜单时才加载（见 src/utils/interactivePrompt.ts）；菜单里的
  // Separator 需要模块本身，所以这里取一次交给下面复用。
  const inquirer = await loadInquirer()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const configured = configService.isConfigured()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hasNtKey = !!configService.get('ntKey')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hasLogin = !!configService.get('wechatOcToken')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hasVault = !!configService.get('vaultRepo')

  // 首次运行：自动引导初始化
  if (!configured) {
    console.log(chalk.cyan('\n👋 欢迎使用 WeFlow CLI！'))
    console.log(chalk.gray('检测到尚未初始化，让我们开始设置...\n'))

    const { startInit } = await prompt([{
      type: 'confirm',
      name: 'startInit',
      message: '是否现在开始初始化（检测微信数据目录并提取密钥）？',
      default: true,
    }])
    if (startInit) {
      // 菜单里首次初始化同样走公开的 init 命令与它自己的交互/取消路径；
      // 这里不再直接调用 .action()（旧实现那样永远不执行）。
      await runMenuArgv(program, ['init'])
      return
    }
    console.log(chalk.gray('\n稍后可运行: weflow-cli init\n'))
    return
  }

  // 构建菜单选项
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const choices: any[] = []

  choices.push(new inquirer.Separator('  📬 聊天记录'))
  choices.push({ name: '  查看会话列表', value: 'sessions' })
  choices.push({ name: '  查看聊天消息', value: 'messages' })
  choices.push({ name: '  导出聊天记录', value: 'export' })
  choices.push({ name: '  生成聊天月报', value: 'report' })

  choices.push(new inquirer.Separator('  📰 公众号日报'))
  choices.push({ name: '  生成今日日报', value: 'daily' })
  choices.push({ name: '  启动阅读器', value: 'daily-server' })

  choices.push(new inquirer.Separator('  💬 微信消息'))
  choices.push({
    name: `  扫码登录${hasLogin ? chalk.green(' (已登录)') : ''}`,
    value: 'login-wechat',
  })
  choices.push({
    name: `  监听消息${!hasLogin ? chalk.gray(' (需先登录)') : ''}`,
    value: 'listen',
    disabled: !hasLogin ? '请先扫码登录' : undefined,
  })
  choices.push({
    name: `  发送消息${!hasLogin ? chalk.gray(' (需先登录)') : ''}`,
    value: 'send',
    disabled: !hasLogin ? '请先扫码登录' : undefined,
  })

  const hasAiKey = !!configService.get('deepseekApiKey') || ['ollama', 'lmstudio'].includes(String(configService.get('aiEngine')))
  choices.push(new inquirer.Separator('  🧠 第二大脑 Agent'))
  choices.push({
    name: `  启动微信 AI 助手${hasLogin && hasAiKey ? '' : chalk.gray(' (需登录+API key)')}`,
    value: 'assistant-start',
    disabled: hasLogin && hasAiKey ? undefined : '需要消息通道登录和 AI 引擎配置',
  })
  choices.push({
    name: '  查看助手状态',
    value: 'assistant-status',
  })
  choices.push({
    name: '  停止助手',
    value: 'assistant-stop',
  })

  choices.push(new inquirer.Separator('  📚 知识库'))
  choices.push({ name: '  初始化 Obsidian Vault', value: 'vault-init' })
  choices.push({ name: '  编译概念图谱', value: 'wiki-compile' })
  choices.push({
    name: `  同步到远端${hasVault ? '' : chalk.gray(' (未配置仓库)')}`,
    value: 'vault-sync',
    disabled: !hasVault ? '请先配置 vaultRepo' : undefined,
  })

  choices.push(new inquirer.Separator('  📊 统计 & 报告'))
  choices.push({ name: '  📊 个人信息消费报告', value: 'chat-stats' })
  choices.push({ name: '  📚 微信读书统计', value: 'weread' })
  choices.push({ name: '  🧠 提取待办事项', value: 'extract-todos' })
  choices.push({ name: '  📝 AI 学习日报', value: 'generate-review' })

  choices.push(new inquirer.Separator('  ⚙️ 系统'))
  choices.push({ name: '  查看配置', value: 'config-show' })
  choices.push({ name: '  重新初始化', value: 'init' })

  // 显示状态摘要
  console.log(chalk.cyan(`\n🚀 weflow-cli v${CLI_VERSION}\n`))
  const statusParts: string[] = []
  statusParts.push(hasNtKey ? chalk.green('✓ 数据库') : chalk.yellow('○ 数据库'))
  statusParts.push(hasLogin ? chalk.green('✓ 消息通道') : chalk.gray('○ 消息通道'))
  statusParts.push(hasVault ? chalk.green('✓ Vault') : chalk.gray('○ Vault'))
  console.log(chalk.gray(`  状态: ${statusParts.join('  ')}\n`))

  const { action } = await prompt([{
    type: 'select' as any,
    name: 'action',
    message: '请选择操作',
    choices,
    loop: false,
  }]) as { action: MenuActionId }

  if (!MENU_ACTION_IDS.includes(action)) {
    console.log(chalk.yellow('\n未知菜单项，已取消。\n'))
    return
  }

  const askMenuConfirm = async (message: string): Promise<boolean> => {
    const { confirmed } = await prompt([{
      type: 'confirm' as any,
      name: 'confirmed',
      message,
      default: false,
    }])
    return !!confirmed
  }

  /** 从当前可见会话里选一个身份；失败/空列表都停在这里（不执行命令）。 */
  const pickSession = async (message: string): Promise<string | null> => {
    const detailed = await chatService.listSessionsDetailed(undefined, 30)
    if (detailed.failure) {
      console.error(chalk.red(`\n✗ ${detailed.failure.message}\n`))
      console.error(chalk.yellow(`  下一步：${detailed.failure.next}\n`))
      process.exitCode = 1
      return null
    }
    if (detailed.sessions.length === 0) {
      console.log(chalk.gray('未找到会话'))
      return null
    }
    const { talker } = await prompt([{
      type: 'select' as any,
      name: 'talker',
      message,
      choices: detailed.sessions.map((s, i) => ({
        name: `${String(i + 1).padStart(3)}. ${s.displayName || s.username}  ${chalk.gray((s.summary || '').slice(0, 30))}`,
        value: s.username,
      })),
      loop: false,
    }])
    return typeof talker === 'string' && talker.length > 0 ? talker : null
  }

  /** 日报是单独路径（pipeline.py + 兴趣分类），保留它自己的 key 检查；确认后再起子进程。 */
  const runDailyFromMenu = async (confirmMessage: string): Promise<void> => {
    const apiKey = resolveAiKey()
    if (!apiKey) {
      console.log(chalk.red('\n❌ 缺少 DeepSeek API key'))
      console.log(chalk.gray('  设置环境变量: set DEEPSEEK_API_KEY=<key>'))
      console.log(chalk.gray('  或持久化配置: weflow-cli config set deepseekApiKey <key>'))
      return
    }
    const dateStr = formatMenuDate()
    if (!(await askMenuConfirm(confirmMessage))) {
      console.log(chalk.gray('已取消'))
      return
    }
    const { spawn } = await import('child_process')
    const pipeline = join(resolvePackageRoot(), 'scripts', 'pipeline.py')
    console.log(chalk.cyan(`\n📰 正在生成 ${dateStr} 公众号日报...\n`))
    const child = spawn(getPythonCommand(), [pipeline, '--date', dateStr, '--interest', 'AI'], {
      windowsHide: true,
      stdio: 'inherit',
      env: pythonProcessEnv(apiKey),
    })
    await new Promise<void>((resolve) => child.on('exit', () => resolve()))
  }

  // 只收集该菜单项需要的输入；所有命令参数由 buildMenuInvocation 统一规划。
  let invocation
  if (action === 'messages') {
    const talker = await pickSession('选择会话')
    if (!talker) return
    invocation = buildMenuInvocation(action, { talker })
  } else if (action === 'export') {
    const talker = await pickSession('选择要导出的会话')
    if (!talker) return
    const { format } = await prompt([{
      type: 'select' as any, name: 'format', message: '选择导出格式',
      choices: [...['html', 'json', 'txt', 'excel']], loop: false,
    }])
    invocation = buildMenuInvocation(action, { talker, format })
  } else if (action === 'send') {
    const talker = await pickSession('选择接收人')
    if (!talker) return
    const { message } = await prompt([{
      type: 'input' as any, name: 'message', message: '输入消息内容',
    }])
    if (typeof message !== 'string' || !message.trim()) {
      console.log(chalk.gray('已取消'))
      return
    }
    invocation = buildMenuInvocation(action, { talker, message })
  } else if (action === 'daily-server') {
    invocation = buildMenuInvocation(action, { date: formatMenuDate() })
  } else {
    invocation = buildMenuInvocation(action, {})
  }

  if (invocation.kind === 'refuse') {
    console.log(chalk.yellow(`\n${invocation.reason}\n`))
    return
  }
  if (invocation.kind === 'daily') {
    await runDailyFromMenu(invocation.confirm)
    return
  }
  if (invocation.confirm) {
    if (!(await askMenuConfirm(invocation.confirm))) {
      console.log(chalk.gray('已取消'))
      return
    }
  }
  await runMenuArgv(program, invocation.argv)
}
