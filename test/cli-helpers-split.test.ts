/**
 * 方向 3 的漂移守卫：CLI 公共 helper 必须住在 cliHelpers，bin 只许变小。
 *
 * 拆命令域的第一步是共享层。这条钉住"helper 别又抄回 bin"，以及"新代码别继续往 bin 堆"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { binSource } from './binSource.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

const BIN = read('bin/weflow-cli.ts')
const ALL = binSource()
const HELPERS = read('bin/cliHelpers.ts')

/** 抽出共享层之后的行数基线：**只许变小** */
const BIN_LINE_BASELINE = 8512

const NAMES = ['parseCliInteger', 'requireCliChoice', 'requireCliDate',
               'pythonFailureMessage', 'runPythonCli', 'runPythonCliJson']
test('六个公共 helper 的定义在 cliHelpers，不在 bin 里', () => {
  for (const name of NAMES) {
    assert.match(HELPERS, new RegExp(`function ${name}[<(]`), `${name} 应在 cliHelpers`)
    assert.ok(!new RegExp(`function ${name}[<(]`).test(ALL),
      `${name} 又在 bin 里定义了一份（搬出去又抄回来）`)
  }
})

test('bin 从 cliHelpers import 这六个', () => {
  // 命令按域拆出后，六个 helper 由各域/共享运行时从 cliHelpers 引入（入口本身不再直接用）
  const imports = [...ALL.matchAll(/import \{([\s\S]*?)\} from '(?:\.\/|\.\.\/)cliHelpers\.js'/g)]
    .map(m => m[1]).join('\n')
  assert.ok(imports, 'bin 没有 import cliHelpers')
  for (const name of NAMES) {
    assert.ok(new RegExp(`\\b${name}\\b`).test(imports), `${name} 没被 import`)
  }
})

test('--json 时错误也必须是 JSON 的约定没被搬丢', () => {
  // 这三条是同一份约定：机器调用方在 stdout 上不能拿到彩色散文
  for (const name of ['parseCliInteger', 'requireCliChoice', 'requireCliDate']) {
    const at = HELPERS.indexOf(`function ${name}`)
    const body = HELPERS.slice(at, at + 900)
    assert.match(body, /INVALID_ARGUMENT|INVALID_DATE/, `${name} 少了错误码`)
    assert.match(body, /json/, `${name} 少了 --json 分支`)
  }
})

test('bin 只许变小', () => {
  const lines = BIN.split('\n').length
  assert.ok(lines <= BIN_LINE_BASELINE,
    `bin 又变长了（${lines} > ${BIN_LINE_BASELINE}）：新命令请放到对应的域文件`)
  // WP4：目标是把入口压到 300 行以内（业务命令全在域文件）
  assert.ok(lines <= 300, `bin/weflow-cli.ts 应 ≤300 行，当前 ${lines} 行`)
})

