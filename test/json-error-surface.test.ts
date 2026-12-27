/**
 * `--json` 模式下**校验失败也要是一份 JSON**。
 *
 * 为什么要有这条：`--json` 的契约是"stdout 上是一整份机器可读的结果"。而校验分支原来只打彩色
 * 散文（`console.log(chalk.red(...))`），于是 `vault rag q --line zzz --json` 的调用方在 stdout 上
 * 什么都解析不出来 —— 除了 exit 1，它连"哪个参数不合法"都拿不到。2026-10-11 实测：`--line` 的
 * 校验**在四个命令里各写了一遍**，只有一处带 `--json` 分支，另外三处（`vault rag`、顶层 `search`、
 * `chat`）没有。同一份判断写四遍就有三遍漏 —— 现在四处都走 `requireCliChoice`，与
 * `parseCliInteger` / `requireCliDate` 同一条约定（错误也走 JSON）。
 *
 * 判据选**行为**：这些命令都在读任何本地数据**之前**返回，所以 CI 里（没有配置、没有数据库）同样成立。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { normalizeOutputFormatArgs, wantsMachineJson } from '../bin/cliHelpers.js'

function runCli(args: string[], env?: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], { cwd: process.cwd(), encoding: 'utf8', ...(env ? { env } : {}) })
}

/** 已编译入口（cli.cjs → dist/）；CI 先 build，本地未 build 时用 skip 明示而不是静默通过。 */
function runDist(args: string[], env?: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [join(process.cwd(), 'cli.cjs'), ...args], {
    cwd: process.cwd(), encoding: 'utf8', ...(env ? { env } : {}),
  })
}

const DIST_READY = existsSync(join(process.cwd(), 'dist', 'bin', 'weflow-cli.js'))

function cleanEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra }
  if (extra.WEFLOW_OUTPUT_FORMAT === undefined) delete env.WEFLOW_OUTPUT_FORMAT
  return env
}

function isSingleJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * 被驱动的校验点，两条来源：
 *  · `--line` 那一族 —— 同一份判断手写过四遍，其中三遍丢了 json 分支；
 *  · 手写的**取值**校验，三种写法各取一个：`![…].includes(opts.x)`（`vault sync-weread`）、
 *    `new Set([…]).has(opts.x)`（`pipeline run`）、写在 action 里的 `chat-stats` / `review`。
 *
 * 路径是问 CLI 自己拿的（`--help` 的 BFS）：`sync-weread` 在 `vault` 下、`run` 在 `pipeline` 下，
 * 而顶层另有一个同名的 `assistant run` —— 按名字猜父子会钉错命令。
 *
 * 两个**已知缺口**，别把这条测试读成"全都覆盖了"：
 *  · `export --contract` 的校验在 `resolveTalker()` **之后**，要真配置才走得到（本机验过，CI 不行）；
 *  · 手写的那几处只发 `field`、不发人类可读的 `error`（helper 两样都发）—— 所以这里只断言字段名。
 */
const VALIDATION_CASES: { name: string; args: string[]; field: string }[] = [
  { name: 'vault search', args: ['vault', 'search', 'x', '--line', 'zzz', '--json'], field: 'line' },
  { name: 'vault rag', args: ['vault', 'rag', 'q', '--line', 'zzz', '--json'], field: 'line' },
  { name: 'search', args: ['search', 'x', '--line', 'zzz', '--json'], field: 'line' },
  { name: 'chat', args: ['chat', 'q', '--line', 'zzz', '--json'], field: 'line' },
  { name: 'vault sync-weread', args: ['vault', 'sync-weread', '--type', 'zzz', '--json'], field: 'type' },
  { name: 'chat-stats', args: ['chat-stats', '--period', 'zzz', '--json'], field: 'period' },
  { name: 'review', args: ['review', '--engine', 'zzz', '--json'], field: 'engine' },
  { name: 'pipeline run', args: ['pipeline', 'run', '--engine', 'zzz', '--json'], field: 'engine' },
]

