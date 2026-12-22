"""read_image 的媒体索引缓存（P1-1）：daemon 长驻进程里按文件签名 + TTL 复用，
微信没运行时（v2 key 派不出来）不缓存；`WEFLOW_MEDIA_CACHE` 未开时完全不碰缓存。
"""
import importlib.util
import os
import sqlite3
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('read_image', SCRIPTS / 'read_image.py')
ri = importlib.util.module_from_spec(spec)
with patch.dict(sys.modules, {'sqlcipher3': types.SimpleNamespace(dbapi2=sqlite3)}):
    spec.loader.exec_module(ri)


class MediaCacheTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.acct = Path(self.tmp.name) / 'acct'
        self.talker = 'wxid_example'
        md5 = __import__('hashlib').md5(self.talker.encode()).hexdigest()
        self.attach = self.acct / 'msg' / 'attach' / md5 / '2026-01' / 'Img'
        self.attach.mkdir(parents=True)
        self.file = self.attach / 'aaa_t.dat'
        self.file.write_bytes(b'0123456789abcdef')
        self.calls = []
        self.v2 = 'key'
        self.old_env = os.environ.get('WEFLOW_MEDIA_CACHE')

        class FakeE:
            def __init__(self, outer):
                self.outer = outer

            def scan_account_media(self, account_dir, own_wxid, talker):
                self.outer.calls.append((account_dir, own_wxid, talker))
                return {'md5:aaa': ('QUJD', 'image/jpeg')}

            def resolve_v2_media_key(self, account_dir, own_wxid):
                return self.outer.v2

        ri._MEDIA_INDEX_CACHE.clear()
        self._patch = patch.object(ri, 'E', FakeE(self))
        self._patch.start()

    def tearDown(self):
        self._patch.stop()
        ri._MEDIA_INDEX_CACHE.clear()
        if self.old_env is None:
            os.environ.pop('WEFLOW_MEDIA_CACHE', None)
        else:
            os.environ['WEFLOW_MEDIA_CACHE'] = self.old_env
        self.tmp.cleanup()

    def test_cache_requires_env_flag(self):
        os.environ.pop('WEFLOW_MEDIA_CACHE', None)
        ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        self.assertEqual(len(self.calls), 2)

    def test_signature_reuse_and_invalidation(self):
        os.environ['WEFLOW_MEDIA_CACHE'] = '1'
        first = ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        second = ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        self.assertEqual(len(self.calls), 1, '签名没变应复用缓存')
        self.assertIs(first, second)
        self.assertEqual(ri.cache_stats()['entries'], 1)

        # 文件内容变（大小变）→ 签名变 → 重扫
        self.file.write_bytes(b'0123456789abcdef-MORE')
        ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        self.assertEqual(len(self.calls), 2)

        # 新增一张图也会改变签名（路径列在签名里）
        (self.attach / 'bbb_t.dat').write_bytes(b'x' * 16)
        ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        self.assertEqual(len(self.calls), 3)

    def test_v2_key_missing_is_not_cached(self):
        os.environ['WEFLOW_MEDIA_CACHE'] = '1'
        self.v2 = None
        ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        ri._scan_account_media_cached(str(self.acct), 'me', self.talker)
        self.assertEqual(len(self.calls), 2, '微信没运行时不缓存（否则把暂时看不到缓存成永远没有）')
        self.assertEqual(ri.cache_stats()['entries'], 0)

    def test_signature_changes_with_relative_paths(self):
        sig1 = ri._media_index_signature(str(self.acct), self.talker)
        sig2 = ri._media_index_signature(str(self.acct), self.talker)
        self.assertEqual(sig1, sig2)
        (self.attach / 'ccc_t.dat').write_bytes(b'y')
        self.assertNotEqual(sig1, ri._media_index_signature(str(self.acct), self.talker))


if __name__ == '__main__':
    unittest.main()
