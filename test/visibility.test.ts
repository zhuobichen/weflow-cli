import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  describeReadVisibility,
  filterVisible,
  isTalkerVisible,
  normalizeReadVisibilityMode,
  type ReadVisibilityState,
} from '../src/services/visibilityService.js'
import { ChatService, chatService } from '../src/services/chatService.js'
import { configService, type ListEntry } from '../src/services/configService.js'
import { whitelistService } from '../src/services/whitelistService.js'
import { resolveListTarget } from '../src/utils/talkerUtils.js'

function state(mode: any, allowed: string[] = [], blocked: string[] = []): ReadVisibilityState {
  return { mode, allowed: new Set(allowed), blocked: new Set(blocked) }
}

test('readVisibility：off 不过滤；blacklist 隐藏；whitelist 只显示白名单且黑名单优先', () => {
  assert.equal(normalizeReadVisibilityMode('off'), 'off')
  assert.equal(normalizeReadVisibilityMode('block'), 'blacklist')
  assert.equal(normalizeReadVisibilityMode('allow'), 'whitelist')
  assert.equal(normalizeReadVisibilityMode('nonsense'), 'off')

  assert.equal(isTalkerVisible('wxid_a', state('off')), true)
  assert.equal(isTalkerVisible('wxid_a', state('blacklist', [], ['wxid_a'])), false)
  assert.equal(isTalkerVisible('wxid_b', state('blacklist', [], ['wxid_a'])), true)
  assert.equal(isTalkerVisible('wxid_a', state('whitelist', ['wxid_a'], [])), true)
  assert.equal(isTalkerVisible('wxid_b', state('whitelist', ['wxid_a'], [])), false)
  assert.equal(isTalkerVisible('wxid_a', state('whitelist', ['wxid_a'], ['wxid_a'])), false)
  assert.equal(isTalkerVisible('wxid_b', state('whitelist', [], [])), false, '空白名单 fail closed')
  assert.equal(isTalkerVisible('', state('whitelist', ['wxid_a'], [])), true)
})

test('readVisibility：过滤按 canonical wxid，不按显示名子串', () => {
  const items = [
    { username: 'wxid_a', displayName: '联系人A' },
    { username: 'wxid_b', displayName: '联系人B' },
  ]
  const visible = filterVisible(items, item => item.username, state('blacklist', [], ['wxid_a']))
  assert.deepEqual(visible.map(x => x.username), ['wxid_b'])
  // Display-name text alone is never a match key: a blocked wxid stays blocked
  // even if another chat's display name contains the same substring.
  assert.equal(isTalkerVisible('wxid_a2', state('blacklist', [], ['wxid_a'])), true)
  assert.match(describeReadVisibility(state('whitelist', ['wxid_a'], ['wxid_b'])), /whitelist/)
})

