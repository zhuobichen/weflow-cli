/**
 * `docs/MACOS.md` 与代码里的事实必须一致（2026-12-05 踩过一次）。
 *
 * 为什么需要这道守卫：这份文档曾经同时写着
 *  - "`media-export` 在 macOS 4.2.1 上还没标定"（错，真机能解）
 *  - "`brew install sqlcipher` 才能装 sqlcipher3"（错，真机 pip 直接装上了）
 * 而 `capabilities.platform` 是**另一处**描述同一件事的地方，改了一处忘了另一处，
 * 读文档的人与读 `capabilities` 的 Agent 会得到互相矛盾的结论。
 *
 * 这里只钉**已有定论**的几条：不追求覆盖全部，只保证"已经推翻过的说法不会复活"。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { platformCapabilities } from '../src/services/platformSupport.js'

const doc = readFileSync(join(process.cwd(), 'docs', 'MACOS.md'), 'utf8')

test('文档不许再声称 macOS 装 sqlcipher3 需要先 brew（2026-12-05 已推翻）', () => {
  // 允许出现"早前写过…那是错的"这类更正叙述，但不能作为**操作指引**出现
  const lines = doc.split('\n').filter(l => /brew install sqlcipher/.test(l))
  for (const line of lines) {
    assert.match(line, /早前|写过|错的|推翻/, `这条像是操作指引而不是更正说明：${line}`)
  }
})

test('文档不许再声称 macOS 的 V2 图片解密没打通（真机已解出 JPEG）', () => {
  // 允许"曾经这么写、后来推翻了"的更正叙述；不允许把旧结论当现状陈述
  for (const line of doc.split('\n')) {
    if (!/图片解密/.test(line)) continue
    if (!/(还没|未)标定|还没打通|尚未标定/.test(line)) continue
    assert.match(line, /曾经|早前|错的|推翻/, `这条把旧结论当现状说了：${line}`)
  }
  // 正控：文档里必须**有**这条能力的结论，否则上面两条 doesNotMatch 会因为"什么都没写"而空过
  assert.match(doc, /media-export/, '文档里必须提到 media-export，否则这条检查是空的')
  assert.match(doc, /JPEG|JFIF/, '结论要落在产物上（解出来的 JPEG），不是"脚本说成功"')
})

test('文档的"一眼结论"与 capabilities.platform 对得上', () => {
  const darwin = platformCapabilities('darwin')
  // 一眼结论表里的三态符号：✅ 可用 / ⚠ 需要条件 / ❌ 平台没有
  // 单元格里符号后面可能跟一句话（`| ❌ 平台没有 |`），所以不能要求符号独占整格
  assert.match(doc, /\|\s*✅/, '一眼结论表里要有 ✅ 行')
  assert.match(doc, /\|\s*⚠/, '一眼结论表里要有 ⚠ 行（capture-passphrase 要临时关 SIP）')

  // 代码侧：dbkey（含 --scan-macos）与 media-export 在 darwin 都必须 available。
  // 2026-12-05 打通后，原来的 ❌ 行已被删掉——这条断言就是防它复活的那道闸。
  const byFeature = (needle: string) => darwin.capabilities.find(c => c.feature.includes(needle))
  assert.equal(byFeature('dbkey')?.status, 'available')
  assert.equal(byFeature('dbkey --scan-macos')?.status, 'available')
  assert.equal(byFeature('media-export')?.status, 'available')
  // 也钉住文档：DB 读取不能又写成"要自己给密钥"
  assert.doesNotMatch(doc, /读本地库（文本\/会话）\s*\|[^|]*需要你自己提供/, '读库已打通，不能再写"自己提供密钥"')
})
