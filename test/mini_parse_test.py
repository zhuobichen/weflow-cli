"""`extras mini` 的解析与聚合（2026-12-09）。

小程序消息是 AppMsg 子类型 33：标题就是卡片标题（小程序名/活动名），`<des>` 多数为空。
两处要钉住的口径：

1. **占位文案不是标题**：部分版本把卡片写成「当前版本不支持展示该内容」「请升级至最新版本」，
   那是能力提示，不是小程序名——按「无标题」计，不参与标题榜。
2. **不去重**：同一张卡片转发两次是两次分享，是真实行为；去重会把热度榜做假。
"""
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('mini', SCRIPTS / 'mini.py')
mini = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mini)


def card(title='班长竞选', des=''):
    return ('<msg><appmsg><title><![CDATA[%s]]></title>'
            '<des><![CDATA[%s]]></des><type>33</type></appmsg></msg>' % (title, des))


class ParseMiniTest(unittest.TestCase):
    def test_title_extracted(self):
        info = mini.parse_mini(card('班长竞选'))
        self.assertEqual(info['title'], '班长竞选')

    def test_placeholder_title_is_treated_as_missing(self):
        for text in ('当前版本不支持展示该内容，请升级至最新版本。', '请升级至最新版本', '内容无法显示'):
            info = mini.parse_mini(card(text))
            self.assertEqual(info['title'], '', '能力提示不是小程序名：%s' % text)

    def test_garbage_is_safe(self):
        self.assertEqual(mini.parse_mini('<not xml')['title'], '')
        self.assertEqual(mini.parse_mini(None)['title'], '')


class SummariseTest(unittest.TestCase):
    def row(self, title, peer='甲', direction='in', when=1_800_000_000):
        return {'time': when, 'title': title, 'note': '', 'peer': peer, 'direction': direction}

    def test_ranking_by_count_and_unknown_bucket(self):
        rows = [
            self.row('A'), self.row('A'), self.row('B'),
            self.row(''),  # 无标题 → （无标题）一栏
        ]
        summary = mini.summarise(rows, top=5)
        self.assertEqual(summary['count'], 4)
        self.assertEqual(summary['uniqueTitles'], 3)
        self.assertEqual(summary['topTitles'][0], {'title': 'A', 'count': 2})
        self.assertIn({'title': '（无标题）', 'count': 1}, summary['topTitles'])

    def test_duplicates_are_not_merged(self):
        rows = [self.row('同一个小程序'), self.row('同一个小程序')]
        self.assertEqual(mini.summarise(rows, top=5)['topTitles'][0]['count'], 2,
                         '同一张卡片分享两次是两次，不许去重')

    def test_direction_counts(self):
        rows = [self.row('A', direction='out'), self.row('A', direction='in')]
        summary = mini.summarise(rows, top=5)
        self.assertEqual((summary['outCount'], summary['inCount']), (1, 1))


if __name__ == '__main__':
    unittest.main()
