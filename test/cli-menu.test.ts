/**
 * 交互菜单（A 卡，2026-12-28 审阅）：
 *
 * 1. **能力**：21 个菜单值逐个映射到公开 CLI argv；守卫检查菜单值与 `MENU_ACTION_IDS` 一一对应，
 *    并保留「命令/子命令真的注册过」的可达性检查（旧版只比注册名，没检查处理器是否执行）。
 * 2. **行为**：在隔离临时 HOME + 桩服务下真的走一遍菜单，观察处理器/服务调用：
 *    - 同一模拟查询：直接 `sessions` 与菜单选「查看会话列表」各调用 `listSessionsDetailed` 1 次；
 *    - 子命令 `weread stats --mode monthly`、只读 `config show`；
 *    - 同名/含空格/前导短横线的会话名经 `--` 传递，不丢字符、不被当选项；
 *    - 空列表、取消（退出 130、零调用）、读取失败（非 0、可见）；
 *    - 单人提取待办：明确拒绝且零查询（不退化成全量扫描）；
 *    - 未初始化：取消不执行、确认后走公开 `init`（用解析观察点确认，不真正初始化）；
 *    - 有副作用的动作：菜单不补 `--yes`；无自身确认门的动作（assistant start/stop、
 *      daily-server、daily、init）先问一次菜单确认，取消零派发；daily 缺 key / 取消不 spawn。
 *
 * 菜单参数规划见 `bin/menuPlan.ts`；行为夹具见 `test/fixtures/menu-harness.cjs`（使用构建产物 dist）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildMenuInvocation,
  EXPORT_FORMATS,
  EXTRACT_TODOS_REFUSAL,
  MENU_ACTION_IDS,
  MENU_CONFIRM,
  type MenuActionId,
  type MenuAnswers,
} from '../bin/menuPlan.js'
import { binSource } from './binSource.js'

const ROOT = process.cwd()
const SOURCE = readFileSync(join(ROOT, 'bin', 'cliMenu.ts'), 'utf8')
const SAMPLE: MenuAnswers = { talker: '-odd name', format: 'html', message: 'hello -world', date: '2026-12-28' }

const MENU_START = SOURCE.indexOf('async function showInteractiveMenu')
const ACTIONS_START = SOURCE.indexOf('const { action } = await prompt', MENU_START)
assert.ok(MENU_START > 0 && ACTIONS_START > MENU_START, '没找到 showInteractiveMenu / action 提示 —— 改名了就要同步这条测试')
const MENU_SOURCE = SOURCE.slice(MENU_START, ACTIONS_START)
const menuValuesRaw = [...MENU_SOURCE.matchAll(/value: '([a-z0-9-]+)'/g)].map(m => m[1])
const menuValues = [...new Set(menuValuesRaw)]

const EXPECTED_ARGV: Record<MenuActionId, string[] | null> = {
  'sessions': ['sessions'],
  'messages': ['messages', '-n', '50', '-o', '0', '--non-interactive', '--', '-odd name'],
  'export': ['export', '-o', './output', '--non-interactive', '--', '-odd name', 'html'],
  'report': ['report'],
  'daily': null,
  'daily-server': ['daily-server', '--date', '2026-12-28', '--port', '8765', '--open'],
  'login-wechat': ['login-wechat'],
  'listen': ['listen'],
  'send': ['send', '--', '-odd name', 'hello -world'],
  'assistant-start': ['assistant', 'start'],
  'assistant-status': ['assistant', 'status'],
  'assistant-stop': ['assistant', 'stop'],
  'vault-init': ['vault', 'init'],
  'wiki-compile': ['wiki', 'compile'],
  'vault-sync': ['vault', 'sync'],
  'chat-stats': ['chat-stats', '--period', 'week'],
  'weread': ['weread', 'stats', '--mode', 'monthly'],
  'extract-todos': null,
  'generate-review': ['review'],
  'config-show': ['config', 'show'],
  'init': ['init'],
}

/** 问运行时：某个命令（或顶层）的帮助里列了哪些命令。 */
function commandsListedBy(...commandPath: string[]): string[] {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', ...commandPath, '--help'], {
    cwd: ROOT, encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  const section = r.stdout.slice(r.stdout.indexOf('Commands:'))
  return [...section.matchAll(/^ {2}([a-z][a-z0-9-]*)/gm)].map(match => match[1])
}

