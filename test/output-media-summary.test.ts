/**
 * A3（weflow-output-handoff）：媒体摘要透传与优先级。
 *
 * 覆盖：
 *  - json/txt/excel/jsonl 只有预处理媒体摘要时，回执不丢它；
 *  - 主格式自己也给出摘要时，优先主格式（html/md 及同给两者的格式）；
 *  - 部分失败（主文件成功 / ZIP 失败）的回执仍保留媒体摘要；
 *  - 真实 exportJsonl 的 --retry-media 与带时间范围/续传导出：加摘要不改变存档
 *    内容、行数与去重语义。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportService } from '../src/services/exportService.js'
import { chatService } from '../src/services/chatService.js'
import { runOneExport } from '../bin/cliShared.js'
import { renderSingleExportOutcome } from '../bin/commands/export.js'

const TALKER = 'wxid_demo'

type Obj = Record<string, any>
interface Save { obj: Obj; key: string; own: boolean; value: unknown }

function patch(obj: Obj, patches: Record<string, unknown>): Save[] {
  const saved: Save[] = []
  for (const [key, value] of Object.entries(patches)) {
    saved.push({ obj, key, own: Object.prototype.hasOwnProperty.call(obj, key), value: obj[key] })
    obj[key] = value
  }
  return saved
}

function restore(saved: Save[]): void {
  for (const item of saved) {
    if (item.own) item.obj[item.key] = item.value
    else delete item.obj[item.key]
  }
}

function io() {
  const log: string[] = []
  const errorLog: string[] = []
  return { log, errorLog, io: { log: (line: string) => log.push(line), errorLog: (line: string) => errorLog.push(line) } }
}

function msg(localId: number, createTime: number, serverId = String(localId)): any {
  return {
    localId, serverId, localType: 1, createTime, isSend: 0,
    senderUsername: 'wxid_a', content: `m${localId}`, rawContent: `m${localId}`, parsedContent: `m${localId}`,
  }
}

test('A3 预处理摘要：json/txt/excel/jsonl 的回执都带上 media', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-media-summary-'))
  try {
    const cases = [
      { format: 'json', method: 'exportJson', ext: 'json', extra: {} },
      { format: 'txt', method: 'exportTxt', ext: 'txt', extra: {} },
      { format: 'excel', method: 'exportExcel', ext: 'xlsx', extra: {} },
      { format: 'jsonl', method: 'exportJsonl', ext: 'jsonl', extra: { appended: 2, total: 2, fileSha256: 'a'.repeat(64) } },
    ]
    for (const item of cases) {
      const summary = { source: 'preprocess', total: 2, statusCounts: { image: 1, file: 1 }, report: 'wxid_demo_media.json' }
      let extractCalls = 0
      let formatCalls = 0
      const saved = patch(exportService as unknown as Obj, {
        extractMedia: async () => {
          extractCalls += 1
          return { success: true, media: summary }
        },
        [item.method]: async () => {
          formatCalls += 1
          return {
            success: true,
            path: join(dir, `${TALKER}_messages.${item.ext}`),
            count: 2,
            ...item.extra,
          }
        },
      })
      try {
        const one = await runOneExport(TALKER, item.format, { output: dir, media: true, json: true }, 0, undefined, undefined)
        assert.equal(extractCalls, 1, `${item.format} 应跑一次媒体预处理`)
        assert.equal(formatCalls, 1, `${item.format} 应只导出一次主文件`)
        assert.deepEqual(one.result.media, summary, `${item.format}: 回执结果不能丢预处理摘要`)
        const captured = io()
        const outcome = renderSingleExportOutcome(one, item.format, { json: true }, captured.io)
        assert.equal(outcome.exitCode, 0)
        const body = JSON.parse(captured.log.join('\n'))
        assert.equal(body.success, true)
        assert.deepEqual(body.media, summary, `${item.format}: JSON 回执必须保留 media 摘要`)
        if (item.format === 'jsonl') {
          assert.equal(body.jsonl.appended, 2)
          assert.equal(body.jsonl.total, 2)
        }
      } finally {
        restore(saved)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A3 主格式摘要优先：预处理与主格式同时给出时取主格式；html/md 不跑预处理也保留摘要', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-media-priority-'))
  try {
    const preSummary = { source: 'preprocess', total: 9 }
    const mainSummary = { source: 'main-format', total: 2, statusCounts: { image: 2 } }
    let extractCalls = 0
    let mainCalls = 0
    const saved = patch(exportService as unknown as Obj, {
      extractMedia: async () => {
        extractCalls += 1
        return { success: true, media: preSummary }
      },
      exportTxt: async () => {
        mainCalls += 1
        return { success: true, path: join(dir, `${TALKER}_messages.txt`), count: 2, media: mainSummary }
      },
      exportHtml: async () => {
        mainCalls += 1
        return { success: true, path: join(dir, `${TALKER}_messages.html`), count: 2, media: mainSummary }
      },
      exportMarkdown: async () => {
        mainCalls += 1
        return { success: true, path: join(dir, `${TALKER}_messages.md`), count: 2, media: mainSummary }
      },
    })
    try {
      // 同一格式两者都给：主格式胜出。
      const txt = await runOneExport(TALKER, 'txt', { output: dir, media: true, json: true }, 0, undefined, undefined)
      assert.equal(extractCalls, 1)
      assert.deepEqual(txt.result.media, mainSummary, '主格式摘要必须覆盖预处理摘要')
      const txtIo = io()
      renderSingleExportOutcome(txt, 'txt', { json: true }, txtIo.io)
      assert.deepEqual(JSON.parse(txtIo.log.join('\n')).media, mainSummary)

      // html / md：主格式自己产出摘要，不跑预处理，回执仍保留。
      for (const [format, method] of [['html', 'exportHtml'], ['md', 'exportMarkdown']] as const) {
        const beforeExtract = extractCalls
        const beforeMain = mainCalls
        const one = await runOneExport(TALKER, format, { output: dir, media: true, json: true }, 0, undefined, undefined)
        assert.equal(extractCalls, beforeExtract, `${format} 不应走 TS 预处理`)
        assert.equal(mainCalls, beforeMain + 1)
        assert.deepEqual(one.result.media, mainSummary, `${format} 主格式摘要不能丢`)
        const captured = io()
        renderSingleExportOutcome(one, format, { json: true }, captured.io)
        const body = JSON.parse(captured.log.join('\n'))
        assert.deepEqual(body.media, mainSummary)
      }
    } finally {
      restore(saved)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A3 部分失败回执保留已有媒体摘要（主文件成功 / ZIP 失败）', () => {
  const summary = { source: 'preprocess', total: 2, statusCounts: { image: 1 } }
  const one = {
    result: { success: true, path: 'out/demo.json', count: 2, media: summary, meta: { coverage: 'complete' } },
    zip: null,
    error: '打包失败',
  }
  const captured = io()
  const outcome = renderSingleExportOutcome(one, 'json', { json: true, zip: true }, captured.io)
  assert.equal(outcome.exitCode, 1)
  const body = JSON.parse(captured.log.join('\n'))
  assert.equal(body.success, false)
  assert.equal(body.code, 'EXPORT_FAILED')
  assert.equal(body.zip, null)
  assert.deepEqual(body.media, summary, '失败回执也要保留主文件那次的媒体摘要')
})

test('A3 retry-media：用清单补齐已有行媒体，不改变行数/顺序/原内容，回执带摘要', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-media-retry-'))
  const summary = { source: 'preprocess', total: 2, statusCounts: { image: 1, file: 1 }, report: 'wxid_demo_media.json' }
  const originalGetMessages = (chatService as any).getMessagesInRange
  const originalExtract = (exportService as any).extractMedia
  try {
    ;(chatService as any).getMessagesInRange = async () => []
    ;(exportService as any).extractMedia = async (_talker: string, outputDir: string) => {
      mkdirSync(join(outputDir, `${TALKER}_assets`), { recursive: true })
      writeFileSync(join(outputDir, `${TALKER}_assets`, 'manifest.json'), JSON.stringify({
        schema: 'weflow-media-manifest/v2',
        messages: {
          '1:100': { path: 'wxid_demo_assets/a.jpg', kind: 'image' },
          '2:200': { path: 'wxid_demo_assets/b.pdf', kind: 'file', name: 'b.pdf' },
        },
      }), 'utf8')
      return { success: true, media: summary }
    }
    const file = join(dir, `${TALKER}_messages.jsonl`)
    const originalLines = [msg(1, 100), msg(2, 200)]
    writeFileSync(file, originalLines.map(m => JSON.stringify(m)).join('\n') + '\n', 'utf8')

    const one = await runOneExport(TALKER, 'jsonl', { output: dir, retryMedia: true, json: true }, 0, undefined, undefined)
    assert.equal(one.result.success, true, one.result.error)
    assert.equal(one.result.retryMediaUpdated, 2)
    assert.equal(one.result.count, 0, 'retry-media 不新增行')
    assert.deepEqual(one.result.media, summary)

    const lines = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.equal(lines.length, 2, '行数不能变')
    assert.deepEqual(lines.map(l => l.localId), [1, 2], '顺序不能变')
    assert.equal(lines[0].media, 'wxid_demo_assets/a.jpg')
    assert.equal(lines[1].mediaKind, 'file')
    // 除新增 media 字段外，原有消息字段原样保留。
    const stripped = lines.map(l => {
      const copy = { ...l }
      delete copy.media
      delete copy.mediaKind
      delete copy.mediaName
      return copy
    })
    assert.deepEqual(stripped, originalLines, '原消息内容不能因补媒体而改写')

    const captured = io()
    const outcome = renderSingleExportOutcome(one, 'jsonl', { json: true }, captured.io)
    assert.equal(outcome.exitCode, 0)
    const body = JSON.parse(captured.log.join('\n'))
    assert.equal(body.success, true)
    assert.equal(body.count, 0)
    assert.equal(body.jsonl.retryMediaUpdated, 2)
    assert.equal(body.jsonl.total, null)
    assert.deepEqual(body.media, summary)
  } finally {
    ;(chatService as any).getMessagesInRange = originalGetMessages
    ;(exportService as any).extractMedia = originalExtract
    rmSync(dir, { recursive: true, force: true })
  }
})

test('A3 带时间范围的增量/续传导出：加媒体摘要不改变行数、内容或边界去重', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-media-range-'))
  const summary = { source: 'preprocess', total: 2, statusCounts: { image: 2 } }
  const originalGetMessages = (chatService as any).getMessagesInRange
  const originalExtract = (exportService as any).extractMedia
  let stubMessages: any[] = [msg(1, 100), msg(2, 200)]
  const rangeCalls: any[][] = []
  try {
    ;(chatService as any).getMessagesInRange = async (...args: any[]) => {
      rangeCalls.push(args)
      return stubMessages
    }
    ;(exportService as any).extractMedia = async () => ({ success: true, media: summary })
    const file = join(dir, `${TALKER}_messages.jsonl`)

    // 首次增量：时间范围 100..200，写入两条。
    const first = await runOneExport(TALKER, 'jsonl', { output: dir, incremental: true, media: true, json: true }, 0, 100, 200)
    assert.equal(first.result.success, true, first.result.error)
    assert.equal(first.result.count, 2)
    assert.equal(first.result.total, 2)
    assert.deepEqual(first.result.media, summary)
    assert.deepEqual(rangeCalls[0], [TALKER, 0, 100, 200], '时间范围必须传给主格式导出')
    assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).localId), [1, 2])
    const firstIo = io()
    renderSingleExportOutcome(first, 'jsonl', { json: true }, firstIo.io)
    const firstBody = JSON.parse(firstIo.log.join('\n'))
    assert.equal(firstBody.success, true)
    assert.equal(firstBody.jsonl.appended, 2)
    assert.equal(firstBody.jsonl.total, 2)
    assert.deepEqual(firstBody.media, summary)

    // 续传：边界消息 m2(200) 已写过 → 去重只补 m3(200)；范围仍 100..200。
    stubMessages = [msg(2, 200), msg(3, 200)]
    const second = await runOneExport(TALKER, 'jsonl', { output: dir, resume: true, media: true, json: true }, 0, 100, 200)
    assert.equal(second.result.success, true, second.result.error)
    assert.equal(second.result.count, 1, '边界旧消息必须去重')
    assert.equal(second.result.total, 3)
    assert.deepEqual(second.result.media, summary)
    // 续传从检查点的 lastCreateTime(200) 起读，to 仍是原时间范围上界。
    assert.deepEqual(rangeCalls[1], [TALKER, 0, 200, 200])
    const rows = readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l))
    assert.equal(rows.length, 3, '行数=2+1')
    assert.deepEqual(rows.map(r => r.localId), [1, 2, 3], '不能重复追加边界消息，也不能丢行')
    const secondIo = io()
    renderSingleExportOutcome(second, 'jsonl', { json: true }, secondIo.io)
    const secondBody = JSON.parse(secondIo.log.join('\n'))
    assert.equal(secondBody.success, true)
    assert.equal(secondBody.jsonl.appended, 1)
    assert.equal(secondBody.jsonl.total, 3)
    assert.deepEqual(secondBody.media, summary)
  } finally {
    ;(chatService as any).getMessagesInRange = originalGetMessages
    ;(exportService as any).extractMedia = originalExtract
    rmSync(dir, { recursive: true, force: true })
  }
})
