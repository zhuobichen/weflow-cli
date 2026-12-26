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
import visibility as visibility_mod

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
            # 先解析全部再按可见性过滤，避免隐藏会话占用 top 名额或泄露名称。
            _attach_names(acct, sizes)
            state = visibility_mod.load_state(load_config() or {})
            if state.get('mode') != 'off':
                # Unresolved md5 dirs cannot be matched against a name list. With a
                # non-empty whitelist/blacklist we must fail closed; an empty
                # blacklist has nothing hidden, so keep the hash-only entries (off-like).
                fail_closed = state.get('mode') == 'whitelist' or bool(state.get('blocked'))
                if fail_closed:
                    sizes = [r for r in sizes
                             if r.get('talker') and visibility_mod.is_visible(r.get('talker'), state)]
                else:
                    sizes = [r for r in sizes
                             if not r.get('talker') or visibility_mod.is_visible(r.get('talker'), state)]
            top_talkers = sizes[:top]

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


def _print_db_status(d: dict) -> None:
    print('\n  消息分片深度状态：')
    if not d.get('success', True):
        print(f'    ! {d.get("error", "读取失败")}')
        return
    t = d.get('totals') or {}
    print(f'    coverage={d.get("coverage")} · 分片 {t.get("shards", 0)}'
          f'（可读 {t.get("opened", 0)} / 失败 {t.get("failed", 0)}）· 消息 {t.get("messages", 0)}'
          f' · 解码异常 {t.get("decodeErrors", 0)}')
    for s in d.get('shards') or []:
        print(f'      {s.get("name")}: {s.get("state")} · {s.get("messages")} 条 · 解码异常 {s.get("decodeErrors")}')
    for e in d.get('shard_errors') or []:
        print(f'      ! {e.get("name")}: {e.get("reason")}')


def diff_snapshots(base: dict, cur: dict) -> dict:
    """两次盘点的差分：总量/分类/会话三个维度的增量（wxkit storage diff 的同款思路）。"""
    def by_name(rows):
        return {r['name']: r for r in rows or []}

    def by_hash(rows):
        return {r['hash']: r for r in rows or []}

    cats = []
    b_cat, c_cat = by_name(base.get('categories')), by_name(cur.get('categories'))
    for name in sorted(set(b_cat) | set(c_cat)):
        b = b_cat.get(name, {}).get('bytes', 0)
        c = c_cat.get(name, {}).get('bytes', 0)
        cats.append({'name': name, 'base': b, 'cur': c, 'delta': c - b})
    cats.sort(key=lambda r: -abs(r['delta']))

    talkers = []
    b_t, c_t = by_hash(base.get('topTalkers')), by_hash(cur.get('topTalkers'))
    for h in sorted(set(b_t) | set(c_t)):
        b = b_t.get(h, {}).get('bytes', 0)
        c = c_t.get(h, {}).get('bytes', 0)
        talkers.append({'hash': h, 'name': c_t.get(h, b_t.get(h, {})).get('name', h),
                        'base': b, 'cur': c, 'delta': c - b})
    talkers.sort(key=lambda r: -abs(r['delta']))

    return {
        'schema': 'weflow-storage-diff/v1',
        'baseSavedAt': base.get('savedAt'),
        'totalBase': base.get('totalBytes', 0),
        'totalCur': cur.get('totalBytes', 0),
        'totalDelta': cur.get('totalBytes', 0) - base.get('totalBytes', 0),
        'filesDelta': cur.get('totalFiles', 0) - base.get('totalFiles', 0),
        'categories': cats,
        'talkers': talkers,
    }


def _print_diff(d: dict) -> None:
    sign = '+' if d['totalDelta'] >= 0 else '-'
    print(f'与上次盘点相比：{sign}{human(abs(d["totalDelta"]))}（{d["filesDelta"]:+d} 个文件）')
    print(f'  上次 {human(d["totalBase"])} → 现在 {human(d["totalCur"])}')
    print('  分类增量（绝对值降序）：')
    for c in d['categories'][:8]:
        if c['delta'] == 0:
            continue
        print(f'    {c["name"]:<14} {c["delta"]:+,} B')
    growers = [t for t in d['talkers'] if t['delta'] != 0][:8]
    if growers:
        print('  会话增量：')
        for t in growers:
            print(f'    {t["delta"]:+,} B  {t["name"]}')


def main() -> int:
    ap = argparse.ArgumentParser(description='微信数据目录磁盘占用盘点（只读）')
    ap.add_argument('--top', type=int, default=0, help='图片缓存最大的 N 个会话（0=不列）')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--save', metavar='PATH', help='把本次盘点存成快照 JSON（供下次 --diff 对比）')
    ap.add_argument('--diff', metavar='BASELINE', help='与一份旧快照对比，输出增量（只读）')
    ap.add_argument('--db-status', action='store_true', help='额外输出消息分片深度状态（只读；按库状态/时间范围/解码异常/shard_errors）')
    args = ap.parse_args()

    try:
        data, meta = collect(max(0, args.top) or (20 if args.diff else 0))
    except Exception as e:  # noqa: BLE001
        return fail('盘点失败：%s' % e, code='STORAGE_SCAN_FAILED')
    if data is None:
        return fail('没配置 dbPath/wxid 或找不到账号目录：先运行 weflow-cli init',
                    code='STORAGE_NO_CONFIG', detail=meta)

    if args.save:
        import datetime
        snap = {'schema': 'weflow-storage-snapshot/v1',
                'savedAt': datetime.datetime.now().astimezone().isoformat(timespec='seconds'),
                **data}
        with open(args.save, 'w', encoding='utf-8') as fh:
            json.dump(snap, fh, ensure_ascii=False, indent=2)
        print(f'快照已存：{args.save}')
        return 0

    if args.diff:
        try:
            with open(args.diff, encoding='utf-8') as fh:
                base = json.load(fh)
        except (OSError, ValueError) as e:
            return fail(f'读不了基线快照 {args.diff}：{e}', code='STORAGE_BAD_BASELINE')
        d = diff_snapshots(base, data)
        if args.json:
            emit(d)
        else:
            _print_diff(d)
        return 0

    db_status = None
    if args.db_status:
        try:
            from messages_status import collect_status
            db_status = collect_status()
        except Exception as e:  # noqa: BLE001
            db_status = {'success': False, 'code': 'STORAGE_DB_STATUS_FAILED', 'error': str(e)[:200]}

    payload = {'schema': SCHEMA, **data}
    if db_status is not None:
        payload['databaseStatus'] = db_status
    if args.json:
        emit(payload)
    else:
        _print_human(data)
        if db_status is not None:
            _print_db_status(db_status)
    return 0


if __name__ == '__main__':
    sys.exit(main())
