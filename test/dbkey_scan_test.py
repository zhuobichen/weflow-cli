"""密钥扫描的离线单元测试：掩码相位、字面量切分、按盐分组。

不需要微信、不需要进程内存——只测纯函数。真实扫描（要管理员 + 微信在运行）另跑。
"""
from __future__ import annotations

import importlib.util
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SCRIPTS = HERE.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

if sys.platform != 'win32':
    raise unittest.SkipTest('dbkey_scan 依赖 ctypes.WinDLL，仅 Windows 可测')

spec = importlib.util.spec_from_file_location('dbkey_scan', SCRIPTS / 'dbkey_scan.py')
ds = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ds)

# 真实形态：32 字节密钥 + 16 字节盐，字符分布要够杂（全同字节会被低差异过滤掉）
KEY = '3f9a1c7e0b5d2846a1f3c9e7b2d4085166abcdeffedcba0987654321abcdef01'[:64]
SALT = '2c44d71d9e62b15bfecbcc4b278b497c'
LITERAL = b"x'" + (KEY + SALT).encode() + b"'"


def mask(data: bytes, align: int = 0) -> bytes:
    """按统一掩码"加密"一段字节，用于造测试数据。"""
    return bytes(b ^ ds.XOR_MASK[(align + i) % len(ds.XOR_MASK)] for i, b in enumerate(data))


class MaskedLiteralTest(unittest.TestCase):
    def test_prefixes_cover_all_phases(self):
        prefixes = ds.masked_prefixes()
        self.assertEqual(len(prefixes), len(ds.XOR_MASK))
        # 掩码里存在重复字节，所以前缀**不保证**两两不同（实测 32 个相位只有 26 种）。
        # 这里只钉住"数量对得上"，不做过强断言。
        self.assertLessEqual(len(set(prefixes)), len(prefixes))

    def test_roundtrip_finds_key_at_every_alignment(self):
        """把字面量按任意相位掩码、前面垫任意长度垃圾，都必须能找回来。"""
        for align in range(len(ds.XOR_MASK)):
            for pad in (0, 1, 7, 33):
                blob = b'\x00' * pad + mask(LITERAL, align)
                hits = ds.candidates_from_masked(blob)
                self.assertIn((KEY, SALT), hits,
                              '相位 %d 垫 %d 字节时没找回' % (align, pad))

    def test_plain_literal_found_by_literal_path(self):
        hits = ds.candidates_from_literal(KEY + SALT)
        self.assertIn((KEY, SALT), hits)

    def test_low_variety_key_rejected(self):
        """全同字节的"密钥"不是密钥，别浪费校验。"""
        self.assertEqual(ds.candidates_from_literal('0' * 64), [])

    def test_performance_guard_limits_decode(self):
        """前缀误命中很多时不能退化成平方级：命中上限必须生效。"""
        dense = ds.masked_prefixes()[0] * 5000
        hits = ds.candidates_from_masked(dense, max_hits_per_chunk=8)
        self.assertEqual(hits, [])


class UnmaskTest(unittest.TestCase):
    def test_unmask_inverts_mask_at_phase_zero(self):
        # xor_unmask 固定从相位 0 开始；非 0 相位本来就解不回来（这是设计，不是 bug）
        self.assertEqual(ds.xor_unmask(mask(LITERAL, 0)), LITERAL)

    def test_unmask_of_other_phase_differs(self):
        self.assertNotEqual(ds.xor_unmask(mask(LITERAL, 5)), LITERAL)


