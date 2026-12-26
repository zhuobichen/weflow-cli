"""B3 残留：浏览记录/信息流内部读取失败不再被吞成「未更新（empty）」。

browser_history_articles 与 feed_memory_articles 现在在真正的读取失败时抛出，
由 biz_daily 的 try/except 记成 failed（BROWSER_HISTORY_READ_FAILED /
FEED_MEMORY_READ_FAILED）；「目录不存在/没有数据」仍然是 empty。
"""
import os
import sys
import tempfile
import types
import unittest
from datetime import timedelta, timezone
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import biz_daily

TZ = timezone(timedelta(hours=8))


class SourceFailureTest(unittest.TestCase):
    def test_corrupt_browser_history_raises_instead_of_looking_empty(self):
        old = os.environ.get('APPDATA')
        try:
            with tempfile.TemporaryDirectory() as tmp:
                prof = Path(tmp) / 'Tencent' / 'xwechat' / 'radium' / 'web' / 'profiles' / 'Default'
                prof.mkdir(parents=True)
                (prof / 'History').write_bytes(b'not a sqlite database')
                os.environ['APPDATA'] = tmp
                with self.assertRaises(RuntimeError):
                    biz_daily.browser_history_articles('2026-12-26', TZ)
            # No APPDATA / missing directory is still a quiet "empty" (not a failure).
            with tempfile.TemporaryDirectory() as tmp:
                os.environ['APPDATA'] = tmp
                self.assertEqual(biz_daily.browser_history_articles('2026-12-26', TZ), [])
        finally:
            if old is None:
                os.environ.pop('APPDATA', None)
            else:
                os.environ['APPDATA'] = old

    def test_feed_memory_collection_error_raises_instead_of_looking_empty(self):
        fake = types.ModuleType('feed_memory')

        def boom(**kwargs):
            raise RuntimeError('synthetic feed-memory failure')

        fake.collect_articles = boom
        with mock.patch.dict(sys.modules, {'feed_memory': fake}):
            with self.assertRaises(RuntimeError):
                biz_daily.feed_memory_articles('2026-12-26', TZ)

    def test_daily_source_status_marks_read_failure_as_failed_not_empty(self):
        # The catch blocks in biz_daily turn a raised reader error into state=failed
        # with the aggregate error code; keep that wiring pinned.
        source = (SCRIPTS / 'biz_daily.py').read_text(encoding='utf-8')
        self.assertIn("extra, state, error = [], 'failed', 'BROWSER_HISTORY_READ_FAILED'", source)
        self.assertIn("extra, state, error = [], 'failed', 'FEED_MEMORY_READ_FAILED'", source)


if __name__ == '__main__':
    unittest.main()
