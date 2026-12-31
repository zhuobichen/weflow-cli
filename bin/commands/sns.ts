/**
 * sns 命令域（WP4：从 bin/weflow-cli.ts 按原顺序迁出，行为不变）。
 */
import { Command } from 'commander'
import chalk from 'chalk'
import { prompt } from '../../src/utils/interactivePrompt.js'
import { join } from 'path'
import { existsSync, readFileSync } from 'fs'
import { keyService } from '../../src/core/keyService.js'
import { NtCore } from '../../src/core/ntCore.js'
import { configService } from '../../src/services/configService.js'
import { chatService } from '../../src/services/chatService.js'
import { getPythonCommand } from '../../src/utils/python.js'
import { createPythonProcessEnv } from '../../src/utils/pythonProcessEnv.js'
import { parseCliInteger, pythonFailureMessage } from '../cliHelpers.js'
import { resolvePackageRoot } from '../cliShared.js'
import { scanKeysViaMemory } from '../cliRuntime.js'

export function registerSnsCommands(program: Command): void {
// ==================== sns (朋友圈本地缓存) ====================
const snsCmd = program
  .command('sns')
  .description('朋友圈本地缓存查询 (4.x WCDB / NT 连接均支持)')

snsCmd
  .command('timeline')
  .description('查看朋友圈时间线 (本地已缓存的动态)')
  .option('-u, --user <wxid>', '过滤指定 wxid (可多次使用)', (v: string, acc: string[]) => { acc.push(v); return acc }, [] as string[])
  .option('-k, --keyword <kw>', '内容关键词')
  .option('-n, --limit <number>', '最大数量', '20')
  .option('-o, --offset <number>', '偏移量', '0')
  .option('--start <timestamp>', '开始时间戳 (秒)')
  .option('--end <timestamp>', '结束时间戳 (秒)')
  .option('--with-comments', '同时带上每条动态的评论与点赞（来自 SnsMessage_tmp3）')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    if (!configService.isConfigured()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
      console.log(chalk.red('\n❌ 还没配置\n  运行: weflow-cli init\n'))
      process.exit(1)
    }

    // 先建立连接 (chatService 内部首次调用会自动 connect)
    const conn = await chatService.connect()
    if (!conn.success) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'DATABASE_CONNECTION_FAILED', error: '数据库连接失败' })); process.exit(1) }
      console.log(chalk.red(`\n❌ 数据库连接失败: ${conn.error}\n`))
      process.exit(1)
    }
    if (!chatService.isSnsSupported()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_UNAVAILABLE', error: '当前数据通道不支持朋友圈查询' })); process.exit(1) }
      console.log(chalk.red('\n❌ 当前数据通道不支持朋友圈查询'))
      console.log(chalk.gray('  支持: 4.x + WCDB API, 或 NT 连接 + sns.db 密钥'))
      console.log(chalk.gray('  NT 用户请先运行: weflow-cli sns capture-key'))
      console.log(chalk.gray('  提示: 在微信客户端打开朋友圈让数据落盘后再查询\n'))
      process.exit(1)
    }

    const usernames = Array.isArray(opts.user) ? opts.user : (opts.user ? [opts.user] : undefined)
    const limit = parseCliInteger(opts.limit, 'limit', 1, 1000, opts.json)
    const offset = parseCliInteger(opts.offset, 'offset', 0, 1000000, opts.json)
    const startTime = opts.start ? parseCliInteger(opts.start, 'start', 0, Number.MAX_SAFE_INTEGER, opts.json) : undefined
    const endTime = opts.end ? parseCliInteger(opts.end, 'end', 0, Number.MAX_SAFE_INTEGER, opts.json) : undefined
    const result = await chatService.getSnsTimeline({
      limit,
      offset,
      usernames,
      keyword: opts.keyword,
      startTime,
      endTime,
      withComments: Boolean(opts.withComments),
    })

    if (!result.success || !result.timeline || result.timeline.length === 0) {
      if (!result.success) {
        process.exitCode = 1
        if (!opts.json) { console.error(chalk.red('朋友圈动态读取失败，无法判断是否有记录')); return }
      }
      if (opts.json) { console.log(JSON.stringify({ success: result.success, timeline: [], error: result.error || null })); return }
      console.log(chalk.gray(`未找到朋友圈动态${result.error ? `: ${result.error}` : ''}`))
      console.log(chalk.gray('提示: 在微信客户端打开朋友圈让数据落盘后再查询'))
      return
    }

    if (opts.json) {
      console.log(JSON.stringify({ schema: result.schema, success: true, timeline: result.timeline }, null, 2))
      return
    }
    console.log(chalk.cyan(`朋友圈时间线 (${result.timeline.length} 条):\n`))
    for (const item of result.timeline) {
      const ts = item.create_time || item.createTime || item.timestamp
      const time = ts ? new Date(Number(ts) * 1000).toLocaleString('zh-CN') : '未知时间'
      const author = item.username || item.user_name || item.wxid || item.nickname || '未知'
      const content = (item.content || item.text || '').replace(/\n/g, ' ').slice(0, 80)
      console.log(chalk.gray(`[${time}]`) + ` ${chalk.blue(author)}: ${content}`)
    }
  })

