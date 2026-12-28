#!/usr/bin/env python3
"""按会话 + 消息 local_id（或 file_id）读取单条消息的附件：图片 / 语音 / 文件 / 视频。

输出（JSON 最后一行）:
  {"success": true, "kind": "image|voice|file|video", "b64": "...", "mime": "...", "bytes": N, "name": "..."}
  {"success": true, "reason": "..."}        # 取不到 / 不是附件（说清原因）
  {"success": false, "error": "..."}        # 参数 / 配置 / 解码错误

复用而非重写：
- 图片：直接调用 `read_image.py` 那条已经验证过的通路（`--local-id` 或 `--file-id`）。
- 语音：`wechat_voice.load_voice_map` 取 SILK 字节，`wechat_voice.decode_silk` 解成 16k WAV（需要 pilk）。
- 文件 / 视频：`media_index` 读 `hardlink.db` 按 md5 找到 msg/file、msg/video 下的本体。
- 只读本机、不出网；单条附件上限 8 MiB（超过就明确说太大，不把超长 base64 塞给客户端）。
"""
import argparse
import base64
import json
import mimetypes
import os
import subprocess
import sys
import tempfile

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

import _utils                      # noqa: E402
import export_chat_html as E       # noqa: E402
import wechat_voice as WV          # noqa: E402
import media_index as MI           # noqa: E402
import read_image as RI            # noqa: E402
import visibility as visibility_mod  # noqa: E402
from _cli import emit              # noqa: E402

MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024


def _ok(payload):
    emit(dict(success=True, **payload))
    return 0


def _fail(message, code='ATTACHMENT_READ_FAILED'):
    emit({'success': False, 'code': code, 'error': message})
    return 1


