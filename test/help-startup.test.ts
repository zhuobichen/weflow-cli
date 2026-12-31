/**
 * B2（D-257）启动快路径与帮助首屏。
 *
 * 三件容易静默退化的事：
 *  - 单独 `-V` / `--version` 的快路径如果丢了，`--version` 会退回加载整个 CLI（不是错误，
 *    只是慢）；如果版本来源和开发入口分叉，`--version` 会说谎。这里把值钉到 package.json /
 *    开发入口 / `capabilities --json` 三处同源。
 *  - 帮助首屏的三组入口（首次连接 → 查询与导出 → 知识与问答）与 WP4 的「维护与进阶」
 *    分组如果被改掉顺序，或插入段里混进了 `Commands:` / `Usage:` 锚点，README 检查与
 *    `json_surface_probe.mjs`、`test/cli-menu.test.ts` 会按错误的锚点解析。这里按
 *    `json_surface_probe.mjs` 的同一条缩进规则数命令表，并要求完整命令仍可发现。
 *  - inquirer / MCP SDK 是重链（约 450 个模块）：如果谁又把 `import inquirer` 写回命令文件，
 *    `--help` 会悄悄慢回去。静态守卫 + 正对照（动态 import 必须真的在那）一起钉。
 *
 * 不断言绝对耗时（机器差异大，见 D-257：性能只在同机 `bench-startup.py` 里记录，不进 CI 门槛）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = process.cwd()
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }

function runCli(args: string[], env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' }) {
  // cli.cjs 的 `--version` 快路径只在**编译产物**上存在，所以这里必须走 cli.cjs（不是 dev 入口）。
  return spawnSync(process.execPath, ['cli.cjs', ...args], {
    cwd: ROOT, encoding: 'utf8', env, timeout: 60_000,
  })
}

function runDev(args: string[], env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' }) {
  return spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'bin', 'weflow-cli.ts'), ...args], {
    cwd: ROOT, encoding: 'utf8', env, timeout: 120_000,
  })
}

function emptyHome(): string {
  return mkdtempSync(join(tmpdir(), 'weflow-startup-'))
}

/** 与 `scripts/json_surface_probe.mjs::subcommands` 同一条规则：Commands: 段里**顶格**的名字。 */
function topLevelCommands(help: string): string[] {
  const lines = help.split(/\r?\n/)
  const start = lines.findIndex(line => line.trim() === 'Commands:')
  if (start < 0) return []
  const out: string[] = []
  let base: number | null = null
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) break
    const indent = line.length - line.trimStart().length
    if (base === null) base = indent
    if (indent !== base) continue
    const name = line.trim().split(/\s+/)[0]
    if (/^[a-z][a-z0-9-]*$/.test(name)) out.push(name)
  }
  return out
}

