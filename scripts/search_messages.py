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

from _cli import emit, fail, ok  # noqa: E402  （方向 4：统一信封）
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _utils import load_config  # noqa: E402
import visibility as visibility_mod
import route_cards as rc  # noqa: E402

MAX_TEXT_CHARS = 1500


def _terms(query: str) -> list[str]:
    """空格分隔，去重去空。空查询直接报错，避免把整库当结果返回。"""
    out, seen = [], set()
    for part in query.replace('\u3000', ' ').split():
        t = part.strip()
        if t and t not in seen:
            seen.add(t)
            out.append(t)
    return out


def _parse_talkers(values, env_value: str | None = None) -> list[str]:
    """会话限定词：命令行给的优先，其次环境变量；每个值再按逗号拆。去重保序。"""
    raw = list(values or [])
    if not raw and env_value:
        raw = [env_value]
    out, seen = [], set()
    for part in raw:
        for piece in str(part).split(','):
            t = piece.strip()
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


COVERAGE_CACHE = os.path.join(os.path.expanduser('~'), '.weflow-cli', '.search-coverage.json')


def coverage(config, conn, tables) -> dict:
    """微信自带 FTS 覆盖了多少条消息。

    它**不索引纯媒体消息**（图片/语音/视频/文件的内容不在 acontent 里），所以
    "检索全部聊天记录"这种说法是失实的。这里把已索引行数与分片实际行数都数出来，
    结果缓存到 `~/.weflow-cli/`，键是 message_0.db 的 mtime+大小——微信写入后自动重算。
    """
    import json
    indexed = 0
    cur = conn.cursor()
    for t in tables:
        try:
            indexed += cur.execute('SELECT count(*) FROM "%s"' % t).fetchone()[0]
        except Exception:
            continue

    db = config.get('ntDbPath', '')
    key_token = ''
    try:
        st = os.stat(db)
        key_token = '%d-%d' % (int(st.st_mtime), st.st_size)
    except OSError:
        pass

    cached = None
    try:
        if key_token and os.path.isfile(COVERAGE_CACHE):
            data = json.loads(open(COVERAGE_CACHE, encoding='utf-8').read())
            if data.get('token') == key_token:
                cached = data.get('total')
    except Exception:
        cached = None

    total = cached
    shards = None
    try:
        import nt_common
        import nt_decrypt as nd
        k, s = nt_common.derive_database_key(db, '', '')
        if k:
            pairs, failures = nd.connect_message_shards_detailed(db, k, s)
            shards = {'scanned': len(pairs) + len(failures),
                      'opened': len(pairs), 'failed': len(failures)}
            if not total:
                total = 0
                for _path, c in pairs:
                    for (t,) in c.execute(
                            "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg%'").fetchall():
                        try:
                            total += c.execute('SELECT count(*) FROM "%s"' % t).fetchone()[0]
                        except Exception:
                            pass
                # 有分片打不开时 total 只是可读分片的行数，**不写缓存**：否则下一次
                # 会把「只数了可读部分」当成全库总数，索引覆盖率跟着虚高。
                if not failures:
                    try:
                        os.makedirs(os.path.dirname(COVERAGE_CACHE), exist_ok=True)
                        with open(COVERAGE_CACHE, 'w', encoding='utf-8') as fh:
                            json.dump({'token': key_token, 'total': total, 'indexed': indexed}, fh)
                    except OSError:
                        pass
    except Exception:
        shards = None
        if not cached:
            total = None

    ratio = round(100.0 * indexed / total, 1) if total else None
    return {
        'indexed': indexed,
        'total': total,
        'percent': ratio,
        'note': '微信自带全文索引不收录纯媒体消息（图片/语音/视频/文件内容），'
                '所以纯 FTS 模式下覆盖的是文本类消息',
        'sampledAt': 'indexed 与 total 是不同时刻数的，可能出现 indexed 略大于 total',
        # **分开报**：索引覆盖率（多少消息行有索引文本）不是分片覆盖率（分片能不能读）。
        'shards': shards,
    }


