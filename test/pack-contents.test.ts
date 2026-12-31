/**
 * npm 包**该有的东西在不在**。
 *
 * CI 的 `release-consistency` 只查"不该有的"（`output/`、`models/`、密钥、`.db`），
 * `test/panel-packaging.test.ts` 的头注释把这件事写成了"只查不该有的东西，不查该有的东西"。
 * 这一条补的就是那半 —— 它防的故障 2026-10-11 在**真实发布物**上量到了：
 * registry 上 `weflow-cli@1.9.0` 的 501 个文件里没有 `scripts/data/wechat_emoji.json`，
 * 而 `scripts/wechat_emoji.py` 读它、读失败被 `except OSError` 吞成 `_FACES = {}`。
 * 后果是 npm 装出来的用户，HTML 导出里 37 个中文表情码（`[乒乓]` `[冷汗]` `[开红包]`…）
 * 连同 67 个英文别名一起**原样显示成文本**，而 git clone 的用户看到的是表情 ——
 * 两边都不报错。根因是白名单只匹配 `scripts/` 下的 `.py`（一条 `**` 通配的 glob）——
 * `scripts/data/` 整个不在里面。
 *
 * 判据取自**真实产物**：`npm pack --dry-run --json`（干跑，不落 .tgz）。
 * 不去复刻 npm 的 glob 语义 —— 那种复刻一旦和 npm 不一致，测试就变成自说自话。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = process.cwd()

function run(command: string, args: string[]): string {
  // Windows 上的 `npm` 是 `.cmd` 包装：Node 20 起不经解释器起不来。`shell: true` 能跑，
  // 但每条子进程都会带一条 DEP0190 警告（参数只拼接、不转义）。这里显式走 `cmd /c`：
  // 参数仍是数组，由 CreateProcess 负责转义，安全边界与 `shell: true` 相同，但没有那条噪声。
  // `git` 是 `.exe`，不需要绕。
  const [file, argv] = process.platform === 'win32' && command === 'npm'
    ? ['cmd', ['/c', command, ...args]]
    : [command, args]
  const result = spawnSync(file, argv, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  assert.equal(result.status, 0, `${command} 失败：${result.stderr || result.stdout}`)
  return result.stdout
}

let cached: Set<string> | null = null

/** 干跑出来的包内路径。只跑一次（约 2 秒），两条测试共用。 */
function packedPaths(): Set<string> {
  if (!cached) {
    const parsed = JSON.parse(run('npm', ['pack', '--dry-run', '--json'])) as Array<{ files: Array<{ path: string }> }>
    cached = new Set(parsed[0].files.map(file => file.path))
  }
  return cached
}

test('scripts/ 下每个跟踪文件都进包（.ts/.mjs 开发入口除外）', () => {
  const packed = packedPaths()
  const tracked = run('git', ['-c', 'core.quotePath=false', 'ls-files', '-z', '--', 'scripts'])
    .split('\0').filter(Boolean)
  // 先挡住"扫到 0 个文件"这种**假绿**：路径写错、或 git 换了输出形状时，
  // 下面那条 deepEqual 会因为"没有缺的"而通过 —— 绿色，但什么都没看。
  assert.ok(tracked.length > 20, `只列出 ${tracked.length} 个 scripts/ 文件，扫描范围不对`)
  // `.ts` 不进包是结构性的：它们由 `tsx` 跑（`npm run eval:assistant` 等），而 tsx 是
  // devDependency —— 装好的包里根本没有让它们跑起来的前提，所以它们不需要进包。
  // `.ts` 不进包是结构性的：它们由 `tsx` 跑（`npm run eval:assistant` 等），而 tsx 是 devDependency
  // ⇒ 装好的包里没有让它们跑起来的前提。
  // `.mjs` 是另一类：`scripts/graph3d_check.mjs` 是**验证工具**（要一个装好 GPU 浏览器、且已经
  // 生成过页面的环境才用得上），不是用户会用到的东西 —— 不进包是有意的，不是漏了。
  const missing = tracked.filter(file => !packed.has(file)
    && !file.endsWith('.ts') && !file.endsWith('.mjs'))
  assert.deepEqual(missing, [], `scripts/ 下有跟踪文件没进包，装出来就缺它：${missing.join('、')}`)
})

