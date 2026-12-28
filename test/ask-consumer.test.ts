/**
 * C 卡（S10）`ask` 消费者契约：命令执行成功 ≠ 问题已实现 ≠ 证据充分。
 *
 * 用真实 CLI 起一次离线未实现问法（不需要微信库/模型/网络）：`search_knowledge`
 * 路由未实现，`ask.py` 返回 `verdict=unimplemented` + `answer=null` + 现有命令建议。
 * 人类可读输出必须明确说"尚未实现/没有生成答案/判定：unimplemented"；
 * JSON 保留原字段与退出码，文档/消费者按 verdict/answer/verified/citations 判断。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const QUESTION = '哪篇公众号文章说过这个概念'

function withHome<T>(fn: (home: string) => T): T {
  const baseRoot = join(ROOT, 'tmp_test')
  mkdirSync(baseRoot, { recursive: true })
  const home = mkdtempSync(join(baseRoot, 'ask-consumer-'))
  try {
    return fn(home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function runCli(home: string, args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'bin/weflow-cli.ts', ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 60_000,
    env: {
      ...process.env, HOME: home, USERPROFILE: home, WEFLOW_OUTPUT_DIR: home,
      DEEPSEEK_API_KEY: '', WEFLOW_OUTPUT_FORMAT: '',
    },
  })
}

test('ask 离线未实现：exit 0 / success=true 只代表命令执行，verdict=unimplemented 且 answer=null', () => {
  withHome(home => {
    const jsonRun = runCli(home, ['ask', QUESTION, '--profile', 'offline', '--json'])
    assert.equal(jsonRun.status, 0, jsonRun.stderr || jsonRun.stdout)
    const res = JSON.parse(jsonRun.stdout)
    assert.equal(res.success, true, '命令执行成功（不是已作答）')
    assert.equal(res.route, 'search_knowledge')
    assert.equal(res.verdict, 'unimplemented', '按 verdict 识别未实现，不要只看 exit 0 / success')
    assert.equal(res.answer, null, '未实现时不得有答案')
    assert.match(String(res.note ?? ''), /尚未实现/)
    assert.match(String(res.note ?? ''), /没有生成答案/)
    assert.match(String(res.suggest ?? ''), /weflow-cli search/, '必须给出现有命令替代')
    assert.equal(Array.isArray(res.citations), false, '未作答不得带引用')
  })
})

test('ask 离线未实现：人类可读输出说清"尚未实现"与判定，不冒充已回答', () => {
  withHome(home => {
    const humanRun = runCli(home, ['ask', QUESTION, '--profile', 'offline'])
    assert.equal(humanRun.status, 0, humanRun.stderr || humanRun.stdout)
    const text = humanRun.stdout + humanRun.stderr
    assert.match(text, /尚未实现/)
    assert.match(text, /没有生成答案/)
    assert.match(text, /weflow-cli search/)
    assert.match(text, /判定：unimplemented/)
    assert.doesNotMatch(text, /判定：answered/, '未实现不能显示为已回答')
    assert.match(text, /引用校验：失败\/未执行/)
  })
})

test('capabilities 的 ask 工作流声明与实现一致（已实现路由 / 未实现判据 / 离线覆盖范围）', () => {
  withHome(home => {
    const capsRun = runCli(home, ['capabilities', '--json'])
    assert.equal(capsRun.status, 0, capsRun.stderr || capsRun.stdout)
    const caps = JSON.parse(capsRun.stdout)
    const ask = caps.workflows?.ask
    assert.ok(ask, 'capabilities.workflows.ask 应存在，供外部宿主按字段消费')
    assert.deepEqual(ask.implementedRoutes, ['promises', 'search_chats', 'stats'])
    assert.equal(ask.unimplementedVerdict, 'unimplemented')
    assert.equal(ask.answerNullWhenUnimplemented, true)
    assert.equal(ask.noEvidenceVerdict, 'insufficient')
    assert.equal(ask.offlineProfileCoversImplementedRoutesOnly, true)
    assert.match(String(ask.alternativeForUnimplemented), /success=true/)
  })
})
