"""按关键词检索聊天记录，返回可定位的证据（会话 / 时间 / 片段）。

和 `search_chats` 的分工：
- `search_chats` 先让判断模型**猜该搜哪些词**，适合"想不起原话"
- 这个脚本是**给定词就扫全库**，不经过模型、不出网，适合"我知道我要找什么"

数据来自微信自带的 `message_fts.db`（**明文** FTS 索引，含 `create_time` /
`session_id` / `message_local_id`），所以不需要解密消息分片；只有当你要求
`--with-media` / `--expand-forward` 时，才按需打开分片取那一条的原始内容。

用法：
  python scripts/search_messages.py --query "部署 上线" --since 30d --json
  python scripts/search_messages.py --query "合同" --scope chatroom --with-text --json
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _utils import load_config  # noqa: E402
import route_cards as rc  # noqa: E402

MAX_TEXT_CHARS = 1500
MAX_FORWARD_DEPTH = 2


def _terms(query: str) -> list[str]:
    """空格分隔，去重去空。空查询直接报错，避免把整库当结果返回。"""
    out, seen = [], set()
    for part in query.replace('\u3000', ' ').split():
        t = part.strip()
        if t and t not in seen:
            seen.add(t)
            out.append(t)
    return out


def _since_to_epoch(value: str | None, now: int | None = None) -> int | None:
    """`2026-01-01` 或相对写法 `30d` / `12h` / `2w`。"""
    if not value:
        return None
    now = now or int(time.time())
    m = re.fullmatch(r'(\d+)([hdw])', value.strip().lower())
    if m:
        n = int(m.group(1))
        unit = {'h': 3600, 'd': 86400, 'w': 604800}[m.group(2)]
        return now - n * unit
    try:
        import datetime
        return int(datetime.datetime.strptime(value.strip(), '%Y-%m-%d').timestamp())
    except ValueError:
        raise SystemExit('时间格式不认识：%s（用 2026-01-01 或 30d/12h/2w）' % value)


def _until_to_epoch(value: str | None) -> int | None:
    """终点含当天，所以按当天 23:59:59 算。"""
    if not value:
        return None
    try:
        import datetime
        base = datetime.datetime.strptime(value.strip(), '%Y-%m-%d')
        return int((base + datetime.timedelta(days=1)).timestamp()) - 1
    except ValueError:
        raise SystemExit('时间格式不认识：%s（用 2026-01-01）' % value)


def _clean(text: str) -> str:
    """去掉 XML 标签，只留可读文字；转义实体还原。"""
    plain = re.sub(r'<[^>]+>', ' ', str(text or ''))
    return re.sub(r'\s+', ' ', html.unescape(plain)).strip()


def search(conn, terms, since_epoch, until_epoch, limit):
    """在各 FTS 分表里按子串查，合并后按时间倒序取前 limit 条。"""
    cur = conn.cursor()
    tables = rc.fts_tables(cur)
    names = rc.session_usernames(cur)
    clause = ' OR '.join(['acontent LIKE ?'] * len(terms))
    params_base = ['%' + t + '%' for t in terms]

    rows, scanned = [], 0
    for table in tables:
        sql = 'SELECT session_id, create_time, message_local_id, acontent FROM "%s" WHERE (%s)' % (table, clause)
        params = list(params_base)
        if since_epoch:
            sql += ' AND create_time >= ?'
            params.append(since_epoch)
        if until_epoch:
            sql += ' AND create_time <= ?'
            params.append(until_epoch)
        try:
            cur.execute(sql + ' ORDER BY create_time DESC LIMIT ?', params + [limit * 8])
            for sid, ts, lid, content in cur.fetchall():
                scanned += 1
                rows.append({
                    'talker': names.get(sid, ''),
                    'time': int(ts or 0),
                    'localId': int(lid or 0),
                    'content': content,
                })
        except Exception:
            continue
    rows.sort(key=lambda r: r['time'], reverse=True)
    return rows, tables, scanned


def shard_lookup(config, talker: str, local_id: int, create_time: int = 0) -> dict | None:
    """按需打开消息分片，取那一条的**已解析**内容。

    不能直接用表里的 `message_content`：非文本消息存的是压缩二进制，读出来是乱码。
    `nt_decrypt.get_messages` 已经做过解压与解析（`parsedContent` 里是「[图片]」「[引用] …」
    这类可读标记），这里复用它，避免再写一份解码。
    """
    import nt_common
    import nt_decrypt as nd

    db_path = config.get('ntDbPath', '')
    if not db_path or not os.path.isfile(db_path):
        return None
    key, salt = nt_common.derive_database_key(db_path, '', '')
    if not key:
        return None
    try:
        conns = nd.connect_message_shards(db_path, key, salt)
        res = nd.get_messages(conns, talker, limit=50,
                              from_time=create_time or None,
                              to_time=create_time or None)
    except Exception:
        return None
    msgs = res.get('messages') if isinstance(res, dict) else res
    for m in msgs or []:
        if m.get('localId') == local_id:
            return {'parsed': str(m.get('parsedContent') or ''),
                    'raw': str(m.get('rawContent') or ''),
                    'localType': m.get('localType')}
    return None


def parse_forward(content: str, depth: int = 0) -> list[dict]:
    """合并转发：`<recorditem>` 里一串 `<dataitem><title>`，可嵌套（有深度上限）。"""
    if depth > MAX_FORWARD_DEPTH:
        return []
    items = []
    for block in re.findall(r'<dataitem>(.*?)</dataitem>', str(content or ''), re.S):
        title = re.search(r'<title>(.*?)</title>', block, re.S)
        desc = re.search(r'<desc>(.*?)</desc>', block, re.S)
        item = {
            'title': _clean(title.group(1))[:200] if title else '',
            'desc': _clean(desc.group(1))[:200] if desc else '',
        }
        nested = parse_forward(block, depth + 1)
        if nested:
            item['items'] = nested
        if item['title'] or item['desc'] or nested:
            items.append(item)
    return items


def media_kind(parsed: str) -> dict | None:
    """从解析后的标记判断类型。只报类型，不回二进制；图片要看请走本地导出。"""
    text = str(parsed or '')
    for marker, kind in (('[图片]', '图片'), ('[视频]', '视频'), ('[语音]', '语音'),
                         ('[文件]', '文件'), ('[链接]', '链接'), ('[位置]', '位置'),
                         ('[动画表情]', '表情')):
        if marker in text:
            return {'kind': kind}
    return None


def forward_preview(parsed: str, raw: str) -> dict | None:
    """合并转发：先给出条目数与预览；完整展开（递归解析 XML）留给下一期。"""
    text = str(parsed or '')
    if '合并转发' not in text and '<recorditem>' not in str(raw or ''):
        return None
    items = parse_forward(raw, 0) if raw else []
    return {'items': items[:20], 'preview': text[:200], 'truncated': len(items) > 20}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--query', required=True, help='关键词，空格分隔为 OR')
    ap.add_argument('--since', default='', help='起点：2026-01-01 或 30d/12h/2w')
    ap.add_argument('--until', default='', help='终点（含当天）：2026-01-01')
    ap.add_argument('--scope', default='all', choices=['all', 'chatroom', 'private', 'official'])
    ap.add_argument('--limit', type=int, default=20)
    ap.add_argument('--with-text', action='store_true', help='返回正文（默认只给片段）')
    ap.add_argument('--with-media', action='store_true', help='额外打开分片判断媒体类型')
    ap.add_argument('--expand-forward', action='store_true', help='把合并转发展成条目（递归上限 2 层）')
    ap.add_argument('--json', action='store_true', help='机器可读输出')
    args = ap.parse_args()

    terms = _terms(args.query)
    if not terms:
        print(json.dumps({'success': False, 'error': 'query 为空'}, ensure_ascii=False))
        return 2

    config = load_config()
    try:
        conn, fts_path = rc._open_fts(config)
    except SystemExit as e:
        print(json.dumps({'success': False, 'error': str(e)}, ensure_ascii=False))
        return 1

    since = _since_to_epoch(args.since or None)
    until = _until_to_epoch(args.until or None)
    limit = max(1, min(args.limit, 100))

    t0 = time.time()
    rows, tables, scanned = search(conn, terms, since, until, limit)
    names = rc.display_names(config)

    hits = []
    for row in rows:
        talker = row['talker']
        if not talker:
            continue
        kind = rc.classify(talker)
        if args.scope != 'all':
            want = {'chatroom': '群聊', 'private': '单聊', 'official': '公众号'}[args.scope]
            if kind != want:
                continue
        snippet = _clean(row['content'])[:160]
        hit = {
            'talker': talker,
            'displayName': names.get(talker) or talker,
            'kind': kind,
            'time': row['time'],
            'localId': row['localId'],
            'snippet': snippet,
        }
        if args.with_text:
            hit['text'] = _clean(row['content'])[:MAX_TEXT_CHARS]
        if args.with_media or args.expand_forward:
            raw = shard_lookup(config, talker, row['localId'], row['time'])
            if raw:
                if args.with_media:
                    hit['media'] = media_kind(raw.get('parsed', ''))
                if args.expand_forward:
                    fwd = forward_preview(raw.get('parsed', ''), raw.get('raw', ''))
                    if fwd:
                        hit['forward'] = fwd
        hits.append(hit)
        if len(hits) >= limit:
            break

    payload = {
        'success': True,
        'query': terms,
        'since': args.since or None,
        'until': args.until or None,
        'scope': args.scope,
        'scannedTables': len(tables),
        'scannedRows': scanned,
        'elapsedMs': int((time.time() - t0) * 1000),
        'hits': hits,
        'truncated': len(hits) >= limit,
    }

    if args.json:
        print(json.dumps(payload, ensure_ascii=False))
        return 0

    if not hits:
        print('没有命中。检索只匹配字面词（同义改写请用 search_chats / search_semantic）。')
        return 0
    print('命中 %d 条（扫描 %d 表 / %d 行 / %d ms）' % (len(hits), len(tables), scanned, payload['elapsedMs']))
    for h in hits:
        ts = time.strftime('%Y-%m-%d %H:%M', time.localtime(h['time'])) if h['time'] else '?'
        print('  %s  %-12s  %s' % (ts, h['displayName'][:12], h['snippet'][:60]))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