for (const { name, args, field } of VALIDATION_CASES) {
  test(`${name}：--json 模式下取值不合法时 stdout 仍是一整份 JSON`, () => {
    const r = runCli(args)
    assert.equal(r.status, 1, `${name} 应当在参数校验处退出 1`)
    assert.ok(isSingleJson(r.stdout),
      `${name} 的不合法参数错误也必须是 JSON（否则调用方拿到的是彩色散文）；`
      + `实际 stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'INVALID_ARGUMENT')
    assert.equal(body.field, field, '要指出是哪个字段不合法')
  })
}

test('不带 --json 时，同一条校验仍然给人看散文（不是把 JSON 塞给终端用户）', () => {
  const r = runCli(['vault', 'rag', 'q', '--line', 'zzz'])
  assert.equal(r.status, 1)
  assert.ok(!isSingleJson(r.stdout),
    `人看的这一支不该是 JSON；实际 stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
  assert.match(r.stdout, /line 必须是 wiki、chat 或 all/)
})

/**
 * `weread` 的失败出口 —— 就是那个被复制了九遍的一行式所在的家族。
 *
 * 触发方式选"**没有凭据**"：把 `HOME`/`USERPROFILE` 指到空目录、并去掉 `WEREAD_API_KEY`。
 * 这样与本机有没有配过微信读书无关，也不碰网络 —— 而 CI 本来就是这个状态，所以它是确定性的。
 * （本机有凭据时另外实测过一支：`weread stats --mode bogus --json` 也回 `WEREAD_FAILED`。）
 */
/**
 * 名单类命令的**会话解析失败**。这类命令的 `--json` 失败支原来走不到：`resolveTalker` 自己 catch 掉了
 * （打散文 + exit），外面那层带着 JSON 支的 catch 根本没机会跑。触发方式同样是"没有配置"（空 HOME），
 * 所以它是确定性的，也不需要本机数据。
 */
for (const group of ['whitelist', 'blacklist']) {
  test(`${group} add --json：会话解析不了时 stdout 是一整份 JSON`, () => {
    const home = mkdtempSync(join(tmpdir(), `weflow-${group}-`))
    try {
      const r = spawnSync(process.execPath,
        ['--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), group, 'add', 'x', '--json'],
        { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } })
      assert.equal(r.status, 1, `应当以失败退出；stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
      const body = JSON.parse(r.stdout)
      assert.equal(body.success, false)
      assert.equal(body.code, 'TALKER_RESOLUTION_FAILED')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
}

test('weread --json：没有凭据时 stdout 是一整份 JSON，不是一行散文', () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-weread-'))
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home }
    delete env.WEREAD_API_KEY
    const r = spawnSync(process.execPath,
      ['--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), 'weread', 'shelf', '--json'],
      { cwd: process.cwd(), encoding: 'utf8', env })
    assert.equal(r.status, 1,
      `没有凭据时应当以失败退出；stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
    const body = JSON.parse(r.stdout)          // 整份解析：多一行散文就抛
    assert.equal(body.success, false)
    assert.equal(body.code, 'WEREAD_FAILED')
    assert.ok(body.error, 'error 里要有原因（这里就是"未设置 WEREAD_API_KEY"）')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

/** 从 `at`（函数名开头）取出配对括号里的原文；跨行的调用也能取全。 */
function callArgs(text: string, at: number): string {
  const open = text.indexOf('(', at)
  if (open < 0) return ''
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') {
      depth--
      if (depth === 0) return text.slice(open + 1, i)
    }
  }
  return ''
}

const VALIDATION_HELPERS = ['parseCliInteger', 'requireCliDate', 'requireCliChoice']

/**
 * `mcp-config` 的读路径：机器模式（`--json-result`）下 stdout 只该有那份配置 JSON。
 *
 * 原来那段"可用的 MCP 工具"清单和"复制以上 JSON…"是**无条件**打的 ⇒ `mcp-config --json-result | jq`
 * 断在第 14 行。写路径（`--output --yes --json-result`）早就早退发 JSON，只有读路径漏了。
 * 这条不需要配置、不需要数据，所以 CI 跑得动。
 */
test('mcp-config --json-result：stdout 只有那份 JSON，没有工具清单', () => {
  const r = runCli(['mcp-config', '--json-result'])
  assert.equal(r.status, 0, `应当成功退出；stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
  const body = JSON.parse(r.stdout)          // 整份解析：后面多一段散文就抛
  assert.ok(body.mcpServers, 'JSON 里应当有 mcpServers')
  assert.ok(!r.stdout.includes('可用的 MCP 工具'), '人看的工具清单不该出现在机器模式里')
})

/**
 * `resolveTalker(input, quiet, nonInteractive)` 的第二个参数就是"机器模式"：它决定解析失败时发
 * `TALKER_RESOLUTION_FAILED` 的 JSON 还是打散文，**还**决定成功时要不要打那行 `→ 昵称 (wxid)` 提示。
 *
 * 2026-10-12 实测：`whitelist add` / `blacklist add` 两处调用点没传它 —— 失败时 JSON 模式下 stdout 是散文，
 * 而**成功**时会先把那行提示打在 stdout 上，把后面的 JSON 顶到第二行（这一半只有配置好的机器才看得到，
 * 空 HOME 的驱动扫描正好看不见）。所以这条判据是静态的：调用点必须带 `opts.json`。
 */

/**
 * 读「CLI 源码」的**全部**（入口 + `bin/commands/*.ts` + `bin/cliShared.ts`）。
 *
 * 为什么不是只读 `bin/weflow-cli.ts`：方向 3 把命令域一个个搬进了 `bin/commands/`，
 * 只扫入口的守卫会在搬家后变成"扫不到 → 永远绿"（或者反过来报红）。这条函数是那批守卫的
 * 统一入口，别再各自 readFileSync 一遍。
 */
function readCliSources(): string {
  const root = join(process.cwd(), 'bin')
  const files = [join(root, 'weflow-cli.ts'), join(root, 'cliShared.ts')]
  for (const name of readdirSync(join(root, 'commands'))) {
    if (name.endsWith('.ts')) files.push(join(root, 'commands', name))
  }
  return files.map(f => readFileSync(f, 'utf8')).join('\n')
}

test('resolveTalker / resolveListTarget 的每个调用点都把"机器模式"传进去', () => {
  const src = readCliSources()
  const lines = src.split('\n').map((line, i) => ({ line, no: i + 1 }))
  const talkerCalls = lines.filter(x => x.line.includes('resolveTalker(') && !x.line.includes('async function resolveTalker'))
  const listCalls = lines.filter(x => x.line.includes('resolveListTarget(') && !x.line.includes('async function resolveListTarget'))

  // 独立反空扫：两条解析路径各自必须可见，防止其中一族调用点被删空却仍靠总数过关。
  assert.ok(talkerCalls.length >= 5, `只找到 ${talkerCalls.length} 处 resolveTalker 调用，判据像是失效了`)
  assert.ok(listCalls.length >= 2, `只找到 ${listCalls.length} 处 resolveListTarget 调用，whitelist/blacklist add 判据像是失效了`)

  // 拼起来的源码里"第 N 行"没有意义（多个文件拼在一起），只回显片段
  const badTalker = talkerCalls.filter(x => !x.line.includes('opts.json'))
    .map(x => x.line.trim().slice(0, 90))
  assert.deepEqual(badTalker, [],
    `这些 resolveTalker 调用点没传机器模式标志（第二个参数），JSON 模式下会打散文、成功时还会污染 stdout：${badTalker.join(' / ')}`)

  // resolveListTarget 必须同时把 opts.json 传给 quiet（第 2 参）和 nonInteractive（第 3 参）
  const badList = listCalls.filter(x => {
    const args = callArgs(x.line, x.line.indexOf('resolveListTarget(')).split(',').map(s => s.trim())
    return args.length < 3 || !args[1].includes('opts.json') || !args[2].includes('opts.json')
  }).map(x => x.line.trim().slice(0, 90))
  assert.deepEqual(badList, [],
    `这些 resolveListTarget 调用点没把 opts.json 同时传给 quiet 和 nonInteractive：${badList.join(' / ')}`)
})

/**
 * "一行式、只打散文"的失败分支：同一行里既打彩色散文又 `exit`，且没有 json 支。
 *
 * `weread` 的 9 个调用点就是这么被复制粘贴出来的（shelf / stats / notes×2 / search / book / review /
 * discover / profile），命令的 `if (opts.json)` 支在它后面 ⇒ JSON 模式下 stdout 只有一行 `✗ …`。
 *
 * **这条只认这一种形状** —— 同样的缺陷写成多行就躲过去了，所以它不是"运行时错误都合规"的证明，
 * 只是"这个被复制了九遍的写法别再回来"的绊线。运行时错误路径这一族**没有**审计过（要逐条读，
 * 见 docs/EXTENDING.md 那段）。
 */
function isProseOnlyFailureBranch(line: string): boolean {
  const trimmed = line.trimStart()
  // 注释行不算：注释里引用旧代码是常事（这条判据自己的说明里就写了一个例子）。
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return false
  if (!line.includes('console.log(chalk.')) return false
  if (!line.includes('process.exit(1)')) return false
  return !line.includes('opts.json')
}

test('不再有"一行式、只打散文"的失败分支', () => {
  // 自对照：判据认不认这个形状 —— 否则"扫不到"与"文件里没有"完全一样。
  assert.equal(isProseOnlyFailureBranch('  if (!r.ok) { console.log(chalk.red(`x`)); process.exit(1) }'), true)
  assert.equal(isProseOnlyFailureBranch('  if (!r.ok) { if (opts.json) console.log(JSON.stringify({})); process.exit(1) }'), false)
  assert.equal(isProseOnlyFailureBranch('    // 例：{ console.log(chalk.red(x)); process.exit(1) }'), false)
  assert.equal(isProseOnlyFailureBranch("  console.log(chalk.red('只是一条日志'))"), false)

  const src = readFileSync(join(process.cwd(), 'bin', 'weflow-cli.ts'), 'utf8')
  const bad = src.split('\n')
    .map((line, i) => ({ line, no: i + 1 }))
    .filter(x => isProseOnlyFailureBranch(x.line))
    .map(x => `第 ${x.no} 行：${x.line.trim().slice(0, 90)}`)
  assert.deepEqual(bad, [],
    `这些失败分支只有散文、没有 json 支：机器调用方在 stdout 上拿到的就是这行字。${bad.join(' / ')}`)
})

/**
 * 上面四条是**行为**判据，只覆盖 `--line` 那一族。这一条把整族的**静态**规则钉住：
 * 声明了 `--json` 的命令里，每个校验 helper 调用都必须把 `opts.json` 传进去 —— 少传一个是**安静**
 * 的（helper 的默认值是 `json = false`），症状与下面这段历史一模一样：`--line` 的校验被手写四遍，
 * 三遍漏了 json 分支。
 *
 * 2026-10-11 手审过这一族的全部 74 处（60 处 parseCliInteger + 5 处 requireCliDate +
 * 5 处 requireCliChoice + 4 处手写 `!['…'].includes(opts.X)`），**0 处真缺陷**：唯一少传的
 * `dbkey --timeout` 在 `--json` 下不可达（命令在更上面就 `INTERACTIVE_REQUIRED` 退出了），
 * 现在也统一传上，好让这条规则没有例外。4 处手写 `includes` 各自都带着 json 分支 ——
 * 它们不受这条判据管，新写的应当改用 `requireCliChoice`（见 docs/EXTENDING.md）。
 */
test('声明了 --json 的命令里，校验 helper 一律带上 opts.json', () => {
  const src = readFileSync(join(process.cwd(), 'bin', 'weflow-cli.ts'), 'utf8')
  const marks = [...src.matchAll(/\.command\('([^']+)'\)|new Command\('([^']+)'\)/g)]
    .map(m => ({ at: m.index!, name: m[1] ?? m[2] }))
  marks.push({ at: src.length, name: '' })

  const bad: string[] = []
  let seen = 0
  for (let i = 0; i < marks.length - 1; i++) {
    const block = src.slice(marks[i].at, marks[i + 1].at)
    if (!block.includes('.action(')) continue
    // 行内注释里提到 `--json` 不算声明 —— 判法同 `test/json-surface.test.ts` 的 `declaresJson`。
    // ⚠️ `lastIndexOf` 只有两个参数：写成 `lastIndexOf('\n', 0, at)` 会用 `'0'` 当搜索串
    // （实测：整个 `run` 块因此被判成"没声明 --json"而跳过，变异没响，看着像判据有洞而其实是判据自己错）。
    const declares = [...block.matchAll(/\.option\('--json/g)].some(m => {
      const lineStart = block.lastIndexOf('\n', m.index!) + 1
      return !block.slice(lineStart, m.index!).includes('//')
    })
    if (!declares) continue

    for (const helper of VALIDATION_HELPERS) {
      for (const m of block.matchAll(new RegExp(`\\b${helper}\\(opts\\.\\w+`, 'g'))) {
        seen++
        if (callArgs(block, m.index!).includes('opts.json')) continue
        const line = src.slice(0, marks[i].at + m.index!).split('\n').length
        bad.push(`${marks[i].name}（第 ${line} 行）: ${helper}`)
      }
    }
  }

  // 反空扫：这一族有约 70 处，看到几十处以下就说明切块或正则失效了。
  assert.ok(seen >= 50, `只看到 ${seen} 处校验调用 —— 判据自己失效了，不是命令变少了`)
  assert.deepEqual(bad, [],
    `这些校验忘了把 opts.json 传进去（helper 默认 json=false），JSON 模式下会往 stdout 写彩色散文：`
    + bad.join('、'))
})

// ── B1：Commander 解析错误（缺必需参数 / 未知选项）也必须是一份可解析 JSON ──────
//
// 2026-12-26 复现：空 HOME 下 `node cli.cjs messages --json` 与
// `node cli.cjs sessions --badoption --json` 的 stdout 都是 0 字节（Commander 只往 stderr
// 打了一句 error:...）。机器调用方拿到非零退出码，却在 stdout 上什么都解析不出来。
// 现在三种入口（--json / --format json / WEFLOW_OUTPUT_FORMAT=json）都要在 stdout 上给出
// **恰好一份** JSON：success:false + 稳定错误码 + 非零退出，且不回显原始敏感参数。

type JsonEntry = { name: string; args: string[]; env?: NodeJS.ProcessEnv }

const PARSE_ERROR_ENTRIES: JsonEntry[] = [
  { name: '--json', args: ['--json'] },
  { name: '--format json', args: ['--format', 'json'] },
  { name: '--format=json', args: ['--format=json'] },
  { name: 'WEFLOW_OUTPUT_FORMAT=json', args: [], env: cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }) },
]

for (const entry of PARSE_ERROR_ENTRIES) {
  test(`解析错误（${entry.name}）：缺必需参数 messages 输出一份 JSON`, () => {
    const r = runCli(['messages', ...entry.args], entry.env)
    assert.equal(r.status, 1, `应当以失败退出；stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
    assert.ok(isSingleJson(r.stdout), `stdout 必须恰好是一份 JSON；实际=${JSON.stringify(r.stdout.slice(0, 300))}`)
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'INVALID_ARGUMENT')
    assert.equal(body.reason, 'MISSING_ARGUMENT')
    assert.equal(body.field, 'talker')
    assert.ok(body.error)
  })

  test(`解析错误（${entry.name}）：未知选项 sessions --badoption 输出一份 JSON`, () => {
    const r = runCli(['sessions', '--badoption', ...entry.args], entry.env)
    assert.equal(r.status, 1, `应当以失败退出；stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
    assert.ok(isSingleJson(r.stdout), `stdout 必须恰好是一份 JSON；实际=${JSON.stringify(r.stdout.slice(0, 300))}`)
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'INVALID_ARGUMENT')
    assert.equal(body.reason, 'UNKNOWN_OPTION')
    assert.equal(body.field, '--badoption')
    assert.ok(body.error)
  })
}

test('解析错误：未知命令 / 选项缺取值 / 多余参数也走同一 JSON 信封', () => {
  const unknownCommand = runCli(['definitely-not-a-command', '--json'])
  assert.equal(unknownCommand.status, 1)
  const uc = JSON.parse(unknownCommand.stdout)
  assert.equal(uc.reason, 'UNKNOWN_COMMAND')
  assert.equal(uc.field, 'definitely-not-a-command')

  const missingValue = runCli(['sessions', '--json', '--limit'])
  assert.equal(missingValue.status, 1)
  const mv = JSON.parse(missingValue.stdout)
  assert.equal(mv.reason, 'MISSING_OPTION_VALUE')
  assert.equal(mv.field, '--limit')

  const excess = runCli(['sessions', 'extra', '--json'])
  assert.equal(excess.status, 1)
  const ex = JSON.parse(excess.stdout)
  assert.equal(ex.reason, 'EXCESS_ARGUMENTS')

  // `--json` 被 -n 当成取值吃掉时，opts.json 是 false，但调用方明明要机器输出：
  // 校验层再看一眼 argv，仍然给出可解析 JSON（field 仍指向 limit）。
  const consumed = runCli(['sessions', '-n', '--json'])
  assert.equal(consumed.status, 1)
  assert.ok(isSingleJson(consumed.stdout), `stdout=${JSON.stringify(consumed.stdout.slice(0, 200))}`)
  const cv = JSON.parse(consumed.stdout)
  assert.equal(cv.success, false)
  assert.equal(cv.code, 'INVALID_ARGUMENT')
  assert.equal(cv.field, 'limit')
})

test('解析错误不回显敏感参数（值、令牌形态的未知选项都不出现在 stdout）', () => {
  const secret = 'sk-' + 'S'.repeat(40)
  const cases: Array<{ args: string[]; leaks: string[] }> = [
    { args: ['sessions', `--badoption=${secret}`, '--json'], leaks: [secret] },
    { args: ['sessions', '--json', `--token=hunter2-secret-value`], leaks: ['hunter2-secret-value'] },
    { args: ['messages', '--json', `--api-key=hunter2-secret-value`], leaks: ['hunter2-secret-value'] },
    { args: ['sessions', `--${secret}`, '--json'], leaks: [secret] },
  ]
  for (const c of cases) {
    const r = runCli(c.args)
    assert.equal(r.status, 1, `args=${c.args.join(' ')}`)
    assert.ok(isSingleJson(r.stdout), `stdout=${JSON.stringify(r.stdout.slice(0, 200))}`)
    for (const leak of c.leaks) {
      assert.equal(r.stdout.includes(leak), false, `错误输出泄露了敏感参数 ${leak}: ${r.stdout}`)
      assert.equal(r.stderr.includes(leak), false, `stderr 也不该回显敏感参数 ${leak}: ${r.stderr}`)
    }
  }
})

test('解析错误：--format 的非法取值也不回显长/疑似令牌的输入（yaml 仍给出可读提示）', () => {
  const yaml = runCli(['capabilities', '--format', 'yaml'])
  assert.equal(yaml.status, 1)
  const y = JSON.parse(yaml.stdout)
  assert.equal(y.code, 'INVALID_FORMAT')
  assert.match(String(y.error), /yaml/)

  const secret = 'sk-' + 'T'.repeat(40)
  const bad = runCli(['capabilities', `--format=${secret}`, '--json'])
  assert.equal(bad.status, 1)
  assert.ok(isSingleJson(bad.stdout))
  assert.equal(bad.stdout.includes(secret), false, `非法 --format 取值被回显了：${bad.stdout}`)
})

test('纯文本帮助/版本保持不变（即使 --json 或 env 要求 JSON）', () => {
  const helps: Array<{ args: string[]; env?: NodeJS.ProcessEnv; needle: RegExp }> = [
    { args: ['--help'], needle: /Usage: weflow-cli/ },
    { args: ['--help'], env: cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }), needle: /Usage: weflow-cli/ },
    { args: ['--version'], needle: /\d+\.\d+\.\d+/ },
    { args: ['--version'], env: cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }), needle: /\d+\.\d+\.\d+/ },
    { args: ['sessions', '--help'], needle: /Usage: weflow-cli sessions/ },
    { args: ['sessions', '--help'], env: cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }), needle: /Usage: weflow-cli sessions/ },
    { args: ['sessions', '--help', '--format', 'json'], needle: /Usage: weflow-cli sessions/ },
    { args: ['messages', '--help', '--json'], needle: /Usage: weflow-cli messages/ },
  ]
  for (const h of helps) {
    const r = runCli(h.args, h.env)
    assert.equal(r.status, 0, `args=${h.args.join(' ')} stderr=${String(r.stderr).slice(0, 200)}`)
    assert.equal(isSingleJson(r.stdout), false, `帮助/版本不应变成 JSON：${r.stdout.slice(0, 120)}`)
    assert.match(r.stdout, h.needle)
  }
  // mcp 不走 --json 注入：env 要求 JSON 时它仍按 MCP 命令处理（这里用 --help 验证不注入、不误报）
  const mcpHelp = runCli(['mcp', '--help'], cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }))
  assert.equal(mcpHelp.status, 0, String(mcpHelp.stderr).slice(0, 200))
  assert.equal(isSingleJson(mcpHelp.stdout), false)
  assert.match(mcpHelp.stdout, /Usage: weflow-cli mcp/)
})

