"""文章元数据缓存（scripts/article_meta_cache.py）：只存 frontmatter 元数据，不存正文。

判据：
- 热调用不再读/解析正文（命中缓存）；文件改了/删了会更新；
- 日期过滤只扫选中的日期目录（不读未选年份），但保留其缓存；
- 缓存损坏/关闭/不可写时回退全量扫描，统计结果不变；
- 缓存 JSON 里绝不出现正文内容。
"""
from __future__ import annotations

import importlib.util
import json
import sqlite3
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('article_meta_cache', SCRIPTS / 'article_meta_cache.py')
amc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(amc)

spec2 = importlib.util.spec_from_file_location('annual_report_cache_test', SCRIPTS / 'annual_report.py')
with patch.dict(sys.modules, {'sqlcipher3': types.SimpleNamespace(dbapi2=sqlite3)}):
    ar = importlib.util.module_from_spec(spec2)
    spec2.loader.exec_module(ar)


def write_article(root: Path, day: str, topic: str, name: str, source: str, tags: list[str], body: str):
    d = root / 'biz-daily' / day / topic
    d.mkdir(parents=True, exist_ok=True)
    (d / name).write_text(
        '---\nsource: %s\ntags: [%s]\n---\n%s' % (source, ', '.join(tags), body),
        encoding='utf-8')


