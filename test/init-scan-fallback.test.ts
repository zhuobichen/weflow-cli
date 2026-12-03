import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

// 为什么要有这条守卫：issue #9 / #13 的根因是"等数据库被打开"的事件在 4.x 上永远不来。
// 修复是让 init 与 sns capture-key 先走内存扫描。如果哪天有人把这两段兜底删掉，
// 功能会静默退回"取不到密钥"，没有任何别的测试会红——所以在这里钉住。
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BIN = readFileSync(join(ROOT, 'bin/weflow-cli.ts'), 'utf8')

test('init 在 hook 与 NT 扫描都失败后，退到内存扫描', () => {
  const start = BIN.indexOf("console.log(chalk.gray('  换一种方式：直接扫描进程内存")
  assert.ok(start > 0, 'init 的兜底扫描不见了：已登录的 4.x 会重新变成"取不到密钥"')
  const window = BIN.slice(start, start + 900)
  assert.ok(window.includes('scanKeysViaMemory'), '兜底分支没有调用扫描')
  assert.ok(window.includes('applyScannedKeys'), '扫描结果没有被写进配置')
  assert.ok(window.includes('ntReady = true'), '扫描成功却仍被判定为未就绪')
})

test('扫到的密钥要补 ntDbPath，否则读库分支不会启动', () => {
  const fn = BIN.slice(BIN.indexOf('function applyScannedKeys'))
  assert.ok(fn.includes("configService.set('dbKeyMap'"), '没有写 dbKeyMap')
  assert.ok(fn.includes("configService.set('ntDbPath'"), '没有补 ntDbPath：扫完仍然读不出库')
  assert.ok(fn.includes("'message', 'message_0.db'"), 'ntDbPath 的推导路径不对')
  assert.ok(fn.includes('!configService.get'), '补位应当只在为空时写，不覆盖用户已有配置')
})

test('sns capture-key 先扫描，再考虑 Hook', () => {
  const start = BIN.indexOf("先尝试扫描进程内存（不需要点朋友圈）")
  assert.ok(start > 0, 'sns capture-key 直接 Hook 了：那要等一个不会来的事件，30 秒必超时')
  const window = BIN.slice(start, start + 1600)
  assert.ok(window.includes('scanKeysViaMemory'), 'sns 路径没有调用扫描')
  assert.ok(window.includes("configService.set('snsKey'"), '扫到的 sns 密钥没有被保存')
  const hookAt = window.indexOf('正在 Hook 微信进程')
  const scanAt = window.indexOf('scanKeysViaMemory')
  assert.ok(scanAt >= 0 && (hookAt < 0 || scanAt < hookAt), '扫描必须在 Hook 之前')
})