test('wantsMachineJson：mcp 不注入；--json / --json-result / --format json 才进入机器模式', () => {
  assert.equal(wantsMachineJson(normalizeOutputFormatArgs(['sessions'], 'json').argv), true)
  assert.equal(wantsMachineJson(normalizeOutputFormatArgs(['sessions', '--format', 'json']).argv), true)
  assert.equal(wantsMachineJson(normalizeOutputFormatArgs(['sessions', '--format', 'text'], 'json').argv), false)
  assert.equal(wantsMachineJson(normalizeOutputFormatArgs(['mcp'], 'json').argv), false, 'mcp 保持 stdio，不因 env 进入 JSON 错误模式')
  assert.equal(wantsMachineJson(normalizeOutputFormatArgs(['fav', 'export', 'json', '--json-result']).argv), true)
  // 普通文本模式的未知选项仍是原来的 stderr 散文（不改变人读体验）
  const text = runCli(['sessions', '--badoption'])
  assert.equal(text.status, 1)
  assert.equal(text.stdout, '')
  assert.match(text.stderr, /unknown option '--badoption'/)
})

test('已编译 dist 入口（cli.cjs）：缺参数与未知选项同样输出一份 JSON', { skip: DIST_READY ? false : 'dist 未构建（先 npm run build）' }, () => {
  const cases: Array<{ args: string[]; env?: NodeJS.ProcessEnv; reason: string; field: string }> = [
    { args: ['messages', '--json'], reason: 'MISSING_ARGUMENT', field: 'talker' },
    { args: ['sessions', '--badoption', '--json'], reason: 'UNKNOWN_OPTION', field: '--badoption' },
    { args: ['messages', '--format', 'json'], reason: 'MISSING_ARGUMENT', field: 'talker' },
    { args: ['sessions', '--badoption', '--format', 'json'], reason: 'UNKNOWN_OPTION', field: '--badoption' },
    { args: ['messages'], env: cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }), reason: 'MISSING_ARGUMENT', field: 'talker' },
    { args: ['sessions', '--badoption'], env: cleanEnv({ WEFLOW_OUTPUT_FORMAT: 'json' }), reason: 'UNKNOWN_OPTION', field: '--badoption' },
  ]
  for (const c of cases) {
    const r = runDist(c.args, c.env)
    assert.equal(r.status, 1, `dist args=${c.args.join(' ')} stderr=${String(r.stderr).slice(0, 200)}`)
    assert.ok(isSingleJson(r.stdout), `dist stdout 必须恰好是一份 JSON；实际=${JSON.stringify(r.stdout.slice(0, 300))}`)
    const body = JSON.parse(r.stdout)
    assert.equal(body.success, false)
    assert.equal(body.code, 'INVALID_ARGUMENT')
    assert.equal(body.reason, c.reason)
    assert.equal(body.field, c.field)
  }
})
