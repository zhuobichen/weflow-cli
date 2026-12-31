/**
 * 「可粘贴的诊断块」—— 用户在排障时能一键复制、贴给 AI 或贴进 issue 的那段文本。
 *
 * 为什么要有它：这个项目最贵的一类故障是**静默失败**——`init` 报"完成"、`sessions` 空着，
 * 用户只能猜（"是不是微信版本太新？""是不是库坏了？"），于是同一个根因被报成四种问题
 * （issue #3 / #9 / #10 与一封邮件，2026-10-18 核对过）。让用户把现象口头描述一遍，
 * 双方都要猜；给他一段**已经判定过、且脱敏的结构化事实**，就不用了。
 *
 * 三条约束：
 *  1. **脱敏**：报告里永远不出现密钥、口令、聊天内容；路径保留结构但把用户名与 wxid 换掉。
 *     这些值本来就只以布尔（"已配置/未配置"）形式进入输入。
 *  2. **判定，不只是罗列**：`diagnose()` 把"Python 不可用 / 缺 sqlcipher3 / 还没初始化 / 客户端没在跑"
 *     翻成人话结论——用户拿到的不是一串 true/false。
 *  3. **纯函数**：输入是普通对象，输出是字符串。不读文件、不碰配置，所以能直接测。
 */

export type DiagnosticLevel = 'blocker' | 'warning' | 'info'

export interface DiagnosticFinding {
  level: DiagnosticLevel
  /** 一句话结论（给人看，也用来做断言） */
  title: string
  /** 下一步做什么（可执行的命令或检查） */
  hint: string
}

export interface DiagnosticInput {
  cliVersion: string
  /** 传入而不是内部取，测试才能稳定 */
  generatedAt: string
  platform: string
  arch: string
  nodeVersion: string
  python: { command: string; available: boolean; version: string }
  dependencies: { required: Record<string, boolean>; optional?: Record<string, boolean> }
  configuration: {
    initialized: boolean
    messageDatabase: boolean
    momentsDatabase?: boolean
    favoritesDatabase?: boolean
    favoritesReady?: boolean
  }
  /** 只传布尔：这些键的值（密钥/口令）在这里连读都不读 */
  keys: { messageKeyConfigured: boolean; passphraseConfigured: boolean }
  wechatClient?: {
    running: boolean
    version: string | null
    note?: string
    dataDirMatchesConfig?: boolean | null
    dataDirs?: string[]
    unusableVersionDirs?: Array<{ dir: string; files: number }>
    /** D-130：本机加载版本 vs 本包验证版本（check 那边算好传进来） */
    compatibility?: {
      verifiedVersion: string
      verifiedAt: string
      verdict: 'verified' | 'newer-than-verified' | 'older-than-verified' | 'unknown'
    }
  }
  /** 最近一次失败的原文（可选；`redactForReport` 会再过一遍） */
  lastError?: string | null
  /** P1-5：逐库密钥/可读性覆盖（可选；只放状态与建议，不放路径/密钥） */
  coverage?: Array<{ db: string; state: string; note: string }>
}

const LEVEL_ORDER: Record<DiagnosticLevel, number> = { blocker: 0, warning: 1, info: 2 }

const LEVEL_LABEL: Record<DiagnosticLevel, string> = {
  blocker: '卡住了',
  warning: '可能有问题',
  info: '只是提醒',
}

/**
 * 报告里的脱敏。**只处理"可能带身份"的那几类**，不做通用 PII 扫描——
 * 这份文本是给作者/AI 看排障事实的，过度打码会把"路径里有个中文目录"这种线索也删掉。
 */
export function redactForReport(text: string): string {
  return String(text)
    // Windows 用户名目录：保留盘符与后面的结构，只换掉用户名本身
    .replace(/([A-Za-z]:\\Users\\)[^\\]+/gi, '$1<用户>')
    .replace(/(\/home\/)[^/\s]+/g, '$1<用户>')
    .replace(/(\/Users\/)[^/\s]+/g, '$1<用户>')
    // wxid 是账号标识（AGENTS.md 点名的敏感项之一）
    .replace(/wxid_[A-Za-z0-9_\-]+/g, 'wxid_<已隐藏>')
    // 密钥形态：宁可按形态拦，不靠"这一定是密钥"的判断
    .replace(/sk-[A-Za-z0-9\-_]{16,}/g, '<密钥>')
    .replace(/(?<![0-9A-Za-z])[0-9a-fA-F]{32,}(?![0-9A-Za-z])/g, '<hex>')
    // 邮箱与手机号：用户可能把作者邮箱/手机贴进来
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '<邮箱>')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '<手机号>')
}