test('单独 --version / -V 走快路径：值与 package.json、开发入口、capabilities 三处一致', () => {
  const home = emptyHome()
  try {
    const long = runCli(['--version'])
    const short = runCli(['-V'])
    assert.equal(long.status, 0, long.stderr)
    assert.equal(short.status, 0, short.stderr)
    assert.equal(long.stdout, `${PKG.version}\n`, '--version 必须只输出 package.json 的版本号 + 换行')
    assert.equal(short.stdout, long.stdout, '-V 与 --version 必须同值')
    assert.equal(long.stderr, '', '--version 不应有 stderr 噪声')

    const env = { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1' }
    const dev = runDev(['--version'], env)
    assert.equal(dev.status, 0, dev.stderr)
    assert.equal(dev.stdout, long.stdout, '开发入口与快路径的版本必须一致')

    const caps = runCli(['capabilities', '--json'], env)
    assert.equal(caps.status, 0, caps.stderr)
    assert.doesNotMatch(caps.stderr, /ExperimentalWarning: SQLite/i)
    assert.equal(JSON.parse(caps.stdout).version, PKG.version, 'capabilities 的 version 与 --version 同源')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('--version 的既有参数组合不被快路径吃掉（行为逐条保持）', () => {
  // 快路径只认「单独的 -V/--version」；这些组合在改动前就有确定输出，不能被改变。
  for (const args of [['--version', '--json'], ['--format', 'json', '--version'], ['sessions', '--version']]) {
    const r = runCli(args)
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
    assert.equal(r.stdout, `${PKG.version}\n`, `${args.join(' ')} 仍应打印版本`)
  }
  // 非法 WEFLOW_OUTPUT_FORMAT 在完整入口里先报 INVALID_FORMAT（即使带 --version）。
  const badEnv = runCli(['--version'], { ...process.env, NO_COLOR: '1', WEFLOW_OUTPUT_FORMAT: 'bogus' })
  assert.equal(badEnv.status, 1, '非法 WEFLOW_OUTPUT_FORMAT 必须仍走完整入口并失败')
  assert.equal(JSON.parse(badEnv.stdout).code, 'INVALID_FORMAT')
  // `--version=...` 在 Commander 里是未知选项，不是版本开关。
  const eq = runCli(['--version=true'])
  assert.equal(eq.status, 1)
  assert.match(eq.stderr, /unknown option/)
})

test('cli.cjs 的编译缓存尽力而为：坏缓存路径不污染输出，--version 快路径不建缓存（D-284）', () => {
  const src = readFileSync(join(ROOT, 'cli.cjs'), 'utf8')
  assert.match(src, /enableCompileCache/, 'cli.cjs 应启用 Node 编译缓存（抵消 WP4 拆分的模块解析开销）')
  const dir = mkdtempSync(join(tmpdir(), 'weflow-cc-'))
  try {
    // 负对照 1：NODE_COMPILE_CACHE 指向普通文件 → 缓存建不起来，也必须正常输出帮助且 stderr 为空
    const blocker = join(dir, 'not-a-dir')
    writeFileSync(blocker, 'x')
    const bad = runCli(['--help'], { ...process.env, NO_COLOR: '1', NODE_COMPILE_CACHE: blocker })
    assert.equal(bad.status, 0, bad.stderr)
    assert.equal(bad.stderr, '', '缓存不可用时不应有 warning 污染 stderr')
    assert.match(bad.stdout, /Commands:/)

    // 负对照 2：--version 快路径不初始化缓存（默认缓存目录 = 系统临时目录/node-compile-cache）
    const freshTmp = join(dir, 'tmp')
    mkdirSync(freshTmp, { recursive: true })
    const iso = { ...process.env, NO_COLOR: '1', TEMP: freshTmp, TMP: freshTmp, TMPDIR: freshTmp }
    delete (iso as Record<string, string | undefined>).NODE_COMPILE_CACHE
    const v = runCli(['--version'], iso)
    assert.equal(v.status, 0, v.stderr)
    assert.equal(v.stdout, `${PKG.version}\n`)
    assert.equal(existsSync(join(freshTmp, 'node-compile-cache')), false, '--version 快路径不应初始化编译缓存（不碰磁盘）')
    // 正对照：同一环境下完整入口（--help）确实会建立缓存目录
    const h = runCli(['--help'], iso)
    assert.equal(h.status, 0, h.stderr)
    assert.equal(existsSync(join(freshTmp, 'node-compile-cache')), true, '完整入口应启用编译缓存')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('--help 首屏按三组入口 + 维护与进阶排列，完整命令表 / 子命令路径仍可发现', () => {
  const r = runCli(['--help'])
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stderr, /ExperimentalWarning: SQLite/i)
  const help = r.stdout

  const iFirst = help.indexOf('首次连接')
  const iQuery = help.indexOf('查询与导出')
  const iKnow = help.indexOf('知识与问答')
  const iMaint = help.indexOf('维护与进阶')
  const iUsage = help.indexOf('Usage: weflow-cli')
  const iCommands = help.indexOf('Commands:')
  assert.ok(iFirst >= 0 && iQuery > iFirst && iKnow > iQuery, '帮助首屏三组必须按「首次连接 → 查询与导出 → 知识与问答」排列')
  assert.ok(iMaint > iKnow, '「维护与进阶」分组必须排在「知识与问答」之后（WP4 可见性分层）')
  assert.ok(iUsage > iMaint, '三组入口与「维护与进阶」必须在 Usage 之前（首屏）')
  assert.ok(iCommands > iUsage, '排障锚点：第一个 Commands: 必须仍是真正的命令表（插入段不能写这个锚点）')
  // 低频的维护/评测/探针/迁移入口明确归入「维护与进阶」，不再混进新手三组；但完整命令表仍可发现。
  const maintBlock = help.slice(iMaint, iUsage)
  for (const name of ['project-graph', 'contact-schema', 'media', 'storage', 'cache', 'index', 'search-index', 'import', 'replay', 'serve', 'daemon', 'key-provider', 'assistant eval', 'assistant rsi']) {
    assert.ok(maintBlock.includes(name), `「维护与进阶」分组缺少 ${name}`)
  }
  for (const name of ['project-graph', 'storage', 'search-index', 'replay', 'key-provider', 'assistant']) {
    assert.ok(help.slice(iCommands).includes(name), `完整命令表里缺少 ${name}（可见性分层不得删命令）`)
  }

  const commands = topLevelCommands(help)
  // 反空扫 + 完整发现：命令表仍覆盖关键入口，且数量与全量同一量级。
  for (const name of ['setup', 'init', 'check', 'sessions', 'messages', 'export', 'sync', 'ask', 'search', 'chat', 'wiki', 'vault', 'topic', 'plugin', 'mcp-config', 'help']) {
    assert.ok(commands.includes(name), `完整命令表里缺少 ${name}（发现性退化）`)
  }
  assert.ok(commands.length >= 80, `只数出 ${commands.length} 个顶层命令 —— 命令表解析或帮助格式坏了`)

  // `help <command>` 与子命令帮助仍可用（完整路径可发现）。
  const sub = runCli(['help', 'messages'])
  assert.equal(sub.status, 0, sub.stderr)
  assert.match(sub.stdout, /Usage: weflow-cli messages/)
  const pluginHelp = runCli(['plugin', '--help'])
  assert.equal(pluginHelp.status, 0, pluginHelp.stderr)
  assert.match(pluginHelp.stdout, /Commands:/)
  assert.match(pluginHelp.stdout, /\bdoctor\b/)
})

test('重模块保持延迟加载：静态守卫 + 正对照', () => {
  const binDir = join(ROOT, 'bin')
  const files = [
    join(binDir, 'weflow-cli.ts'),
    join(binDir, 'commands', 'scene.ts'),
    ...readdirSync(join(binDir, 'commands')).filter(f => f.endsWith('.ts')).map(f => join(binDir, 'commands', f)),
    join(ROOT, 'src', 'utils', 'talkerUtils.ts'),
  ]
  // 正对照：动态 import 必须真的在，否则"没有静态 import"也可能只是功能被删了。
  const helper = readFileSync(join(ROOT, 'src', 'utils', 'interactivePrompt.ts'), 'utf8')
  assert.match(helper, /import\('inquirer'\)/, 'interactivePrompt.ts 里应有动态 import(inquirer)')
  const scene = readFileSync(join(binDir, 'commands', 'scene.ts'), 'utf8')
  assert.match(scene, /import\('\.\.\/\.\.\/src\/services\/pluginService\.js'\)/, 'scene.ts 里应有动态 import(pluginService)')

  const staticInquirer = new Set<string>()
  const staticPluginService = new Set<string>()
  for (const file of new Set(files)) {
    const src = readFileSync(file, 'utf8')
    // 静态 import（行首 import ... from 'inquirer'）；注释里的 import('inquirer') 不算。
    if (/^\s*import\s+(?:type\s+)?[\w{},*\s]+\s+from\s+['"]inquirer['"]/m.test(src)) staticInquirer.add(file)
    if (/^\s*import\s+(?:type\s+)?[\w{},*\s]+\s+from\s+['"][^'"]*pluginService\.js['"]/m.test(src)) staticPluginService.add(file)
  }
  assert.deepEqual([...staticInquirer], [],
    `这些文件又静态 import 了 inquirer（--help 会重新加载 rxjs 链）：${[...staticInquirer].join('、')}`)
  assert.deepEqual([...staticPluginService], [],
    `这些文件又静态 import 了 pluginService（--help 会重新加载 MCP SDK 链）：${[...staticPluginService].join('、')}`)
})

test('空 HOME 下 sessions --json 仍是单份 NOT_INITIALIZED（快路径/延迟加载不改错误面）', () => {
  const home = emptyHome()
  try {
    const r = runCli(['sessions', '--json'], { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1' })
    assert.notEqual(r.status, 0, '未初始化必须是非零退出')
    const body = JSON.parse(r.stdout)   // 整份解析：多一行散文就抛
    assert.equal(body.success, false)
    assert.equal(body.code, 'NOT_INITIALIZED')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('编译入口与源码入口对照：输出逐字节一致、stderr 无 SQLite/DEP0205 警告（WF27-02）', () => {
  // 2027 执行包的两个环境假失败都出在"源码入口（tsx）vs 编译入口（cli.cjs）"的差异上：
  //  - Node 22：node:sqlite 的 ExperimentalWarning 漏进 stderr，让空 stderr 断言失败（D-276 修）；
  //  - Node 26：tsx 4.21 的 DEP0205 弃用警告让同一断言失败（D-277 升级 tsx 4.23.18 修）。
  // 这条守卫要求两条入口对同一条命令给出逐字节相同的 stdout / 退出码，并且都不把警告漏进
  // stderr —— 只用"把警告屏蔽掉"是过不了的（断言本身就在 stderr 上）。
  const home = emptyHome()
  try {
    const env = { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1' }
    for (const args of [['--version'], ['--help'], ['capabilities', '--json'], ['sessions', '--json']]) {
      const label = args.join(' ')
      const built = runCli(args, env)
      const dev = runDev(args, env)
      assert.equal(dev.status, built.status, `${label}：源码入口与编译入口退出码必须一致`)
      assert.equal(dev.stdout, built.stdout, `${label}：源码入口与编译入口 stdout 必须逐字节一致`)
      for (const [kind, r] of [['编译入口', built], ['源码入口', dev]] as const) {
        assert.doesNotMatch(r.stderr, /ExperimentalWarning: SQLite/i,
          `${label}（${kind}）不得把 Node 22 的 SQLite 实验警告漏进 stderr`)
        assert.doesNotMatch(r.stderr, /DEP0205|module\.register\(\)/i,
          `${label}（${kind}）不得把 tsx 的弃用警告漏进 stderr（Node 26 假失败回归）`)
      }
    }
    // 负对照（同一条错误面）：空配置 sessions --json 必须仍是一份 NOT_INITIALIZED，且两条入口一致
    const builtErr = JSON.parse(runCli(['sessions', '--json'], env).stdout)
    const devErr = JSON.parse(runDev(['sessions', '--json'], env).stdout)
    assert.equal(builtErr.code, 'NOT_INITIALIZED')
    assert.deepEqual(devErr, builtErr)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