test('dist/ 里不许有源码已经不存在的陈旧编译产物', () => {
  // `tsc` **从不清理**：删掉或改名的源文件会在 `dist/` 里留下 `.js` / `.d.ts` / `.map`，而 `dist/`
  // 是打包白名单里的一项 ⇒ 它们会被原样发出去。2026-10-11 在这里审计出 4 个
  // （`dist/src/utils/wechatEmoji.*`，而 `src/` 里一个月前就没有这个源了）—— 眼下只是死重量，
  // 但这正是"老实现被改名后继续发布"的形状：同一个模块路径上留着两份实现，谁也不报错。
  const distDir = join(ROOT, 'dist')
  const walk = (dir: string, prefix: string): string[] =>
    readdirSync(dir).flatMap(name => {
      const full = join(dir, name)
      return statSync(full).isDirectory() ? walk(full, `${prefix}${name}/`) : [`${prefix}${name}`]
    })
  const files = walk(distDir, '')
  const js = files.filter(file => file.endsWith('.js'))
  // 反空扫：没构建时"没有陈旧产物"是句空话（这份清单本来就是 `npm run build` 之后才有意义）
  assert.ok(js.length > 30, `dist/ 里只有 ${js.length} 个 .js —— 先跑 \`npm run build\``)
  const stale = files.filter(file => {
    const base = file.replace(/\.d\.ts\.map$|\.js\.map$|\.d\.ts$|\.js$/, '')
    if (base === file) return false
    return !['.ts', '.mjs', '.js'].some(ext => existsSync(join(ROOT, base + ext)))
  })
  assert.deepEqual(stale, [],
    `dist/ 里有源码已经不存在的编译产物（改名/删除后忘了清 dist）：${stale.join('、')}`)
})

