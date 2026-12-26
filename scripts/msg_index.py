"""本地补充索引（FTS5）：覆盖微信自带 FTS 漏掉的消息（纯媒体、文件、引用、转发等）。

为什么需要它：微信的 `message_fts.db` 只索引**文本类**内容，实测覆盖 74,580/100,763 = 74%，
剩下 26% 主要是图片/语音/视频/文件——用户按文件名找一条文件消息时，靠 FTS 永远找不到。

索引存在 `~/.weflow-cli/search-index.db`（本机、明文 SQLite，权限 0600；`WEFLOW_INDEX_DIR` 可改目录）。
它不替代微信的 FTS，只是补齐：检索时两边命中合并、按 (talker, local_id, create_time) 去重。

设计（2026-12-22，P1-3）：
- **SQLite FTS5 + 自定义 CJK token**：文本被切成 ASCII 词 + 中文 bigram（单字查询走 unigram 段），
  查询用 FTS5 的 MATCH/BM25，不再对全表 `LIKE '%词%'`。
- **增量**：每个分片按 `basename` 记录签名（文件 mtime+size + 同名 `-wal` 的 mtime+size）；只重扫签名
  变了的分片，删掉该分片旧行再写入新行。第一次/版本升级/`--force` 走临时库全量重建后原子替换。
- **失败的打开分片不静默**：`connect_message_shards_detailed` 给出 `KEY_REJECTED/OPEN_FAILED`，记进
  meta 的 `skipped_shards`，`status()` 如实报告；缺失的分片使 `stale=True`（下次 build 会重试）。
- 只存"可检索文本"（正文/标题/文件名），不存原图、不存二进制；建索引仍是显式动作。
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import time

INDEX_VERSION = 2
FTS_SEP = 'zzsepzz'

_CJK_RUN = re.compile(r'[\u3400-\u9fff\uf900-\ufaff]+')
_TOKEN_RUN = re.compile(r'[A-Za-z0-9_]+|[\u3400-\u9fff\uf900-\ufaff]+')
_CJK_CHAR = re.compile(r'[\u3400-\u9fff\uf900-\ufaff]')
_ASCII_WORD = re.compile(r'[a-z0-9_]+')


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


def tokenize(text: str) -> list[str]:
    """检索 token 序列：ASCII 词（小写）+ 中文 bigram；末尾隔一个分隔 token 再追加中文 unigram。

    bigram 连续排列，所以多字中文词可以用 FTS5 短语匹配；单字词走 unigram 段。
    """
    text = str(text or '')
    tokens: list[str] = []
    unigrams: list[str] = []
    for match in _TOKEN_RUN.finditer(text):
        run = match.group(0)
        if _CJK_RUN.fullmatch(run):
            if len(run) == 1:
                tokens.append(run)
            else:
                tokens.extend(run[i:i + 2] for i in range(len(run) - 1))
            unigrams.extend(run)
        else:
            tokens.append(run.lower())
    if unigrams:
        tokens = tokens + [FTS_SEP] + unigrams
    return tokens


def tokens_text(text: str) -> str:
    return ' '.join(tokenize(text))


def _term_expr(term: str) -> str:
    """一个查询词 → FTS5 表达式；返回 '' 表示没有可检索的 token（调用方回退 LIKE）。"""
    term = str(term or '').strip()
    if not term:
        return ''
    toks = tokenize(term)
    if not toks:
        return ''
    if FTS_SEP in toks:
        sep = toks.index(FTS_SEP)
        main = toks[:sep]
        unigrams = toks[sep + 1:]
    else:
        main, unigrams = toks, []
    if len(term) == 1 and _CJK_CHAR.fullmatch(term):
        return '(%s)' % term
    if not main:
        return ''
    if len(main) == 1 and _ASCII_WORD.fullmatch(main[0]):
        # ASCII 词做前缀匹配（report* 能匹配 report/reports），与旧的子串检索更接近
        return '(%s*)' % main[0]
    if all(_CJK_CHAR.fullmatch(ch) for ch in term) or len(main) > 1:
        return '("%s")' % ' '.join(main)
    return '(%s)' % main[0]


def match_expr(terms, all_words: bool = False) -> str:
    exprs = []
    for term in terms or []:
        expr = _term_expr(str(term))
        if expr:
            exprs.append(expr)
    if not exprs:
        return ''
    return (' AND ' if all_words else ' OR ').join(exprs)


def _shard_signature(path: str) -> str:
    def one(p: str) -> str:
        try:
            st = os.stat(p)
            return '%d-%d' % (int(st.st_mtime), st.st_size)
        except OSError:
            return ''

    base = one(path)
    wal = one(path + '-wal')
    return base + ('|' + wal if wal else '')


def _discover_signatures(db: str) -> dict | None:
    try:
        import nt_common
        paths = nt_common.discover_message_shards(db)
        return {os.path.basename(p): _shard_signature(p) for p in paths}
    except Exception:
        return None


def _token(config) -> str:
    db = config.get('ntDbPath', '')
    try:
        st = os.stat(db)
        return '%d-%d' % (int(st.st_mtime), st.st_size)
    except OSError:
        return ''


def _set_meta(conn, key: str, value) -> None:
    conn.execute('INSERT INTO meta (k, v) VALUES (?, ?) '
                 'ON CONFLICT(k) DO UPDATE SET v=excluded.v', (key, str(value)))


def _create_schema(conn) -> None:
    conn.execute('CREATE TABLE messages ('
                 'id INTEGER PRIMARY KEY AUTOINCREMENT, shard TEXT, talker TEXT, local_id INTEGER, '
                 'create_time INTEGER, kind TEXT, text TEXT, has_text INTEGER)')
    conn.execute('CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT)')
    conn.execute('CREATE TABLE shards (shard TEXT PRIMARY KEY, signature TEXT, rows INTEGER, '
                 'indexed INTEGER, updated_at TEXT)')
    conn.execute('CREATE INDEX idx_time ON messages(create_time)')
    conn.execute('CREATE INDEX idx_msg_key ON messages(shard, local_id, create_time)')
    conn.execute("CREATE VIRTUAL TABLE messages_fts USING fts5(tokens, tokenize='unicode61')")


def _version_of(path: str) -> str:
    try:
        conn = sqlite3.connect(path)
        try:
            row = conn.execute("SELECT v FROM meta WHERE k='version'").fetchone()
            return str(row[0]) if row else ''
        finally:
            conn.close()
    except Exception:
        return ''


def _fts_available() -> bool:
    try:
        conn = sqlite3.connect(':memory:')
        try:
            conn.execute("CREATE VIRTUAL TABLE t USING fts5(x)")
            return True
        finally:
            conn.close()
    except Exception:
        return False


def status(config) -> dict:
    path = index_path()
    if not os.path.isfile(path):
        return {'built': False, 'path': path, 'mode': 'fts5'}
    try:
        conn = sqlite3.connect(path)
        try:
            cur = conn.cursor()
            meta = dict(cur.execute('SELECT k, v FROM meta').fetchall())
            version = meta.get('version', '')
            if version != str(INDEX_VERSION):
                return {
                    'built': False, 'path': path, 'mode': 'fts5', 'needsRebuild': True,
                    'oldVersion': version, 'stale': True,
                }
            rows = cur.execute('SELECT count(*) FROM messages').fetchone()[0]
            indexed_shards = {r[0]: r[1] for r in cur.execute('SELECT shard, signature FROM shards').fetchall()}
        finally:
            conn.close()
        current = _discover_signatures(config.get('ntDbPath', ''))
        if current is None:
            stale = meta.get('token', '') != _token(config)
        else:
            stale = current != indexed_shards
        skipped = []
        try:
            skipped = json.loads(meta.get('skipped_shards', '[]') or '[]')
        except Exception:
            skipped = []
        return {
            'built': True,
            'path': path,
            'mode': 'fts5',
            'rows': rows,
            'builtAt': meta.get('built_at', ''),
            'updatedAt': meta.get('updated_at', meta.get('built_at', '')),
            'stale': stale,
            'version': version,
            'shards': len(indexed_shards),
            'skippedShards': skipped,
        }
    except Exception as exc:
        return {'built': False, 'path': path, 'mode': 'fts5', 'error': str(exc)[:120]}


def clear(config=None) -> dict:
    path = index_path()
    removed = False
    for candidate in (path, path + '-wal', path + '-shm', path + '.tmp'):
        try:
            if os.path.exists(candidate):
                os.remove(candidate)
                removed = True
        except OSError:
            pass
    return {'ok': True, 'removed': removed, 'path': path}


def _table_to_talker(config, nd, conns) -> dict:
    import hashlib
    table_to_talker = {}
    try:
        sessions = nd.get_sessions(conns)
        usernames = [x.get('username') for x in (sessions.get('sessions') or []) if x.get('username')]
        usernames += list(nd.load_contact_names(config.get('contactDbPath') or '', '', '').keys())
        for u in set(usernames):
            table_to_talker['Msg_' + hashlib.md5(u.encode()).hexdigest()] = u
    except Exception:
        return {}
    return table_to_talker


# 批量写入大小：逐行 execute 时两条 INSERT/行（messages + FTS）在 10 万行上会产生 20 万次
# Python→SQLite 调用；FTS 全量重建 11–14s 里写入约占 33%。攒批后 executemany 显著减少调用。
_SCAN_BATCH = 500


def _scan_shard(shard, table_to_talker, out, shard_name, stats, progress=None, next_id=1) -> int:
    """扫描一个分片并批量写入；显式分配 messages.id，FTS rowid 与之一一对应。

    返回下一个可用 rowid。显式 id 让 messages 与 FTS 可以在同一个批次里 executemany，
    不再需要逐行 `cur.lastrowid`；调用方从 sqlite_sequence / MAX(id) 之后开始分配，
    增量重建不会撞已有行。
    """
    tables = [r[0] for r in shard.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg%'").fetchall()]
    msg_batch: list[tuple] = []
    fts_batch: list[tuple] = []

    def flush() -> None:
        if not msg_batch:
            return
        out.executemany(
            'INSERT INTO messages (id, shard, talker, local_id, create_time, kind, text, has_text) '
            'VALUES (?,?,?,?,?,?,?,?)', msg_batch)
        out.executemany('INSERT INTO messages_fts(rowid, tokens) VALUES (?, ?)', fts_batch)
        msg_batch.clear()
        fts_batch.clear()

    for table in tables:
        try:
            rows = shard.execute(
                'SELECT local_id, create_time, message_content, compress_content FROM "%s"' % table).fetchall()
        except Exception:
            continue
        talker = table_to_talker.get(table, table)
        for local_id, create_time, content, compressed in rows:
            stats['total'] += 1
            text, kind = extract_text(content if content else compressed)
            if text:
                lookup, has_text = text, 1
                stats['indexed'] += 1
            else:
                lookup, has_text = kind, 0
                stats['blank'] += 1
            row_id = next_id
            next_id += 1
            msg_batch.append((row_id, shard_name, talker, int(local_id or 0),
                              int(create_time or 0), kind, lookup, has_text))
            fts_batch.append((row_id, tokens_text(lookup)))
            if len(msg_batch) >= _SCAN_BATCH:
                flush()
                if progress and stats['total'] % 5000 < _SCAN_BATCH:
                    progress('  已扫描 %d 条…' % stats['total'])
    flush()
    return next_id


def build(config, progress=None, force: bool = False) -> dict:
    """建立/增量更新索引。返回统计；调用方负责告诉用户耗时。"""
    import nt_common
    import nt_decrypt as nd

    db = config.get('ntDbPath', '')
    if not db or not os.path.isfile(db):
        return {'ok': False, 'error': '找不到消息数据库（先运行 init）'}
    path = index_path()
    status_now = status(config)
    if (not force and status_now.get('built') and not status_now.get('stale')
            and not status_now.get('skippedShards')):
        return {
            'ok': True, 'skipped': True, 'mode': 'fts5', 'rows': status_now.get('rows'),
            'builtAt': status_now.get('builtAt'), 'updatedAt': status_now.get('updatedAt'),
        }
    if not _fts_available():
        return {'ok': False, 'error': '当前 Python 的 SQLite 不支持 FTS5，无法建立补充索引'}

    key, salt = nt_common.derive_database_key(db, '', '')
    if not key:
        return {'ok': False, 'error': '没有可用的数据库密钥（先运行 init 或 dbkey --scan --save）'}
    pairs, failures = nd.connect_message_shards_detailed(db, key, salt)
    if not pairs:
        return {'ok': False, 'error': '消息分片一个都打不开', 'skippedShards': failures}
    table_to_talker = _table_to_talker(config, nd, [c for _p, c in pairs])

    fresh = force or not os.path.isfile(path) or _version_of(path) != str(INDEX_VERSION)
    target = (path + '.tmp') if fresh else path
    if fresh and os.path.exists(path + '.tmp'):
        try:
            os.remove(path + '.tmp')
        except OSError:
            pass
    try:
        out = sqlite3.connect(target)
    except sqlite3.OperationalError as exc:
        return {'ok': False, 'error': '无法在 %s 写索引（%s）——把 WEFLOW_INDEX_DIR 指到一个可写目录，'
                                      '或检查该目录权限' % (os.path.dirname(path), exc)}
    stats = {'total': 0, 'indexed': 0, 'blank': 0}
    updated_shards = 0
    pruned_shards: list[str] = []
    skipped = list(failures or [])
    started = time.time()
    now_text = time.strftime('%Y-%m-%d %H:%M:%S')
    try:
        if fresh:
            _create_schema(out)
            existing: dict[str, str] = {}
        else:
            existing = {r[0]: r[1] for r in out.execute('SELECT shard, signature FROM shards').fetchall()}
        # 增量路径会先删旧分片行；新行 id 必须从 sqlite_sequence / MAX(id) 之后继续，
        # 避免与仍保留的其他分片撞 id（显式 id 批量写入的前提）。
        try:
            seq_row = out.execute("SELECT seq FROM sqlite_sequence WHERE name='messages'").fetchone()
        except Exception:
            seq_row = None
        try:
            max_row = out.execute('SELECT COALESCE(MAX(id), 0) FROM messages').fetchone()
        except Exception:
            max_row = None
        next_id = max(int(seq_row[0] or 0) if seq_row else 0,
                      int(max_row[0] or 0) if max_row else 0) + 1
        for shard_path, shard_conn in pairs:
            name = os.path.basename(shard_path)
            signature = _shard_signature(shard_path)
            if not fresh and not force and existing.get(name) == signature:
                continue
            if not fresh:
                old_ids = [r[0] for r in out.execute(
                    'SELECT id FROM messages WHERE shard=?', (name,)).fetchall()]
                if old_ids:
                    out.executemany('DELETE FROM messages_fts WHERE rowid=?', [(i,) for i in old_ids])
                    out.execute('DELETE FROM messages WHERE shard=?', (name,))
            before_total = stats['total']
            next_id = _scan_shard(shard_conn, table_to_talker, out, name, stats, progress,
                                  next_id=next_id)
            shard_rows = stats['total'] - before_total
            out.execute(
                'INSERT INTO shards (shard, signature, rows, indexed, updated_at) VALUES (?,?,?,?,?) '
                'ON CONFLICT(shard) DO UPDATE SET signature=excluded.signature, rows=excluded.rows, '
                'indexed=excluded.indexed, updated_at=excluded.updated_at',
                (name, signature, shard_rows, stats['indexed'], now_text))
            existing[name] = signature
            updated_shards += 1
        # 增量：索引里有、这次打开的 pairs 里没有的 shard（被删除/改名）要清掉，否则孤儿行会让
        # status 永远 stale、query 一直拒绝半份索引。
        if not fresh:
            opened = {os.path.basename(p) for p, _c in pairs}
            # 打不开的分片（skipped）不删旧行也不 prune；只有真的消失（既没打开也不在 failures）才清
            keep = opened | {str(f.get('name') or '') for f in (failures or [])}
            gone = [r[0] for r in out.execute('SELECT shard FROM shards').fetchall() if r[0] not in keep]
            for shard_name in gone:
                old_ids = [r[0] for r in out.execute('SELECT id FROM messages WHERE shard=?', (shard_name,)).fetchall()]
                if old_ids:
                    out.executemany('DELETE FROM messages_fts WHERE rowid=?', [(i,) for i in old_ids])
                out.execute('DELETE FROM messages WHERE shard=?', (shard_name,))
                out.execute('DELETE FROM shards WHERE shard=?', (shard_name,))
                pruned_shards.append(shard_name)
        current = _discover_signatures(db) or {}
        _set_meta(out, 'version', INDEX_VERSION)
        if fresh:
            _set_meta(out, 'built_at', now_text)
        _set_meta(out, 'updated_at', now_text)
        _set_meta(out, 'token', _token(config))
        _set_meta(out, 'source_tables', len(pairs))
        _set_meta(out, 'shards_sig', json.dumps(current, ensure_ascii=False, sort_keys=True))
        _set_meta(out, 'skipped_shards', json.dumps(skipped, ensure_ascii=False))
        out.commit()
        rows_total = out.execute('SELECT count(*) FROM messages').fetchone()[0]
        with_total = out.execute('SELECT count(*) FROM messages WHERE has_text=1').fetchone()[0]
    except Exception as exc:
        try:
            out.rollback()
        except Exception:
            pass
        try:
            out.close()
        except Exception:
            pass
        if fresh:
            try:
                os.remove(path + '.tmp')
            except OSError:
                pass
        return {'ok': False, 'error': '建立/更新索引失败: %s' % str(exc)[:160]}
    finally:
        try:
            out.close()
        except Exception:
            pass
        for _p, c in pairs:
            try:
                c.close()
            except Exception:
                pass
    if fresh:
        os.replace(path + '.tmp', path)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return {
        'ok': True,
        'mode': 'full' if fresh else 'incremental',
        'rows': rows_total,
        'withText': with_total,
        'mediaOnly': rows_total - with_total,
        'scanned': stats['total'],
        'updatedShards': updated_shards,
        'prunedShards': pruned_shards,
        'skippedShards': skipped,
        'seconds': round(time.time() - started, 1),
        'path': path,
        'builtAt': now_text if fresh else (status_now.get('builtAt') or now_text),
        'updatedAt': now_text,
    }


def query(config, terms, since_epoch=None, until_epoch=None, limit=50, all_words=False,
          sort_by: str = 'time', allowed_talkers=None) -> list[dict]:
    """在补充索引里用 FTS5 查；索引不存在/过期或没有可检索 token 时返回空表（调用方回退）。"""
    st = status(config)
    if not st.get('built') or st.get('stale'):
        return []
    if not terms:
        return []
    if allowed_talkers is not None and len(allowed_talkers) == 0:
        return []
    conn = sqlite3.connect(st['path'])
    try:
        expr = match_expr(terms, all_words)
        if expr:
            sql = ('SELECT m.talker, m.local_id, m.create_time, m.kind, m.text, bm25(messages_fts) '
                   'FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid '
                   'WHERE messages_fts MATCH ?')
            params: list = [expr]
            if since_epoch:
                sql += ' AND m.create_time >= ?'
                params.append(int(since_epoch))
            if until_epoch:
                sql += ' AND m.create_time <= ?'
                params.append(int(until_epoch))
            if allowed_talkers is not None:
                sql += ' AND m.talker IN (%s)' % ','.join(['?'] * len(allowed_talkers))
                params.extend(sorted(allowed_talkers))
            sql += ' ORDER BY ' + ('bm25(messages_fts) ASC' if sort_by == 'relevance' else 'm.create_time DESC')
            sql += ' LIMIT ?'
            params.append(int(limit))
            fetched = conn.execute(sql, params).fetchall()
            return [{'talker': t, 'localId': i, 'time': c, 'kind': k, 'text': x, 'bm25': float(r or 0)}
                    for t, i, c, k, x, r in fetched]
        clause = (' AND ' if all_words else ' OR ').join(['text LIKE ?'] * len(terms))
        sql = 'SELECT talker, local_id, create_time, kind, text FROM messages WHERE (%s)' % clause
        params = ['%' + str(t) + '%' for t in terms]
        if since_epoch:
            sql += ' AND create_time >= ?'
            params.append(int(since_epoch))
        if until_epoch:
            sql += ' AND create_time <= ?'
            params.append(int(until_epoch))
        if allowed_talkers is not None:
            sql += ' AND talker IN (%s)' % ','.join(['?'] * len(allowed_talkers))
            params.extend(sorted(allowed_talkers))
        sql += ' ORDER BY create_time DESC LIMIT ?'
        params.append(int(limit))
        fetched = conn.execute(sql, params).fetchall()
        return [{'talker': t, 'localId': i, 'time': c, 'kind': k, 'text': x} for t, i, c, k, x in fetched]
    except Exception:
        return []
    finally:
        conn.close()


def describe(config) -> str:
    st = status(config)
    if not st.get('built'):
        return '补充索引: 未建立（运行 weflow-cli index build）'
    if st.get('stale'):
        return '补充索引: 已过期/不完整（运行 weflow-cli index build 更新）'
    skipped = st.get('skippedShards') or []
    tail = '，跳过 %d 个分片' % len(skipped) if skipped else ''
    return '补充索引（FTS5）: %s 条（更新于 %s%s）' % (st.get('rows'), st.get('updatedAt'), tail)
