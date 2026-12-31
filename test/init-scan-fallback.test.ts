import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { binSource } from './binSource.js'

// 为什么要有这条守卫：issue #9 / #13 的根因是"等数据库被打开"的事件在 4.x 上永远不来。
// 修复是让 init 与 sns capture-key 先走内存扫描。如果哪天有人把这两段兜底删掉，
// 功能会静默退回"取不到密钥"，没有任何别的测试会红——所以在这里钉住。
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BIN = binSource()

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
  assert.ok(fn.includes('ntPathsFromScan'), 'ntDbPath 推导应走 ntPathsFromScan（issue #24：只设 dbPath 没设 wxid 也要补）')
  assert.ok(fn.includes('!configService.get'), '补位应当只在为空时写，不覆盖用户已有配置')
  // 推导字面量重构后在 helper 里（key-map-merge.test.ts 另有行为单测），在这里钉住路径形状
  const helper = readFileSync(join(ROOT, 'src/utils/keyMapMerge.ts'), 'utf8')
  assert.ok(helper.includes("'message', 'message_0.db'"), 'ntDbPath 的推导路径不对')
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

// issue #9/#13 第二轮（2026-12-03）：修复上线后用户仍报"内存扫描也没命中: 未知原因"。
// 根因不在扫描算法，在两处接线：脚本推不出自定义微信号/自定义数据目录的 db_storage，
// 而 TS 侧把脚本的失败吞成 null。两条都钉住，删掉任何一条这里就红。
test('scanKeysViaMemory 把配置里的库目录显式传给脚本', () => {
  const fn = BIN.slice(BIN.indexOf('async function scanKeysViaMemory'), BIN.indexOf('function applyScannedKeys'))
  assert.ok(fn.includes("'--db-storage'"), '没有传 --db-storage：脚本自己推路径在自定义微信号/数据目录上会推空')
  assert.ok(fn.includes("configService.get('dbPath')") && fn.includes("configService.get('wxid')"),
    '目录不是从配置推的：init 明明已经把 dbPath/wxid 写好了')
  assert.ok(fn.includes("'db_storage'"), '没有拼到 db_storage 一级')
})

test('scanKeysViaMemory 失败时带回真实原因，不许吞成 null', () => {
  const fn = BIN.slice(BIN.indexOf('async function scanKeysViaMemory'), BIN.indexOf('function applyScannedKeys'))
  const catchAt = fn.indexOf('} catch (e')
  assert.ok(catchAt > 0, 'catch 不带错误对象：没法读出脚本的失败原因')
  const catchBody = fn.slice(catchAt)
  assert.ok(!/catch\s*(\([^)]*\))?\s*{\s*return null\s*}/.test(catchBody),
    '又吞成 null 了：用户只会看到"未知原因"，而真实原因在脚本的 stdout JSON 里')
  assert.ok(catchBody.includes('e?.stdout'), '失败时没有读脚本 stdout 里的结构化 error')
  assert.ok(catchBody.includes('pythonFailureMessage'), 'spawn 级失败（缺 Python 等）没有翻译成可读原因')
  assert.ok(catchBody.includes('ok: false'), '失败返回不带 ok:false，调用方会当成"没扫到"而不是"没跑成"')
})

test('扫到的密钥要补 contactKey/contactSalt，否则昵称静默退回 wxid', () => {
  // 联系人库走 contactKey/contactSalt 这条独立路径，**不查 dbKeyMap**。
  // 少了这两个字段：contacts 的"昵称/备注"、sessions 的昵称都会变成 id，
  // 而 MCP 侧按群名检索就全部失效——没有任何报错，只有 silient 的降级。
  const fn = BIN.slice(BIN.indexOf('function applyScannedKeys'))
  assert.ok(fn.includes("configService.set('contactKey'"), '没有补 contactKey：昵称会退回成 wxid')
  assert.ok(fn.includes("configService.set('contactSalt'"), '没有补 contactSalt')
  assert.ok(fn.includes('contactDbPath'), 'contact 路径没参与推导')
})

test('dbkey --scan --save 复用 applyScannedKeys，不另写一份', () => {
  const start = BIN.indexOf("if (opts.save && r.keys && typeof r.keys === 'object')")
  assert.ok(start > 0)
  const window = BIN.slice(start, start + 400)
  assert.ok(window.includes('applyScannedKeys'), '保存逻辑又被写成内联块：两处会漂移')
})

test('search_messages 的描述不许声称"全部"，必须给出覆盖口径', async () => {
  // 微信自带全文索引实测只覆盖约 74%（纯媒体不收录）。描述是模型选工具的接口：
  // 夸大会让模型对媒体消息也调用它并空手而归（审核缺陷 B）。
  const { readFileSync: readToolFile } = await import('node:fs')
  const tools = readToolFile(join(ROOT, 'src/services/assistantToolDefs.ts'), 'utf8')
  const decl = tools.slice(tools.indexOf("name: 'search_messages'"))
  const desc = decl.slice(0, 900)
  assert.ok(!desc.includes('全部'), '描述里仍出现"全部"')
  assert.ok(desc.includes('74%') || desc.includes('覆盖'), '描述没有说明覆盖范围/测量口径')
})