test('A1 菜单值与 MENU_ACTION_IDS 一一对应（21 项，不重不漏；保留枚举检查）', () => {
  assert.equal(menuValues.length, menuValuesRaw.length, `菜单里有重复的 value：${menuValuesRaw.join(' ')}`)
  assert.equal(menuValuesRaw.length, 21, `菜单项数量变了：${menuValuesRaw.length}`)
  assert.deepEqual([...menuValues].sort(), [...MENU_ACTION_IDS].sort(),
    '菜单值与规划表对不上：新增/删除菜单项时必须同步 bin/menuPlan.ts')
  assert.equal(Object.keys(EXPECTED_ARGV).length, 21)
})

test('A2 逐项映射：argv / 特殊路径 / 拒绝；不补 --yes，短横线走 -- 之后', () => {
  const confirms = Object.entries(MENU_CONFIRM).filter(([, v]) => !!v).map(([k]) => k).sort()
  assert.deepEqual(confirms, ['assistant-start', 'assistant-stop', 'daily', 'daily-server', 'init'].sort(),
    '需要菜单侧确认的只有没有自身确认门的副作用动作；其它交给命令自己的确认/取消路径')

  for (const action of MENU_ACTION_IDS) {
    const inv = buildMenuInvocation(action, SAMPLE)
    if (action === 'daily') {
      assert.equal(inv.kind, 'daily', 'daily 是单独路径（pipeline.py），不规划成普通 argv')
      assert.ok(inv.kind === 'daily' && inv.confirm.length > 0)
      continue
    }
    if (action === 'extract-todos') {
      assert.equal(inv.kind, 'refuse', '单人提取待办没有等价命令，必须拒绝而不是扫描全库')
      assert.ok(inv.kind === 'refuse' && inv.reason.includes('todos extract') && inv.reason.includes('不执行'))
      continue
    }
    assert.equal(inv.kind, 'argv', `${action} 应规划为 argv`)
    if (inv.kind !== 'argv') continue
    assert.deepEqual(inv.argv, EXPECTED_ARGV[action], `${action} 的 argv 与预期不符`)
    assert.ok(!inv.argv.includes('--yes'), `${action} 不得补 --yes`)
    assert.ok(!inv.argv.includes('--json') && !inv.argv.includes('--dry-run'), `${action} 不得偷换输出/预览模式`)
    assert.equal(!!inv.confirm, !!MENU_CONFIRM[action], `${action} 的确认标记与 MENU_CONFIRM 不一致`)
    // 含空格/短横线的会话名与正文：必须完整保留，且位于 `--` 之后。
    if (['messages', 'export', 'send'].includes(action)) {
      const sep = inv.argv.indexOf('--')
      assert.ok(sep > 0, `${action} 缺少 -- 分隔符`)
      assert.ok(inv.argv.slice(sep + 1).includes('-odd name'), `${action} 的 talker 被改坏或未放在 -- 后`)
    }
    if (action === 'send') assert.equal(inv.argv.at(-1), 'hello -world')
  }

  // 参数缺失/歧义时拒绝，绝不拼出半截命令。
  for (const [action, answers] of [
    ['messages', {}],
    ['messages', { talker: '' }],
    ['export', { format: 'html' }],
    ['export', { talker: 'A', format: 'pdf' }],
    ['send', { talker: 'A' }],
    ['send', { talker: 'A', message: '   ' }],
    ['daily-server', {}],
  ] as [MenuActionId, MenuAnswers][]) {
    const inv = buildMenuInvocation(action, answers)
    assert.equal(inv.kind, 'refuse', `${action} ${JSON.stringify(answers)} 应拒绝`)
    if (inv.kind === 'refuse') assert.ok(inv.reason.length > 0)
  }
  assert.deepEqual([...EXPORT_FORMATS], ['html', 'json', 'txt', 'excel'])
  assert.equal(EXTRACT_TODOS_REFUSAL, buildMenuInvocation('extract-todos').kind === 'refuse'
    ? (buildMenuInvocation('extract-todos') as { reason: string }).reason : '')
})

