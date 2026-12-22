/**
 * 启动决策：用哪个二进制、argv 里有什么。
 *
 * **这一层是"窗口进不了 CI"的补偿**：窗口本身没有显示器，跑不了；但"用哪个二进制、传什么参数"
 * 全是纯函数，可以钉住。其中最重要的一条是**凭据不许进 argv**——Windows 上同机任何进程都能从
 * `wmic process get commandline` 读到命令行，把 token 放进去就是一次看不出破绽的泄漏。
 *
 * 检测函数一律**注入 `existsFn`**：CI 上 `npm ci` 会真的装 devDependencies，
 * `node_modules/electron/dist/electron.exe` 可能真存在——碰真实文件系统就等于测不了"找不到"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { basename, join } from 'node:path'

const { resolveElectronBinary, resolveBrowserBinary, electronLaunchArgs,
        electronLaunchArgsNoSandbox, electronLaunchArgsWithProfile,
        browserLaunchArgs, browserProfileDir } = await import('../src/panel/launch.js')

const none = () => false
const only = (target: string) => (p: string) => p === target

// ---------------------------------------------------------------- Electron

test('找 Electron：包内优先，找不到全局再找一层', () => {
  const packageRoot = join('C:', 'proj')
  const localAppData = join('C:', 'Users', 'u', 'AppData', 'Local')
  const r = resolveElectronBinary({ packageRoot, localAppData, exists: none })
  assert.equal(r.found, null)
  assert.ok(r.candidates.length >= 2, '至少有包内与全局两个候选')
  // 二进制名按平台：Windows 是 electron.exe，其它平台是 electron（测试不应写死 Windows 名）
  const electronName = process.platform === 'win32' ? 'electron\\.exe' : 'electron'
  assert.match(r.candidates[0], new RegExp(`node_modules[\\\\/]electron[\\\\/]dist[\\\\/]${electronName}$`))
  assert.ok(r.candidates[0].startsWith(packageRoot), '第一个候选是包内')
})

test('包内没有、全局有 → 用全局那个', () => {
  // 期望值必须**用 join 派生**，不能手写分隔符：第一版写的是
  // `'C:/Users/…/electron.exe'.replace(/\//g, '\\')`，在 Linux 上永远匹配不上（CI 抓到了）。
  const localAppData = join('C:', 'Users', 'u', 'AppData', 'Local')
  const globalElectron = join(localAppData, 'npm', 'node_modules', 'electron', 'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron')
  const r = resolveElectronBinary({ packageRoot: join('C:', 'proj'), localAppData, exists: only(globalElectron) })
  assert.equal(r.found, globalElectron, `实际拿到 ${r.found}`)
})

test('Electron 的 argv **只有一个参数**：应用目录', () => {
  const args = electronLaunchArgs('C:/proj/resources/panel')
  assert.deepEqual(args, ['C:/proj/resources/panel'])
})

test('重试时才带 --no-sandbox，且它排在应用目录之前', () => {
  // 默认必须带沙箱：--no-sandbox 是失败后的退路，不是常态。
  assert.equal(electronLaunchArgs('P').includes('--no-sandbox'), false)
  assert.deepEqual(electronLaunchArgsNoSandbox('P'), ['--no-sandbox', 'P'])
})

test('profile 覆盖：--no-sandbox + --user-data-dir，目录排在最后', () => {
  // 有些机器禁止在 C: 上建 Chromium 单例锁，只能把 profile 指到别的盘。
  const args = electronLaunchArgsWithProfile('P', 'D:/prof')
  assert.deepEqual(args, ['--no-sandbox', '--user-data-dir=D:/prof', 'P'])
  assert.equal(args[args.length - 1], 'P', '应用目录必须仍在最后')
})

// ---------------------------------------------------------------- 浏览器降级

test('浏览器候选：Edge 排在 Chrome 前面', () => {
  const r = resolveBrowserBinary({ programFiles: 'C:/PF', programFilesX86: 'C:/PF86', exists: none })
  const edgeIdx = r.candidates.findIndex((p) => /msedge\.exe$/.test(p))
  const chromeIdx = r.candidates.findIndex((p) => /chrome\.exe$/.test(p))
  assert.ok(edgeIdx >= 0 && chromeIdx >= 0)
  assert.ok(edgeIdx < chromeIdx, 'Windows 上优先用自带的 Edge')
})

test('浏览器的 argv：--app、独立 profile、跳过首次运行', () => {
  const args = browserLaunchArgs({ url: 'http://127.0.0.1:8766/panel?c=abc', profileDir: 'C:/home/.weflow-cli/panel-browser-profile' })
  assert.deepEqual(args, [
    '--app=http://127.0.0.1:8766/panel?c=abc',
    '--user-data-dir=C:/home/.weflow-cli/panel-browser-profile',
    '--no-first-run',
    '--no-default-browser-check',
  ])
})

test('浏览器 profile 必须在 .weflow-cli 里，不能蹭用户日常那个', () => {
  // 不带 --user-data-dir 的话，--app 会挤进用户日常那个浏览器实例（共享会话），
  // 甚至可能被并进已有窗口。所以这个目录必须是独立的——它也要进隐私文档的敏感路径清单。
  const dir = browserProfileDir('C:/home/.weflow-cli')
  assert.match(dir.split('\\').join('/'), /\/\.weflow-cli\/panel-browser-profile$/)
})

// ---------------------------------------------------------------- 凭据

test('两个启动器的 argv 里都不含任何凭据形状的东西', () => {
  // 这是本文件里最重要的一条。token 是 32 字节 base64url（43 个字符），
  // 一次性口令也长这样——所以一起挡。
  const tokenish = /[A-Za-z0-9_-]{30,}/
  for (const args of [
    electronLaunchArgs('C:/proj/resources/panel'),
    browserLaunchArgs({ url: 'http://127.0.0.1:8766/panel?c=SHORTLIVED', profileDir: 'C:/h/.weflow-cli/panel-browser-profile' }),
  ]) {
    const joined = args.join(' ')
    assert.doesNotMatch(joined, /bearer|token|authorization/i, `argv 里出现了凭据相关的字样：${joined}`)
    assert.doesNotMatch(joined, tokenish, `argv 里出现了凭据形状的长串：${joined}`)
  }
})

test('Electron 那条路不接受 URL 参数 —— 它自己去读端点文件，所以命令行永远干净', () => {
  // 函数签名就是这条纪律：`electronLaunchArgs` 只有目录一个入参，没有地方塞 token 或端口。
  assert.equal(electronLaunchArgs.length, 1)
})

// ── macOS：Electron 与 Chromium 的二进制路径跟 Windows **完全不同** ──────────────
//
// 真机（2026-12-05，Ventura）上 `panel --help` 写着"没有 Electron 就降级用 Edge --app"，
// 而 `resolveElectronBinary` / `resolveBrowserBinary` 只找 `electron.exe` / `msedge.exe`，
// 在 macOS 上必然返回 null ⇒ `panel` 永远退化成"只打印地址"。下面把 darwin 的分支钉住。

test('macOS 上 electron 二进制在 .app 里，不是 electron.exe', () => {
  const seen: string[] = []
  const found = resolveElectronBinary({
    packageRoot: '/Users/example/weflow-cli',
    platform: 'darwin',
    // 判据用 basename 而不是 '/Electron'：测试在 Windows 上跑，分隔符是反斜杠
    exists: (p: string) => { seen.push(p); return basename(p) === 'Electron' },
  })
  // 用 join 拼期望值：这条测试在 Windows 上也会跑，字面 POSIX 路径会因分隔符报红
  const expected = join('/Users/example/weflow-cli', 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
  assert.ok(seen.some(p => p.includes(join('Electron.app', 'Contents', 'MacOS', 'Electron'))),
    'macOS 必须找 .app 内的二进制，只认 electron.exe 的话永远是 null')
  assert.equal(found.found, expected)
})

test('macOS 上浏览器降级在 /Applications 里找 Chrome/Edge', () => {
  const seen: string[] = []
  const found = resolveBrowserBinary({
    platform: 'darwin',
    home: '/Users/example',
    exists: (p: string) => {
      seen.push(p)
      return p === join('/Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
    },
  })
  const expected = join('/Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
  assert.ok(seen.includes(expected), `应当找过 ${expected}，实际看过 ${seen.length} 条`)
  assert.equal(found.found, expected)
})

test('macOS 上两个浏览器都没有时仍然是 null（降级成只打印地址，不假装能开窗）', () => {
  const found = resolveBrowserBinary({ platform: 'darwin', home: '/Users/example', exists: () => false })
  assert.equal(found.found, null)
  assert.ok(found.candidates.length >= 4)
})

test('Windows 的候选顺序没被 macOS 改动影响', () => {
  const seen: string[] = []
  resolveBrowserBinary({
    programFilesX86: 'C:/Program Files (x86)',
    programFiles: 'C:/Program Files',
    localAppData: 'C:/Users/example/AppData/Local',
    platform: 'win32',
    exists: (p: string) => { seen.push(p); return false },
  })
  assert.ok(seen[0].endsWith('msedge.exe'), `第一候选仍应是 Edge，实际 ${seen[0]}`)
  assert.ok(seen.some(p => p.endsWith('chrome.exe')))
  assert.ok(!seen.some(p => p.includes('.app/')), 'Windows 上不该出现 .app 路径')
})