def _shard_caveat(shards) -> str:
    """分片覆盖单独一句，不与索引覆盖率混写。"""
    if not isinstance(shards, dict) or not shards.get('scanned'):
        return '分片覆盖未知（没有拿到分片读取报告）；索引覆盖率不等于分片覆盖率。'
    scanned = int(shards.get('scanned') or 0)
    opened = int(shards.get('opened') or 0)
    failed = int(shards.get('failed') or 0)
    if failed:
        return ('分片覆盖 %d/%d 可读（%d 个分片不可读）；索引覆盖率不等于分片覆盖率——'
                '未读分片没有计入，未命中不能证明不存在。' % (opened, scanned, failed))
    return ('分片覆盖 %d/%d 可读；索引覆盖率与分片覆盖率是两回事——'
            '分片可读不代表每条消息都被索引。' % (opened, scanned))


def _search_hint(payload, *, limit, tty, detail_requested=False):
    """用于可交互的文本模式。只读已知状态，不把查询词、正文或路径拼进命令。"""
    if tty is not True or payload.get('success') is not True:
        return None
    hits = payload.get('hits')
    if not isinstance(hits, list):
        return None
    cov = payload.get('coverage') or {}
    shards = cov.get('shards') or {}
    index = cov.get('index') or {}
    if isinstance(shards.get('failed'), int) and shards['failed'] > 0:
        return '部分分片未读到。可检查本机读取状态  weflow-cli check --deep --json'
    if not hits:
        if index.get('stale') or index.get('skippedShards'):
            return '补充索引过期或有分片跳过。先检查索引状态  weflow-cli index status'
        if index.get('built') is False:
            return '补充索引未启用。如需查找文件或图片，先查看  weflow-cli index status'
        if payload.get('allWords') and len(payload.get('query') or []) > 1:
            return '当前要求所有词都命中。可去掉 --all，改成匹配任一关键词。'
        if payload.get('since') or payload.get('until'):
            return '先核对原命令的时间范围，再调整 --since 或 --until。'
        return '可换成对话里出现过的短词再搜。'
    if payload.get('truncated'):
        if type(limit) is int and 0 < limit < 100:
            return '可能还有更多命中。可把原命令的 --limit 设为 %d。' % min(limit * 2, 100)
        return '可能还有更多命中。可按 --talker 或时间范围缩小查询。'
    if detail_requested:
        return '要查看已请求的详细字段，在原命令上加 --json。'
    if len(hits) == 1:
        return '如需核对更长的原文，在原命令上加 --with-text --json（每条最多 1500 字）。'
    return None


def _coverage_caveat(cov: dict) -> str:
    """把 coverage 说成一句人话，包括"没拿到"这一档。

    零命中不等于"这件事没发生"：这套索引只覆盖带文本的消息（纯媒体不在其中），
    而且 percent 是**全库索引**的比例，不是本次查询的召回率。无论有没有命中，
    输出里都要带这句；拿不到覆盖数据时明说"覆盖未知"。
    **永远不写"已完整检索"**——percent 到 100% 也只说明消息行都有索引文本。
    分片覆盖（能不能读）另起一句：索引 100% 也不能替分片失败背书。
    """
    cov = cov or {}
    percent = cov.get('percent')
    shard_line = _shard_caveat(cov.get('shards'))
    if percent is None or cov.get('total') is None:
        return '覆盖未知：统计不到全库索引覆盖率，未命中不能证明这件事没有发生。' + shard_line
    note = str(cov.get('note') or '')
    media = '' if '补充索引' in note else '，纯媒体消息（图片/语音/视频/文件）不在其中'
    return ('索引覆盖 %d/%d 条消息（%.1f%%%s）；这是全库索引覆盖率，不是本次查询的召回率，'
            '未命中不能证明这件事没有发生。%s'
            % (cov.get('indexed') or 0, cov['total'], percent, media, shard_line))


