/**
 * `capabilities.platform` 的平台矩阵（2026-12-05 真机结论驱动）。
 *
 * 为什么值得单独钉住：`capabilities` 是**给 AI 看的**清单。它以前只回答"本包能做什么"，
 * 不回答"在这台机器上哪些做不了"，于是 Agent 在 macOS 上照着调 `dbkey` / `media-export`
 * 只会撞墙。三类状态必须分开，否则用户会以为是自己装坏了：
 *
 *  - `available`      —— 能用
 *  - `unavailable`    —— 这个平台**没有**这条实现（例如 macOS 上 dbkey 依赖的 tasklist）
 *  - `not-calibrated` —— 实现存在、但参数/密钥还没在真机上标定（macOS 的 V2 图片密钥）
 *
 * 事实来源：docs/MACOS.md、docs/PROJECT_STATE.md 的真机记录（Ventura + 微信 4.2.1）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { platformCapabilities } from '../src/services/platformSupport.js'

function statusOf(platform: string, feature: string): string | undefined {
  const found = platformCapabilities(platform).capabilities.find(c => c.feature.toLowerCase().includes(feature.toLowerCase()))
  return found?.status
}

test('macOS：dbkey --scan-macos 与内存扫描都 available（2026-12-05 打通），图片解密 available', () => {
  assert.equal(statusOf('darwin', 'dbkey'), 'available')
  assert.equal(statusOf('darwin', 'dbkey --scan-macos'), 'available')
  assert.equal(statusOf('darwin', '进程内存扫描'), 'available')
  // 必须说清代价：要 sudo，Hardened Runtime 下还要关 SIP 或重签
  const scan = platformCapabilities('darwin').capabilities.find(c => c.feature === 'dbkey --scan-macos')
  assert.ok(scan && /salt|掩码/.test(scan.detail), 'detail 要能看出走的是哪条路')
  // 这一条曾经写错成 not-calibrated（探针自己的解密顺序错了，不是平台不支持）。
  // 判据来自真机：解出来的文件是带 JFIF/EXIF 的 JPEG。
  assert.equal(statusOf('darwin', 'media-export'), 'available')
  // 必须给出改用什么，而不是只说不行
  const evidence = platformCapabilities('darwin').capabilities.find(c => c.feature === 'capture-passphrase')
  assert.ok(evidence && evidence.detail.includes('capture-passphrase'))
})

test('macOS 不再要求用户自己给密钥（--scan-macos 能自动取），Linux 仍然要', () => {
  assert.equal(platformCapabilities('darwin').requiresManualKey, false)
  assert.equal(platformCapabilities('linux').requiresManualKey, true)
  assert.equal(platformCapabilities('win32').requiresManualKey, false)
})

test('Windows 全可用', () => {
  const win = platformCapabilities('win32')
  assert.ok(win.capabilities.every(c => c.status === 'available'),
    `Windows 上不该有受限项，实际 ${JSON.stringify(win.capabilities)}`)
})

test('Linux：默认 dbkey 可用，但 --scan 不可用（要 tasklist）', () => {
  assert.equal(statusOf('linux', 'dbkey --scan'), 'unavailable')
  const plain = platformCapabilities('linux').capabilities.find(c => c.feature === 'dbkey')
  assert.equal(plain?.status, 'available', 'Linux 的默认路径走 /proc，标成不可用就是误伤')
})

test('每条限制都带一句话原因，不能只有状态', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const cap of platformCapabilities(platform).capabilities) {
      assert.ok(cap.detail.length > 8, `${platform}/${cap.feature} 的 detail 太短，等于没说`)
    }
  }
})
