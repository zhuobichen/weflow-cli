/**
 * 面板的**打包与纪律**：静态文本断言。
 *
 * 为什么用文本断言（这个仓库的既有手法，同 `test/config-keys.test.ts`）：这些东西
 * **没有运行时行为可测**——窗口在 CI 里跑不了（没有显示器），而"渲染进程绝不用 innerHTML"
 * 这种纪律，一旦被违反也不会报错，只会某天让助手回复里的一段用户聊天内容变成可执行的脚本。
 * 所以把文件当文本读，钉住几条不该松的线。格式改了它会红——**红是对的**。
 *
 * 另一半是打包：`resources/` 已在 `package.json` 的 `files` 白名单里，
 * 所以放这儿不需要改打包配置；但要确认文件**真的在**，否则用户装上就缺文件，
 * 而 CI 的 `release-consistency` 只查"不该有的东西"，不查"该有的东西"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const PANEL = join(ROOT, 'resources', 'panel')

/**
 * 面板要用的文件。**手写清单，所以必须与目录对账**——上一版只遍历这张单子，于是
 * "新增了一张图、忘了登记"不会有任何东西红（变异检查实测：从单子里删掉
 * `mascot-happy.png`，整个测试文件照样全绿）。下面那条对账测试补上这个缺口。
 */
const PANEL_FILES = ['index.html', 'renderer.js', 'topic-preview.js', 'panel.css', 'main.cjs', 'preload.cjs',
  'ball-position.cjs', 'tray-menu.cjs', 'quick-menu.cjs',
  'mascot.png', 'mascot-happy.png', 'mascot-thinking.png', 'mascot-sorry.png',
  'mascot-tired.png', 'mascot-base.png', 'mascot-iris.png', 'mascot-peek.png',
  'mascot-lift-up-1.png', 'mascot-lift-up-2.png', 'mascot-lift-up-3.png',
  'mascot-lift-up-4.png', 'mascot-lift-up-5.png', 'mascot-lift-up-6.png',
  'mascot-lift-down-1.png', 'mascot-lift-down-2.png', 'mascot-lift-down-3.png',
  'mascot-lift-down-4.png', 'mascot-lift-down-5.png', 'mascot-lift-down-6.png',
  'mascot-blink-1.png', 'mascot-blink-2.png',
  'mascot-tickle-1.png', 'mascot-tickle-2.png', 'mascot-tickle-3.png', 'mascot-tickle-4.png',
  'harness.png', 'harness-peek0.png', 'harness-peek1.png', 'harness-peek2.png', 'harness-peek3.png',
  'tray.png', 'package.json']

function read(name: string): string {
  return readFileSync(join(PANEL, name), 'utf8')
}

/**
 * 剥掉注释再断言。**这一步是必须的**：这些文件的注释里就在讲"绝不用 innerHTML"、
 * "拿不到 token"——直接拿词去匹配，匹配到的是解释那句话的散文，不是代码。
 * （第一版就是这么写的，两条断言都被自己的注释打红。这个仓库里同类事故已经够多了。）
 *
 * 只剥块注释与**整行**的 `//`：行尾的 `//` 会误伤 `'http://...'` 这种字符串。
 */
function code(name: string): string {
  return read(name)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n')
}

test('面板要用的文件都在（少一个用户装上就缺）', () => {
  // 两张图是分开的：mascot.png 是球面（透明底，靠投影分离），
  // tray.png 是托盘图标（**烤了圆盘进去**）：托盘只有 16-24 像素、又在深色任务栏上，
  // 那点尺寸里没有投影可依赖，得靠底色把轮廓撑出来。
  // 两个 `.cjs` 是纯模块（`ball-position` 位置算术、`tray-menu` 托盘菜单）：`main.cjs` 会
  // `require` 它们，所以**少一个面板根本起不来**——这条正是为这种漏检存在的。
  for (const name of PANEL_FILES) {
    assert.ok(existsSync(join(PANEL, name)), `缺文件: resources/panel/${name}`)
  }
})

test('resources/panel 目录与清单对账 —— 新增文件忘了登记要红', () => {
  // 这张单子是手写的，所以它自己也得有人看着：目录里冒出一个没登记的文件，
  // 意味着"用户装上会不会缺东西"这个问题没人回答。
  const onDisk = readdirSync(PANEL).filter((f) => !f.startsWith('.'))
  const unlisted = onDisk.filter((f) => !PANEL_FILES.includes(f))
  assert.deepEqual(unlisted, [], `目录里有、清单里没有：${unlisted.join(', ')}（加进 PANEL_FILES）`)
  const ghost = PANEL_FILES.filter((f) => !onDisk.includes(f))
  assert.deepEqual(ghost, [], `清单里有、目录里没有：${ghost.join(', ')}`)
})

test('resources/ 在 npm 包的 files 白名单里（否则发布包里不会有面板）', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.ok(Array.isArray(pkg.files))
  assert.ok(pkg.files.some((f: string) => f === 'resources/' || f.startsWith('resources')),
    `files 里没有 resources/：${JSON.stringify(pkg.files)}`)
})

test('渲染进程**绝不用 innerHTML** —— 助手回复里会有用户自己的聊天内容', () => {
  // 这条是整份文件里最要紧的。用 innerHTML 就等于在那个窗口里执行回复里的内容，
  // 而窗口没有地址栏，用户看不出被导航走了。
  const renderer = code('renderer.js')
  assert.doesNotMatch(renderer, /innerHTML/, 'renderer.js 里出现了 innerHTML')
  assert.doesNotMatch(renderer, /outerHTML|insertAdjacentHTML|document\.write/)
  assert.match(renderer, /textContent/, '应该用 textContent 来放内容')
})