def _too_large_message(size):
    return ('附件有 %d 字节，超过 %d MiB 上限（可在本机用 weflow-cli media 或 '
            'weflow-cli export --media 处理，或导出后再打开）'
            % (size, MAX_ATTACHMENT_BYTES // (1024 * 1024)))


def _call_read_image(talker, local_id=None, file_id=None):
    """调用 read_image.py 那条通路，返回它最后一行 JSON（dict）。"""
    args = [sys.executable, os.path.join(SCRIPT_DIR, 'read_image.py'),
            '--talker', str(talker), '--json']
    if local_id is not None:
        args += ['--local-id', str(local_id)]
    else:
        args += ['--file-id', str(file_id)]
    env = dict(os.environ)
    env.setdefault('PYTHONIOENCODING', 'utf-8')
    try:
        proc = subprocess.run(args, capture_output=True, text=True,
                              encoding='utf-8', errors='replace', env=env, timeout=90)
    except Exception as exc:  # noqa: BLE001
        return {'success': False, 'code': 'IMAGE_READ_FAILED', 'error': '取图失败：%s' % exc}
    lines = [line for line in (proc.stdout or '').splitlines() if line.strip().startswith('{')]
    if not lines:
        return {'success': False, 'code': 'IMAGE_READ_FAILED', 'error': '取图脚本没有返回结果'}
    try:
        return dict(json.loads(lines[-1]))
    except Exception:  # noqa: BLE001
        return {'success': False, 'code': 'IMAGE_READ_FAILED', 'error': '取图脚本输出无法解析'}



def _hardlink_find(config, kind, md5):
    """返回 (path 或 None, 磁盘文件名 或 None, 错误说明 或 '')。"""
    try:
        conn, _cur = MI.open_db(config)
    except BaseException:  # noqa: BLE001  SystemExit / 解密失败都按"不可用"处理，不把路径带出去
        return None, None, 'hardlink.db 不可用（没有该库，或解不开数据库密钥）'
    try:
        for row in MI.load_rows(conn, kind):
            if str(row.get('md5', '')).lower() == md5:
                return str(MI.resolve(config, row)), (row.get('file') or ''), ''
        return None, None, ''
    except Exception:  # noqa: BLE001
        return None, None, 'hardlink.db 读取失败'
    finally:
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass


def _sniff_mime(data):
    if not data:
        return ''
    try:
        mime = E.detect_mime_from_bytes(data[:16])
        if mime:
            return mime
    except Exception:  # noqa: BLE001
        pass
    if data.startswith(b'%PDF'):
        return 'application/pdf'
    if data[:4] == b'PK\x03\x04':
        return 'application/zip'
    return ''


def _md5_referenced_by_talker(config, db_path, talker, md5):
    """会话边界校验：md5 必须被 args.talker 的消息引用（正文 md5 / appmsg md5 / resource 映射）。

    file/video 在 hardlink.db 里不按会话组织（dir1=月份），所以 file_id 路径必须回到消息里核对，
    否则「contact=A + file_id=<B 会话的文件 md5>」能读到 B 的附件。
    返回 (True/False 或 None, 错误说明 或 '')。
    """
    try:
        key_hex = _utils.decrypt_lock(config.get('ntKey', ''))
    except Exception as exc:  # noqa: BLE001
        return None, '解不出数据库密钥: %s' % exc
    salt = config.get('ntSalt', '')
    passphrase = RI._passphrase(config)
    try:
        # 同 main()：返回 (messages, report)，这里只关心消息行。
        messages, _report = E.fetch_messages_from_shards(db_path, key_hex, salt, talker, '', passphrase)
    except Exception as exc:  # noqa: BLE001
        return None, '读消息失败: %s' % exc
    referenced = set()
    for row in messages:
        content = row[8] or ''
        try:
            referenced.update(str(x).lower() for x in E.extract_media_md5s(content))
        except Exception:  # noqa: BLE001
            pass
        try:
            info = E.parse_file_appmsg(content)
            if info and info.get('md5'):
                referenced.add(str(info['md5']).lower())
        except Exception:  # noqa: BLE001
            pass
    try:
        account_dir = os.path.dirname(os.path.dirname(os.path.dirname(db_path)))
        rmap = E.load_resource_media_map(account_dir, key_hex, salt, messages, {}, passphrase)
        for values in (rmap or {}).values():
            for value in (values or []):
                referenced.add(str(value).lower())
    except Exception:  # noqa: BLE001
        pass
    return (md5 in referenced), ''


def _read_hardlink_attachment(config, kind, md5, title=''):
    """返回 (payload 或 None, 原因 或 None, 超限字节数 或 None)。"""
    path, disk_name, err = _hardlink_find(config, kind, md5)
    if err:
        return None, err, None
    if not path:
        return None, None, None   # 调用方按"没有副本"处理
    if not os.path.isfile(path):
        label = '视频' if kind == 'video' else '文件'
        return None, '本机没有这个%s的副本（文件已被清理）' % label, None
    try:
        size = os.path.getsize(path)
    except OSError:
        return None, '读取附件失败', None
    if size > MAX_ATTACHMENT_BYTES:
        return None, None, size
    try:
        with open(path, 'rb') as handle:
            data = handle.read()
    except OSError:
        return None, '读取附件失败', None
    name = os.path.basename(title or disk_name or path)
    if kind == 'video':
        mime = 'video/mp4'
    else:
        mime = mimetypes.guess_type(name)[0] or _sniff_mime(data) or 'application/octet-stream'
    return {
        'kind': kind,
        'b64': base64.b64encode(data).decode('ascii'),
        'mime': mime,
        'bytes': len(data),
        'name': name,
        'md5': md5,
    }, None, None


def main():
    parser = argparse.ArgumentParser(description='读取单条消息的附件（图片/语音/文件/视频）')
    parser.add_argument('--talker', required=True, help='会话的 username（不是显示名）')
    parser.add_argument('--local-id', type=int, default=None, help='消息的 local_id（与 --file-id 二选一）')
    parser.add_argument('--file-id', default='', help='磁盘文件名里的 file_id / 附件 md5（与 --local-id 二选一；仅返回本会话消息引用过的附件）')
    parser.add_argument('--json', action='store_true', help='输出 JSON（本脚本只输出 JSON）')
    args = parser.parse_args()

    talker = str(args.talker or '').strip()
    if not talker:
        return _fail('--talker 不能为空', 'INVALID_ARGUMENT')
    args.talker = talker

    raw_file_id = str(args.file_id or '').strip()
    has_local = args.local_id is not None
    has_file = bool(raw_file_id)
    if has_local == has_file:
        return _fail('--local-id 与 --file-id 必须二选一', 'INVALID_ARGUMENT')
    file_id = RI._normalize_file_id(raw_file_id) if has_file else ''
    if has_file and not file_id:
        return _fail('--file-id 必须是 32 位十六进制（可带 .dat/_t.dat 后缀）', 'INVALID_ARGUMENT')

    config = _utils.load_config()
    vis_state = visibility_mod.load_state(config)
    if not visibility_mod.is_visible(talker, vis_state):
        return _ok({'reason': '本机没有这条消息的附件副本'})
    db_path = config.get('ntDbPath') or ''
    if not db_path or not os.path.exists(db_path):
        return _fail('配置里没有可用的 ntDbPath', 'NOT_CONFIGURED')

    if has_file:
        # 文件 / 视频：hardlink.db 按 md5 定位（但必须回到本会话消息核对引用，否则会跨会话）
        found = None
        for kind in ('file', 'video'):
            payload, reason, too_big = _read_hardlink_attachment(config, kind, file_id, '')
            if payload:
                found = payload
                break
            if too_big:
                return _fail(_too_large_message(too_big))
        if found:
            referenced, err = _md5_referenced_by_talker(config, db_path, args.talker, file_id)
            if err:
                return _fail(err)
            if not referenced:
                return _ok({'reason': '本会话的消息里没有引用这个 file_id 的附件（file_id 只在所属会话内可读）'})
            return _ok(found)
        # 否则当作图片 file_id 走 read_image 那条路（它按 talker 的 attach 目录收窄）
        result = _call_read_image(args.talker, file_id=file_id)
        if result.get('success') and result.get('b64'):
            result = dict(result)
            result.setdefault('kind', 'image')
            result.setdefault('name', 'image_%s' % file_id[:8])
            emit(result)
            return 0
        if result.get('success'):
            emit(result)
            return 0
        return _fail(str(result.get('error') or '没取到这个附件'))

    try:
        key_hex = _utils.decrypt_lock(config.get('ntKey', ''))
    except Exception as exc:  # noqa: BLE001
        return _fail('解不出数据库密钥: %s' % exc)
    salt = config.get('ntSalt', '')
    passphrase = RI._passphrase(config)
    try:
        # fetch_messages_from_shards returns (messages, report) — unpacking was missing,
        # so messages became a 2-tuple and every row lookup blew up on int(r[0]).
        messages, _report = E.fetch_messages_from_shards(db_path, key_hex, salt, args.talker, '', passphrase)
    except Exception as exc:  # noqa: BLE001
        return _fail('读消息失败: %s' % exc)
    row = next((r for r in messages if int(r[0] or 0) == args.local_id), None)
    if row is None:
        return _ok({'reason': '这个会话里没有编号 #%d 的消息' % args.local_id})
    # WeChat packs flags into the high 32 bits of local_type (observed 25769803825 for a
    # file card = 0x600000031, 244813135921 for a quote). The real type is the low 32 bits.
    local_type = int(row[2] or 0) & 0xFFFFFFFF
    # message_content 是 Zstandard 压缩的 bytes（magic 28 b5 2f fd）——不解压的话
    # parse_file_appmsg/parse_* 全都拿不到 md5，最后只会报「不是可读取的文件」。
    content = E.decode_message_content(row[8])

    if local_type == 3:
        result = _call_read_image(args.talker, local_id=args.local_id)
        if result.get('success') and result.get('b64'):
            result = dict(result)
            result.setdefault('kind', 'image')
            result.setdefault('name', 'image_%d' % args.local_id)
            emit(result)
            return 0
        if result.get('success'):
            emit(result)
            return 0
        return _fail(str(result.get('error') or '没取到这张图片'))

    if local_type == 34:
        voices = WV.load_voice_map(db_path, key_hex, salt, passphrase, args.talker)
        blob = voices.get(args.local_id)
        if not blob:
            return _ok({'reason': '本机没有这条语音的副本（media_* 库中没有，或已被清理）'})
        try:
            import pilk  # noqa: F401
        except ImportError:
            return _fail('语音解码需要 pilk 依赖（pip install pilk；或安装 requirements-voice.txt）',
                         'VOICE_DECODER_MISSING')
        with tempfile.TemporaryDirectory(prefix='weflow-voice-') as tmp:
            wav = os.path.join(tmp, 'voice.wav')
            if not WV.decode_silk(blob, wav):
                return _ok({'reason': '语音解码失败（文件损坏，或不是 SILK v3 格式）'})
            try:
                with open(wav, 'rb') as handle:
                    data = handle.read()
            except OSError:
                return _ok({'reason': '语音解码后读取失败'})
        if len(data) > MAX_ATTACHMENT_BYTES:
            return _fail(_too_large_message(len(data)))
        return _ok({
            'kind': 'voice',
            'b64': base64.b64encode(data).decode('ascii'),
            'mime': 'audio/wav',
            'bytes': len(data),
            'name': 'voice_%d.wav' % args.local_id,
        })

    if local_type == 43:
        md5s = E.extract_media_md5s(content)
        if not md5s:
            return _ok({'reason': '这条视频消息里没有 md5（可能尚未下载到本机）'})
        payload, reason, too_big = _read_hardlink_attachment(config, 'video', md5s[0].lower(), '')
        if payload:
            return _ok(payload)
        if too_big:
            return _fail(_too_large_message(too_big))
        return _ok({'reason': reason or '本机没有这个视频的副本'})

    if local_type == 49:
        info = E.parse_file_appmsg(content)
        if not info:
            return _ok({'reason': '这条消息不是可读取的文件（可能是链接/小程序，或尚未下载）'})
        md5 = str(info.get('md5') or '').lower()
        if not md5:
            return _ok({'reason': '文件消息里没有 md5（可能尚未下载到本机）'})
        payload, reason, too_big = _read_hardlink_attachment(
            config, 'file', md5, info.get('title') or '')
        if payload:
            return _ok(payload)
        if too_big:
            return _fail(_too_large_message(too_big))
        return _ok({'reason': reason or '本机没有这个文件的副本'})

    return _ok({'reason': '编号 #%d 不是可读取的附件（消息类型 %s）' % (args.local_id, local_type)})


if __name__ == '__main__':
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    sys.exit(main())