def search(conn, terms, since_epoch, until_epoch, limit, all_words=False, sort_by='time',
           visibility_state=None):
    """在各 FTS 分表里按子串查，合并后按时间倒序取前 limit 条。"""
    cur = conn.cursor()
    tables = rc.fts_tables(cur)
    names = rc.session_usernames(cur)
    visible_sids = None
    if visibility_state is not None and visibility_state.get('mode') != 'off':
        visible_sids = {sid for sid, talker in names.items()
                        if visibility_mod.is_visible(talker, visibility_state)}
        names = {sid: talker for sid, talker in names.items() if sid in visible_sids}
        if not visible_sids:
            return [], tables, 0
    joiner = ' AND ' if all_words else ' OR '
    clause = joiner.join(['acontent LIKE ?'] * len(terms))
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
        if visible_sids is not None:
            # Filter in SQL so hidden sessions do not consume the LIMIT budget.
            sql += ' AND session_id IN (%s)' % ','.join(['?'] * len(visible_sids))
            params.extend(sorted(visible_sids))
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
    if sort_by == 'relevance':
        def _score(row):
            blob = str(row.get('content') or '')
            return (sum(1 for t in terms if t in blob), sum(blob.count(t) for t in terms))
        rows.sort(key=lambda r: (_score(r), r['time']), reverse=True)
    else:
        rows.sort(key=lambda r: r['time'], reverse=True)
    return rows, tables, scanned


def shard_lookup(config, talker: str, local_id: int, create_time: int = 0) -> dict | None:
    """按需打开消息分片，取那一条的**原始内容**（已解码）。

    为什么不用 `get_messages`：合并转发在它那里只会得到「[聊天记录] 群聊的聊天记录」，
    `rawContent` 是空的——条目读不出来。所以这里直接读分片表的
    `message_content` / `compress_content`，再过 `decode_content`（str 原样、zstd 解压）。

    定位必须 `local_id` + `create_time` 一起：`local_id` 只在"同一会话的同一张表"里唯一，
    同一会话跨分片会重号。
    """
    import hashlib
    import nt_common
    import nt_decrypt as nd

    db_path = config.get('ntDbPath', '')
    if not db_path or not os.path.isfile(db_path):
        return None
    table = 'Msg_' + hashlib.md5(talker.encode()).hexdigest()
    key, salt = nt_common.derive_database_key(db_path, '', '')
    if not key:
        return None
    try:
        conns = nd.connect_message_shards(db_path, key, salt)
    except Exception:
        return None
    for conn in conns:
        try:
            row = conn.execute(
                'SELECT message_content, compress_content, local_type FROM "%s" '
                'WHERE local_id = ? AND (? = 0 OR create_time = ?)' % table,
                (local_id, create_time, create_time)).fetchone()
        except Exception:
            continue
        if row:
            text = nt_common.decode_content(row[0] or row[1] or '')
            return {'parsed': text, 'raw': text, 'localType': row[2]}
    return None


def _tag_text(block: str, *tags: str) -> str:
    """按顺序试几个标签名，返回第一个非空的文本（微信用 datatitle/datadesc）。"""
    for tag in tags:
        m = re.search(r'<%s[^>]*>(.*?)</%s>' % (tag, tag), block, re.S)
        if m:
            text = _clean(m.group(1))
            if text:
                return text
    return ''


# 安全护栏（不是语义上限）：正常转发一律展开到底，只有畸形/循环结构才停，
# 且停下来时必须留下标记——静默丢数据是这条最不能接受的失败方式。
# 安全护栏（不是语义上限）：正常转发一律展开到底，只有畸形/循环结构才停，
# 且停下来时必须留下标记——静默丢数据是这条最不能接受的失败方式。
MAX_FORWARD_DEPTH_SAFETY = 12
MAX_FORWARD_NODES = 2000


def _blocks(text: str, tag: str):
    """按配对标签切出**顶层**块的内部内容。

    正则 `<tag>.*?</tag>` 非贪婪会在第一个闭标签处停下；嵌套转发里内层先闭合，
    于是外层被截断、嵌套看起来"不存在"（第一版就是这么错的）。这里数层级。
    """
    open_re = re.compile(r'<%s\b[^>]*>' % tag)
    close = '</%s>' % tag
    pos = 0
    while True:
        m = open_re.search(text, pos)
        if not m:
            return
        depth = 1
        i = m.end()
        while depth and i < len(text):
            nxt_open = open_re.search(text, i)
            nxt_close = text.find(close, i)
            if nxt_close < 0:
                return
            if nxt_open and nxt_open.start() < nxt_close:
                depth += 1
                i = nxt_open.end()
            else:
                depth -= 1
                i = nxt_close + len(close)
                if depth == 0:
                    yield text[m.end():nxt_close]
        pos = i


