import test from 'node:test'
import assert from 'node:assert/strict'
import {
  describeReadVisibility,
  filterVisible,
  isTalkerVisible,
  normalizeReadVisibilityMode,
  type ReadVisibilityState,
} from '../src/services/visibilityService.js'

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
