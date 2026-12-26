"""storage.py 磁盘占用盘点的回归测试（全合成目录树，不读真实微信目录）。

判据：dir_size 只 stat 求和；collect 按类别/细分汇总；--top 按会话图片缓存排序。
名字反查（_attach_names）在测试环境拿不到真实库，留 hash——这是设计内的尽力而为。
"""
import hashlib
import importlib.util
import os
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent
SCRIPTS = HERE.parent / 'scripts'
sys.path.insert(0, str(SCRIPTS))

# 测试用临时 HOME，避免 load_config 读到真实配置
_TMP_HOME = tempfile.mkdtemp(prefix='weflow-storage-home-')
os.environ['HOME'] = _TMP_HOME
os.environ['USERPROFILE'] = _TMP_HOME

spec = importlib.util.spec_from_file_location('storage', SCRIPTS / 'storage.py')
st = importlib.util.module_from_spec(spec)
spec.loader.exec_module(st)


def _put(path: pathlib.Path, size: int):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b'x' * size)


class HumanTest(unittest.TestCase):
    def test_units(self):
        self.assertEqual(st.human(512), '512 B')
        self.assertEqual(st.human(1024), '1.0 KB')
        self.assertEqual(st.human(1024 * 1024), '1.0 MB')
        self.assertEqual(st.human(3 * 1024 ** 3), '3.0 GB')


