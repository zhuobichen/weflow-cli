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
        source = (SCRIPTS / 'daily' / 'biz_daily.py').read_text(encoding='utf-8')
        self.assertIn("extra, state, error = [], 'failed', 'BROWSER_HISTORY_READ_FAILED'", source)
        self.assertIn("extra, state, error = [], 'failed', 'FEED_MEMORY_READ_FAILED'", source)


if __name__ == '__main__':
    unittest.main()


class DailySourceFailureE2ETest(unittest.TestCase):
    """离线跑一次 biz_daily：浏览历史库坏了，来源记 failed；成功来源文章保留。"""

    def test_browser_history_failure_is_reported_as_failed_source_not_empty(self):
        import json
        import subprocess

        repo = SCRIPTS.parent
        runner = repo / 'test' / 'fixtures' / 'ask_boundary' / 'run_daily_offline.py'
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            home = base / 'home'
            out = base / 'out'
            appdata = base / 'appdata'
            home.mkdir()
            prof = appdata / 'Tencent' / 'xwechat' / 'radium' / 'web' / 'profiles' / 'Default'
            prof.mkdir(parents=True)
            (prof / 'History').write_bytes(b'not a sqlite database')  # 真正的读取失败
            articles = base / 'articles.json'
            articles.write_text(json.dumps({'articles': [{
                'title': '成功来源文章', 'date': '2026-12-26',
                'account_name': '测试号', 'time': '09:10', 'summary': '摘要',
            }]}, ensure_ascii=False), encoding='utf-8')
            env = {k: v for k, v in os.environ.items() if not k.upper().startswith('WEFLOW')}
            env.update({
                'HOME': str(home), 'USERPROFILE': str(home), 'TEMP': tmp, 'TMP': tmp,
                'APPDATA': str(appdata), 'WEFLOW_OUTPUT_DIR': str(out), 'PYTHONUTF8': '1',
                'PATH': str(Path(sys.executable).parent) + os.pathsep + env.get('PATH', ''),
            })
            proc = subprocess.run([
                sys.executable, str(runner), '--date', '2026-12-26', '--no-ai',
                '--browser-history', '--articles-json', str(articles),
            ], cwd=str(repo), env=env, capture_output=True, text=True, encoding='utf-8',
                errors='replace', timeout=180)
            self.assertEqual(proc.returncode, 0, (proc.stderr or proc.stdout)[-400:])
            day = out / 'biz-daily' / '2026-12-26'
            payload = json.loads((day / '.articles.json').read_text(encoding='utf-8'))
            status = payload.get('sourceStatus') or {}
            sources = {s.get('name'): s for s in status.get('sources') or []}
            self.assertIn('browser-history', sources)
            self.assertEqual(sources['browser-history']['state'], 'failed',
                             'corrupt History is a failed source, not empty/未更新')
            self.assertEqual(sources['browser-history']['error'], 'BROWSER_HISTORY_READ_FAILED')
            self.assertEqual((status.get('summary') or {}).get('failed'), 1)
            titles = [a.get('title') for a in payload.get('articles') or []]
            self.assertIn('成功来源文章', titles, 'successful source articles are kept')
            readme = (day / 'README.md').read_text(encoding='utf-8')
            self.assertIn('失败', readme)
            self.assertIn('成功来源文章', readme)
