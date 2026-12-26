"""B3 残留：--rss-feeds-file 默认跟随 output_root，而不是仓库/包内的 output/。

自定义 WEFLOW_OUTPUT_DIR 的用户之前仍会读仓库 output/rss-feeds.json（真实源），
导致离线日报用例/自定义输出目录带入无关订阅源。显式相对路径仍锚仓库根，
显式绝对路径原样使用。
"""
import json
import os
import tempfile
import unittest
from pathlib import Path

import sys
SCRIPTS = Path(__file__).resolve().parent.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import biz_daily
import rss_feed


class RssFeedsDefaultTest(unittest.TestCase):
    def test_default_follows_output_root_and_explicit_paths_keep_their_anchor(self):
        old = os.environ.get('WEFLOW_OUTPUT_DIR')
        try:
            with tempfile.TemporaryDirectory() as tmp:
                os.environ['WEFLOW_OUTPUT_DIR'] = tmp
                (Path(tmp) / 'rss-feeds.json').write_text(
                    json.dumps({'feeds': ['https://example.invalid/feed.xml']}), encoding='utf-8')
                resolved = biz_daily.resolve_rss_feeds_file(None)
                self.assertEqual(os.path.normcase(resolved), os.path.normcase(os.path.join(tmp, 'rss-feeds.json')))
                self.assertEqual(rss_feed.load_rss_feeds(resolved, _warn=lambda *_: None),
                                 ['https://example.invalid/feed.xml'],
                                 'the default path must actually find the custom output root list')

                rel = biz_daily.resolve_rss_feeds_file('custom/feeds.json')
                self.assertEqual(os.path.normcase(rel),
                                 os.path.normcase(os.path.join(str(SCRIPTS.parent), 'custom', 'feeds.json')))
                absolute = os.path.join(tmp, 'explicit.json')
                self.assertEqual(biz_daily.resolve_rss_feeds_file(absolute), absolute)
        finally:
            if old is None:
                os.environ.pop('WEFLOW_OUTPUT_DIR', None)
            else:
                os.environ['WEFLOW_OUTPUT_DIR'] = old


if __name__ == '__main__':
    unittest.main()
