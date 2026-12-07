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


def rank_candidates(candidates: list[dict], post_time: float) -> list[dict]:
    """按"mtime 离动态时间最近"升序排，供**按动态内顺序**依次占用。

    为什么不再"逐个 item 各取最近"（2026-12-06 复审意见 P1）：同一动态里同尺寸的多张图，
    各自取最近的会让"哪张排在前面"由秒级 mtime 差决定，而动态里的媒体顺序是 XML 里的顺序。
    改成先排序、再按 XML 顺序依次分配，至少**顺序是确定的**，不会互相穿插。
    """
    return sorted(candidates, key=lambda c: abs(c.get('mtime', 0) - post_time))


def pick_best(candidates: list[dict], post_time: float) -> dict | None:
    """取排序后的第一个（保留给"只需要一张"的场景）。"""
    ranked = rank_candidates(candidates, post_time)
    return ranked[0] if ranked else None


# 启发式命中 vs 硬关联：这是**推断**，不是数据库里的外键。人读输出用 `~` 而不是 `✓`，
# 并且把 mtime 距离与候选数一起打出来，避免"看起来像确定"（复审意见 P1）。
LOW_CONFIDENCE_SEC = 3600  # 距动态时间超过 1 小时视为低置信（缓存下载时刻可以晚很多）


def confidence_of(mtime_delta: float, candidates: int = 1) -> str:
    """**时间**维度的高/低两档（`ambiguous` 是独立字段，不混进这一档）。

    复审意见要求两件事分开看：①mtime 离动态多远（时间证据强弱）②有几个候选（是否唯一）。
    混成一个 `ambiguous` 值会让"多候选但时间很近"和"单候选但差 5 小时"看起来一样。
    """
    return 'low' if abs(mtime_delta) > LOW_CONFIDENCE_SEC else 'high'


def attach_confidence(item: dict, chosen: dict, candidates: int) -> None:
    delta = round(chosen['mtime'] - float(item.get('_post_time') or 0), 1)
    item.update(
        resolved=True,
        path=chosen['path'],
        mtime_delta=delta,
        candidates=candidates,
        ambiguous=candidates > 1,
        confidence=confidence_of(delta, candidates),
    )


def _account_root(sns_db_path: str) -> pathlib.Path:
    """`<账号>/db_storage/sns/sns.db` → `<账号>`。"""
    return pathlib.Path(sns_db_path).resolve().parents[2]


def _cache_files(root: pathlib.Path, kind: str) -> list[pathlib.Path]:
    pattern = str(root / 'cache' / '*' / 'Sns' / kind / '**' / '*')
    return [pathlib.Path(p) for p in glob.glob(pattern, recursive=True) if os.path.isfile(p)]


def resolve_videos(items: list[dict], root: pathlib.Path, post_time: float,
                   windows: tuple[int, ...] = (3600 * 6, 86400, 86400 * 3)) -> None:
    """视频归属：时长 ±1 秒先筛，再按 mtime 最近排序、按动态内顺序分配。

    时间窗**自适应**（复审意见：3 天太宽）：先 6 小时，没有再放宽到 1 天、3 天；
    实际用了哪个窗口会回报在 `window_sec`，让人知道这批匹配有多勉强。
    """
    files = [p for p in _cache_files(root, 'Video') if p.suffix.lower() == '.mp4']
    meta = []
    for p in files:
        try:
            mtime = p.stat().st_mtime
        except OSError:
            continue
        meta.append({'path': str(p), 'mtime': mtime, 'duration': mp4_duration(str(p))})

    targets = [it for it in items if it['kind'] == 'video']
    if not targets:
        return

    for item in targets:
        item['_post_time'] = post_time

    used: set[str] = set()
    for item in targets:
        want = float(item.get('video_duration') or 0)
        chosen, cand_count, window_used = None, 0, None
        for window in windows:
            pool = [m for m in meta
                    if m['duration'] is not None and abs(m['duration'] - want) <= 1.0
                    and m['path'] not in used and abs(m['mtime'] - post_time) <= window]
            if pool:
                ranked = rank_candidates(pool, post_time)
                chosen, cand_count, window_used = ranked[0], len(ranked), window
                break
        if chosen:
            used.add(chosen['path'])
            attach_confidence(item, chosen, cand_count)
            item['window_sec'] = window_used
            item['actual_duration'] = round(chosen['duration'], 3)
            item['how'] = 'duration+mtime'
        else:
            item.update(resolved=False, why='没有时长匹配的缓存 mp4（可能没下载完/已清理）')


