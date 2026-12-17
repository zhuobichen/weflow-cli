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


class CoverageCaveatTests(unittest.TestCase):
    """零命中的输出必须带上覆盖率与"没找到 ≠ 不存在"的提醒。

    coverage 是全库 FTS 覆盖率，不是本次查询的召回率；percent=100 也不该说"完整检索"。
    """

    def test_full_coverage_still_does_not_claim_complete_retrieval(self):
        line = sm._coverage_caveat({'indexed': 1000, 'total': 1000, 'percent': 100.0, 'note': 'x'})
        self.assertNotIn('完整', line)
        self.assertIn('不是本次查询的召回率', line)
        self.assertIn('未命中不能证明', line)

    def test_unknown_coverage_is_named(self):
        line = sm._coverage_caveat({'indexed': 0, 'total': None, 'percent': None})
        self.assertIn('覆盖未知', line)
        self.assertIn('未命中不能证明', line)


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

    def test_nested_three_levels_expand(self):
        # 三层嵌套必须每层都展开；旧版 MAX_FORWARD_DEPTH=2 会让第三层直接消失且无任何标记。
        def layer(n, inner=''):
            items = '<dataitem><datatitle>L%d-a</datatitle></dataitem>' % n
            if inner:
                items = ('<dataitem><datatitle>L%d-nested</datatitle><recorditem><recordinfo>%s'
                         '</recordinfo></recorditem></dataitem>' % (n, inner)) + items
            return '<recorditem><recordinfo><title>t</title>' + items + '</recordinfo></recorditem>'

        items = sm.parse_forward(layer(3, layer(2, layer(1))))
        self.assertEqual(len(items), 2)
        second = items[0]['items']
        third = second[0]['items']
        self.assertEqual([i['title'] for i in third], ['L1-a'])

    def test_absurd_depth_is_marked_not_silently_dropped(self):
        # 护栏触发时必须留标记：静默丢数据是最不能接受的失败方式
        def layer(n, inner=''):
            items = '<dataitem><datatitle>L%d-a</datatitle></dataitem>' % n
            if inner:
                items = ('<dataitem><datatitle>L%d-nested</datatitle><recorditem><recordinfo>%s'
                         '</recordinfo></recorditem></dataitem>' % (n, inner)) + items
            return '<recorditem><recordinfo><title>t</title>' + items + '</recordinfo></recorditem>'

        deep = layer(1)
        for n in range(2, 42):
            deep = layer(n, deep)
        items = sm.parse_forward(deep)
        self.assertTrue(items)
        self.assertEqual(items[0].get('truncated'), 'depth')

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

class SearchSqlTest(unittest.TestCase):
    """用临时 SQLite 冒充 FTS 库，验 OR/AND 与排序语义（不碰真实数据）。"""

    def setUp(self):
        import sqlite3, tempfile
        self.tmp = tempfile.NamedTemporaryFile(suffix='.db', delete=False)
        self.tmp.close()
        self.conn = sqlite3.connect(self.tmp.name)
        c = self.conn.cursor()
        c.execute('CREATE TABLE message_fts_v4_0 (acontent TEXT, message_local_id INTEGER, '
                  'session_id INTEGER, create_time INTEGER, local_type INTEGER)')
        c.execute('CREATE TABLE name2id (rowid INTEGER PRIMARY KEY, username TEXT)')
        c.execute("INSERT INTO name2id VALUES (1, 'wxid_a')")
        rows = [
            ('会议 招聘 都提到', 1, 1, 100, 1),
            ('只有会议', 2, 1, 200, 1),
            ('只有招聘', 3, 1, 300, 1),
            ('都没有', 4, 1, 400, 1),
        ]
        c.executemany('INSERT INTO message_fts_v4_0 VALUES (?,?,?,?,?)', rows)
        self.conn.commit()

    def tearDown(self):
        import os
        self.conn.close()
        os.unlink(self.tmp.name)

    def test_or_returns_union(self):
        rows, _, _ = sm.search(self.conn, ['会议', '招聘'], None, None, 10)
        self.assertEqual(len(rows), 3)

    def test_all_requires_every_term(self):
        rows, _, _ = sm.search(self.conn, ['会议', '招聘'], None, None, 10, all_words=True)
        self.assertEqual(len(rows), 1)
        self.assertIn('都提到', rows[0]['content'])

    def test_time_sort_is_default(self):
        rows, _, _ = sm.search(self.conn, ['会议'], None, None, 10)
        self.assertEqual([r['time'] for r in rows], [200, 100])

    def test_relevance_prefers_more_term_hits(self):
        rows, _, _ = sm.search(self.conn, ['会议', '招聘'], None, None, 10, sort_by='relevance')
        self.assertIn('都提到', rows[0]['content'])


if __name__ == '__main__':
    unittest.main()
