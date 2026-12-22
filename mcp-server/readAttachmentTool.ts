/**
 * MCP 的**单条附件读取**工具（生态调研 P0-3）：按会话 + 消息 `local_id`（或 `file_id`/附件 md5）
 * 取一条消息的附件，直接以 MCP content block 交给客户端：
 * - 图片 → `{ type: 'image', data, mimeType }`
 * - 语音（SILK 解码后的 WAV）→ `{ type: 'audio', data, mimeType: 'audio/wav' }`
 * - 文件 / 视频 → MCP 嵌入资源 `{ type: 'resource', resource: { uri, mimeType, blob } }`（≤8 MiB）
 * 取不到 / 太大 / 不是附件 → 明确 text（不装成功）。
 *
 * 解码/定位全部交给 `scripts/read_attachment.py`（图片再复用 `read_image.py` 那条通路；
 * 语音走 `wechat_voice`；文件/视频走 `hardlink.db`）；不会触发整段 `--media` 导出。
 */
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { runPythonJson } from '../src/services/pythonBridge.js'
import { normalizeFileId } from './readImageTool.js'

export interface AttachmentReadResult {
  kind?: string
  b64?: string
  mime?: string
  bytes?: number
  name?: string
  md5?: string
  reason?: string
  error?: string
}

export function attachmentSubject(idOrSubject: number | string): string {
  return typeof idOrSubject === 'number' ? `#${idOrSubject}` : String(idOrSubject)
}

function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

function safeMime(value: unknown, kind: string): string {
  const mime = String(value || '').trim().toLowerCase()
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)) return mime
  if (kind === 'image') return 'image/jpeg'
  if (kind === 'voice') return 'audio/wav'
  if (kind === 'video') return 'video/mp4'
  return 'application/octet-stream'
}

function kindOf(data: AttachmentReadResult, mime: string): string {
  const kind = String(data.kind || '').trim().toLowerCase()
  if (kind) return kind
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'voice'
  if (mime.startsWith('video/')) return 'video'
  return 'file'
}

/** `read_attachment.py` 的 JSON → MCP content blocks（纯函数；测试可直接调）。 */
export function buildAttachmentContent(
  data: AttachmentReadResult | undefined,
  idOrSubject: number | string,
): CallToolResult {
  const subject = attachmentSubject(idOrSubject)
  const b64 = String(data?.b64 || '').trim()
  if (b64) {
    const kind = kindOf(data || {}, safeMime(data?.mime, 'file'))
    const mime = safeMime(data?.mime, kind)
    const name = data?.name ? `，${data.name}` : ''
    const bytes = data?.bytes !== undefined ? `${data.bytes} 字节` : '大小未知'
    const caption = `附件 ${subject}（${kind}${name}，${bytes}，${mime}）`
    if (mime.startsWith('image/')) {
      return {
        content: [
          { type: 'image', data: b64, mimeType: mime },
          { type: 'text', text: caption },
        ],
      }
    }
    if (mime.startsWith('audio/')) {
      return {
        content: [
          { type: 'audio', data: b64, mimeType: mime },
          { type: 'text', text: caption },
        ],
      }
    }
    const ref = String(data?.md5 || data?.name || 'item').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'item'
    return {
      content: [
        {
          type: 'resource',
          resource: { uri: `weflow://attachment/${ref}`, mimeType: mime, blob: b64 },
        },
        { type: 'text', text: caption },
      ],
    }
  }
  const reason = String(data?.reason || '').trim()
  if (reason) return textResult(`没取到 ${subject} 的附件：${reason}`)
  if (data?.error) return textResult(`取附件失败（${subject}）：${String(data.error).slice(0, 200)}`)
  return textResult(`没取到 ${subject} 的附件：本机没有这条消息的附件副本`)
}

export function readAttachmentFailureContent(error: string, idOrSubject: number | string): CallToolResult {
  return textResult(`取附件失败（${attachmentSubject(idOrSubject)}）：${String(error || '脚本没有给出原因').slice(0, 200)}`)
}

/**
 * 工具入口：校验参数 → 解析会话 → 调 `read_attachment.py` → 整形为 MCP content。
 * `local_id` 与 `file_id` 必须二选一。`run` 可注入，便于测试。
 */
export async function readAttachmentForMcp(
  args: Record<string, any>,
  resolveTalker: (input: unknown) => Promise<string>,
  run: typeof runPythonJson = runPythonJson,
): Promise<CallToolResult> {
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
  const argv = ['--talker', talker]
  if (hasLocal) argv.push('--local-id', String(localId))
  else argv.push('--file-id', fileId)
  argv.push('--json')
  const r = await run<AttachmentReadResult>('read_attachment.py', argv, { timeoutMs: 120_000 })
  if (!r.ok) return readAttachmentFailureContent(r.error || '脚本没有给出原因', subject)
  return buildAttachmentContent(r.data, subject)
}
