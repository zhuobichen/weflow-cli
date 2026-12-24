"""年度报告（scripts/annual_report.py，P2-2）：结构化 JSON 统计、跨字段口径、模板主题、
JSON 模式不调用 AI、坏模板/坏年份给明确失败信封。全部合成数据/内存库，不碰真实微信。
"""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import sqlite3
import sys
import tempfile
import types
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('annual_report', SCRIPTS / 'annual_report.py')
with patch.dict(sys.modules, {'sqlcipher3': types.SimpleNamespace(dbapi2=sqlite3)}):
    ar = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ar)

TZ = timezone(timedelta(hours=8))


def ts(y, m, d, h, mi=0):
    return int(datetime(y, m, d, h, mi, tzinfo=TZ).timestamp())


def make_conn():
    conn = sqlite3.connect(':memory:')
    conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
    conn.execute('INSERT INTO Name2Id VALUES (?, 1)', ('wxid_self',))
    conn.execute('INSERT INTO Name2Id VALUES (?, 1)', ('wxid_peer',))
    conn.execute('INSERT INTO Name2Id VALUES (?, 1)', ('123@chatroom',))
    for talker in ('wxid_peer', '123@chatroom'):
        tbl = 'Msg_' + hashlib.md5(talker.encode()).hexdigest()
        conn.execute(f'CREATE TABLE {tbl} (local_id INTEGER, create_time INTEGER, '
                     'real_sender_id INTEGER, local_type INTEGER, message_content TEXT)')
    peer = 'Msg_' + hashlib.md5(b'wxid_peer').hexdigest()
    group = 'Msg_' + hashlib.md5(b'123@chatroom').hexdigest()
    rows_peer = [
        (1, ts(2026, 1, 1, 23, 0), 2, 1, '晚上好 [微笑]'),
        (2, ts(2026, 1, 1, 23, 0) + 30, 1, 1, '收到'),
        (3, ts(2026, 1, 2, 1, 0), 2, 3, '<img/>'),
        (4, ts(2026, 1, 2, 1, 5), 1, 1, 'ok [赞]'),
        (5, ts(2026, 1, 3, 10, 0), 2, 49, '<msg><appmsg><title>文件.pdf</title><type>6</type></appmsg></msg>'),
        (6, ts(2026, 1, 5, 10, 0), 2, 1, '第5天'),
        (7, ts(2026, 1, 1, 23, 10), 2, 1, '再来一条'),
    ]
    for row in rows_peer:
        conn.execute(f'INSERT INTO {peer} VALUES (?,?,?,?,?)', row)
    conn.execute(f'INSERT INTO {group} VALUES (?,?,?,?,?)', (1, ts(2026, 2, 3, 9, 0), 2, 1, '群里 [赞]'))
    conn.commit()
    return conn


class AnnualStatsTests(unittest.TestCase):
    def test_structured_stats(self):
        conn = make_conn()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
        try:
            name_map = {'wxid_peer': '联系人A', '123@chatroom': '示例群', 'wxid_self': '我'}
            stats = ar.collect_chat_stats_multi([conn], 2026, name_map, self_id=1)
        finally:
            ar.decode_content = orig
            conn.close()
        self.assertEqual(stats['total_msgs'], 8)
        self.assertEqual(stats['active_days'], 5)
        self.assertEqual(stats['longest_streak_days'], 3)
        self.assertEqual(stats['monthly'][0], 7)
        self.assertEqual(stats['monthly'][1], 1)
        self.assertEqual(stats['peak_month'], 1)
        self.assertEqual(stats['peak_hour'], 23)
        self.assertEqual(stats['peak_day'], {'date': '2026-01-01', 'messages': 3})
        self.assertAlmostEqual(stats['night_owl_ratio'], 0.25)
        self.assertEqual(stats['by_type'].get('text'), 6)
        self.assertEqual(stats['by_type'].get('image'), 1)
        self.assertEqual(stats['by_type'].get('app'), 1)
        self.assertEqual(stats['top_chats'][0], ('联系人A', 7))
        self.assertEqual(stats['top_group_chats'][0], ('示例群', 1))
        emojis = dict(stats['top_emojis'])
        self.assertIn('[微笑]', emojis)
        self.assertIn('[赞]', emojis)
        self.assertEqual(stats['reply_latency'], {'avg_seconds': 165.0, 'median_seconds': 165.0, 'samples': 2})
        self.assertEqual(len(stats['heatmap']), 7)
        self.assertTrue(all(len(row) == 24 for row in stats['heatmap']))
        self.assertEqual(sum(sum(row) for row in stats['heatmap']), 8)
        self.assertEqual(stats['peak_weekday'], datetime(2026, 1, 1).weekday())
        self.assertEqual(stats['skipped_shards'], [])

    def test_reply_latency_null_without_self_id(self):
        conn = make_conn()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
        try:
            stats = ar.collect_chat_stats_multi([conn], 2026, {}, self_id=None)
        finally:
            ar.decode_content = orig
            conn.close()
        self.assertIsNone(stats['reply_latency'])


