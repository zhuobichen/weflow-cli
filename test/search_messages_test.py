"""search_messages.py 的纯函数部分：查询切分、时间解析、媒体/转发识别。

不碰真实库：这些函数都不需要数据库，用合成文本即可。真实的检索行为在
`docs/TESTING.md` 的 T2 环境里验证（库副本 + 临时 HOME）。
"""
from __future__ import annotations

import importlib.util
import pathlib
import sys
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('search_messages', SCRIPTS / 'search_messages.py')
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)


class TermsTest(unittest.TestCase):
    def test_splits_and_dedupes(self):
        self.assertEqual(sm._terms('部署 上线 部署'), ['部署', '上线'])

    def test_fullwidth_space_counts_as_separator(self):
        # 中文输入法打出来的全角空格很常见，不处理会把整句当成一个词
        self.assertEqual(sm._terms('合同\u3000违约'), ['合同', '违约'])

    def test_empty_is_empty(self):
        self.assertEqual(sm._terms('   '), [])


class TimeTest(unittest.TestCase):
    def test_relative_days(self):
        self.assertEqual(sm._since_to_epoch('30d', now=1_000_000), 1_000_000 - 30 * 86400)

    def test_relative_hours_and_weeks(self):
        self.assertEqual(sm._since_to_epoch('12h', now=1_000_000), 1_000_000 - 12 * 3600)
        self.assertEqual(sm._since_to_epoch('2w', now=1_000_000), 1_000_000 - 2 * 604800)

    def test_absolute_date(self):
        self.assertIsInstance(sm._since_to_epoch('2026-01-01'), int)

    def test_until_includes_the_whole_day(self):
        # "到今天" 必须含当天：否则用户在 18:00 查今天，一条也拿不到
        start = sm._since_to_epoch('2026-01-01')
        end = sm._until_to_epoch('2026-01-01')
        self.assertGreater(end - start, 86000)

    def test_garbage_is_rejected(self):
        with self.assertRaises(SystemExit):
            sm._since_to_epoch('上周')


class MediaTest(unittest.TestCase):
    def test_detects_kind_from_parsed_marker(self):
        self.assertEqual(sm.media_kind('[图片]')['kind'], '图片')
        self.assertEqual(sm.media_kind('[文件] 报表.xlsx')['kind'], '文件')
        self.assertEqual(sm.media_kind('[语音]')['kind'], '语音')

    def test_plain_text_has_no_media(self):
        self.assertIsNone(sm.media_kind('晚上七点开会'))

    def test_empty_is_none(self):
        self.assertIsNone(sm.media_kind(''))


class ForwardTest(unittest.TestCase):
    def test_parses_recorditem_titles(self):
        raw = ('<recorditem><dataitem><title>第一条</title><desc>a</desc></dataitem>'
               '<dataitem><title>第二条</title></dataitem></recorditem>')
        items = sm.parse_forward(raw)
        self.assertEqual([i['title'] for i in items], ['第一条', '第二条'])

    def test_real_wechat_shape_uses_datadesc(self):
        # 2026-12-03 从真实库里取到的结构：记录条目用 datadesc/sourcename/sourcetime，
        # 而且整段 XML 是**转义**过的（&lt;recordinfo&gt;）。只认 title/desc 会一条都解不出。
        raw = ('<appmsg><type>19</type><title>群聊的聊天记录</title>'
               '<recorditem>&lt;recordinfo&gt;&lt;title&gt;群聊的聊天记录&lt;/title&gt;'
               '&lt;datalist count="2"&gt;'
               '&lt;dataitem datatype="1"&gt;&lt;datadesc&gt;正文甲&lt;/datadesc&gt;'
               '&lt;sourcename&gt;黄诚&lt;/sourcename&gt;&lt;sourcetime&gt;2025-09-09 09:59:46&lt;/sourcetime&gt;&lt;/dataitem&gt;'
               '&lt;dataitem datatype="1"&gt;&lt;datatitle&gt;研究生准入.doc&lt;/datatitle&gt;'
               '&lt;sourcename&gt;黄诚&lt;/sourcename&gt;&lt;/dataitem&gt;'
               '&lt;/datalist&gt;&lt;/recordinfo&gt;</recorditem></appmsg>')
        items = sm.parse_forward(raw)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]['desc'], '正文甲')
        self.assertEqual(items[0]['source'], '黄诚')
        self.assertEqual(items[0]['time'], '2025-09-09 09:59:46')
        self.assertEqual(items[1]['title'], '研究生准入.doc')

    def test_escaped_and_plain_both_work(self):
        plain = '<recorditem><dataitem><title>甲</title></dataitem></recorditem>'
        escaped = ('<recorditem>&lt;recordinfo&gt;&lt;dataitem&gt;&lt;title&gt;甲&lt;/title&gt;'
                   '&lt;/dataitem&gt;&lt;/recordinfo&gt;</recorditem>')
        self.assertEqual([i['title'] for i in sm.parse_forward(plain)], ['甲'])
        self.assertEqual([i['title'] for i in sm.parse_forward(escaped)], ['甲'])

    def test_depth_is_capped(self):
        # 嵌套超过上限就停，避免恶意/异常结构的递归爆栈
        deep = '<recorditem>' * 6
        self.assertIsInstance(sm.parse_forward(deep * 3), list)

    def test_preview_marks_forward_without_items(self):
        fwd = sm.forward_preview('[合并转发] 聊天记录', '')
        self.assertIsNotNone(fwd)
        self.assertIn('preview', fwd)

    def test_plain_text_is_not_forward(self):
        self.assertIsNone(sm.forward_preview('普通消息', ''))


class CleanTest(unittest.TestCase):
    def test_strips_tags_and_unescapes(self):
        self.assertEqual(sm._clean('<a>你好</a>&amp;世界'), '你好 &世界')

    def test_collapses_whitespace(self):
        self.assertEqual(sm._clean('a\n\n  b'), 'a b')



class TalkerTest(unittest.TestCase):
    def test_comma_and_repeat(self):
        self.assertEqual(sm._parse_talkers(['环境学院, 老表']), ['环境学院', '老表'])
        self.assertEqual(sm._parse_talkers(['a', 'b,c']), ['a', 'b', 'c'])

    def test_env_used_when_cli_empty(self):
        self.assertEqual(sm._parse_talkers([], '环境学院'), ['环境学院'])

    def test_cli_wins_over_env(self):
        self.assertEqual(sm._parse_talkers(['老表'], '环境学院'), ['老表'])

    def test_dedupes_and_trims(self):
        self.assertEqual(sm._parse_talkers([' a , a ,b ']), ['a', 'b'])



if __name__ == '__main__':
    unittest.main()
