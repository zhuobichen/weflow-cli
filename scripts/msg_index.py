"""本地补充索引：覆盖微信自带 FTS 漏掉的消息（纯媒体、文件、引用、转发等）。

为什么需要它：微信的 `message_fts.db` 只索引**文本类**内容，实测覆盖 74,580/100,763 = 74%，
剩下 26% 主要是图片/语音/视频/文件——用户按文件名找一条文件消息时，靠 FTS 永远找不到。

索引存在 `~/.weflow-cli/search-index.db`（本机、明文 SQLite）。它不替代微信的 FTS，
只是补齐：检索时两边命中合并、按 (talker, local_id, create_time) 去重。

设计取舍：
- **全量重建**而不是增量。判据是 message_0.db 的 mtime+大小；变了就重扫。
  增量要维护每表的游标，而微信会滚动分片、重写表，漏一条就是静默缺失——比慢更糟。
- 只存"可检索文本"（正文/标题/文件名），不存原图、不存二进制。
- 建索引是显式动作（`--build-index`），不在每次检索时偷偷跑。
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import time

INDEX_VERSION = 1


def index_path() -> str:
    base = os.environ.get('WEFLOW_INDEX_DIR') or os.path.join(os.path.expanduser('~'), '.weflow-cli')
    os.makedirs(base, exist_ok=True)
    return os.path.join(base, 'search-index.db')


def _strip(text: str) -> str:
    plain = re.sub(r'<[^>]+>', ' ', str(text or ''))
    plain = re.sub(r'\s+', ' ', plain).strip()
    return plain


def extract_text(raw) -> tuple[str, str]:
    """消息原始内容 → (可检索文本, 类型标签)。

    类型标签用于检索结果里显示"这是什么"（文本/文件/图片/引用/转发）。
    """
    import nt_common
    text = nt_common.decode_content(raw) if raw is not None else ''
    if not text:
        return '', '空'
    kind = '文本'
    lookup = text
    if '<appmsg' in text:
        title = re.search(r'<title>(.*?)</title>', text, re.S)
        des = re.search(r'<des>(.*?)</des>', text, re.S)
        app_type = re.search(r'<type>(\d+)</type>', text)
        t = app_type.group(1) if app_type else ''
        kind = {'6': '文件', '19': '聊天记录', '5': '链接', '57': '引用'}.get(t, '应用消息')
        lookup = ' '.join(x for x in (_strip(title.group(1)) if title else '',
                                      _strip(des.group(1)) if des else '') if x)
        if not lookup:
            lookup = _strip(text)
    elif '<img' in text:
        kind = '图片'
        lookup = ''
    elif '<videomsg' in text:
        kind = '视频'
        lookup = ''
    elif '<voicemsg' in text:
        kind = '语音'
        lookup = ''
    else:
        lookup = _strip(text)
    return lookup[:4000], kind


def _token(config) -> str:
    db = config.get('ntDbPath', '')
    try:
        st = os.stat(db)
        return '%d-%d' % (int(st.st_mtime), st.st_size)
    except OSError:
        return ''


def status(config) -> dict:
    path = index_path()
    if not os.path.isfile(path):
        return {'built': False, 'path': path}
    try:
        conn = sqlite3.connect(path)
        cur = conn.cursor()
        rows = cur.execute('SELECT count(*) FROM messages').fetchone()[0]
        meta = dict(cur.execute('SELECT k, v FROM meta').fetchall())
        conn.close()
        return {
            'built': True,
            'path': path,
            'rows': rows,
            'builtAt': meta.get('built_at', ''),
            'stale': meta.get('token', '') != _token(config),
            'version': meta.get('version', ''),
        }
    except Exception as e:
        return {'built': False, 'path': path, 'error': str(e)[:120]}


def build(config, progress=None, force: bool = False) -> dict:
    """全量重建索引。返回统计；调用方负责告诉用户耗时。"""
    import nt_common
    import nt_decrypt as nd

    db = config.get('ntDbPath', '')
    if not db or not os.path.isfile(db):
        return {'ok': False, 'error': '找不到消息数据库（先运行 init）'}
    token = _token(config)
    path = index_path()
    if not force:
        st = status(config)
        if st.get('built') and not st.get('stale'):
            return {'ok': True, 'skipped': True, 'rows': st.get('rows'), 'builtAt': st.get('builtAt')}

    key, salt = nt_common.derive_database_key(db, '', '')
    if not key:
        return {'ok': False, 'error': '没有可用的数据库密钥（先运行 init 或 dbkey --scan --save）'}
    conns = nd.connect_message_shards(db, key, salt)
    if not conns:
        return {'ok': False, 'error': '消息分片一个都打不开'}

    # 表名是 Msg_<md5(username)>，反查不了；先用会话+联系人列表算出正向映射
    import hashlib
    table_to_talker = {}
    try:
        sessions = nd.get_sessions(conns)
        usernames = [x.get('username') for x in (sessions.get('sessions') or []) if x.get('username')]
        usernames += list(nd.load_contact_names(config.get('contactDbPath') or '', '', '').keys())
        for u in set(usernames):
            table_to_talker['Msg_' + hashlib.md5(u.encode()).hexdigest()] = u
    except Exception:
        table_to_talker = {}

    tmp = path + '.tmp'
    if os.path.exists(tmp):
        os.remove(tmp)
    try:
        out = sqlite3.connect(tmp)
    except sqlite3.OperationalError as e:
        return {'ok': False, 'error': '无法在 %s 写索引（%s）——把 WEFLOW_INDEX_DIR 指到一个可写目录，'
                                       '或检查该目录权限' % (os.path.dirname(path), e)}

    out.execute('CREATE TABLE messages (talker TEXT, local_id INTEGER, create_time INTEGER, '
                'kind TEXT, text TEXT)')
    out.execute('CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)')
    out.execute('CREATE INDEX idx_time ON messages(create_time)')

    total, indexed, blank = 0, 0, 0
    started = time.time()
    try:
        for shard in conns:
            tables = [r[0] for r in shard.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg%'").fetchall()]
            for table in tables:
                try:
                    rows = shard.execute(
                        'SELECT local_id, create_time, message_content, compress_content '
                        'FROM "%s"' % table).fetchall()
                except Exception:
                    continue
                for local_id, create_time, content, compressed in rows:
                    total += 1
                    text, kind = extract_text(content if content else compressed)
                    if text:
                        out.execute('INSERT INTO messages VALUES (?,?,?,?,?)',
                                    (table_to_talker.get(table, table), int(local_id or 0), int(create_time or 0), kind, text))
                        indexed += 1
                    else:
                        # 纯媒体：仍入索引，让"图片/语音"这类词能定位到它
                        out.execute('INSERT INTO messages VALUES (?,?,?,?,?)',
                                    (table_to_talker.get(table, table), int(local_id or 0), int(create_time or 0), kind, kind))
                        blank += 1
                    if progress and total % 5000 == 0:
                        progress('  已扫描 %d 条…' % total)
        out.execute('INSERT INTO meta VALUES (?,?)', ('token', token))
        out.execute('INSERT INTO meta VALUES (?,?)', ('built_at', time.strftime('%Y-%m-%d %H:%M:%S')))
        out.execute('INSERT INTO meta VALUES (?,?)', ('version', str(INDEX_VERSION)))
        out.execute('INSERT INTO meta VALUES (?,?)', ('source_tables', str(len(conns))))
        out.commit()
    finally:
        out.close()
        for c in conns:
            try:
                c.close()
            except Exception:
                pass

    os.replace(tmp, path)
    return {
        'ok': True,
        'rows': indexed + blank,
        'withText': indexed,
        'mediaOnly': blank,
        'scanned': total,
        'seconds': round(time.time() - started, 1),
        'path': path,
    }


def query(config, terms, since_epoch=None, until_epoch=None, limit=50, all_words=False) -> list[dict]:
    """在补充索引里按子串查；索引不存在或过期就返回空表（调用方回退到 FTS）。"""
    st = status(config)
    if not st.get('built') or st.get('stale'):
        return []
    if not terms:
        return []
    conn = sqlite3.connect(st['path'])
    try:
        clause = (' AND ' if all_words else ' OR ').join(['text LIKE ?'] * len(terms))
        sql = ('SELECT talker, local_id, create_time, kind, text FROM messages WHERE (%s)' % clause)
        params = ['%' + t + '%' for t in terms]
        if since_epoch:
            sql += ' AND create_time >= ?'
            params.append(since_epoch)
        if until_epoch:
            sql += ' AND create_time <= ?'
            params.append(until_epoch)
        sql += ' ORDER BY create_time DESC LIMIT ?'
        params.append(limit)
        rows = conn.execute(sql, params).fetchall()
    except Exception:
        return []
    finally:
        conn.close()
    return [{'talker': t, 'localId': i, 'time': c, 'kind': k, 'text': x} for t, i, c, k, x in rows]


def describe(config) -> str:
    st = status(config)
    if not st.get('built'):
        return '补充索引: 未建立（运行 weflow-cli search-messages --build-index）'
    if st.get('stale'):
        return '补充索引: 已过期（消息库变过，运行 --build-index 重建）'
    return '补充索引: %s 条（建于 %s）' % (st.get('rows'), st.get('builtAt'))
