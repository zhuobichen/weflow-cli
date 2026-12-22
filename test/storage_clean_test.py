"""可逆缓存清理（scripts/storage_clean.py）的合成回归（P0-4）。

只造目录树，不碰真实微信数据：plan 只列旧缓存；执行只搬进隔离区并写 manifest；
restore 按 manifest + sha256 还原；越界路径/符号链接被拒；db_storage 永远不动；--execute 需要 --yes。
"""
import importlib.util
import io
import json
import os
import sys
import tempfile
import time
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
spec = importlib.util.spec_from_file_location('storage_clean', SCRIPTS / 'storage_clean.py')
sc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sc)

NOW = time.time() + 10
OLD = NOW - 40 * 86400


def touch(path: Path, data: bytes = b'x', mtime: float = OLD):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    os.utime(path, (mtime, mtime))


class StorageCleanTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.acct = Path(self.tmp.name) / 'acct'
        self.acct.mkdir()
        (self.acct / 'cache' / 'a').mkdir(parents=True)
        touch(self.acct / 'cache' / 'a' / 'old.dat', b'old-cache', OLD)
        touch(self.acct / 'cache' / 'new.dat', b'new-cache', NOW)
        touch(self.acct / 'db_storage' / 'message' / 'message_0.db', b'db', OLD)
        touch(self.acct / 'msg' / 'attach' / 'hash' / '2026-01' / 'Img' / 'old_t.dat', b'thumb', OLD)
        touch(self.acct / 'msg' / 'attach' / 'hash' / '2026-01' / 'Img' / 'old.dat', b'full', OLD)
        self.qroot = Path(self.tmp.name) / 'quarantine'

    def tearDown(self):
        self.tmp.cleanup()

    def test_plan_default_only_old_cache_no_db(self):
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=False, now=NOW)
        rels = sorted(f['rel'].replace('\\', '/') for f in plan['files'])
        self.assertEqual(rels, ['cache/a/old.dat'])
        self.assertEqual(plan['totalFiles'], 1)
        self.assertEqual(plan['totalBytes'], len(b'old-cache'))
        self.assertTrue((self.acct / 'cache' / 'a' / 'old.dat').exists(), 'plan 必须只读')

    def test_plan_include_attach_only_thumbnails(self):
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=True, now=NOW)
        rels = sorted(f['rel'].replace('\\', '/') for f in plan['files'])
        self.assertIn('msg/attach/hash/2026-01/Img/old_t.dat', rels)
        self.assertNotIn('msg/attach/hash/2026-01/Img/old.dat', rels, '只纳入缩略图，不纳入原图')
        self.assertIn('cache/a/old.dat', rels)

    def test_symlink_is_skipped(self):
        outside = Path(self.tmp.name) / 'outside.txt'
        touch(outside, b'outside', OLD)
        link = self.acct / 'cache' / 'link.dat'
        try:
            os.symlink(outside, link)
        except OSError:
            self.skipTest('symlink not supported')
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=False, now=NOW)
        rels = [f['rel'].replace('\\', '/') for f in plan['files']]
        self.assertNotIn('cache/link.dat', rels)

    def test_apply_moves_to_quarantine_and_manifest_then_restore(self):
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=False, now=NOW)
        result = sc.apply_cleanup(str(self.acct), plan, str(self.qroot), now=NOW)
        self.assertTrue(result['success'])
        self.assertEqual(result['movedFiles'], 1)
        self.assertFalse((self.acct / 'cache' / 'a' / 'old.dat').exists())
        self.assertTrue((self.acct / 'db_storage' / 'message' / 'message_0.db').exists(), '数据库永远不动')
        qdir = Path(result['quarantineDir'])
        manifest = json.loads((qdir / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(manifest['schema'], sc.MANIFEST_SCHEMA)
        self.assertEqual(manifest['files'][0]['rel'].replace('\\', '/'), 'cache/a/old.dat')
        self.assertEqual(len(manifest['files'][0]['sha256']), 64)
        self.assertTrue((qdir / 'files' / 'cache' / 'a' / 'old.dat').exists())

        listed = sc.list_quarantines(str(self.qroot))
        self.assertEqual(len(listed['quarantines']), 1)

        restored = sc.restore_quarantine(str(self.acct), str(self.qroot), 'latest')
        self.assertTrue(restored['success'])
        self.assertEqual(restored['restoredFiles'], 1)
        self.assertEqual((self.acct / 'cache' / 'a' / 'old.dat').read_bytes(), b'old-cache')

    def test_restore_does_not_overwrite_existing_file(self):
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=False, now=NOW)
        result = sc.apply_cleanup(str(self.acct), plan, str(self.qroot), now=NOW)
        original = self.acct / 'cache' / 'a' / 'old.dat'
        touch(original, b'new-content', NOW)
        restored = sc.restore_quarantine(str(self.acct), str(self.qroot), result['id'])
        self.assertEqual(restored['restoredFiles'], 0)
        self.assertEqual(restored['skipped'][0]['reason'], 'exists')
        self.assertEqual(original.read_bytes(), b'new-content')

    def test_unsafe_plan_entry_is_rejected(self):
        plan = {'files': [{'rel': '../outside.txt'}]}
        out = Path(self.tmp.name) / 'outside.txt'
        touch(out, b'outside', OLD)
        result = sc.apply_cleanup(str(self.acct), plan, str(self.qroot), now=NOW)
        self.assertEqual(result['movedFiles'], 0)
        self.assertEqual(result['errors'][0]['error'], 'unsafe-path')
        self.assertTrue(out.exists())

    def test_empty_plan_leaves_no_quarantine(self):
        plan = {'files': [], 'olderThanDays': 30, 'includeAttach': False}
        result = sc.apply_cleanup(str(self.acct), plan, str(self.qroot), now=NOW)
        self.assertEqual(result['movedFiles'], 0)
        self.assertFalse(self.qroot.exists())

    def test_plan_never_includes_db_suffixes_even_in_cache(self):
        touch(self.acct / 'cache' / 'x.db', b'db', OLD)
        touch(self.acct / 'cache' / 'x.db-wal', b'wal', OLD)
        touch(self.acct / 'cache' / 'x.sqlite3', b'sq', OLD)
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=False, now=NOW)
        rels = [f['rel'].replace('\\', '/') for f in plan['files']]
        for rel in ('cache/x.db', 'cache/x.db-wal', 'cache/x.sqlite3'):
            self.assertNotIn(rel, rels)

    def test_restore_refuses_when_account_identity_differs(self):
        plan = sc.plan_cleanup(str(self.acct), 30, include_attach=False, now=NOW)
        result = sc.apply_cleanup(str(self.acct), plan, str(self.qroot), now=NOW)
        other = Path(self.tmp.name) / 'acctB'
        other.mkdir()
        restored = sc.restore_quarantine(str(other), str(self.qroot), result['id'])
        self.assertFalse(restored['success'])
        self.assertEqual(restored['code'], 'ACCOUNT_MISMATCH')
        self.assertEqual((self.acct / 'cache' / 'a' / 'old.dat').exists(), False)

    def test_execute_requires_yes_and_default_is_plan(self):
        cfg = {'ntDbPath': str(self.acct / 'db_storage' / 'message' / 'message_0.db')}
        with patch.object(sc, 'load_config', return_value=cfg), \
             patch.object(sys, 'argv', ['storage_clean.py', '--execute', '--json']), \
             redirect_stdout(io.StringIO()) as out:
            code = sc.main()
        data = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertEqual(code, 1)
        self.assertFalse(data['success'])
        self.assertIn('--yes', data['error'])
        with patch.object(sc, 'load_config', return_value=cfg), \
             patch.object(sys, 'argv', ['storage_clean.py', '--plan', '--json']), \
             redirect_stdout(io.StringIO()) as out:
            code = sc.main()
        data = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertEqual(data['schema'], sc.PLAN_SCHEMA)


if __name__ == '__main__':
    unittest.main()
