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


def make_many_sessions(count):
    """One message per synthetic session, so the 201st table is the one old code dropped."""
    conn = sqlite3.connect(':memory:')
    conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
    for i in range(count):
        label = f'sample{i}'
        conn.execute('INSERT INTO Name2Id VALUES (?, 1)', (label,))
        table = 'Msg_' + hashlib.md5(label.encode()).hexdigest()
        conn.execute(f'CREATE TABLE {table} (create_time INTEGER, real_sender_id INTEGER, '
                     'local_type INTEGER, message_content TEXT)')
        conn.execute(f'INSERT INTO {table} VALUES (?,?,?,?)', (ts(2026, 2, 1, 9) + i, 1, 1, '示例消息'))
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

    def test_upgraded_dimensions_and_integrity(self):
        conn = make_conn()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
        try:
            stats = ar.collect_chat_stats_multi([conn], 2026, {'wxid_peer': '联系人A', '123@chatroom': '示例群'}, self_id=1)
            self.assertEqual(stats['sent'], 2)
            self.assertEqual(stats['received'], 6)
            self.assertEqual(stats['unknown_sender'], 0)
            self.assertEqual(sum(d['total'] for d in stats['daily']), 8)
            self.assertEqual(sum(m['total'] for m in stats['monthly_activity']), 8)
            self.assertEqual(sum(stats['quarterly']), 8)
            self.assertEqual(stats['extensions']['voice']['status'], 'ok')
            self.assertIn('text', stats['type_percent'])
            self.assertIn('self', stats['reply_buckets'])
            self.assertEqual(stats['extensions']['voice']['count'], 0)
            self.assertEqual(stats['first_message']['date'], '2026-01-01')
            self.assertEqual(stats['last_message']['date'], '2026-02-03')
            self.assertEqual(len(stats['monthly_top_chats']), 12)
            self.assertEqual(stats['monthly_top_chats'][0]['items'][0]['name'], '联系人A')
            # 未映射显示名的 wxid_* 不进入月度榜单（与 top_* 同一口径）
            unnamed = ar.collect_chat_stats_multi([conn], 2026, {}, self_id=1, top=15)
            self.assertTrue(all(not it['name'].startswith('wxid_') for m in unnamed['monthly_top_chats'] for it in m['items']))
            self.assertEqual(stats['emoji_total'], 3)
            self.assertEqual(stats['calendar_days'], 365)
            self.assertEqual(stats['avg_per_active_day'], 1.6)
            self.assertIsInstance(stats['word_cloud'], list)
            self.assertIn('自动抽取', stats['word_cloud_scope'])
            off = ar.collect_chat_stats_multi([conn], 2026, {'wxid_peer': '联系人A'}, self_id=1, word_cloud=False)
            self.assertEqual(off['word_cloud'], [])
            self.assertIn('--no-word-cloud', off['word_cloud_scope'])
            self.assertFalse(ar.compute_integrity(stats)['ok'] is False)
            self.assertTrue(ar.compute_integrity({'total_msgs': 5, 'sent': 1, 'received': 1,
                                                  'unknown_sender': 0, 'monthly_activity': [],
                                                  'daily': []})['ok'] is False)
        finally:
            ar.decode_content = orig
            conn.close()

    def test_chat_filter_and_date_range(self):
        conn = make_conn()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
        try:
            one = ar.collect_chat_stats_multi([conn], 2026, {'wxid_peer': '联系人A'}, self_id=1, chat_filter='wxid_peer')
            self.assertEqual(one['total_msgs'], 7)
            self.assertEqual(one['top_group_chats'], [])
            two = ar.collect_chat_stats_multi([conn], 2026, {'wxid_peer': '联系人A'}, self_id=1,
                                              start_ts=ts(2026, 1, 1, 0), end_ts=ts(2026, 1, 3, 0))
            self.assertEqual(two['total_msgs'], 5)
            self.assertEqual(two['active_days'], 2)
        finally:
            ar.decode_content = orig
            conn.close()

    def test_self_id_accepts_account_suffix(self):
        conn = make_conn()
        try:
            self.assertEqual(ar._find_self_id(conn, 'wxid_peer_abcd'), 2)
            self.assertIsNone(ar._find_self_id(conn, 'wxid_missing_abcd'))
        finally:
            conn.close()

    def test_emoji_chat_only_and_assets(self):
        conn = sqlite3.connect(':memory:')
        try:
            conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
            conn.execute('INSERT INTO Name2Id VALUES (?, 1)', ('wxid_peer',))
            tbl = 'Msg_' + hashlib.md5(b'wxid_peer').hexdigest()
            conn.execute(f'CREATE TABLE {tbl} (create_time INTEGER, real_sender_id INTEGER, '
                         'local_type INTEGER, message_content TEXT)')
            conn.execute(f'INSERT INTO {tbl} VALUES (?,?,?,?)', (ts(2026, 1, 1, 10), 2, 1, '聊天 [呲牙] [Awesome] [图片]'))
            conn.execute(f'INSERT INTO {tbl} VALUES (?,?,?,?)',
                         (ts(2026, 1, 2, 10), 2, 49, '<appmsg>[示例广告商品]</appmsg>'))
            conn.commit()
            stats = ar.collect_chat_stats_multi([conn], 2026, {'wxid_peer': '联系人A'}, self_id=1)
            emojis = dict(stats['top_emojis'])
            self.assertIn('[呲牙]', emojis)
            self.assertIn('[Awesome]', emojis, '官方 ASCII 名表情不能被中文启发式误杀')
            self.assertNotIn('[图片]', emojis)
            self.assertNotIn('[示例广告商品]', emojis)
            ar.attach_emoji_assets(stats)
            asset = stats['emoji_assets']['[呲牙]']
            self.assertEqual(asset['kind'], 'image')
            self.assertTrue(asset['src'].startswith('data:image/png;base64,'))
            self.assertEqual(stats['emoji_assets']['[Awesome]']['kind'], 'image')
        finally:
            conn.close()

    def test_sns_extension_uses_config_key_and_reads_cached_timeline(self):
        import types
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            fake_db = Path(tmp) / 'sns.db'
            fake_db.write_bytes(b'x')
            fake_conn = types.SimpleNamespace(close=lambda: None)
            payload = {'success': True, 'timeline': [
                {'create_time': ts(2026, 1, 1, 10), 'content': 'x', 'media_count': 1, 'username': 'wxid_peer'},
                {'create_time': ts(2026, 2, 1, 10), 'content': 'http://x', 'media_count': 0, 'username': 'friend'},
            ]}
            with patch.object(ar, 'decrypt_lock', lambda x: x), \
                 patch('nt_decrypt.connect_nt_db', return_value=(fake_conn, object())), \
                 patch('nt_decrypt.get_sns_timeline', return_value=payload):
                res = ar._collect_sns_extension(
                    {'snsDbPath': str(fake_db), 'snsKey': 'k', 'snsSalt': 's', 'wxid': 'wxid_peer_abcd'},
                    ts(2026, 1, 1, 0), ts(2027, 1, 1, 0))
            self.assertEqual(res['status'], 'ok')
            self.assertEqual(res['count'], 2)
            self.assertEqual(res['own_count'], 1)
            self.assertEqual(res['authors'], 2)
            self.assertEqual(res['with_text'], 2)
            self.assertEqual(res['with_media'], 1)
            self.assertEqual(res['with_link'], 1)
            self.assertEqual(res['months'].count(0), 10)

    def test_chat_filter_cannot_bypass_visibility(self):
        conn = make_many_sessions(201)
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw
        try:
            def collect(**kw):
                return ar.collect_chat_stats_multi([conn], 2026, {}, self_id=1, word_cloud=False, **kw)
            wl_last = {'mode': 'whitelist', 'allowed': {'sample200'}, 'blocked': set()}
            wl_first = {'mode': 'whitelist', 'allowed': {'sample0'}, 'blocked': set()}
            blacklist = {'mode': 'blacklist', 'allowed': set(), 'blocked': {'sample200'}}
            empty_wl = {'mode': 'whitelist', 'allowed': set(), 'blocked': set()}
            off = {'mode': 'off', 'allowed': set(), 'blocked': set()}
            self.assertEqual(collect(visibility_state=wl_last)['total_msgs'], 1)
            self.assertEqual(collect(visibility_state=wl_last, chat_filter='sample200')['total_msgs'], 1)
            # Asking for a hidden chat by name must not reveal its count.
            self.assertEqual(collect(visibility_state=wl_last, chat_filter='sample0')['total_msgs'], 0)
            self.assertEqual(collect(visibility_state=wl_first, chat_filter='sample200')['total_msgs'], 0)
            self.assertEqual(collect(visibility_state=blacklist, chat_filter='sample200')['total_msgs'], 0)
            self.assertEqual(collect(visibility_state=empty_wl)['total_msgs'], 0)
            self.assertEqual(collect(visibility_state=off)['total_msgs'], 201)
        finally:
            ar.decode_content = orig
            conn.close()

    def test_table_errors_and_empty_content_are_counted_not_silent(self):
        conn = sqlite3.connect(':memory:')
        conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
        for label in ('sample0', 'sample1', 'sample2', 'sample3'):
            conn.execute('INSERT INTO Name2Id VALUES (?, 1)', (label,))
        t0 = 'Msg_' + hashlib.md5(b'sample0').hexdigest()
        t1 = 'Msg_' + hashlib.md5(b'sample1').hexdigest()
        t2 = 'Msg_' + hashlib.md5(b'sample2').hexdigest()
        t3 = 'Msg_' + hashlib.md5(b'sample3').hexdigest()
        # sample0: one readable + one empty body (counted as empty, not as a message)
        conn.execute(f'CREATE TABLE {t0} (create_time INTEGER, real_sender_id INTEGER, local_type INTEGER, message_content TEXT)')
        conn.execute(f'INSERT INTO {t0} VALUES (?,?,?,?)', (ts(2026, 2, 1, 9), 1, 1, '示例消息'))
        conn.execute(f'INSERT INTO {t0} VALUES (?,?,?,?)', (ts(2026, 2, 1, 10), 1, 1, ''))
        conn.execute(f'CREATE TABLE {t1} (create_time INTEGER, real_sender_id INTEGER, local_type INTEGER, message_content TEXT)')
        conn.execute(f'INSERT INTO {t1} VALUES (?,?,?,?)', (ts(2026, 2, 2, 9), 1, 1, '另一条'))
        # sample2: queryable table but missing the expected columns -> query raises
        conn.execute(f'CREATE TABLE {t2} (create_time INTEGER)')
        conn.execute(f'INSERT INTO {t2} VALUES (?)', (ts(2026, 2, 3, 9),))
        # sample3: no Msg_ table at all -> skipped without being called "unreadable"
        conn.commit()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw
        try:
            stats = ar.collect_chat_stats_multi([conn], 2026, {}, self_id=1, word_cloud=False)
            self.assertEqual(stats['total_msgs'], 2)
            self.assertEqual(stats['empty_content_messages'], 1)
            self.assertEqual(stats['unreadable_tables'], 1)
            self.assertTrue(ar.compute_integrity(stats)['ok'])
            only_bad = ar.collect_chat_stats_multi([conn], 2026, {}, self_id=1, word_cloud=False,
                                                   chat_filter='sample2')
            self.assertEqual(only_bad['total_msgs'], 0)
            self.assertEqual(only_bad['unreadable_tables'], 1)
        finally:
            ar.decode_content = orig
            conn.close()

    def test_sessions_beyond_200_participate_but_still_obey_visibility(self):
        with contextlib.closing(sqlite3.connect(':memory:')) as db, \
                patch.object(ar, 'decode_content', side_effect=lambda raw: raw):
            db.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
            for i in range(201):
                label = f'sample{i}'
                db.execute('INSERT INTO Name2Id VALUES (?, 1)', (label,))
                table = 'Msg_' + hashlib.md5(label.encode()).hexdigest()
                db.execute(f'CREATE TABLE {table} (create_time INTEGER, real_sender_id INTEGER, '
                           'local_type INTEGER, message_content TEXT)')
                db.execute(f'INSERT INTO {table} VALUES (?,?,?,?)', (ts(2026, 2, 1, 9) + i, 1, 1, '示例消息'))

            def collect(**kwargs):
                return ar.collect_chat_stats_multi([db], 2026, {}, self_id=1, word_cloud=False, **kwargs)

            self.assertEqual(collect(chat_filter='sample200')['total_msgs'], 1)
            all_stats = collect()
            self.assertEqual(all_stats['total_msgs'], 201)
            self.assertTrue(ar.compute_integrity(all_stats)['ok'])
            visible = collect(visibility_state={'mode': 'whitelist', 'allowed': {'sample200'}, 'blocked': set()})
            self.assertEqual(visible['total_msgs'], 1)
            self.assertEqual(visible['top_contacts'], [('sample200', 1)])

    def test_read_visibility_filters_chat_stats_before_counting(self):
        conn = make_conn()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
        try:
            name_map = {'wxid_peer': '联系人A', '123@chatroom': '示例群', 'wxid_self': '我'}
            hidden = ar.collect_chat_stats_multi(
                [conn], 2026, name_map, self_id=1, word_cloud=False,
                visibility_state={'mode': 'blacklist', 'allowed': set(), 'blocked': {'wxid_peer'}})
            only_peer = ar.collect_chat_stats_multi(
                [conn], 2026, name_map, self_id=1, word_cloud=False,
                visibility_state={'mode': 'whitelist', 'allowed': {'wxid_peer'}, 'blocked': set()})
            none = ar.collect_chat_stats_multi(
                [conn], 2026, name_map, self_id=1, word_cloud=False,
                visibility_state={'mode': 'whitelist', 'allowed': set(), 'blocked': set()})
        finally:
            ar.decode_content = orig
            conn.close()
        self.assertEqual(hidden['total_msgs'], 1)
        self.assertEqual(hidden['top_contacts'], [('示例群', 1)])
        self.assertEqual(hidden['top_group_chats'], [('示例群', 1)])
        self.assertEqual(only_peer['total_msgs'], 7)
        self.assertEqual(only_peer['top_group_chats'], [])
        self.assertEqual(none['total_msgs'], 0)

    def test_rust_wordcloud_optional_parity(self):
        import rust_core
        if not rust_core.available():
            self.skipTest('rust core not built')
        import jieba
        texts = [
            'alpha beta alpha HTTPS://EXAMPLE.COM/Path WWW.FOO.COM',
            'alpha beta c++ c# foo_bar 3.5 5% v2.0 价格',
        ]
        res = rust_core.compute_word_cloud(
            texts, stopwords=ar._WORD_STOPWORDS, noise=ar._WORD_NOISE,
            excluded={'beta'}, url_pattern=ar._URL_RE.pattern,
            strip_chars=ar._WORD_STRIP)
        self.assertIsNotNone(res)
        words = {row['word']: row['count'] for row in res['words']}
        self.assertNotIn('beta', words)
        self.assertEqual(words.get('alpha'), 3)
        # M1: uppercase URL/domain must not leak into tokens
        for leaked in ('example', 'com', 'path', 'www'):
            self.assertNotIn(leaked, words)
        # M2: mixed punctuation/number tokens must match Python fullmatch
        self.assertEqual(res['engine'], 'jieba-rs')
        reference = dict(ar._python_word_counts(texts, jieba, {'beta'}))
        self.assertEqual(words, reference, 'Rust word cloud must match Python tokenization')

    def test_auto_excludes_ad_group(self):
        conn = sqlite3.connect(':memory:')
        try:
            conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
            for user in ('wxid_peer', '456@chatroom'):
                conn.execute('INSERT INTO Name2Id VALUES (?, 1)', (user,))
            for talker in ('wxid_peer', '456@chatroom'):
                tbl = 'Msg_' + hashlib.md5(talker.encode()).hexdigest()
                conn.execute(f'CREATE TABLE {tbl} (create_time INTEGER, real_sender_id INTEGER, '
                             'local_type INTEGER, message_content TEXT)')
            peer = 'Msg_' + hashlib.md5(b'wxid_peer').hexdigest()
            ad = 'Msg_' + hashlib.md5(b'456@chatroom').hexdigest()
            conn.execute(f'INSERT INTO {peer} VALUES (?,?,?,?)', (ts(2026, 1, 1, 10), 2, 1, '正常聊天'))
            for i in range(25):
                conn.execute(f'INSERT INTO {ad} VALUES (?,?,?,?)',
                             (ts(2026, 1, 2, 10, i), 2, 1, '好价领券 淘宝 下单 复制口令'))
            conn.commit()
            orig = ar.decode_content
            ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
            try:
                stats = ar.collect_chat_stats_multi(
                    [conn], 2026, {'wxid_peer': '联系人A', '456@chatroom': '示例好价福利群'}, self_id=1)
            finally:
                ar.decode_content = orig
            self.assertEqual(stats['total_msgs'], 1)
            self.assertEqual(len(stats['excluded_chats']), 1)
            self.assertEqual(stats['excluded_chats'][0]['messages'], 25)
            self.assertEqual(stats['excluded_chats'][0]['reason'], 'ad_group')
            self.assertEqual(stats['top_group_chats'], [])
            off = ar.collect_chat_stats_multi(
                [conn], 2026, {'wxid_peer': '联系人A', '456@chatroom': '示例好价福利群'},
                self_id=1, ad_filter=False)
            self.assertEqual(off['total_msgs'], 26)
            self.assertEqual(off['excluded_chats'], [])
        finally:
            conn.close()

    def test_top_limits_rankings(self):
        conn = make_conn()
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw if isinstance(raw, str) else ''
        try:
            stats = ar.collect_chat_stats_multi([conn], 2026, {'wxid_peer': '联系人A', '123@chatroom': '示例群'},
                                                self_id=1, top=1)
            self.assertLessEqual(len(stats['top_contacts']), 1)
            self.assertLessEqual(len(stats['top_emojis']), 1)
        finally:
            ar.decode_content = orig
            conn.close()

    def test_article_stats_respects_date_range(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for day in ('2026-01-05', '2026-02-05'):
                d = root / 'biz-daily' / day / 'AI'
                d.mkdir(parents=True)
                (d / 'a.md').write_text('---\nsource: 示例号\ntags: [AI]\n---\n正文', encoding='utf-8')
            old = ar.OUTPUT_ROOT
            ar.OUTPUT_ROOT = str(root)
            try:
                all_stats = ar.collect_article_stats(2026)
                self.assertEqual(all_stats['total_articles'], 2)
                one = ar.collect_article_stats(2026, ts(2026, 1, 1, 0), ts(2026, 2, 1, 0))
                self.assertEqual(one['total_articles'], 1)
                self.assertEqual(one['monthly_count'][0], 1)
                self.assertEqual(one['monthly_count'][1], 0)
            finally:
                ar.OUTPUT_ROOT = old

    def test_payments_respects_date_range(self):
        conn = sqlite3.connect(':memory:')
        try:
            conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
            conn.execute('INSERT INTO Name2Id VALUES (?, 1)', ('wxid_pay',))
            tbl = 'Msg_' + hashlib.md5(b'wxid_pay').hexdigest()
            conn.execute(f'CREATE TABLE {tbl} (create_time INTEGER, message_content TEXT)')
            conn.execute(f'INSERT INTO {tbl} VALUES (?, ?)', (ts(2026, 1, 10, 12), '￥1.00 收入'))
            conn.execute(f'INSERT INTO {tbl} VALUES (?, ?)', (ts(2026, 2, 10, 12), '￥2.00 收入'))
            conn.commit()
            one = ar.collect_payments(conn, 2026, ts(2026, 1, 1, 0), ts(2026, 2, 1, 0), TZ)
            self.assertEqual(one['total_count'], 1)
            self.assertEqual(one['monthly_income'][0], 1.0)
            self.assertEqual(one['monthly_income'][1], 0)
        finally:
            conn.close()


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
        self.assertNotIn('emoji_assets', data, 'JSON/MCP 不应携带 base64 表情图片')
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
        code, text = self._run(['2026', '--format', 'json', '--tz', 'bogus'])
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(text.strip().splitlines()[-1])['code'], 'ANNUAL_REPORT_FAILED')
        code, text = self._run(['2026', '--since', '2026-02-01', '--until', '2026-01-01', '--format', 'json'])
        self.assertEqual(code, 1)
        code, text = self._run(['2026', '--since', '2025-11-01', '--format', 'json'])
        self.assertEqual(code, 1)
        self.assertIn('必须落在 2026 年内', text)

    def test_ai_is_opt_in_for_html(self):
        sample_path = SCRIPTS / 'data' / 'annual_report_sample.json'
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'plain.html'
            with patch.object(ar, 'load_config', return_value={'deepseekApiKey': 'lock:configured'}):
                code, text = self._run(['2026', '--stats-json', str(sample_path), '--template', 'warm-editorial',
                                        '--output', str(out)])
            self.assertEqual(code, 0, text)
            self.assertTrue(out.is_file())

    def test_open_failures_survive_merge_with_readable_chat_stats(self):
        for failures in ([], [{'name': 'synthetic.db', 'reason': 'OPEN_FAILED'}]):
            with self.subTest(failures=failures), contextlib.closing(make_conn()) as db:
                source = types.SimpleNamespace(connect_message_shards_detailed=lambda *_: ([('sample', db)], failures))
                output = io.StringIO()
                argv = ['annual_report.py', '2026', '--format', 'json', '--chat', '联系人A', '--no-word-cloud']
                with patch.dict(sys.modules, {'nt_decrypt': source}), patch.object(sys, 'argv', argv), \
                     patch.object(ar, 'load_config', return_value={'ntDbPath': 'synthetic'}), \
                     patch.object(ar, 'get_name_map', return_value={'wxid_peer': '联系人A'}), \
                     patch.object(ar, 'decode_content', side_effect=lambda raw: raw), \
                     patch.object(ar, 'decrypt_lock', return_value=''), contextlib.redirect_stdout(output):
                    self.assertEqual(ar.main(), 0)
                result = json.loads(output.getvalue())
                self.assertEqual(result['total_msgs'], 7)
                self.assertEqual(result['skipped_shards'], failures)

    def test_open_failures_survive_with_201_sessions(self):
        failures = [{'name': 'a.db', 'reason': 'OPEN_FAILED'},
                    {'name': 'b.db', 'reason': 'OPEN_FAILED'}]
        for flags, expected in ((['--chat', 'sample200'], 1), ([], 201)):
            with self.subTest(flags=flags), contextlib.closing(make_many_sessions(201)) as db:
                source = types.SimpleNamespace(connect_message_shards_detailed=lambda *_: ([('sample', db)], failures))
                output = io.StringIO()
                argv = ['annual_report.py', '2026', '--format', 'json', '--no-word-cloud', *flags]
                with patch.dict(sys.modules, {'nt_decrypt': source}), patch.object(sys, 'argv', argv),                      patch.object(ar, 'load_config', return_value={'ntDbPath': 'synthetic'}),                      patch.object(ar, 'get_name_map', return_value={}),                      patch.object(ar, 'decode_content', side_effect=lambda raw: raw),                      patch.object(ar, 'decrypt_lock', return_value=''), contextlib.redirect_stdout(output):
                    self.assertEqual(ar.main(), 0)
                result = json.loads(output.getvalue())
                self.assertEqual(result['total_msgs'], expected)
                self.assertEqual(result['skipped_shards'], failures)
                self.assertTrue(result['integrity']['ok'])

    def test_default_template_is_rich_and_classic_stays_explicit(self):
        sample_path = SCRIPTS / 'data' / 'annual_report_sample.json'
        with tempfile.TemporaryDirectory() as tmp:
            default_out = Path(tmp) / 'default.html'
            code, text = self._run(['2026', '--stats-json', str(sample_path), '--skip-ai',
                                    '--output', str(default_out)])
            self.assertEqual(code, 0, text)
            page = default_out.read_text(encoding='utf-8')
            self.assertIn('id="weflow-report-data"', page, '默认应生成 rich 交互年报')
            self.assertIn('"initial_theme": "warm-editorial"', page)
            self.assertIn('"privacy_default": false', page)
            classic_out = Path(tmp) / 'classic.html'
            code, text = self._run(['2026', '--stats-json', str(sample_path), '--template', 'classic',
                                    '--skip-ai', '--output', str(classic_out)])
            self.assertEqual(code, 0, text)
            old_page = classic_out.read_text(encoding='utf-8')
            self.assertNotIn('id="weflow-report-data"', old_page, '显式 classic 应仍走旧模板')
            self.assertIn('<html', old_page)
            self.assertIn('本报告含真实联系人/公众号名称', old_page)

    def test_rich_presets_select_initial_theme_and_preserve_stats(self):
        sample_path = SCRIPTS / 'data' / 'annual_report_sample.json'
        sample = json.loads(sample_path.read_text(encoding='utf-8'))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'edition.html'
            for preset, theme in [('rich', 'warm-editorial'), ('rich-letter', 'warm-editorial'),
                                  ('rich-press', 'swiss-mono'), ('rich-orbit', 'linear-bento'),
                                  ('rich-atlas', 'precision-data'), ('rich-ink', 'song-block'),
                                  ('rich-pop', 'tanaka')]:
                with self.subTest(preset=preset):
                    code, text = self._run(['2026', '--stats-json', str(sample_path), '--template', preset,
                                            '--skip-ai', '--hide-names', '--output', str(out)])
                    self.assertEqual(code, 0, text)
                    page = out.read_text(encoding='utf-8')
                    raw = page.split('id="weflow-report-data" type="application/json">')[1].split('</script>')[0]
                    data = json.loads(raw)
                    self.assertEqual(data['presentation']['initial_theme'], theme)
                    self.assertTrue(data['presentation']['privacy_default'])
                    self.assertEqual(data['daily'], sample['daily'])
            code, text = self._run(['2026', '--template', 'rich-missing'])
            self.assertEqual(code, 1, text)
            self.assertEqual(json.loads(text.strip().splitlines()[-1])['code'], 'ANNUAL_REPORT_FAILED')

    def test_rich_render_stats_json_privacy_and_placeholder(self):
        sample_path = SCRIPTS / 'data' / 'annual_report_sample.json'
        sample = json.loads(sample_path.read_text(encoding='utf-8'))
        html = ar.render_rich_html(sample)
        self.assertNotIn('__WEFLOW_REPORT_JSON__', html)
        self.assertIn('id="weflow-report-data"', html)
        self.assertIn('privacy_default', html)
        self.assertIn('"privacy_default": false', html, '默认应显示姓名')
        for theme in ('warm-editorial', 'swiss-mono', 'linear-bento', 'precision-data', 'song-block', 'tanaka'):
            self.assertIn(theme, html)
        html_hide = ar.render_rich_html(sample, show_names=False)
        self.assertIn('"privacy_default": true', html_hide)
        # 直接扫描得到 tuple 榜单时也必须能通过 JSON 回读校验（不是从 JSON 文件读入的 list）
        tuple_stats = json.loads(json.dumps(sample, ensure_ascii=False))
        tuple_stats['top_contacts'] = [tuple(r) for r in tuple_stats['top_contacts']]
        tuple_stats['top_emojis'] = [tuple(r) for r in tuple_stats['top_emojis']]
        tuple_html = ar.render_rich_html(tuple_stats)
        self.assertIn('id="weflow-report-data"', tuple_html)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'rich.html'
            code, text = self._run(['2026', '--stats-json', str(sample_path), '--template', 'rich',
                                    '--skip-ai', '--output', str(out)])
            self.assertEqual(code, 0, text)
            page = out.read_text(encoding='utf-8')
            self.assertIn('weflow-report-data', page)
            self.assertNotIn('__WEFLOW_REPORT_JSON__', page)
            self.assertIn('"privacy_default": false', page)
            hidden = Path(tmp) / 'hidden.html'
            code, text = self._run(['2026', '--stats-json', str(sample_path), '--template', 'rich',
                                    '--hide-names', '--skip-ai', '--output', str(hidden)])
            self.assertEqual(code, 0, text)
            self.assertIn('"privacy_default": true', hidden.read_text(encoding='utf-8'))