test('README 引用的本地图片都进包', () => {
  const packed = packedPaths()
  // 也扫 `<source srcset>` 与指向图片的 `<a href>`：README 头图用 `<picture>` 按深浅色切换，
  // 只扫 `![]()` 与 `<img src>` 会漏掉 hero-dark.png（WP3 实测踩到）。
  const imageRef = /!\[[^\]]*\]\(([^)]+)\)|<img[^>]*?src=["']([^"']+)["']|<source[^>]*?srcset=["']([^"']+)["']|<a[^>]*?href=["']([^"']+\.(?:png|jpe?g|gif|webp|svg))["']/gi
  const broken: string[] = []
  let found = 0
  for (const name of ['README.md', 'README.en.md']) {
    // 行内代码与围栏代码块里的 `<img src=…>` 是**举例**，不是引用（CHANGELOG 里就有一处
    // 在描述微信自己的标记），先把它们摘掉再扫。
    const text = readFileSync(join(ROOT, name), 'utf8')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`[^`\n]*`/g, '')
    for (const match of text.matchAll(imageRef)) {
      const target = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').split(' ')[0].trim()
      if (!target || /^(https?:|data:|#|\/\/)/.test(target)) continue
      found += 1
      const local = target.split('#')[0].replace(/^\.?\//, '')
      if (!packed.has(local)) broken.push(`${name} -> ${target}`)
    }
  }
  // 同样先挡假绿：正则或文件名一旦对不上，`broken` 会是空，而"没有坏的"看着像通过。
  assert.ok(found > 0, '两份 README 里的本地图片一个都没扫到，判据本身坏了')
  assert.deepEqual(broken, [], `README 引用的图片不在包里，npm 页面上是裂图：${broken.join('、')}`)
})

test('运行期必需资产在包里；源码、WCDB 原生库与源码映射不在（WP3 瘦身）', () => {
  const packed = packedPaths()
  // 正向：这些缺一个都会让安装后的用户报错或功能残废（不是"看着整洁"的断言）
  const required = [
    'cli.cjs',
    'mcp-entry.mjs',
    'dist/bin/weflow-cli.js',
    'dist/mcp-server/index.js',
    'scripts/data/wechat_emoji.json',
    'scripts/data/annual_report_rich.html',
    'resources/panel/index.html',
    'resources/panel/mascot.png',
    'resources/js/graph3d/three.min.js',
    'resources/js/marked.min.js',
    'resources/wechat-emoji/666.png',
    'resources/key/win32/x64/wx_key.dll',
    'docs/llms.txt',
    'skills/weflow-cli/SKILL.md',
    'server.json',
    'requirements-lock-win.txt',
    'requirements-lock-linux.txt',
    'requirements-lock-macos.txt',
  ]
  const missing = required.filter(file => !packed.has(file))
  assert.deepEqual(missing, [], `这些运行期必需资产不在 npm 包里：${missing.join('、')}`)

  // 反向：原始源码（dist 已编译）、WCDB 原生库（拆到 weflow-cli-wcdb-win32-x64）、
  // dist 的 .d.ts/.map 不应再进主包 —— 它们只增重，不被运行时加载。
  const forbiddenPrefixes = ['src/', 'bin/', 'mcp-server/', 'resources/wcdb/']
  const leaked = [...packed].filter(file => forbiddenPrefixes.some(prefix => file.startsWith(prefix)))
  assert.deepEqual(leaked, [], `这些不该进主包：${leaked.slice(0, 10).join('、')}`)
  const distExtras = [...packed].filter(file => file.startsWith('dist/') && /\.(?:map|d\.ts)$/.test(file))
  assert.deepEqual(distExtras, [], `dist/ 下不该带源码映射或类型声明：${distExtras.slice(0, 6).join('、')}`)
  // 源码映射扫空时也不能是"pack 清单为空"的假绿
  assert.ok([...packed].filter(file => file.startsWith('dist/') && file.endsWith('.js')).length > 30,
    'dist/ 的 .js 数量异常少，pack 清单可能没读到')
})

test('WCDB 原生库拆到可选平台包：主包不声明宽泛 resources/，子包版本与主包一致', () => {
  const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as any
  const sub = JSON.parse(readFileSync(join(ROOT, 'packages', 'wcdb-win32-x64', 'package.json'), 'utf8')) as any
  assert.equal(sub.name, 'weflow-cli-wcdb-win32-x64')
  assert.equal(sub.version, root.version, '平台包版本必须与主包同步')
  assert.deepEqual(sub.os, ['win32'])
  assert.deepEqual(sub.cpu, ['x64'])
  assert.ok(sub.files.includes('resources/wcdb/**'), '平台包 files 应包含 resources/wcdb/**')
  assert.equal(root.optionalDependencies?.['weflow-cli-wcdb-win32-x64'], root.version,
    '主包 optionalDependencies 应声明平台包并钉到同版本')
  // 不用 npm workspaces：workspace 链接会让 Linux/macOS 的 `npm ci` 直接在可选依赖上报
  // EBADPLATFORM（可选依赖本该"平台不符就跳过"）。平台包从 registry 装（Windows 才会装）。
  assert.equal(root.workspaces, undefined, '主包不应声明 workspaces：会让非 Windows 的 npm ci 失败')
  assert.ok(!root.files.some((f: string) => f === 'resources/' || f.startsWith('resources/wcdb')),
    '主包 files 不应再整体包含 resources/ 或 resources/wcdb')
  for (const dll of ['WCDB.dll', 'wcdb_api.dll', 'SDL2.dll', 'msvcp140.dll', 'vcruntime140.dll']) {
    const p = join(ROOT, 'packages', 'wcdb-win32-x64', 'resources', 'wcdb', 'win32', 'x64', dll)
    assert.ok(existsSync(p), `平台包缺 ${dll}`)
  }
  assert.ok(!existsSync(join(ROOT, 'resources', 'wcdb')), '主包目录里不应再保留 resources/wcdb')
})
