/**
 * 联系人导出的行构造（`src/utils/contactExport.ts`）。
 *
 * 这条纪律要钉住：**本机标识不进产物**。微信对部分群不给显示名，`displayName` 直接是
 * `43260451422@chatroom`——实测 500 行导出里有 9 行是这样，第一列直接变成一串 id。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { contactDisplayName, contactRows, looksLikeId } from '../src/utils/contactExport.js'

test('标识形态认得出来：wxid_ / @chatroom / @openim', () => {
  assert.equal(looksLikeId('wxid_abc123'), true)
  assert.equal(looksLikeId('43260451422@chatroom'), true)
  assert.equal(looksLikeId('25984981651785937@openim'), true)
  assert.equal(looksLikeId('WXID_ABC'), true, '大小写不该漏')
  assert.equal(looksLikeId('老表亲戚群'), false)
  assert.equal(looksLikeId(''), false)
})

test('显示名优先备注，其次显示名与昵称', () => {
  assert.equal(contactDisplayName({ remark: '老刘', displayName: '刘工', nickname: '刘' }), '老刘')
  assert.equal(contactDisplayName({ displayName: '刘工', nickname: '刘' }), '刘工')
  assert.equal(contactDisplayName({ nickname: '刘' }), '刘')
})

test('标识不当名字：跳过它，宁可写「（未命名）」', () => {
  assert.equal(contactDisplayName({ displayName: '43260451422@chatroom' }), '（未命名）')
  assert.equal(contactDisplayName({ displayName: 'wxid_abc123', nickname: '可用的昵称' }), '可用的昵称')
  assert.equal(contactDisplayName({}), '（未命名）')
})

test('导出行里没有 username/wxid 字段', () => {
  const rows = contactRows([{ username: 'wxid_abc123', displayName: '甲', remark: '甲哥' }])
  assert.deepEqual(Object.keys(rows[0]).sort(), ['alias', 'name', 'nickname', 'remark', 'type'])
  assert.equal(JSON.stringify(rows).includes('wxid_abc123'), false, '产物里不该出现 wxid')
})

test('缺字段也产出空串而不是 undefined（CSV 里会写成 "undefined"）', () => {
  const row = contactRows([{ displayName: '甲' }])[0]
  assert.equal(row.remark, '')
  assert.equal(row.alias, '')
  assert.equal(row.type, '')
})