class ArticleMetaCacheTests(unittest.TestCase):
    def test_cache_hit_skips_reads_and_never_stores_body(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_article(root, '2026-01-05', 'AI', '号A-标题一.md', '号A', ['AI', '模型'],
                          'SECRET_BODY_MARKER_ONE')
            write_article(root, '2026-02-05', '新闻', '号B-标题二.md', '号B', ['新闻'],
                          'SECRET_BODY_MARKER_TWO')
            calls = {'n': 0}
            real = amc.parse_frontmatter

            def counting(text):
                calls['n'] += 1
                return real(text)

            with patch.object(amc, 'parse_frontmatter', side_effect=counting):
                first = amc.collect_article_metadata(root / 'biz-daily')
                second = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(len(first), 2)
            self.assertEqual(len(second), 2)
            self.assertEqual(calls['n'], 2, 'second call must use the metadata cache')
            by_rel = {e['rel']: e for e in second}
            self.assertEqual(by_rel['2026-01-05/AI/号A-标题一.md']['source'], '号A')
            self.assertEqual(by_rel['2026-01-05/AI/号A-标题一.md']['tags'], ['AI', '模型'])

            cache_file = root / '.cache' / amc.CACHE_FILENAME
            self.assertTrue(cache_file.is_file())
            raw = cache_file.read_text(encoding='utf-8')
            self.assertNotIn('SECRET_BODY_MARKER_ONE', raw)
            self.assertNotIn('SECRET_BODY_MARKER_TWO', raw)

    def test_long_frontmatter_falls_back_to_full_read(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            d = root / 'biz-daily' / '2026-01-05' / 'AI'
            d.mkdir(parents=True)
            nl = chr(10)
            # 结束 `---` 落在 4KB 之后：必须回退全文，不能把 frontmatter 读残。
            content = ('---' + nl + 'source: 号A' + nl + 'tags: [AI, 模型]' + nl
                       + 'x: ' + 'a' * 5000 + nl + '---' + nl + nl + '正文')
            (d / '长头.md').write_text(content, encoding='utf-8')
            rows = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]['source'], '号A')
            self.assertEqual(rows[0]['tags'], ['AI', '模型'])

    def test_short_frontmatter_ignores_rest_of_body(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            d = root / 'biz-daily' / '2026-01-05' / 'AI'
            d.mkdir(parents=True)
            nl = chr(10)
            content = ('---' + nl + 'source: 号B' + nl + 'tags: [新闻]' + nl + '---' + nl + nl
                       + ('正文' * 5000))
            (d / '短头.md').write_text(content, encoding='utf-8')
            rows = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(rows[0]['source'], '号B')
            self.assertEqual(rows[0]['tags'], ['新闻'])

    def test_changed_and_deleted_files_invalidate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_article(root, '2026-01-05', 'AI', '号A-一篇.md', '号A', ['AI'], '正文一')
            amc.collect_article_metadata(root / 'biz-daily')

            # 改写（大小/内容变化）→ 重新读并更新 source
            write_article(root, '2026-01-05', 'AI', '号A-一篇.md', '号A-改', ['AI', '新标签'], '正文一改')
            changed = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(changed[0]['source'], '号A-改')
            self.assertIn('新标签', changed[0]['tags'])

            # 删文件 → 不再返回
            (root / 'biz-daily' / '2026-01-05' / 'AI' / '号A-一篇.md').unlink()
            self.assertEqual(amc.collect_article_metadata(root / 'biz-daily'), [])

    def test_date_filter_scans_only_selected_dates_and_preserves_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_article(root, '2026-01-05', 'AI', '号A-一篇.md', '号A', ['AI'], '一月')
            write_article(root, '2026-02-05', 'AI', '号B-二篇.md', '号B', ['AI'], '二月')
            all_rows = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(len(all_rows), 2)

            calls = {'n': 0}
            real = amc.parse_frontmatter

            def counting(text):
                calls['n'] += 1
                return real(text)

            with patch.object(amc, 'parse_frontmatter', side_effect=counting):
                jan = amc.collect_article_metadata(
                    root / 'biz-daily', date_filter=lambda d: d.startswith('2026-01'))
            self.assertEqual([e['date'] for e in jan], ['2026-01-05'])
            self.assertEqual(calls['n'], 0, 'selected date was cached; unselected date is not read')
            # 未选中的二月缓存没有被清理
            feb = amc.collect_article_metadata(
                root / 'biz-daily', date_filter=lambda d: d.startswith('2026-02'))
            self.assertEqual([e['source'] for e in feb], ['号B'])

    def test_corrupt_cache_falls_back_and_is_repaired(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_article(root, '2026-01-05', 'AI', '号A-一篇.md', '号A', ['AI'], '正文')
            cache = root / '.cache' / amc.CACHE_FILENAME
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text('{not json', encoding='utf-8')
            rows = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(len(rows), 1)
            repaired = json.loads(cache.read_text(encoding='utf-8'))
            self.assertEqual(repaired['version'], amc.CACHE_VERSION)

    def test_env_and_explicit_disable_do_not_read_or_write_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_article(root, '2026-01-05', 'AI', '号A-一篇.md', '号A', ['AI'], '正文')
            cache = root / '.cache' / amc.CACHE_FILENAME
            with patch.dict('os.environ', {'WEFLOW_ARTICLE_CACHE': '0'}):
                rows = amc.collect_article_metadata(root / 'biz-daily')
            self.assertEqual(len(rows), 1)
            self.assertFalse(cache.exists())
            rows2 = amc.collect_article_metadata(root / 'biz-daily', use_cache=False)
            self.assertEqual(len(rows2), 1)
            self.assertFalse(cache.exists())

    def test_annual_report_stats_use_cache_and_stay_identical(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_article(root, '2026-01-05', 'AI', '号A-一篇.md', '号A', ['AI', '模型'], '正文')
            write_article(root, '2026-02-05', '新闻', '号B-二篇.md', '号B', ['新闻'], '正文')
            write_article(root, '2025-12-31', 'AI', '号C-旧篇.md', '号C', ['AI'], '正文')
            old_root = ar.OUTPUT_ROOT
            ar.OUTPUT_ROOT = str(root)
            try:
                one = ar.collect_article_stats(2026)
                two = ar.collect_article_stats(2026)
            finally:
                ar.OUTPUT_ROOT = old_root
            for stats in (one, two):
                self.assertEqual(stats['total_articles'], 2)
                self.assertEqual(stats['monthly_count'][0], 1)
                self.assertEqual(stats['monthly_count'][1], 1)
                self.assertEqual(stats['topic_totals'], {'AI': 1, '新闻': 1})
                self.assertEqual(dict(stats['top_sources']), {'号A': 1, '号B': 1})


if __name__ == '__main__':
    unittest.main()