test('listTargetCandidates：不受 readVisibility 限制，仅返回最小标识字段且不按 summary 匹配', async (t) => {
  const rawSessions = [
    { username: 'wxid_allow', type: 1, unreadCount: 0, summary: '普通消息', sortTimestamp: 3, lastTimestamp: 3, displayName: '同事A' },
    { username: 'wxid_hidden', type: 1, unreadCount: 0, summary: '秘密关键词XYZ', sortTimestamp: 2, lastTimestamp: 2, displayName: '好友B' },
    { username: 'wxid_blocked', type: 1, unreadCount: 0, summary: '隐藏摘要', sortTimestamp: 1, lastTimestamp: 1, displayName: '家人C' },
  ]

  let mode = 'whitelist'
  let wl: ListEntry[] = []
  let bl: ListEntry[] = [{ wxid: 'wxid_blocked', displayName: '家人C' }]
  const origGet = configService.get.bind(configService)
  t.mock.method(configService, 'get', (key: any) => key === 'readVisibility' ? mode : origGet(key))
  t.mock.method(configService, 'getWhitelistEntries', () => wl)
  t.mock.method(configService, 'getBlacklistEntries', () => bl)
  t.mock.method(configService, 'getBlacklist', () => bl.map(e => e.wxid))

  const svc: any = new ChatService()
  svc.connected = true
  svc.activeVersion = '4.x'
  let getSessionsCalls = 0
  svc.ntCore = {
    getSessions: async (keyword?: string) => {
      getSessionsCalls += 1
      const kw = String(keyword || '').toLowerCase()
      const rows = kw
        ? rawSessions.filter(s => (s.username + s.displayName + s.summary).toLowerCase().includes(kw))
        : rawSessions
      return { success: true, sessions: rows }
    },
  }

  // 空白名单下普通读侧 listSessions 必须继续 fail closed
  assert.deepEqual(await svc.listSessions(), [])

  // 空白关键字必须直接返回空数组，不触碰数据库、不枚举隐藏会话
  const callsBeforeBlank = getSessionsCalls
  assert.deepEqual(await svc.listTargetCandidates(''), [])
  assert.deepEqual(await svc.listTargetCandidates('   '), [])
  assert.equal(getSessionsCalls, callsBeforeBlank)

  // 名单候选查询可以找到未入白名单及黑名单目标，且不返回 summary 字段
  const byName = await svc.listTargetCandidates('好友B', 50)
  assert.deepEqual(byName, [{ username: 'wxid_hidden', displayName: '好友B' }])
  assert.deepEqual(Object.keys(byName[0]).sort(), ['displayName', 'username'])

  // 仅命中隐藏会话 summary 的关键字必须被丢弃，防止通过名单命令探测消息正文
  assert.deepEqual(await svc.listTargetCandidates('秘密关键词XYZ', 50), [])

  // 黑名单模式下已拉黑目标仍可解析，便于 whitelist add 命中 TARGET_BLOCKED 或 blacklist add 报已在名单
  mode = 'blacklist'
  const blockedHit = await svc.listTargetCandidates('家人C', 50)
  assert.deepEqual(blockedHit, [{ username: 'wxid_blocked', displayName: '家人C' }])
})