def resolve_images(items: list[dict], root: pathlib.Path, post_time: float, wxid: str,
                   windows: tuple[int, ...] = (3600 * 6, 86400, 86400 * 3)) -> None:
    """图片归属：尺寸完全相同先筛，再按 mtime 排序、**按动态内顺序**依次分配。

    同尺寸多张（本机真实动态：3 张 2568x1926 + 3 张 1920x2560）时，顺序按 XML 里的
    媒体顺序给，不按 mtime 秒级差穿插 —— 这是复审意见点出的"可能错序"。
    """
    want_items = [it for it in items if it['kind'] == 'image']
    if not want_items:
        return

    for item in want_items:
        item['_post_time'] = post_time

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

    widest = max(windows)
    files = []
    for p in _cache_files(root, 'Img'):
        try:
            mtime = p.stat().st_mtime
        except OSError:
            continue
        if abs(mtime - post_time) <= widest:
            files.append((p, mtime))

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
    # 按尺寸分组，组内按动态顺序分配：`want_items` 本身保持 XML 顺序
    for want in sorted({(int(i.get('width') or 0), int(i.get('height') or 0)) for i in want_items}):
        group = [i for i in want_items
                 if (int(i.get('width') or 0), int(i.get('height') or 0)) == want]
        chosen_for_group = None
        window_used = None
        for window in windows:
            pool = [d for d in decoded
                    if (d['width'], d['height']) == want and d['path'] not in used
                    and abs(d['mtime'] - post_time) <= window]
            if pool:
                chosen_for_group = rank_candidates(pool, post_time)
                window_used = window
                break
        for idx, item in enumerate(group):
            if not chosen_for_group:
                item.update(resolved=False, why='没有尺寸匹配的可解密图片')
                continue
            if idx >= len(chosen_for_group):
                item.update(resolved=False, why='同尺寸候选少于动态里的媒体数')
                continue
            chosen = chosen_for_group[idx]
            used.add(chosen['path'])
            attach_confidence(item, chosen, len(chosen_for_group))
            item['window_sec'] = window_used
            item['actual_width'] = chosen['width']
            item['actual_height'] = chosen['height']
            item['how'] = 'size+mtime'
            item['_plain'] = chosen['plain']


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
    # **密钥走环境变量**：命令行参数会出现在进程列表里（本机隐私测试盯着这一条）。
    # `--db/--key/--salt` 只留给手工调试，正常调用由 `WEFLOW_DB_PATH/WEFLOW_NT_KEY/WEFLOW_NT_SALT` 传入。
    ap.add_argument('--db', default=os.environ.get('WEFLOW_DB_PATH'))
    ap.add_argument('--key', default=os.environ.get('WEFLOW_NT_KEY'))
    ap.add_argument('--salt', default=os.environ.get('WEFLOW_NT_SALT'))
    ap.add_argument('--tid', required=True, help='SnsTimeLine.tid（评论表里的 feed_id 同值）')
    ap.add_argument('--wxid', default=os.environ.get('WEFLOW_OWN_WXID') or '')
    ap.add_argument('--out', default='', help='把找到的文件拷到这个目录')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()
    if not (args.db and args.key and args.salt):
        payload = {'success': False,'code': 'SNS_NOT_CONFIGURED', 
                   'error': '缺少数据库路径或密钥：用 --db/--key/--salt 或 WEFLOW_DB_PATH/WEFLOW_NT_KEY/WEFLOW_NT_SALT'}
        if args.json:
            _emit(payload)
        else:
            print(payload['error'])
        return 1

    import sqlcipher3
    con = sqlcipher3.connect(args.db)
    con.execute('PRAGMA key = "x\'%s%s\'";' % (args.key, args.salt))
    row = con.execute('SELECT tid, user_name, content FROM SnsTimeLine WHERE tid = ?',
                      (int(args.tid),)).fetchone()
    con.close()
    if not row:
        payload = {'success': False, 'code': 'POST_NOT_FOUND', 'error': '找不到这条动态（tid=%s）' % args.tid}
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
        item.pop('_post_time', None)
    payload = {
        'schema': 'weflow-sns-media/v1',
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
            if not i.get('resolved'):
                print(f'  --  {i["kind"]:6} {i.get("why") or "未定位"}')
                continue
            # `~` 而不是勾：这是按特征推断出来的，不是数据库外键（复审意见 P1）
            conf = i.get('confidence') or 'high'
            delta = i.get('mtime_delta')
            extra = f'  Δ{delta:.0f}s' if isinstance(delta, (int, float)) else ''
            cand = i.get('candidates')
            extra += f'  {cand}候选' if cand and cand > 1 else ''
            extra += f'  [{conf}]' if conf != 'high' else ''
            print(f'  ~   {i["kind"]:6} {i.get("path")}{extra}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
