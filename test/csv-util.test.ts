/**
 * CSV 的公共实现（`src/utils/csv.ts`）。
 *
 * 为什么值得单独测：现在有两处要出 CSV（聊天记录导出、联系人导出），转义规则写两遍，
 * 早晚一处漏换行、另一处漏引号，然后"某一类导出打不开"。
 *
 * 三条规则都不是偏好，是**打开时坏掉**的形态：没有 BOM → Excel 中文乱码；
 * 不转义引号/逗号 → 一条消息把后面几列挤到下一行；行尾用 `\n` → 某些 Excel 版本粘成一行。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { csvField, csvLine, toCsv } from '../src/utils/csv.js'

test('字段总是加引号，内部引号翻倍', () => {
  assert.equal(csvField('plain'), '"plain"')
  assert.equal(csvField('a,b'), '"a,b"')
  assert.equal(csvField('say "hi"'), '"say ""hi"""')
  assert.equal(csvField('line1\nline2'), '"line1\nline2"', '换行留在引号里')
  assert.equal(csvField(null), '""')
  assert.equal(csvField(undefined), '""')
  assert.equal(csvField(42), '"42"')
})

test('一行 = 逗号连接，且不带行尾', () => {
  assert.equal(csvLine(['a', 'b,c']), '"a","b,c"')
  assert.ok(!csvLine(['a', 'b']).includes('\n'))
})

test('toCsv：每个字段都加引号（含表头）、BOM 在最前、CRLF 行尾且以 CRLF 收尾', () => {
  const text = toCsv(['time', 'content'], [['2026-01-01', 'a,b']])
  assert.ok(text.startsWith('\ufeff'), '默认带 UTF-8 BOM（Excel 打开中文需要）')
  const body = text.slice(1)
  assert.ok(body.startsWith('"time","content"\r\n'), `表头也加引号、CRLF：${JSON.stringify(body.slice(0, 24))}`)
  assert.ok(body.endsWith('\r\n'), '末行也要有行尾，否则部分工具会漏读最后一行')
  assert.ok(body.includes('"2026-01-01","a,b"'))
})

test('toCsv：可以显式关掉 BOM（给程序读、不喂 Excel 时）', () => {
  const text = toCsv(['k'], [['v']], { bom: false })
  assert.ok(!text.startsWith('\ufeff'))
  assert.equal(text, '"k"\r\n"v"\r\n')
})

test('空表也产出表头（下游不会拿到空文件）', () => {
  assert.equal(toCsv(['a', 'b'], [], { bom: false }), '"a","b"\r\n')
})