test('A3 可达性：菜单会调用的顶层命令/子命令都真的注册过', () => {
  const top = new Set(commandsListedBy())
  const topUsed = new Set<string>()
  const subs = new Set<string>()
  for (const action of MENU_ACTION_IDS) {
    const inv = buildMenuInvocation(action, SAMPLE)
    if (inv.kind === 'argv') {
      topUsed.add(inv.argv[0])
      if (inv.argv.length >= 2 && ['assistant', 'vault', 'wiki', 'weread', 'config'].includes(inv.argv[0])) {
        subs.add(`${inv.argv[0]} ${inv.argv[1]}`)
      }
    } else if (inv.kind === 'daily') {
      topUsed.add('daily')
    }
  }
  topUsed.add('daily') // 特殊路径
  const missing = [...topUsed].filter(c => !top.has(c))
  assert.deepEqual(missing, [], `菜单指向不存在的顶层命令：${missing.join(', ')}`)
  const listed = new Map<string, string[]>()
  for (const parent of new Set([...subs].map(pair => pair.split(' ')[0]))) {
    listed.set(parent, commandsListedBy(parent))
  }
  const missingSubs = [...subs].filter(pair => {
    const [parent, child] = pair.split(' ')
    return !listed.get(parent)?.includes(child)
  })
  assert.deepEqual(missingSubs, [], `菜单指向不存在的子命令：${missingSubs.join(', ')}`)
  // 拒绝项指向的帮助入口也真的存在（给用户下一步）。
  assert.ok(commandsListedBy('todos').includes('extract'))
})

// ---------- 行为：临时 HOME + 桩，不读真实数据、不发消息、不启后台进程 ----------

interface HarnessState {
  mode: string
  action: string | null
  promptCalls: number
  parseCalls: string[][]
  spawnCalls: Array<{ cmd: string; argv: string[]; options: unknown }>
  wereadModes: string[]
  getAllCalls: number
  listDetailedCalls: number
  listCalls: Array<string | null>
  getMessagesCalls: Array<[string, number, number]>
  today: string
}

function runHarness(mode: string, action?: string, env: Record<string, string> = {}): {
  status: number | null; stdout: string; stderr: string; state: HarnessState
} {
  const baseRoot = join(ROOT, 'tmp_test')
  mkdirSync(baseRoot, { recursive: true })
  const base = mkdtempSync(join(baseRoot, 'menu-'))
  try {
    const args = [join(ROOT, 'test', 'fixtures', 'menu-harness.cjs'), mode, ...(action ? [action] : [])]
    const r = spawnSync(process.execPath, args, {
      cwd: ROOT, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, MENU_HARNESS_TMP: base, ...env },
    })
    const marker = r.stdout.split(/\r?\n/).reverse().find(line => line.startsWith('MENU_HARNESS '))
    assert.ok(marker, `harness 没输出观察点（status=${r.status}）\nstdout=${r.stdout}\nstderr=${r.stderr}`)
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, state: JSON.parse(marker.slice('MENU_HARNESS '.length)) }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

test('A4 S01 同一模拟查询：直接 sessions 与菜单各调用服务 1 次（旧实现菜单 0 次）', () => {
  const direct = runHarness('direct-sessions')
  assert.equal(direct.status, 0, direct.stderr)
  assert.equal(direct.state.listDetailedCalls, 1, '直接 sessions 必须真的调用会话服务')
  assert.equal(direct.state.promptCalls, 0)

  const menu = runHarness('sessions')
  assert.equal(menu.status, 0, menu.stderr)
  assert.equal(menu.state.promptCalls, 1, '菜单应只提示一次（选 action）')
  assert.equal(menu.state.listDetailedCalls, 1, '菜单选「查看会话列表」必须真的调用会话服务一次')
  assert.deepEqual(menu.state.parseCalls, [['sessions']], '菜单选择应交给公开解析器执行 sessions')
  assert.match(menu.stdout, /未找到会话/)
})