test('渲染进程不碰文件系统、不碰进程、不碰凭据', () => {
  const renderer = code('renderer.js')
  for (const forbidden of [/require\s*\(/, /child_process/, /\bfs\b/, /localStorage/, /token/i, /Bearer/]) {
    assert.doesNotMatch(renderer, forbidden, `renderer.js 里出现了 ${forbidden}`)
  }
})

test('preload 只暴露固定的几个方法，且**不含**通用的 on/send', () => {
  const preload = code('preload.cjs')
  const exposed = [...preload.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]).sort()
  // `repair` 是 2026-09-28 加的：守护进程每次启动换 token，还开着的窗口手里就成了死凭据
  // （球的脸图 401 → 变空白）。它**只让主进程重读端点文件并重载**，页面依旧拿不到 token ——
  // 所以加它不违反这条用例的本意，但**必须显式改这一行**，不能悄悄变宽。
  assert.deepEqual(exposed,
    ['dragEnd', 'dragMove', 'dragStart', 'info', 'onCursor', 'onMode', 'openQuickMenu',
      'quit', 'repair', 'setMode'])
  // 通用订阅才是危险的：通道名一旦由渲染进程决定，那层隔离就名存实亡
  assert.doesNotMatch(preload, /on\s*:\s*\(/, '不许暴露通用的 on(name, cb)')
  assert.doesNotMatch(preload, /send\s*:\s*\(/)
  assert.match(preload, /contextIsolation|contextBridge/, '必须走 contextBridge')
})

test('主进程不许把凭据放进命令行，也不许把 token 递给渲染进程', () => {
  const main = code('main.cjs')
  // 端口与 token 只允许来自"自己读端点文件"
  assert.match(main, /assistant_endpoint\.json/, '应当自己读端点文件')
  assert.match(main, /httpOnly:\s*true/, 'token 必须以 HttpOnly cookie 的形式交给页面')
  // 任何把 token 拼进 URL 或 argv 的写法都要挡
  assert.doesNotMatch(main, /\?t=\$\{|token=/, 'URL/argv 里不许出现 token')
  assert.doesNotMatch(main, /webPreferences[\s\S]{0,400}nodeIntegration:\s*true/, '不许开 nodeIntegration')
  assert.match(main, /contextIsolation:\s*true/)
  assert.match(main, /sandbox:\s*true/)
})

test('主进程拦住导航与新窗口：这个窗口没有地址栏', () => {
  const main = code('main.cjs')
  assert.match(main, /setWindowOpenHandler/)
  assert.match(main, /will-navigate/)
})

test('页面自己声明了 CSP 之外的收敛：无内联脚本、无外部资源', () => {
  const html = code('index.html')
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/, '不许有内联 script（CSP 也会挡，但别写）')
  assert.doesNotMatch(html, /https?:\/\//, '页面不许引外部资源')
  assert.match(html, /<script src="\/panel\/renderer\.js">/)
})

test('端点服务只认白名单里的那几个文件名（不是把目录挂出去）', async () => {
  const { readFileSync: rf } = await import('node:fs')
  const server = rf(join(ROOT, 'src', 'panel', 'server.ts'), 'utf8')
  assert.match(server, /const STATIC_FILES/, '静态文件必须是白名单常量')
  assert.match(server, /'\/panel\/renderer\.js'/)
  // 挂目录就要处理路径穿越；这里根本不需要那个能力，所以不该出现读 URL 路径再拼文件名的写法
  assert.doesNotMatch(server, /join\([^)]*url\.pathname/, '不许拿 URL 的路径去拼文件路径')
})

test('主进程：单实例锁、快捷键注册要检查返回值、关窗只是隐藏', () => {
  // 菜单的**内容**归 `test/panel-tray-menu.test.ts` 管（那边能真的调回调）。
  // 这条只管 main.cjs 自己的三件事，避免两处重复断言同一件事、其中一处还更弱。
  const main = code('main.cjs')
  assert.match(main, /requestSingleInstanceLock/, '没有单实例锁就会有两个球、两个托盘')
  assert.match(main, /globalShortcut\.register/, '全局快捷键')
  assert.match(main, /if \(!ok\)/, '快捷键注册失败是静默的（只返回 false），必须报出来')
  assert.match(main, /isQuitting/, '关窗要走 hide 而不是 quit：助手还在后台跑')
})

test('窗口尺寸切换要先解锁再改尺寸 —— Windows 上不可调整大小的窗口会忽略 setSize', () => {
  // 这条是真 bug 的回归测试：第一版先 setResizable(false) 再 setSize(76,76)，
  // 结果"收起"以后窗口停在对话窗的大小（实测 421x561），屏幕上就是一个巨大的球。
  const main = code('main.cjs')
  const fn = main.slice(main.indexOf('function setMode'), main.indexOf('function toggleVisible'))
  assert.ok(fn.length > 0, '应当能找到 setMode')
  const unlock = fn.indexOf('setResizable(true)')
  // 尺寸现在走 setContentBounds（用 setSize + setPosition 会互相打架，见那条断言）。
  // 球那一支：width: BALL_SIZE 的那次调用之后必须把窗口重新锁上。
  const shrink = fn.indexOf('width: BALL_SIZE')
  const lock = fn.lastIndexOf('setResizable(false)')
  assert.ok(unlock >= 0 && shrink >= 0 && lock >= 0, `三处都要在（unlock=${unlock} shrink=${shrink} lock=${lock}）`)
  assert.ok(unlock < shrink, '先解锁再改尺寸')
  assert.ok(shrink < lock, '改完尺寸最后才锁上')
})

test('展开之后窗口要自己走到前面来 —— 它不置顶，靠这个才看得见', () => {
  // 用户的原话："右键点击后不知道消息返回到哪里了"。右键那条路最容易撞上：球是置顶的、
  // 看得见，而原生菜单一关，焦点可能已经还给别的窗口了——候选就出在一个被压在后面的窗口里。
  const main = code('main.cjs')
  const fn = main.slice(main.indexOf('function setMode'), main.indexOf('function toggleVisible'))
  const chatBranch = fn.slice(fn.indexOf('if (chat)'), fn.indexOf('} else {'))
  assert.match(chatBranch, /win\.focus\(\)/, '展开那一支要把窗口叫到前面')
  assert.match(chatBranch, /win\.show\(\)/, '顺手保证它真的可见（hide 过之后 show 是必须的）')
})

test('拖动时尺寸只在开始时记一次 —— 每次读"当前尺寸"会让可缩放的窗口越拖越大', () => {
  // 这条是**量出来的**：同一个拖动（30 步、位移 30x24）在 `resizable: false` 下尺寸纹丝不动，
  // 在 `resizable: true`（对话形态就是）下**尺寸漂了 30x24——正好等于这次位移**。
  // 于是"在对话形态下拖球"会让窗口每拖一次大一圈，而窗口比"气泡 + 间距 + 球"宽出来的部分
  // 全变成气泡与球之间的空档（用户："挪动悬浮气泡时气泡和窗口之间的间距越来越远"）。
  const main = code('main.cjs')
  const move = main.slice(main.indexOf("ipcMain.handle('panel:dragMove'"),
                          main.indexOf("ipcMain.handle('panel:dragEnd'"))
  assert.ok(move.length > 0, '应当能找到 dragMove')
  assert.doesNotMatch(move, /getContentBounds\(\)/, '移动时不许再读"当前尺寸"——那是读-改-写')
  assert.match(move, /width: dragOrigin\.width/, '尺寸要用开始时记下的那个')
  assert.match(move, /height: dragOrigin\.height/)
  const start = main.slice(main.indexOf("ipcMain.handle('panel:dragStart'"),
                           main.indexOf("ipcMain.handle('panel:dragMove'"))
  assert.match(start, /width: from\.width/, 'dragStart 要把尺寸一起记下来')
  assert.match(start, /height: from\.height/)
})

test('ready-to-show 的监听要挂在 loadURL 之前 —— 它不会重放', () => {
  // 第二个真 bug 的回归测试：第一版在 `await loadURL` 之后才挂 `ready-to-show`，
  // 而那个事件在加载过程中就可能已经触发过、且不会重放，于是窗口永远不显示
  // （实测：76x76、无边框、置顶全都正常，只有 vis=False——光看几何看不出来）。
  const main = code('main.cjs')
  const listen = main.indexOf("once('ready-to-show'")
  const load = main.indexOf('await win.loadURL')
  assert.ok(listen >= 0 && load >= 0, '两处都要在')
  assert.ok(listen < load, 'ready-to-show 必须挂在 loadURL 之前')
})

test('调 CLI 必须用 `-e import()` 的写法 —— 直接把脚本路径当参数会被 commander 当成未知命令', () => {
  // 第三个真 bug 的回归测试。`spawn(electron, [cliEntry, 'assistant', 'stop'])` 配
  // `ELECTRON_RUN_AS_NODE=1` 会得到 `error: unknown command '…\cli.cjs'`：
  // Electron 的 Node 模式里 commander 不跳过 `process.argv[1]`。
  // 实测两种写法（前者报 unknown command、后者正常），解法记在 `bin/weflow-cli-electron.cjs` 的注释里。
  const main = code('main.cjs')
  assert.match(main, /'-e'/, '要用 -e 传一段脚本')
  assert.match(main, /import\(/, '脚本内容应当是 import(file:///…)')
  assert.match(main, /pathToFileURL/, '路径要过 pathToFileURL（本机的仓库目录是中文）')
  assert.match(main, /ELECTRON_RUN_AS_NODE/, '要electron 以 Node 模式跑')
  // 反向：不许再出现"把 cli.cjs 直接放进 argv"的写法
  assert.doesNotMatch(main, /\bspawn\(process\.execPath,\s*\[[^\]]*cli\.cjs/, '不许把脚本路径直接当参数')
})

test('main.cjs 该有的函数都在（一次过宽的文本替换把它们删掉过）', () => {
  // 这条是**为自己写的**：我用 Python 做块替换重构位置逻辑时，区间划宽了，
  // 把 `savePosition` 与 `readSavedPosition` 一起删掉了。症状是启动即
  // `UnhandledPromiseRejectionWarning: ReferenceError: readSavedPosition is not defined`、
  // 窗口根本不出现——而**静态断言当时一条都不红**（它们不检查函数是否存在）。
  // 所以这里把"这几个名字必须在"明写出来：删掉任何一个都会红。
  const main = code('main.cjs')
  for (const fn of ['spawnCli', 'defaultBallPosition', 'fitIntoWorkArea', 'clampToVisible',
                    'savePosition', 'readSavedPosition', 'flushPosition', 'schedulePositionSave']) {
    // 注意这里**不能**写成模板串里的 `\b`：那在 JS 里是退格符，不是正则的词边界，
    // 于是断言永远匹配不上（第一版就是被 heredoc 吃掉一层反斜杠弄成这样的）。
    assert.ok(new RegExp('function ' + fn + '\\b').test(main), `main.cjs 里少了 ${fn}()`)
  }
})

test('位置算术只有一份实现（在 ball-position.cjs 里），main.cjs 不自己再算一遍', () => {
  const main = code('main.cjs')
  assert.match(main, /require\('\.\/ball-position\.cjs'\)/, '要用那个纯模块')
  // main.cjs 只负责"问 Electron 要显示器"，不该自己出现夹取/默认位置的算术
  assert.doesNotMatch(main, /workArea\.width - BALL_SIZE/, '默认位置的算术不该在这儿重复')
  assert.doesNotMatch(main, /Math\.max\(area\.x/, '夹取的算术不该在这儿重复')
})

test('被捏一下换的那张脸：文件、白名单、CSS，以及**两张必须同尺寸**', () => {
  // 用户要的是"一捏它就露出舒服的表情"。表情画在图里，所以这是第二张 PNG——
  // 而**新增一张图不会有任何东西变红**（资源清单是手写列表，不是目录扫描），
  // 所以下面每一条都得自己钉住。
  assert.ok(existsSync(join(PANEL, 'mascot-happy.png')), '缺 mascot-happy.png')
  const server = readFileSync(join(ROOT, 'src', 'panel', 'server.ts'), 'utf8')
  assert.match(server, /'\/panel\/mascot-happy\.png': 'mascot-happy\.png'/,
    '白名单里要有它——漏了就只在按下的一瞬间闪成空图，而 PANEL_ASSET_MISSING 只写在响应体里，页面上看不见')
  const sheet = code('panel.css')
  assert.match(sheet, /body\.ball-happy #ball \.face \{\s*background-image: url\('\/panel\/mascot-happy\.png'\)/,
    '按下时要换成眯眼笑那张')
  // 换的是 background-image：两张尺寸不同、或对齐不同，脸就会在切换时跳一下
  const size = (name: string) => {
    const buf = readFileSync(join(PANEL, name))
    return [buf.readUInt32BE(16), buf.readUInt32BE(20)]
  }
  assert.deepEqual(size('mascot-happy.png'), size('mascot.png'), '两张球面图必须同尺寸')
})

test('三个真状态各有一张脸，而且"被捏"压得住它们', () => {
  // 面板本来就用 busy / offline / quota 三个类表示助手状态（光晕在用），这里只是各给一张脸，
  // **不新增状态机**。每加一张都要：CSS 指向它 + 静态白名单带着它（漏了那个状态一出现就闪空图）。
  //
  // **不写正则**：这个文件里的路径全是 `/panel/xxx.png`，正则里每层转义都在下一次编辑时会丢
  // （实测：`\(` 传到 JS 里变成 `(`，正则的括号没转义，于是"永不匹配"而不是报错）。
  // 改成定位到规则体再看里面有没有那个串——和上面几条同一个手法。
  const sheet = code('panel.css')
  const server = readFileSync(join(ROOT, 'src', 'panel', 'server.ts'), 'utf8')
  const ruleBody = (selector: string): string => {
    const at = sheet.indexOf(selector + ' {')
    assert.ok(at !== -1, `panel.css 里要有 ${selector}`)
    return sheet.slice(at, sheet.indexOf('}', at))
  }
  const FOR_STATE = [
    ['busy', 'mascot-thinking.png'],
    ['offline', 'mascot-sorry.png'],
    ['quota', 'mascot-tired.png'],
  ] as const
  for (const [state, file] of FOR_STATE) {
    assert.ok(ruleBody(`body.${state} #ball .face`).includes(`/panel/${file}`), `${state} 要有自己的脸`)
    assert.ok(server.includes(`'/panel/${file}': '${file}'`), `${file} 要在静态白名单里`)
  }
  // **顺序也是契约**：CSS 同特异性时后写的赢。`ball-happy` 必须排在三个状态**之后**——
  // 否则你捏球的时候要是助手正好在忙，看到的是"忙"那张脸，等于捏了个寂寞。
  const happyAt = sheet.indexOf('body.ball-happy #ball .face')
  assert.ok(happyAt > 0, '要有 ball-happy 那条')
  for (const [state] of FOR_STATE) {
    assert.ok(sheet.indexOf(`body.${state} #ball .face`) < happyAt,
      `${state} 的脸要写在 ball-happy 之前，否则捏球时被它盖掉`)
  }
})

test('捏一下的表情走一个入口，按下变脸、松手就收', () => {
  const renderer = code('renderer.js')
  assert.match(renderer, /^\s*function setBallFace\(/m, '要有集中入口（散着写迟早有一条分支忘了收，球会一直笑）')
  assert.match(renderer, /^\s+setBallFace\(true\)$/m, '按下时立刻变脸')
  // **松手立刻恢复**（用户试过第一版的 900ms 延迟，说像卡住了）。所以这里断言两件：
  // 松手那条路调的是 `setBallFace(false)`，而且**根本没有保留期这个概念**。
  assert.match(renderer, /^\s+setBallFace\(false\)$/m, '松手就恢复')
  assert.doesNotMatch(renderer, /HAPPY_HOLD_MS/, '不留延迟：松手后表情还挂着会像卡住')
  assert.match(renderer, /pointercancel/, '指针被系统抢走时不走 pointerup，得自己把脸收回来')
  const direct = renderer.match(/classList\.(?:add|remove|toggle)\([^)]*'ball-happy'/g) ?? []
  assert.equal(direct.length, 1, `ball-happy 只该在 setBallFace 里被增删，实际 ${direct.length} 处`)
})

test('眼珠跟着鼠标：通路接上了，且只在"有眼神"的那两张脸上叠虹膜', () => {
  // 数据通路：主进程采样（主进程没有鼠标事件，只能主动问）→ preload 收窄 → 渲染进程缓动。
  const main = code('main.cjs')
  assert.match(main, /screen\.getCursorScreenPoint\(\)/, '光标只有主进程问得到')
  assert.match(main, /webContents\.send\('panel:cursor'/, '要推给页面')
  // **坐标没变就别推**：鼠标不动还照推，等于给常驻窗口白加每分钟几百次 IPC
  assert.match(main, /lastCursor\.x === point\.x && lastCursor\.y === point\.y/,
    '坐标没变时应当直接 return')
  // 收起来的窗口别采样：没人看，没必要测
  assert.match(main, /win\.isVisible\(\)\) return/, '窗口不可见时不采样')

  const preload = code('preload.cjs')
  assert.match(preload, /ipcRenderer\.on\('panel:cursor'/, '通道名写死在 preload 里（不暴露通用 on）')

  const renderer = code('renderer.js')
  assert.match(renderer, /weflowPanel\.onCursor\(/, '页面订阅它')
  // 系统要求减少动效时眼珠不许动 —— 常驻小球不能对着系统设置跳舞
  assert.match(renderer, /cursorTarget && !prefersReducedMotion\(\)/, 'reduced-motion 下不追鼠标')

  // **眼睛画死在图上的那两张脸**（three states + 被捏）：叠一层虹膜就是两个瞳仁。
  const sheet = code('panel.css')
  const hides = sheet.slice(sheet.indexOf('body.busy #ball .iris'),
    sheet.indexOf('body.busy #ball .face'))
  for (const state of ['busy', 'offline', 'quota', 'ball-happy']) {
    assert.ok(hides.includes(`body.${state} #ball .iris`), `${state} 那张脸要把虹膜藏掉`)
  }
})

test('半隐那张脸：文件、白名单、CSS，以及切边那两条（去圆角 + 不许悬停放大）', () => {
  // 图是"身子藏在屏幕边后面、只把脑袋探出来"，**左边是一条笔直的切边**（内容贴画布 x=0）。
  // 下面两条规则漏掉任何一条，"被屏幕边挡住"这个错觉就没了，而且**别的测试全绿**：
  assert.ok(existsSync(join(PANEL, 'mascot-peek.png')), '缺 mascot-peek.png')
  // 尺寸从 PNG 的 IHDR 读（宽高各 4 字节大端），和上面那条测试同一个读法——
  // 不同尺寸的图贴上去会错位，而"文件在、白名单有、CSS 也指对了"全都不会红。
  const pngSize = (name: string) => {
    const buf = readFileSync(join(PANEL, name))
    return [buf.readUInt32BE(16), buf.readUInt32BE(20)]
  }
  assert.deepEqual(pngSize('mascot-peek.png'), pngSize('mascot.png'), '要和其他球面图同尺寸（否则贴上去错位）')
  const server = readFileSync(join(ROOT, 'src', 'panel', 'server.ts'), 'utf8')
  assert.ok(server.includes("'/panel/mascot-peek.png': 'mascot-peek.png'"), '要在静态白名单里')

  const sheet = code('panel.css')
  assert.match(sheet, /body\.ball-peek #ball \{ border-radius: 0; \}/,
    '必须去掉球的圆角 —— 圆角会把那条直切边剪成一段弧，一看就露馅')
  assert.match(sheet, /body\.ball-peek #ball \.face \{ background-image: url\('\/panel\/mascot-peek\.png'\)/,
    '半隐那张脸要接上')
  assert.match(sheet, /body\.ball-peek-right #ball \.face \{ transform: scaleX\(-1\)/,
    '贴右边用同一张图水平镜像，不另存一张素材')
  assert.match(sheet, /body\.ball-peek #ball:hover/,
    '半隐时不许悬停放大：scale(1.02) 会让切边离开屏幕边 1%（96px 上是 1px），那就是一条缝')
  assert.match(sheet, /body\.ball-peek #ball \.iris \{[^}]*display: none/,
    '这张脸的眼睛是画死的，虹膜层要藏掉（否则两个瞳仁）')

  // 通路：贴哪条边只有主进程知道（它管窗口位置），页面照着挂类
  const main = code('main.cjs')
  assert.match(main, /peek: hit\.edge/, '藏起来时要告诉页面贴的是哪条边')
  assert.match(main, /peek: null/, '出来时要收回这个状态')
  assert.match(code('preload.cjs'), /payload\.peek === 'left'/, 'preload 要把 peek 收窄后放行')
  assert.match(code('renderer.js'), /PEEK_CLASSES/, '页面要按主进程说的挂/摘半隐类')
})

test('球面用吉祥物图，托盘用合成好的带盘图标', () => {
  // 两处各存一张图标，改了球忘了托盘是迟早的事——这张图是用户自己的吉祥物，本来就该一致。
  const css = code('panel.css')
  // 球面自 2026-09-30 起是**两层**：底图（挖掉虹膜的吉祥物）+ 一层会动的虹膜。
  // **两层都要断言**：只断其中一层的话，另一层被误删时球会在那一刻闪成空图，
  // 而这条测试照样是绿的（白名单那条也只管"文件在不在"）。
  assert.match(css, /url\('\/panel\/mascot-base\.png'\)/, '球面底图是吉祥物（挖掉虹膜的版本）')
  assert.match(css, /url\('\/panel\/mascot-iris\.png'\)/, '球面上还有一层会动的虹膜')
  assert.match(css, /background-color:/, '要有兜底色：图取不到时不该是一块白')
  const main = code('main.cjs')
  assert.match(main, /nativeImage\.createFromPath/, '托盘图标从文件读')
  assert.match(main, /tray\.png/, '托盘用 tray.png（带圆盘那张）')
  assert.doesNotMatch(main, /createFromPath\(join\(__dirname, 'mascot\.png'\)\)\).*resize/,
    '托盘不该直接拿球面那张透明底的图去缩')
})

test('头像走静态白名单，且带了正确的 content-type', () => {
  const server = readFileSync(join(ROOT, 'src', 'panel', 'server.ts'), 'utf8')
  assert.match(server, /'\/panel\/mascot\.png': 'mascot\.png'/, '白名单里要有它')
  assert.match(server, /'\.png': 'image\/png'/, 'content-type 要对')
  // 还必须是白名单，不是"凡是 /panel/ 下的文件都发"
  assert.doesNotMatch(server, /readFileSync\(join\([^)]*fileName\)\)/, '不许按请求路径直接读文件')
})

test('页面里不再有 emoji 图标 —— 字形随字体变，跟球面材质放一起很跳', () => {
  const html = code('index.html')
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u, 'index.html 里不该再有 emoji')
})

test('球面源图要够清晰：球是 76 逻辑像素，源图按缩放留了余量', () => {
  // 144px 只能撑到 189% 显示缩放，本机 150% 已经贴着边；256px 撑到 337%。
  // 这条挡的是"顺手换回小图"——那在 1x 屏幕上完全看不出来，只在别人的 4K 上糊。
  const buf = readFileSync(join(PANEL, 'mascot.png'))
  // PNG 的 IHDR 在固定偏移：宽高各 4 字节大端
  assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG', '应当是 PNG')
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  assert.ok(width >= 256 && height >= 256, `源图只有 ${width}x${height}，球是 76 逻辑像素，至少要 256`)
  assert.ok(buf.length < 200 * 1024, `源图 ${Math.round(buf.length / 1024)}KB 偏大`)
})

test('对话窗有开头，不是一片空白', () => {
  const renderer = code('renderer.js')
  // 断言**调用**而不是标识符：`renderEmptyState` 这个名字在定义处就存在，
  // 只匹配名字的话，把调用删掉断言照样绿——那是「测了个寂寞」。
  assert.match(renderer, /^renderEmptyState\(\)$/m, '要有空状态，而且要真的被调用')
  assert.match(renderer, /EXAMPLES/, '要给可点的例子')
  // 例子必须是**可点的**，否则只是换了种方式不说话
  assert.match(renderer, /\.chip|className = 'chip'/, '例子要做成按钮')
  // 而且仍然守 textContent 那条线（上面那条测试管 innerHTML，这里管新增代码没绕开）
  const html = code('index.html')
  assert.doesNotMatch(html, /empty-title|class="empty"/, '开头是脚本生成的，不该写死在 HTML 里')
})

test('吉祥物是从仓库根那张原图派生的：按内容包围盒裁过，不是原图直接塞进来', () => {
  // 根目录的 `weflow-cli图标.png` 是 1024x1024、1.37MB，而**内容只占 600x689**——
  // 四周全是留白（直接用会在球里显得很小）。所以面板这张是按 alpha 包围盒裁过、缩到 256 的派生件。
  // 这条挡的是"有人图省事把原图拷进来"：那样球上的吉祥物会缩成一小团，而 1x 屏幕上不容易看出是裁切问题。
  const buf = readFileSync(join(PANEL, 'mascot.png'))
  const width = buf.readUInt32BE(16)
  assert.equal(width, 256, '派生件固定 256，够撑到 337% 显示缩放')
  assert.ok(buf.length < 120 * 1024, `派生件 ${Math.round(buf.length / 1024)}KB，别把 1.37MB 的原图塞进来`)
})

test('球是**透明底**、且不带投影 —— 这两件事要一起改，不能只改一件', () => {
  // 历史：这里曾经断言"底色必须不透明"，理由是"透明版在深色壁纸上会糊"。
  // **那个结论是我读错了一张小对照图**（猫被画得太小，低对比被我读成了糊掉）。
  // 按真实尺寸（76 逻辑像素、3 倍放大）逐张看浅/中/深三种底之后：透明版三种底都读得清。
  // 用户看过之后选了透明，所以现在断言的是这个方向。
  //
  // **2026-09-29 又改了一次**：那条"有跟着轮廓走的投影"被去掉了。用户看到猫轮廓外一圈
  // 灰黑影，读成了"背景没完全透明"，要加一层抠图 —— 而实测图是干净的（四角 `(0,0,0,0)`、
  // 实心区 alpha 253/255、低 alpha 像素只有 674 个且都贴着实心区 4-8 像素，是描边锯齿），
  // 灰黑影来自 `drop-shadow`，不是图。所以这里的断言跟着翻过来：**不许有投影**。
  // 代价记在 `panel.css` 那一行：深色猫在某些壁纸上的分离感会弱一点，而那次"三种底都读得清"
  // 测的是透明底、不是没有投影 —— 这条是新的、还没验过的视觉变化。
  //
  // 不变的是**不许留下半个状态**：只把底色改透明、留着原来那圈 inset 圆环，就会画出一个
  // **悬空的圆圈**。所以"没有实心底、没有圆环"这两条继续钉着。
  const css = code('panel.css')
  const block = css.slice(css.indexOf('#ball {'), css.indexOf('#ball:active'))
  assert.match(block, /background-color:\s*transparent/, '球是透明底')
  assert.doesNotMatch(block, /drop-shadow/, '不许有投影：它会被读成"背景没透明"')
  assert.doesNotMatch(block, /inset 0 0 0 1px/, '不许留着圆环（没有底时它是个悬空的圈）')
  assert.doesNotMatch(block, /background-color:\s*#/, '不许有实心底色')
  assert.match(block, /url\('\/panel\/mascot-base\.png'\)/, '图还是吉祥物（底图那层）')
})

// 托盘图标的**像素**断言（盘到底在不在、角是不是透的）在 `test/panel-tray-pixels.test.ts`，
// 那边解了一次 PNG 才敢说"盘在"。这里不再重复断言尺寸与体积——同一件事两处断言，
// 其中一处总会更弱，而更弱的那条会让人以为已经被保住了。

test('球：背后什么都没有 —— 光晕那一层已整层去掉', () => {
  // 三代历史，都记着，免得再来第四次：
  // - 最早这层**一直**亮着（用户当初要的"会变动的背景"）；
  // - 2026-09-26 缩成"只在有状态时画"，理由是"球背后永远有一圈彩色圆盘，'这张图是透明的'
  //   根本看不出来"；
  // - 2026-09-29 用户**又提了一次一模一样的话**（"思考的时候背景不是透明的"）——剩下的是
  //   "忙"时那一圈。同一个意见提两次，说明要的不是"少画一点"，是**不要**。于是整层删掉。
  //
  // 这条盯的是**删干净**：元素、三条状态规则、驱动它的 `--hue`/`drift`/`breathe` 一个不留。
  // 半删（比如留着 `@property --hue` 或那条 `radial-gradient`）是这次改动最容易留下的
  // 状态，所以按"连驱动也一起没"来判，而不是只搜 `glow` 这个词。
  const html = code('index.html')
  assert.doesNotMatch(html, /class="glow"/, '那层元素已经拿掉')
  assert.match(html, /class="face"/, '吉祥物那层还在')

  const css = code('panel.css')
  assert.doesNotMatch(css, /\.glow\b/, '不许再有 glow 的规则')
  assert.doesNotMatch(css, /radial-gradient/, '那圈软边光晕的渐变也要去掉')
  assert.doesNotMatch(css, /@property --hue/, '驱动色相的 @property 一并去掉')
  assert.doesNotMatch(css, /@keyframes drift/, '色相动画一并去掉')
  assert.doesNotMatch(css, /@keyframes breathe/, '呼吸动画一并去掉')

  // **状态灯没有因此变哑**：四个状态各有一张脸，那才是主信号 —— 这条由上面那条
  // `FOR_STATE` 用例盯着（它按"状态所在的规则"判，不全文搜状态名）。
  const face = css.slice(css.indexOf('#ball .face'), css.indexOf('body.ball-happy'))
  // 空闲态的脸是 `mascot-base.png`（挖掉虹膜的底图）——`mascot.png` 那张眼球画死在图上，
  // 叠一层会动的虹膜就会看到两个瞳仁，所以它退居"其它表情的生图底稿"，不再直接上球。
  assert.match(face, /mascot-base\.png/, '空闲态：吉祥物底图')
})

test('"减少动态效果"要照办 —— 常驻小球不能对着系统设置跳舞', () => {
  const css = code('panel.css')
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(block.slice(0, 240), /animation:\s*none/, '那一段里要真的停掉动画')
})

test('球的交互反馈：悬停放大、按下压扁、松手回弹 —— reduced-motion 下全部停掉', () => {
  // 用户要的是"点一下有反应"。按下压扁本来就有，但只有 5%（`scale(.95)`）且过渡是 ease，
  // 松手是"嗖"地回去，不是弹回去；悬停则只改阴影和亮度，球本身不动。这次三样都做强。
  //
  // **取规则体，不在整个样式表里搜串。** 这个仓库在同一个位置吃过亏：`body.quota #ball .glow`
  // 那条断言搜的是全表，而另有一条规则里也写着同样的串，于是"把 quota 从渐变选择器里删掉"
  // 依然能过。所以这里按选择器定位到规则，再断言规则体。
  const sheet = code('panel.css')
  const rule = (selector: string): string => {
    const at = sheet.indexOf('\n' + selector + ' {')
    assert.ok(at !== -1, `panel.css 里要有一条顶格的 ${selector} 规则`)
    const end = sheet.indexOf('}', at)
    assert.ok(end !== -1, `${selector} 那条没有收尾`)
    return sheet.slice(at, end)
  }
  // 放大**只能是 1.02**：这个数字和 `mascot.png` 出图时留的 2% 余量是配对的两半——
  // 实测 1.02 倍时圆外只剩 1 个像素，1.03 倍就有 10 个。谁单独改一边，球悬停时就会被
  // 窗口边削掉一圈（而且不报错）。
  assert.match(rule('#ball:hover'), /transform:\s*scale\(1\.02\)/, '悬停要真的放大，不只是变亮')
  assert.match(rule('#ball:active'), /transform:\s*scale\(\.92\)/, '按下要压扁得看得出来')
  assert.match(rule('#ball'), /transition:[^;]*cubic-bezier/, '过渡要带回弹曲线，否则松手是"回去"不是"弹回去"')
  // reduced-motion 要停的是**形变**，不只是关键帧动画：只关 transition 的话，悬停/按下会
  // 瞬间跳到另一个形状，那看起来更像故障。
  const reduce = sheet.slice(sheet.indexOf('@media (prefers-reduced-motion: reduce)'))
  const block = reduce.slice(0, reduce.indexOf('\n' + '}'))
  assert.match(block, /#ball:hover,\s#ball:active\s{ *transform:\s*none/,
    'reduced-motion 下悬停/按下的形变也要停')
})

test('状态类只在一处改 —— 散着写迟早有一条分支忘了摘掉 busy', () => {
  // 忘了摘的后果是球一直亮着"我在忙"，那比不显示更糟。
  const renderer = code('renderer.js')
  assert.match(renderer, /^function setBallState/m, '要有集中入口')
  assert.match(renderer, /^  setBallState\('busy'\)$/m, '干活时要挂上')
  assert.match(renderer, /^    setBallState\(null\)$/m, '结束时（含出错）要摘掉')
  assert.match(renderer, /^\s+setBallState\('offline'\)/m)
  // 反向：**这三个状态类只许在 setBallState 里被 classList 碰**。
  // 别处直接 classList.add('busy') 的话，"集中一处"就名存实亡了。
  const direct = renderer.match(/classList\.(?:add|remove)\([^)]*'(?:busy|offline|quota)'/g) ?? []
  assert.equal(direct.length, 1, `这三个类只该在 setBallState 里被直接增删，实际 ${direct.length} 处`)
})

test('球形态下不许出现滚动条 —— busy 的 scale(1.08) 会溢出 76x76 的窗口', () => {
  // 这条是真看到的：截图里右侧冒出了上下箭头。76x76 的窗口里长出滚动条极其显眼。
  const css = code('panel.css')
  assert.match(css, /body\.mode-ball \{[^}]*overflow: hidden/, '球形态要 overflow: hidden')
})

test('拖动必须用 setContentBounds —— setPosition/setBounds 会把这个窗口越拖越大', () => {
  // 实测出来的：无边框 + 透明 + resizable:false 这种窗口上，Electron 的
  // `setPosition`/`setBounds` 动的是**外框**，每调用一次就把窗口撑大一点点——
  // 连续拖 20 次后 76x76 变成 97x92，而且是**无界**的（一直在长）。
  // 隔离验证：完全不碰鼠标、只调 panel:dragMove 也能复现，所以跟鼠标无关。
  // 换成 `setContentBounds`（客户区）之后，20 次移动尺寸纹丝不动。
  const main = code('main.cjs')
  assert.match(main, /win\.setContentBounds\(/, '拖拽要用 setContentBounds')
  assert.match(main, /win\.getContentBounds\(\)/, '取当前位置也要用客户区坐标，两边一致')
  assert.doesNotMatch(main, /win\.setPosition\(/, '不许用 setPosition（会漂）')
  assert.doesNotMatch(main, /win\.setBounds\(/, '不许用 setBounds（同样漂）')
})

test('球要能点开 —— 不许在球上用 -webkit-app-region: drag', () => {
  // 这就是"点这个图标没反应"的根因：Windows 上拖拽区会**吞掉鼠标事件**，
  // 页面根本收不到 click。我用 CDP 调 element.click() 验过它"能点开"——
  // 那绕过了真实输入，于是把一个点不动的球报成了正常。拖拽改成自己实现（见 renderer.js）。
  const css = code('panel.css')
  const ballBlock = css.slice(css.indexOf('#ball {'), css.indexOf('#ball > span'))
  assert.doesNotMatch(ballBlock, /-webkit-app-region:\s*drag/, '球上不许有拖拽区')
  const renderer = code('renderer.js')
  assert.match(renderer, /pointerdown/, '拖拽要自己实现')
  assert.match(renderer, /DRAG_THRESHOLD_PX/, '要能区分"点一下"和"按住拖"')
  assert.match(renderer, /dragStart|dragMove/, '要走那两个 IPC')
})

test('球的尺寸只有一份（CSS 里那份要和 ball-position.cjs 的值相等）', () => {
  // CSS 拿不到 JS 的值，所以 `--ball-size` 必然是第二份拷贝。这家仓库对这种重复的手法
  // 是"留两份 + 一条断言它们相等"（同 `TOPIC_ORDER` 那几处），而不是不管它——改一处忘另一处
  // 的话，球会是 76 而 CSS 里是别的数，只在别人的屏幕上看得出来。
  const css = code('panel.css')
  const matched = css.match(/--ball-size:\s*(\d+)px/)
  assert.ok(matched, 'panel.css 里要有 --ball-size')
  const source = read('ball-position.cjs')
  const declared = source.match(/BALL_SIZE\s*=\s*(\d+)/)
  assert.ok(declared, 'ball-position.cjs 里要有 BALL_SIZE')
  assert.equal(matched![1], declared![1], 'CSS 的 --ball-size 与 ball-position.cjs 的 BALL_SIZE 必须相等')
  // 而且球真的用它：写死 76px 的话上面这条就白搭了
  const ballBlock = css.slice(css.indexOf('#ball {'), css.indexOf('#ball > span'))
  assert.match(ballBlock, /width:\s*var\(--ball-size\)/)
})

test('气泡的尺寸与空隙也只有一份（CSS 与 ball-position.cjs 必须一致）', () => {
  // 这一对更要命：JS 那边用 BUBBLE_SIZE/BUBBLE_GAP 算**窗口矩形**，CSS 这边用同一组数
  // 排版气泡。两边不一致的话，气泡不是露出一条边、就是被窗口裁掉一角，而窗口的落点还是"对"的。
  const css = code('panel.css')
  const source = read('ball-position.cjs')
  const jsWidth = source.match(/BUBBLE_SIZE\s*=\s*\{\s*width:\s*(\d+)/)
  const jsHeight = source.match(/height:\s*(\d+)\s*\}/)
  const jsGap = source.match(/BUBBLE_GAP\s*=\s*(\d+)/)
  assert.ok(jsWidth && jsHeight && jsGap, 'ball-position.cjs 里要有 BUBBLE_SIZE 与 BUBBLE_GAP')
  assert.equal(css.match(/--bubble-width:\s*(\d+)px/)![1], jsWidth![1], '--bubble-width')
  assert.equal(css.match(/--bubble-height:\s*(\d+)px/)![1], jsHeight![1], '--bubble-height')
  assert.equal(css.match(/--bubble-gap:\s*(\d+)px/)![1], jsGap![1], '--bubble-gap')
  // 而且气泡真的用它们排版，不是写了一组没人用的变量
  const bubble = css.slice(css.indexOf('#bubble {'), css.indexOf('#tail {'))
  assert.match(bubble, /width:\s*var\(--bubble-width\)/)
  assert.match(bubble, /height:\s*var\(--bubble-height\)/)
})

test('展开只改一次窗口大小，动效全在 CSS 那边（透明窗口每 resize 一次就闪一次）', () => {
  // 用户实测："点击的话，他还要闪好多才弹出对话框"。根因是原来逐帧补间窗口几何——
  // 透明窗口每 resize 一次 DWM 就要重新合成一次，一秒钟改七八次就是七八次闪。
  const main = code('main.cjs')
  const setMode = main.slice(main.indexOf('function setMode'), main.indexOf('function toggleVisible'))
  assert.ok(setMode.length > 0, '应当能找到 setMode')
  const sets = setMode.match(/setContentBounds\(/g) ?? []
  assert.equal(sets.length, 2, `两条路径各一次：展开一次、收起一次（实际 ${sets.length} 处）`)
  assert.doesNotMatch(main, /panel-anim/, '逐帧补间那个模块不该再用了')
  // 球所在的角是"球不动"的全部：窗口改大小时那个角没动，球就没动
  assert.match(setMode, /ballAnchor = \{ side: layout\.side, anchorY: layout\.anchorY \}/, '展开时记下球的角')
  assert.match(setMode, /ballRectInWindow\(win\.getContentBounds\(\), ballAnchor, BALL_SIZE\)/,
    '收起时从窗口反推球的落点（不能拿窗口左上角当落点）')
  // 收起分两步：先让页面把气泡淡掉，再缩窗口，缩完才通知页面摘掉
  assert.match(setMode, /send\('panel:mode', \{ mode: 'ball', fadeMs \}\)/)
  assert.match(setMode, /setTimeout\(shrink, Math\.max\(fadeMs, 16\)\)/,
    '至少等一帧：页面前脚摘掉气泡、窗口后脚才缩，反过来会闪出一条边')
})

test('展开/收起的淡入淡出在气泡上，且"减少动态效果"真的把它们停掉', () => {
  const css = code('panel.css')
  assert.match(css, /@keyframes bubble-in/)
  assert.match(css, /@keyframes bubble-out/)
  assert.match(css, /body\.mode-chat #bubble \{[^}]*animation: bubble-in/)
  assert.match(css, /body\.mode-chat\.closing #bubble \{ animation: bubble-out/)
  // 球形态下气泡整个不显示（对话那几条藏在它里面，所以一条规则就够）
  assert.match(css, /body\.mode-ball #bubble \{ display: none; \}/)
  // 而这一段必须真的停掉它们（窗口那半在 JS 里，由 renderer 读媒体查询后传 animate:false）
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(block, /body\.mode-chat #bubble \{ animation: none; \}/,
    '气泡淡入要能在减少动态效果下停掉')
  assert.match(block, /body\.mode-chat\.closing #bubble \{ animation: none; opacity: 0; \}/)
  assert.match(code('renderer.js'), /prefers-reduced-motion/, 'renderer 要读那个媒体查询')
})
