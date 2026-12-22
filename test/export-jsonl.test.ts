/**
 * JSONL 导出 + 增量/续传/媒体补齐（生态调研 P0-5）。
 * 纯函数（过滤边界、补 media、sha）之外，用打桩的 chatService.getMessagesInRange 跑
 * exportService.exportJsonl 的：首次增量、resume 边界去重、已有文件拒绝、文件被改 sha 拒绝、
 * from/to 不一致拒绝、retryMedia 补字段；以及 CLI 把非 jsonl 的 --incremental 拒绝。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  exportService,
  fillJsonlMedia,
  filterIncrementalMessages,
  jsonlCheckpointPath,
  sha256File,
} from '../src/services/exportService.js'
import { chatService } from '../src/services/chatService.js'
import { messageIdentity } from '../src/services/syncService.js'

const TALKER = 'wxid_fake_user'

function msg(localId: number, createTime: number, serverId = String(localId)): any {
  return {
    localId, serverId, localType: 1, createTime, isSend: 0,
    senderUsername: 'wxid_a', content: `m${localId}`, rawContent: `m${localId}`, parsedContent: `m${localId}`,
  }
}

test('filterIncrementalMessages：边界时间窗按 identity 去重', () => {
  const m1 = msg(1, 100), m2 = msg(2, 200), m3 = msg(3, 200)
  const boundary = [messageIdentity('weflow-export-jsonl', TALKER, m2)]
  const out = filterIncrementalMessages([m1, m2, m3], TALKER, { lastCreateTime: 200, boundary })
  assert.deepEqual(out.map(m => m.localId), [3], '已写过的边界消息被滤掉，新边界消息与更晚的保留')
  assert.deepEqual(filterIncrementalMessages([m1], TALKER, { lastCreateTime: 100, boundary: [] }), [m1])
})

test('fillJsonlMedia：只给没有 media 的行补，非法行原样保留', () => {
  const manifest = {
    '1:100': { path: 'assets/a.jpg', kind: 'image' as const },
    '2:200': { path: 'assets/b.pdf', kind: 'file' as const, name: 'b.pdf' },
  }
  const text = [JSON.stringify(msg(1, 100)), JSON.stringify(msg(2, 200)), 'not-json'].join('\n') + '\n'
  const filled = fillJsonlMedia(text, manifest)
  assert.equal(filled.updated, 2)
  const lines = filled.text.trim().split('\n')
  const a = JSON.parse(lines[0]), b = JSON.parse(lines[1])
  assert.equal(a.media, 'assets/a.jpg')
  assert.equal(a.mediaKind, 'image')
  assert.equal(b.media, 'assets/b.pdf')
  assert.equal(b.mediaKind, 'file')
  assert.equal(b.mediaName, 'b.pdf')
  assert.equal(lines[2], 'not-json')
  const again = fillJsonlMedia(filled.text, manifest)
  assert.equal(again.updated, 0, '已有 media 的不重复改')
})

test('exportJsonl：首次增量、resume 续传、校验失败分支、retryMedia', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-jsonl-'))
  const original = (chatService as any).getMessagesInRange
  let stub: any[] = []
  ;(chatService as any).getMessagesInRange = async () => stub
  try {
    const m1 = msg(1, 100), m2 = msg(2, 200), m3 = msg(3, 200, '3')
    const file = join(dir, `${TALKER}_messages.jsonl`)
    const cpPath = jsonlCheckpointPath(dir, TALKER)

    stub = [m1, m2]
    const r1 = await exportService.exportJsonl(TALKER, dir, { incremental: true })
    assert.equal(r1.success, true, r1.error)
    assert.equal(r1.appended, 2)
    assert.equal(r1.total, 2)
    assert.match(String(r1.fileSha256), /^[0-9a-f]{64}$/)
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2)
    const cp1 = JSON.parse(readFileSync(cpPath, 'utf8'))
    assert.equal(cp1.schema, 'weflow-export-jsonl/v1')
    assert.equal(cp1.count, 2)
    assert.equal(cp1.lastCreateTime, 200)
    assert.deepEqual(cp1.boundary, [messageIdentity('weflow-export-jsonl', TALKER, m2)])

    stub = [m2, m3]   // m2 是边界旧消息，必须被去重
    const r2 = await exportService.exportJsonl(TALKER, dir, { resume: true })
    assert.equal(r2.success, true, r2.error)
    assert.equal(r2.appended, 1)
    assert.equal(r2.total, 3)
    const ids = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).localId)
    assert.deepEqual(ids, [1, 2, 3])
    const cp2 = JSON.parse(readFileSync(cpPath, 'utf8'))
    assert.equal(cp2.count, 3)
    assert.equal(cp2.boundary.length, 2)

    // 已有文件却用 --incremental（没有 --resume）→ 拒绝
    const r3 = await exportService.exportJsonl(TALKER, dir, { incremental: true })
    assert.equal(r3.success, false)
    assert.match(String(r3.error), /已存在/)

    // 文件被改动 → sha 校验拒绝
    writeFileSync(file, readFileSync(file, 'utf8') + '{"tamper":1}\n')
    const r4 = await exportService.exportJsonl(TALKER, dir, { resume: true })
    assert.equal(r4.success, false)
    assert.match(String(r4.error), /sha256/)
  } finally {
    ;(chatService as any).getMessagesInRange = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exportJsonl：resume 的 from/to 不一致要拒绝；retryMedia 能补已有行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-jsonl-b-'))
  const original = (chatService as any).getMessagesInRange
  let stub: any[] = []
  ;(chatService as any).getMessagesInRange = async () => stub
  try {
    const m1 = msg(1, 100), m2 = msg(2, 200)
    const file = join(dir, `${TALKER}_messages.jsonl`)
    stub = [m1, m2]
    const r1 = await exportService.exportJsonl(TALKER, dir, { incremental: true, from: 100 })
    assert.equal(r1.success, true, r1.error)
    stub = []
    const r2 = await exportService.exportJsonl(TALKER, dir, { resume: true, from: 1 })
    assert.equal(r2.success, false)
    assert.match(String(r2.error), /from\/to/)
    assert.equal(existsSync(file), true)

    // retryMedia：先写媒体清单，再只补已有行
    mkdirSync(join(dir, `${TALKER}_assets`), { recursive: true })
    writeFileSync(join(dir, `${TALKER}_assets`, 'manifest.json'), JSON.stringify({
      messages: {
        '1:100': { path: 'assets/a.jpg', kind: 'image' },
        '2:200': { path: 'assets/b.pdf', kind: 'file', name: 'b.pdf' },
      },
    }))
    const before = sha256File(file)
    const r3 = await exportService.exportJsonl(TALKER, dir, { retryMedia: true })
    assert.equal(r3.success, true, r3.error)
    assert.equal(r3.retryMediaUpdated, 2)
    const lines = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.equal(lines[0].media, 'assets/a.jpg')
    assert.equal(lines[1].mediaKind, 'file')
    assert.notEqual(sha256File(file), before, '补完 media 后文件 sha 应变化')
  } finally {
    ;(chatService as any).getMessagesInRange = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test('exportJsonl：--incremental/--resume 与 --limit 不允许一起用', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-jsonl-limit-'))
  const original = (chatService as any).getMessagesInRange
  ;(chatService as any).getMessagesInRange = async () => [msg(1, 100), msg(2, 200)]
  try {
    const r1 = await exportService.exportJsonl(TALKER, dir, { incremental: true, limit: 1 })
    assert.equal(r1.success, false)
    assert.match(String(r1.error), /--limit/)
    const r2 = await exportService.exportJsonl(TALKER, dir, { resume: true, limit: 1 })
    assert.equal(r2.success, false)
    assert.match(String(r2.error), /--limit/)
  } finally {
    ;(chatService as any).getMessagesInRange = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test('CLI：非 jsonl 格式带 --incremental/--resume，或 jsonl 的 limit/contract 组合被拒绝', () => {
  const cases: Array<{ args: string[]; match: RegExp }> = [
    { args: ['export', '示例', 'html', '--incremental', '--json'], match: /只支持 jsonl/ },
    { args: ['export', '示例', 'jsonl', '--incremental', '--limit', '5', '--json'], match: /--limit/ },
    { args: ['export', '示例', 'jsonl', '--contract', 'weflow-v1', '--json'], match: /--contract/ },
  ]
  for (const item of cases) {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', ...item.args], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 30_000,
    })
    assert.equal(run.status, 1, `${item.args.join(' ')}: ${run.stderr || run.stdout}`)
    const line = run.stdout.split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).pop() || ''
    const data = JSON.parse(line)
    assert.equal(data.success, false)
    assert.equal(data.code, 'INVALID_OPTION')
    assert.match(String(data.error), item.match)
  }
})

test('CLI：非 jsonl 格式带 --incremental/--resume 被拒绝', () => {
  const run = spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', 'export', '示例', 'html', '--incremental', '--json'], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 30_000,
  })
  assert.equal(run.status, 1)
  const line = run.stdout.split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).pop() || ''
  const data = JSON.parse(line)
  assert.equal(data.success, false)
  assert.equal(data.code, 'INVALID_OPTION')
})
