/**
 * 交互提示被取消时的行为（真机 macOS 2026-12-05 撞到）。
 *
 * 现场：在 `vault init` 的 `(y/N)` 上按 Ctrl+C，屏幕上是一整段 Node 堆栈——
 *
 *     ExitPromptError: User force closed the prompt with SIGINT
 *         at .../@inquirer/core/dist/lib/create-prompt.js:113
 *         at ...emitKeys (node:internal/readline/utils:371:14)
 *
 * 而不是一句"已取消"。`inquirer` 把 Ctrl+C 变成 rejected promise，多数命令没接它。
 * 同一类问题在"stdin 不是终端"（管道、计划任务、会话里 `!` 前缀执行）时也会出现。
 *
 * 这里钉三件事：认得出来、退出码是 130（SIGINT 惯例）、提示语里**没有**堆栈痕迹。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { isPromptCancel, PROMPT_CANCEL_EXIT_CODE, promptCancelNotice } from '../bin/cliShared.js'

test('认得出 inquirer 的 ExitPromptError（按 name）', () => {
  const err = Object.assign(new Error('User force closed the prompt with SIGINT'), { name: 'ExitPromptError' })
  assert.equal(isPromptCancel(err), true)
})

test('名字丢了也要认（按 message）——不同 inquirer 版本 name 不一定在', () => {
  assert.equal(isPromptCancel(new Error('User force closed the prompt with 0 null')), true)
  assert.equal(isPromptCancel(new Error('Prompt was closed')), true)
})

test('认得 readline 的 ERR_USE_AFTER_CLOSE', () => {
  const err = Object.assign(new Error('readline was closed'), { code: 'ERR_USE_AFTER_CLOSE' })
  assert.equal(isPromptCancel(err), true)
})

test('**不**把真实错误当成取消（否则崩了也没人知道）', () => {
  assert.equal(isPromptCancel(new Error('ECONNREFUSED 127.0.0.1:8766')), false)
  assert.equal(isPromptCancel(new TypeError("Cannot read properties of undefined")), false)
  assert.equal(isPromptCancel(null), false)
  assert.equal(isPromptCancel(undefined), false)
  assert.equal(isPromptCancel('force closed the prompt'), false, '字符串不算异常对象')
})

test('退出码 130（= 被 SIGINT 中止，shell 惯例），提示语里没有堆栈', () => {
  assert.equal(PROMPT_CANCEL_EXIT_CODE, 130)
  const notice = promptCancelNotice()
  assert.match(notice, /已取消/)
  assert.doesNotMatch(notice, /at |Error|SIGINT|\.js:/, '用户看到的应该是一句话，不是堆栈')
})
