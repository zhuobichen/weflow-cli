/**
 * 送模型前的文本消毒：**孤立代理字符会让整条请求 400**（2026-12-08 实机长程测试撞到）。
 *
 * 现场：问「最近一个月聊天最多的三个群」，模型调了 4 个工具，回来一条消息正文里带 1 个
 * 孤立代理（来自群名带 emoji 的那个群），`JSON.stringify` 把它写成 `\udXXX`，
 * 服务端 JSON 解析器直接拒掉整条请求 → 用户看到「❌ 大脑暂时离线: LLM 400 …」，
 * 这一轮查到的 4 份数据全丢了。
 *
 * 修法：在**唯一出口**（`callLLM` 组装 payload 时）换成 U+FFFD，并记审计。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { sanitizeForModel, countLoneSurrogates } from '../src/utils/sanitizeForModel.js'

const LONE_HIGH = String.fromCharCode(0xd83e)          // 半个代理对（高）
const LONE_LOW = String.fromCharCode(0xdc00)           // 半个代理对（低）
const EMOJI = '\u{1F947}'                              // 🥇 合法代理对

test('孤立代理能被数出来，合法的 emoji 不算', () => {
  assert.equal(countLoneSurrogates(`a${LONE_HIGH}b`), 1)
  assert.equal(countLoneSurrogates(`a${LONE_LOW}b`), 1)
  assert.equal(countLoneSurrogates(`a${LONE_HIGH}${LONE_LOW}b`), 0, '成对的代理是一个合法字符')
  assert.equal(countLoneSurrogates(`运动${EMOJI}好价`), 0)
  assert.equal(countLoneSurrogates('普通文本'), 0)
})

test('消毒后不再有孤立代理，正文其余部分不变', () => {
  const dirty = `群名：示例广告群${EMOJI}好价，消息：AAA${LONE_HIGH}BBB`
  const clean = sanitizeForModel(dirty)
  assert.equal(countLoneSurrogates(clean), 0)
  assert.ok(clean.includes('AAA'), '不能整段吞掉')
  assert.ok(clean.includes('BBB'))
  assert.ok(clean.includes(EMOJI), '合法 emoji 必须保留')
})

test('干净文本原样返回（不做无谓改写）', () => {
  assert.equal(sanitizeForModel('你好，世界'), '你好，世界')
})

test('反复调用不受正则 lastIndex 影响（共享 g 正则会踩的坑）', () => {
  const dirty = `A${LONE_HIGH}B`
  for (let i = 0; i < 5; i += 1) {
    assert.equal(countLoneSurrogates(dirty), 1, `第 ${i + 1} 次数错了：共享 lastIndex 的经典症状`)
    assert.equal(countLoneSurrogates(sanitizeForModel(dirty)), 0, `第 ${i + 1} 次没消干净`)
  }
  // 交替干净/脏文本也不许漏
  assert.equal(countLoneSurrogates('干净'), 0)
  assert.equal(countLoneSurrogates(dirty), 1)
  assert.equal(countLoneSurrogates('干净'), 0)
})

test('callLLM 的出口真的用了它（否则这条修复随时会被顺手删掉）', () => {
  // WP4：callLLM 在 assistantContext.ts（原 assistantService.ts）；private 改成了跨层可访问
  const src = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)),
    'src/services/assistantContext.ts'), 'utf8')
  const at = src.indexOf('async callLLM')
  assert.ok(at >= 0, 'callLLM 改名了？这条守卫要跟着改')
  const body = src.slice(at, at + 4000)
  assert.match(body, /sanitizeForModel\(/, 'callLLM 里必须消毒 content')
  assert.match(body, /LLM_TEXT_SCRUBBED/, '替换了就该留审计')
  assert.match(body, /tool_calls/, '工具调用参数也要消毒（联系人名可能是脏的）')
})
