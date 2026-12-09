/**
 * 收藏导出的行构造（`src/utils/favExport.ts`）。
 *
 * 收藏条目的标题/摘要里常有换行：CSV 里虽然合法，但"一行一条"才是表格的前提，
 * 所以统一压成单行；转义交给 utils/csv。缺字段写空串，不写 undefined。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { favExportRows, FAV_EXPORT_HEADER } from '../src/utils/favExport.js'

const formatTime = (ts: number) => `T${ts}`

test('表头与列数一一对应', () => {
  const rows = favExportRows([{ update_time: 1, title: 'x' }], { formatTime })
  assert.equal(rows[0].length, FAV_EXPORT_HEADER.length)
  assert.deepEqual(FAV_EXPORT_HEADER, ['time', 'type', 'title', 'source', 'link', 'desc'])
})

test('标题与摘要里的换行被压成一行', () => {
  const rows = favExportRows([{
    update_time: 1, title: '第一行\n第二行', desc: '摘要\r\n第二段', type_name: 'article',
  }], { typeLabels: { article: '文章' }, formatTime })
  assert.equal(rows[0][2], '第一行 第二行')
  assert.equal(rows[0][5], '摘要 第二段')
})

test('类型 id 走标签，未知 id 原样给出来', () => {
  const rows = favExportRows([
    { update_time: 1, type_name: 'article' },
    { update_time: 1, type_name: 'weird-type' },
  ], { typeLabels: { article: '文章' }, formatTime })
  assert.equal(rows[0][1], '文章')
  assert.equal(rows[1][1], 'weird-type')
})

test('缺字段写空串，标题缺失写（无标题），时间缺失写未知时间', () => {
  const rows = favExportRows([{}], { formatTime })
  assert.deepEqual(rows[0], ['未知时间', '', '(无标题)', '', '', ''])
})

test('时间用注入的格式化函数（不依赖本机时区）', () => {
  const rows = favExportRows([{ update_time: 1_700_000_000 }], { formatTime })
  assert.equal(rows[0][0], 'T1700000000')
})
