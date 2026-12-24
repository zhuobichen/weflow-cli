/**
 * 「可粘贴的诊断块」：结论要说人话、脱敏要真的脱、缺什么就指什么。
 *
 * 这几条都得钉住，因为它们失效时**看着都正常**：
 *  - 结论退化成"没发现明显问题"→ 用户拿着报告还是不知道错哪（同 issue #3/#9/#10 的老路）；
 *  - 脱敏漏一条 → 用户名/ wxid / 密钥被贴进公开 issue（AGENTS.md 明令禁止）；
 *  - 把"缺 sqlcipher3"报成"Python 不可用" → 用户去重装 Python，问题不变。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { diagnose, initAdvice, nextSteps, redactForReport, renderDiagnosticReport, sqlcipherInstallHint,
         type DiagnosticInput } from '../src/services/diagnosticReport.js'

const BASE: DiagnosticInput = {
  cliVersion: '9.9.9',
  generatedAt: '2026-10-19 00:00:00 +08:00',
  platform: 'win32',
  arch: 'x64',
  nodeVersion: '24.11.1',
  python: { command: 'C:/Users/Example/Documents/python.exe', available: true, version: 'Python 3.11.9' },
  dependencies: {
    required: { sqlcipher3: true, html2text: true, zstandard: true, cryptography: true },
    optional: { scrapling: true },
  },
  configuration: {
    initialized: true,
    messageDatabase: true,
    momentsDatabase: true,
    favoritesDatabase: true,
    favoritesReady: true,
  },
  keys: { messageKeyConfigured: true, passphraseConfigured: true },
  wechatClient: {
    running: true,
    version: '4.1.15.53',
    dataDirMatchesConfig: true,
    dataDirs: ['C:/Users/Example/Documents/xwechat_files'],
    unusableVersionDirs: [],
  },
}

const withPatch = (patch: Partial<DiagnosticInput>): DiagnosticInput => ({ ...BASE, ...patch })

test('一切正常时也要说清"这不是保证能用"', () => {
  const findings = diagnose(BASE)
  assert.equal(findings.length, 1)
  assert.match(findings[0].title, /没发现明显问题/)
  assert.match(findings[0].hint, /不是"保证能用"/)
})

test('Python 不可用 → 指向商店占位程序那条，而不是 sqlcipher3', () => {
  const findings = diagnose(withPatch({
    python: { command: 'python', available: false, version: '' },
    dependencies: { required: { ...BASE.dependencies.required, sqlcipher3: false } },
  }))
  const blocker = findings[0]
  assert.equal(blocker.level, 'blocker')
  assert.match(blocker.title, /Python 不可用/)
  assert.match(blocker.hint, /商店/)
  // Python 都没有时不该再让用户去 pip install sqlcipher3（那是第二步）
  assert.ok(!findings.some(f => /缺少 sqlcipher3/.test(f.title)))
})

test('Python 在、sqlcipher3 缺 → 只报 sqlcipher3', () => {
  const findings = diagnose(withPatch({
    dependencies: { required: { ...BASE.dependencies.required, sqlcipher3: false } },
  }))
  assert.equal(findings[0].level, 'blocker')
  assert.match(findings[0].title, /sqlcipher3/)
  assert.match(findings[0].hint, /pip install sqlcipher3/)
})

test('没密钥是一条 blocker，并且给出 forget-keys 的下一步', () => {
  const findings = diagnose(withPatch({ keys: { messageKeyConfigured: false, passphraseConfigured: false } }))
  const keyFinding = findings.find(f => /没有任何数据库密钥/.test(f.title))
  assert.ok(keyFinding, JSON.stringify(findings))
  assert.equal(keyFinding!.level, 'blocker')
  assert.match(keyFinding!.hint, /forget-keys/)
})

test('客户端没在跑只是 warning，不冒充 blocker', () => {
  const findings = diagnose(withPatch({
    wechatClient: { running: false, version: null, dataDirMatchesConfig: null },
  }))
  const running = findings.find(f => /没有在运行/.test(f.title))
  assert.ok(running)
  assert.equal(running!.level, 'warning')
})

test('多份数据目录不是同一份 → 警告，且说清"你可能在读另一个库"', () => {
  const findings = diagnose(withPatch({
    wechatClient: { ...BASE.wechatClient!, dataDirMatchesConfig: false },
  }))
  const mismatch = findings.find(f => /不是同一份/.test(f.title))
  assert.ok(mismatch)
  assert.match(mismatch!.hint, /另一个账号/)
})

test('结论按严重度排序：blocker 在 warning 之前', () => {
  const findings = diagnose(withPatch({
    keys: { messageKeyConfigured: false, passphraseConfigured: false },
    wechatClient: { running: false, version: null, dataDirMatchesConfig: null },
  }))
  assert.equal(findings[0].level, 'blocker')
  assert.equal(findings[findings.length - 1].level, 'warning')
})

test('脱敏：Windows 用户名、wxid、密钥形态、三十多位 hex 都要换掉', () => {
  const raw = 'C:\\Users\\Alice\\Documents\\xwechat_files\\wxid_abc123def\\db '
    + 'key sk-abcdefghijklmnopqrstuvwxyz012345 口 '
    + '0f1e2d3c4b5a69788796a5b4c3d2e1f0 邮箱 alice@example.com 电话 13800138000'
  const safe = redactForReport(raw)
  for (const leaked of ['Alice', 'wxid_abc123def', 'sk-abcdefghijklmnopqrstuvwxyz012345',
    '0f1e2d3c4b5a69788796a5b4c3d2e1f0', 'alice@example.com', '13800138000']) {
    assert.ok(!safe.includes(leaked), `没脱掉: ${leaked} → ${safe}`)
  }
  // 结构要留下：报告的价值在于"路径长什么样"
  assert.match(safe, /C:\\Users\\<用户>\\Documents\\xwechat_files/)
})

test('脱敏不能吃掉正常的版本号与路径（过度打码会让线索消失）', () => {
  const safe = redactForReport('加载版本 4.1.15.53 / 路径 D:\\WeiXin\\4.1.15.53\\Weixin.dll')
  assert.match(safe, /4\.1\.15\.53/)
  assert.match(safe, /D:\\WeiXin\\4\.1\.15\.53\\Weixin\.dll/)
})

test('整份报告：含分段标题与结论，不含原始密钥与用户名，也不带尾注说明', () => {
  const input = withPatch({
    wechatClient: { ...BASE.wechatClient!, dataDirs: ['C:\\Users\\Alice\\Documents\\xwechat_files'] },
    lastError: 'NT scan failed (exit 9009)\nC:\\Users\\Alice\\AppData\\secret path',
  })
  const report = renderDiagnosticReport(input)
  for (const section of ['【环境】', '【微信客户端】', '【配置】', '【结论】', '【最近一次报错原文】']) {
    assert.ok(report.includes(section), `缺分段 ${section}`)
  }
  // 2026-10-19 用户明确要求去掉"以上内容可整段复制…"那句尾注：报告以结论结尾。
  // 钉住它，免得以后有人"出于好意"把说明塞回来。
  assert.ok(!report.includes('可整段复制'), '不该有尾注')
  assert.ok(!report.includes('占位符'), '不该有尾注')
  assert.ok(!report.includes('Alice'), '用户名漏了')
  assert.ok(report.includes('<用户>'), '应该有占位符')
})

test('报告里不出现"是/否"以外的东西冒充密钥状态', () => {
  const report = renderDiagnosticReport(withPatch({ keys: { messageKeyConfigured: true, passphraseConfigured: false } }))
  assert.match(report, /数据库密钥已配置: 是/)
  assert.match(report, /全库口令已配置: 否/)
})

// ── sqlcipher3 的安装提示按平台给（2026-12-05 macOS 真机踩出来的）─────────────────
//
// 同一条 `pip install sqlcipher3` 在三个平台上完全不同：
// Windows 有预编译轮子；macOS **没有**（实测 Ventura + Python 3.9.6，
// `sqlcipher3-binary` 直接 No matching distribution），不先 brew 装 C 库就会卡在
// "找不到 sqlcipher.h"——而那句报错看起来像是脚本的 bug。所以提示必须分平台。

test('sqlcipher3 提示：Windows 直接 pip，不要求编译', () => {
  const hint = sqlcipherInstallHint('win32')
  assert.match(hint, /pip install sqlcipher3/)
  assert.doesNotMatch(hint, /brew|apt/, 'Windows 上让人去 brew/apt 是无用指令')
})

test('sqlcipher3 提示：macOS 指向自带 venv 的 setup，而不是让人装 brew', () => {
  // 2026-12-05 真机纠正：macOS 上 `pip install sqlcipher3` 是能装上的（0.6.5 带 darwin .so）。
  // 真正的坑是同一批里的 cryptography 最新版要 Rust，失败后 pip 整批回滚。
  const hint = sqlcipherInstallHint('darwin')
  assert.match(hint, /weflow-cli setup/)
  assert.doesNotMatch(hint, /brew install sqlcipher/, '别让人去装 brew——真机上根本不需要')
  assert.match(hint, /cryptography<42/)
})

test('sqlcipher3 提示：macOS 还要给出 venv 与 cryptography 的 pin（真机实测）', () => {
  const hint = sqlcipherInstallHint('darwin')
  // 系统 Python 3.9 + pip 21.2.4 装 cryptography 最新版会去编译 Rust 然后失败；
  // 只说 `brew + pip install` 的人照着做仍然装不上。
  assert.match(hint, /venv/)
  assert.match(hint, /cryptography<42/)
})

test('sqlcipher3 提示：Linux 指向发行版包而不是裸 pip', () => {
  const hint = sqlcipherInstallHint('linux')
  assert.match(hint, /libsqlcipher-dev/)
})

test('缺 sqlcipher3 时，报告里的建议用的是当前平台的提示', () => {
  const findings = diagnose(withPatch({
    platform: 'darwin',
    dependencies: { required: { ...BASE.dependencies.required, sqlcipher3: false } },
  }))
  const finding = findings.find(f => f.title.includes('sqlcipher3'))
  assert.ok(finding, '缺 sqlcipher3 必须有一条建议')
  assert.match(finding!.hint, /setup|venv/, 'macOS 上应指向自带 venv 的 setup / 手工 venv')
})

// ── "还没初始化/没密钥"的下一步按平台给（macOS 上 init 必然停在密钥那一步）──────────
//
// 真机（2026-12-05）撞到的：report 结论写"运行 weflow-cli init，并保持微信已登录、不要退出"，
// 而 macOS 上 init 会停在"本平台不走自动提取"，且那条路要的是**退出再重新登录**才触发口令派生。
// 照报告做只会回到同一页结论。

test('macOS 的初始化建议指向 capture-passphrase，并说清要退出重登', () => {
  const hint = initAdvice('darwin')
  assert.match(hint, /capture-passphrase/)
  assert.match(hint, /csrutil disable/)
  assert.match(hint, /重新登录/)
  assert.doesNotMatch(hint, /保持微信已登录、不要退出/, '这句在 macOS 上是反的')
})

test('Linux 的初始化建议指向共享口令那条路', () => {
  const hint = initAdvice('linux')
  assert.match(hint, /capture-passphrase|set-key/)
})

test('Windows 保持原来的 init 建议', () => {
  assert.match(initAdvice('win32'), /weflow-cli init/)
})

test('报告里"还没有初始化"用的也是平台化建议', () => {
  const findings = diagnose(withPatch({
    platform: 'darwin',
    configuration: {
      initialized: false,
      messageDatabase: false,
      momentsDatabase: false,
      favoritesDatabase: false,
      favoritesReady: false,
    },
  }))
  const finding = findings.find(f => /还没有初始化/.test(f.title))
  assert.ok(finding)
  assert.match(finding!.hint, /capture-passphrase/)
})


// ── 版本探测的平台说明（2026-12-05 真机纠正）───────────────────────────────
//
// 版本探测现在三个平台都有：Windows 读进程模块、macOS 读 Info.plist、Linux 读 uh.dat。
// 但报告里"无法判定"的解释还写着"版本探测仅支持 Windows"，在 mac 上会让人以为
// 永远拿不到版本——事实相反，真机上 `init` 第 0 步就认出了 4.2.1。
//
// 注意：这条走的是 `wechatClient`（不是 `client`），字段名写错的话整段判断会被跳过，
// 测试会静默变绿——所以每条都配了"找得到这条 finding"的断言。

test('macOS 上"版本无法判定"不再说"仅支持 Windows"', () => {
  const report = renderDiagnosticReport(withPatch({
    platform: 'darwin',
    wechatClient: {
      running: true, version: '4.2.1', dataDirs: [], dataDirMatchesConfig: true,
      compatibility: { verifiedVersion: '4.1.15.56', verifiedAt: '2026-11-01', verdict: 'unknown' },
    },
  } as any))
  assert.match(report, /Info\.plist/, 'macOS 上要指出读的是 Info.plist')
  assert.doesNotMatch(report, /版本探测仅支持 Windows/, '这条早已不成立')
})

test('macOS 上"比验证版更新"会说明哪些能力已实测', () => {
  const findings = diagnose(withPatch({
    platform: 'darwin',
    wechatClient: {
      running: true, version: '4.2.1', dataDirs: [], dataDirMatchesConfig: true,
      compatibility: { verifiedVersion: '4.1.15.56', verifiedAt: '2026-11-01', verdict: 'newer-than-verified' },
    },
  } as any))
  const f = findings.find(x => /比本版本验证过的/.test(x.title))
  assert.ok(f, '应有"比验证版更新"的提示（找不到说明 wechatClient 字段没被读到）')
  assert.match(f!.hint, /图片解密/, '要说清 mac 上已实测的能力，别让用户以为整条链路都不可靠')
  assert.match(f!.hint, /读库/, '也要说清没验证的是哪一步')
})

test('Windows 上这条提示保持原样（不多说 macOS 的事）', () => {
  const findings = diagnose(withPatch({
    platform: 'win32',
    wechatClient: {
      running: true, version: '4.2.1', dataDirs: [], dataDirMatchesConfig: true,
      compatibility: { verifiedVersion: '4.1.15.56', verifiedAt: '2026-11-01', verdict: 'newer-than-verified' },
    },
  } as any))
  const f = findings.find(x => /比本版本验证过的/.test(x.title))
  assert.ok(f)
  assert.doesNotMatch(f!.hint, /图片解密/, 'Windows 上不该带 macOS 的说明')
})

// ── 【下一步】：报告末尾要给出可直接复制的命令（2026-12-05）────────────────
//
// 结论段只说"卡在哪"，用户还得自己去文档里找命令。真机上我自己就翻了三次。
// 这几条按"当前状态"裁命令，所以**状态判断的优先级**也必须钉住：
// 环境没修好时给 setup，而不是让人先去 capture-passphrase（那会白跑一遍）。

test('Python 或依赖不齐时，第一步是 setup（不是先去取密钥）', () => {
  const noPython = nextSteps(withPatch({ python: { command: '', available: false, version: '' } } as any))
  assert.deepEqual(noPython.slice(0, 1), ['weflow-cli setup'])

  const noDeps = nextSteps(withPatch({
    dependencies: { required: { sqlcipher3: false, html2text: true, zstandard: true, cryptography: true } },
  } as any))
  assert.equal(noDeps[0], 'weflow-cli setup')
  assert.ok(noDeps.some(s => /check/.test(s)), '装完要让人再 check 一次')
})

test('Linux 缺 sqlcipher3 时给出 apt 那一行（macOS 不需要）', () => {
  const linux = nextSteps(withPatch({
    platform: 'linux',
    dependencies: { required: { sqlcipher3: false, html2text: true, zstandard: true, cryptography: true } },
  } as any))
  assert.ok(linux.some(s => /apt install libsqlcipher-dev/.test(s)))

  const mac = nextSteps(withPatch({
    platform: 'darwin',
    dependencies: { required: { sqlcipher3: false, html2text: true, zstandard: true, cryptography: true } },
  } as any))
  assert.ok(!mac.some(s => /apt install/.test(s)), 'macOS 上不该给 apt')
})

test('Windows 上没初始化且没密钥：先 init（Windows 的 init 会尝试自动捕获）', () => {
  const steps = nextSteps(withPatch({
    platform: 'win32',
    configuration: { initialized: false, messageDatabase: false, momentsDatabase: false, favoritesDatabase: false, favoritesReady: false },
    keys: { messageKeyConfigured: false, passphraseConfigured: false, momentsKeyConfigured: false, favoritesKeyConfigured: false },
  } as any))
  assert.equal(steps[0], 'weflow-cli init')
})

test('macOS 上没初始化且没密钥：先给取密钥的路，再 init', () => {
  // 真机（macOS 2026-12-05）验过一次顺序错：清掉密钥后 `initialized` 也变 false，
  // 落到"先 init"——而 mac 上 init 自己不会取密钥，用户跑完还是卡在同一步。
  const steps = nextSteps(withPatch({
    platform: 'darwin',
    configuration: { initialized: false, messageDatabase: false, momentsDatabase: false, favoritesDatabase: false, favoritesReady: false },
    keys: { messageKeyConfigured: false, passphraseConfigured: false, momentsKeyConfigured: false, favoritesKeyConfigured: false },
  } as any))
  assert.match(steps[0], /capture-passphrase/, 'mac 上第一条必须是取密钥')
  assert.ok(steps.some(s => s.startsWith('weflow-cli init')), '取到密钥后还要 init 派生各库')
})

test('有密钥但没初始化完：补一次 init（不再重复给取密钥的路）', () => {
  const steps = nextSteps(withPatch({
    platform: 'darwin',
    configuration: { initialized: false, messageDatabase: true, momentsDatabase: true, favoritesDatabase: true, favoritesReady: true },
    keys: { messageKeyConfigured: true, passphraseConfigured: true, momentsKeyConfigured: true, favoritesKeyConfigured: true },
  } as any))
  assert.deepEqual(steps.slice(0, 1), ['weflow-cli init'])
})

test('macOS 上没密钥：给 capture-passphrase（并说明要退登重登），且最后一定落到 sessions', () => {
  const steps = nextSteps(withPatch({
    platform: 'darwin',
    keys: { messageKeyConfigured: false, passphraseConfigured: false, momentsKeyConfigured: false, favoritesKeyConfigured: false },
  } as any))
  assert.ok(steps.some(s => /capture-passphrase/.test(s)))
  assert.ok(steps.some(s => /退出登录后重新登录/.test(s)), 'mac 上这一步的前提必须写出来')
  assert.equal(steps[steps.length - 1], 'weflow-cli sessions --json', '最后一步要是可验证的命令')
})

test('一切就绪时只给一条验证命令，不硬凑步骤', () => {
  const steps = nextSteps(withPatch({
    keys: { messageKeyConfigured: true, passphraseConfigured: true, momentsKeyConfigured: true, favoritesKeyConfigured: true },
  } as any))
  assert.deepEqual(steps, ['weflow-cli sessions --json'])
})

test('报告正文里真的有【下一步】那一段', () => {
  const report = renderDiagnosticReport(withPatch({
    platform: 'darwin',
    keys: { messageKeyConfigured: false, passphraseConfigured: false, momentsKeyConfigured: false, favoritesKeyConfigured: false },
  } as any))
  assert.match(report, /【下一步】/)
  assert.match(report, /capture-passphrase/)
})

test('配置指向的消息库不存在时，下一步是 init --refresh，不是 sessions', () => {
  // 真机（macOS 2026-12-05）上的实际状态：报告说"卡住了：消息库不存在"，
  // 而下一步若给 `sessions --json`，那条命令必然失败——等于给了一个假的下一步。
  const steps = nextSteps(withPatch({
    platform: 'darwin',
    configuration: { initialized: true, messageDatabase: false, momentsDatabase: false, favoritesDatabase: false, favoritesReady: false },
  } as any))
  assert.equal(steps[0], 'weflow-cli init --refresh    # 重新识别数据目录（换过微信账号时尤其需要）')
  assert.ok(!steps.includes('weflow-cli sessions --json'), '库都不在，别让人去读它')
})

// ── `check --json` 也要带 nextSteps（给 Agent 用）─────────────────────────────
//
// `--report` 是给人读的文本，`--json` 是给 Agent 的。以前只有前者带"下一步"，
// Agent 拿到 JSON 之后只能猜——而 Agent 恰恰是最需要"下一条该跑什么"的读者。
// 这条用真 CLI 跑（HOME 指向临时目录），确保 `--json` 分支真的把字段带出来了。

test('check --json 带 nextSteps，且与 --report 同源', async () => {
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'wf-check-json-'))
  try {
    const run = spawnSync(process.execPath, [
      '--import', 'tsx', 'bin/weflow-cli.ts', 'check', '--json',
    ], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, timeout: 120_000 })
    const body = JSON.parse(String(run.stdout).trim())
    assert.ok(Array.isArray(body.nextSteps), `--json 必须带 nextSteps，实际 keys=${Object.keys(body)}`)
    assert.ok(body.nextSteps.length > 0, '未配置的临时 HOME 上应该给出至少一条下一步')
    assert.ok(body.nextSteps.some((s: string) => /weflow-cli/.test(s)), '下一步得是能跑的命令')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('check --deep --json 带 databaseStatus（无配置时 no_databases，不改变退出语义）', async () => {
  const { spawnSync } = await import('node:child_process')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'wf-check-deep-'))
  try {
    const run = spawnSync(process.execPath, [
      '--import', 'tsx', 'bin/weflow-cli.ts', 'check', '--deep', '--json',
    ], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, timeout: 180_000 })
    assert.equal(run.status, 0, `check --deep 退出码应保持 0（stderr=${String(run.stderr).slice(0, 300)}）`)
    const body = JSON.parse(String(run.stdout).trim())
    assert.equal(body.databaseStatus?.schema, 'weflow-message-status/v1')
    assert.equal(body.databaseStatus?.coverage, 'no_databases')
    assert.deepEqual(body.databaseStatus?.shard_errors, [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

// ── 我们给出的命令行必须真的能跑（2026-12-05 真机撞到）──────────────────────
//
// 真机上照文档敲 `weflow-cli capture-passphrase --write-config`，得到
// `error: unknown option '--write-config'`——那个 flag 其实属于内部的
// scripts/macos_capture.py，CLI 从来没有这个选项。这类"按我们自己的说明做却失败"
// 最伤用户，所以这里钉两件事：提示里不带这个 flag；CLI 又能接住这个旧拼写。

test('提示里不再出现 capture-passphrase 的 --write-config（CLI 没有这个选项）', () => {
  for (const platform of ['darwin', 'linux', 'win32']) {
    assert.doesNotMatch(initAdvice(platform), /--write-config/)
    for (const step of nextSteps(withPatch({ platform, keys: { messageKeyConfigured: false, passphraseConfigured: false, momentsKeyConfigured: false, favoritesKeyConfigured: false } } as any))) {
      assert.doesNotMatch(step, /--write-config/, `下一步不该给出不存在的选项：${step}`)
    }
  }
})