snsCmd
  .command('users')
  .description('列出本地缓存中有朋友圈动态的 wxid')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    if (!configService.isConfigured()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
      console.log(chalk.red('\n❌ 还没配置\n  运行: weflow-cli init\n'))
      process.exit(1)
    }
    const conn = await chatService.connect()
    if (!conn.success) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'DATABASE_CONNECTION_FAILED', error: '数据库连接失败' })); process.exit(1) }
      console.log(chalk.red(`\n❌ 数据库连接失败: ${conn.error}\n`))
      process.exit(1)
    }
    if (!chatService.isSnsSupported()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_UNAVAILABLE', error: '当前数据通道不支持朋友圈查询' })); process.exit(1) }
      console.log(chalk.red('\n❌ 当前数据通道不支持朋友圈查询\n'))
      process.exit(1)
    }

    const result = await chatService.getSnsUsernames()
    if (!result.success || !result.usernames || result.usernames.length === 0) {
      if (!result.success) {
        process.exitCode = 1
        if (!opts.json) { console.error(chalk.red('朋友圈用户列表读取失败，无法判断是否有记录')); return }
      }
      if (opts.json) { console.log(JSON.stringify({ success: result.success, usernames: [], error: result.error || null })); return }
      console.log(chalk.gray('本地缓存中无朋友圈动态'))
      return
    }

    if (opts.json) {
      console.log(JSON.stringify({ success: true, usernames: result.usernames }, null, 2))
      return
    }
    console.log(chalk.cyan(`朋友圈用户 (${result.usernames.length}):\n`))
    for (let i = 0; i < result.usernames.length; i++) {
      console.log(`  ${String(i + 1).padStart(3)}. ${result.usernames[i]}`)
    }
  })

snsCmd
  .command('stats')
  .description('朋友圈本地缓存统计')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    if (!configService.isConfigured()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
      console.log(chalk.red('\n❌ 还没配置\n  运行: weflow-cli init\n'))
      process.exit(1)
    }
    const conn = await chatService.connect()
    if (!conn.success) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'DATABASE_CONNECTION_FAILED', error: '数据库连接失败' })); process.exit(1) }
      console.log(chalk.red(`\n❌ 数据库连接失败: ${conn.error}\n`))
      process.exit(1)
    }
    if (!chatService.isSnsSupported()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_UNAVAILABLE', error: '当前数据通道不支持朋友圈查询' })); process.exit(1) }
      console.log(chalk.red('\n❌ 当前数据通道不支持朋友圈查询\n'))
      process.exit(1)
    }

    const myWxid = configService.get('wxid') || undefined
    const result = await chatService.getSnsExportStats(myWxid)
    if (!result.success || !result.data) {
      process.exitCode = 1
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_STATS_FAILED', error: result.error || '获取统计失败' })); return }
      console.log(chalk.gray(`获取统计失败${result.error ? `: ${result.error}` : ''}`))
      return
    }

    const d = result.data
    if (opts.json) {
      console.log(JSON.stringify({ success: true, stats: d }, null, 2))
      return
    }
    console.log(chalk.cyan('朋友圈本地缓存统计:\n'))
    console.log(`  本地缓存动态总数: ${d.totalPosts}`)
    console.log(`  涉及好友数:       ${d.totalFriends}`)
    if (d.myPosts !== null) {
      console.log(`  我的动态数:       ${d.myPosts}`)
    }
    console.log(chalk.gray('\n注: 仅统计本地缓存，需在微信客户端打开朋友圈让数据落盘'))
  })

