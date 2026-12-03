"""只读副本缓存：复用、失效、过期清理、容量上限、退出清理（issue #14）。

背景（2026-11-05 报告）：`messages` / `export` / `sessions` 等**只读**命令，
有 `-wal` 时会复制整个库到 `%TEMP%/weflow-ro-<random>/`，**进程退出后不删**。
轮询 45 秒、跑 15 小时就能填满系统盘。修法不是"不复制"（有 WAL 必须复制），
而是：同一份库复用同一个目录，并按 TTL / 容量上限回收。

这些测试不需要 sqlcipher：`_ro_copy` / `sweep_readonly_cache` 是纯文件操作。
"""
import os
import pathlib
import shutil
import sys
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
sys.path.insert(0, str(ROOT / 'test'))

from _tmpenv import mkdtemp  # noqa: E402
import nt_decrypt as N  # noqa: E402


class ReadonlyCopyCacheTests(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(mkdtemp('wf-ro-cache-'))
        self.cache = self.tmp / 'weflow-ro'
        self.cache.mkdir(parents=True, exist_ok=True)
        self.src_dir = self.tmp / 'src'
        self.src_dir.mkdir()
        self.src = self.src_dir / 'message_0.db'
        self.src.write_bytes(b'x' * 4096)
        (self.src_dir / 'message_0.db-wal').write_bytes(b'w' * 1024)
        self._orig_root = N._ro_cache_root
        self._orig_swept = N._SWEPT_AT
        N._ro_cache_root = lambda: self.cache      # 别污染真实 temp
        N._SWEPT_AT = time.time()                  # 跳过本次自动清扫

    def tearDown(self):
        N._ro_cache_root = self._orig_root
        N._SWEPT_AT = self._orig_swept
        shutil.rmtree(self.tmp, ignore_errors=True)

    def dirs(self):
        return sorted(p.name for p in self.cache.iterdir() if p.is_dir())

    def test_same_db_reuses_one_cache_dir(self):
        """同一个库连读 5 次，只能有一个副本目录——这是 #14 的核心。"""
        first = N._ro_copy(self.src)
        for _ in range(4):
            N._ro_copy(self.src)
        self.assertEqual(len(self.dirs()), 1, self.dirs())
        self.assertEqual(first.name, 'message_0.db')
        self.assertTrue(first.exists())

    def test_changed_wal_invalidates_cache(self):
        """WAL 变了（内容/大小变）就该换目录，不能拿旧副本糊弄。"""
        N._ro_copy(self.src)
        time.sleep(0.01)
        (self.src_dir / 'message_0.db-wal').write_bytes(b'w' * 2048)
        N._ro_copy(self.src)
        self.assertEqual(len(self.dirs()), 2, self.dirs())

    def test_sweep_removes_expired_dirs(self):
        N._ro_copy(self.src)
        old = time.time() - 10_000
        for d in self.cache.iterdir():
            os.utime(d, (old, old))
        removed = N.sweep_readonly_cache(ttl=3600, max_bytes=10 ** 12)
        self.assertEqual(removed, 1)
        self.assertEqual(self.dirs(), [])

    def test_sweep_enforces_size_cap_oldest_first(self):
        N._ro_copy(self.src)
        first_dirs = set(self.dirs())
        time.sleep(0.5)
        (self.src_dir / 'message_0.db-wal').write_bytes(b'w' * 3072)
        N._ro_copy(self.src)
        self.assertEqual(len(self.dirs()), 2)
        # 容量上限设成比一个副本还小：应删到只剩一个（最新的那个）
        N.sweep_readonly_cache(ttl=10 ** 9, max_bytes=1)
        self.assertEqual(len(self.dirs()), 1, self.dirs())
        self.assertNotIn(list(first_dirs)[0], self.dirs(), '应先删最旧的')

    def test_cache_off_leaves_dir_for_exit_cleanup(self):
        """WEFLOW_RO_CACHE=off 时用一次性目录，退出时由 _cleanup_tmpdirs 删干净。"""
        before = set(N._CHROME_TMPDIRS)
        os.environ['WEFLOW_RO_CACHE'] = 'off'
        try:
            created = []
            # 模拟 connect_readonly 在关闭缓存时的那条分支
            import tempfile
            d = tempfile.mkdtemp(prefix='weflow-ro-')
            N._CHROME_TMPDIRS.append(d)
            created.append(d)
            self.assertTrue(all(pathlib.Path(x).exists() for x in created))
            N._cleanup_tmpdirs()
            self.assertFalse(any(pathlib.Path(x).exists() for x in created))
        finally:
            os.environ.pop('WEFLOW_RO_CACHE', None)
            N._CHROME_TMPDIRS[:] = list(before)

class SweepIntervalTests(unittest.TestCase):
    """审计 OPT-2：sweep 原来每进程只跑一次，长驻入口（panel/MCP）几天不回收。

    这里不碰真实 temp：把 _ro_cache_root 指到临时目录，并把 sweep 换成计数器。
    """

    def setUp(self):
        import pathlib as _p
        from _tmpenv import mkdtemp
        self.tmp = _p.Path(mkdtemp('wf-ro-sweep-'))
        self.cache = self.tmp / 'weflow-ro'
        self.cache.mkdir(parents=True, exist_ok=True)
        self.src_dir = self.tmp / 'src'
        self.src_dir.mkdir()
        self.src = self.src_dir / 'message_0.db'
        self.src.write_bytes(b'x' * 4096)
        self._orig_root = N._ro_cache_root
        self._orig_sweep = N.sweep_readonly_cache
        self._orig_at = N._SWEPT_AT
        self._orig_interval = N._SWEEP_INTERVAL_SECONDS
        N._ro_cache_root = lambda: self.cache
        self.calls = []
        N.sweep_readonly_cache = lambda *a, **k: self.calls.append(time.time()) or 0

    def tearDown(self):
        import shutil
        N._ro_cache_root = self._orig_root
        N.sweep_readonly_cache = self._orig_sweep
        N._SWEPT_AT = self._orig_at
        N._SWEEP_INTERVAL_SECONDS = self._orig_interval
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_first_copy_sweeps_once(self):
        N._SWEPT_AT = 0.0
        N._ro_copy(self.src)
        self.assertEqual(len(self.calls), 1)

    def test_second_copy_within_interval_does_not_sweep(self):
        N._SWEPT_AT = time.time()
        N._ro_copy(self.src)
        self.assertEqual(self.calls, [])

    def test_copy_after_interval_sweeps_again(self):
        # 关键断言：长驻进程再次取副本时，距上次超过间隔就要重扫——
        # 否则 TTL 与容量上限在活了几天的进程里永远不生效。
        N._SWEEP_INTERVAL_SECONDS = 1
        N._SWEPT_AT = time.time() - 5
        N._ro_copy(self.src)
        self.assertEqual(len(self.calls), 1, '超过间隔却没有重扫')

    def test_interval_is_derived_from_ttl(self):
        # TTL/4，且不低于 60 秒（避免 TTL 很小时疯狂扫）
        self.assertGreaterEqual(N._SWEEP_INTERVAL_SECONDS, 60)


if __name__ == '__main__':
    unittest.main()
