#!/usr/bin/env python3
"""取一张聊天图片：本机解密、缩小、给出 base64（给助手的 `look_at_image` 用）。

用法: read_image.py --talker <username> --local-id <id> [--json]
      read_image.py --talker <username> --file-id <32hex> [--verify] [--json]   # 按磁盘文件名定位；--verify 才查消息归属

输出（JSON 在最后一行）:
  {"success": true, "b64": "...", "mime": "image/jpeg", "width": 720, "height": 431, ...}
  {"success": true, "reason": "...", "hint": "..."}      # 取不到，且说清是哪一种取不到
  {"success": false, "error": "..."}                     # 配置/解密层面的错

**为什么是独立脚本，而不是让助手进程 import 导出模块**：媒体索引是每次重建的（实测单聊
约 2 秒、一个万级文件的大群 18–24 秒），而导出模块的缩略 memo 是模块级全局、没有淘汰。
一次一个子进程，代价是重建索引，换来的是内存不随常驻时长增长。

**只做一件事**：把某条消息的图片取出来。找不到就说找不到——不猜、不漏。

怎么找：**不重写**导出侧已经写好、且已被真实数据验证过的那套（`.dat` v2 解密、会话缓存
索引、账号媒体索引、`MessageResourceInfo` 的 md5 映射），只按实测出来的顺序调它们。下面
这三条是实测出来的，不是文档里写的：

1. `resource_md5s` 是**承重的**：给了 50/50 能取到，不给 0/50（群聊）；
2. `shrink_embedded` 不传 `force=True` 是**空操作**（它默认只在 `--full-images` 下才缩）；
3. `resolve_v2_media_key` 依赖**微信在运行**。微信关着时它返回 None，于是绝大多数 `.dat`
   缩略图会**静默地**掉出索引。"这张图本机没有"与"我现在看不到"是两回事，所以下面把
   这两种情形分开报。
"""
import argparse
import hashlib
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

import _utils                      # noqa: E402
import export_chat_html as E       # noqa: E402
import visibility as visibility_mod  # noqa: E402
from _cli import emit  # 方向 4：统一信封（排版与 ensure_ascii 保持原样）

# 取到的图放在仓库的 output/.cache 下（与抓取缓存同一层），键是 (talker, local_id)。
# 只缓存**取到的**图：取不到可能是"微信没在运行"这种会变的状态，缓存住就永远取不到了。
try:
    from _utils import output_root as _output_root
    CACHE_DIR = os.path.join(_output_root(), '.cache', 'read-image')
except Exception:
    CACHE_DIR = os.path.join(SCRIPT_DIR, 'output', '.cache', 'read-image')
MAX_SIDE = 720

# P1-1：daemon 长驻进程里的媒体索引缓存（只在 WEFLOW_MEDIA_CACHE=1 时启用，CLI 一次性进程不碰）。
# 键 (account_dir, own_wxid, talker) → (roots 签名 + v2 可用性, image_map, 时间戳)；签名变了/超时即作废。
# 只在 v2 key 能派生时缓存（微信没运行时结果可能缺 V2 缩略图，不能把"暂时看不到"缓存住）。
_MEDIA_INDEX_CACHE = {}
_MEDIA_CACHE_TTL = 300
_MEDIA_CACHE_MAX_ENTRIES = 2
_MEDIA_CACHE_MAX_BYTES = 64 * 1024 * 1024


def _media_roots(account_dir, talker):
    md5 = hashlib.md5(talker.encode()).hexdigest()
    roots = [os.path.join(account_dir, 'msg', 'attach', md5)]
    cache_root = os.path.join(account_dir, 'cache')
    try:
        for month in sorted(os.listdir(cache_root)):
            d = os.path.join(cache_root, month, 'Message', md5)
            if os.path.isdir(d):
                roots.append(d)
    except OSError:
        pass
    return roots


def _media_index_signature(account_dir, talker):
    """会话媒体根下所有文件的 (相对路径, 大小, mtime) 摘要——只 stat，不解码。"""
    import time
    digest = hashlib.sha1()
    for root in _media_roots(account_dir, talker):
        if not os.path.isdir(root):
            continue
        for current, dirs, files in os.walk(root):
            dirs.sort()
            for name in sorted(files):
                path = os.path.join(current, name)
                try:
                    st = os.stat(path)
                    digest.update(('%s|%d|%d\n' % (os.path.relpath(path, root), st.st_size, int(st.st_mtime))).encode('utf-8', 'replace'))
                except OSError:
                    continue
    return digest.hexdigest()


