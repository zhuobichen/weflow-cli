import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportService } from '../src/services/exportService.js'
import { chatService } from '../src/services/chatService.js'
import { configService } from '../src/services/configService.js'
import type { Message } from '../src/types.js'

test('JSON export reports count and writes the versioned contract', async () => {
  const output = mkdtempSync(join(tmpdir(), 'weflow-export-'))
  const original = chatService.getMessagesInRange
  const messages: Message[] = [{
    localId: 1,
    serverId: 'synthetic-server',
    localType: 1,
    createTime: 1_700_000_000,
    isSend: 1,
    senderUsername: 'synthetic-sender',
    content: 'synthetic content',
    rawContent: 'synthetic content',
    parsedContent: 'synthetic content',
  }]

  try {
    chatService.getMessagesInRange = async () => messages
    const result = await exportService.exportJson('synthetic-session', output, 100, undefined, undefined, 'weflow-v1')
    assert.equal(result.success, true)
    assert.equal(result.count, 1)
    const payload = JSON.parse(readFileSync(result.path!, 'utf8'))
    assert.equal(payload.schema, 'weflow-message/v1')
    assert.equal(payload.messages.length, 1)
    assert.equal(payload.coverage.requestedLimit, 100)
    assert.equal(payload.coverage.returned, 1)
    assert.equal(payload.coverage.mayHaveMore, false)
    assert.equal(payload.coverage.oldestCreateTime, 1_700_000_000)
    assert.equal(payload.coverage.newestCreateTime, 1_700_000_000)

    const rawResult = await exportService.exportJson('synthetic-session', output, 100)
    assert.equal(rawResult.success, true)
    const rawPayload = JSON.parse(readFileSync(rawResult.path!, 'utf8'))
    assert.equal(Array.isArray(rawPayload), true)
    assert.equal(rawPayload[0].messageType, undefined)
  } finally {
    chatService.getMessagesInRange = original
    rmSync(output, { recursive: true, force: true })
  }
})

test('CSV export: BOM + RFC 4180 quoting + English header (2026-12-09)', async () => {
  // 三处都是"看起来能用、实际一打开就坏"的地方：
  // 1) 没有 BOM，Excel 双击打开中文是乱码；
  // 2) 内容里有逗号/引号/换行却不加引号，整张表会错位（一条消息能吃掉后面几十行）；
  // 3) 中文表头在脚本里更难引用，所以用 time,sender,type,content。
  const output = mkdtempSync(join(tmpdir(), 'weflow-export-csv-'))
  const original = chatService.getMessagesInRange
  const messages: Message[] = [
    {
      localId: 1, serverId: 's1', localType: 1, createTime: 1_700_000_000, isSend: 1,
      senderUsername: '', content: 'a,b "quoted"', rawContent: 'a,b "quoted"', parsedContent: 'a,b "quoted"',
    },
    {
      localId: 2, serverId: 's2', localType: 1, createTime: 1_700_000_060, isSend: 0,
      senderUsername: 'synthetic-sender', content: '第一行\n第二行', rawContent: '第一行\n第二行',
      parsedContent: '第一行\n第二行',
    },
  ]
  try {
    chatService.getMessagesInRange = async () => messages
    const result = await exportService.exportCsv('synthetic-session', output, 100)
    assert.equal(result.success, true)
    assert.equal(result.count, 2)

    const raw = readFileSync(result.path!)
    assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM 是 Excel 不豆腐脑的前提')
    const text = raw.toString('utf8').replace(/^\ufeff/, '')
    const lines = text.split('\r\n')
    assert.equal(lines[0], '"time","sender","type","content"', '表头用英文键名（与 Python 侧一样每格加引号）')
    // 逗号与引号被正确转义：`"a,b ""quoted"""`
    assert.ok(text.includes('"a,b ""quoted"""'), `引号/逗号要按 RFC 4180 转义，实际：${lines[1]}`)
    // 换行被包在引号里 —— 所以"两行内容"在文件里是 3 个物理行 + 1 个空尾行
    assert.ok(text.includes('"第一行\n第二行"'), '内容里的换行必须留在引号内')
  } finally {
    chatService.getMessagesInRange = original
    rmSync(output, { recursive: true, force: true })
  }
})

