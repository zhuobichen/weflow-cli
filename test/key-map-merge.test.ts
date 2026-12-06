/**
 * `dbKeyMap` 合并写入（多账号）。
 *
 * 原来的写入是整体覆盖：给账号 B 扫完密钥，账号 A 的就丢了。这里钉住四件事：
 * 旧条目保留、新值优先、坏 JSON 不炸、空新值不擦掉旧值。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { mergeKeyMap } from '../src/utils/keyMapMerge.js'

const SALT_A = 'aa'.repeat(16)
const SALT_B = 'bb'.repeat(16)
const a = { [SALT_A]: 'k'.repeat(64) }
const b = { [SALT_B]: 'm'.repeat(64) }

test('两个账号的密钥能共存（旧条目不被覆盖）', () => {
  const merged = mergeKeyMap(JSON.stringify(a), b)
  assert.equal(merged[SALT_A], 'k'.repeat(64))
  assert.equal(merged[SALT_B], 'm'.repeat(64))
})

test('同一个 salt 扫到新密钥：新值优先', () => {
  const merged = mergeKeyMap(JSON.stringify(a), { [SALT_A]: 'n'.repeat(64) })
  assert.equal(merged[SALT_A], 'n'.repeat(64))
})

test('旧值不是合法 JSON / 不是对象：退回只用新值，不抛', () => {
  assert.deepEqual(mergeKeyMap('not json', b), b)
  assert.deepEqual(mergeKeyMap('[]', b), b)
  assert.deepEqual(mergeKeyMap(undefined, b), b)
})

test('新值为空：旧值原样保留（不能把已有密钥擦掉）', () => {
  assert.deepEqual(mergeKeyMap(JSON.stringify(a), {}), a)
  assert.deepEqual(mergeKeyMap(JSON.stringify(a), null), a)
})