test('A5 S03 会话名含空格+前导短横线：经 -- 传给 messages；空列表、取消、读取失败都可见且零副作用', () => {
  const weird = runHarness('messages', 'messages')
  assert.equal(weird.status, 0, weird.stderr)
  assert.deepEqual(weird.state.getMessagesCalls, [['-odd name', 50, 0]], '会话名被吞/被改：应原样传给 messages')
  assert.deepEqual(weird.state.parseCalls,
    [['messages', '-n', '50', '-o', '0', '--non-interactive', '--', '-odd name']])
  assert.match(weird.stdout, /hello from odd/, '处理器真的执行并输出')
  assert.equal(weird.state.promptCalls, 2, 'action + 会话选择')

  const empty = runHarness('messages-empty', 'messages')
  assert.equal(empty.status, 0)
  assert.match(empty.stdout, /未找到会话/)
  assert.deepEqual(empty.state.parseCalls, [], '空列表不执行命令')
  assert.deepEqual(empty.state.getMessagesCalls, [])

  const cancel = runHarness('messages-cancel', 'messages')
  assert.equal(cancel.status, 130, '取消应走 130（不当作普通错误）')
  assert.match(cancel.stdout, /已取消/)
  assert.deepEqual(cancel.state.parseCalls, [], '取消不执行命令')
  assert.deepEqual(cancel.state.getMessagesCalls, [])
  assert.equal(cancel.state.promptCalls, 2)

  const failed = runHarness('messages-error', 'messages')
  assert.equal(failed.status, 1, '读取失败必须非 0')
  const failedText = failed.stdout + failed.stderr
  assert.match(failedText, /模拟读取失败/); assert.match(failedText, /check --report/, '失败要给出下一步')
  assert.deepEqual(failed.state.parseCalls, [])
  assert.deepEqual(failed.state.getMessagesCalls, [])
})

test('A6 S02 子命令与只读配置：weread stats --mode monthly、config show 真的执行', () => {
  const weread = runHarness('weread', 'weread')
  assert.equal(weread.status, 0, weread.stderr)
  assert.deepEqual(weread.state.parseCalls, [['weread', 'stats', '--mode', 'monthly']])
  assert.deepEqual(weread.state.wereadModes, ['monthly'], '应调用 weread stats 的处理器，而不是父命令')
  assert.match(weread.stdout, /阅读统计 \(monthly\)/)

  const config = runHarness('config-show', 'config-show')
  assert.equal(config.status, 0, config.stderr)
  assert.deepEqual(config.state.parseCalls, [['config', 'show']])
  assert.equal(config.state.getAllCalls, 1, 'config show 处理器被调用')
  assert.match(config.stdout, /当前配置/)
})

test('A7 S04 单人提取待办没有等价命令：明确拒绝、零查询、不退化成全量扫描', () => {
  const r = runHarness('extract-todos', 'extract-todos')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /按单个联系人提取待办/)
  assert.match(r.stdout, /不执行/)
  assert.match(r.stdout, /todos extract --days 7/, '给出用户可自行执行的全量入口')
  assert.equal(r.state.listDetailedCalls, 0, '拒绝前不得先查询会话列表')
  assert.deepEqual(r.state.parseCalls, [], '不得向 todos 父命令传 talker 或退化成全量扫描')
})