test('resolveListTarget：空白规范化、可见序号、超 50 候选精确重名校验与畸形括号处理', async (t) => {
  let visibleSessions: any[] = []
  const largeMatches: Array<{ username: string; displayName: string }> = [
    { username: 'wxid_alex_1', displayName: 'Alex' },
    ...Array.from({ length: 49 }, (_, i) => ({
      username: `wxid_alex_extra_${i + 1}`,
      displayName: `Alex${i + 1}`,
    })),
    { username: 'wxid_alex_51', displayName: 'Alex' },
    ...Array.from({ length: 50 }, (_, i) => ({
      username: `wxid_tail_prefix_${i + 1}`,
      displayName: `TargetTail${i + 1}`,
    })),
    { username: 'wxid_tail_exact_51', displayName: 'TargetTail' },
  ]
  const candidateRows: Array<{ username: string; displayName: string }> = [
    { username: 'wxid_hidden', displayName: 'A 1 B' },
    { username: 'wxid_zhang1', displayName: '张三' },
    { username: 'wxid_zhang2', displayName: '张三丰' },
    { username: 'wxid_dup1', displayName: '重名同学' },
    { username: 'wxid_dup2', displayName: '重名同学' },
    ...largeMatches,
  ]
  let listSessionsCalls = 0
  let listCandidatesCalls = 0

  t.mock.method(chatService, 'listSessions', async () => {
    listSessionsCalls += 1
    return visibleSessions
  })
  t.mock.method(chatService, 'listTargetCandidates', async (keyword: string, limit?: number) => {
    listCandidatesCalls += 1
    const kw = String(keyword || '').trim().toLowerCase()
    if (!kw) return []
    const matched = candidateRows.filter(c =>
      c.username.toLowerCase().includes(kw) || c.displayName.toLowerCase().includes(kw),
    )
    return typeof limit === 'number' && limit > 0 ? matched.slice(0, limit) : matched
  })

  // 1. 空字符串 / 纯空白必须拒绝，且不触碰数据库
  await assert.rejects(() => resolveListTarget('', { interactive: false }), /不能为空/)
  await assert.rejects(() => resolveListTarget('   ', { interactive: false }), /不能为空/)
  assert.equal(listSessionsCalls, 0)
  assert.equal(listCandidatesCalls, 0)

  // 2. 显式 ID（含前后空白与 Bot 会话 ID）规范去空白并直通，不触碰数据库
  assert.deepEqual(await resolveListTarget('  wxid_direct  ', { interactive: false }), {
    wxid: 'wxid_direct',
    displayName: undefined,
  })
  assert.deepEqual(await resolveListTarget('  peer@im.wechat  ', { interactive: false }), {
    wxid: 'peer@im.wechat',
    displayName: 'peer@im.wechat',
  })
  assert.equal(listSessionsCalls, 0)
  assert.equal(listCandidatesCalls, 0)

  // 3. 带空白的纯数字序号同样走可见 listSessions，不能落到隐藏名称 "A 1 B"
  await assert.rejects(
    () => resolveListTarget(' 1 ', { interactive: false }),
    /序号 1 超出范围，共 0 个会话/,
  )
  await assert.rejects(
    () => resolveListTarget(' [1] ', { interactive: false }),
    /序号 \[1\] 超出范围，共 0 个会话/,
  )
  assert.equal(listCandidatesCalls, 0)

  // 畸形半边括号不当序号解析（按普通名称找不到）
  await assert.rejects(() => resolveListTarget('[1', { interactive: false }), /找不到 "\[1"/)
  await assert.rejects(() => resolveListTarget('1]', { interactive: false }), /找不到 "1\]"/)

  // 4. 可见列表为空时，按昵称仍可解析隐藏会话
  const byName = await resolveListTarget(' A 1 B ', { interactive: false })
  assert.deepEqual(byName, { wxid: 'wxid_hidden', displayName: 'A 1 B' })

  // 5. 精确显示名唯一时，不受前缀重叠候选（张三 vs 张三丰）干扰
  const exactUnique = await resolveListTarget('张三', { interactive: false })
  assert.deepEqual(exactUnique, { wxid: 'wxid_zhang1', displayName: '张三' })

  // 6. 精确重名时（含跨越 50 条位置 1 与位置 51 的重名），必须拒绝并列出双方候选，不静默错选
  await assert.rejects(
    () => resolveListTarget('重名同学', { interactive: false }),
    /会话名称不唯一.*wxid_dup1.*wxid_dup2/,
  )
  await assert.rejects(
    () => resolveListTarget('Alex', { interactive: false }),
    /会话名称不唯一.*wxid_alex_1.*wxid_alex_51/,
  )

  // 7. 排在 50 条前缀匹配之后的唯一精确显示名仍能准确命中
  const exactAt51 = await resolveListTarget('TargetTail', { interactive: false })
  assert.deepEqual(exactAt51, { wxid: 'wxid_tail_exact_51', displayName: 'TargetTail' })

  // 8. 数字序号对齐可见列表
  visibleSessions = [{ username: 'wxid_visible_1', displayName: '可见会话1' }]
  const byIndex = await resolveListTarget(' [1] ', { interactive: false })
  assert.deepEqual(byIndex, { wxid: 'wxid_visible_1', displayName: '可见会话1', fromIndex: true })

  // 9. CLI 包装器在 --json（quiet=true, nonInteractive=true）遇到重名时：输出恰好一份 JSON 并 exit(1)
  const { resolveListTarget: resolveListTargetCli } = await import('../bin/cliShared.js')
  const stdoutLines: string[] = []
  let exitCode: number | undefined
  t.mock.method(console, 'log', (msg: unknown) => { stdoutLines.push(String(msg)) })
  t.mock.method(process, 'exit', ((code?: number) => {
    exitCode = code
    throw new Error('__EXIT__')
  }) as any)
  await assert.rejects(() => resolveListTargetCli('重名同学', true, true), /__EXIT__/)
  assert.equal(exitCode, 1)
  assert.equal(stdoutLines.length, 1)
  const errBody = JSON.parse(stdoutLines[0])
  assert.equal(errBody.success, false)
  assert.equal(errBody.code, 'TALKER_RESOLUTION_FAILED')
  assert.match(String(errBody.error), /wxid_dup1.*wxid_dup2/)
})

