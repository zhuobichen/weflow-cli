"""微信数据目录磁盘占用盘点（只读，不写、不联网）。

为什么需要它：用户常问"微信占了多少空间""删了聊天为什么还占地方"。媒体缓存
（msg/attach、msg/video、msg/file）删会话不删文件（issue #19），占用大头往往在这里。
默认纯文件系统统计（只 stat 文件、不读内容、不打开数据库）；`--top` 反查会话名时
**只读**打开消息/联系人库（不写、不留 -wal/-shm），给出按类别的占用与按会话的图片缓存排行。

用法：
  python scripts/storage.py                 # 总占用 + 分类
  python scripts/storage.py --top 10        # 再加：图片缓存最大的 10 个会话
  python scripts/storage.py --json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit, fail  # noqa: E402
from _utils import load_config  # noqa: E402

SCHEMA = 'weflow-storage/v1'


def human(n: float) -> str:
    for unit in ('B', 'KB', 'MB', 'GB', 'TB'):
        if n < 1024 or unit == 'TB':
            return f'{n:.1f} {unit}' if unit != 'B' else f'{int(n)} B'
        n /= 1024
    return f'{n:.1f} TB'


def dir_size(path: str) -> tuple[int, int]:
    """返回 (字节数, 文件数)。只 stat，不读内容；权限/坏链接跳过。"""
    total = 0
    count = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
                count += 1
            except OSError:
                continue
    return total, count


def collect(top: int = 0, acct_override: str | None = None):
    if acct_override:
        acct = acct_override
        if not os.path.isdir(acct):
            return None, {'error': 'no-account-dir'}
    else:
        cfg = load_config() or {}
        root = cfg.get('dbPath') or ''
        wxid = cfg.get('wxid') or ''
        if not root or not wxid:
            return None, {'error': 'no-config'}
        acct = os.path.join(root, wxid)
        if not os.path.isdir(acct):
            return None, {'error': 'no-account-dir'}

    # 顶层分类
    categories = []
    total_bytes = 0
    total_files = 0
    for name in sorted(os.listdir(acct)):
        p = os.path.join(acct, name)
        if not os.path.isdir(p):
            continue
        size, cnt = dir_size(p)
        categories.append({'name': name, 'bytes': size, 'files': cnt})
        total_bytes += size
        total_files += cnt

    # db_storage / msg 细分（占用大头）
    detail = {}
    for sub in ('db_storage', 'msg'):
        base = os.path.join(acct, sub)
        if not os.path.isdir(base):
            continue
        rows = []
        for name in sorted(os.listdir(base)):
            p = os.path.join(base, name)
            if os.path.isdir(p):
                size, cnt = dir_size(p)
                rows.append({'name': name, 'bytes': size, 'files': cnt})
        detail[sub] = sorted(rows, key=lambda r: -r['bytes'])

    # 可选：按会话的图片缓存排行（msg/attach/<md5(talker)>）
    top_talkers = []
    if top > 0:
        attach = os.path.join(acct, 'msg', 'attach')
        if os.path.isdir(attach):
            sizes = []
            for h in os.listdir(attach):
                p = os.path.join(attach, h)
                if os.path.isdir(p):
                    size, cnt = dir_size(p)
                    sizes.append({'hash': h, 'bytes': size, 'files': cnt})
            sizes.sort(key=lambda r: -r['bytes'])
            top_talkers = sizes[:top]
            # 尽力把 md5 反查成会话名（需要 Name2Id；拿不到就留 hash）
            _attach_names(acct, top_talkers)

    return {
        'accountDir': acct,
        'totalBytes': total_bytes,
        'totalFiles': total_files,
        'categories': sorted(categories, key=lambda r: -r['bytes']),
        'detail': detail,
        'topTalkers': top_talkers,
    }, {}


def _attach_names(acct: str, rows: list) -> None:
    """md5(talker) → 会话名。用消息分片的 Name2Id 反查（只读）；失败就留 hash。"""
    try:
        import nt_decrypt as nd
        from _utils import decrypt_lock
        cfg = load_config() or {}
        db = cfg.get('ntDbPath') or ''
        if not db:
            return
        conns = nd.connect_message_shards(
            db, decrypt_lock(cfg.get('ntKey', '')), cfg.get('ntSalt', ''),
            decrypt_lock(cfg.get('favPassphrase') or cfg.get('decryptKey') or ''))
        if not conns:
            return
        hash_to_name = {}
        for conn in conns:
            cur = conn.cursor()
            try:
                cur.execute('SELECT user_name FROM Name2Id')
                for (name,) in cur.fetchall():
                    if name:
                        hash_to_name[hashlib.md5(str(name).encode()).hexdigest()] = str(name)
            except Exception:
                continue
        # 名字映射（wxid → 显示名）尽力而为
        name_map = {}
        contact_db = nd.find_contact_db_path(db)
        if contact_db:
            name_map = nd.load_contact_names(
                contact_db, decrypt_lock(cfg.get('contactKey', '')), cfg.get('contactSalt', ''))
        for r in rows:
            talker = hash_to_name.get(r['hash'], '')
            r['talker'] = talker
            r['name'] = name_map.get(talker) or talker or r['hash']
    except Exception:
        for r in rows:
            r.setdefault('name', r['hash'])


def _print_human(d: dict) -> None:
    print(f'微信数据目录占用：{human(d["totalBytes"])}（{d["totalFiles"]} 个文件）')
    print(f'  位置：{d["accountDir"]}\n')
    print('  按类别：')
    for c in d['categories']:
        print(f'    {c["name"]:<14} {human(c["bytes"]):>10}  {c["files"]} 文件')
    for sub, rows in d.get('detail', {}).items():
        print(f'\n  {sub} 细分：')
        for r in rows[:8]:
            print(f'    {r["name"]:<14} {human(r["bytes"]):>10}  {r["files"]} 文件')
    if d.get('topTalkers'):
        print('\n  图片缓存最大的会话：')
        for r in d['topTalkers']:
            print(f'    {human(r["bytes"]):>10}  {r.get("name", r["hash"])}')


def main() -> int:
    ap = argparse.ArgumentParser(description='微信数据目录磁盘占用盘点（只读）')
    ap.add_argument('--top', type=int, default=0, help='图片缓存最大的 N 个会话（0=不列）')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    try:
        data, meta = collect(max(0, args.top))
    except Exception as e:  # noqa: BLE001
        return fail('盘点失败：%s' % e, code='STORAGE_SCAN_FAILED')
    if data is None:
        return fail('没配置 dbPath/wxid 或找不到账号目录：先运行 weflow-cli init',
                    code='STORAGE_NO_CONFIG', detail=meta)

    payload = {'schema': SCHEMA, **data}
    if args.json:
        emit(payload)
    else:
        _print_human(data)
    return 0


if __name__ == '__main__':
    sys.exit(main())
