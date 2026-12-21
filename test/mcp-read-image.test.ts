/**
 * MCP 单图读取（issue #29 第 2 点）：按 contact + local_id 取**一张**聊天图片，以 MCP image content
 * block 直接返回；取不到时说清原因（"本机没有" vs "微信没在运行"）。纯整形 + 入口函数 + live 路由。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { buildReadImageContent, normalizeFileId, readImageFailureContent, readImageForMcp } from '../mcp-server/readImageTool.js'

test('buildReadImageContent：拿到图 → image block + 尺寸说明', () => {
  const out = buildReadImageContent({ b64: 'QUJD', mime: 'image/png', width: 720, height: 431 }, 1234)
  assert.equal(out.content.length, 2)
  const img = out.content[0] as any
  assert.equal(img.type, 'image')
  assert.equal(img.data, 'QUJD')
  assert.equal(img.mimeType, 'image/png')
  assert.match(String((out.content[1] as any).text), /图片 #1234.*720×431/)
})

test('buildReadImageContent：mime 缺失/非 image/ 时回退 image/jpeg，尺寸缺失说"尺寸未知"', () => {
  const noMime = buildReadImageContent({ b64: 'QUJD', mime: '' }, 7) as any
  assert.equal(noMime.content[0].mimeType, 'image/jpeg')
  assert.match(String(noMime.content[1].text), /尺寸未知/)
  const odd = buildReadImageContent({ b64: 'QUJD', mime: 'text/html' }, 7) as any
  assert.equal(odd.content[0].mimeType, 'image/jpeg')
})

test('buildReadImageContent：取不到 → 只回 text，带上 reason/hint（不装成功、不给 image block）', () => {
  const miss = buildReadImageContent({ reason: '本机没有这张图的副本', hint: '取缩略图密钥需要微信在运行' }, 9)
  assert.equal(miss.content.length, 1)
  const text = String((miss.content[0] as any).text)
  assert.equal((miss.content[0] as any).type, 'text')
  assert.match(text, /没取到 #9 的图片：本机没有这张图的副本；取缩略图密钥需要微信在运行/)
  assert.doesNotMatch(text, /已附上/)
  assert.equal(miss.content.some((c: any) => c.type === 'image'), false)
})

test('buildReadImageContent / readImageFailureContent：其他失败都有明确说法', () => {
  assert.match(String((buildReadImageContent({ error: '解不出数据库密钥' }, 1).content[0] as any).text), /取图失败.*解不出数据库密钥/)
  assert.match(String((buildReadImageContent(undefined, 2).content[0] as any).text), /没取到 #2 的图片/)
  assert.match(String((readImageFailureContent('脚本退出码 1', 3).content[0] as any).text), /取图失败.*脚本退出码 1/)
})

test('readImageForMcp：校验参数、解析会话、调用 read_image.py 并把结果整形', async () => {
  const calls: any[] = []
  const fakeRun = (async (script: string, args: string[], options: any) => {
    calls.push({ script, args, options })
    return { ok: true, data: { b64: 'QUJD', mime: 'image/jpeg', width: 10, height: 20 } }
  }) as any
  const resolve = async (name: unknown) => `username-for-${String(name)}`

  const textOf = (r: any) => String(r.content[0].text)
  assert.match(textOf(await readImageForMcp({}, resolve, fakeRun)), /缺少 contact/)
  assert.match(textOf(await readImageForMcp({ contact: '甲', local_id: 0 }, resolve, fakeRun)), /local_id 必须是正整数/)
  assert.match(textOf(await readImageForMcp({ contact: '甲', local_id: 'abc' }, resolve, fakeRun)), /local_id 必须是正整数/)
  assert.equal(calls.length, 0, '参数不过关时不该调脚本')

  const out = await readImageForMcp({ contact: '甲', local_id: 42 }, async () => { throw new Error('匹配到多个会话') }, fakeRun)
  assert.match(String((out.content[0] as any).text), /无法定位会话.*匹配到多个会话/)

  const ok = await readImageForMcp({ contact: '甲', local_id: '42' }, resolve, fakeRun)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].script, 'read_image.py')
  assert.deepEqual(calls[0].args, ['--talker', 'username-for-甲', '--local-id', '42', '--json'])
  assert.equal((ok.content[0] as any).type, 'image')
  assert.equal((ok.content[0] as any).data, 'QUJD')
})

test('readImageForMcp：脚本失败时回文字说明（含原因），不抛异常', async () => {
  const fakeRun = (async () => ({ ok: false, error: '配置里没有可用的 ntDbPath' })) as any
  const out = await readImageForMcp({ contact: '甲', local_id: 5 }, async () => 'wxid_x', fakeRun)
  assert.equal((out.content[0] as any).type, 'text')
  assert.match(String((out.content[0] as any).text), /取图失败.*配置里没有可用的 ntDbPath/)
})

function envWith(extra: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) out[k] = v
  return { ...out, ...extra }
}

test('live MCP：默认模式暴露 wechat.read_image，下划线模式 wechat_read_image 可路由', { timeout: 25_000 }, async () => {
  const spawn = async (env: Record<string, string>) => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', join(process.cwd(), 'mcp-server', 'index.ts')],
      stderr: 'pipe',
      env: envWith(env),
    })
    const client = new Client({ name: 'weflow-read-image-test', version: '1.0.0' })
    await client.connect(transport)
    return client
  }

  const a = await spawn({})
  try {
    const names = (await a.listTools()).tools.map(t => t.name)
    assert.equal(names.includes('wechat.read_image'), true)
  } finally {
    await a.close()
  }

  const b = await spawn({ WEFLOW_MCP_TOOL_SEP: '_' })
  try {
    const names = (await b.listTools()).tools.map(t => t.name)
    assert.equal(names.includes('wechat_read_image'), true)
    assert.equal(names.includes('wechat.read_image'), false)
    // 缺参早退（不碰数据库/脚本）：证明名字被路由进了这个新的 case
    const out = await b.callTool({ name: 'wechat_read_image', arguments: {} })
    assert.match(String((out.content[0] as any).text), /缺少 contact/)
    // file_id 分支也要经过同一路由：local_id 与 file_id 同给 → 早退的参数错误（不碰数据库/脚本）
    const both = await b.callTool({
      name: 'wechat_read_image',
      arguments: { contact: '示例会话', local_id: 1, file_id: 'b'.repeat(32) },
    })
    assert.match(String((both.content[0] as any).text), /二选一/)
  } finally {
    await b.close()
  }
})

test('readImageForMcp：file_id 与 local_id 必须二选一，file_id 走 --file-id', async () => {
  const calls: any[] = []
  const fakeRun = (async (script: string, args: string[]) => {
    calls.push({ script, args })
    return { ok: true, data: { b64: 'QUJD', mime: 'image/png' } }
  }) as any
  const resolve = async () => 'wxid_x'
  const fid = 'a'.repeat(32)
  const textOf = (r: any) => String(r.content[0].text)

  assert.match(textOf(await readImageForMcp({ contact: '甲' }, resolve, fakeRun)), /二选一/)
  assert.match(textOf(await readImageForMcp({ contact: '甲', local_id: 1, file_id: fid }, resolve, fakeRun)), /二选一/)
  assert.match(textOf(await readImageForMcp({ contact: '甲', file_id: 'zzz' }, resolve, fakeRun)), /32 位十六进制/)
  assert.equal(calls.length, 0, '参数不过关时不该调脚本')

  const ok = await readImageForMcp({ contact: '甲', file_id: fid.toUpperCase() }, resolve, fakeRun)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, ['--talker', 'wxid_x', '--file-id', fid, '--json'])
  assert.equal((ok.content[0] as any).type, 'image')
  assert.match(String((ok.content[1] as any).text), new RegExp(`file_id ${fid}`))

  const suffix = await readImageForMcp({ contact: '甲', file_id: '/tmp/dir/' + fid.toUpperCase() + '_t.dat' }, resolve, fakeRun)
  assert.equal((suffix.content[0] as any).type, 'image')
  assert.deepEqual(calls[1].args, ['--talker', 'wxid_x', '--file-id', fid, '--json'])

  const missRun = (async () => ({ ok: true, data: { reason: '这个会话的附件里没有这个 file_id 的图片' } })) as any
  const miss = await readImageForMcp({ contact: '甲', file_id: fid }, resolve, missRun)
  assert.equal((miss.content[0] as any).type, 'text')
  assert.match(String((miss.content[0] as any).text), new RegExp(`没取到 file_id ${fid} 的图片`))
  assert.equal(miss.content.some((c: any) => c.type === 'image'), false)
})

test('normalizeFileId：裸 hex / .dat / _t.dat / 路径都能归一，其余拒绝', () => {
  const fid = '0123456789abcdef0123456789abcdef'
  const sep = String.fromCharCode(92)
  assert.equal(normalizeFileId(fid), fid)
  assert.equal(normalizeFileId(fid.toUpperCase()), fid)
  assert.equal(normalizeFileId(fid + '.dat'), fid)
  assert.equal(normalizeFileId(fid.toUpperCase() + '_t.dat'), fid)
  assert.equal(normalizeFileId(fid + '_h.dat'), fid)
  assert.equal(normalizeFileId('/some/dir/' + fid + '.dat'), fid)
  assert.equal(normalizeFileId('C:' + sep + 'x' + sep + fid + '_t.dat'), fid)
  assert.equal(normalizeFileId(''), '')
  assert.equal(normalizeFileId('abc'), '')
  assert.equal(normalizeFileId('z'.repeat(32)), '')
  assert.equal(normalizeFileId(fid + '0'), '')
})

test('readImageForMcp：verify 只在 file_id 路径传 --verify（local_id 路径忽略）', async () => {
  const calls: any[] = []
  const fakeRun = (async (script: string, args: string[]) => {
    calls.push(args)
    return { ok: true, data: { b64: 'QUJD', mime: 'image/jpeg' } }
  }) as any
  const resolve = async () => 'wxid_x'
  const fid = 'a'.repeat(32)
  await readImageForMcp({ contact: '甲', file_id: fid, verify: true }, resolve, fakeRun)
  assert.deepEqual(calls[0], ['--talker', 'wxid_x', '--file-id', fid, '--verify', '--json'])
  await readImageForMcp({ contact: '甲', file_id: fid, verify: false }, resolve, fakeRun)
  assert.deepEqual(calls[1], ['--talker', 'wxid_x', '--file-id', fid, '--json'])
  await readImageForMcp({ contact: '甲', local_id: 7, verify: true }, resolve, fakeRun)
  assert.deepEqual(calls[2], ['--talker', 'wxid_x', '--local-id', '7', '--json'])
})