class TemplateTests(unittest.TestCase):
    def test_apply_template_injects_and_validates(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / 'demo.html').write_text('<style>body{color:red}</style>', encoding='utf-8')
            (folder / 'empty.html').write_text('', encoding='utf-8')
            out = ar.apply_template('<html><head></head><body></body></html>', 'demo', folder)
            self.assertIn('<style>body{color:red}</style>', out)
            self.assertIn('</head>', out)
            self.assertEqual(ar.apply_template('<head></head>', 'empty', folder), '<head></head>')
            with self.assertRaises(ValueError):
                ar.apply_template('<head></head>', '../evil', folder)
            with self.assertRaises(ValueError):
                ar.apply_template('<head></head>', 'missing', folder)

    def test_bundled_templates_exist(self):
        folder = SCRIPTS / 'data' / 'annual_templates'
        for name in ('classic', 'minimal', 'dark',
                     'warm-editorial', 'swiss-mono', 'linear-bento',
                     'precision-data', 'song-block', 'tanaka'):
            self.assertTrue((folder / (name + '.html')).is_file(), name)
            if name not in ('classic',):
                self.assertIn('<style>', (folder / (name + '.html')).read_text(encoding='utf-8'), name)


class MainModeTests(unittest.TestCase):
    def _run(self, argv):
        out = io.StringIO()
        with patch.object(ar, 'load_config', return_value={}), \
             patch.object(ar, 'get_api_key', return_value='dummy-key'), \
             patch.object(ar, 'generate_ai_summary', side_effect=AssertionError('JSON 模式不应调用 AI')), \
             patch.object(sys, 'argv', ['annual_report.py'] + argv), \
             contextlib.redirect_stdout(out):
            code = ar.main()
        return code, out.getvalue()

    def test_json_mode_no_ai_no_file(self):
        code, text = self._run(['2026', '--format', 'json', '--api-key', 'dummy', '--output', '/nonexistent/x.html'])
        self.assertEqual(code, 0)
        data = json.loads(text.strip().splitlines()[-1])
        self.assertTrue(data['success'])
        self.assertEqual(data['schema'], 'weflow-annual-report/v1')
        self.assertEqual(data['year'], 2026)
        self.assertEqual(data['total_msgs'], 0)
        self.assertIn('skipped_shards', data)
        self.assertFalse(Path('/nonexistent/x.html').exists())

    def test_bad_year_and_bad_template_fail_with_envelope(self):
        code, text = self._run(['1800', '--format', 'json'])
        self.assertEqual(code, 1)
        data = json.loads(text.strip().splitlines()[-1])
        self.assertFalse(data['success'])
        self.assertEqual(data['code'], 'ANNUAL_REPORT_FAILED')
        code, text = self._run(['2026', '--template', '../evil'])
        self.assertEqual(code, 1)
        data = json.loads(text.strip().splitlines()[-1])
        self.assertFalse(data['success'])
        self.assertEqual(data['code'], 'ANNUAL_REPORT_FAILED')


if __name__ == '__main__':
    unittest.main()