test('whitelistService：空白名单可见性按昵称增删，且双视图分歧与冲突不破坏无关目标权限', async (t) => {
  let wlEntries: ListEntry[] = []
  let wlLegacy: string[] = []
  let blEntries: ListEntry[] = []
  let blLegacy: string[] = []

  t.mock.method(configService, 'getWhitelistEntries', () => wlEntries)
  t.mock.method(configService, 'getWhitelist', () => wlLegacy)
  t.mock.method(configService, 'setWhitelistEntries', (next: ListEntry[], nextLegacy?: string[]) => {
    wlEntries = next.map(e => ({ ...e }))
    wlLegacy = nextLegacy ? [...nextLegacy] : next.map(e => e.wxid)
  })
  t.mock.method(configService, 'getBlacklistEntries', () => blEntries)
  t.mock.method(configService, 'getBlacklist', () => blLegacy)
  t.mock.method(configService, 'setBlacklistEntries', (next: ListEntry[]) => {
    blEntries = next.map(e => ({ ...e }))
    blLegacy = next.map(e => e.wxid)
  })
  t.mock.method(chatService, 'listTargetCandidates', async (keyword: string) => {
    const all = [
      { username: 'wxid_hidden', displayName: '好友B' },
      { username: 'wxid_to_block', displayName: '屏蔽对象' },
    ]
    const kw = String(keyword || '').trim().toLowerCase()
    if (!kw) return []
    return all.filter(c => c.username.toLowerCase().includes(kw) || c.displayName.toLowerCase().includes(kw))
  })

  // 1. 空白输入不改配置
  const emptyAdd = await whitelistService.add('   ')
  assert.equal(emptyAdd.success, false)
  assert.deepEqual(wlEntries, [])

  // 2. 按昵称增删与 Bot ID 拉黑（带前后空白也会规范化）
  const added = await whitelistService.add('好友B')
  assert.deepEqual(added, { success: true, wxid: 'wxid_hidden', displayName: '好友B' })
  assert.equal(whitelistService.hasCompleteWhitelistEntry('wxid_hidden'), true)

  const blocked = await whitelistService.block('屏蔽对象', '隐私')
  assert.deepEqual(blocked, { success: true, wxid: 'wxid_to_block', displayName: '屏蔽对象' })
  assert.equal(whitelistService.hasBlacklistEntry('wxid_to_block'), true)

  const blockedBot = await whitelistService.block(' peer@im.wechat ')
  assert.deepEqual(blockedBot, { success: true, wxid: 'peer@im.wechat', displayName: 'peer@im.wechat' })

  // 3. 手工分歧：blacklist=['a','b'] 但 blacklistEntries=[]，且 whitelist 含 'b'
  wlEntries = [{ wxid: 'b', displayName: '联系人B' }]
  wlLegacy = ['b']
  blEntries = []
  blLegacy = ['a', 'b']
  assert.equal(whitelistService.isBlocked('a'), true)
  assert.equal(whitelistService.isBlocked('b'), true)
  assert.equal(whitelistService.isAllowed('b'), false)

  // 拉黑已有旧项 a 或新增 c，绝不能把无关的 b 静默解封
  assert.equal((await whitelistService.block('wxid_new_c')).success, true)
  assert.equal(whitelistService.isBlocked('a'), true)
  assert.equal(whitelistService.isBlocked('b'), true)
  assert.equal(whitelistService.isAllowed('b'), false)
  assert.equal(whitelistService.isBlocked('wxid_new_c'), true)
  assert.deepEqual(blLegacy.slice().sort(), ['a', 'b', 'wxid_new_c'])

  // 解除 a 后，b 依然保持拉黑
  assert.equal(whitelistService.unblock('a'), true)
  assert.equal(whitelistService.isBlocked('a'), false)
  assert.equal(whitelistService.isBlocked('b'), true)
  assert.equal(whitelistService.isAllowed('b'), false)

  // 4. 手工分歧：whitelist=['wxid_legacy_x'] 与 whitelistEntries=[{wxid:'wxid_entry_a'}] 互不相交
  wlEntries = [{ wxid: 'wxid_entry_a', displayName: '仅条目A' }]
  wlLegacy = ['wxid_legacy_x']
  blEntries = []
  blLegacy = []
  assert.equal(whitelistService.isAllowed('wxid_legacy_x'), true)
  assert.equal(whitelistService.isAllowed('wxid_entry_a'), false)
  assert.equal(whitelistService.hasCompleteWhitelistEntry('wxid_entry_a'), false)

  // 添加无关目标 wxid_new：不能静默给 wxid_entry_a 授发送权，也不能撤掉 wxid_legacy_x 的发送权
  assert.equal((await whitelistService.add('wxid_new')).success, true)
  assert.equal(whitelistService.isAllowed('wxid_new'), true)
  assert.equal(whitelistService.isAllowed('wxid_legacy_x'), true)
  assert.equal(whitelistService.isAllowed('wxid_entry_a'), false)

  // 显式确认添加 wxid_entry_a：仅把 wxid_entry_a 补齐到双视图，不破坏 wxid_legacy_x
  assert.equal((await whitelistService.add('wxid_entry_a')).success, true)
  assert.equal(whitelistService.isAllowed('wxid_entry_a'), true)
  assert.equal(whitelistService.hasCompleteWhitelistEntry('wxid_entry_a'), true)
  assert.equal(whitelistService.isAllowed('wxid_legacy_x'), true)

  // 移除仅存在于旧数组的 wxid_legacy_x：仅删 wxid_legacy_x，保留其余项
  assert.equal(whitelistService.hasWhitelistEntry('wxid_legacy_x'), true)
  assert.equal(whitelistService.remove('wxid_legacy_x'), true)
  assert.equal(whitelistService.isAllowed('wxid_legacy_x'), false)
  assert.equal(whitelistService.isAllowed('wxid_entry_a'), true)

  // 5. 同时存在于白/黑名单的冲突项：发送拒绝，但可从白名单移除且黑名单保留
  wlEntries = [{ wxid: 'wxid_dup', displayName: '冲突项' }]
  wlLegacy = ['wxid_dup']
  blEntries = [{ wxid: 'wxid_dup', displayName: '冲突项' }]
  blLegacy = ['wxid_dup']
  assert.equal(whitelistService.isAllowed('wxid_dup'), false)
  assert.equal(whitelistService.isBlocked('wxid_dup'), true)
  assert.equal(whitelistService.hasWhitelistEntry('wxid_dup'), true)
  assert.equal(whitelistService.remove('wxid_dup'), true)
  assert.equal(whitelistService.hasWhitelistEntry('wxid_dup'), false)
  assert.equal(whitelistService.hasBlacklistEntry('wxid_dup'), true)

  // 6. 黑名单存在重复结构化条目与空白变体时：元数据合并、lookupName/getBlacklist 一致，且 unblock 一次清除后读写可见性同步恢复
  const origGet = configService.get.bind(configService)
  t.mock.method(configService, 'get', (key: any) => key === 'readVisibility' ? 'blacklist' : origGet(key))
  blEntries = [
    { wxid: 'wxid_dup_a' },
    { wxid: ' wxid_dup_a ', displayName: '重复A', reason: '二次写入' },
    { wxid: 'wxid_keep_b', displayName: '保留B' },
  ]
  blLegacy = [' wxid_dup_a ', 'peer@im.wechat', ' peer@im.wechat ']
  const mergedEntries = whitelistService.getBlacklistEntries()
  assert.deepEqual(whitelistService.getBlacklist(), ['wxid_dup_a', 'wxid_keep_b', 'peer@im.wechat'])
  assert.deepEqual(
    mergedEntries.find(e => e.wxid === 'wxid_dup_a'),
    { wxid: 'wxid_dup_a', displayName: '重复A', reason: '二次写入' },
  )
  assert.equal(whitelistService.lookupName('wxid_dup_a'), '重复A')
  assert.equal(isTalkerVisible('wxid_dup_a'), false)
  assert.equal(isTalkerVisible('peer@im.wechat'), false)
  assert.equal(isTalkerVisible('wxid_other_visible'), true)

  assert.equal(whitelistService.unblock('wxid_dup_a'), true)
  assert.equal(whitelistService.isBlocked('wxid_dup_a'), false)
  assert.equal(isTalkerVisible('wxid_dup_a'), true)
  assert.equal(whitelistService.isBlocked('wxid_keep_b'), true)

  assert.equal(whitelistService.unblock(' peer@im.wechat '), true)
  assert.equal(whitelistService.isBlocked('peer@im.wechat'), false)
  assert.equal(isTalkerVisible('peer@im.wechat'), true)
  assert.deepEqual(blLegacy, ['wxid_keep_b'])
  assert.deepEqual(blEntries.map(e => e.wxid), ['wxid_keep_b'])
})