def _scan_account_media_cached(account_dir, own_wxid, talker):
    import time
    if not os.environ.get('WEFLOW_MEDIA_CACHE'):
        return E.scan_account_media(account_dir, own_wxid, talker)
    try:
        v2 = E.resolve_v2_media_key(account_dir, own_wxid)
    except Exception:
        v2 = None
    if v2 is None:
        # 微信没在运行：结果可能只是"暂时看不到"，不缓存
        _MEDIA_INDEX_CACHE.pop((account_dir, own_wxid, talker), None)
        return E.scan_account_media(account_dir, own_wxid, talker)
    signature = _media_index_signature(account_dir, talker) + '|v2=1'
    key = (account_dir, own_wxid, talker)
    now = time.time()
    entry = _MEDIA_INDEX_CACHE.get(key)
    if entry and entry[0] == signature and now - entry[2] < _MEDIA_CACHE_TTL:
        return entry[1]
    result = E.scan_account_media(account_dir, own_wxid, talker)
    total = sum(len(v[0]) for v in result.values())
    if total <= _MEDIA_CACHE_MAX_BYTES:
        _MEDIA_INDEX_CACHE[key] = (signature, result, now)
        while len(_MEDIA_INDEX_CACHE) > _MEDIA_CACHE_MAX_ENTRIES:
            oldest = min(_MEDIA_INDEX_CACHE, key=lambda k: _MEDIA_INDEX_CACHE[k][2])
            _MEDIA_INDEX_CACHE.pop(oldest, None)
    return result


def cache_stats():
    return {'entries': len(_MEDIA_INDEX_CACHE),
            'bytes': sum(sum(len(v[0]) for v in e[1].values()) for e in _MEDIA_INDEX_CACHE.values())}



def _ok(payload):
    emit(dict(success=True, **payload))
    return 0


def _fail(message):
    emit({'success': False, 'code': 'IMAGE_READ_FAILED', 'error': message})
    return 1


def _cache_path(talker, key):
    # local_id 路径的缓存文件名保持 `<id>.json` 不变；file_id 路径用 `file_<hex>.json`
    return os.path.join(CACHE_DIR, hashlib.md5(talker.encode()).hexdigest(), '%s.json' % key)


def _read_cache(path):
    try:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
    except Exception:
        return None
    return data if data.get('b64') else None


def _write_cache(path, data):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + '.tmp'
        with open(tmp, 'w', encoding='utf-8', newline='') as fh:
            json.dump(data, fh)
        os.replace(tmp, path)
    except Exception:
        pass          # 缓存写不进去不影响这一次取图


def _dimensions(b64_bytes):
    """图的长宽。取不到就回 (None, None)——尺寸是附带信息，不是这条路的成败条件。"""
    try:
        import base64
        import io
        from PIL import Image
        with Image.open(io.BytesIO(base64.b64decode(b64_bytes))) as img:
            return img.width, img.height
    except Exception:
        return None, None


def _passphrase(config):
    for name in ('favPassphrase', 'decryptKey'):
        value = config.get(name) or ''
        if not value:
            continue
        try:
            value = _utils.decrypt_lock(value)
        except Exception:
            continue
        if value:
            return value
    return ''


def _normalize_file_id(value):
    """把 file_id 的常见写法归一成 32 位小写 hex；认不出返回空串。

    接受：裸 32 位 hex（任意大小写）、`<hex>.dat`、`<hex>_t.dat`（以及 `_h/_b/_c` 后缀）、
    带目录的路径（只看文件名）。不接受其它形状。
    """
    raw = os.path.basename(str(value or '').strip().replace('\\', '/')).lower()
    raw = re.sub(r'\.dat$', '', raw)
    raw = re.sub(r'[._][thbc]$', '', raw)
    return raw if re.fullmatch(r'[0-9a-f]{32}', raw) else ''


