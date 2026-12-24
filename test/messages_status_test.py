"""消息分片深度状态（scripts/messages_status.py）：合成 SQLCipher 分片，不碰真实微信。"""
from __future__ import annotations

import contextlib
import io
import json
import pathlib
import shutil
import sys
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'test'))

from _tmpenv import mkdtemp  # noqa: E402

try:
    import sqlcipher3
    HAS_SQLCIPHER = True
except ImportError:
    HAS_SQLCIPHER = False

KEY, SALT = '11' * 32, '22' * 16
BAD_ZSTD = b'\x28\xb5\x2f\xfd' + b'not-a-zstd-frame'


def make_shard(path: pathlib.Path, key: str = KEY, salt: str = SALT, rows=None, tiny=False):
    if tiny:
        path.write_bytes(b'tiny')
        return
    conn = sqlcipher3.connect(str(path))
    conn.execute(f"PRAGMA key = \"x'{key}{salt}'\"")
    conn.execute('CREATE TABLE Msg_test (local_id INTEGER, create_time INTEGER, message_content)')
    for row in rows or []:
        conn.execute('INSERT INTO Msg_test VALUES (?,?,?)', row)
    conn.commit()
    conn.close()


@unittest.skipUnless(HAS_SQLCIPHER, 'sqlcipher3 未安装（CI 装 sqlcipher3-binary）')
class MessageStatusTests(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(mkdtemp('wf-msgstatus-'))
        self.msg = self.dir / 'message'
        self.msg.mkdir()
        self.db0 = self.msg / 'message_0.db'
        make_shard(self.db0, rows=[
            (1, 1700000000, '普通文本'),
            (2, 1700000100, '带 zstd 坏帧 '.encode('utf-8')),
        ])
        # 把第二行换成坏的 zstd blob（同一分片），并加一个正常文本
        conn = sqlcipher3.connect(str(self.db0))
        conn.execute(f"PRAGMA key = \"x'{KEY}{SALT}'\"")
        conn.execute('UPDATE Msg_test SET message_content = ? WHERE local_id = 2', (BAD_ZSTD,))
        conn.execute('INSERT INTO Msg_test VALUES (3, 1700000200, ?)', ('ok',))
        conn.commit()
        conn.close()
        self.db1 = self.msg / 'message_1.db'
        make_shard(self.db1, key='33' * 32, salt='44' * 16, rows=[(1, 1600000000, 'wrong key')])
        self.db2 = self.msg / 'message_2.db'
        make_shard(self.db2, tiny=True)
        self.cfg = {
            'ntDbPath': str(self.db0),
            'ntKey': KEY,
            'ntSalt': SALT,
            'dataVersion': '4.x',
        }

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def status(self):
        import messages_status as ms
        return ms.collect_status(config=self.cfg)

    def test_reports_shards_coverage_and_errors(self):
        out = self.status()
        self.assertEqual(out['schema'], 'weflow-message-status/v1')
        self.assertEqual(out['coverage'], 'partial')
        by_name = {s['name']: s for s in out['shards']}
        self.assertEqual(by_name['message_0.db']['state'], 'ready')
        self.assertEqual(by_name['message_1.db']['state'], 'stale_key')
        self.assertEqual(by_name['message_2.db']['state'], 'incomplete_header')
        errors = {e['name']: e['reason'] for e in out['shard_errors']}
        self.assertEqual(errors['message_1.db'], 'KEY_REJECTED')
        self.assertEqual(errors['message_2.db'], 'INCOMPLETE_HEADER')

    def test_counts_time_range_and_decode_errors(self):
        out = self.status()
        s0 = next(s for s in out['shards'] if s['name'] == 'message_0.db')
        self.assertEqual(s0['messages'], 3)
        self.assertEqual(s0['decodeErrors'], 1)
        self.assertEqual(s0['oldestCreateTime'], 1700000000)
        self.assertEqual(s0['newestCreateTime'], 1700000200)
        self.assertEqual(out['totals']['messages'], 3)
        self.assertEqual(out['totals']['decodeErrors'], 1)
        self.assertEqual(out['totals']['opened'], 1)
        self.assertEqual(out['totals']['failed'], 2)
        self.assertEqual(out['totals']['shards'], 3)

    def test_no_config_is_no_databases(self):
        self.assertEqual(self.status()['coverage'], 'partial')
        import messages_status as ms
        out = ms.collect_status(config={})
        self.assertEqual(out['coverage'], 'no_databases')
        self.assertEqual(out['shards'], [])

    def test_cli_json_shape(self):
        import messages_status as ms
        out = io.StringIO()
        with patch.object(ms, 'load_config', return_value=self.cfg), \
                contextlib.redirect_stdout(out):
            code = ms.main(['--json'])
        self.assertEqual(code, 0)
        data = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertTrue(data['success'])
        self.assertEqual(data['coverage'], 'partial')
        self.assertIn('shard_errors', data)


if __name__ == '__main__':
    unittest.main()