class ResolveDbStorageTest(unittest.TestCase):
    """issue #9/#13 第二轮：自定义微信号（目录名不是 wxid_*）+ 自定义数据目录上，
    旧推导直接推空 → 脚本 exit 1 → init 显示"内存扫描也没命中: 未知原因"。
    这里全部用临时目录（T1），不碰真实微信数据。"""

    def setUp(self):
        import tempfile
        self._tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._tmp.name) / 'custom_drive' / 'Wechat' / 'xwechat_files'
        self.root.mkdir(parents=True)

    def tearDown(self):
        self._tmp.cleanup()

    def _acct(self, name):
        storage = self.root / name / 'db_storage'
        storage.mkdir(parents=True)
        return storage

    def test_custom_wechat_id_account_found_from_root(self):
        """目录名不带 wxid_ 前缀的账号必须能认出来（按 db_storage 存在与否）。"""
        storage = self._acct('dragon_custom_id_123')
        got, err = ds.resolve_db_storage('', {'dbPath': str(self.root)})
        self.assertEqual(got, storage)
        self.assertEqual(err, '')

    def test_wxid_account_still_found(self):
        storage = self._acct('wxid_abc123')
        got, err = ds.resolve_db_storage('', {'dbPath': str(self.root)})
        self.assertEqual(got, storage)
        self.assertEqual(err, '')

    def test_config_wxid_picks_matching_account(self):
        self._acct('aaa_other')
        mine = self._acct('dragon_custom_id_123')
        got, _ = ds.resolve_db_storage('', {'dbPath': str(self.root),
                                            'wxid': 'dragon_custom_id_123'})
        self.assertEqual(got, mine)

    def test_explicit_accepts_three_shapes(self):
        storage = self._acct('wxid_abc123')
        for explicit in (storage, storage.parent, self.root):
            got, err = ds.resolve_db_storage(str(explicit), {})
            self.assertEqual(got, storage, '形态 %s 没解析对' % explicit)
            self.assertEqual(err, '')

    def test_dbpath_pointing_at_account_dir_works(self):
        """init --path 可以指到账号目录：dbPath 不是 xwechat_files 根也要能推。"""
        storage = self._acct('wxid_abc123')
        got, err = ds.resolve_db_storage('', {'dbPath': str(storage.parent)})
        self.assertEqual(got, storage)
        self.assertEqual(err, '')

    def test_missing_gives_actionable_error_not_silence(self):
        # 兜底会看 home 下常见位置——指到空的临时目录，免得结论依赖维护者机器（T1 纪律）
        from unittest import mock
        empty_home = pathlib.Path(self._tmp.name) / 'empty_home'
        empty_home.mkdir()
        with mock.patch.object(pathlib.Path, 'home', return_value=empty_home):
            got, err = ds.resolve_db_storage('', {'dbPath': str(self.root)})
        self.assertIsNone(got)
        self.assertIn('--db-storage', err)

    def test_explicit_bad_path_errors(self):
        got, err = ds.resolve_db_storage(str(self.root / 'nope'), {})
        self.assertIsNone(got)
        self.assertTrue(err)

    def test_nonstandard_root_name_works(self):
        """根不叫 xwechat_files 也认——按结构（<账号>/db_storage），不按名字。"""
        odd_root = pathlib.Path(self._tmp.name) / '随便什么名字'
        storage = odd_root / 'my_custom_id' / 'db_storage'
        storage.mkdir(parents=True)
        got, err = ds.resolve_db_storage('', {'dbPath': str(odd_root)})
        self.assertEqual(got, storage)
        self.assertEqual(err, '')

    def test_path_inside_db_storage_walks_up(self):
        """init --path 可以指到 message/ 甚至某个 .db：向上找 db_storage 祖先。"""
        storage = self._acct('wxid_abc123')
        msg_dir = storage / 'message'
        msg_dir.mkdir()
        db_file = msg_dir / 'message_0.db'
        db_file.write_bytes(b'fake')
        for inside in (msg_dir, db_file):
            got, err = ds.resolve_db_storage(str(inside), {})
            self.assertEqual(got, storage, '形态 %s 没解析对' % inside)
            self.assertEqual(err, '')

    def test_parent_of_root_descends_one_level(self):
        """dbPath 指到根的上一级（D:\\...\\Wechat 而非 ...\\xwechat_files）也要能推。"""
        storage = self._acct('wxid_abc123')
        got, err = ds.resolve_db_storage('', {'dbPath': str(self.root.parent)})
        self.assertEqual(got, storage)
        self.assertEqual(err, '')

    def test_wxid_preference_across_multiple_roots(self):
        """根的父目录下有多个根时，wxid 偏好要跨根生效，不能拿到第一个就停。"""
        self._acct('aaa_other')  # root 里排序靠前的别人
        other_root = self.root.parent / 'another_root'
        mine = other_root / 'dragon_custom_id_123' / 'db_storage'
        mine.mkdir(parents=True)
        got, _ = ds.resolve_db_storage('', {'dbPath': str(self.root.parent),
                                            'wxid': 'dragon_custom_id_123'})
        self.assertEqual(got, mine)