test('cache 域住在 bin/commands/cache.ts，bin 只负责注册', () => {
  const cache = read('bin/commands/cache.ts')
  assert.match(cache, /export function registerCacheCommands\(program: Command\)/)
  // 六个子命令 + cache 本身 = 7 处 .command(
  assert.equal((cache.match(/\.command\(/g) ?? []).length, 7)
  assert.match(BIN, /registerCacheCommands\(program\)/)
  assert.ok(!/const cacheProgram = program/.test(BIN), 'cache 域又在 bin 里定义了一份')
})

test('insights 域住在 bin/commands/insights.ts，bin 只负责注册', () => {
  const ins = read('bin/commands/insights.ts')
  assert.match(ins, /export function registerInsightCommands\(program: Command\)/)
  // bonds / today / network / promises / ask / leads / media / replay / timeline = 9 个命令
  assert.equal((ins.match(/\.command\(/g) ?? []).length, 9)
  assert.match(BIN, /registerInsightCommands\(program\)/)
})

test('已搬出的域不许在 bin 里留下重复注册', () => {
  // 搬域最容易犯的错：删了注释段却留下注册代码，命令注册两次（commander 静默覆盖）。
  // 例外要写理由：同名**子命令**不算重复注册（`sns timeline` 与顶层 `timeline` 是两条命令）。
  const SUBCOMMAND_SAME_NAME: Record<string, string> = {
    timeline: 'bin 里那处是 `sns timeline`（snsCmd 的子命令），与 insights 的顶层 timeline 不同一条',
    // `sns media` 是「把一条朋友圈动态的图片/视频落地」，与 insights 域里那个顶层的 media 命令无关。
    media: 'bin 里那处是 `sns media`（snsCmd 的子命令），与 insights 的顶层 media 不同一条',
  }
  for (const name of ['cache', 'bonds', 'today', 'network', 'promises', 'ask',
                      'leads', 'media', 'replay', 'timeline']) {
    for (const needle of [".command('" + name + "')", ".command('" + name + ' <', ".command('" + name + ' [']) {
      const hits = BIN.split(needle).length - 1
      const allowed = SUBCOMMAND_SAME_NAME[name] ? 1 : 0
      assert.ok(hits <= allowed,
        name + ' 在 bin 里出现 ' + hits + ' 次注册（允许 ' + allowed + '）：'
        + (SUBCOMMAND_SAME_NAME[name] ?? '应与域文件二选一'))
    }
  }
})

test('bin 里的注册调用与 import 一一对应（搬域最容易漏的是"import 了没调用"）', () => {
  const calls = [...BIN.matchAll(/^(register\w+)\(program\)$/gm)].map(m => m[1])
  const imports = [...BIN.matchAll(/import \{ (register\w+) \} from '\.\/commands\//g)].map(m => m[1])
  assert.deepEqual([...calls].sort(), [...imports].sort(),
    'bin 里有的注册调用没有 import，或者 import 了却没调用')
  // 每个域必须恰好注册一次：重复注册会被 commander 静默覆盖，是最隐蔽的一类错
  assert.equal(new Set(calls).size, calls.length, '有域被注册了两次：' + calls.join(','))
})

test('每个域文件只注册自己，且有 bin 认得的导出', () => {
  const dir = join(ROOT, 'bin', 'commands')
  const files = readdirSync(dir).filter(f => f.endsWith('.ts'))
  assert.ok(files.length >= 3, `bin/commands 里只有 ${files.length} 个文件，拆域没做起来？`)
  for (const f of files) {
    const src = readFileSync(join(dir, f), 'utf8')
    const own = src.match(/export function (register\w+)\(program: Command\)/)
    assert.ok(own, `${f} 没有导出 registerXxxCommands(program)`)
    // 域文件内部是直接 `program.command(...)` 注册的，正常不会调 registerXxx(program)；
    // 真出现了只可能是**别的域的注册调用被搬了进来**（v1 抽取器就犯过这个错）。
    const calls = [...src.matchAll(/^\s*(register\w+)\(program\)\s*$/gm)].map(m => m[1])
    const foreign = calls.filter(c => c !== own[1])
    assert.deepEqual(foreign, [], `${f} 里出现了别的域的注册调用：${foreign.join(',')}`)
  }
})

/**
 * 失败信息必须带**原因**，不能只剩一个 label。
 *
 * 这条是补的漏：方向 1 把 48 处手写 try/catch 收敛到 `runPythonCli` 之后，失败分支变成了
 * `safeSubprocessError(new Error(detail))` —— 而那个函数认的是 execFile 的形状
 * （`code` / `killed` / `stderr`），拿到一个只有 message 的 Error 时**一个分支都不命中**，
 * 直接返回人给的 label。后果在 2026-12-04 实测到：`vault search` 撞上 120 秒超时，
 * 屏幕上是光秃秃的「执行失败」，`脚本超时（120000ms）` 那句话被丢在半路。
 *
 * 三个分支各钉一条，且**超时那条必须带毫秒数**：那是判断"语料太大"还是"脚本死循环"的唯一线索。
 */
test('pythonFailureText：超时带毫秒、退出码带 stderr 尾巴、什么都没有才退回 label', async () => {
  const { pythonFailureText } = await import('../bin/cliHelpers.js')
  const timedOut = pythonFailureText({ error: '脚本超时（120000ms）', stderr: '' }, '执行失败')
  assert.match(timedOut, /120000ms/, `超时信息里没有毫秒数：${timedOut}`)
  assert.match(timedOut, /执行失败/, `丢了人给的 label：${timedOut}`)

  const exited = pythonFailureText(
    { error: '脚本退出码 1', stderr: '缺少公众号数据库密钥: biz' }, '搜索失败')
  assert.match(exited, /缺少公众号数据库密钥/, `退出码失败没带上脚本说的原因：${exited}`)

  const bare = pythonFailureText({}, '执行失败')
  assert.equal(bare, '执行失败', `什么都没给时不该编内容：${bare}`)

  // 反空扫：三种输入必须给出三种不同的字符串，否则这个函数等于只会打 label
  assert.equal(new Set([timedOut, exited, bare]).size, 3, '三个分支吐出的文本没区分开')
})