/** 把输入翻成结论。返回按严重度排好序的清单（同级别保持发现顺序）。 */
/**
 * `sqlcipher3` 的安装提示**按平台给**——同一个包名在三个平台上完全不同的事：
 *
 * - Windows：有预编译轮子，`pip install sqlcipher3` 就完事（不需要自己编 OpenSSL）。
 * - macOS：**没有**可用的预编译轮子（2026-12-05 真机实测 Ventura 13.7.8 + 系统 Python 3.9.6，
 *   `sqlcipher3-binary` 报 No matching distribution），必须先 `brew install sqlcipher`
 *   让它找到 `sqlcipher.h` 再编译，还需要 Command Line Tools。
 * - Linux：同理要 `libsqlcipher-dev`；Debian/Ubuntu 新版还要绕 PEP 668。
 *
 * 写一条通用文案的代价：照着做的人卡在"找不到 sqlcipher.h"，而那句话看起来像是我们脚本坏了。
 */
export function sqlcipherInstallHint(platform: string = process.platform): string {
  if (platform === 'darwin') {
    // 2026-12-05 真机（Ventura 13.7.8 / x86_64 / 系统 Python 3.9.6）实测纠正了一件事：
    // **macOS 上并不需要先 `brew install sqlcipher`** —— `pip install sqlcipher3` 能装上
    // （0.6.5 带 `_sqlite3.cpython-39-darwin.so`）。之前"装不上"的真实原因是同一批里的
    // `cryptography` 最新版要 Rust、编译失败后 pip **整批一个都不装**。
    // 所以正确的指引是：用自带 venv 的 setup（它会钉 `cryptography<42`），别让人去装 brew。
    return 'macOS 上直接跑 `weflow-cli setup`：它建 `~/.weflow-cli/venv`、把 pip 升到最新、'
      + '并按平台锁文件 `requirements-lock-macos.txt` 安装（`cryptography` 钉到 42 以下：最新版没有 cp39 轮子、会去编 Rust 然后失败）。'
      + '装完 `weflow-cli check` 复核。手工装时用：`python3 -m venv ~/.weflow-venv && '
      + '~/.weflow-venv/bin/pip install sqlcipher3 html2text zstandard "cryptography<42"`，'
      + '或直接 `pip install -r requirements-lock-macos.txt`。'
  }
  if (platform === 'linux') {
    return '推荐跑 `weflow-cli setup` 或 `pip install -r requirements-lock-linux.txt`：锁文件用 sqlcipher3-binary '
      + '预编译轮，不需要系统 C 库；手工装 `pip install sqlcipher3` 时才要先 '
      + '`sudo apt install libsqlcipher-dev`（或发行版对应包）；'
      + '新版 Debian/Ubuntu 若报 externally-managed-environment，改用 `python3 -m venv`。'
  }
  return '运行 `weflow-cli setup`（或 `pip install -r requirements-lock-win.txt`）；'
    + '手工装用 `pip install sqlcipher3`——Windows 上装的是预编译轮子，不需要自己编 OpenSSL。'
}

/**
 * "还没初始化 / 没有密钥"时该做什么——**按平台**，与 `src/utils/unconfiguredHint.ts` 同一个事实基础。
 *
 * 为什么这条要单独抽：macOS 上 `init` 能发现目录与账号，但取密钥那一步必停
 * （本平台没有自动提取）。报告里再写"运行 weflow-cli init，并保持微信已登录、不要退出"，
 * 用户照做只会回到同一个结论页——而且"保持登录"这句在 macOS 上是反的（那条路要的是
 * **退出再重新登录**才触发口令派生）。
 */
export function initAdvice(platform: string = process.platform): string {
  if (platform === 'darwin') {
    return 'macOS 没有自动提取：用 `weflow-cli capture-passphrase` 抓口令'
      + '（lldb 断在 CCKeyDerivationPBKDF 上；微信带 Hardened Runtime，需在恢复模式临时 `csrutil disable`，'
      + '抓的时候要在微信里**退出登录 → 重新登录**一次），或者从 Windows 机器复制 decryptKey 后 '
      + '`weflow-cli config set decryptKey <64位密钥>`。'
  }
  if (platform === 'linux') {
    return 'Linux 4.1.12.26+ 不再支持自动提取：用 `weflow-cli capture-passphrase`'
      + ' 抓共享口令（需要在微信里退出登录 → 重新登录），或 `weflow-cli fav set-key --passphrase <64位hex>` 后重跑 `weflow-cli init`。'
  }
  return '运行 `weflow-cli init`，并保持微信已登录、不要退出。'
}

