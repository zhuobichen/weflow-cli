#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Windows 微信 4.2+ 订阅号信息流：从微信主进程内存读取推送，并在本地留存。

背景（docs/DECISIONS.md D-140/D-144）：4.2 起订阅号整体变成 WMPF 信息流，
推送不再写入 `biz_message_0.db`（该库只剩仍以会话存在的服务号/通知）。
推送列表会同步到微信主进程 `Weixin.exe` 内存（实测 4.2.1.11：136 篇带 URL/公众号/时间，
覆盖 12 天；同一天本地库只有 18 条服务号通知）。本脚本只读
`OpenProcess(PROCESS_QUERY_INFORMATION|VM_READ)` + `ReadProcessMemory`：
不注入、不改微信、不操作界面、不联网。

每次读取可并入本地留存（默认 `~/.weflow-cli/feed-memory.json`，0600、明文）：
微信重启/内存回收后仍能查到之前读到过的推送；`--watch` 可在你滚动订阅号时持续合并。
留存文件只在本机，属于敏感数据，不要同步网盘或提交进仓库。

用法：
  python scripts/feed_memory.py [--date YYYY-MM-DD] [--since YYYY-MM-DD] [--name 公众号名] [--json]
  python scripts/feed_memory.py --watch --interval 30
  python scripts/feed_memory.py --no-store --out /tmp/feed.json