class CrossYearRegressionTests(unittest.TestCase):
    """WF27-26：跨年时区边界、空年、缺口与海报隐私/合成样例口径。"""

    def _tz_conn(self, rows):
        conn = sqlite3.connect(':memory:')
        conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
        conn.execute('INSERT INTO Name2Id VALUES (?, 1)', ('wxid_peer',))
        tbl = 'Msg_' + hashlib.md5(b'wxid_peer').hexdigest()
        conn.execute(f'CREATE TABLE {tbl} (local_id INTEGER, create_time INTEGER, '
                     'real_sender_id INTEGER, local_type INTEGER, message_content TEXT)')
        for i, (stamp, text) in enumerate(rows, 1):
            conn.execute(f'INSERT INTO {tbl} VALUES (?,?,?,?,?)', (i, stamp, 2, 1, text))
        conn.commit()
        return conn

    def _collect_tz(self, rows, tz_text, start_ts=None, end_ts=None):
        tz = ar.parse_tz(tz_text)
        conn = self._tz_conn(rows)
        orig = ar.decode_content
        ar.decode_content = lambda raw: raw
        try:
            return ar.collect_chat_stats_multi(
                [conn], 2026, {'wxid_peer': '联系人A'}, tz=tz,
                start_ts=start_ts, end_ts=end_ts, word_cloud=False, ad_filter=False)
        finally:
            ar.decode_content = orig
            conn.close()

    def _boundary_rows(self):
        def t(y, m, d, h, mi, off):
            return int(datetime(y, m, d, h, mi, tzinfo=timezone(timedelta(hours=off))).timestamp())
        return [
            # 2026-01-01 00:30 +08 = 2025-12-31 16:30 UTC = 2025-12-31 11:30 -05
            (t(2026, 1, 1, 0, 30, 8), '东八区已跨年'),
            # 2025-12-31 20:00 -05 = 2026-01-01 01:00 UTC = 2026-01-01 09:00 +08
            (t(2025, 12, 31, 20, 0, -5), '西五区尚未跨年'),
            # 2026-01-01 00:30 -05 = 2026-01-01 05:30 UTC = 2026-01-01 13:30 +08
            (t(2026, 1, 1, 0, 30, -5), '西五区跨年后'),
            # 2026-06-01 12:00 UTC（三地都在 2026 年内）
            (t(2026, 6, 1, 12, 0, 0), '年中消息'),
        ]

    def test_year_boundary_follows_selected_timezone(self):
        rows = self._boundary_rows()
        cases = [
            # tz, total, jan_total, jun_total, first_date, first_time, last_time
            ('+08:00', 4, 3, 1, '2026-01-01', '00:30', '20:00'),
            ('Z', 3, 2, 1, '2026-01-01', '01:00', '12:00'),
            ('-05:00', 2, 1, 1, '2026-01-01', '00:30', '07:00'),
        ]
        for tz_text, total, jan, jun, first_date, first_time, last_time in cases:
            with self.subTest(tz=tz_text):
                stats = self._collect_tz(rows, tz_text)
                self.assertEqual(stats['total_msgs'], total)
                self.assertEqual(sum(r['total'] for r in stats['monthly_activity']), total)
                self.assertEqual(sum(r['total'] for r in stats['daily']), total)
                self.assertEqual(stats['monthly_activity'][0]['total'], jan)
                self.assertEqual(stats['monthly_activity'][5]['total'], jun)
                self.assertEqual(stats['first_message']['date'], first_date)
                self.assertEqual(stats['first_message']['time'], first_time)
                self.assertEqual(stats['last_message']['date'], '2026-06-01')
                self.assertEqual(stats['last_message']['time'], last_time)
                self.assertTrue(ar.compute_integrity(stats)['ok'])

    def test_since_until_day_bounds_follow_selected_timezone(self):
        rows = self._boundary_rows()
        for tz_text, expected in (('+08:00', 3), ('Z', 2), ('-05:00', 1)):
            with self.subTest(tz=tz_text):
                tz = ar.parse_tz(tz_text)
                start = ar.parse_day('2026-01-01', tz)
                end = ar.parse_day('2026-01-01', tz, end=True)
                self.assertEqual(end - start, 86400, '固定偏移时区的一天是 24 小时')
                stats = self._collect_tz(rows, tz_text, start_ts=start, end_ts=end)
                self.assertEqual(stats['total_msgs'], expected)
                self.assertEqual(stats['daily'], [{'date': '2026-01-01', 'total': expected,
                                                    'sent': 0, 'received': 0, 'unknown_sender': expected}])

    def test_parse_tz_and_parse_day_boundaries(self):
        self.assertEqual(ar.parse_tz('+05:45').utcoffset(None), timedelta(hours=5, minutes=45))
        self.assertEqual(ar.parse_tz('-03:30').utcoffset(None), timedelta(hours=-3, minutes=-30))
        self.assertEqual(ar.parse_tz('Z').utcoffset(None), timedelta(0))
        for bad in ('+24:00', '+08:60', 'bogus', 'EST'):
            with self.assertRaises(ValueError):
                ar.parse_tz(bad)
        tz = ar.parse_tz('-05:00')
        self.assertEqual(int(datetime(2026, 1, 1, tzinfo=tz).timestamp()), ar.parse_day('2026-01-01', tz))
        self.assertEqual(int(datetime(2027, 1, 1, tzinfo=tz).timestamp()), ar.parse_day('2026-12-31', tz, end=True))

    def test_favorites_extension_respects_timezone(self):
        # 2026-01-31 23:30 UTC = 2026-02-01 07:30 +08 = 2026-01-31 18:30 -05
        stamp = int(datetime(2026, 1, 31, 23, 30, tzinfo=timezone.utc).timestamp())
        for tz_text, month_idx, day in (('+08:00', 1, '2026-02-01'), ('Z', 0, '2026-01-31'), ('-05:00', 0, '2026-01-31')):
            with self.subTest(tz=tz_text):
                tz = ar.parse_tz(tz_text)
                start = int(datetime(2026, 1, 1, tzinfo=tz).timestamp())
                end = int(datetime(2027, 1, 1, tzinfo=tz).timestamp())
                with patch.object(ar, 'decrypt_lock', lambda x: x), \
                     patch('nt_decrypt.get_favorites', return_value={'favorites': [{'update_time': stamp, 'type_name': '链接'}]}):
                    res = ar._collect_favorites_extension(
                        {'favDbPath': 'synthetic-favorites.db', 'favKey': 'k'}, start, end, tz)
                self.assertEqual(res['status'], 'ok')
                self.assertEqual(res['count'], 1)
                self.assertEqual(res['months'][month_idx], 1)
                self.assertEqual(sum(res['months']), 1)
                self.assertEqual(res['active_days'], 1)
                self.assertEqual(res['scope'], 'update_time')

    def test_empty_year_stats_are_self_consistent_and_render(self):
        empty = ar.collect_chat_stats_multi([], 2026, {})
        self.assertEqual(empty['total_msgs'], 0)
        self.assertEqual(empty['monthly_activity'], [
            {'month': f'2026-{m:02d}', 'total': 0, 'sent': 0, 'received': 0, 'unknown_sender': 0} for m in range(1, 13)
        ])
        self.assertEqual(empty['daily'], [])
        self.assertIsNone(empty['first_message'])
        self.assertIsNone(empty['last_message'])
        self.assertIsNone(empty['peak_day'])
        self.assertIsNone(empty['peak_hour'])
        self.assertIsNone(empty['peak_month'])
        integrity = ar.compute_integrity(empty)
        self.assertTrue(integrity['ok'], '0=0 的空年是自洽的，不应误报完整性失败')
        self.assertTrue(all(c['expected'] == 0 and c['actual'] == 0 for c in integrity['checks']))
        stats = {**empty, 'integrity': integrity, 'demo': False}
        old = ar.generate_html(2026, stats, '', show_names=False)
        self.assertIn('2026', old)
        self.assertNotIn('NaN', old)
        # 旧 HTML 的内联脚本自带 `typeof ResizeObserver !== 'undefined'` 守卫；
        # 这里只检查渲染值里没有 undefined（不把脚本字面量误判成未定义数据）。
        self.assertNotIn('>undefined<', old)
        self.assertNotIn('undefined 条', old)
        rich = ar.render_rich_html({**stats, 'presentation': {'privacy_default': True, 'themes': list(ar._REPORT_THEMES)}},
                                   show_names=False)
        self.assertIn('id="weflow-report-data"', rich)
        self.assertNotIn('__WEFLOW_REPORT_JSON__', rich)
        raw = rich.split('id="weflow-report-data" type="application/json">')[1].split('</script>')[0]
        self.assertEqual(json.loads(raw)['total_msgs'], 0)

    def test_integrity_mismatch_and_gaps_show_in_legacy_html(self):
        bad = {
            'total_msgs': 5, 'sent': 3, 'received': 1, 'unknown_sender': 0,
            'monthly_activity': [{'month': '2026-01', 'total': 4}],
            'daily': [{'date': '2026-01-01', 'total': 5}],
            'skipped_shards': ['a.db'], 'unreadable_tables': 2, 'empty_content_messages': 3,
        }
        integrity = ar.compute_integrity(bad)
        self.assertFalse(integrity['ok'])
        failed = {c['name'] for c in integrity['checks'] if not c['ok']}
        self.assertEqual(failed, {'sent+received+unknown', 'sum(monthly_activity)'})
        page = ar.generate_html(2026, {**bad, 'integrity': integrity}, '', show_names=False)
        for needle in ('数据完整性校验未通过', '有 1 个消息分片未读取', '有 2 个会话表查询失败',
                       '有 3 条消息内容为空或无法解码', '隐私模式：姓名已隐藏'):
            self.assertIn(needle, page)

    def test_showcase_sample_is_synthetic_and_matches_fixture(self):
        import re
        showcase = (ROOT / 'docs' / 'showcase' / 'annual-report-sample.html').read_text(encoding='utf-8')
        m = re.search(r'<script [^>]*id="weflow-report-data"[^>]*>(.*?)</script>', showcase, re.S)
        self.assertIsNotNone(m)
        data = json.loads(m.group(1))
        fixture = json.loads((SCRIPTS / 'data' / 'annual_report_sample.json').read_text(encoding='utf-8'))
        self.assertIs(data.get('demo'), True, '公开样例必须标明 demo=true（合成数据）')
        self.assertEqual({k: data.get(k) for k in fixture}, fixture, '公开样例的统计必须与合成数据源一致')
        self.assertEqual(data['presentation']['themes'],
                         ['warm-editorial', 'swiss-mono', 'linear-bento', 'precision-data', 'song-block', 'tanaka'])
        self.assertFalse(data['presentation']['privacy_default'])
        # WF27-27：年份为截至 2027-01-01 的最新完整自然年 2026；合成数据说明与回仓库/统计口径入口在页内可见
        self.assertEqual(data.get('year'), 2026, '公开样例应为 2026 年度（最新完整自然年）')
        for needle in ('合成演示数据（非真实统计）', '不是真实微信统计', 'scripts/data/annual_report_sample.json',
                       'github.com/zhuobichen/weflow-cli', 'weflow-cli 仓库', '统计口径'):
            self.assertIn(needle, showcase, '公开样例缺少说明/回仓库入口: %s' % needle)

    def test_hidden_names_rich_html_still_embeds_data_and_warns(self):
        sample = json.loads((SCRIPTS / 'data' / 'annual_report_sample.json').read_text(encoding='utf-8'))
        hidden = ar.render_rich_html(sample, show_names=False)
        self.assertIn('"privacy_default": true', hidden)
        self.assertIn('联系人A', hidden, 'rich 的隐藏姓名只改变显示：原始 HTML 仍含嵌入数据（必须警示）')
        self.assertIn('隐藏姓名只改变页面显示，原始 HTML 仍含嵌入数据', hidden)
        self.assertIn('原始 HTML 仍含数据，请勿直接分享', hidden)
        old_hidden = ar.generate_html(2026, sample, '', show_names=False)
        self.assertNotIn('联系人A', old_hidden, '旧 CSS 模板隐藏模式下不应把真名写进 HTML')
        self.assertIn('隐私模式：姓名已隐藏', old_hidden)
        old_visible = ar.generate_html(2026, sample, '', show_names=True)
        self.assertIn('联系人A', old_visible)


if __name__ == '__main__':
    unittest.main()