snsCmd
  .command('comments')
  .description('朋友圈的评论与点赞（来自本地 SnsMessage_tmp3）')
  .option('--tid <id>', '只看这一条动态（SnsTimeLine.tid，也就是评论表里的 feed_id）')
  .option('-n, --limit <number>', '每条动态最多取多少条', '200')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    if (!configService.isConfigured()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'NOT_INITIALIZED', error: '未完成初始化' })); process.exit(1) }
      console.log(chalk.red('\n❌ 还没配置\n  运行: weflow-cli init\n'))
      process.exit(1)
    }
    const conn = await chatService.connect()
    if (!conn.success) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'DATABASE_CONNECTION_FAILED', error: '数据库连接失败' })); process.exit(1) }
      console.log(chalk.red(`\n❌ 数据库连接失败: ${conn.error}\n`))
      process.exit(1)
    }
    if (!chatService.isSnsSupported()) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_UNAVAILABLE', error: '当前数据通道不支持朋友圈查询' })); process.exit(1) }
      console.log(chalk.red('\n❌ 当前数据通道不支持朋友圈查询\n'))
      process.exit(1)
    }

    // 原样当字符串传：feed_id 19 位，Number() 会截断
    const tid = opts.tid === undefined ? undefined : String(opts.tid)
    if (tid !== undefined && !/^-?\d+$/.test(tid)) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'BAD_ARGUMENT', error: '--tid 必须是数字' })); process.exit(1) }
      console.log(chalk.red('✗ --tid 必须是数字（SnsTimeLine.tid）'))
      process.exit(1)
    }
    const limit = parseCliInteger(opts.limit, 'limit', 1, 5000, opts.json)
    const result = await chatService.getSnsComments({ tid, limit })
    if (!result.success) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_COMMENTS_FAILED', error: result.error || '读取评论失败' })); process.exit(1) }
      process.exitCode = 1
      console.log(chalk.gray(`读取评论失败${result.error ? `: ${result.error}` : ''}`))
      return
    }
    const feeds = result.feeds || []
    if (opts.json) {
      console.log(JSON.stringify({ schema: result.schema, success: true, feeds }, null, 2))
      return
    }
    if (feeds.length === 0) {
      console.log(chalk.gray('没有找到评论或点赞（只统计本地已缓存的部分）'))
      return
    }
    console.log(chalk.cyan(`朋友圈评论/点赞（${feeds.length} 条动态）：`))
    for (const feed of feeds.slice(0, 20)) {
      console.log(chalk.white(`  动态 ${feed.feed_id} ｜ 评论 ${feed.comment_count} ｜ 赞 ${feed.like_count}`))
      for (const c of (feed.comments || []).slice(0, 5)) {
        console.log(chalk.gray(`    ${c.from_nickname || c.from_username}: ${String(c.text || '').slice(0, 80)}`))
      }
    }
    console.log(chalk.gray('注: 仅本地已缓存部分；点开朋友圈会让更多数据落盘'))
  })

