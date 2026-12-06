#!/usr/bin/env python3
"""把朋友圈一条动态的媒体**落到本地文件**：视频直接是明文 mp4，图片是 V2 加密（解一次）。

为什么需要它
------------
朋友圈的正文/评论/点赞在 `sns.db` 里，但**图和视频不在库里** —— 它们在：

    <账号>/cache/<YYYY-MM>/Sns/Img/<xx>/<32hex>        ← V2 加密（解出来是 JPEG/PNG）
    <账号>/cache/<YYYY-MM>/Sns/Video/<xx>/<32hex>.mp4   ← **明文** mp4，不用解密

而且**文件名和动态对不上**：XML 里的 `md5` 不等于文件 md5（本机实测：
`md5(file)=c466d5…` vs `md5(xml)=90da50…`），`md5(tid)` 也对不上文件名。
所以归属只能靠**内容特征**推断：

* 视频：解析 mp4 的 `mvhd` 拿时长，和动态里的 `video_duration` 对（±1 秒），
  再按"文件 mtime 离这条动态的 create_time 最近"排序。
* 图片：V2 解密后用 PIL 读尺寸，和动态里的 `<size width height>` 对，同样按 mtime 排序。
  解不开的（WxAM 原图 / 布局不同）不当成"没有"，会标 `unresolved` 并说明原因。

口径：这是**按特征匹配**，不是硬关联；同一时刻多条动态用同样时长/尺寸时可能挑错，
所以每条都回报 `how` 与 `mtime_delta`，让人能复核。
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import os
import pathlib
import struct
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

import nt_decrypt  # noqa: E402
import media_export  # noqa: E402
from _wxpaths import kvcomm_dirs  # noqa: E402
from _cli import emit as _emit  # noqa: E402

IMAGE_EXTS = {'jpg': '.jpg', 'png': '.png', 'gif': '.gif', 'webp': '.webp', 'bmp': '.bmp'}


def mp4_duration(path: str) -> float | None:
    """读 mp4 的 `mvhd` 拿时长（秒）。读不出来返回 None，不猜。"""
    try:
        with open(path, 'rb') as handle:
            data = handle.read(4 << 20)   # mvhd 通常在文件前几百 KB 内
    except OSError:
        return None
    idx = data.find(b'mvhd')
    if idx < 0:
        return None
    try:
        version = data[idx + 4]
        if version == 0:
            timescale, duration = struct.unpack('>II', data[idx + 16:idx + 24])
        else:
            timescale, duration = struct.unpack('>IQ', data[idx + 24:idx + 36])
    except struct.error:
        return None
    if not timescale:
        return None
    return duration / timescale


def pick_best(candidates: list[dict], post_time: float) -> dict | None:
    """从候选里挑一个：调用方已按特征筛过，这里只按 mtime 离动态时间最近取。"""
    if not candidates:
        return None
    return min(candidates, key=lambda c: abs(c.get('mtime', 0) - post_time))


def _account_root(sns_db_path: str) -> pathlib.Path:
    """`<账号>/db_storage/sns/sns.db` → `<账号>`。"""
    return pathlib.Path(sns_db_path).resolve().parents[2]


def _cache_files(root: pathlib.Path, kind: str) -> list[pathlib.Path]:
    pattern = str(root / 'cache' / '*' / 'Sns' / kind / '**' / '*')
    return [pathlib.Path(p) for p in glob.glob(pattern, recursive=True) if os.path.isfile(p)]


def resolve_videos(items: list[dict], root: pathlib.Path, post_time: float,
                   window_sec: int = 86400 * 3) -> None:
    files = [p for p in _cache_files(root, 'Video') if p.suffix.lower() == '.mp4']
    meta = []
    for p in files:
        try:
            mtime = p.stat().st_mtime
        except OSError:
            continue
        if abs(mtime - post_time) > window_sec:
            continue
        meta.append({'path': str(p), 'mtime': mtime, 'duration': mp4_duration(str(p))})

    used: set[str] = set()
    for item in items:
        if item['kind'] != 'video':
            continue
        want = float(item.get('video_duration') or 0)
        cands = [m for m in meta
                 if m['duration'] is not None and abs(m['duration'] - want) <= 1.0
                 and m['path'] not in used]
        best = pick_best(cands, post_time)
        if best:
            used.add(best['path'])
            item.update(resolved=True, path=best['path'],
                        actual_duration=round(best['duration'], 3),
                        mtime_delta=round(best['mtime'] - post_time, 1),
                        how='duration+mtime')
        else:
            item.update(resolved=False, why='没有时长匹配的缓存 mp4（可能没下载完/已清理）')


def resolve_images(items: list[dict], root: pathlib.Path, post_time: float, wxid: str,
                   window_sec: int = 86400 * 3) -> None:
    want_items = [it for it in items if it['kind'] == 'image']
    if not want_items:
        return

    files = []
    for p in _cache_files(root, 'Img'):
        try:
            mtime = p.stat().st_mtime
        except OSError:
            continue
        if abs(mtime - post_time) <= window_sec:
            files.append((p, mtime))

    uins = media_export.find_uin_candidates(kvcomm_dirs())
    variants = media_export.wxid_variants(wxid)
    keys = []
    for uin in uins:
        for v in variants:
            try:
                keys.append(media_export.derive_keys(uin, v))
            except Exception:
                continue

    from PIL import Image

    decoded: list[dict] = []
    for path, mtime in files:
        try:
            blob = path.read_bytes()
        except OSError:
            continue
        plain = b''
        for aes_key, xor_key in keys:
            out = media_export.decrypt_v2(blob, aes_key, xor_key)
            if out and media_export.classify(out):
                plain = out
                break
        if not plain:
            continue
        try:
            with Image.open(io.BytesIO(plain)) as img:
                width, height = img.size
        except Exception:
            continue
        decoded.append({'path': str(path), 'mtime': mtime, 'width': width, 'height': height,
                        'plain': plain})

    used: set[str] = set()
    for item in want_items:
        want = (int(item.get('width') or 0), int(item.get('height') or 0))
        cands = [d for d in decoded if (d['width'], d['height']) == want and d['path'] not in used]
        best = pick_best(cands, post_time)
        if best:
            used.add(best['path'])
            item.update(resolved=True, path=best['path'],
                        actual_width=best['width'], actual_height=best['height'],
                        mtime_delta=round(best['mtime'] - post_time, 1),
                        how='size+mtime', _plain=best['plain'])
        else:
            item.update(resolved=False, why='没有尺寸匹配的可解密图片')


def media_items(parsed: dict) -> list[dict]:
    """把 `parse_sns_content` 的 media 列表翻成"可归属的条目"。"""
    out = []
    for m in parsed.get('media') or []:
        typ = int(m.get('type') or 0)
        kind = 'video' if typ == 6 else ('image' if typ == 2 else 'other')
        out.append({
            'kind': kind,
            'type': typ,
            'width': m.get('width') or 0,
            'height': m.get('height') or 0,
            'video_duration': m.get('video_duration') or 0,
            'md5': m.get('md5') or '',
        })
    return out


def export_to(items: list[dict], out_dir: str, tid: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    for idx, item in enumerate(items):
        if not item.get('resolved'):
            continue
        src = pathlib.Path(item['path'])
        if item['kind'] == 'video':
            dst = os.path.join(out_dir, f'{tid}_{idx}{src.suffix or ".mp4"}')
            with open(src, 'rb') as fh, open(dst, 'wb') as out:
                out.write(fh.read())
            item['exported'] = dst
        else:
            ext = IMAGE_EXTS.get(media_export.classify(item.get('_plain', b'')), '.jpg')
            dst = os.path.join(out_dir, f'{tid}_{idx}{ext}')
            with open(dst, 'wb') as out:
                out.write(item.get('_plain', b''))
            item['exported'] = dst
        item.pop('_plain', None)


def main() -> int:
    ap = argparse.ArgumentParser(description='朋友圈单条动态的媒体落地（视频/图片）')
    ap.add_argument('--db', required=True)
    ap.add_argument('--key', required=True)
    ap.add_argument('--salt', required=True)
    ap.add_argument('--tid', required=True, help='SnsTimeLine.tid（评论表里的 feed_id 同值）')
    ap.add_argument('--wxid', default=os.environ.get('WEFLOW_OWN_WXID') or '')
    ap.add_argument('--out', default='', help='把找到的文件拷到这个目录')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    import sqlcipher3
    con = sqlcipher3.connect(args.db)
    con.execute('PRAGMA key = "x\'%s%s\'";' % (args.key, args.salt))
    row = con.execute('SELECT tid, user_name, content FROM SnsTimeLine WHERE tid = ?',
                      (int(args.tid),)).fetchone()
    con.close()
    if not row:
        payload = {'success': False, 'error': '找不到这条动态（tid=%s）' % args.tid}
        if args.json:
            _emit(payload)
        else:
            print(payload['error'])
        return 1

    tid, user_name, content = row
    parsed = nt_decrypt.parse_sns_content(content if isinstance(content, str) else str(content))
    post_time = float(parsed.get('create_time') or 0)
    items = media_items(parsed)
    root = _account_root(args.db)
    wxid = args.wxid or user_name or ''
    resolve_videos(items, root, post_time)
    resolve_images(items, root, post_time, wxid)

    if args.out:
        export_to(items, args.out, str(args.tid))

    for item in items:
        item.pop('_plain', None)
    payload = {
        'success': True,
        'tid': str(tid),
        'create_time': int(post_time),
        'username': parsed.get('username') or user_name or '',
        'nickname': parsed.get('nickname') or '',
        'content': parsed.get('content') or '',
        'media': items,
        'resolved': sum(1 for i in items if i.get('resolved')),
        'total': len(items),
    }
    if args.json:
        _emit(payload)
    else:
        print(payload['content'][:80])
        for i in items:
            mark = 'OK ' if i.get('resolved') else '-- '
            detail = i.get('path') or i.get('why') or ''
            print(f'  {mark}{i["kind"]:6} {detail}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
