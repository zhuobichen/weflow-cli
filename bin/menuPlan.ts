/**
 * 交互菜单的**参数规划**（纯函数，无 I/O、无 Commander 依赖）。
 *
 * A 卡（2026-12-28 审阅）：旧 `showInteractiveMenu` 里的 `runCmd`/`runSubCmd` 把
 * 选项对象传给 `Command.action(...)` —— Commander 的 `.action(fn)` 是**注册处理器**，
 * 传对象只会把处理器换掉，永远不会执行；于是菜单选「查看会话列表」调用 0 次。
 *
 * 这里的做法是：把每个菜单值映射成**公开 CLI argv**，交给尚未解析的 program 走
 * `parseAsync(argv, { from: 'user' })`，复用现有参数解析、校验与处理器。
 * 本模块只负责「选什么 → 传哪些参数」和「哪些操作需要先确认」，不执行任何命令。
 *
 * 硬规则（与审阅包 A 卡对齐）：
 * - 不拼接命令字符串；argv 数组逐项传递。含空格/前导短横线的会话名放在 `--` 之后，
 *   避免被 Commander 当成选项。
 * - 不补 `--yes`：有确认门的命令（send / report / review / chat-stats / todos /
 *   vault / wiki / login / listen）仍由它们自己的确认/取消路径决定；没有确认门的
 *   服务/后台/模型/初始化操作（assistant start/stop、daily-server、daily、init）
 *   在菜单侧先问一次确认；取消则不进入解析器。
 * - 找不到等价现有操作（单人提取待办）时明确说明范围不可执行，不退化成全量扫描。
 */
export const MENU_ACTION_IDS = [
  'sessions',
  'messages',
  'export',
  'report',
  'daily',
  'daily-server',
  'login-wechat',
  'listen',
  'send',
  'assistant-start',
  'assistant-status',
  'assistant-stop',
  'vault-init',
  'wiki-compile',
  'vault-sync',
  'chat-stats',
  'weread',
  'extract-todos',
  'generate-review',
  'config-show',
  'init',
] as const

export type MenuActionId = typeof MENU_ACTION_IDS[number]

export interface MenuAnswers {
  talker?: string
  format?: string
  message?: string
  /** `YYYY-MM-DD`；daily / daily-server 用。 */
  date?: string
}

export type MenuInvocation =
  | { kind: 'argv'; argv: string[]; confirm?: string }
  | { kind: 'daily'; confirm: string }
  | { kind: 'refuse'; reason: string }

/** 菜单选择里带副作用的项，若底层命令自己没有确认门，就在菜单侧确认一次。 */
export const MENU_CONFIRM: Partial<Record<MenuActionId, string>> = {
  'assistant-start': '将后台启动 AI 助手守护进程（可能持续处理消息与调用模型）。确认启动？',
  'assistant-stop': '将停止正在运行的后台助手守护进程。确认停止？',
  'daily-server': '将启动本地日报阅读器服务，并尝试打开浏览器。确认启动？',
  daily: '将调用模型生成今日公众号日报，并写入本地文件。确认生成？',
  init: '将运行初始化（可能扫描微信数据目录、提取密钥并写入本地配置）。确认继续？',
}

export const EXPORT_FORMATS = ['html', 'json', 'txt', 'excel'] as const
export const EXPORT_FORMAT_SET = new Set<string>(EXPORT_FORMATS)

export const EXTRACT_TODOS_REFUSAL =
  '当前没有「按单个联系人提取待办」的命令：`todos extract` 只支持按时间范围扫描全部会话。'
  + '为避免静默扩大范围，本次不执行；如确需全量提取，请自行运行 `weflow-cli todos extract --days 7`。'

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function requireTalker(answers: MenuAnswers): string | { reason: string } {
  if (!nonEmpty(answers.talker)) return { reason: '没有选中会话，已取消。' }
  return answers.talker
}

/** 把菜单选择规划成 argv / 特殊动作 / 拒绝执行。纯函数，便于表驱动测试。 */
export function buildMenuInvocation(action: MenuActionId, answers: MenuAnswers = {}): MenuInvocation {
  const confirm = MENU_CONFIRM[action]
  const argv = (value: string[]): MenuInvocation => (confirm ? { kind: 'argv', argv: value, confirm } : { kind: 'argv', argv: value })

  switch (action) {
    case 'sessions':
      return argv(['sessions'])

    case 'messages': {
      const talker = requireTalker(answers)
      if (typeof talker !== 'string') return { kind: 'refuse', reason: talker.reason }
      // `--` 在选项之后：会话名即使以 `-` 开头也只当位置参数；`--non-interactive`
      // 保证菜单已选定的身份不会再触发第二次交互选择。
      return argv(['messages', '-n', '50', '-o', '0', '--non-interactive', '--', talker])
    }

    case 'export': {
      const talker = requireTalker(answers)
      if (typeof talker !== 'string') return { kind: 'refuse', reason: talker.reason }
      if (!nonEmpty(answers.format) || !EXPORT_FORMAT_SET.has(answers.format)) {
        return { kind: 'refuse', reason: `导出格式无效：${String(answers.format ?? '')}；可选 ${EXPORT_FORMATS.join('/')}。` }
      }
      return argv(['export', '-o', './output', '--non-interactive', '--', talker, answers.format])
    }

    case 'report':
      return argv(['report'])

    case 'daily':
      return { kind: 'daily', confirm: MENU_CONFIRM.daily! }

    case 'daily-server': {
      if (!nonEmpty(answers.date)) return { kind: 'refuse', reason: '缺少日期，无法启动阅读器。' }
      return argv(['daily-server', '--date', answers.date, '--port', '8765', '--open'])
    }

    case 'login-wechat':
      return argv(['login-wechat'])

    case 'listen':
      return argv(['listen'])

    case 'send': {
      const talker = requireTalker(answers)
      if (typeof talker !== 'string') return { kind: 'refuse', reason: talker.reason }
      if (!nonEmpty(answers.message) || !answers.message.trim()) {
        return { kind: 'refuse', reason: '消息内容为空，已取消（不发送）。' }
      }
      // `--` 同时保护接收人和含 `-` 的正文；不补 `--yes`，真实发送仍由 send 自己的确认门决定。
      return argv(['send', '--', talker, answers.message])
    }

    case 'assistant-start':
      return argv(['assistant', 'start'])

    case 'assistant-status':
      return argv(['assistant', 'status'])

    case 'assistant-stop':
      return argv(['assistant', 'stop'])

    case 'vault-init':
      return argv(['vault', 'init'])

    case 'wiki-compile':
      return argv(['wiki', 'compile'])

    case 'vault-sync':
      return argv(['vault', 'sync'])

    case 'chat-stats':
      return argv(['chat-stats', '--period', 'week'])

    case 'weread':
      // 旧实现直接拿 weread 父命令下的 stats 处理器调 `.action({ mode: 'monthly' })`；
      // 现在走公开子命令与选项，帮助里写过什么就用什么。
      return argv(['weread', 'stats', '--mode', 'monthly'])

    case 'extract-todos':
      // 旧菜单先把单人传给 `todos` 父命令（无处理器、全量范围不匹配）。这里不查会话、
      // 不调用任何命令，明确说明范围不可执行。
      return { kind: 'refuse', reason: EXTRACT_TODOS_REFUSAL }

    case 'generate-review':
      return argv(['review'])

    case 'config-show':
      return argv(['config', 'show'])

    case 'init':
      return argv(['init'])

    default: {
      const neverAction: never = action
      return { kind: 'refuse', reason: `未知菜单项：${String(neverAction)}` }
    }
  }
}
