/**
 * MCP 单条附件读取（P0-3）：图片 → image 块、语音 → audio 块、文件/视频 → 嵌入资源（blob）；
 * 取不到 / 参数错 → 明确 text。含 readAttachmentForMcp 的参数校验与注入 run，以及 live 路由。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { buildAttachmentContent, readAttachmentForMcp } from '../mcp-server/readAttachmentTool.js'

const textOf = (r: any) => String(r.content[0].text)

test('buildAttachmentContent：image / audio / file resource / 取不到 / 失败', () => {
  const img = buildAttachmentContent(
    { kind: 'image', b64: 'QUJD', mime: 'image/png', bytes: 3, name: 'a.png' }, 7)
  assert.equal((img.content[0] as any).type, 'image')
  assert.equal((img.content[0] as any).mimeType, 'image/png')
  assert.match(String((img.content[1] as any).text), /附件 #7.*image.*a\.png/)

  const voice = buildAttachmentContent(
    { kind: 'voice', b64: 'UklGRg==', mime: 'audio/wav', bytes: 8, name: 'voice_7.wav' }, 7)
  assert.equal((voice.content[0] as any).type, 'audio')
  assert.equal((voice.content[0] as any).mimeType, 'audio/wav')

  const fid = 'a'.repeat(32)
  const file = buildAttachmentContent(
    { kind: 'file', b64: 'JVBERg==', mime: 'application/pdf', bytes: 5, name: '报告.pdf', md5: fid }, 9)
  const res = file.content[0] as any
  assert.equal(res.type, 'resource')
  assert.equal(res.resource.mimeType, 'application/pdf')
  assert.equal(res.resource.blob, 'JVBERg==')
  assert.equal(res.resource.uri, `weflow://attachment/${fid}`)
  assert.match(String((file.content[1] as any).text), /附件 #9.*file.*报告\.pdf/)

  const miss = buildAttachmentContent({ reason: '本机没有这个文件的副本' }, 9)
  assert.equal((miss.content[0] as any).type, 'text')
  assert.match(textOf(miss), /没取到 #9 的附件：本机没有这个文件的副本/)
  const err = buildAttachmentContent({ error: 'boom' }, 9)
  assert.match(textOf(err), /取附件失败（#9）：boom/)
  assert.equal(miss.content.some((c: any) => c.type === 'image' || c.type === 'resource'), false)
})

test('readAttachmentForMcp：二选一校验、传参、失败不抛异常', async () => {
  const calls: any[] = []
  const fakeRun = (async (script: string, args: string[]) => {
    calls.push({ script, args })
    return { ok: true, data: { kind: 'file', b64: 'JVBERg==', mime: 'application/pdf', name: 'a.pdf', bytes: 5 } }
  }) as any
  const resolve = async () => 'wxid_x'
  const fid = '0123456789abcdef0123456789abcdef'

  assert.match(textOf(await readAttachmentForMcp({}, resolve, fakeRun)), /缺少 contact/)
  assert.match(textOf(await readAttachmentForMcp({ contact: '甲' }, resolve, fakeRun)), /二选一/)
  assert.match(textOf(await readAttachmentForMcp({ contact: '甲', local_id: 1, file_id: fid }, resolve, fakeRun)), /二选一/)
  assert.match(textOf(await readAttachmentForMcp({ contact: '甲', file_id: 'zzz' }, resolve, fakeRun)), /32 位十六进制/)
  assert.equal(calls.length, 0, '参数不过关不调脚本')

  const local = await readAttachmentForMcp({ contact: '甲', local_id: 42 }, resolve, fakeRun)
  assert.deepEqual(calls[0], { script: 'read_attachment.py', args: ['--talker', 'wxid_x', '--local-id', '42', '--json'] })
  assert.equal((local.content[0] as any).type, 'resource')

  await readAttachmentForMcp({ contact: '甲', file_id: fid.toUpperCase() + '_t.dat' }, resolve, fakeRun)
  assert.deepEqual(calls[1].args, ['--talker', 'wxid_x', '--file-id', fid, '--json'])

  const denied = await readAttachmentForMcp({ contact: '甲', local_id: 1 }, async () => { throw new Error('未找到对应会话') }, fakeRun)
  assert.match(textOf(denied), /无法定位会话：未找到对应会话/)

  const failed = await readAttachmentForMcp({ contact: '甲', local_id: 1 }, resolve,
    (async () => ({ ok: false, error: '配置里没有可用的 ntDbPath' })) as any)
  assert.match(textOf(failed), /取附件失败（#1）：配置里没有可用的 ntDbPath/)
})

test('live：read_attachment 与 storage/bonds/promises/leads 在工具表里，缺参被路由', { timeout: 25_000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
    stderr: 'pipe',
  })
  const client = new Client({ name: 'weflow-attachment-test', version: '1.0.0' })
  try {
    await client.connect(transport)
    const names = (await client.listTools()).tools.map(t => t.name)
    for (const name of ['wechat.read_attachment', 'wechat.storage_overview', 'wechat.bonds', 'wechat.promises', 'wechat.leads']) {
      assert.ok(names.includes(name), `缺工具 ${name}`)
    }
    const out = await client.callTool({ name: 'wechat.read_attachment', arguments: {} })
    assert.match(String((out.content[0] as any).text), /缺少 contact/)
    const both = await client.callTool({
      name: 'wechat.read_attachment',
      arguments: { contact: '示例会话', local_id: 1, file_id: 'b'.repeat(32) },
    })
    assert.match(String((both.content[0] as any).text), /二选一/)
    const badArg = await client.callTool({ name: 'wechat.bonds', arguments: { days: 0 } })
    assert.match(String((badArg.content[0] as any).text), /参数错误/)
  } finally {
    await client.close()
  }
})
