import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { WechatMessageService } from '../src/services/wechatMessageService.js'

function runCli(home: string, args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(process.cwd(), 'bin', 'weflow-cli.ts'), ...args,
  ], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  })
}

test('message sending requires a read-only preview and explicit confirmation', () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-send-'))
  const target = 'wxid_test_send'
  const media = join(home, 'synthetic-image.png')

  try {
    writeFileSync(media, 'synthetic media', 'utf8')
    const allowed = runCli(home, ['whitelist', 'add', target, '--yes', '--json'])
    assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout)

    const preview = runCli(home, ['send', target, 'synthetic message', '--dry-run', '--json'])
    assert.equal(preview.status, 0, preview.stderr || preview.stdout)
    const previewData = JSON.parse(preview.stdout)
    assert.equal(previewData.success, true)
    assert.equal(previewData.dryRun, true)
    assert.equal(previewData.action, 'send')

    const refused = runCli(home, ['send', target, 'synthetic message', '--json'])
    assert.equal(refused.status, 1, refused.stderr || refused.stdout)
    assert.equal(JSON.parse(refused.stdout).code, 'CONFIRMATION_REQUIRED')

    const invalidRate = runCli(home, ['send', target, 'synthetic message', '--dry-run', '--json', '--rate-max', '-1'])
    assert.equal(invalidRate.status, 1, invalidRate.stderr || invalidRate.stdout)
    assert.equal(JSON.parse(invalidRate.stdout).code, 'INVALID_RATE_LIMIT')

    const mediaPreview = runCli(home, ['send', target, 'media', '--image', media, '--dry-run', '--json'])
    assert.equal(mediaPreview.status, 0, mediaPreview.stderr || mediaPreview.stdout)
    assert.match(JSON.parse(mediaPreview.stdout).preview, /synthetic-image\.png/)
    assert.equal(mediaPreview.stdout.includes(home), false)

    const invalidMedia = runCli(home, ['send', target, 'media', '--file', join(home, 'missing.txt'), '--dry-run', '--json'])
    assert.equal(invalidMedia.status, 1, invalidMedia.stderr || invalidMedia.stdout)
    assert.equal(JSON.parse(invalidMedia.stdout).code, 'INVALID_MEDIA_FILE')

    const conflicting = runCli(home, ['send', target, 'media', '--image', media, '--file', media, '--dry-run', '--json'])
    assert.equal(conflicting.status, 1, conflicting.stderr || conflicting.stdout)
    assert.equal(JSON.parse(conflicting.stdout).code, 'CONFLICTING_MEDIA')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})


test('Bot 会话 ID（xxx@im.wechat）可作为 whitelist/send 的目标', () => {
  const home = mkdtempSync(join(tmpdir(), 'weflow-send-bot-'))
  const botId = 'peer@im.wechat'
  try {
    const added = runCli(home, ['whitelist', 'add', botId, '--yes', '--json'])
    assert.equal(added.status, 0, added.stderr || added.stdout)
    const addedData = JSON.parse(added.stdout)
    assert.equal(addedData.success, true)
    assert.equal(addedData.target.wxid, botId)

    const listed = runCli(home, ['whitelist', 'list', '--json'])
    assert.equal(listed.status, 0, listed.stderr || listed.stdout)
    assert.equal(JSON.parse(listed.stdout).entries[0].wxid, botId)

    const preview = runCli(home, ['send', botId, 'synthetic bot message', '--dry-run', '--json'])
    assert.equal(preview.status, 0, preview.stderr || preview.stdout)
    const previewData = JSON.parse(preview.stdout)
    assert.equal(previewData.success, true)
    assert.equal(previewData.target.wxid, botId)

    const noLogin = runCli(home, ['send', botId, 'synthetic bot message', '--yes', '--json'])
    assert.equal(noLogin.status, 1, noLogin.stderr || noLogin.stdout)
    assert.equal(JSON.parse(noLogin.stdout).code, 'MESSAGE_CHANNEL_NOT_LOGGED_IN')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('Bot 发送按 @im.wechat 会话 ID 读取 context_token', async () => {
  const svc: any = new WechatMessageService({
    token: 'synthetic-token',
    contextTokens: { 'peer@im.wechat': 'synthetic-context-token' },
  })
  const calls: any[] = []
  svc.client = {
    token: 'synthetic-token',
    requestJson: async (method: string, path: string, options: any) => {
      calls.push({ method, path, options })
      return { message_id: 'synthetic-message-id' }
    },
  }
  assert.equal(await svc.sendText('peer@im.wechat', 'hello bot'), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, 'ilink/bot/sendmessage')
  assert.equal(calls[0].options.payload.msg.to_user_id, 'peer@im.wechat')
  assert.equal(calls[0].options.payload.msg.context_token, 'synthetic-context-token')
  // 本地 wxid 没有对应的 Bot token，不能误用 @im.wechat 的 token。
  assert.equal(await svc.sendText('wxid_local', 'hello local'), false)
  assert.equal(calls.length, 1)
})
