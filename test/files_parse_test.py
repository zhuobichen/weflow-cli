"""`extras files` 的解析与聚合（2026-12-09）。

文件消息（AppMsg 6）在导出里只有 `[文件] 文件名`，没有可查询的汇总；这一类本机实测 2,088 条，
比小程序还多。聊天记录卡片（19）不是文件，单独计数、不进后缀榜。
"""
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('files', SCRIPTS / 'files.py')
files = importlib.util.module_from_spec(spec)
spec.loader.exec_module(files)


def payload(title):
    return '<msg><appmsg><title><![CDATA[%s]]></title><type>6</type></appmsg></msg>' % title


class ParseFileTest(unittest.TestCase):
    def test_extension_is_lowercased(self):
        self.assertEqual(files.parse_file(payload('报告.PDF'))['ext'], 'pdf')

    def test_no_extension_is_not_guessed(self):
        self.assertEqual(files.parse_file(payload('无后缀文件'))['ext'], '-',
                         '没有后缀就写 -，不许猜一个类型')

    def test_placeholder_is_not_a_name(self):
        self.assertEqual(files.parse_file(payload('当前版本不支持展示该内容'))['name'], '')

    def test_garbage_is_safe(self):
        self.assertEqual(files.parse_file(None)['ext'], '-')


class SummariseTest(unittest.TestCase):
    def row(self, kind, ext, peer='甲', direction='in'):
        return {'time': 1, 'kind': kind, 'ext': ext, 'peer': peer, 'direction': direction}

    def test_chat_records_excluded_from_extension_rank(self):
        rows = [self.row('文件', 'pdf'), self.row('文件', 'pdf'), self.row('聊天记录', '-')]
        summary = files.summarise(rows, top=5)
        self.assertEqual(summary['files'], 2)
        self.assertEqual(summary['chatRecords'], 1)
        self.assertEqual(summary['topExts'], [{'ext': 'pdf', 'count': 2}])

    def test_sender_rank_counts_both_kinds(self):
        rows = [self.row('文件', 'pdf', peer='甲'), self.row('聊天记录', '-', peer='甲')]
        self.assertEqual(files.summarise(rows, top=5)['topSenders'], [{'peer': '甲', 'count': 2}])

    def test_direction_counts(self):
        rows = [self.row('文件', 'pdf', direction='out'), self.row('文件', 'pdf', direction='in')]
        summary = files.summarise(rows, top=5)
        self.assertEqual((summary['outCount'], summary['inCount']), (1, 1))


if __name__ == '__main__':
    unittest.main()