snsCmd
  .command('media')
  .description('把一条动态的图片/视频落到本地文件（视频是明文 mp4，图片是 V2 解密）')
  .option('--tid <id>', 'SnsTimeLine.tid（必填；sns timeline --json 里有）')
  .option('-o, --out <dir>', '把找到的文件拷到这个目录')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    if (!opts.tid) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'BAD_ARGUMENT', error: '需要 --tid' })); process.exit(1) }
      console.log(chalk.red('✗ 需要 --tid（先跑 `weflow-cli sns timeline --json` 看 tid）'))
      process.exit(1)
    }
    const snsPath = configService.get('snsDbPath')
    const snsKey = configService.get('snsKey')
    const snsSalt = configService.get('snsSalt')
    if (!snsPath || !snsKey || !snsSalt) {
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_NOT_CONFIGURED', error: '缺少 sns.db 配置' })); process.exit(1) }
      console.log(chalk.red('✗ 缺少 sns.db 配置，请先运行 weflow-cli sns capture-key'))
      process.exit(1)
    }
    const { execFile: execFileSns } = await import('child_process')
    const { promisify: promisifySns } = await import('util')
    const argv = [join(resolvePackageRoot(), 'scripts', 'sns_media.py'),
                  '--tid', String(opts.tid)]
    if (opts.out) argv.push('--out', String(opts.out))
    argv.push('--json')
    try {
      const { stdout } = await promisifySns(execFileSns)(getPythonCommand(), argv, {
        timeout: 300_000, maxBuffer: 16 * 1024 * 1024,
        // 密钥走环境变量：argv 会出现在进程列表里（隐私测试盯着这条）
        env: createPythonProcessEnv({
          WEFLOW_OWN_WXID: configService.get('wxid') || '',
          WEFLOW_DB_PATH: snsPath,
          WEFLOW_NT_KEY: snsKey,
          WEFLOW_NT_SALT: snsSalt,
        }),
      })
      const line = String(stdout).trim().split(String.fromCharCode(10)).filter((x) => x.trim()).pop() || '{}'
      const r = JSON.parse(line)
      if (!r.success) {
        if (opts.json) { console.log(JSON.stringify(r)); process.exit(1) }
        console.log(chalk.red(`✗ ${r.error || '解析失败'}`))
        process.exit(1)
      }
      if (opts.json) { console.log(JSON.stringify(r, null, 2)); return }
      console.log(chalk.cyan(`动态 ${r.tid}：${r.nickname || r.username}`))
      console.log(chalk.gray(`  ${String(r.content || '').slice(0, 60)}`))
      console.log(chalk.white(`  媒体 ${r.resolved}/${r.total} 已定位`))
      for (const m of r.media || []) {
        if (!m.resolved) {
          console.log(`  ${chalk.gray('·')} ${String(m.kind).padEnd(6)} ${m.why || '未定位'}`)
          continue
        }
        // 用 `~` 而不是 `✓`：这是按特征（时长/尺寸 + mtime）推断的归属，不是硬关联；
        // 同时把 mtime 距离、候选数、置信度打出来，免得看着像确定证据（复审意见 P1）。
        const bits: string[] = []
        if (typeof m.mtime_delta === 'number') bits.push(`Δ${Math.round(m.mtime_delta)}s`)
        if (typeof m.candidates === 'number' && m.candidates > 1) bits.push(`${m.candidates}候选`)
        if (m.confidence && m.confidence !== 'high') bits.push(`[${m.confidence}]`)
        const where = m.exported || m.path || ''
        console.log(`  ${chalk.yellow('~')} ${String(m.kind).padEnd(6)} ${where}${bits.length ? '  ' + bits.join('  ') : ''}`)
      }
      return
    } catch (e: any) {
      const msg = pythonFailureMessage(e, '解析朋友圈媒体失败')
      if (opts.json) { console.log(JSON.stringify({ success: false, code: 'SNS_MEDIA_FAILED', error: msg })); process.exit(1) }
      console.log(chalk.red(`✗ ${msg}`))
      process.exit(1)
    }
  })

