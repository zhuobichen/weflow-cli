/**
 * B2（D-257）启动快路径与帮助首屏。
 *
 * 三件容易静默退化的事：
 *  - 单独 `-V` / `--version` 的快路径如果丢了，`--version` 会退回加载整个 CLI（不是错误，
 *    只是慢）；如果版本来源和开发入口分叉，`--version` 会说谎。这里把值钉到 package.json /
 *    开发入口 / `capabilities --json` 三处同源。
 *  - 帮助首屏的三组入口（首次连接 → 查询与导出 → 知识与问答）如果被改掉顺序，或插入段里
 *    混进了 `Commands:` / `Usage:` 锚点，README 检查与 `json_surface_probe.mjs`、
 *    `test/cli-menu.test.ts` 会按错误的锚点解析。这里按 `json_surface_probe.mjs` 的同一条
 *    缩进规则数命令表，并要求完整命令仍可发现。
 *  - inquirer / MCP SDK 是重链（约 450 个模块）：如果谁又把 `import inquirer` 写回命令文件，
 *    `--help` 会悄悄慢回去。静态守卫 + 正对照（动态 import 必须真的在那）一起钉。
 *
 * 不断言绝对耗时（机器差异大，见 D-257：性能只在同机 `bench-startup.py` 里记录，不进 CI 门槛）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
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

test('--help 首屏按三组入口排列，完整命令表 / 子命令路径仍可发现', () => {
  const r = runCli(['--help'])
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stderr, /ExperimentalWarning: SQLite/i)
  const help = r.stdout

  const iFirst = help.indexOf('首次连接')
  const iQuery = help.indexOf('查询与导出')
  const iKnow = help.indexOf('知识与问答')
  const iUsage = help.indexOf('Usage: weflow-cli')
  const iCommands = help.indexOf('Commands:')
  assert.ok(iFirst >= 0 && iQuery > iFirst && iKnow > iQuery, '帮助首屏三组必须按「首次连接 → 查询与导出 → 知识与问答」排列')
  assert.ok(iUsage > iKnow, '三组入口必须在 Usage 之前（首屏）')
  assert.ok(iCommands > iUsage, '排障锚点：第一个 Commands: 必须仍是真正的命令表（插入段不能写这个锚点）')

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
