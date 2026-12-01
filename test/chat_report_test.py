"""chat_report 的纯函数：has_tasks / fmt_time / fmt_date（EXP-044）。

has_tasks 是"值不值得让 AI 分析这段对话"的快速预筛，它的三个过滤条件——只看对方、
只看文本、每条只取前 100 字——都不是显而易见的，所以逐条钉住，免得以后改代码时
不知道自己在改什么。
"""
import sys
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
import chat_report  # noqa: E402


def msg(content, is_self=False, type_=1):
    return {'content': content, 'is_self': is_self, 'type': type_}


class HasTasksTests(unittest.TestCase):
    def test_keyword_from_other_side(self):
        self.assertTrue(chat_report.has_tasks([msg('能帮忙看一下吗')]))

    def test_own_message_ignored(self):
        # 自己说"帮忙"不算"对方在提任务"
        self.assertFalse(chat_report.has_tasks([msg('我来帮忙', is_self=True)]))

    def test_non_text_ignored(self):
        self.assertFalse(chat_report.has_tasks([msg('帮忙', type_=2)]))

    def test_only_first_100_chars_scanned(self):
        # 关键词落在第 101 字之后 → 被 content[:100] 截掉，这是刻意的快速预筛
        long_then_kw = 'x' * 100 + '帮忙'
        self.assertFalse(chat_report.has_tasks([msg(long_then_kw)]))
        # 关键词在前 100 字内 → 命中
        kw_then_long = '帮忙' + 'x' * 100
        self.assertTrue(chat_report.has_tasks([msg(kw_then_long)]))

    def test_question_mark_counts(self):
        self.assertTrue(chat_report.has_tasks([msg('在吗？')]))

    def test_empty(self):
        self.assertFalse(chat_report.has_tasks([]))


class FormatTimeTests(unittest.TestCase):
    def test_date_uses_utc_plus_8(self):
        # 0 是 1970-01-01 08:00（UTC+8），日期仍是 1970-01-01
        self.assertEqual(chat_report.fmt_date(0), '1970-01-01')
        # 86399 秒 = 本地 1970-01-02 07:59:59（不是 1 号——UTC+8 加上了 8 小时）
        self.assertEqual(chat_report.fmt_date(86400 - 1), '1970-01-02')

    def test_time_shape(self):
        out = chat_report.fmt_time(0)
        self.assertRegex(out, r'^\d{2}-\d{2} \d{2}:\d{2}$')
        self.assertEqual(out, '01-01 08:00')


if __name__ == '__main__':
    unittest.main()