export function diagnose(input: DiagnosticInput): DiagnosticFinding[] {
  const out: DiagnosticFinding[] = []
  const required = input.dependencies.required || {}
  const missing = Object.entries(required).filter(([, ok]) => !ok).map(([name]) => name)

  if (!input.python.available) {
    out.push({
      level: 'blocker',
      title: 'Python 不可用（读微信库的那一步跑不起来）',
      hint: 'Windows 上最常见的是只装了应用商店的 python 占位程序。装一个真正的 Python 3.11+（推荐 3.12），'
        + '确认 `python --version` 能打出版本号，再重试。',
    })
  } else if (missing.includes('sqlcipher3')) {
    out.push({
      level: 'blocker',
      title: '缺少 sqlcipher3（Python 装了，但解不了加密库）',
      // 用报告里记的平台，而不是当前进程的平台：贴到 issue 里的报告可能来自另一台机器，
      // 那台机器该跑的命令与生成报告的这台不同。
      hint: sqlcipherInstallHint(input.platform || process.platform),
    })
  }

  const otherMissing = missing.filter(name => name !== 'sqlcipher3')
  if (input.python.available && otherMissing.length) {
    out.push({
      level: 'warning',
      title: `缺少可选功能依赖：${otherMissing.join('、')}`,
      hint: '只影响对应功能（抓正文/生成 HTML 等）。按需 `pip install ' + otherMissing.join(' ') + '`。',
    })
  }

  if (!input.configuration.initialized) {
    out.push({
      level: 'blocker',
      title: '还没有初始化（配置里没有可用的数据目录/密钥）',
      hint: initAdvice(input.platform || process.platform),
    })
  } else if (!input.configuration.messageDatabase) {
    out.push({
      level: 'blocker',
      title: '配置指向的消息库不存在（路径失效或换了账号）',
      hint: '运行 `weflow-cli init --refresh` 重新识别数据目录；换过微信账号时尤其需要。',
    })
  }

  if (!input.keys.messageKeyConfigured && !input.keys.passphraseConfigured) {
    out.push({
      level: 'blocker',
      title: '配置里没有任何数据库密钥/口令（读不出数据是必然的）',
      // 平台化的下一步 + 一条平台无关的兜底（这条对"上次 init 半途失败"的人仍然有效）
      hint: initAdvice(input.platform || process.platform)
        + ' 之前失败过就先 `weflow-cli config forget-keys --yes` 再重来。',
    })
  }

  const client = input.wechatClient
  if (client) {
    if (!client.running) {
      out.push({
        level: 'warning',
        title: '微信客户端没有在运行',
        hint: '初始化时的扫描与"检查更新"都需要它。读已配置好的库不需要，但刚才若跑过 init，请启动微信后重试。',
      })
    }
    if (client.dataDirMatchesConfig === false) {
      out.push({
        level: 'warning',
        title: '客户端自报的数据目录与配置里推出来的不是同一份',
        hint: '你可能在读另一个账号/另一份客户端正在写的库。确认后用 `weflow-cli init --refresh` 对齐。',
      })
    }
    for (const dead of client.unusableVersionDirs || []) {
      out.push({
        level: 'info',
        title: `磁盘上有残留版本目录 ${dead.dir}（只剩 ${dead.files} 个文件，没有 Weixin.dll）`,
        hint: '指向它的加载会失败。如果客户端起不来，先看这里；正常情况下可以忽略。',
      })
    }
    if (client.compatibility?.verdict === 'newer-than-verified') {
      // macOS 上这条要说得更具体：4.2.1 已经在真机上实测过"目录/账号/版本/图片解密"，
      // 没验证的只有"读库"（那需要用户自己的口令）。否则用户会把"版本更新"当成
      // "整条链路都不可靠"，反而不敢用。
      const extra = (input.platform || process.platform) === 'darwin'
        ? 'macOS 上这条版本已经在真机实测过数据目录发现、账号扫描、版本探测与图片解密'
          + '（都正常）；没有验证的只有"读库"——那一步需要你自己提供口令。'
        : ''
      out.push({
        level: 'warning',
        title: `本机微信（${client.version}）比本版本验证过的 ${client.compatibility.verifiedVersion} 更新`,
        hint: (extra ? extra + ' ' : '')
          + '如果读不出数据，先怀疑版本变化——去 GitHub 看有没有更新版本的 weflow-cli，'
          + '或把这份报告贴进 issue（版本差就是第一条线索）。',
      })
    }
  }

  if (!out.length) {
    out.push({
      level: 'info',
      title: '没发现明显问题',
      hint: '这不是"保证能用"：具体命令失败时，把那条命令的报错原文一起贴出来。',
    })
  }
  return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
}

