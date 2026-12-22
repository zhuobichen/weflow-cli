#!/usr/bin/env python3
"""可逆的微信缓存清理（生态调研 P0-4）：默认只 plan，执行只搬到隔离区，可还原。

范围（保守，默认只碰缓存，绝不碰数据库/消息本体）：
- `cache/` 下超过 `--older-than` 天的普通文件（默认 30 天）
- 仅在显式 `--include-attach` 时，才纳入 `msg/attach/**` 下超过天数的缩略图 `*_t.dat`
永远不纳入：`db_storage/`、任何 `*.db` / WAL、`msg/file`、`msg/video`、符號链接/非普通文件。

隔离区默认 `~/.weflow-cli/quarantine/<时间戳>/`（可用 `WEFLOW_QUARANTINE_DIR` 覆盖）：
- `files/<原相对路径>` 放移走的文件
- `manifest.json` 记录原相对路径、大小、sha256、时间、选项；`restore` 按它还原

用法（CLI 通常经 `weflow-cli storage --clean-plan / --clean-execute --yes` 调用）:
  python scripts/storage_clean.py --plan [--older-than 30] [--include-attach] [--json]
  python scripts/storage_clean.py --execute --yes [--older-than 30] [--include-attach] [--json]
  python scripts/storage_clean.py --list [--json]
  python scripts/storage_clean.py --restore <id|latest> [--json]
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import shutil
import sys
import time

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from _cli import emit, fail  # noqa: E402
from _utils import load_config  # noqa: E402

PLAN_SCHEMA = 'weflow-storage-clean-plan/v1'
APPLY_SCHEMA = 'weflow-storage-clean/v1'
MANIFEST_SCHEMA = 'weflow-storage-quarantine/v1'
RESTORE_SCHEMA = 'weflow-storage-restore/v1'
LIST_SCHEMA = 'weflow-storage-quarantine-list/v1'
DEFAULT_DAYS = 30


def _ok(payload):
    emit({'success': True, **payload})
    return 0


def _fail(message, code='STORAGE_CLEAN_FAILED'):
    emit({'success': False, 'code': code, 'error': message})
    return 1


def default_quarantine_root() -> str:
    override = os.environ.get('WEFLOW_QUARANTINE_DIR')
    if override:
        return os.path.expanduser(override)
    return os.path.join(os.path.expanduser('~'), '.weflow-cli', 'quarantine')


def resolve_account_dir(cfg: dict | None = None) -> str:
    """从配置推账号目录（4.x 用 ntDbPath 推，3.x 退回 dbPath/wxid）。"""
    cfg = cfg if cfg is not None else (load_config() or {})
    nt = cfg.get('ntDbPath') or ''
    if nt:
        return os.path.dirname(os.path.dirname(os.path.dirname(nt)))
    root = cfg.get('dbPath') or ''
    wxid = cfg.get('wxid') or ''
    if root and wxid:
        return os.path.join(root, wxid)
    return ''


def _safe_rel(rel: str) -> bool:
    if not rel or os.path.isabs(rel):
        return False
    parts = rel.replace('\\', '/').split('/')
    return '..' not in parts and '.' not in parts and '' not in parts


def _walk_files(base: str):
    for root, _dirs, files in os.walk(base):
        for name in files:
            yield os.path.join(root, name)


def plan_cleanup(acct: str, older_than_days: int = DEFAULT_DAYS,
                 include_attach: bool = False, now: float | None = None) -> dict:
    """只读：列出候选文件（不移动/不删除）。"""
    now = time.time() if now is None else now
    cutoff = now - older_than_days * 86400
    files = []
    total_bytes = 0

    never_suffixes = ('.db', '.db-wal', '.db-shm', '.db-journal', '.sqlite', '.sqlite3')

    def consider(path: str, base: str):
        nonlocal total_bytes
        try:
            if os.path.islink(path) or not os.path.isfile(path):
                return
            if path.lower().endswith(never_suffixes):
                return   # 防御纵深：数据库/WAL 永不进候选（即使有人把它们放进了 cache/）
            st = os.stat(path)
            if st.st_mtime > cutoff:
                return
            rel = os.path.relpath(path, base)
            if not _safe_rel(rel):
                return
            files.append({'rel': rel, 'bytes': st.st_size, 'mtime': int(st.st_mtime)})
            total_bytes += st.st_size
        except OSError:
            return

    cache_dir = os.path.join(acct, 'cache')
    if os.path.isdir(cache_dir):
        for path in _walk_files(cache_dir):
            consider(path, acct)
    if include_attach:
        attach_dir = os.path.join(acct, 'msg', 'attach')
        if os.path.isdir(attach_dir):
            for path in _walk_files(attach_dir):
                if path.lower().endswith('_t.dat'):
                    consider(path, acct)

    files.sort(key=lambda f: f['rel'])
    return {
        'success': True,
        'schema': PLAN_SCHEMA,
        'olderThanDays': older_than_days,
        'includeAttach': include_attach,
        'cutoff': int(cutoff),
        'totalFiles': len(files),
        'totalBytes': total_bytes,
        'files': files,
    }


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _new_quarantine_dir(root: str, now: float | None = None) -> tuple[str, str]:
    stamp = datetime.datetime.fromtimestamp(time.time() if now is None else now, datetime.timezone.utc)
    base = stamp.strftime('%Y%m%d-%H%M%S')
    qid = base
    n = 1
    while os.path.exists(os.path.join(root, qid)):
        n += 1
        qid = f'{base}-{n}'
    qdir = os.path.join(root, qid)
    os.makedirs(qdir, exist_ok=False)
    return qid, qdir


def apply_cleanup(acct: str, plan: dict, quarantine_root: str,
                  now: float | None = None) -> dict:
    """把 plan 里的文件移进隔离区并写 manifest（全部成功才继续；单条失败记 errors）。"""
    real_acct = os.path.realpath(acct)
    qid, qdir = _new_quarantine_dir(quarantine_root, now)
    files_dir = os.path.join(qdir, 'files')
    moved = []
    errors = []
    for entry in plan.get('files') or []:
        rel = str(entry.get('rel') or '')
        if not _safe_rel(rel):
            errors.append({'rel': rel, 'error': 'unsafe-path'})
            continue
        src = os.path.realpath(os.path.join(acct, rel))
        if not src.startswith(real_acct + os.sep):
            errors.append({'rel': rel, 'error': 'outside-account'})
            continue
        if os.path.islink(src) or not os.path.isfile(src):
            errors.append({'rel': rel, 'error': 'not-a-regular-file'})
            continue
        try:
            size = os.path.getsize(src)
            digest = _sha256(src)
            mtime = int(os.stat(src).st_mtime)
            dest = os.path.join(files_dir, rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            shutil.move(src, dest)
            moved.append({'rel': rel, 'bytes': size, 'mtime': mtime, 'sha256': digest})
        except OSError as exc:
            errors.append({'rel': rel, 'error': str(exc)[:120]})

    manifest = {
        'schema': MANIFEST_SCHEMA,
        'id': qid,
        'accountSha256': hashlib.sha256(os.path.realpath(acct).encode('utf-8')).hexdigest(),
        'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        'olderThanDays': plan.get('olderThanDays'),
        'includeAttach': plan.get('includeAttach'),
        'movedFiles': len(moved),
        'movedBytes': sum(item['bytes'] for item in moved),
        'files': moved,
        'errors': errors,
        'restore': f'weflow-cli storage --restore {qid}',
    }
    tmp = os.path.join(qdir, 'manifest.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
    os.replace(tmp, os.path.join(qdir, 'manifest.json'))
    if not moved:
        # 什么都没搬走就不留空目录（避免 --restore latest 拿到空的）
        try:
            shutil.rmtree(qdir)
        except OSError:
            pass
        try:
            os.rmdir(quarantine_root)   # 根也空的话一起收掉
        except OSError:
            pass
    return {
        'success': True,
        'schema': APPLY_SCHEMA,
        'id': qid,
        'movedFiles': len(moved),
        'movedBytes': manifest['movedBytes'],
        'errors': errors,
        'quarantineDir': qdir if moved else '',
    }


def _latest_quarantine(root: str) -> str:
    if not os.path.isdir(root):
        return ''
    candidates = []
    for name in os.listdir(root):
        mf = os.path.join(root, name, 'manifest.json')
        if os.path.isfile(mf):
            try:
                candidates.append((os.path.getmtime(mf), name))
            except OSError:
                continue
    if not candidates:
        return ''
    candidates.sort()
    return candidates[-1][1]


def list_quarantines(root: str) -> dict:
    rows = []
    if os.path.isdir(root):
        for name in sorted(os.listdir(root)):
            mf = os.path.join(root, name, 'manifest.json')
            if not os.path.isfile(mf):
                continue
            try:
                with open(mf, encoding='utf-8') as handle:
                    data = json.load(handle)
                rows.append({
                    'id': name,
                    'createdAt': data.get('createdAt') or '',
                    'movedFiles': int(data.get('movedFiles') or 0),
                    'movedBytes': int(data.get('movedBytes') or 0),
                    'olderThanDays': data.get('olderThanDays'),
                    'includeAttach': data.get('includeAttach'),
                })
            except (OSError, ValueError):
                continue
    return {'success': True, 'schema': LIST_SCHEMA, 'quarantines': rows}


def restore_quarantine(acct: str, quarantine_root: str, qid: str) -> dict:
    """按 manifest 把隔离区文件移回原位置（默认不覆盖已存在的文件）。"""
    target = qid
    if qid in ('', 'latest'):
        target = _latest_quarantine(quarantine_root)
        if not target:
            return {'success': False, 'code': 'NO_QUARANTINE', 'error': '隔离区里没有可还原的记录'}
    qdir = os.path.join(quarantine_root, target)
    mf = os.path.join(qdir, 'manifest.json')
    if not os.path.isfile(mf):
        return {'success': False, 'code': 'NO_QUARANTINE', 'error': '找不到隔离区记录'}
    try:
        with open(mf, encoding='utf-8') as handle:
            manifest = json.load(handle)
    except (OSError, ValueError):
        return {'success': False, 'code': 'BAD_MANIFEST', 'error': '隔离区清单无法读取'}
    real_acct = os.path.realpath(acct)
    want = manifest.get('accountSha256')
    if want and want != hashlib.sha256(real_acct.encode('utf-8')).hexdigest():
        return {'success': False, 'code': 'ACCOUNT_MISMATCH',
                'error': '隔离区属于另一个账号目录，拒绝还原（请在原账号/原隔离区下还原）'}
    restored = 0
    skipped = []
    errors = []
    for entry in manifest.get('files') or []:
        rel = str(entry.get('rel') or '')
        if not _safe_rel(rel):
            errors.append({'rel': rel, 'error': 'unsafe-path'})
            continue
        src = os.path.join(qdir, 'files', rel)
        dest = os.path.join(acct, rel)
        real_dest = os.path.realpath(dest)
        if not real_dest.startswith(real_acct + os.sep):
            errors.append({'rel': rel, 'error': 'outside-account'})
            continue
        if os.path.exists(dest):
            skipped.append({'rel': rel, 'reason': 'exists'})
            continue
        if not os.path.isfile(src):
            skipped.append({'rel': rel, 'reason': 'missing-in-quarantine'})
            continue
        if entry.get('sha256'):
            try:
                if _sha256(src) != entry['sha256']:
                    skipped.append({'rel': rel, 'reason': 'sha256-mismatch'})
                    continue
            except OSError:
                skipped.append({'rel': rel, 'reason': 'unreadable'})
                continue
        try:
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            shutil.move(src, dest)
            restored += 1
        except OSError as exc:
            errors.append({'rel': rel, 'error': str(exc)[:120]})
    return {
        'success': True,
        'schema': RESTORE_SCHEMA,
        'id': target,
        'restoredFiles': restored,
        'skipped': skipped,
        'errors': errors,
    }


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    parser = argparse.ArgumentParser(description='可逆清理微信缓存（默认只预览）')
    parser.add_argument('--plan', action='store_true', help='只预览（默认）')
    parser.add_argument('--execute', action='store_true', help='把预览的文件移入隔离区（需要 --yes）')
    parser.add_argument('--yes', action='store_true', help='确认执行 --execute')
    parser.add_argument('--older-than', type=int, default=DEFAULT_DAYS, help='只看超过多少天的（默认 30）')
    parser.add_argument('--include-attach', action='store_true', help='同时把 msg/attach 下超过天数的缩略图 _t.dat 纳入')
    parser.add_argument('--list', action='store_true', help='列出隔离区记录')
    parser.add_argument('--restore', default='', help='还原隔离区记录（id 或 latest）')
    parser.add_argument('--quarantine-dir', default='', help='隔离区根目录（默认 ~/.weflow-cli/quarantine）')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()

    qroot = os.path.expanduser(args.quarantine_dir) if args.quarantine_dir else default_quarantine_root()

    if args.list:
        payload = list_quarantines(qroot)
        if args.json:
            return _ok(payload)
        rows = payload['quarantines']
        if not rows:
            print('隔离区是空的')
            return 0
        for row in rows:
            print(f"{row['id']}  {row['movedFiles']} 个文件  {row['movedBytes']} 字节  {row['createdAt']}")
        return 0

    cfg = load_config() or {}
    acct = os.environ.get('WEFLOW_STORAGE_ACCOUNT_ROOT') or resolve_account_dir(cfg)
    if not acct or not os.path.isdir(acct):
        return _fail('没配置 ntDbPath/dbPath+wxid 或找不到账号目录：先运行 weflow-cli init', 'STORAGE_NO_CONFIG')
    if not 1 <= args.older_than <= 3650:
        return _fail('--older-than 必须是 1-3650 的整数', 'INVALID_ARGUMENT')

    if args.restore:
        result = restore_quarantine(acct, qroot, args.restore)
        if args.json:
            emit(result)
            return 0 if result.get('success') else 1
        if not result.get('success'):
            print(result.get('error') or '还原失败')
            return 1
        print(f"已还原 {result['restoredFiles']} 个文件"
              + (f"（跳过 {len(result['skipped'])} 个）" if result['skipped'] else ''))
        return 0

    if args.plan and args.execute:
        return _fail('--plan 与 --execute 只能选一个', 'INVALID_ARGUMENT')
    plan = plan_cleanup(acct, args.older_than, args.include_attach)
    if args.execute:
        if not args.yes:
            return _fail('--execute 需要同时给 --yes（先看 --plan 的清单）', 'CONFIRMATION_REQUIRED')
        result = apply_cleanup(acct, plan, qroot)
        if args.json:
            return _ok(result)
        print(f"已移入隔离区：{result['movedFiles']} 个文件，{result['movedBytes']} 字节（id: {result['id']}）")
        if result['errors']:
            print(f"有 {len(result['errors'])} 条没搬成，见 --json 输出")
        print(f"还原：weflow-cli storage --restore {result['id']}")
        return 0
    if args.json:
        return _ok(plan)
    print(f"候选：{plan['totalFiles']} 个文件，{plan['totalBytes']} 字节"
          f"（超过 {plan['olderThanDays']} 天；{'含 attach 缩略图' if plan['includeAttach'] else '只含 cache/'}）")
    for item in plan['files'][:20]:
        print(f"  {item['rel']}  {item['bytes']} 字节")
    if len(plan['files']) > 20:
        print(f"  … 另有 {len(plan['files']) - 20} 个")
    if plan['totalFiles']:
        print('确认后执行：weflow-cli storage --clean-execute --yes' + (' --include-attach' if plan['includeAttach'] else ''))
    return 0


if __name__ == '__main__':
    sys.exit(main())