test('A8 S05 发送/确认/取消与初始化：不补 --yes；取消零副作用；未初始化分支可取消、确认走 init', () => {
  const emptySend = runHarness('send-empty', 'send')
  assert.equal(emptySend.status, 0)
  assert.match(emptySend.stdout, /已取消/)
  assert.deepEqual(emptySend.state.parseCalls, [], '空消息不发送')
  assert.equal(emptySend.state.promptCalls, 3)

  for (const action of ['assistant-start', 'assistant-stop', 'daily-server', 'init'] as const) {
    const cancelled = runHarness('cancel-confirm', action)
    assert.equal(cancelled.status, 0, `${action}: ${cancelled.stderr}`)
    assert.match(cancelled.stdout, /已取消/, `${action} 确认取消应可见`)
    assert.deepEqual(cancelled.state.parseCalls, [], `${action} 未确认不得派发`)
    assert.deepEqual(cancelled.state.spawnCalls, [], `${action} 未确认不得起子进程`)
  }

  const uninitNo = runHarness('uninit-no')
  assert.equal(uninitNo.status, 0)
  assert.match(uninitNo.stdout, /稍后可运行/)
  assert.deepEqual(uninitNo.state.parseCalls, [], '首次运行拒绝初始化后不得执行')
  assert.deepEqual(uninitNo.state.spawnCalls, [])

  const uninitYes = runHarness('uninit-yes', undefined, { MENU_HARNESS_STUB_PARSE: '1' })
  assert.equal(uninitYes.status, 0, uninitYes.stderr)
  assert.deepEqual(uninitYes.state.parseCalls, [['init']], '确认后走公开 init 命令（这里用解析观察点，不真正初始化）')
  assert.doesNotMatch(uninitYes.stdout, /正在自动检查/, '观察点挡住后不应真的执行 init')
})

test('A9 S05 daily 单独路径：缺 key、取消都不起子进程；确认后只以 argv 数组传给 spawn', () => {
  const missing = runHarness('daily-missing-key', 'daily')
  assert.equal(missing.status, 0)
  assert.match(missing.stdout, /缺少 DeepSeek API key/)
  assert.deepEqual(missing.state.spawnCalls, [])
  assert.deepEqual(missing.state.parseCalls, [])

  const cancelled = runHarness('daily-cancel', 'daily')
  assert.equal(cancelled.status, 0)
  assert.match(cancelled.stdout, /已取消/)
  assert.deepEqual(cancelled.state.spawnCalls, [])
  assert.deepEqual(cancelled.state.parseCalls, [])

  const spawned = runHarness('daily-spawn', 'daily')
  assert.equal(spawned.status, 0, spawned.stderr)
  assert.equal(spawned.state.spawnCalls.length, 1)
  const call = spawned.state.spawnCalls[0]
  assert.ok(call.argv[0].replace(/\\/g, '/').endsWith('/scripts/pipeline.py'))
  assert.deepEqual(call.argv.slice(1), ['--date', spawned.state.today, '--interest', 'AI'])
  assert.ok(!call.argv.includes('--yes'), 'daily 参数里不得补 --yes')
  assert.deepEqual(spawned.state.parseCalls, [], 'daily 是单独路径，不作为普通 argv 再解析一次')
})

test('A10 S05 全部 21 个菜单值：一次派发、argv 与规划一致、不补 --yes、确认后无真实副作用', { timeout: 90_000 }, () => {
  for (const action of MENU_ACTION_IDS) {
    const r = runHarness('dispatch', action, { MENU_HARNESS_STUB_PARSE: '1' })
    assert.equal(r.status, 0, `${action}: ${r.stderr || r.stdout}`)
    if (action === 'extract-todos') {
      assert.deepEqual(r.state.parseCalls, [], `${action} 不应派发`)
      assert.deepEqual(r.state.spawnCalls, [])
      assert.equal(r.state.listDetailedCalls, 0)
      assert.match(r.stdout, /按单个联系人提取待办/)
      continue
    }
    if (action === 'daily') {
      assert.deepEqual(r.state.parseCalls, [], 'daily 走单独路径')
      assert.equal(r.state.spawnCalls.length, 1, 'daily 确认后应 spawn 一次（这里为桩）')
      assert.ok(!r.state.spawnCalls[0].argv.includes('--yes'))
      assert.match(r.stdout, /正在生成/)
      continue
    }
    const expected = buildMenuInvocation(action, { ...SAMPLE, date: r.state.today })
    assert.equal(expected.kind, 'argv')
    if (expected.kind !== 'argv') continue
    assert.deepEqual(r.state.parseCalls, [expected.argv], `${action} 的派发 argv 不对`)
    assert.deepEqual(r.state.spawnCalls, [], `${action} 不应起子进程`)
    if (MENU_CONFIRM[action]) {
      assert.ok(r.state.promptCalls >= 2, `${action} 应先经过菜单确认`)
    }
    assert.doesNotMatch(r.stdout, /已取消/, `${action} 确认后不应显示取消`)
  }
})
