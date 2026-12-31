/**
 * WF27-24 / D-297：下游读取与旧版本兼容——两份离线样本 + 两个独立消费者 + 回读/升级与回滚回放。
 *
 * 验收面（backlog）：两个离线样本，分别验证格式读取和覆盖缺口；独立消费者能回读，缺字段时保留不确定性。
 * 计划口径（10 月）：回放旧版导出、升级及回滚样例；清洁环境可读取旧格式和新产物；升级失败时有明确恢复路径；
 * 没有验证的组合不写「支持」。
 *
 * 全部使用合成样本；把消费者与样本复制到**仓库外**临时目录后运行（Python 标准库 / Node 内置模块），
 * 不联网、不读真实数据、不依赖仓库 import。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'

const ROOT = resolve(process.cwd())
const EXAMPLES = join(ROOT, 'examples', 'downstream')
const SAMPLES = join(EXAMPLES, 'samples')
const READBACK = join(ROOT, 'scripts', 'export', 'readback.py')
const PY = process.platform === 'win32' ? 'python' : 'python3'
const CONSUMER_PY = 'consume_export.py'
const CONSUMER_MJS = 'consume_export.mjs'

interface RunResult {
  status: number | null
  body: any
  stdout: string
  stderr: string
}

/** 仓库外清洁目录：只放消费者、样本与（可选）readback.py，不放 node_modules/仓库文件。 */
function makeCleanDir(withReadback = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'weflow-downstream-clean-'))
  assert.equal(resolve(dir).startsWith(ROOT + sep), false, '清洁目录必须在仓库之外')
  cpSync(join(EXAMPLES, CONSUMER_PY), join(dir, CONSUMER_PY))
  cpSync(join(EXAMPLES, CONSUMER_MJS), join(dir, CONSUMER_MJS))
  cpSync(SAMPLES, join(dir, 'samples'), { recursive: true })
  if (withReadback) cpSync(READBACK, join(dir, 'readback.py'))
  return dir
}

function runConsumer(dir: string, lang: 'py' | 'mjs', file: string, asJson = true): RunResult {
  const args = lang === 'py'
    ? [join(dir, CONSUMER_PY), file, ...(asJson ? ['--json'] : [])]
    : [join(dir, CONSUMER_MJS), file, ...(asJson ? ['--json'] : [])]
  const r = spawnSync(lang === 'py' ? PY : process.execPath, args, {
    cwd: dir, encoding: 'utf8', timeout: 60_000,
  })
  let body: any = null
  if (asJson && r.stdout && r.stdout.trim()) {
    try { body = JSON.parse(r.stdout) } catch { body = null }
  }
  return { status: r.status, body, stdout: r.stdout || '', stderr: r.stderr || '' }
}

function runReadback(dir: string, file: string): RunResult {
  const r = spawnSync(PY, [join(dir, 'readback.py'), file, '--json'], {
    cwd: dir, encoding: 'utf8', timeout: 60_000,
  })
  let body: any = null
  if (r.stdout && r.stdout.trim()) {
    try { body = JSON.parse(r.stdout) } catch { body = null }
  }
  return { status: r.status, body, stdout: r.stdout || '', stderr: r.stderr || '' }
}

const codes = (gaps: Array<{ code: string }>) => gaps.map(g => g.code)

test('样本目录：两份合成离线样本存在且不放真实数据（wxid_example_* 占位）', () => {
  for (const rel of [
    'format-read/legacy-raw.json',
    'format-read/contract-v1.json',
    'format-read/messages.jsonl',
    'coverage-gap/partial-v1.json',
    'coverage-gap/missing-fields.jsonl',
  ]) {
    const p = join(SAMPLES, rel)
    assert.ok(existsSync(p), `缺少离线样本 ${rel}`)
    const text = readFileSync(p, 'utf8')
    assert.match(text, /wxid_example_|联系人A|仅显示名/, `${rel} 应使用明确的合成占位数据`)
    assert.doesNotMatch(text, /wxid_(?!example_)[A-Za-z0-9]{6,}/, `${rel} 不应像真实 wxid`)
  }
})

