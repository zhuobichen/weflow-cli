"""dbKeyMap 优先级：命中用 map、不命中退回 passphrase、都没有退回原值。

不需要微信：用临时文件造"库"（前 16 字节当盐），monkeypatch 掉 scan_key_map。
"""
from __future__ import annotations

import hashlib
import importlib.util
import pathlib
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SCRIPTS = HERE.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('nt_common', SCRIPTS / 'nt_common.py')
nc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nc)

SALT = bytes.fromhex('2c44d71d9e62b15bfecbcc4b278b497c')
MAPPED_KEY = 'ab' * 32
PASSPHRASE = 'cd' * 32

spec_nd = importlib.util.spec_from_file_location('nt_decrypt', SCRIPTS / 'nt_decrypt.py')
nd = importlib.util.module_from_spec(spec_nd)
spec_nd.loader.exec_module(nd)


class DerivePriorityTest(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix='keymap-'))
        self.db = self.tmp / 'message_0.db'
        self.db.write_bytes(SALT + b'\x00' * 4080)
        self._orig = nc.scan_key_map

    def tearDown(self):
        nc.scan_key_map = self._orig
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_map_hit_wins_over_passphrase(self):
        nc.scan_key_map = lambda: {SALT.hex(): MAPPED_KEY}
        key, salt = nc.derive_database_key(str(self.db), 'fb', 'fbs', PASSPHRASE)
        self.assertEqual(key, MAPPED_KEY)
        self.assertEqual(salt, SALT.hex())

    def test_map_miss_falls_back_to_passphrase(self):
        nc.scan_key_map = lambda: {}
        key, salt = nc.derive_database_key(str(self.db), 'fb', 'fbs', PASSPHRASE)
        expected = hashlib.pbkdf2_hmac('sha512', bytes.fromhex(PASSPHRASE), SALT, 256000, 32).hex()
        self.assertEqual(key, expected)
        self.assertEqual(salt, SALT.hex())

    def test_no_map_no_passphrase_returns_config_values(self):
        nc.scan_key_map = lambda: {}
        key, salt = nc.derive_database_key(str(self.db), 'fb', 'fbs', '')
        self.assertEqual((key, salt), ('fb', 'fbs'))

    def test_map_hit_works_without_passphrase(self):
        """这正是接入的目的：全新机器取不到 passphrase 时，靠 map 也能读。"""
        nc.scan_key_map = lambda: {SALT.hex(): MAPPED_KEY}
        key, _ = nc.derive_database_key(str(self.db), 'fb', 'fbs', '')
        self.assertEqual(key, MAPPED_KEY)

    def test_missing_file_returns_config_values(self):
        nc.scan_key_map = lambda: {SALT.hex(): MAPPED_KEY}
        key, salt = nc.derive_database_key(str(self.tmp / 'nope.db'), 'fb', 'fbs', PASSPHRASE)
        self.assertEqual((key, salt), ('fb', 'fbs'))


class KeyStatusUsesKeyMapTest(unittest.TestCase):
    """issue #24：check 的"1/20 可读"误导——key-status 原来拿单对 ntKey/ntSalt 试所有库。

    改成按每库 salt 查 dbKeyMap 后，dbKeyMap 扫全时应报 2/2 而非 1/2。
    """

    def setUp(self):
        import _utils
        # derive_database_key 在 nd 里引用的是 sys.modules 的 nt_common 实例，
        # 不是本文件 importlib 加载的 nc——桩要打在同一个实例上。
        self.nc_sys = sys.modules['nt_common']
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix='keystatus-'))
        self.saltA = bytes.fromhex('11' * 16)
        self.saltB = bytes.fromhex('22' * 16)
        self.keyA = 'a1' * 32
        self.keyB = 'b2' * 32
        self.dbA = self.tmp / 'message_0.db'
        self.dbB = self.tmp / 'contact.db'
        self.dbA.write_bytes(self.saltA + b'\x00' * 100)
        self.dbB.write_bytes(self.saltB + b'\x00' * 100)
        self._orig = (self.nc_sys.scan_key_map, nd.find_nt_databases, nd.connect_nt_db, _utils.load_config)
        self.nc_sys.scan_key_map = lambda: {self.saltA.hex(): self.keyA, self.saltB.hex(): self.keyB}
        nd.find_nt_databases = lambda root=None: [str(self.dbA), str(self.dbB)]
        expect = {str(self.dbA): (self.keyA, self.saltA.hex()),
                  str(self.dbB): (self.keyB, self.saltB.hex())}

        class _Conn:
            def execute(self, sql): return self
            def fetchone(self): return (0,)
            def close(self): pass

        def fake_connect(path, key, salt):
            if expect.get(path) == (key, salt):
                return _Conn(), None
            raise RuntimeError('wrong key for this db')

        nd.connect_nt_db = fake_connect
        _utils.load_config = lambda: {'ntKey': self.keyA, 'ntSalt': self.saltA.hex()}

    def tearDown(self):
        self.nc_sys.scan_key_map, nd.find_nt_databases, nd.connect_nt_db, _u = self._orig
        import _utils
        _utils.load_config = _u
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_key_status_counts_all_dbs_via_keymap(self):
        import io
        import contextlib
        old_argv = sys.argv
        sys.argv = ['nt_decrypt.py', 'key-status', '--json']
        buf = io.StringIO()
        try:
            with contextlib.redirect_stdout(buf):
                nd.main()
        finally:
            sys.argv = old_argv
        line = [l for l in buf.getvalue().splitlines() if l.strip().startswith('{')][-1]
        import json
        st = json.loads(line)
        self.assertEqual(st['mode'], 'key')
        self.assertEqual(st['total'], 2)
        self.assertEqual(st['matched'], 2, 'dbKeyMap 扫全时应 2/2，不是单对的 1/2')
        self.assertEqual(st['verdict'], 'ok')


if __name__ == '__main__':
    unittest.main()
