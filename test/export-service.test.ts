import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportService } from '../src/services/exportService.js'
import { chatService } from '../src/services/chatService.js'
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