test('样本一（format-read）：旧 raw / 新 v1 / JSONL 在仓库外被 Python 与 Node 两个独立消费者一致回读', () => {
  const dir = makeCleanDir()
  try {
    // 旧版 raw 数组：可读，但无 envelope/coverage，类型/新字段缺失 → 保留不确定性
    const legacyFile = join(dir, 'samples', 'format-read', 'legacy-raw.json')
    const pyLegacy = runConsumer(dir, 'py', legacyFile)
    const jsLegacy = runConsumer(dir, 'mjs', legacyFile)
    assert.equal(pyLegacy.status, 0, pyLegacy.stderr)
    assert.equal(jsLegacy.status, 0, jsLegacy.stderr)
    assert.deepEqual(pyLegacy.body, jsLegacy.body, 'Python 与 Node 消费者对旧格式输出必须一致')
    const legacy = pyLegacy.body
    assert.equal(legacy.format, 'raw-json')
    assert.equal(legacy.schema, 'weflow-export/raw')
    assert.equal(legacy.recordCount, 3)
    assert.equal(legacy.completeness, 'unverified', '旧格式没有 envelope/coverage，不能声称完整')
    assert.equal(legacy.coverage.reported, false)
    assert.ok(codes(legacy.gaps).includes('OLD_FORMAT_NO_ENVELOPE'))
    assert.ok(codes(legacy.gaps).includes('COVERAGE_UNKNOWN'))
    assert.ok(codes(legacy.gaps).includes('MISSING_FIELDS'))
    assert.ok(codes(legacy.gaps).includes('UNKNOWN_TYPE'))
    assert.equal(legacy.messages[0].time, 1704067200)
    assert.equal(legacy.messages[0].sender, 'wxid_example_a')
    assert.equal(legacy.messages[0].content, '旧格式消息：明早九点开会')
    assert.equal(legacy.messages[0].type, 'other', '缺 localType/messageType 时映射 other，不丢消息')
    assert.equal(legacy.messages[0].typeKnown, false)
    assert.deepEqual(legacy.messages[0].missingFields, ['localType', 'messageType', 'rawContent'])
    assert.equal(legacy.fieldGaps.messagesWithoutCreateTime, 0, '旧格式有时间时不能误标未知')
    assert.equal(legacy.fieldGaps.messagesWithUnknownType, 3)

    // 新产物 v1：完整 coverage/meta，全字段齐全 → complete 且无缺口
    const v1File = join(dir, 'samples', 'format-read', 'contract-v1.json')
    const pyV1 = runConsumer(dir, 'py', v1File)
    const jsV1 = runConsumer(dir, 'mjs', v1File)
    assert.equal(pyV1.status, 0, pyV1.stderr)
    assert.equal(jsV1.status, 0, jsV1.stderr)
    assert.deepEqual(pyV1.body, jsV1.body)
    const v1 = pyV1.body
    assert.equal(v1.format, 'weflow-message/v1')
    assert.equal(v1.schema, 'weflow-message/v1')
    assert.equal(v1.recordCount, 3)
    assert.equal(v1.completeness, 'complete')
    assert.deepEqual(v1.gaps, [])
    assert.deepEqual(v1.coverage, {
      reported: true, requestedFrom: 1704067200, requestedTo: 1704067320, requestedLimit: 0,
      returned: 3, mayHaveMore: false, oldestCreateTime: 1704067200, newestCreateTime: 1704067320,
    })
    assert.equal(v1.meta.coverage, 'complete')
    assert.equal(v1.fieldGaps.totalMissingFieldOccurrences, 0)
    assert.equal(v1.messages[2].type, 'link')
    assert.equal(v1.messages[2].typeSource, 'messageType')
    assert.equal(v1.messages[1].sender, 'wxid_example_me')
    assert.equal(v1.messages[1].isSend, true)

    // 新 JSONL：可读、字段齐全，但没有 envelope/coverage → unverified
    const jsonlFile = join(dir, 'samples', 'format-read', 'messages.jsonl')
    const pyJsonl = runConsumer(dir, 'py', jsonlFile)
    const jsJsonl = runConsumer(dir, 'mjs', jsonlFile)
    assert.equal(pyJsonl.status, 0, pyJsonl.stderr)
    assert.equal(jsJsonl.status, 0, jsJsonl.stderr)
    assert.deepEqual(pyJsonl.body, jsJsonl.body)
    const jsonl = pyJsonl.body
    assert.equal(jsonl.format, 'jsonl')
    assert.equal(jsonl.schema, 'weflow-export-jsonl/v1')
    assert.equal(jsonl.recordCount, 2)
    assert.equal(jsonl.completeness, 'unverified', 'JSONL 没有 envelope/coverage，不能声称完整')
    assert.deepEqual(codes(jsonl.gaps), ['NO_COVERAGE_METADATA'])
    assert.equal(jsonl.messages[0].type, 'image')
    assert.equal(jsonl.messages[0].content, '[图片]')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('样本二（coverage-gap）：覆盖缺口与缺字段保留不确定性（不猜时间/发送者/内容/类型）', () => {
  const dir = makeCleanDir()
  try {
    const partialFile = join(dir, 'samples', 'coverage-gap', 'partial-v1.json')
    const pyPartial = runConsumer(dir, 'py', partialFile)
    const jsPartial = runConsumer(dir, 'mjs', partialFile)
    assert.equal(pyPartial.status, 0, pyPartial.stderr)
    assert.equal(jsPartial.status, 0, jsPartial.stderr)
    assert.deepEqual(pyPartial.body, jsPartial.body)
    const partial = pyPartial.body
    assert.equal(partial.format, 'weflow-message/v1')
    assert.equal(partial.completeness, 'partial', '分片失败/截断/失败回执/还有更多 → partial')
    for (const code of [
      'COVERAGE_PARTIAL', 'SHARD_READ_FAILED', 'SHARD_UNREADABLE', 'RANGE_TRUNCATED_EARLY',
      'SHARDS_FAILED', 'FAILURE_REPORTED', 'MAY_HAVE_MORE', 'MISSING_FIELDS', 'UNKNOWN_TYPE', 'TIME_BOUNDS_PARTIAL',
    ]) {
      assert.ok(codes(partial.gaps).includes(code), `缺口应包含 ${code}，实际 ${codes(partial.gaps)}`)
    }
    assert.equal(partial.coverage.reported, true)
    assert.equal(partial.coverage.requestedLimit, 100)
    assert.equal(partial.coverage.returned, 4)
    assert.equal(partial.coverage.mayHaveMore, true)
    assert.equal(partial.meta.coverage, 'partial')
    assert.equal(partial.meta.shards.failed, 1)
    assert.equal(partial.failure.code, 'query-failed')
    assert.match(partial.failure.next, /check --deep --json/)

    const [m1, m2, m3, m4] = partial.messages
    assert.equal(m1.timeKnown, true)
    assert.equal(m1.contentSource, 'parsedContent')
    // m2：只有 senderDisplay，没有 senderUsername → 身份未知，显示名仅作展示，不从显示名推断身份
    assert.equal(m2.sender, 'unknown')
    assert.equal(m2.senderKnown, false)
    assert.equal(m2.senderDisplay, '联系人A（仅显示名）')
    assert.deepEqual(m2.missingFields, ['senderUsername'])
    // m3：缺 createTime、缺 messageType、localType=9999 未知类型 → 时间 null/未知、类型 other 但保留原值
    assert.equal(m3.time, null)
    assert.equal(m3.timeKnown, false)
    assert.equal(m3.type, 'other')
    assert.equal(m3.typeKnown, false)
    assert.equal(m3.typeSource, 'unknown')
    assert.equal(m3.localType, 9999)
    assert.deepEqual(m3.missingFields, ['createTime', 'messageType'])
    assert.equal(m3.content, '部分覆盖样本：未知类型与缺失时间')
    // m4：parsedContent 与 rawContent 都缺 → 内容未知（null），不编造空串
    assert.equal(m4.content, null)
    assert.equal(m4.contentKnown, false)
    assert.equal(m4.contentSource, 'missing')
    assert.deepEqual(m4.missingFields, ['parsedContent', 'rawContent'])
    assert.equal(partial.fieldGaps.messagesWithoutAnyContent, 1)
    assert.equal(partial.fieldGaps.messagesWithoutCreateTime, 1)
    assert.equal(partial.fieldGaps.messagesWithoutSenderIdentity, 1)
    assert.equal(partial.fieldGaps.messagesWithUnknownType, 1)
    assert.deepEqual(partial.fieldGaps.missingFieldCounts, {
      createTime: 1, messageType: 1, parsedContent: 1, rawContent: 1, senderUsername: 1,
    })

    const gapJsonlFile = join(dir, 'samples', 'coverage-gap', 'missing-fields.jsonl')
    const pyGapJsonl = runConsumer(dir, 'py', gapJsonlFile)
    const jsGapJsonl = runConsumer(dir, 'mjs', gapJsonlFile)
    assert.equal(pyGapJsonl.status, 0, pyGapJsonl.stderr)
    assert.deepEqual(pyGapJsonl.body, jsGapJsonl.body)
    const gapJsonl = pyGapJsonl.body
    assert.equal(gapJsonl.completeness, 'unverified')
    assert.ok(codes(gapJsonl.gaps).includes('TIME_BOUNDS_PARTIAL'))
    assert.ok(codes(gapJsonl.gaps).includes('UNKNOWN_TYPE'))
    const [j1, j2, j3] = gapJsonl.messages
    assert.equal(j1.typeKnown, false)
    assert.equal(j2.type, 'other')
    assert.equal(j2.localType, 7777)
    assert.equal(j2.typeKnown, false)
    assert.equal(j3.timeKnown, false)
    assert.equal(j3.senderKnown, false)
    assert.equal(j3.senderDisplay, '仅显示名')
    assert.equal(j3.type, 'text')
    assert.equal(j3.typeSource, 'localType')
    assert.equal(j3.content, '只有原始内容')
    assert.equal(j3.contentSource, 'rawContent', '只有 rawContent 时标注来源，不冒充 parsedContent')
    assert.equal(j3.contentKnown, true)
    assert.equal(gapJsonl.fieldGaps.messagesWithoutAnyContent, 0)
    assert.deepEqual(gapJsonl.fieldGaps.missingFieldCounts, {
      createTime: 1, localType: 1, messageType: 3, parsedContent: 1, rawContent: 2, senderUsername: 1,
    })

    // 人类可读输出也要把不确定性显示出来，而不是静默留空
    const human = runConsumer(dir, 'py', partialFile, false)
    assert.equal(human.status, 0, human.stderr)
    assert.match(human.stdout, /完整度: partial/)
    assert.match(human.stdout, /时间未知/)
    assert.match(human.stdout, /发送者未知/)
    assert.match(human.stdout, /内容未知/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('独立回读脚本 readback.py：在仓库外对两份样本给出与消费者一致的完整性/缺口/字段缺口', () => {
  const dir = makeCleanDir(true)
  try {
    const cases: Array<[string, string, string[]]> = [
      ['format-read/legacy-raw.json', 'unverified', ['OLD_FORMAT_NO_ENVELOPE', 'COVERAGE_UNKNOWN', 'MISSING_FIELDS', 'UNKNOWN_TYPE']],
      ['format-read/contract-v1.json', 'complete', []],
      ['format-read/messages.jsonl', 'unverified', ['NO_COVERAGE_METADATA']],
      ['coverage-gap/partial-v1.json', 'partial', [
        'COVERAGE_PARTIAL', 'SHARD_READ_FAILED', 'SHARD_UNREADABLE', 'RANGE_TRUNCATED_EARLY',
        'SHARDS_FAILED', 'FAILURE_REPORTED', 'MAY_HAVE_MORE', 'MISSING_FIELDS', 'UNKNOWN_TYPE', 'TIME_BOUNDS_PARTIAL',
      ]],
      ['coverage-gap/missing-fields.jsonl', 'unverified', ['NO_COVERAGE_METADATA', 'MISSING_FIELDS', 'UNKNOWN_TYPE', 'TIME_BOUNDS_PARTIAL']],
    ]
    for (const [rel, completeness, expectedGaps] of cases) {
      const file = join(dir, 'samples', rel)
      const rb = runReadback(dir, file)
      assert.equal(rb.status, 0, `${rel}: ${rb.stderr}`)
      assert.equal(rb.body.ok, true)
      assert.equal(rb.body.completeness, completeness, `${rel} completeness`)
      assert.deepEqual(codes(rb.body.gaps), expectedGaps, `${rel} gaps`)
      const consumer = runConsumer(dir, 'py', file)
      assert.equal(consumer.status, 0, consumer.stderr)
      assert.deepEqual(rb.body.fieldGaps, consumer.body.fieldGaps, `${rel}: 回读脚本与消费者的字段缺口必须一致`)
    }
    // 旧 raw 的既有字段/语义不变（additive 新字段）
    const legacyRb = runReadback(dir, join(dir, 'samples', 'format-read', 'legacy-raw.json'))
    assert.equal(legacyRb.body.schema, 'weflow-export/raw')
    assert.equal(legacyRb.body.count, 3)
    assert.equal(legacyRb.body.oldestCreateTime, 1704067200)
    assert.equal(legacyRb.body.newestCreateTime, 1704067320)
    const v1Rb = runReadback(dir, join(dir, 'samples', 'format-read', 'contract-v1.json'))
    assert.equal(v1Rb.body.meta.coverage, 'complete')
    assert.equal(v1Rb.body.coverage.returned, 3)
    assert.equal(v1Rb.body.coverage.mayHaveMore, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('升级与回滚回放：旧版导出可被新消费者读、新产物可读；升级失败明确报错且不破坏旧导出，回滚后旧导出仍可读', () => {
  const dir = makeCleanDir(true)
  try {
    // 旧版导出（raw 数组）作为升级前的存量文件
    const legacy = join(dir, 'samples', 'format-read', 'legacy-raw.json')
    const oldFile = join(dir, 'export.json')
    writeFileSync(oldFile, readFileSync(legacy))
    const oldHash = readFileSync(oldFile)
    for (const lang of ['py', 'mjs'] as const) {
      const r = runConsumer(dir, lang, oldFile)
      assert.equal(r.status, 0, `${lang}: ${r.stderr}`)
      assert.equal(r.body.format, 'raw-json')
      assert.equal(r.body.recordCount, 3)
    }

    // 升级后：新产物 v1 可读（完整）
    const v1 = join(dir, 'samples', 'format-read', 'contract-v1.json')
    const v1Read = runConsumer(dir, 'mjs', v1)
    assert.equal(v1Read.status, 0, v1Read.stderr)
    assert.equal(v1Read.body.completeness, 'complete')
    assert.equal(v1Read.body.recordCount, 3)

    // 升级失败：写坏/截断的新文件必须明确失败（不是"读成功"），且不覆盖/不破坏旧导出
    const failed = join(dir, 'upgrade-failed.json')
    writeFileSync(failed, '{"schema":"weflow-message/v1","messages":[')
    for (const lang of ['py', 'mjs'] as const) {
      const r = runConsumer(dir, lang, failed)
      assert.equal(r.status, 1, `${lang} 对损坏文件应退 1`)
      assert.equal(r.body.ok, false)
      assert.equal(r.body.code, 'INVALID_JSON')
      assert.equal(r.body.input, 'upgrade-failed.json')
    }
    const rbBad = runReadback(dir, failed)
    assert.equal(rbBad.status, 1)
    assert.equal(rbBad.body.ok, false)
    assert.equal(rbBad.body.code, 'INVALID_JSON')
    // 旧导出未被触碰，回滚/恢复后仍可读（字节一致）
    assert.deepEqual(readFileSync(oldFile), oldHash, '失败的新写入不得改动旧导出')
    const recovered = runConsumer(dir, 'py', oldFile)
    assert.equal(recovered.status, 0, recovered.stderr)
    assert.equal(recovered.body.recordCount, 3)
    const oldRb = runReadback(dir, oldFile)
    assert.equal(oldRb.status, 0)
    assert.equal(oldRb.body.count, 3)

    // 形状错误但不是 JSON 语法错：缺 messages / 未知 schema 要明确拒绝
    const wrongShape = join(dir, 'wrong-shape.json')
    writeFileSync(wrongShape, JSON.stringify({ schema: 'weflow-message/v1', messages: {} }))
    const ws = runConsumer(dir, 'mjs', wrongShape)
    assert.equal(ws.status, 1)
    assert.equal(ws.body.code, 'INVALID_ENVELOPE')
    const unknownShape = join(dir, 'unknown-shape.json')
    writeFileSync(unknownShape, JSON.stringify({ hello: 'world' }))
    const us = runConsumer(dir, 'py', unknownShape)
    assert.equal(us.status, 1)
    assert.equal(us.body.code, 'UNSUPPORTED_SHAPE')

    // 兼容：旧版「对象包 messages」形态（DATA_CONTRACT 要求容忍）也能读
    const legacyObject = join(dir, 'legacy-object.json')
    writeFileSync(legacyObject, JSON.stringify({
      messages: [{ localId: 1, createTime: 1704067200, senderUsername: 'wxid_example_a', parsedContent: '对象包消息' }],
    }))
    const pyObj = runConsumer(dir, 'py', legacyObject)
    const jsObj = runConsumer(dir, 'mjs', legacyObject)
    assert.equal(pyObj.status, 0, pyObj.stderr)
    assert.equal(jsObj.status, 0, jsObj.stderr)
    assert.deepEqual(pyObj.body, jsObj.body)
    assert.equal(pyObj.body.format, 'raw-json')
    assert.equal(pyObj.body.recordCount, 1)
    assert.ok(codes(pyObj.body.gaps).includes('OLD_FORMAT_NO_ENVELOPE'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('消费者零仓库依赖（只用标准库/内置模块），脱离仓库也能运行', () => {
  const py = readFileSync(join(EXAMPLES, CONSUMER_PY), 'utf8')
  const js = readFileSync(join(EXAMPLES, CONSUMER_MJS), 'utf8')
  assert.doesNotMatch(py, /^\s*(?:from|import)\s+(?:scripts|src|_utils|weflow)\b/m, 'Python 消费者不得 import 仓库模块')
  assert.doesNotMatch(py, /WEFLOW_CLI|cli\.cjs|node_modules/, 'Python 消费者不得依赖仓库/CLI')
  assert.doesNotMatch(js, /from\s+['"]\.\.?\/(?:\.\.\/)*(?:src|scripts|bin|dist)\//, 'Node 消费者不得 import 仓库模块')
  assert.doesNotMatch(js, /WEFLOW_CLI|cli\.cjs|node_modules/, 'Node 消费者不得依赖仓库/CLI')
  assert.match(py, /import argparse[\s\S]*import json/, 'Python 消费者只用标准库')
  assert.match(js, /from 'node:fs'/, 'Node 消费者只用内置模块')
})