snsCmd
  .command('capture-key')
  .description('从微信进程捕获 sns.db 解密密钥 (需打开微信朋友圈触发)')
  .option('--dry-run', '仅预览，不扫描进程或修改配置')
  .option('--yes', '确认启动人工密钥捕获流程')
  .option('--json', '输出机器可读预览；实际捕获必须在交互终端执行')
  .action(async (opts) => {
    const preview = {
      success: true,
      dryRun: true,
      action: 'sns.capture-key',
      interactiveRequired: true,
      scansProcessMemory: true,
      writesEncryptedConfiguration: true,
    }
    if (opts.dryRun) {
      if (opts.json) console.log(JSON.stringify(preview))
      else console.log(chalk.cyan('捕获预览：需要管理员终端，并由用户在微信中打开朋友圈触发'))
      return
    }
    if (opts.json) {
      console.log(JSON.stringify({ ...preview, success: false, dryRun: false, code: 'INTERACTIVE_REQUIRED' }))
      process.exit(1)
    }
    console.log(chalk.cyan('\n🔑 捕获 sns.db 解密密钥\n'))
    console.log(chalk.yellow('准备工作:'))
    console.log('  1. 确保微信 4.x (Weixin.exe) 已登录运行')
    console.log('  2. 确保当前终端以管理员身份运行')
    console.log('  3. 准备好点击微信中的"朋友圈"标签\n')

    if (!opts.yes) {
      const { confirm } = await prompt([{
        type: 'confirm',
        name: 'confirm',
        message: '准备好了吗？点击确认后请立即打开微信朋友圈',
        default: false,
      }])
      if (!confirm) {
        console.log(chalk.gray('已取消'))
        return
      }
    }

    // Check sns.db path
    let snsPath = configService.get('snsDbPath')
    if (!snsPath) {
      // Auto-detect
      try {
        const ntResult = await NtCore.scan()
        if (ntResult.databases) {
          const snsDb = ntResult.databases.find((db: any) => db.name === 'sns/sns.db')
          if (snsDb) {
            snsPath = snsDb.path
            configService.set('snsDbPath', snsDb.path)
            configService.set('snsSalt', snsDb.salt)
            console.log(chalk.green('✓ 已自动发现 sns.db'))
            console.log(chalk.gray('  数据库位置与盐值: 已识别，未显示'))
          }
        }
      } catch (e) {
        // Ignore scan errors
      }
    }
    if (!snsPath) {
      console.log(chalk.red('\n❌ 未找到 sns.db 路径，请手动设置:'))
      console.log(chalk.gray('  weflow-cli config set snsDbPath <path>'))
      console.log(chalk.gray('  weflow-cli config set snsSalt <32位hex>'))
      return
    }

    // 0) 先用**已配置的共享口令**派生（sns.db 与消息库同一套 PBKDF2 方案，实测首页 HMAC 通过）。
    //    这条路不需要 Hook、不需要点朋友圈，issue #16 里"点了朋友圈也拿不到"的用户大多卡在 Hook。
    console.log(chalk.gray('\n先尝试用共享口令派生（不需要点朋友圈）...'))
    try {
      const { execFile: execFileSyncSns } = await import('child_process')
      const { promisify: promisifySns } = await import('util')
      const snsOut = await promisifySns(execFileSyncSns)(getPythonCommand(), [
        join(resolvePackageRoot(), 'scripts', 'sns_derive_key.py'), '--db', snsPath, '--json',
      ], { timeout: 60_000 })
      const parsed = JSON.parse(String(snsOut.stdout).trim().split('\n').pop() || '{}')
      if (parsed.ok && parsed.key) {
        configService.set('snsDbPath', snsPath)
        configService.set('snsSalt', String(parsed.salt))
        configService.set('snsKey', String(parsed.key))
        console.log(chalk.green('✓ 已用共享口令派生出 sns.db 密钥（不需要点朋友圈）'))
        if (opts.json) console.log(JSON.stringify({ success: true, action: 'sns.capture-key', via: 'passphrase' }))
        return
      }
      console.log(chalk.gray(`  口令派生未命中（${parsed.reason || '未知原因'}），继续尝试扫描`))
    } catch (e: any) {
      console.log(chalk.gray(`  口令派生跳过（${e?.message || e}）`))
    }

    // 先试扫描：sns.db 的密钥同样在进程内存里，命中就不用 Hook、不用点朋友圈、
    // 也不用等那 30 秒。2026-12-06 在 Windows 微信 4.2.1.11 上**实测命中**（无口令、
    // 只靠扫描）——原来这里写着"在已登录的 4.x 上从未成功过"，那是 4.1 时代的结论。
    console.log(chalk.gray('\n先尝试扫描进程内存（不需要点朋友圈）...'))
    const snsScan = await scanKeysViaMemory(90)
    if (snsScan && snsScan.ok && snsScan.keys) {
      let snsSalt = configService.get('snsSalt') || ''
      if (!snsSalt && snsPath && existsSync(snsPath)) {
        try {
          snsSalt = readFileSync(snsPath).subarray(0, 16).toString('hex')
        } catch { /* 读不到就退回 Hook */ }
      }
      const scannedKey = snsSalt ? snsScan.keys[String(snsSalt).toLowerCase()] : ''
      if (scannedKey) {
        configService.set('snsSalt', String(snsSalt).toLowerCase())
        configService.set('snsKey', String(scannedKey))
        console.log(chalk.green('✓ 已从内存扫描到 sns.db 密钥（没有 Hook，也不需要点朋友圈）'))
        if (opts.json) console.log(JSON.stringify({ success: true, action: 'sns.capture-key', via: 'memory-scan' }))
        return
      }
      console.log(chalk.gray('  扫描到了密钥，但这一台的 sns.db 不在其中，继续走 Hook'))
    } else {
      console.log(chalk.gray(`  扫描未命中${snsScan && snsScan.error ? `（${snsScan.error}）` : ''}，继续走 Hook`))
    }

    console.log(chalk.cyan('\n正在 Hook 微信进程...'))
    console.log(chalk.yellow('⚠  请立即在微信中打开"朋友圈"标签！(30 秒内)\n'))

    try {
      const result = await keyService.captureSnsKey(30000, snsPath, (msg) => {
        console.log(chalk.gray(`  ${msg}`))
      })

      if (result.success && result.key) {
        configService.set('snsKey', result.key)
        console.log(chalk.green(`\n✓ 成功捕获 sns.db 密钥!`))
        console.log(chalk.white('  密钥: 已安全保存'))
        console.log(chalk.cyan('\n现在可以使用朋友圈功能:'))
        console.log(chalk.gray('  weflow-cli sns timeline'))
        console.log(chalk.gray('  weflow-cli sns users'))
        console.log(chalk.gray('  weflow-cli sns stats'))
      } else {
        console.log(chalk.red(`\n❌ 捕获失败: ${result.error || '超时'}`))
        console.log(chalk.gray('提示:'))
        console.log(chalk.gray('  1. 确保在 30 秒内打开了朋友圈'))
        console.log(chalk.gray('  2. 如果有多个 wxid 目录，请手动设置 snsDbPath'))
        console.log(chalk.gray('  3. 或手动设置密钥: weflow-cli config set snsKey <64位hex>'))
      }
    } catch (e: any) {
      console.log(chalk.red(`\n❌ 错误: ${e.message}`))
    }
  })