class DeriveUncoveredTest(unittest.TestCase):
    """25/26 的缺口（2026-12-03 维护者机器实测）：客户端从未打开过的库
    （migrate/unspportmsg.db）不在内存里，共享口令派生能补全。
    这里合成真实形态的 SQLCipher 首页（盐 + 正文 + HMAC）离线验证（T1）。"""

    PASS = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
    SALT = '2c44d71d9e62b15bfecbcc4b278b497c'

    def setUp(self):
        import tempfile
        self._tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def _derived(self, salt_hex):
        import hashlib
        return hashlib.pbkdf2_hmac('sha512', bytes.fromhex(self.PASS),
                                   bytes.fromhex(salt_hex), 256000, 32).hex()

    def _make_db(self, name, key_hex, salt_hex):
        import hashlib
        import hmac
        import struct
        key = bytes.fromhex(key_hex)
        salt = bytes.fromhex(salt_hex)
        mac_key = hashlib.pbkdf2_hmac('sha512', key, bytes(b ^ 0x3a for b in salt), 2, 32)
        body = bytes((i * 7 + 3) % 256 for i in range(4016))
        mac = hmac.new(mac_key, body, hashlib.sha512)
        mac.update(struct.pack('<I', 1))
        p = self.root / name
        p.write_bytes(salt + body + mac.digest() + b'\x00' * 4096)
        return p

    def test_passphrase_covers_unopened_db(self):
        db = self._make_db('unspportmsg.db', self._derived(self.SALT), self.SALT)
        verified = {}
        added, uncov = ds.derive_uncovered({self.SALT: [db]}, verified, self.PASS)
        self.assertEqual(added, 1)
        self.assertEqual(uncov, [])
        self.assertEqual(verified[self.SALT]['how'], 'passphrase-derived')

    def test_wrong_passphrase_reports_name_not_silence(self):
        db = self._make_db('unspportmsg.db', self._derived(self.SALT), self.SALT)
        added, uncov = ds.derive_uncovered({self.SALT: [db]}, {}, 'ff' * 32)
        self.assertEqual(added, 0)
        self.assertEqual(uncov, ['unspportmsg.db'])

    def test_no_passphrase_lists_uncovered(self):
        db = self._make_db('x.db', '00' * 32, self.SALT)
        added, uncov = ds.derive_uncovered({self.SALT: [db]}, {}, '')
        self.assertEqual(added, 0)
        self.assertEqual(uncov, ['x.db'])

    def test_already_verified_salt_skipped(self):
        db = self._make_db('x.db', self._derived(self.SALT), self.SALT)
        verified = {self.SALT: {'key': 'k', 'how': 'masked-literal', 'db': 'x.db'}}
        added, uncov = ds.derive_uncovered({self.SALT: [db]}, verified, self.PASS)
        self.assertEqual(added, 0)
        self.assertEqual(uncov, [])
        self.assertEqual(verified[self.SALT]['how'], 'masked-literal')


class ConsoleDecodeTest(unittest.TestCase):
    """issue #24：PYTHONUTF8=1 下 tasklist 的 GBK 表头不能靠 text=True locale 解码。"""

    def test_gbk_header_decodes_and_ascii_fields_survive(self):
        csv = ('"映像名称","PID","会话名","会话#","内存使用"\n'
               '"Weixin.exe","1234","Console","1","1,234 K"\n').encode('gbk')
        out = ds._decode_console_bytes(csv)
        self.assertIsInstance(out, str)
        self.assertIn('Weixin.exe', out)   # ASCII 字段在任何码页下都存活
        self.assertIn('1234', out)

    def test_none_and_empty_safe(self):
        self.assertEqual(ds._decode_console_bytes(None), '')
        self.assertEqual(ds._decode_console_bytes(b''), '')

    def test_utf8_ascii_also_fine(self):
        out = ds._decode_console_bytes(b'"Weixin.exe","42"\n')
        self.assertIn('Weixin.exe', out)


if __name__ == '__main__':
    unittest.main()
