/**
 * MCP 的**单图读取**工具（issue #29 第 2 点）：按会话 + 消息 `local_id`（或磁盘文件名里的
 * `file_id`）取**一张**聊天图片，直接以 MCP `image` content block 交给客户端
 * （`{ type: 'image', data, mimeType }`），不走助手 `look_at_image` 的侧信道（那条路把图挂给
 * 助手自己的模型看，而 MCP 只回文本，所以它仍在 `MCP_EXCLUDED` 里）。
 *
 * 解码与定位全部交给 `scripts/read_image.py`（本机只读；区分「本机没有这张图」与
 * 「微信没在运行所以看不到」）。这里只做参数校验与结果整形：拿到图 → image block + 一行说明；
 * 没拿到 → 明确的 text（不装成功、不谎称附图）。不会触发整段 `--media` 导出。
 */
import type { ReadImageResult } from '../src/types/pythonOutputs.js'
import { runPythonJson } from '../src/services/pythonBridge.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

/** 直接沿用 MCP SDK 的返回值类型（text / image content block 都在里面）。 */
export type ReadImageToolResult = CallToolResult

function safeMime(value: unknown): string {
  const mime = String(value || '').trim().toLowerCase()
  return mime.startsWith('image/') ? mime : 'image/jpeg'
}

function textResult(text: string): ReadImageToolResult {
  return { content: [{ type: 'text', text }] }
}

/** 展示用标识：local_id 是数字（`#1234`），file_id 由调用方传 `file_id <hex>`。 */
function subjectOf(idOrSubject: number | string): string {
  return typeof idOrSubject === 'number' ? `#${idOrSubject}` : String(idOrSubject)
}

/**
 * 把 file_id 的常见写法归一成 32 位小写 hex；认不出返回空串。
 * 接受：裸 hex（任意大小写）、`<hex>.dat`、`<hex>_t.dat`（及 `_h/_b/_c` 后缀）、带目录的路径（只看文件名）。
 */
export function normalizeFileId(value: unknown): string {
  let raw = String(value ?? '').trim().replace(/\\/g, '/')
  const slash = raw.lastIndexOf('/')
  if (slash >= 0) raw = raw.slice(slash + 1)
  raw = raw.toLowerCase().replace(/\.dat$/, '').replace(/[._][thbc]$/, '')
  return /^[0-9a-f]{32}$/.test(raw) ? raw : ''
}

/** `read_image.py` 的 JSON → MCP content blocks（纯函数：拿到图给 image block，取不到说清原因）。 */
export function buildReadImageContent(
  payload: ReadImageResult | undefined,
  idOrSubject: number | string,
): ReadImageToolResult {
  const subject = subjectOf(idOrSubject)
  const b64 = String(payload?.b64 || '').trim()
  if (b64) {
    const mime = safeMime(payload?.mime)
    const size = payload?.width && payload?.height ? `${payload.width}×${payload.height}` : '尺寸未知'
    return {
      content: [
        { type: 'image', data: b64, mimeType: mime },
        { type: 'text', text: `图片 ${subject}（${size}，${mime}）` },
      ],
    }
  }
  const reason = String(payload?.reason || '').trim()
  const hint = String(payload?.hint || '').trim()
  if (reason) {
    return textResult(`没取到 ${subject} 的图片：${reason}${hint ? `；${hint}` : ''}`)
  }
  if (payload?.error) {
    return textResult(`取图失败（${subject}）：${String(payload.error).slice(0, 200)}`)
  }
  return textResult(`没取到 ${subject} 的图片：本机没有这张图的副本`)
}

export function readImageFailureContent(error: string, idOrSubject: number | string): ReadImageToolResult {
  return textResult(`取图失败（${subjectOf(idOrSubject)}）：${String(error || '脚本没有给出原因').slice(0, 200)}`)
}

/**
 * 工具入口：校验参数 → 解析会话 → 调 `read_image.py` → 整形为 MCP content。
 * `local_id` 与 `file_id` **必须二选一**（都给/都不给都说清，不调脚本）。
 * `run` 可注入，便于测试（默认走 pythonBridge）。
 */
export async function readImageForMcp(
  args: Record<string, any>,
  resolveTalker: (input: unknown) => Promise<string>,
  run: typeof runPythonJson = runPythonJson,
): Promise<ReadImageToolResult> {
  const contact = String(args?.contact ?? '').trim()
  if (!contact) return textResult('缺少 contact 参数（会话 ID 或唯一匹配的会话名称）')

  const rawLocal = args?.local_id
  const hasLocal = rawLocal !== undefined && rawLocal !== null && String(rawLocal).trim() !== ''
  const rawFileId = String(args?.file_id ?? '').trim()
  const hasFile = rawFileId !== ''
  if (hasLocal === hasFile) {
    return textResult('local_id 与 file_id 必须二选一（不能都传，也不能都不传）')
  }

  let localId = 0
  let fileId = ''
  if (hasLocal) {
    localId = typeof rawLocal === 'number' ? rawLocal : Number(String(rawLocal).trim())
    if (!Number.isInteger(localId) || localId < 1) return textResult('local_id 必须是正整数（消息的 local_id）')
  } else {
    fileId = normalizeFileId(rawFileId)
    if (!fileId) return textResult('file_id 必须是 32 位十六进制（可带 .dat / _t.dat 后缀）')
  }
  const subject: number | string = hasLocal ? localId : `file_id ${fileId}`

  let talker: string
  try {
    talker = await resolveTalker(contact)
  } catch (error) {
    return textResult(`无法定位会话：${error instanceof Error ? error.message : String(error)}`)
  }
  const verify = (args?.verify === true || args?.verify === 'true') && !hasLocal
  const argv = ['--talker', talker]
  if (hasLocal) argv.push('--local-id', String(localId))
  else {
    argv.push('--file-id', fileId)
    if (verify) argv.push('--verify')
  }
  argv.push('--json')
  const r = await run<ReadImageResult>('read_image.py', argv, { timeoutMs: 90_000 })
  if (!r.ok) return readImageFailureContent(r.error || '脚本没有给出原因', subject)
  return buildReadImageContent(r.data, subject)
}