def _attach_file_present(account_dir, talker, file_id):
    """只看文件名（不解码）：本会话的 attach/缓存目录里有没有这个 file_id 的文件。"""
    md5 = hashlib.md5(talker.encode()).hexdigest()
    roots = [os.path.join(account_dir, 'msg', 'attach', md5)]
    cache_root = os.path.join(account_dir, 'cache')
    try:
        for month in sorted(os.listdir(cache_root)):
            d = os.path.join(cache_root, month, 'Message', md5)
            if os.path.isdir(d):
                roots.append(d)
    except OSError:
        pass
    pattern = re.compile(r'%s(?:[._][thbc])?\.dat$' % re.escape(file_id), re.IGNORECASE)
    for root in roots:
        if not os.path.isdir(root):
            continue
        for _current, _dirs, files in os.walk(root):
            for name in files:
                if pattern.match(name.lower()):
                    return True
    return False


def main():
    parser = argparse.ArgumentParser(description='取一张聊天图片')
    parser.add_argument('--talker', required=True, help='会话的 username（不是显示名）')
    parser.add_argument('--local-id', type=int, default=None, help='消息的 local_id（与 --file-id 二选一）')
    parser.add_argument('--file-id', default='', help='磁盘文件名里的 file_id（32 位 hex，可带 .dat/_t.dat 后缀或路径；与 --local-id 二选一）')
    parser.add_argument('--verify', action='store_true',
                        help='仅与 --file-id 一起用：核对这个 file_id 被本会话的图片消息引用（默认不查消息行）')
    parser.add_argument('--json', action='store_true', help='输出 JSON（本脚本只输出 JSON）')
    args = parser.parse_args()

    talker = str(args.talker or '').strip()
    if not talker:
        return _fail('--talker 不能为空')
    args.talker = talker

    raw_file_id = str(args.file_id or '').strip()
    has_local = args.local_id is not None
    has_file = bool(raw_file_id)
    if has_local == has_file:
        return _fail('--local-id 与 --file-id 必须二选一')
    file_id = _normalize_file_id(raw_file_id) if has_file else ''
    if has_file and not file_id:
        return _fail('--file-id 必须是 32 位十六进制（可带 .dat / _t.dat 后缀）')

    config = _utils.load_config()
    vis_state = visibility_mod.load_state(config)
    if not visibility_mod.is_visible(talker, vis_state):
        return _ok({'reason': '本机没有这张图的副本'})

    verify = bool(args.verify) and has_file
    cache_key = args.local_id if has_local else 'file_%s' % file_id
    cache_file = _cache_path(args.talker, cache_key)
    if not verify:      # 要核对归属时不走缓存短路（缓存里没有归属信息）
        cached = _read_cache(cache_file)
        if cached:
            cached['cached'] = True
            emit(cached)
            return 0

    db_path = config.get('ntDbPath') or ''
    if not db_path or not os.path.exists(db_path):
        return _fail('配置里没有可用的 ntDbPath')
    account_dir = os.path.dirname(os.path.dirname(os.path.dirname(db_path)))
    cache_dir = os.path.join(account_dir, 'cache')
    own_wxid = E.clean_account_wxid(config.get('wxid', ''))

    if file_id:
        # file_id 路径：磁盘文件名本身就是索引（msg/attach/<md5(会话)>/<YYYY-MM>/Img/<file_id>_t.dat），
        # 不必先查消息行。只在**本会话**的 attach/缓存目录里按文件名筛出那一个文件（scan_account_media
        # 的 file_id 参数；按 talker 收窄），不读数据库密钥；要解码 V2 缩略图仍需微信运行时派生出的
        # 本地密钥（微信关着时就"看不到"）。
        image_map = E.scan_account_media(account_dir, own_wxid, args.talker, file_id=file_id)
        if verify:
            # 可选的消息级归属校验（默认关）：file_id 必须被本会话的**图片消息**引用
            # （消息正文里的 md5，或 message_resource.db 的 packed_info 映射），否则不交付。
            try:
                key_hex = _utils.decrypt_lock(config.get('ntKey', ''))
            except Exception as exc:
                return _fail('解不出数据库密钥: %s' % exc)
            salt = config.get('ntSalt', '')
            passphrase = _passphrase(config)
            try:
                messages = E.fetch_messages_from_shards(db_path, key_hex, salt, args.talker, '', passphrase)
            except Exception as exc:
                return _fail('读消息失败: %s' % exc)
            resource_map = {}
            try:
                resource_map = E.load_resource_media_map(account_dir, key_hex, salt, messages,
                                                         image_map, passphrase)
            except Exception:
                resource_map = {}
            referenced = set()
            for row in messages:
                if int(row[2] or 0) != 3:
                    continue
                try:
                    referenced.update(E.extract_media_md5s(row[8] or ''))
                except Exception:
                    pass
                referenced.update(resource_map.get('server:%s' % (row[1] or 0)) or [])
            if file_id not in referenced:
                return _ok({'reason': '本会话的图片消息里没有引用这个 file_id'})
        hit = image_map.get('md5:%s' % file_id)
        if not hit:
            hint = ''
            try:
                if E.resolve_v2_media_key(account_dir, own_wxid) is None:
                    hint = ('取缩略图密钥需要微信在运行；微信关着时这类图会看不到，'
                            '这不是"本机没有这张图"')
            except Exception:
                pass
            if _attach_file_present(account_dir, args.talker, file_id):
                return _ok({'reason': '找到了这个 file_id 的文件，但解不开'
                                      '（可能不是图片、文件过大，或需要微信运行来解码 V2 缩略图）',
                            'hint': hint})
            return _ok({'reason': '这个会话的附件里没有这个 file_id 的图片', 'hint': hint})
        b64, mime = E.shrink_embedded(hit, max_side=MAX_SIDE, force=True)
        width, height = _dimensions(b64)
        payload = {'b64': b64, 'mime': mime or 'image/jpeg', 'bytes': len(b64),
                   'width': width, 'height': height, 'cached': False}
        _write_cache(cache_file, payload)
        emit(dict(success=True, **payload))
        return 0

    try:
        key_hex = _utils.decrypt_lock(config.get('ntKey', ''))
    except Exception as exc:
        return _fail('解不出数据库密钥: %s' % exc)
    salt = config.get('ntSalt', '')
    passphrase = _passphrase(config)

    try:
        messages = E.fetch_messages_from_shards(db_path, key_hex, salt, args.talker, '', passphrase)
    except Exception as exc:
        return _fail('读消息失败: %s' % exc)

    row = next((r for r in messages if int(r[0] or 0) == args.local_id), None)
    if row is None:
        return _ok({'reason': '这个会话里没有编号 #%d 的消息' % args.local_id})
    if int(row[2] or 0) != 3:
        return _ok({'reason': '编号 #%d 不是图片（消息类型 %s）' % (args.local_id, row[2])})

    server_id = row[1] or 0
    create_time = row[5] or 0
    content = row[8] or ''

    image_map = E.scan_nt_cache(cache_dir, args.talker, account_dir, own_wxid)
    account_media = _scan_account_media_cached(account_dir, own_wxid, args.talker)
    for media_key, media in account_media.items():
        if media_key in image_map:
            continue
        if len(media[0]) > E.EMBED_SHRINK_THRESHOLD:
            media = E.shrink_embedded(media, max_side=MAX_SIDE, force=True)
        image_map[media_key] = media

    resource_map = {}
    try:
        resource_map = E.load_resource_media_map(account_dir, key_hex, salt, messages, image_map, passphrase)
    except Exception:
        resource_map = {}      # 缺它只是取到率下降（群聊明显），不该让整次调用失败

    hit = E.resolve_media(image_map, args.local_id, create_time, content,
                          resource_map.get('server:%s' % server_id), server_id)
    if not hit:
        hint = ''
        try:
            if E.resolve_v2_media_key(account_dir, own_wxid) is None:
                hint = ('取缩略图密钥需要微信在运行；微信关着时这类图会看不到，'
                        '这不是"本机没有这张图"')
        except Exception:
            pass
        return _ok({'reason': '本机没有这张图的副本', 'hint': hint})

    b64, mime = E.shrink_embedded((hit[0], hit[1]), max_side=MAX_SIDE, force=True)
    width, height = _dimensions(b64)
    payload = {'b64': b64, 'mime': mime or 'image/jpeg', 'bytes': len(b64),
               'width': width, 'height': height, 'cached': False}
    _write_cache(cache_file, payload)
    emit(dict(success=True, **payload))
    return 0


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.exit(main())