test('TXT/CSV 消费 voice 清单：保留语音文字+附 wav，不当图片（issue #24 语音导出复审 P2）', async () => {
  const output = mkdtempSync(join(tmpdir(), 'weflow-export-voice-'))
  const original = chatService.getMessagesInRange
  const messages: Message[] = [
    {
      localId: 7, serverId: 's7', localType: 34, createTime: 1_700_000_000, isSend: 0,
      senderUsername: 'synthetic-sender', content: '', rawContent: '', parsedContent: '[语音 3″]',
    },
  ]
  try {
    const assets = join(output, 'synthetic-session_assets')
    mkdirSync(assets, { recursive: true })
    writeFileSync(join(assets, 'manifest.json'), JSON.stringify({
      schema: 'weflow-media-manifest/v2',
      messages: { '7:1700000000': { path: 'synthetic-session_assets/voice_7_ab12cd34.wav', kind: 'voice' } },
    }))
    chatService.getMessagesInRange = async () => messages
    const txt = await exportService.exportTxt('synthetic-session', output, 100)
    assert.equal(txt.success, true)
    const txtText = readFileSync(txt.path!, 'utf8')
    assert.ok(txtText.includes('[语音 3″]'), 'txt 保留语音文字')
    assert.ok(txtText.includes('voice_7_ab12cd34.wav'), 'txt 附 wav 路径')
    assert.ok(!txtText.includes('[图片:'), 'voice 不能落成 [图片: …wav]')
    const csv = await exportService.exportCsv('synthetic-session', output, 100)
    assert.equal(csv.success, true)
    const csvText = readFileSync(csv.path!, 'utf8')
    assert.ok(csvText.includes('[语音 3″]') && csvText.includes('voice_7_ab12cd34.wav'), 'csv 同样保留文字+wav')
    assert.ok(!csvText.includes('[图片:'), 'csv voice 不能当图片')
  } finally {
    chatService.getMessagesInRange = original
    rmSync(output, { recursive: true, force: true })
  }
})

test('A2: JSON export keeps readable rows, returns meta, and refuses empty unverified reads', async () => {
  const output = mkdtempSync(join(tmpdir(), 'weflow-export-meta-'))
  const original = (chatService as any).getMessagesInRangeDetailed
  const messages: Message[] = [{
    localId: 1, serverId: 'synthetic-server', localType: 1, createTime: 1_700_000_000,
    isSend: 1, senderUsername: 'synthetic-sender', content: 'synthetic content',
    rawContent: 'synthetic content', parsedContent: 'synthetic content',
  }]
  const failedShard = {
    scanned: 2, opened: 1, failed: 1,
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
      { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
    ],
  }
  try {
    ;(chatService as any).getMessagesInRangeDetailed = async () => ({
      messages,
      shards: failedShard,
      pagination: { limit: 100, offset: 0, returned: 1, mayHaveMore: false },
    })
    const result = await exportService.exportJson('synthetic-session', output, 100)
    assert.equal(result.success, true)
    assert.equal(result.count, 1)
    assert.equal(result.meta?.coverage, 'unverified')
    assert.ok(result.meta?.warnings.includes('SHARD_UNREADABLE'))
    const raw = JSON.parse(readFileSync(result.path!, 'utf8'))
    assert.equal(Array.isArray(raw), true, 'raw JSON file stays a top-level array')
    assert.equal(raw.length, 1)

    ;(chatService as any).getMessagesInRangeDetailed = async () => ({
      messages: [],
      shards: failedShard,
      pagination: { limit: 100, offset: 0, returned: 0, mayHaveMore: false },
    })
    const empty = await exportService.exportJson('synthetic-session', mkdtempSync(join(tmpdir(), 'weflow-export-empty-')), 100)
    assert.equal(empty.success, false)
    assert.equal(empty.code, 'EXPORT_COVERAGE_INCOMPLETE')
    assert.equal(empty.meta?.coverage, 'unverified')
  } finally {
    ;(chatService as any).getMessagesInRangeDetailed = original
    rmSync(output, { recursive: true, force: true })
  }
})

