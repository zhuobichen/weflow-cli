"""本地补充索引（FTS5）的合成回归（P1-3）。

用假 nt_common / nt_decrypt 模块 + 内存 SQLite 分片（不碰真实微信库）验证：
- CJK bigram/unigram + ASCII 前缀的 token 与查询表达式；
- 全量建立后 status/query（标题/文件名/纯媒体/单字/ASCII 前缀）；
- 按分片签名增量更新（只重扫变了的 shard，不重复旧行）；
- 打开失败的分片进入 skippedShards，旧行保留，status 报 stale；
- clear 删除索引；旧版本索引要求重建；CLI --status/--clear 的 JSON 信封。
"""
from __future__ import annotations

import importlib.util
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('msg_index', SCRIPTS / 'msg_index.py')
mi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mi)


class FakeModules:
    """可控的 nt_common / nt_decrypt 替身。"""

    def __init__(self, state, shard_paths, failures=None):
        self.state = state
        self.shard_paths = shard_paths
        self.failures = failures or []
        self.connects = 0

    def __enter__(self):
        fake_common = types.ModuleType('nt_common')
        fake_common.decode_content = lambda raw: raw if isinstance(raw, str) else (raw or b'').decode('utf-8', 'replace')
        fake_common.discover_message_shards = lambda db: list(self.shard_paths)
        fake_common.derive_database_key = lambda db, k, s: ('0' * 64, '0000')

        fake_nd = types.ModuleType('nt_decrypt')
        connections = {}

        def connect(db, key, salt):
            self.connects += 1
            conn = sqlite3.connect(':memory:')
            conn.execute('CREATE TABLE Msg_t (local_id INTEGER, create_time INTEGER, '
                         'message_content TEXT, compress_content TEXT)')
            paths = [p for p in self.shard_paths if not any(p.endswith(f['name']) for f in self.failures)]
            for path in paths:
                for row in self.state.get(os.path.basename(path), []):
                    conn.execute('INSERT INTO Msg_t VALUES (?,?,?,?)', row)
            connections[path] = conn
            return conn

        def detailed(db, key, salt):
            self.connects += 1
            pairs = []
            for path in self.shard_paths:
                if any(path.endswith(f['name']) for f in self.failures):
                    continue
                conn = sqlite3.connect(':memory:')
                conn.execute('CREATE TABLE Msg_t (local_id INTEGER, create_time INTEGER, '
                             'message_content TEXT, compress_content TEXT)')
                for row in self.state.get(os.path.basename(path), []):
                    conn.execute('INSERT INTO Msg_t VALUES (?,?,?,?)', row)
                pairs.append((path, conn))
            return pairs, list(self.failures)

        fake_nd.connect_message_shards_detailed = detailed
        fake_nd.connect_message_shards = lambda db, key, salt: [c for _p, c in detailed(db, key, salt)[0]]
        fake_nd.get_sessions = lambda conns: {'sessions': []}
        fake_nd.load_contact_names = lambda *a, **kw: {}
        self._stack = patch.dict(sys.modules, {'nt_common': fake_common, 'nt_decrypt': fake_nd})
        self._stack.start()
        return self

    def __exit__(self, *exc):
        self._stack.stop()
        return False


def row(local_id, create_time, content):
    return (local_id, create_time, content, None)


class TokenTests(unittest.TestCase):
    def test_cjk_bigram_and_unigram(self):
        toks = mi.tokenize('文件夹 report.pdf')
        self.assertIn('文件', toks)
        self.assertIn('件夹', toks)
        self.assertIn('report', toks)
        self.assertIn('pdf', toks)
        self.assertIn(mi.FTS_SEP, toks)
        self.assertIn('夹', toks)

    def test_query_exprs(self):
        self.assertIn('"文件"', mi._term_expr('文件'))
        self.assertIn('"文件 件夹"', mi._term_expr('文件夹'))
        self.assertEqual(mi._term_expr('会'), '(会)')
        self.assertIn('report*', mi._term_expr('report'))
        self.assertEqual(mi._term_expr('   '), '')
        joined_or = mi.match_expr(['会议', '招聘'], False)
        joined_and = mi.match_expr(['会议', '招聘'], True)
        self.assertIn(' OR ', joined_or)
        self.assertIn(' AND ', joined_and)


class IndexTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.db = self.dir / 'message_0.db'
        self.db.write_bytes(b'dummy')
        self.shard1 = self.dir / 'message_1.db'
        self.shard1.write_bytes(b'dummy')
        self.idx_dir = self.dir / 'idx'
        self.old_env = os.environ.get('WEFLOW_INDEX_DIR')
        os.environ['WEFLOW_INDEX_DIR'] = str(self.idx_dir)
        self.config = {'ntDbPath': str(self.db)}
        self.state = {
            'message_0.db': [
                row(1, 100, '晚上七点开会'),
                row(2, 200, '<msg><appmsg><title>行测-试卷.pdf</title><type>6</type></appmsg></msg>'),
                row(3, 300, '<msg><img src="x"/></msg>'),
            ],
            'message_1.db': [
                row(1, 400, '部署上线计划 报告'),
                row(2, 500, 'report due for pdf'),
            ],
        }
        self.paths = [str(self.db), str(self.shard1)]

    def tearDown(self):
        if self.old_env is None:
            os.environ.pop('WEFLOW_INDEX_DIR', None)
        else:
            os.environ['WEFLOW_INDEX_DIR'] = self.old_env
        self.tmp.cleanup()

    def test_full_build_status_and_queries(self):
        with FakeModules(self.state, self.paths):
            result = mi.build(self.config)
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['mode'], 'full')
            self.assertEqual(result['rows'], 5)
            self.assertEqual(result['withText'], 4)
            self.assertEqual(result['mediaOnly'], 1)
            st = mi.status(self.config)
            self.assertTrue(st['built'])
            self.assertFalse(st['stale'])
            self.assertEqual(st['rows'], 5)
            self.assertEqual(st['mode'], 'fts5')
            self.assertEqual(st['skippedShards'], [])

            def texts(terms, all_words=False, sort_by='time'):
                return [r['text'] for r in mi.query(self.config, terms, all_words=all_words, sort_by=sort_by)]

            self.assertIn('晚上七点开会', texts(['开会']))
            self.assertIn('行测-试卷.pdf', texts(['试卷']))
            self.assertIn('图片', texts(['图片']), '纯媒体消息按类型可检索')
            self.assertIn('晚上七点开会', texts(['会']), '单字走 unigram')
            self.assertIn('report due for pdf', texts(['report']), 'ASCII 前缀匹配')
            self.assertIn('晚上七点开会', texts(['部署', '开会']), 'OR 合并')
            self.assertIn('部署上线计划 报告', texts(['部署', '报告'], all_words=True))
            # 纯媒体行 has_text=0；索引里 FTS5 表存在
            conn = sqlite3.connect(mi.index_path())
            try:
                names = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view')")}
                self.assertIn('messages_fts', names)
                self.assertEqual(conn.execute('SELECT count(*) FROM messages WHERE has_text=0').fetchone()[0], 1)
            finally:
                conn.close()

    def test_incremental_only_rescans_changed_shard(self):
        with FakeModules(self.state, self.paths):
            self.assertTrue(mi.build(self.config)['ok'])
            # 未变化 → 跳过
            again = mi.build(self.config)
            self.assertTrue(again.get('skipped'))
            # 修改 shard0：加一行并改 mtime；shard1 不变
            self.state['message_0.db'].append(row(4, 600, '新消息 incremental'))
            os.utime(self.db, None)
            os.utime(self.db, (os.stat(self.db).st_atime, os.stat(self.db).st_mtime + 5))
            result = mi.build(self.config)
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['mode'], 'incremental')
            self.assertEqual(result['updatedShards'], 1)
            self.assertEqual(result['rows'], 6)
            hits = mi.query(self.config, ['incremental'])
            self.assertEqual(len(hits), 1)
            self.assertEqual(hits[0]['text'], '新消息 incremental')
            old = mi.query(self.config, ['开会'])
            self.assertEqual(len(old), 1)
            self.assertFalse(mi.status(self.config)['stale'])

    def test_skipped_shard_keeps_old_rows_and_reports_stale(self):
        with FakeModules(self.state, self.paths):
            self.assertTrue(mi.build(self.config)['ok'])
        failing = FakeModules(self.state, self.paths, failures=[{'name': 'message_1.db', 'reason': 'KEY_REJECTED'}])
        with failing:
            self.state['message_0.db'].append(row(4, 600, '新消息 after failure'))
            os.utime(self.db, (os.stat(self.db).st_atime, os.stat(self.db).st_mtime + 5))
            result = mi.build(self.config)
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['updatedShards'], 1)
            self.assertEqual([x['name'] for x in result['skippedShards']], ['message_1.db'])
            st = mi.status(self.config)
            # 该分片之前已索引且文件签名未变：旧行仍与服务端文件一致，不算 stale；但要报告 skipped 并让 build 重试
            self.assertFalse(st['stale'])
            self.assertEqual([x['name'] for x in st['skippedShards']], ['message_1.db'])
            self.assertEqual(len(mi.query(self.config, ['报告'])), 1)
            self.assertEqual(len(mi.query(self.config, ['after'])), 1)

    def test_never_indexed_shard_makes_index_stale(self):
        failing = FakeModules(self.state, self.paths, failures=[{'name': 'message_1.db', 'reason': 'KEY_REJECTED'}])
        with failing:
            result = mi.build(self.config)
            self.assertTrue(result['ok'], result)
            self.assertEqual([x['name'] for x in result['skippedShards']], ['message_1.db'])
            st = mi.status(self.config)
            self.assertTrue(st['stale'], '从未索引过的分片缺失 → 索引不完整')
            self.assertEqual(mi.query(self.config, ['报告']), [], 'stale 时查询不返回半份索引')
            # 下一次 build 必须重试失败的分片，而不是因为 built 就 skipped
            again = mi.build(self.config)
            self.assertFalse(again.get('skipped'))
            self.assertEqual([x['name'] for x in again['skippedShards']], ['message_1.db'])

    def test_removed_shard_is_pruned_and_stale_clears(self):
        with FakeModules(self.state, self.paths):
            first = mi.build(self.config)
            self.assertTrue(first['ok'], first)
            self.assertEqual(first['rows'], 5)
        # 删除 message_1.db：当前分片只剩 message_0.db
        os.remove(self.shard1)
        self.paths = [str(self.db)]
        with FakeModules(self.state, self.paths):
            st0 = mi.status(self.config)
            self.assertTrue(st0['stale'], '索引里还留着已删除分片的记录 → stale')
            result = mi.build(self.config)
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['mode'], 'incremental')
            self.assertEqual(result['prunedShards'], ['message_1.db'])
            self.assertEqual(result['rows'], 3)
            st = mi.status(self.config)
            self.assertFalse(st['stale'], '清理孤儿分片后应恢复非 stale')
            self.assertEqual(st['shards'], 1)
            self.assertEqual(mi.query(self.config, ['报告']), [])
            self.assertEqual(len(mi.query(self.config, ['开会'])), 1)
            conn = sqlite3.connect(mi.index_path())
            try:
                self.assertEqual(conn.execute("SELECT count(*) FROM messages WHERE shard='message_1.db'").fetchone()[0], 0)
                self.assertEqual(conn.execute("SELECT count(*) FROM shards WHERE shard='message_1.db'").fetchone()[0], 0)
                self.assertEqual(conn.execute('SELECT count(*) FROM messages_fts').fetchone()[0], 3)
            finally:
                conn.close()

    def test_clear_and_old_version_needs_rebuild(self):
        with FakeModules(self.state, self.paths):
            self.assertTrue(mi.build(self.config)['ok'])
            conn = sqlite3.connect(mi.index_path())
            conn.execute("UPDATE meta SET v='1' WHERE k='version'")
            conn.commit()
            conn.close()
            st = mi.status(self.config)
            self.assertFalse(st['built'])
            self.assertTrue(st.get('needsRebuild'))
            self.assertTrue(st.get('stale'))
            cleared = mi.clear(self.config)
            self.assertTrue(cleared['removed'])
            self.assertFalse(mi.status(self.config)['built'])
            self.assertFalse(mi.clear(self.config)['removed'])

    def test_script_cli_status_and_clear_json(self):
        env = {**os.environ, 'WEFLOW_INDEX_DIR': str(self.idx_dir)}
        run = subprocess.run([sys.executable, str(SCRIPTS / 'search_index.py'), '--status', '--json'],
                             capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)
        self.assertEqual(run.returncode, 0, run.stderr)
        data = json.loads(run.stdout.strip().splitlines()[-1])
        self.assertTrue(data['success'])
        self.assertEqual(data['action'], 'index.status')
        self.assertFalse(data['built'])
        run = subprocess.run([sys.executable, str(SCRIPTS / 'search_index.py'), '--clear', '--json'],
                             capture_output=True, text=True, encoding='utf-8', errors='replace', env=env)
        self.assertEqual(run.returncode, 0, run.stderr)
        data = json.loads(run.stdout.strip().splitlines()[-1])
        self.assertEqual(data['action'], 'index.clear')
        self.assertFalse(data['removed'])


if __name__ == '__main__':
    unittest.main()