function yesNo(value: boolean | null | undefined): string {
  if (value === null || value === undefined) return '未知'
  return value ? '是' : '否'
}

function depLine(label: string, deps: Record<string, boolean> | undefined): string {
  const entries = Object.entries(deps || {})
  if (!entries.length) return `${label}: （无）`
  return `${label}: ` + entries.map(([name, ok]) => `${name} ${ok ? '✓' : '✗'}`).join(' / ')
}

/**
 * 「下一步可以直接复制执行」的那几条命令。
 *
 * 为什么值得单独做：结论段已经把"卡在哪"说清楚了，但用户读完还要自己去文档里找命令——
 * 真机上（macOS 2026-12-05）我自己就来回翻了三次。这里按**当前状态**裁出最小的一组，
 * 平台差异（macOS 没有自动取密钥、Linux 要装 C 库）都按平台给。
 *
 * 返回空数组表示"没发现要做的"，调用方不该硬凑命令。
 */
export function nextSteps(input: DiagnosticInput): string[] {
  const platform = input.platform || process.platform
  const steps: string[] = []
  const missing = Object.entries(input.dependencies.required || {})
    .filter(([, ok]) => !ok).map(([name]) => name)

  // 1) 环境不齐：先修环境，后面的命令才有意义
  if (!input.python.available || missing.length) {
    steps.push('weflow-cli setup')
    if (missing.includes('sqlcipher3') && platform === 'linux') {
      steps.push('sudo apt install libsqlcipher-dev   # 装完再跑一次 weflow-cli setup')
    }
    steps.push('weflow-cli check            # 再看一次，确认依赖齐了')
    return steps
  }

  // 2) 没密钥：**先给取密钥的路，再 init**。
  //    真机（macOS 2026-12-05）上验过一次顺序错：清掉密钥之后 `initialized` 也变成 false，
  //    于是落到"先 init"，而 mac 上 `init` 自己不会取密钥——用户跑完 init 还是卡在同一步。
  //    Windows 不同：init 会尝试自动捕获，所以那边"先 init"是对的。
  if (!input.keys.messageKeyConfigured) {
    if (Array.isArray(input.coverage)
        && input.coverage.some(c => c.db === 'message' && c.state === 'missing_key' && c.note.includes('keyProviders'))) {
      steps.push('weflow-cli key-provider resolve --yes   # 用你配置的 keyProviders 取钥并加密写入配置')
    }
    if (platform === 'darwin') {
      steps.push('weflow-cli capture-passphrase   # 需临时关 SIP，并在微信里退出登录后重新登录一次')
      steps.push('weflow-cli config set decryptKey <64位密钥>     # 或者从 Windows 机器的 WeFlow 配置复制这条')
    } else if (platform === 'linux') {
      steps.push('weflow-cli capture-passphrase   # 需要在微信里退出登录后重新登录一次')
      steps.push('weflow-cli fav set-key --passphrase <64位hex>  # 或者手动提供共享口令')
    }
    steps.push('weflow-cli init')
    steps.push('weflow-cli sessions --json')
    return steps
  }

  // 3) 配置指向的消息库不存在：这是"配置写了但文件没了"（换账号、挪过目录）。
  //    真机上就是这样：报告说"卡住了：消息库不存在"，而下一步若给 `sessions --json`
  //    那条命令必然失败——属于给了一个假的下一步。
  if (!input.configuration.messageDatabase) {
    steps.push('weflow-cli init --refresh    # 重新识别数据目录（换过微信账号时尤其需要）')
    steps.push('weflow-cli check --report')
    return steps
  }

  // 3.5) 有库有密钥但没初始化完（少见）：补一次 init
  if (!input.configuration.initialized) {
    steps.push('weflow-cli init')
    steps.push('weflow-cli check --report')
    return steps
  }

  // 4) 客户端没在跑：读已解密的库不需要它，但版本与目录会判不出来
  if (input.wechatClient && !input.wechatClient.running) {
    steps.push('# 微信没在运行——先启动并登录；读已配置好的库不需要它，但版本与数据目录会判不出来')
    steps.push('weflow-cli check --report')
    return steps
  }

  // 5) 都齐了：给一条验证命令，别让人对着报告发呆
  steps.push('weflow-cli sessions --json')
  return steps
}