test('CLI whitelist/blacklist：空白拒绝、Bot ID 规范化、冲突与双视图分歧落盘验证', () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-list-conflict-'))
  const cfgDir = join(home, '.weflow-cli')
  const cfgPath = join(cfgDir, 'config.json')
  const runCli = (args: string[]) => spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  })

  try {
    mkdirSync(cfgDir, { recursive: true })

    // 场景 A：空字符串与纯空白输入在 --json 下稳定返回单份 JSON 错误并退出 1
    for (const group of ['whitelist', 'blacklist']) {
      for (const badTarget of ['', '   ']) {
        const res = runCli([group, 'add', badTarget, '--dry-run', '--json'])
        assert.equal(res.status, 1, `${group} add ${JSON.stringify(badTarget)} should exit 1`)
        const body = JSON.parse(res.stdout)
        assert.equal(body.success, false)
        assert.equal(body.code, 'TALKER_RESOLUTION_FAILED')
      }
    }

    // 场景 B：手工冲突（同时在白/黑名单）+ 仅条目白名单（whitelist=[]）+ 仅旧数组黑名单（blacklistEntries=[]）
    writeFileSync(cfgPath, JSON.stringify({
      readVisibility: 'whitelist',
      whitelist: ['wxid_dup', 'wxid_keep_b'],
      blacklist: ['wxid_dup', 'wxid_legacy_a', 'wxid_keep_b'],
      whitelistEntries: [
        { wxid: 'wxid_dup', displayName: '冲突项' },
        { wxid: 'wxid_entry_only', displayName: '仅条目目标' },
        { wxid: 'wxid_entry_unrelated', displayName: '无关仅条目' },
        { wxid: 'wxid_keep_b', displayName: '保留拉黑B' },
      ],
      blacklistEntries: [{ wxid: 'wxid_dup', displayName: '冲突项' }],
    }, null, 2), 'utf8')

    // 同时在黑白名单时，whitelist add 必须优先报 TARGET_BLOCKED，而非误报"已在白名单中"
    const reAdd = runCli(['whitelist', 'add', 'wxid_dup', '--yes', '--json'])
    assert.equal(reAdd.status, 1, reAdd.stderr || reAdd.stdout)
    assert.equal(JSON.parse(reAdd.stdout).code, 'TARGET_BLOCKED')

    // 仅存在于 whitelistEntries（不在 whitelist）的目标：不带 --yes 需确认；带 --yes 补齐且不授无关目标权限
    const needConfirm = runCli(['whitelist', 'add', 'wxid_entry_only', '--json'])
    assert.equal(needConfirm.status, 1, needConfirm.stderr || needConfirm.stdout)
    assert.equal(JSON.parse(needConfirm.stdout).code, 'CONFIRMATION_REQUIRED')

    const reconcileAdd = runCli(['whitelist', 'add', 'wxid_entry_only', '--yes', '--json'])
    assert.equal(reconcileAdd.status, 0, reconcileAdd.stderr || reconcileAdd.stdout)
    assert.equal(JSON.parse(reconcileAdd.stdout).changed, true)
    let saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.equal(saved.whitelist.includes('wxid_entry_only'), true)
    assert.equal(saved.whitelist.includes('wxid_entry_unrelated'), false, '不得把无关的仅条目白名单静默授发送权')

    // whitelist rm 必须能删掉被黑名单遮住的白名单残留条目
    const rmRes = runCli(['whitelist', 'rm', 'wxid_dup', '--yes', '--json'])
    assert.equal(rmRes.status, 0, rmRes.stderr || rmRes.stdout)
    assert.equal(JSON.parse(rmRes.stdout).changed, true)
    saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.equal(saved.whitelist.includes('wxid_dup'), false)
    assert.equal(saved.whitelistEntries.some((e: ListEntry) => e.wxid === 'wxid_dup'), false)

    // 仅旧数组中的黑名单项：blacklist add 已存在项返回 changed=false 且不丢失 wxid_keep_b；blacklist rm 可正常移除
    const blDup = runCli(['blacklist', 'add', 'wxid_legacy_a', '--yes', '--json'])
    assert.equal(blDup.status, 0, blDup.stderr || blDup.stdout)
    assert.equal(JSON.parse(blDup.stdout).changed, false)

    const blBot = runCli(['blacklist', 'add', '  peer@im.wechat  ', '--yes', '--json'])
    assert.equal(blBot.status, 0, blBot.stderr || blBot.stdout)
    const blBody = JSON.parse(blBot.stdout)
    assert.equal(blBody.success, true)
    assert.equal(blBody.changed, true)
    assert.equal(blBody.target.wxid, 'peer@im.wechat')

    saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.equal(saved.blacklist.includes('wxid_legacy_a'), true)
    assert.equal(saved.blacklist.includes('wxid_keep_b'), true, '新增黑名单不能静默解封旧数组里的其他目标')
    assert.equal(saved.blacklist.includes('peer@im.wechat'), true)

    const blRm = runCli(['blacklist', 'rm', 'wxid_legacy_a', '--yes', '--json'])
    assert.equal(blRm.status, 0, blRm.stderr || blRm.stdout)
    assert.equal(JSON.parse(blRm.stdout).changed, true)
    saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.equal(saved.blacklist.includes('wxid_legacy_a'), false)
    assert.equal(saved.blacklistEntries.some((e: ListEntry) => e.wxid === 'wxid_legacy_a'), false)
    assert.equal(saved.blacklist.includes('wxid_keep_b'), true)

    // 场景 C：纯旧版配置（无 whitelistEntries / blacklistEntries 键，且含重复黑名单 ID）同样一次清除所有重复项
    writeFileSync(cfgPath, JSON.stringify({
      readVisibility: 'blacklist',
      whitelist: ['wxid_old_w'],
      blacklist: ['wxid_old_b', 'wxid_old_b', 'wxid_keep_old'],
    }, null, 2), 'utf8')
    const rmOldBl = runCli(['blacklist', 'rm', 'wxid_old_b', '--yes', '--json'])
    assert.equal(rmOldBl.status, 0, rmOldBl.stderr || rmOldBl.stdout)
    const rmOldWl = runCli(['whitelist', 'rm', 'wxid_old_w', '--yes', '--json'])
    assert.equal(rmOldWl.status, 0, rmOldWl.stderr || rmOldWl.stdout)
    saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.deepEqual(saved.blacklist, ['wxid_keep_old'])
    assert.deepEqual(saved.blacklistEntries.map((e: ListEntry) => e.wxid), ['wxid_keep_old'])
    assert.deepEqual(saved.whitelist, [])
    assert.deepEqual(saved.whitelistEntries, [])

    // 场景 D：重复结构化 blacklistEntries + 空白变体：--dry-run 预览能取到合并后的 displayName，rm 后彻底清除
    writeFileSync(cfgPath, JSON.stringify({
      readVisibility: 'blacklist',
      blacklist: ['wxid_struct_dup', ' wxid_struct_dup '],
      blacklistEntries: [
        { wxid: 'wxid_struct_dup' },
        { wxid: ' wxid_struct_dup ', displayName: '合并昵称' },
        { wxid: 'wxid_keep_struct', displayName: '保留项' },
      ],
    }, null, 2), 'utf8')
    const rmPreview = runCli(['blacklist', 'rm', 'wxid_struct_dup', '--dry-run', '--json'])
    assert.equal(rmPreview.status, 0, rmPreview.stderr || rmPreview.stdout)
    assert.equal(JSON.parse(rmPreview.stdout).target.displayName, '合并昵称')

    const rmStruct = runCli(['blacklist', 'rm', 'wxid_struct_dup', '--yes', '--json'])
    assert.equal(rmStruct.status, 0, rmStruct.stderr || rmStruct.stdout)
    saved = JSON.parse(readFileSync(cfgPath, 'utf8'))
    assert.deepEqual(saved.blacklist, ['wxid_keep_struct'])
    assert.deepEqual(saved.blacklistEntries.map((e: ListEntry) => e.wxid), ['wxid_keep_struct'])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
