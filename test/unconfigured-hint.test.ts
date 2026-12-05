import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unconfiguredHint, unconfiguredHintInline } from '../src/utils/unconfiguredHint.js'

/**
 * "还没配置"时给的指引必须**照着能做**。
 * 起因：Linux 上 `sessions` 说"请先运行 weflow-cli init"，而 init 在 Linux 4.1.12.26+
 * 取不到密钥——用户照做只会再撞一次墙（issue #8 同类的"提示与实现不一致"）。
 */
test('Linux 上给的是口令/外部源三条路，不是"运行 init"', { skip: process.platform !== 'linux' }, () => {
  const hint = unconfiguredHint()
  assert.match(hint, /passphrase/)
  assert.match(hint, /verify-passphrase-all/)
  assert.match(hint, /--rss-feed/)
  assert.doesNotMatch(hint, /^请先运行 weflow-cli init$/)
})

test('Windows 上保持原来那句（init 确实能提密钥）', { skip: process.platform !== 'win32' }, () => {
  assert.equal(unconfiguredHint(), '请先运行 weflow-cli init')
})

/**
 * macOS 与 Linux 同病：`init` 能发现目录与账号，但取密钥那一步必停（本平台没有自动提取）。
 * 真机实测（2026-12-05）：此时再让人"运行 init"就是死循环——init 停在同一处，
 * sessions 还是这句话。所以 macOS 的提示要指向 capture-passphrase / 手动写 key。
 *
 * 用 defineProperty 改 process.platform 而不是靠宿主平台跑，这样在 Windows 开发机上也能验 macOS 分支。
 */
test('macOS 上给的是 capture-passphrase / 手动 key，而不是"运行 init"', () => {
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  try {
    const hint = unconfiguredHint()
    assert.match(hint, /capture-passphrase/)
    assert.match(hint, /config set decryptKey/)
    assert.doesNotMatch(hint, /^请先运行 weflow-cli init$/)
    assert.doesNotMatch(hint, /passphrase-all/, '那是 Linux 的验证命令，macOS 上不该出现')
  } finally {
    Object.defineProperty(process, 'platform', { value: real, configurable: true })
  }
})

test('单行版本不含换行，便于塞进 JSON', () => {
  const inline = unconfiguredHintInline()
  assert.doesNotMatch(inline, /\n/)
  assert.ok(inline.length > 10)
})