"""
from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wt
import datetime
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

from _cli import emit, fail

KEY_SOURCE = b'"sourceUsername":"gh_'
KEY_DETAIL = b'"detailInfo":{'
KEY_MSGLIST = b'"MsgList":{"Msg":['
READABLE_PROTECT = 0x101  # PAGE_NOACCESS | PAGE_GUARD
STORE_VERSION = 1
DIRTY_CHARS = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]')
GAP_RE = re.compile(rb'^\s*,\s*(?:"showName"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*)?\s*$')
RE_APPMSG_ID = re.compile(rb'"AppMsgId"\s*:\s*"?(\d+)"?')
RE_DATETIME = re.compile(rb'"DateTime"\s*:\s*"?(\d+)"?')
RE_SHOWNAME = re.compile(rb'"showName"\s*:\s*"((?:[^"\\]|\\.)*)"')
RE_TOTALCNT = re.compile(rb'"totalCnt"\s*:\s*"?(\d+)"?')
RE_SORTTIME = re.compile(rb'"sortSeqTime"\s*:\s*"?(\d+)"?')
RE_UNIQUEID = re.compile(rb'"uniqueId"\s*:\s*"((?:[^"\\]|\\.)*)"')
RE_MID = re.compile(r'[?&]mid=(\d+)')
RE_BIZ = re.compile(r'[?&]__biz=([^&]+)')

if hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass


# ====== 进程 / 只读内存 ======

def _kernel32():
    if sys.platform != 'win32':
        return None
    if not hasattr(_kernel32, '_k'):
        k = ctypes.WinDLL('kernel32', use_last_error=True)
        k.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
        k.OpenProcess.restype = wt.HANDLE
        k.ReadProcessMemory.argtypes = [wt.HANDLE, wt.LPCVOID, wt.LPVOID,
                                        ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
        k.ReadProcessMemory.restype = wt.BOOL
        k.VirtualQueryEx.argtypes = [wt.HANDLE, wt.LPCVOID, ctypes.c_void_p, ctypes.c_size_t]
        k.VirtualQueryEx.restype = ctypes.c_size_t
        k.CloseHandle.argtypes = [wt.HANDLE]
        _kernel32._k = k
    return _kernel32._k


class _MBI(ctypes.Structure):
    _fields_ = [('BaseAddress', ctypes.c_void_p), ('AllocationBase', ctypes.c_void_p),
                ('AllocationProtect', wt.DWORD), ('PartitionId', wt.WORD),
                ('RegionSize', ctypes.c_size_t), ('State', wt.DWORD),
                ('Protect', wt.DWORD), ('Type', wt.DWORD)]


def main_weixin_pids(max_large=4):
    """主进程 PID 列表（按工作集挑大进程）；非 Windows 返回 []。

    不用 tasklist/PowerShell 作为唯一手段：在「进程视图隔离」环境里它们看不到
    Weixin.exe（docs/VERSION_METHODS.md M-02/M-04）；复用 nt_decrypt 的
    EnumProcesses + 逐 PID 兜底（M-03）。
    """
    if sys.platform != 'win32':
        return []
    try:
        from nt_decrypt import _find_weixin_pids_win32, _process_working_set
        pids = _find_weixin_pids_win32()
        if pids:
            ws = {p: _process_working_set(p) for p in pids}
            ranked = sorted(pids, key=lambda p: ws.get(p, 0), reverse=True)
            top = ws.get(ranked[0], 0)
            threshold = max(80 * 1024 * 1024, int(top * 0.5))
            picked = [p for p in ranked if ws.get(p, 0) >= threshold][:max(1, max_large)]
            return picked or ranked[:1]
    except Exception:
        pass
    # 普通环境兜底：PowerShell 枚举（排除 --type= 子进程）
    try:
        out = subprocess.run(
            ['powershell', '-NoProfile', '-Command',
             "Get-CimInstance Win32_Process -Filter \"Name='Weixin.exe'\" | "
             "ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }"],
            capture_output=True, timeout=30).stdout
        text = out.decode('utf-8', 'replace')
        pids = []
        for line in text.splitlines():
            if '|' not in line:
                continue
            pid_part, cmd = line.split('|', 1)
            if '--type=' in cmd:
                continue
            try:
                pids.append(int(pid_part.strip()))
            except ValueError:
                continue
        return pids[:max(1, max_large)]
    except Exception:
        return []


def read_regions(pid, needles=(KEY_SOURCE, KEY_MSGLIST), deadline=120):
    """读取 pid 中包含任一 needle 的可读内存块（只读）。"""
    k = _kernel32()
    if k is None:
        return []
    h = k.OpenProcess(0x0400 | 0x0010, False, int(pid))
    if not h:
        return []
    chunks = []
    addr = 0
    mbi = _MBI()
    started = time.time()
    try:
        while addr < 0x7FFFFFFFFFFF and time.time() - started < deadline:
            if k.VirtualQueryEx(h, ctypes.c_void_p(addr), ctypes.byref(mbi), ctypes.sizeof(mbi)) == 0:
                break
            size = mbi.RegionSize
            if (mbi.State == 0x1000 and not (mbi.Protect & READABLE_PROTECT)
                    and size <= 64 * 1024 * 1024):
                buf = ctypes.create_string_buffer(size)
                got = ctypes.c_size_t()
                if k.ReadProcessMemory(h, ctypes.c_void_p(addr), buf, size, ctypes.byref(got)) and got.value:
                    data = buf.raw[:got.value]
                    if any(needle in data for needle in needles):
                        chunks.append(data)
            addr += size
            if size == 0:
                break
    finally:
        k.CloseHandle(h)
    return chunks


# ====== JSON 结构定位与解析 ======

def _is_escaped(data: bytes, i: int) -> bool:
    n = 0
    j = i - 1
    while j >= 0 and data[j] == 0x5C:
        n += 1
        j -= 1
    return n % 2 == 1


def _object_start_before(data: bytes, pos: int, limit: int = 60000) -> int:
    depth = 0
    in_str = False
    i = pos - 1
    steps = 0
    while i >= 0 and steps < limit:
        c = data[i]
        if c == 0x22 and not _is_escaped(data, i):
            in_str = not in_str
        elif not in_str:
            if c == 0x7D:
                depth += 1
            elif c == 0x7B:
                if depth == 0:
                    return i
                depth -= 1
        i -= 1
        steps += 1
    return -1


def _object_end_from(data: bytes, start: int, limit: int = 3_000_000) -> int:
    depth = 0
    in_str = False
    i = start
    n = len(data)
    while i < n and i - start < limit:
        c = data[i]
        if c == 0x22 and not _is_escaped(data, i):
            in_str = not in_str
        elif not in_str:
            if c == 0x7B:
                depth += 1
            elif c == 0x7D:
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    return -1


def _json_string(raw: bytes) -> str:
    try:
        return json.loads(('"' + raw.decode('utf-8', 'replace') + '"'))
    except Exception:
        return raw.decode('utf-8', 'replace')


def _clean_text(text: str, limit: int = 300) -> str:
    if not text:
        return ''
    text = DIRTY_CHARS.sub('', str(text))
    text = re.sub(r'\s+', ' ', text).strip()
    if len(text) > limit:
        text = text[:limit] + '…'
    return text


def _last_int(rx, data: bytes):
    ms = list(rx.finditer(data))
    if not ms:
        return None
    try:
        return int(ms[-1].group(1))
    except Exception:
        return None


def _last_text(rx, data: bytes):
    ms = list(rx.finditer(data))
    if not ms:
        return None
    return _json_string(ms[-1].group(1))


def _canonical_url(url: str) -> str:
    """同一篇文章的 URL 可能有 http/https、sn 参数等差异；有 __biz+mid 时用它。"""
    if not url:
        return ''
    b = RE_BIZ.search(url)
    m = RE_MID.search(url)
    if b and m:
        idx = re.search(r'[?&]idx=([^&]+)', url)
        return '%s|%s|%s' % (b.group(1), m.group(1), idx.group(1) if idx else '')
    return url


def _url_ident(url: str):
    b = RE_BIZ.search(url or '')
    m = RE_MID.search(url or '')
    return (b.group(1), m.group(1)) if b and m else (None, None)


def _article_score(o) -> tuple:
    return (not o.get('mismatched', False), bool(o.get('sort_ts')), not o.get('boundary_lost', False),
            bool(o.get('url')), bool(o.get('title')), bool(o.get('account')), bool(o.get('digest')))


def _parse_push_at(data: bytes, hit_start: int, hit_end: int):
    """以一处 `"sourceUsername":"gh_` 为锚，解析所属推送。"""
    pre = data[max(0, hit_start - 60000):hit_start]
    di = pre.rfind(KEY_DETAIL)
    if di < 0:
        return None
    body = pre[di + len(KEY_DETAIL) - 1:].decode('utf-8', 'replace')
    try:
        detail, used = json.JSONDecoder(strict=False).raw_decode(body)
    except Exception:
        return None
    if not isinstance(detail, dict):
        return None
    gap = body[used:].encode('utf-8')
    gm = GAP_RE.match(gap)
    if not gm:
        return None
    gh = 'gh_' + data[hit_end:hit_end + 24].split(b'"')[0].decode('ascii', 'replace')
    head = pre[max(0, di - 600):di]
    appmsg_id = _last_int(RE_APPMSG_ID, head)
    date_ts = _last_int(RE_DATETIME, head)
    show_name = _json_string(gm.group(1)) if gm.group(1) else None
    url = detail.get('ContentUrl') or detail.get('contentUrl') or ''
    if not isinstance(url, str):
        url = ''
    title = detail.get('Title') or detail.get('ori_content') or ''
    digest = detail.get('Digest') or detail.get('digest') or ''
    out = {
        'username': gh,
        'account': show_name or gh,
        'title': _clean_text(str(title)),
        'url': url,
        'digest': _clean_text(str(digest), 160),
        'appmsg_id': appmsg_id,
        'item_index': detail.get('ItemIndex'),
        'date_ts': None,
        'sort_ts': None,
        'unique_id': None,
        'total_cnt': None,
        'boundary_lost': False,
        'mismatched': False,
    }
    # 推送级字段只在对象边界内取，避免把隔壁推送的时间/篇数拼过来。
    obj_start = _object_start_before(data, hit_start)
    obj_end = _object_end_from(data, obj_start) if obj_start >= 0 else -1
    if obj_end < 0:
        out['boundary_lost'] = True
        post = data[hit_end:min(len(data), hit_end + 3000)]
        near_pre = data[max(0, hit_start - 200):hit_start]
    else:
        post = data[hit_end:min(obj_end + 1, hit_end + 6000)]
        near_pre = data[max(0, obj_start):hit_start]
    if not out['account'] or out['account'] == gh:
        sn = _last_text(RE_SHOWNAME, near_pre) or _last_text(RE_SHOWNAME, post)
        if sn:
            out['account'] = _clean_text(sn, 80)
    sort_raw = _last_int(RE_SORTTIME, post)
    dt_raw = _last_int(RE_DATETIME, post)
    out['sort_ts'] = sort_raw
    out['date_ts'] = date_ts or dt_raw
    out['unique_id'] = _last_text(RE_UNIQUEID, post)
    out['total_cnt'] = _last_int(RE_TOTALCNT, post)
    mid = RE_MID.search(url)
    if mid:
        mid_val = mid.group(1)
        uid_mid = ''
        um = re.search(r'@(\d+)$', out['unique_id'] or '')
        if um:
            uid_mid = um.group(1)
        auth = (appmsg_id is not None and str(appmsg_id) == mid_val) or (uid_mid == mid_val)
        if appmsg_id is None:
            out['appmsg_id'] = int(mid_val)
        elif not auth:
            out['mismatched'] = True
            out['sort_ts'] = None
            out['total_cnt'] = None
            out['unique_id'] = None
            out['boundary_lost'] = True
    return out


def parse_push_objects(data: bytes):
    """解析一段内存里的全部推送对象（按公众号+文章号去重，保留更完整的一份）。"""
    hits = list(re.finditer(re.escape(KEY_SOURCE), data))
    items = {}
    for m in hits:
        try:
            o = _parse_push_at(data, m.start(), m.end())
        except Exception:
            continue
        if not o or not o.get('url'):
            continue
        if not o.get('sort_ts') and not o.get('appmsg_id'):
            continue
        if not RE_BIZ.search(o['url']) and 'mp.weixin.qq.com/s?' not in o['url']:
            continue
        key = (o['username'], o.get('appmsg_id') or o.get('sort_ts') or o['url'])
        if key not in items or _article_score(o) > _article_score(items[key]):
            items[key] = o
    return list(items.values())


def parse_history_objects(data: bytes):
    """解析「公众号历史列表」响应里的多篇推送：{(gh, appmsg_id): [article dict]}。"""
    out = {}
    for m in re.finditer(re.escape(KEY_MSGLIST), data):
        try:
            start = _object_start_before(data, m.start())
            if start < 0:
                continue
            end = _object_end_from(data, start)
            if end < 0:
                continue
            obj = json.loads(data[start:end + 1].decode('utf-8', 'replace'))
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue
        account_info = obj.get('AccountInfo') or {}
        gh = account_info.get('UserName') if isinstance(account_info, dict) else None
        msg_list = obj.get('MsgList')
        msgs = msg_list.get('Msg') if isinstance(msg_list, dict) else None
        if not isinstance(msgs, list):
            continue
        for msg in msgs:
            app = msg.get('AppMsg') if isinstance(msg, dict) else None
            if not isinstance(app, dict):
                continue
            base = app.get('BaseInfo') or {}
            amid = base.get('AppMsgId') if isinstance(base, dict) else None
            details = app.get('DetailInfo') or []
            if not amid or not isinstance(details, list):
                continue
            arts = []
            for d in details:
                if not isinstance(d, dict) or not d.get('ContentUrl'):
                    continue
                arts.append({
                    'title': _clean_text(str(d.get('Title') or '')),
                    'url': str(d.get('ContentUrl') or ''),
                    'digest': _clean_text(str(d.get('Digest') or ''), 160),
                    'item_index': d.get('ItemIndex'),
                })
            if arts and isinstance(gh, str) and gh.startswith('gh_'):
                out[(gh, str(amid))] = sorted(arts, key=lambda a: a.get('item_index') or 9)
    return out


def _normalize_ts(ts):
    if not ts:
        return None
    try:
        ts = int(ts)
    except Exception:
        return None
    if ts > 10 ** 11:
        ts //= 1000
    return ts


def read_pid(pid, deadline=120):
    """读取一个微信主进程内存，返回文章级记录（已展开历史列表里的多篇）。"""
    chunks = read_regions(pid, (KEY_SOURCE, KEY_MSGLIST), deadline=deadline)
    items = []
    history = {}
    for data in chunks:
        for o in parse_push_objects(data):
            items.append(o)
        for k, v in parse_history_objects(data).items():
            if k not in history or len(v) > len(history[k]):
                history[k] = v
    # 同一文章以 canonical URL 去重（不同内存副本可能标题/时间残缺）
    by_url = {}
    for o in items:
        key = _canonical_url(o['url']) or o['url']
        if key not in by_url or _article_score(o) > _article_score(by_url[key]):
            by_url[key] = o
    rows = []
    for o in by_url.values():
        acct = o.get('account') or o.get('username') or ''
        full = history.get((o.get('username'), str(o.get('appmsg_id')))) if o.get('appmsg_id') else None
        if full and len(full) > 1:
            for idx, art in enumerate(full):
                rows.append(_row_from(o, art, acct))
        else:
            rows.append(_row_from(o, None, acct))
    # 历史列表里可能还有独立推送（同次群发）；按 URL 去重
    dedup = {}
    for r in rows:
        key = _canonical_url(r['url']) or r['url']
        if key not in dedup:
            dedup[key] = r
    return list(dedup.values())


def _row_from(push, detail, account):
    url = (detail or {}).get('url') or push['url']
    title = (detail or {}).get('title') or push.get('title') or ''
    digest = (detail or {}).get('digest') or push.get('digest') or ''
    item_index = (detail or {}).get('item_index') if detail else push.get('item_index')
    ts = _normalize_ts(push.get('sort_ts') or push.get('date_ts'))
    return {
        'username': push.get('username') or '',
        'account': account or push.get('username') or '',
        'title': _clean_text(title),
        'url': url,
        'digest': _clean_text(digest, 160),
        'item_index': item_index,
        'date_ts': ts,
        'appmsg_id': push.get('appmsg_id'),
        'total_cnt': push.get('total_cnt'),
    }


# ====== 本地留存（合并） ======

def default_store_path() -> Path:
    env = os.environ.get('WEFLOW_FEED_MEMORY_STORE', '').strip()
    if env:
        return Path(env)
    return Path.home() / '.weflow-cli' / 'feed-memory.json'


def _store_key(row) -> str:
    return (row.get('username') or '') + '|' + (_canonical_url(row.get('url') or '') or row.get('url') or '')


def _richer(new, old):
    rank = lambda r: (bool(r.get('title')), bool(r.get('account')), bool(r.get('digest')),
                      bool(r.get('date_ts')), int(r.get('total_cnt') or 0))
    return new if rank(new) >= rank(old) else old


def load_store(path=None) -> dict:
    p = Path(path) if path else default_store_path()
    try:
        data = json.loads(p.read_text(encoding='utf-8'))
        if isinstance(data, dict) and isinstance(data.get('articles'), dict):
            return data
    except Exception:
        pass
    return {'version': STORE_VERSION, 'updatedAt': None, 'articles': {}}


def _write_private_json(path: Path, payload: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.tmp')
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    fd = os.open(str(tmp), flags, 0o600)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=1)
            fh.write('\n')
    except Exception:
        try:
            os.unlink(tmp)
        except Exception:
            pass
        raise
    os.replace(str(tmp), str(path))
    try:
        os.chmod(path, 0o600)
    except Exception:
        pass


def merge_store(rows, path=None, now=None) -> dict:
    """把本次读到的文章并入本地留存，返回更新后的 store；写入失败只告警。"""
    store = load_store(path)
    stamp = time.strftime('%Y-%m-%dT%H:%M:%S%z', time.localtime(now)) if now is None else time.strftime('%Y-%m-%dT%H:%M:%S%z', time.localtime(now))
    for row in rows:
        if not row.get('url'):
            continue
        key = _store_key(row)
        old = store['articles'].get(key)
        entry = dict(row)
        if old:
            merged = _richer(entry, old)
            merged['first_seen'] = min(merged.get('first_seen') or stamp, old.get('first_seen') or stamp)
            merged['last_seen'] = stamp
            store['articles'][key] = merged
        else:
            entry['first_seen'] = stamp
            entry['last_seen'] = stamp
            store['articles'][key] = entry
    store['version'] = STORE_VERSION
    store['updatedAt'] = stamp
    try:
        _write_private_json(Path(path) if path else default_store_path(), store)
    except Exception as exc:
        print(f'[WARN] 信息流留存写入失败（本次仍返回内存结果）: {exc}', file=sys.stderr)
    return store


def collect_articles(persist=True, store_path=None, deadline=120, now=None):
    """读取所有微信主进程内存 + 本地留存，返回文章列表与元信息。"""
    rows = []
    pids = main_weixin_pids()
    for pid in pids:
        try:
            rows.extend(read_pid(pid, deadline=deadline))
        except Exception as exc:
            print(f'[WARN] 读取 PID {pid} 信息流内存失败: {exc}', file=sys.stderr)
    # 本次内部先去重
    dedup = {}
    for r in rows:
        k = _canonical_url(r.get('url') or '') or (r.get('url') or '')
        if k and k not in dedup:
            dedup[k] = r
    rows = list(dedup.values())
    if persist:
        store = merge_store(rows, path=store_path, now=now)
        all_rows = list(store['articles'].values())
        memory_keys = {_store_key(r) for r in rows}
        out = []
        for r in all_rows:
            q = dict(r)
            q['source'] = 'memory+store' if _store_key(r) in memory_keys else 'store'
            out.append(q)
    else:
        out = []
        store = {'articles': {}}
        for r in rows:
            q = dict(r)
            q['source'] = 'memory'
            out.append(q)
    return out, {'pids': pids, 'memory_count': len(rows), 'stored_count': len(store['articles']),
                 'persisted': bool(persist)}


def filter_articles(rows, date_str=None, since=None, name=None, tz=None):
    """按本地日期/起始日期/公众号名过滤。"""
    tz = tz or datetime.datetime.now().astimezone().tzinfo
    if date_str:
        out = []
        for r in rows:
            ts = _normalize_ts(r.get('date_ts'))
            if ts and datetime.datetime.fromtimestamp(ts, tz=tz).strftime('%Y-%m-%d') == date_str:
                out.append(r)
        rows = out
    elif since:
        try:
            start = datetime.datetime.strptime(since, '%Y-%m-%d').replace(tzinfo=tz)
            start_ts = int(start.timestamp())
            rows = [r for r in rows if (_normalize_ts(r.get('date_ts')) or 0) >= start_ts]
        except Exception:
            pass
    if name:
        rows = [r for r in rows if name in (r.get('account') or '')]
    return sorted(rows, key=lambda r: (_normalize_ts(r.get('date_ts')) or 0), reverse=True)


# ====== CLI ======

def main(argv=None):
    ap = argparse.ArgumentParser(description='Windows 微信 4.2+ 订阅号信息流内存读取（只读）')
    ap.add_argument('--date', help='只保留本地日期 YYYY-MM-DD')
    ap.add_argument('--since', help='只保留该日期及之后（YYYY-MM-DD）')
    ap.add_argument('--name', help='公众号名包含该串（部分匹配）')
    ap.add_argument('--json', action='store_true', help='输出 {success, articles, ...} JSON')
    ap.add_argument('--out', help='把推送到 JSON 文件（0600；默认只打印）')
    ap.add_argument('--no-store', action='store_true', help='不读取/写入本地留存（仅本次内存）')
    ap.add_argument('--store-path', help='留存路径（默认 ~/.weflow-cli/feed-memory.json）')
    ap.add_argument('--watch', action='store_true', help='持续读取并合并留存（滚动订阅号时积累；Ctrl+C 退出）')
    ap.add_argument('--interval', type=int, default=30, help='--watch 的间隔秒数（默认 30）')
    ap.add_argument('--deadline', type=int, default=120, help='单个进程扫描超时秒数（默认 120）')
    args = ap.parse_args(argv)

    def once():
        rows, meta = collect_articles(persist=not args.no_store, store_path=args.store_path,
                                      deadline=max(5, args.deadline))
        rows = filter_articles(rows, date_str=args.date, since=args.since, name=args.name)
        return rows, meta

    if args.watch:
        import time as _time
        seen = set()
        try:
            while True:
                rows, meta = once()
                new = [r for r in rows if (_canonical_url(r.get('url') or '') or r.get('url')) not in seen]
                for r in new:
                    seen.add(_canonical_url(r.get('url') or '') or r.get('url') or '')
                print(f'[watch] memory={meta["memory_count"]} stored={meta["stored_count"]} '
                      f'selected={len(rows)} new={len(new)}', flush=True)
                _time.sleep(max(5, args.interval))
        except KeyboardInterrupt:
            print('已停止 watch。', file=sys.stderr)
            return 0
    try:
        rows, meta = once()
    except Exception as exc:
        if args.json:
            return fail(str(exc), 'FEED_MEMORY_FAILED')
        print(f'✗ 信息流读取失败: {exc}', file=sys.stderr)
        return 1
    if args.out:
        try:
            _write_private_json(Path(args.out), {'version': 1, 'articles': rows})
        except Exception as exc:
            print(f'[WARN] 输出文件写入失败: {exc}', file=sys.stderr)
    if args.json:
        emit({'success': True, 'total': len(rows), 'articles': rows,
              'pids': meta['pids'], 'memoryCount': meta['memory_count'],
              'storedCount': meta['stored_count'], 'persisted': meta['persisted']})
        return 0
    if not rows:
        print('没有读到订阅号推送（微信主进程未运行/没有同步到内存，或留存为空）。')
        return 0
    print(f'共 {len(rows)} 篇（本次内存 {meta["memory_count"]} · 留存 {meta["stored_count"]}）')
    for r in rows[:50]:
        ts = _normalize_ts(r.get('date_ts'))
        when = time.strftime('%Y-%m-%d %H:%M', time.localtime(ts)) if ts else '时间未知'
        print(f'{when} | {r.get("account") or "(未知公众号)"} | {r.get("title") or "(无标题)"}')
        print(f'    {r.get("url")}')
    if len(rows) > 50:
        print(f'... 还有 {len(rows) - 50} 篇（用 --json 查看全部）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