test('A2/M1: JSON export with an explicit read failure returns READ_FAILED and partial meta', async () => {
  const output = mkdtempSync(join(tmpdir(), 'weflow-export-fail-'))
  const original = (chatService as any).getMessagesInRangeDetailed
  try {
    ;(chatService as any).getMessagesInRangeDetailed = async () => ({
      messages: [{
        localId: 1, serverId: 's', localType: 1, createTime: 1_700_000_000, isSend: 1,
        senderUsername: 'x', content: 'x', rawContent: 'x', parsedContent: 'x',
      }],
      failure: { code: 'query-failed', message: 'synthetic read failure', next: 'check' },
      shards: { scanned: 2, opened: 2, failed: 0, items: [
        { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
        { name: 'message_1.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
      ] },
    })
    const r = await exportService.exportJson('synthetic-session', output, 100)
    assert.equal(r.success, false)
    assert.equal(r.code, 'READ_FAILED')
    assert.equal(r.meta?.coverage, 'partial')
    assert.ok(r.meta?.warnings.includes('READ_FAILED'))
  } finally {
    ;(chatService as any).getMessagesInRangeDetailed = original
    rmSync(output, { recursive: true, force: true })
  }
})

test('A2: TXT/CSV/Excel/basic-HTML all return meta and keep readable rows on a degraded read', async () => {
  const out = mkdtempSync(join(tmpdir(), 'weflow-export-formats-'))
  const original = (chatService as any).getMessagesInRangeDetailed
  const messages: Message[] = [
    { localId: 1, serverId: 's1', localType: 1, createTime: 1_700_000_000, isSend: 1,
      senderUsername: 'synthetic-sender', content: '合成内容', rawContent: '合成内容', parsedContent: '合成内容' },
  ]
  const failed = {
    scanned: 2, opened: 1, failed: 1,
    items: [
      { name: 'message_0.db', opened: true, hasTalkerTable: true, rowsForTalker: 1, reason: null },
      { name: 'message_1.db', opened: false, hasTalkerTable: null, rowsForTalker: null, reason: 'OPEN_FAILED' },
    ],
  }
  try {
    ;(chatService as any).getMessagesInRangeDetailed = async () => ({
      messages, shards: failed,
      pagination: { limit: 100, offset: 0, returned: 1, mayHaveMore: false },
    })
    for (const [name, call] of [
      ['txt', () => exportService.exportTxt('synthetic-session', out, 100)],
      ['csv', () => exportService.exportCsv('synthetic-session', out, 100)],
      ['excel', () => exportService.exportExcel('synthetic-session', out, 100)],
      ['basic-html', () => (exportService as any).exportHtmlBasic('synthetic-session', out, 100)],
    ] as Array<[string, () => Promise<any>]>) {
      const r = await call()
      assert.equal(r.success, true, `${name}: ${r.error}`)
      assert.equal(r.count, 1, name)
      assert.equal(r.meta?.coverage, 'unverified', name)
      assert.ok(r.meta?.warnings.includes('SHARD_UNREADABLE'), name)
      assert.ok(readFileSync(r.path!, 'utf8').length > 0 || r.path!.endsWith('.xlsx'), name)
    }

    ;(chatService as any).getMessagesInRangeDetailed = async () => ({
      messages: [], shards: failed,
      pagination: { limit: 100, offset: 0, returned: 0, mayHaveMore: false },
    })
    for (const [name, call] of [
      ['txt', () => exportService.exportTxt('synthetic-session', out, 100)],
      ['csv', () => exportService.exportCsv('synthetic-session', out, 100)],
    ] as Array<[string, () => Promise<any>]>) {
      const r = await call()
      assert.equal(r.success, false, name)
      assert.equal(r.code, 'EXPORT_COVERAGE_INCOMPLETE', name)
      assert.equal(r.meta?.coverage, 'unverified', name)
    }
  } finally {
    ;(chatService as any).getMessagesInRangeDetailed = original
    rmSync(out, { recursive: true, force: true })
  }
})

test('readVisibility：隐藏会话或空白 talker 在 exportHtml / exportMarkdown / extractMedia 入口即被拒绝且不建输出目录', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'weflow-export-vis-'))
  const out = join(base, 'should-not-exist')
  const origGet = configService.get.bind(configService)
  t.mock.method(configService, 'get', (key: string) => (key === 'readVisibility' ? 'whitelist' : origGet(key as any)))
  t.mock.method(configService, 'getWhitelistEntries', () => [{ wxid: 'wxid_visible', addedAt: 1 }])
  t.mock.method(configService, 'getBlacklistEntries', () => [{ wxid: 'wxid_blocked', addedAt: 1 }])
  try {
    for (const [label, call] of [
      ['html-blocked', () => exportService.exportHtml('wxid_blocked', out, 100, '', undefined, undefined, true)],
      ['html-unlisted', () => exportService.exportHtml('wxid_other', out, 100, '', undefined, undefined, true)],
      ['html-blank', () => exportService.exportHtml('   ', out, 100, '', undefined, undefined, true)],
      ['markdown-blocked', () => exportService.exportMarkdown('wxid_blocked', out, 100, '', undefined, undefined, true)],
      ['media-blocked', () => exportService.extractMedia('wxid_blocked', out, true)],
    ] as Array<[string, () => Promise<any>]>) {
      const r = await call()
      assert.equal(r.success, false, label)
      assert.equal(r.error, '未找到消息', label)
    }
    assert.equal(existsSync(out), false, '被隐藏的富导出不应创建输出目录')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
