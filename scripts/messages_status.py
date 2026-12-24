#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""消息分片深度状态（只读）：每片的可读性/条数/时间范围/解码异常/shard_errors。

对应 `check --deep` 与 `storage --db-status`。不写微信库、不联网；结果只含分片文件名
（basename），不含绝对路径、密钥或聊天内容。
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit, fail  # noqa: E402
from _utils import load_config, decrypt_lock  # noqa: E402
from nt_common import (  # noqa: E402
    discover_message_shards, table_columns, ZSTD_MAGIC, decompress_bounded,
)

SCHEMA = 'weflow-message-status/v1'
TZ = timezone(timedelta(hours=8))
_ZSTD_HEX = "X'" + ZSTD_MAGIC.hex().upper() + "'"


def _quote_table(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def _scan_shard(conn) -> dict:
    """扫描一个已打开分片：表数、消息数、时间范围、zstd 解码异常。"""
    from nt_decrypt import msg_tables

    cur = conn.cursor()
    tables = sorted(msg_tables(conn))
    messages = 0
    decode_errors = 0
    oldest = None
    newest = None
    table_errors = 0
    for table in tables:
        try:
            cols = table_columns(cur, table)
            q = _quote_table(table)
            if 'create_time' in cols:
                row = cur.execute(
                    'SELECT COUNT(*), MIN(create_time), MAX(create_time) FROM %s' % q
                ).fetchone()
                count = int(row[0] or 0)
                mn, mx = row[1], row[2]
                if mn is not None and (oldest is None or mn < oldest):
                    oldest = mn
                if mx is not None and (newest is None or mx > newest):
                    newest = mx
            else:
                count = int(cur.execute('SELECT COUNT(*) FROM %s' % q).fetchone()[0] or 0)
            messages += count
            if 'message_content' in cols and count:
                # `decode_content` 对坏 zstd 会静默回退；这里单独统计 zstd 解压失败。
                # 只让 SQLite 扫 blob 里的 zstd magic，避免把所有正文搬进 Python。
                rows = cur.execute(
                    "SELECT message_content FROM %s WHERE typeof(message_content)='blob' "
                    "AND substr(message_content,1,4)=%s" % (q, _ZSTD_HEX)
                )
                while True:
                    batch = rows.fetchmany(400)
                    if not batch:
                        break
                    for (raw,) in batch:
                        try:
                            decompress_bounded(bytes(raw))
                        except Exception:
                            decode_errors += 1
        except Exception:
            table_errors += 1
            continue
    return {
        'tables': len(tables),
        'messages': messages,
        'decodeErrors': decode_errors,
        'oldestCreateTime': int(oldest) if oldest is not None else None,
        'newestCreateTime': int(newest) if newest is not None else None,
        'tableErrors': table_errors,
    }


def _totals(entries: list[dict]) -> dict:
    oldest = [e['oldestCreateTime'] for e in entries if e.get('oldestCreateTime') is not None]
    newest = [e['newestCreateTime'] for e in entries if e.get('newestCreateTime') is not None]
    return {
        'shards': len(entries),
        'opened': sum(1 for e in entries if e.get('state') == 'ready'),
        'failed': sum(1 for e in entries if e.get('state') != 'ready'),
        'tables': sum(e.get('tables', 0) for e in entries),
        'messages': sum(e.get('messages', 0) for e in entries),
        'decodeErrors': sum(e.get('decodeErrors', 0) for e in entries),
        'oldestCreateTime': min(oldest) if oldest else None,
        'newestCreateTime': max(newest) if newest else None,
    }


def collect_status(config=None) -> dict:
    """只读汇总消息分片的深度状态；不抛异常到调用方（配置/打开失败写进 shards）。"""
    cfg = config if config is not None else (load_config() or {})
    nt_db = str(cfg.get('ntDbPath') or '')
    if not nt_db:
        return {
            'success': True,
            'schema': SCHEMA,
            'coverage': 'no_databases',
            'shards': [],
            'shard_errors': [],
            'totals': _totals([]),
        }

    nt_key = decrypt_lock(cfg.get('ntKey', '')) if cfg.get('ntKey') else ''
    nt_salt = str(cfg.get('ntSalt', '') or '')
    pass_enc = cfg.get('favPassphrase') or cfg.get('decryptKey') or ''
    passphrase = decrypt_lock(pass_enc) if pass_enc else ''
    has_key_material = bool(nt_key or passphrase)

    shards = discover_message_shards(nt_db)
    pre = []
    for path in shards:
        name = os.path.basename(path)
        if not os.path.isfile(path):
            pre.append({'name': name, 'path': path, 'state': 'no_databases', 'reason': 'MISSING'})
        elif os.path.getsize(path) < 4096:
            pre.append({'name': name, 'path': path, 'state': 'incomplete_header', 'reason': 'INCOMPLETE_HEADER'})
        elif not has_key_material:
            pre.append({'name': name, 'path': path, 'state': 'missing_key', 'reason': 'MISSING_KEY'})
        else:
            pre.append({'name': name, 'path': path, 'state': None, 'reason': None})

    opened = {}
    failures = {}
    need_open = any(p['state'] is None for p in pre)
    if need_open:
        try:
            import nt_decrypt as nd
            pairs, fails = nd.connect_message_shards_detailed(nt_db, nt_key, nt_salt, passphrase)
            opened = {os.path.basename(p): c for p, c in pairs}
            failures = {f['name']: f['reason'] for f in fails}
        except Exception:
            failures = {p['name']: 'OPEN_FAILED' for p in pre if p['state'] is None}
            opened = {}

    entries = []
    errors = []
    try:
        for p in pre:
            name = p['name']
            state = p['state']
            reason = p['reason']
            entry = {
                'name': name,
                'state': state,
                'tables': 0,
                'messages': 0,
                'decodeErrors': 0,
                'oldestCreateTime': None,
                'newestCreateTime': None,
                'tableErrors': 0,
            }
            if state is None:
                conn = opened.get(name)
                if conn is not None:
                    entry['state'] = 'ready'
                    entry.update(_scan_shard(conn))
                else:
                    why = failures.get(name, 'OPEN_FAILED')
                    entry['state'] = 'stale_key' if why == 'KEY_REJECTED' else 'open_failed'
                    entry['reason'] = why
                    reason = why
            if entry['state'] != 'ready':
                errors.append({'name': name, 'reason': reason or entry['state']})
            entries.append(entry)
    finally:
        for conn in opened.values():
            try:
                conn.close()
            except Exception:
                pass

    coverage = 'complete' if entries and not errors else ('no_databases' if not entries else 'partial')
    out = {
        'success': True,
        'schema': SCHEMA,
        'coverage': coverage,
        'shards': entries,
        'shard_errors': errors,
        'totals': _totals(entries),
    }
    return out


def _fmt_time(ts) -> str:
    if ts is None:
        return '—'
    try:
        return datetime.fromtimestamp(int(ts), tz=TZ).strftime('%Y-%m-%d %H:%M')
    except Exception:
        return str(ts)


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        sys.stderr.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    ap = argparse.ArgumentParser(description='消息分片深度状态（只读）')
    ap.add_argument('--json', action='store_true', help='输出 {success, schema, coverage, shards, shard_errors, totals}')
    args = ap.parse_args(argv)
    def _safe_error(exc):
        # 不把本机路径写进给 AI/issue 的输出
        return re.sub(r"(?:[A-Za-z]:[\\/]|/)[^\s\"']+", '<path>', str(exc))[:200]

    try:
        data = collect_status()
    except Exception as exc:
        msg = _safe_error(exc)
        if args.json:
            return fail(msg, code='MESSAGE_STATUS_FAILED')
        print(f'✗ 消息分片状态读取失败: {msg}', file=sys.stderr)
        return 1
    if args.json:
        emit(data)
        return 0
    cov = data['coverage']
    t = data['totals']
    print(f'消息分片深度状态：coverage={cov} · 分片 {t["shards"]}（可读 {t["opened"]} / 失败 {t["failed"]}）')
    print(f'  消息 {t["messages"]} 条 · 时间 {_fmt_time(t["oldestCreateTime"])} ~ {_fmt_time(t["newestCreateTime"])} · 解码异常 {t["decodeErrors"]}')
    for e in data['shards']:
        mark = '✓' if e['state'] == 'ready' else '!'
        print(f'  {mark} {e["name"]}: {e["state"]} · {e["messages"]} 条 · {_fmt_time(e["oldestCreateTime"])} ~ {_fmt_time(e["newestCreateTime"])} · 表 {e["tables"]} · 解码异常 {e["decodeErrors"]}')
    for err in data['shard_errors']:
        print(f'  ! {err["name"]}: {err["reason"]}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