class DirSizeTest(unittest.TestCase):
    def test_sums_files_recursively(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            _put(root / 'a.txt', 100)
            _put(root / 'sub' / 'b.txt', 250)
            _put(root / 'sub' / 'deep' / 'c.txt', 50)
            size, cnt = st.dir_size(str(root))
            self.assertEqual(size, 400)
            self.assertEqual(cnt, 3)

    def test_empty_dir(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(st.dir_size(d), (0, 0))


class CollectTest(unittest.TestCase):
    def setUp(self):
        # readVisibility 是本机配置；storage 的可见性过滤测试应固定为 off，避免受真实配置影响。
        p = patch.object(st, 'load_config', return_value={})
        p.start()
        self.addCleanup(p.stop)

    def _tree(self, root: pathlib.Path):
        # 消息库
        _put(root / 'db_storage' / 'message' / 'message_0.db', 1000)
        _put(root / 'db_storage' / 'contact' / 'contact.db', 200)
        # 媒体缓存：两个会话的 attach
        self.h_a = hashlib.md5(b'wxid_aaa').hexdigest()
        self.h_b = hashlib.md5(b'wxid_bbb').hexdigest()
        _put(root / 'msg' / 'attach' / self.h_a / '2026-12' / 'Img' / 'a_t.dat', 5000)
        _put(root / 'msg' / 'attach' / self.h_b / '2026-12' / 'Img' / 'b_t.dat', 9000)
        _put(root / 'msg' / 'video' / '2026-12' / 'v.mp4', 3000)
        _put(root / 'cache' / 'sns.dat', 100)

    def test_categories_and_total(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._tree(root)
            data, meta = st.collect(0, acct_override=str(root))
            self.assertIsNotNone(data)
            self.assertEqual(meta, {})
            self.assertEqual(data['totalBytes'], 1000 + 200 + 5000 + 9000 + 3000 + 100)
            cats = {c['name']: c['bytes'] for c in data['categories']}
            self.assertEqual(cats['msg'], 5000 + 9000 + 3000)
            self.assertEqual(cats['db_storage'], 1200)
            self.assertEqual(cats['cache'], 100)

    def test_detail_breakdown(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._tree(root)
            data, _ = st.collect(0, acct_override=str(root))
            msg = {r['name']: r['bytes'] for r in data['detail']['msg']}
            self.assertEqual(msg['attach'], 14000)
            self.assertEqual(msg['video'], 3000)

    def test_top_talkers_ranked_by_attach_size(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._tree(root)
            data, _ = st.collect(5, acct_override=str(root))
            tt = data['topTalkers']
            self.assertEqual(len(tt), 2)
            # bbb(9000) 应排在 aaa(5000) 前
            self.assertEqual(tt[0]['hash'], self.h_b)
            self.assertEqual(tt[0]['bytes'], 9000)
            self.assertEqual(tt[1]['hash'], self.h_a)

    def test_missing_dir_returns_error(self):
        data, meta = st.collect(0, acct_override='/nonexistent/path/xyz')
        self.assertIsNone(data)
        self.assertEqual(meta['error'], 'no-account-dir')


class DiffTest(unittest.TestCase):
    """快照差分（取长补短 wxkit storage diff）：总量/分类/会话增量。"""

    def _snap(self, total, cats, talkers):
        return {'totalBytes': total, 'totalFiles': 10, 'categories': cats, 'topTalkers': talkers}

    def test_diff_totals_and_categories(self):
        base = self._snap(1000, [{'name': 'msg', 'bytes': 800}, {'name': 'db_storage', 'bytes': 200}], [])
        cur = self._snap(1500, [{'name': 'msg', 'bytes': 1200}, {'name': 'db_storage', 'bytes': 200},
                                {'name': 'cache', 'bytes': 100}], [])
        d = st.diff_snapshots(base, cur)
        self.assertEqual(d['totalDelta'], 500)
        by = {c['name']: c['delta'] for c in d['categories']}
        self.assertEqual(by['msg'], 400)
        self.assertEqual(by['db_storage'], 0)
        self.assertEqual(by['cache'], 100)  # 新增类别也算增量
        self.assertEqual(d['categories'][0]['name'], 'msg')  # 绝对值降序

    def test_diff_talkers_growth(self):
        base = self._snap(100, [], [{'hash': 'h1', 'name': '甲', 'bytes': 100}])
        cur = self._snap(300, [], [{'hash': 'h1', 'name': '甲', 'bytes': 250},
                                   {'hash': 'h2', 'name': '乙', 'bytes': 50}])
        d = st.diff_snapshots(base, cur)
        by = {t['hash']: t['delta'] for t in d['talkers']}
        self.assertEqual(by['h1'], 150)
        self.assertEqual(by['h2'], 50)

    def test_diff_shrink_negative(self):
        base = self._snap(1000, [{'name': 'msg', 'bytes': 1000}], [])
        cur = self._snap(400, [{'name': 'msg', 'bytes': 400}], [])
        d = st.diff_snapshots(base, cur)
        self.assertEqual(d['totalDelta'], -600)
        self.assertEqual(d['categories'][0]['delta'], -600)


class DbStatusWiringTest(unittest.TestCase):
    """`storage --db-status` 只把同一份 messages_status 结果挂到 databaseStatus，不改原有盘点字段。"""

    def test_flag_attaches_database_status_in_json(self):
        import contextlib
        import io
        import json
        from unittest.mock import patch
        data = {'totalBytes': 0, 'totalFiles': 0, 'categories': [], 'detail': {},
                'topTalkers': [], 'accountDir': '/tmp/x'}
        fake = {'success': True, 'schema': 'weflow-message-status/v1', 'coverage': 'complete',
                'shards': [], 'shard_errors': [], 'totals': {'shards': 0}}
        out = io.StringIO()
        with patch.object(st, 'collect', return_value=(data, {})), \
             patch('messages_status.collect_status', return_value=fake), \
             patch.object(sys, 'argv', ['storage.py', '--db-status', '--json']), \
             contextlib.redirect_stdout(out):
            code = st.main()
        self.assertEqual(code, 0)
        payload = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertEqual(payload['schema'], 'weflow-storage/v1')
        self.assertEqual(payload['databaseStatus'], fake)

    def test_print_db_status_failure(self):
        import contextlib
        import io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            st._print_db_status({'success': False, 'error': 'boom'})
        self.assertIn('boom', out.getvalue())


if __name__ == '__main__':
    unittest.main()
