/**
 * `dbkey` 的平台门（2026-12-05 macOS 真机踩出来的）。
 *
 * 真机上没有这道门时，`dbkey` 会**挂住不出声**：默认那条实现要 `tasklist` + `powershell.exe`
 * （macOS 都没有），而交互确认在等 stdin、stdout 又被管道化，连提示都不渲染。
 * 用户看到的只有"卡死"。
 *
 * 三条平台事实必须同时成立，缺一条就会误伤：
 *  1. Windows：可用（两条实现都在）；
 *  2. Linux：默认那条可用（走 /proc 的 `NtCore.scan`），但 `--scan` 不可用（要 tasklist）；
 *  3. macOS：两条都不可用，要改走 `capture-passphrase`。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { dbkeyUnsupportedReason } from '../src/utils/dbkeyPlatform.js'

test('Windows 上两条都不拦', () => {
  assert.equal(dbkeyUnsupportedReason('win32', false), null)
  assert.equal(dbkeyUnsupportedReason('win32', true), null)
})

test('Linux 默认那条可用，--scan 不可用（要 tasklist）', () => {
  assert.equal(dbkeyUnsupportedReason('linux', false), null,
    'Linux 的默认路径走 /proc，拦掉就是误伤')
  const reason = dbkeyUnsupportedReason('linux', true)
  assert.ok(reason && /tasklist/.test(reason))
  assert.match(reason!, /capture-passphrase/)
})

test('macOS 上一律拦下，并指向 capture-passphrase', () => {
  for (const scan of [false, true]) {
    const reason = dbkeyUnsupportedReason('darwin', scan)
    assert.ok(reason, `darwin/scan=${scan} 必须被拦`)
    assert.match(reason!, /capture-passphrase/)
    assert.match(reason!, /csrutil|SIP|关 SIP/, '要说清 macOS 那条路的前提')
  }
})
