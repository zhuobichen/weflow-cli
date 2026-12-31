/**
 * WF27-16 / D-293：导出失败时不得覆盖上一次成功的文件。
 *
 * 做法：先写出一份"上次成功"的旧产物，再让本次写入在临时文件阶段失败
 * （把 `<目标>.tmp` 用目录占住 → writeFileSync/Excel 写临时文件必然失败，且跨平台一致），
 * 断言：导出返回失败、旧文件逐字节不变。JSONL 额外验证"检查点写入失败时主文件回滚"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportService } from '../src/services/exportService.js'
import { jsonlCheckpointPath } from '../src/services/exportService.js'
import { chatService } from '../src/services/chatService.js'
import type { Message } from '../src/types.js'

const TALKER = 'wxid_atomic'
const MESSAGES: Message[] = [
  {
    localId: 1, serverId: 's1', localType: 1, createTime: 1_700_000_000, isSend: 1,
    senderUsername: 'synthetic-sender', content: 'old message', rawContent: 'old message', parsedContent: 'old message',
  },
  {
    localId: 2, serverId: 's2', localType: 1, createTime: 1_700_000_060, isSend: 0,
    senderUsername: 'synthetic-sender', content: 'second message', rawContent: 'second message', parsedContent: 'second message',
  },
]

/** 把 `<target>.tmp` 占成一个目录：本次写临时文件必然失败，旧目标不动。 */
function blockTemp(target: string): string {
  const tmp = target + '.tmp'
  mkdirSync(tmp, { recursive: true })
  return tmp
}

async function withStubMessages<T>(messages: Message[], run: () => Promise<T>): Promise<T> {
  const original = chatService.getMessagesInRange
  chatService.getMessagesInRange = async () => messages
  try {
    return await run()
  } finally {
    chatService.getMessagesInRange = original
  }
}

test('JSON/TXT/CSV/HTML-basic：写临时文件失败时返回失败，旧成功文件逐字节保留', async () => {
  const cases: Array<{
    name: string; file: string; old: string;
    run: (out: string) => Promise<{ success: boolean }>;
  }> = [
    {
      name: 'json(weflow-v1)', file: `${TALKER}_messages.json`, old: '{"schema":"weflow-message/v1","old":true}',
      run: (out) => exportService.exportJson(TALKER, out, 100, undefined, undefined, 'weflow-v1'),
    },
    {
      name: 'json(raw)', file: `${TALKER}_messages.json`, old: '[{"old":true}]',
      run: (out) => exportService.exportJson(TALKER, out, 100),
    },
    {
      name: 'txt', file: `${TALKER}_messages.txt`, old: '[old] previous successful text export',
      run: (out) => exportService.exportTxt(TALKER, out, 100),
    },
    {
      name: 'csv', file: `${TALKER}_messages.csv`, old: 'time,sender,type,content\nold,old,1,old\n',
      run: (out) => exportService.exportCsv(TALKER, out, 100),
    },
    {
      name: 'html-basic', file: `${TALKER}_messages.html`, old: '<html><body>OLD SUCCESS</body></html>',
      run: (out) => (exportService as any).exportHtmlBasic(TALKER, out, 100),
    },
  ]
  await withStubMessages(MESSAGES, async () => {
    for (const c of cases) {
      const out = mkdtempSync(join(tmpdir(), 'weflow-export-atomic-'))
      try {
        const target = join(out, c.file)
        writeFileSync(target, c.old, 'utf8')
        blockTemp(target)
        const result = await c.run(out)
        assert.equal(result.success, false, `${c.name}：临时文件写不进时必须返回失败`)
        assert.equal(readFileSync(target, 'utf8'), c.old, `${c.name}：旧成功文件必须逐字节不变`)
      } finally {
        rmSync(out, { recursive: true, force: true })
      }
    }
  })
})

test('Excel：写临时 xlsx 失败时返回失败、旧 xlsx 字节不变；成功后不留 .tmp', async () => {
  const out = mkdtempSync(join(tmpdir(), 'weflow-export-atomic-xlsx-'))
  try {
    await withStubMessages(MESSAGES, async () => {
      const target = join(out, `${TALKER}_messages.xlsx`)
      const old = Buffer.from('OLD_SUCCESSFUL_XLSX_BYTES')
      writeFileSync(target, old)
      blockTemp(target)
      const failed = await exportService.exportExcel(TALKER, out, 100)
      assert.equal(failed.success, false, '写临时文件失败必须返回失败')
      assert.match(String(failed.error), /Excel 导出失败/)
      assert.deepEqual(readFileSync(target), old, '旧 xlsx 字节必须原样保留')
    })

    // 成功对照：正常写出、不留临时文件
    const out2 = mkdtempSync(join(tmpdir(), 'weflow-export-atomic-xlsx-ok-'))
    try {
      await withStubMessages(MESSAGES, async () => {
        const ok = await exportService.exportExcel(TALKER, out2, 100)
        assert.equal(ok.success, true, ok.error)
        assert.equal(ok.count, 2)
        assert.ok(existsSync(ok.path!))
        assert.equal(existsSync(ok.path! + '.tmp'), false, '成功后不留 .tmp')
        assert.ok(readFileSync(ok.path!).length > 100, 'xlsx 不是空壳')
      })
    } finally {
      rmSync(out2, { recursive: true, force: true })
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('JSONL：主文件写失败保留旧 .jsonl；检查点写入失败时主文件回滚到上次成功组合', async () => {
  const out = mkdtempSync(join(tmpdir(), 'weflow-export-atomic-jsonl-'))
  try {
    // 1) 第一次成功（incremental）：建立"上次成功"的主文件 + 检查点
    await withStubMessages([MESSAGES[0]], async () => {
      const first = await exportService.exportJsonl(TALKER, out, { incremental: true })
      assert.equal(first.success, true, first.error)
    })
    const filePath = join(out, `${TALKER}_messages.jsonl`)
    const checkpointPath = jsonlCheckpointPath(out, TALKER)
    const goodMain = readFileSync(filePath, 'utf8')
    const goodCheckpoint = readFileSync(checkpointPath, 'utf8')

    // 2) 普通 JSONL 写失败（临时文件被目录占住）：旧 .jsonl 原样保留
    const block = blockTemp(filePath)
    try {
      const failed = await withStubMessages([MESSAGES[0], MESSAGES[1]], () =>
        exportService.exportJsonl(TALKER, out, {}))
      assert.equal(failed.success, false)
      assert.equal(readFileSync(filePath, 'utf8'), goodMain, '主文件写失败不能动旧 .jsonl')
      assert.equal(readFileSync(checkpointPath, 'utf8'), goodCheckpoint, '检查点也不动')
    } finally {
      rmSync(block, { recursive: true, force: true })
    }

    // 3) 增量续传时检查点写失败：主文件先写成功，但必须回滚到上一次成功状态
    const blockCkpt = blockTemp(checkpointPath)
    try {
      const failed = await withStubMessages([MESSAGES[0], MESSAGES[1]], () =>
        exportService.exportJsonl(TALKER, out, { incremental: true }))
      assert.equal(failed.success, false, '检查点写不进时整次增量导出应失败')
      assert.equal(readFileSync(filePath, 'utf8'), goodMain, '主文件必须回滚到上次成功内容')
      assert.equal(readFileSync(checkpointPath, 'utf8'), goodCheckpoint, '旧检查点保留')
    } finally {
      rmSync(blockCkpt, { recursive: true, force: true })
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