/**
 * 渲染成一段可以直接粘贴的文本。
 *
 * 刻意用 `【】` 分段、不用表格与颜色：粘到微信/issue/AI 对话框里都不会散架，
 * 而且 `--json` 那份是给机器读的，这份是给人（和 AI）读的，两者不混。
 */
export function renderDiagnosticReport(input: DiagnosticInput): string {
  const lines: string[] = []
  const say = (line = ''): void => { lines.push(redactForReport(line)) }

  say(`weflow-cli 诊断报告  v${input.cliVersion}`)
  say(`生成时间 ${input.generatedAt}`)
  say()
  say('【环境】')
  say(`平台 ${input.platform} ${input.arch} / Node ${input.nodeVersion}`)
  // `python --version` 的输出自带 "Python" 前缀，拼上去会变成 "Python Python 3.11.9"
  const pyVersion = input.python.version.replace(/^python\s*/i, '').trim()
  say(`Python ${input.python.available ? pyVersion || '可用' : '不可用'}`)
  say(`  · 解析到的命令: ${input.python.command || '(未解析)'}`)
  say(depLine('必装依赖', input.dependencies.required))
  if (input.dependencies.optional) say(depLine('可选依赖', input.dependencies.optional))
  say()
  say('【微信客户端】')
  const client = input.wechatClient
  if (!client) {
    say('没读到客户端信息（这一步需要活进程；微信没在跑时是正常的）')
  } else {
    say(`运行中: ${yesNo(client.running)}`)
    say(`加载版本: ${client.version || `未知${client.note ? `（${client.note}）` : ''}`}`)
    if (client.compatibility) {
      const v = client.compatibility.verdict
      const word = v === 'verified' ? '就是验证过的版本'
        : v === 'newer-than-verified' ? '比验证过的更新（读不出数据先怀疑这里）'
        : v === 'older-than-verified' ? '比验证过的更旧（一般兼容）'
        // 版本探测现在**三个平台都有**：Windows 读进程模块，macOS 读
        // `WeChat.app/Contents/Info.plist`，Linux 读 `~/.xwechat/uh/uh.dat`。
        // 原来这里写"版本探测仅支持 Windows"，在 mac 上会让人以为永远拿不到版本。
        // 用 `input.platform` 而不是 `process.platform`：报告里其它平台化文案都这样，
        // 否则测试里注入 'darwin' 会拿到 Windows 那句话（本机第一次就是这么红的）。
        : ((input.platform || process.platform) === 'win32'
            ? '无法判定（微信没在运行或探测失败）'
            : (input.platform || process.platform) === 'darwin'
              ? '无法判定（没读到 /Applications/WeChat.app/Contents/Info.plist；客户端未安装或路径不同）'
              : '无法判定（没读到 ~/.xwechat/uh/uh.dat；客户端未安装或路径不同）')
      say(`与本版本的关系: ${word}（本版本验证过 ${client.compatibility.verifiedVersion}，${client.compatibility.verifiedAt}）`)
    }
    if (client.dataDirs?.length) say(`客户端自报数据目录: ${client.dataDirs.join('、')}`)
    say(`与配置推出来的同一份: ${yesNo(client.dataDirMatchesConfig)}`)
    if (client.unusableVersionDirs?.length) {
      say('残留版本目录: ' + client.unusableVersionDirs.map(d => `${d.dir}(${d.files} 个文件)`).join('、'))
    }
  }
  say()
  say('【配置】')
  say(`已初始化: ${yesNo(input.configuration.initialized)}`)
  say(`消息库存在: ${yesNo(input.configuration.messageDatabase)}`)
  say(`数据库密钥已配置: ${yesNo(input.keys.messageKeyConfigured)}`)
  say(`全库口令已配置: ${yesNo(input.keys.passphraseConfigured)}`)
  if (Array.isArray(input.coverage) && input.coverage.length) {
    say('逐库覆盖:')
    for (const item of input.coverage) {
      say(`  ${item.db}: ${item.state}${item.note ? `（${item.note}）` : ''}`)
    }
  }
  say()
  say('【结论】')
  const findings = diagnose(input)
  findings.forEach((f, i) => {
    say(`${i + 1}. [${LEVEL_LABEL[f.level]}] ${f.title}`)
    say(`   → ${f.hint}`)
  })
  const steps = nextSteps(input)
  if (steps.length) {
    say()
    say('【下一步】（按当前状态裁出来的，可直接复制执行）')
    steps.forEach((step, i) => say(`  ${i + 1}. ${step}`))
  }
  if (input.lastError) {
    say()
    say('【最近一次报错原文】')
    say(input.lastError.trim())
  }
  return lines.join('\n')
}
