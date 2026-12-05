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
 * macOS：`init` 能发现目录与账号，但取密钥那一步必停。
 * 2026-12-05 深夜打通 `dbkey --scan-macos` 之后，**首选**变成"一条命令扫密钥"；
 * capture-passphrase（要等登录时机）退成备选。这里钉住"首选是可复制的一条命令"，
 * 而不是一句"你自己想办法"。
 *
 * 用 defineProperty 改 process.platform 而不是靠宿主平台跑，这样在 Windows 开发机上也能验 macOS 分支。
 */
test('macOS 上首选 dbkey --scan-macos --save（可直接复制执行），capture-passphrase 退为备选', () => {
  const real = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  try {
    const hint = unconfiguredHint()
    assert.match(hint, /dbkey --scan-macos --save/, '首选必须是这条能直接跑的命令')
    assert.match(hint, /sudo/, '要提醒需要 sudo（读别的进程内存）')
    assert.match(hint, /capture-passphrase/, '备选路径仍要给出')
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