def parse_forward(raw: str, depth: int = 0, state: dict | None = None) -> list[dict]:
    """合并转发：完整递归展开，任何截断都在条目上标出来。

    真实结构（微信 4.x，appmsg type=19）：
      <recorditem><recordinfo><datalist count="3">
        <dataitem datatype="1"><datadesc>正文</datadesc><sourcename>…</sourcename>
          <sourcetime>…</sourcetime>
    整段是**转义**过的（`&lt;recordinfo&gt;`），条目里用 `datadesc` 而不是 `desc`。
    嵌套转发时 dataitem 里还会再套一层 recorditem。

    护栏只防两类异常：深度超过 12 层、总条目超过 2000。触发时条目带
    `truncated` 与原因，调用方可以按需再取，不会让读者以为"就这么多"。
    """
    state = state if state is not None else {'nodes': 0, 'truncated': None}
    if not raw:
        return []
    if depth > MAX_FORWARD_DEPTH_SAFETY:
        state['truncated'] = state['truncated'] or 'depth'
        return []
    text = html.unescape(str(raw)) if '&lt;' in str(raw) else str(raw)
    record = next(iter(_blocks(text, 'recorditem')), None)
    if record is None:
        return []
    items = []
    for item in _blocks(record, 'dataitem'):
        if state['nodes'] >= MAX_FORWARD_NODES:
            state['truncated'] = state['truncated'] or 'nodes'
            break
        state['nodes'] += 1
        entry = {
            'title': _tag_text(item, 'datatitle', 'title')[:200],
            'desc': _tag_text(item, 'datadesc', 'desc', 'description')[:200],
            'source': _tag_text(item, 'sourcename')[:60],
            'time': _tag_text(item, 'sourcetime')[:40],
        }
        nested = parse_forward(item, depth + 1, state) if '<recorditem>' in html.unescape(item) else []
        if nested:
            entry['items'] = nested
        if state['truncated'] and depth == 0:
            entry['truncated'] = state['truncated']
        if entry['title'] or entry['desc'] or nested:
            items.append(entry)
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
    """合并转发：给出条目、来源与时间；任何截断都标出来（条目数或嵌套深度）。"""
    text = str(parsed or '')
    is_forward = ('合并转发' in text or '&lt;recorditem&gt;' in str(raw or '')
                  or '<recorditem>' in html.unescape(str(raw or '')))
    if not is_forward:
        return None
    items = parse_forward(raw, 0)
    truncated = None
    if len(items) > 30:
        truncated = 'items'
    else:
        for it in items:
            if isinstance(it, dict) and it.get('truncated'):
                truncated = it['truncated']
                break
    return {
        'items': items[:30],
        'count': len(items),
        'preview': text[:200],
        'truncated': truncated,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--query', default='', help='关键词，空格分隔为 OR')
    ap.add_argument('--since', default='', help='起点：2026-01-01 或 30d/12h/2w')
    ap.add_argument('--until', default='', help='终点（含当天）：2026-01-01')
    ap.add_argument('--talker', action='append',
                    default=[t for t in (os.environ.get('WEFLOW_TALKER') or '').split(',') if t],
                    help='只在这些会话里找（显示名或 wxid 的子串）；也可用环境变量 WEFLOW_TALKER')
    ap.add_argument('--scope', default='all', choices=['all', 'chatroom', 'private', 'official'])
    ap.add_argument('--all', action='store_true',
                    help='所有关键词都要命中（默认任一命中即可）')
    ap.add_argument('--sort', default='time', choices=['time', 'relevance'],
                    help='排序：time=按时间倒序（默认）；relevance=按命中词数/次数')
    ap.add_argument('--limit', type=int, default=20)
    ap.add_argument('--with-text', action='store_true', help='返回正文（默认只给片段）')
    ap.add_argument('--with-media', action='store_true', help='额外打开分片判断媒体类型')
    ap.add_argument('--expand-forward', action='store_true', help='把合并转发展成条目（递归上限 2 层）')
    ap.add_argument('--build-index', action='store_true',
                    help='建立/重建本地补充索引（覆盖微信 FTS 漏掉的纯媒体与文件消息）')
    ap.add_argument('--index-status', action='store_true', help='只看补充索引状态')
    ap.add_argument('--force', action='store_true', help='与 --build-index 一起用：强制重建')
    ap.add_argument('--json', action='store_true', help='机器可读输出')
    args = ap.parse_args()

    terms = _terms(args.query)
    if not terms and not (args.build_index or args.index_status):
        emit({'success': False, 'error': 'query 为空', 'code': 'MISSING_QUERY'})
        return 2

    config = load_config()
    vis_state = visibility_mod.load_state(config)

    import msg_index
    if args.index_status:
        info = msg_index.status(config)
        if args.json:
            ok(index=info)
        else:
            print(msg_index.describe(config))
        return 0

    if args.build_index:
        if args.json:
            # `--json` 时 stdout 必须是**一份** JSON；进度/提示走 stderr（与 search_index.py 同口径）。
            print('正在建立补充索引（首次会扫全部分片，之后按消息库变更自动重建）…', file=sys.stderr, flush=True)
            progress = lambda m: print(m, file=sys.stderr, flush=True)
        else:
            print('正在建立补充索引（首次会扫全部分片，之后按消息库变更自动重建）…')
            progress = lambda m: print(m, flush=True)
        built = msg_index.build(config, progress=progress, force=args.force)
        if args.json:
            emit({'success': bool(built.get('ok')), **built})
        elif built.get('ok'):
            if built.get('skipped'):
                print('索引已是最新：%s 条' % built.get('rows'))
            else:
                print('索引建立完成：%s 条（含文本 %s / 纯媒体 %s），用时 %s 秒'
                      % (built['rows'], built['withText'], built['mediaOnly'], built['seconds']))
            print('  位置: %s' % built.get('path', ''))
        else:
            print('建立失败：%s' % built.get('error'))
        return 0 if built.get('ok') else 1

    try:
        conn, fts_path = rc._open_fts(config)
    except SystemExit as e:
        fail(str(e), 'SEARCH_FAILED')
        return 1

    since = _since_to_epoch(args.since or None)
    until = _until_to_epoch(args.until or None)
    talkers_wanted = _parse_talkers(args.talker, os.environ.get('WEFLOW_TALKER'))
    limit = max(1, min(args.limit, 100))

    t0 = time.time()
    rows, tables, scanned = search(conn, terms, since, until, limit,
                                     all_words=args.all, sort_by=args.sort,
                                     visibility_state=vis_state)
    cov = coverage(config, conn, tables)

    # 补充索引（FTS5）：微信 FTS 不索引纯媒体/文件，这里把漏掉的补回来并去重；
    # 即使索引未启用/过期，coverage.index 也如实报告状态，别让调用方以为它在生效。
    idx_status = msg_index.status(config)
    idx_active = bool(idx_status.get('built') and not idx_status.get('stale'))
    allowed_talkers = None
    if vis_state.get('mode') != 'off':
        # Canonical talkers from the FTS session map (Name2Id) plus contact map;
        # do not rely on the contact DB alone (it may be missing/undecryptable).
        canonical = set(rc.display_names(config).keys())
        try:
            canonical |= set(rc.session_usernames(conn.cursor()).values())
        except Exception:
            pass
        allowed_talkers = {talker for talker in canonical
                           if visibility_mod.is_visible(talker, vis_state)}
    idx_rows = msg_index.query(config, terms, since, until, limit, all_words=args.all,
                               sort_by=args.sort, allowed_talkers=allowed_talkers) if idx_active else []
    idx_info = {
        'mode': idx_status.get('mode') or 'fts5',
        'built': bool(idx_status.get('built')),
        'stale': bool(idx_status.get('stale')),
        'rows': idx_status.get('rows'),
        'updatedAt': idx_status.get('updatedAt') or idx_status.get('builtAt') or '',
        'skippedShards': idx_status.get('skippedShards') or [],
    }
    if idx_rows or idx_active:
        seen = {(r['talker'], r['localId'], r['time']) for r in rows}
        for r in idx_rows:
            if (r['talker'], r['localId'], r['time']) in seen:
                continue
            rows.append({'talker': r['talker'], 'time': r['time'], 'localId': r['localId'],
                         'content': r['text'], 'kindHint': r['kind'], 'bm25': r.get('bm25', 0)})
        if args.sort == 'relevance':
            def _merged_score(row):
                blob = str(row.get('content') or '')
                return (sum(1 for t in terms if t in blob), sum(blob.count(t) for t in terms),
                        -float(row.get('bm25') or 0))
            rows.sort(key=lambda r: (_merged_score(r), r['time']), reverse=True)
        else:
            rows.sort(key=lambda r: r['time'], reverse=True)
        if idx_active:
            cov = dict(cov, indexed=idx_status.get('rows') or cov.get('indexed'),
                       percent=100.0 if idx_status.get('rows') else cov.get('percent'),
                       note='已启用补充索引（FTS5）：文本来自微信 FTS，纯媒体/文件来自本地索引')
    cov = dict(cov, index=idx_info)
    names = rc.display_names(config)

    hits = []
    for row in rows:
        talker = row['talker']
        if not talker:
            continue
        if vis_state.get('mode') != 'off' and not visibility_mod.is_visible(talker, vis_state):
            continue
        kind = rc.classify(talker)
        if args.scope != 'all':
            want = {'chatroom': '群聊', 'private': '单聊', 'official': '公众号'}[args.scope]
            if kind != want:
                continue
        # --talker：先按显示名/备注，再按 wxid 匹配子串；命中任一即可
        if talkers_wanted:
            name = names.get(talker) or ''
            if not any(w in name or w in talker for w in talkers_wanted):
                continue
        snippet = _clean(row['content'])[:160]
        hit = {
            'talker': talker,
            'displayName': names.get(talker) or talker,
            'kind': kind,
            'time': row['time'],
            'localId': row['localId'],
            'snippet': snippet,
            'kindHint': row.get('kindHint') or '',
            # 索引召回的纯媒体没有 XML 可查，按存档的类型直接给 media
            'media': ({'kind': row['kindHint']} if row.get('kindHint') in
                      ('图片', '视频', '语音', '文件', '链接', '聊天记录') else None),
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
        'allWords': bool(args.all),
        'sort': args.sort,
        'talkers': talkers_wanted,
        'scannedTables': len(tables),
        'coverage': cov,
        'scannedRows': scanned,
        'elapsedMs': int((time.time() - t0) * 1000),
        'hits': hits,
        'truncated': len(hits) >= limit,
    }

    if args.json:
        emit(payload)
        return 0

    import os as _os
    hint = _search_hint(
        payload, limit=limit, tty=_os.environ.get('WEFLOW_INTERNAL_HINT_TTY') == '1',
        detail_requested=bool(args.with_text or args.with_media or args.expand_forward))
    if not hits:
        print('本次范围内未命中字面关键词。')
        # 零命中不等于"没发生过"：零命中时更要带上覆盖率，否则会被读成"确实没有"。
        print(_coverage_caveat(cov))
        if hint:
            print('下一步  ' + hint)
        return 0
    print('命中 %d 条（扫描 %d 表 / %d 行 / %d ms）' % (
        len(hits), len(tables), scanned, payload['elapsedMs']))
    print(_coverage_caveat(cov))
    for h in hits:
        ts = time.strftime('%Y-%m-%d %H:%M', time.localtime(h['time'])) if h['time'] else '?'
        print('  %s  %-12s  %s' % (ts, h['displayName'][:12], h['snippet'][:60]))
    if hint:
        print('下一步  ' + hint)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