snsCmd
  .command('export')
  .description('导出朋友圈归档（index.html / posts.json / posts.csv / posts.md；--media 把图片视频落盘）')
  .option('-o, --output <dir>', '输出目录', './output/sns')
  .option('-n, --limit <number>', '最多多少条（0=全部）', '0')
  .option('-u, --user <wxid>', '只看某个 wxid（子串匹配）')
  .option('--since <date>', '起始日期 YYYY-MM-DD')
  .option('--until <date>', '结束日期 YYYY-MM-DD')
  .option('--media', '把图片/视频落到 <输出>/media（按特征匹配；失败会如实计数）')
  .option('--media-max <n>', '最多落多少个媒体文件', '200')
  .option('--json', '输出 JSON 格式')
  .action(async (opts) => {
    const { execFile: execFileAsync } = await import('child_process')
    const { promisify: promisifyFn } = await import('util')
    const mediaMax = parseCliInteger(opts.mediaMax, 'media-max', 0, 100000, !!opts.json)
    const argv = [join(resolvePackageRoot(), 'scripts', 'sns_export.py'), '--out', opts.output,
                  '--limit', String(opts.limit)]
    if (opts.media) argv.push('--media', '--media-max', String(mediaMax))
    if (opts.user) argv.push('--user', String(opts.user))
    if (opts.since) argv.push('--since', String(opts.since))
    if (opts.until) argv.push('--until', String(opts.until))
    try {
      const { stdout } = await promisifyFn(execFileAsync)(getPythonCommand(), argv, {
        timeout: 600_000, maxBuffer: 8 * 1024 * 1024, env: createPythonProcessEnv({}),
      })
      const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? '{}'
      const r = JSON.parse(line)
      if (opts.json) {
        console.log(JSON.stringify(r, null, 2))
        if (!r.success) process.exit(1)
        return
      }
      if (!r.success) {
        if (opts.json) console.log(JSON.stringify({ success: false, code: 'SNS_EXPORT_FAILED', error: r.error || '导出失败' }))
        console.log(chalk.red(`✗ ${r.error || '导出失败'}`))
        process.exit(1)
      }
      console.log(chalk.green(`✓ 朋友圈已导出: ${r.path}`))
      console.log(chalk.gray(`  ${r.posts} 条动态 ｜ 媒体地址 ${r.media} 个`))
      if (r.notes) console.log(chalk.gray(`  ${r.notes} 条说明写在 manifest.json 里`))
    } catch (e: any) {
      const msg = pythonFailureMessage(e, '朋友圈导出失败')
      if (opts.json) console.log(JSON.stringify({ success: false, code: 'SNS_EXPORT_FAILED', error: msg }))
      else console.log(chalk.red(`✗ ${msg}`))
      process.exit(1)
    }
  })
}
