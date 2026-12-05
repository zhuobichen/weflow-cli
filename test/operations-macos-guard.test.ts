/**
 * `OPERATIONS.md` 的 §7 必须给 macOS 用户一条能走的路。
 *
 * 为什么需要：这份排障文档长期只有 Windows 写法（PowerShell、`%APPDATA%`、`python`），
 * macOS 用户照抄会连"缺依赖该用哪个解释器"都得不到答案。而 macOS 上真正会撞的坑
 * 与 Windows **不是同一批**（没有自动取密钥、`dbkey` 不可用、说明器选择会缓存…），
 * 光把命令换个写法不够，得把现象与处理写清楚。
 *
 * 这条守卫只钉"有没有覆盖"，不钉措辞——措辞会改，覆盖不能丢。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const doc = readFileSync(join(process.cwd(), 'OPERATIONS.md'), 'utf8')

test('排障章节里有 macOS 专属小节', () => {
  assert.match(doc, /### macOS：/, '要有独立的 macOS 小节，而不是散在 Windows 条目里')
})

test('macOS 小节覆盖真机上真实撞过的那几类问题', () => {
  const start = doc.indexOf('### macOS：')
  const section = doc.slice(start)
  const mustMention: Array<[string, RegExp]> = [
    ['没有自动取密钥的路径', /没有自动提取密钥/],
    ['dbkey 平台不可用', /dbkey[\s\S]{0,200}不可用|不可用[\s\S]{0,200}dbkey/],
    ['venv 不完整（VENV_INCOMPLETE）', /VENV_INCOMPLETE/],
    ['cryptography 钉版本', /cryptography[\s\S]{0,40}<42/],
    ['capture-passphrase 要临时关 SIP', /csrutil disable/],
    ['panel 的一次性口令 60 秒', /60 秒/],
    ['解释器缓存文件', /python-cmd\.json/],
  ]
  for (const [label, re] of mustMention) {
    assert.match(section, re, `macOS 小节里缺了这条：${label}`)
  }
})

test('macOS 小节不把 Windows 的路径当通用路径', () => {
  const start = doc.indexOf('### macOS：')
  const section = doc.slice(start)
  // %APPDATA% 只应出现在"Windows 写法"的说明里，不能作为 macOS 的处理步骤
  const badLines = section.split('\n').filter(l => /%APPDATA%/.test(l) && !/Windows/.test(l))
  assert.deepEqual(badLines, [], `这些行把 Windows 路径当成通用路径了：${badLines.join(' | ')}`)
})
