"""Read-side chat visibility helper (issue #31): pure, no DB or real config."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import visibility as v  # noqa: E402


class VisibilityTests(unittest.TestCase):
    def test_off_shows_everything(self):
        st = v.load_state({'readVisibility': 'off'})
        self.assertTrue(v.is_visible('wxid_a', st))
        self.assertTrue(v.is_visible('123@chatroom', st))

    def test_blacklist_and_whitelist_with_blacklist_priority(self):
        cfg = {
            'readVisibility': 'blacklist',
            'blacklistEntries': [{'wxid': 'wxid_family'}],
            'whitelistEntries': [],
        }
        st = v.load_state(cfg)
        self.assertFalse(v.is_visible('wxid_family', st))
        self.assertTrue(v.is_visible('wxid_work', st))

        cfg['readVisibility'] = 'whitelist'
        cfg['whitelistEntries'] = [{'wxid': 'wxid_work'}, {'wxid': 'wxid_family'}]
        st = v.load_state(cfg)
        self.assertTrue(v.is_visible('wxid_work', st))
        self.assertFalse(v.is_visible('wxid_family', st), 'blacklist must win')
        self.assertFalse(v.is_visible('wxid_other', st))

    def test_empty_whitelist_fails_closed_and_aliases_are_not_keys(self):
        st = v.load_state({'readVisibility': 'whitelist', 'whitelistEntries': [],
                           'blacklistEntries': []})
        self.assertFalse(v.is_visible('wxid_any', st))
        # Entries are canonical wxid; a display-name string is never treated as a
        # chat identity, so a config called displayName cannot accidentally match
        # a different chat whose id happens to contain it.
        st2 = v.load_state({'readVisibility': 'blacklist', 'blacklistEntries': ['联系人A']})
        self.assertTrue(v.is_visible('wxid_contact_a', st2))
        self.assertFalse(v.is_visible('联系人A', st2))

    def test_mode_aliases_and_invalid_values(self):
        self.assertEqual(v.normalize_mode('block'), 'blacklist')
        self.assertEqual(v.normalize_mode('allow'), 'whitelist')
        self.assertEqual(v.normalize_mode('weird'), 'off')

    def test_entries_key_presence_wins_like_typescript(self):
        # ConfigService treats entries as authoritative; if entries exists as []
        # it must not fall back to a stale legacy whitelist array (S1).
        st = v.load_state({
            'readVisibility': 'whitelist',
            'whitelistEntries': [],
            'whitelist': ['wxid_legacy'],
            'blacklistEntries': [],
            'blacklist': [],
        })
        self.assertFalse(v.is_visible('wxid_legacy', st))

    def test_blacklist_unions_entries_and_legacy_views_in_both_modes(self):
        # Disjoint blacklistEntries + legacy blacklist: both must be hidden.
        st_bl = v.load_state({
            'readVisibility': 'blacklist',
            'blacklistEntries': [{'wxid': 'wxid_a'}],
            'blacklist': ['wxid_b'],
        })
        self.assertFalse(v.is_visible('wxid_a', st_bl))
        self.assertFalse(v.is_visible('wxid_b', st_bl))
        self.assertTrue(v.is_visible('wxid_c', st_bl))

        # Explicitly empty blacklistEntries + populated legacy blacklist in whitelist mode:
        # blacklist still wins over whitelistEntries.
        st_wl = v.load_state({
            'readVisibility': 'whitelist',
            'whitelistEntries': [{'wxid': 'wxid_b'}, {'wxid': 'wxid_c'}],
            'blacklistEntries': [],
            'blacklist': ['wxid_b'],
        })
        self.assertFalse(v.is_visible('wxid_b', st_wl))
        self.assertTrue(v.is_visible('wxid_c', st_wl))

    def test_semantic_old_chat_records_fail_closed_when_filter_active(self):
        import semantic_search as ss
        state = v.load_state({'readVisibility': 'blacklist',
                              'blacklistEntries': [{'wxid': 'wxid_hidden'}],
                              'whitelistEntries': []})
        self.assertFalse(ss._meta_visible(
            {'type': 'chat', 'talker': '某人', 'talkerId': 'wxid_hidden'}, state))
        self.assertTrue(ss._meta_visible(
            {'type': 'chat', 'talker': '某人', 'talkerId': 'wxid_visible'}, state))
        self.assertFalse(ss._meta_visible(
            {'type': 'chat', 'talker': '某人'}, state),
            'old chat records without canonical talkerId must fail closed')
        self.assertTrue(ss._meta_visible(
            {'type': 'article', 'title': '文章'}, state))
        # Imported QQ records are not WeChat chats and stay visible (no wxid).
        self.assertTrue(ss._meta_visible(
            {'type': 'chat', 'talker': 'QQ-某人', 'visibilityExempt': True}, state))

    def test_stored_topic_items_and_phrase_rows_are_filtered(self):
        import topic_space as ts
        import semantic_search as ss
        state = v.load_state({'readVisibility': 'blacklist',
                              'blacklistEntries': [{'wxid': 'wxid_hidden'}],
                              'whitelistEntries': []})
        hidden_chat = {'source': 'chat', 'title': '隐藏会话', 'text': '秘密正文',
                       'ref': {'talker': 'wxid_hidden'}}
        visible_chat = {'source': 'chat', 'title': '可见会话', 'text': '正文',
                        'ref': {'talker': 'wxid_visible'}}
        article = {'source': 'article', 'title': '文章', 'text': '内容'}
        self.assertFalse(ts._item_visible(hidden_chat, state))
        self.assertTrue(ts._item_visible(visible_chat, state))
        self.assertTrue(ts._item_visible(article, state))
        self.assertFalse(ts._item_visible({'source': 'chat', 'ref': {}}, state),
                         'chat item without canonical talker fails closed')
        self.assertFalse(ss._phrase_row_visible('chat:wxid_hidden:1700000000:1', 'chat', state))
        self.assertTrue(ss._phrase_row_visible('chat:wxid_visible:1700000000:1', 'chat', state))
        self.assertTrue(ss._phrase_row_visible('article:foo', 'article', state))
        self.assertFalse(ss._phrase_row_visible('chat:', 'chat', state))

    def test_stored_topic_summary_and_phrase_search_filter_existing_rows(self):
        import json
        import sqlite3
        import tempfile
        from unittest.mock import patch
        import semantic_search as ss
        import topic_space as ts
        state = v.load_state({'readVisibility': 'blacklist',
                              'blacklistEntries': [{'wxid': 'wxid_hidden'}],
                              'whitelistEntries': []})
        topic = {
            'id': 'demo', 'name': '示例', 'status': 'active', 'keywords': ['k'],
            'items': [
                {'key': 'chat:hidden', 'source': 'chat', 'title': '隐藏会话',
                 'text': '秘密正文', 'when': 3, 'read': False,
                 'ref': {'talker': 'wxid_hidden'}},
                {'key': 'chat:visible', 'source': 'chat', 'title': '可见会话',
                 'text': '公开正文', 'when': 2, 'read': False,
                 'ref': {'talker': 'wxid_visible'}},
                {'key': 'article:1', 'source': 'article', 'title': '文章',
                 'text': '内容', 'when': 1, 'read': False},
            ],
        }
        with patch.object(ts, 'load_config', return_value={'readVisibility': 'blacklist',
                                                           'blacklistEntries': [{'wxid': 'wxid_hidden'}],
                                                           'whitelistEntries': []}):
            summary = ts._summarize(topic, with_items=True, only_new=False)
        self.assertEqual(summary['total'], 2)
        self.assertEqual([it['title'] for it in summary['items']], ['可见会话', '文章'])

        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / 'phrase.db'
            conn = sqlite3.connect(str(db))
            conn.execute("CREATE VIRTUAL TABLE hits USING fts5(body, rid UNINDEXED, line UNINDEXED,"
                         " label UNINDEXED, date UNINDEXED, title UNINDEXED, tokenize='trigram')")
            conn.executemany('INSERT INTO hits(body, rid, line, label, date, title) VALUES (?,?,?,?,?,?)', [
                ('秘密正文在这里', 'chat:wxid_hidden:1700000000:1', 'chat', '隐藏会话', '2026-12-26', ''),
                ('公开正文在这里', 'chat:wxid_visible:1700000000:1', 'chat', '可见会话', '2026-12-26', ''),
                ('文章正文在这里', 'article:doc', 'article', '公众号', '2026-12-26', '标题'),
            ])
            conn.commit()
            conn.close()
            with patch.object(ss, 'load_config', return_value={'readVisibility': 'blacklist',
                                                               'blacklistEntries': [{'wxid': 'wxid_hidden'}],
                                                               'whitelistEntries': []}):
                r = ss.phrase_search('正文在这里', limit=20, db_path=db)
            self.assertEqual(r['total'], 2)
            self.assertEqual([h['label'] for h in r['hits']], ['可见会话', '公众号'])
            self.assertEqual([g['label'] for g in r['groups']], ['可见会话', '公众号'])

    def test_phrase_voice_rows_fail_closed_for_old_and_filter_v2(self):
        import json
        import tempfile
        from unittest.mock import patch
        import semantic_search as ss
        cfg = {'readVisibility': 'blacklist',
               'blacklistEntries': [{'wxid': 'wxid_hidden'}],
               'whitelistEntries': []}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / '.voice_index').mkdir(parents=True)
            (root / '.semantic_index').mkdir(parents=True)
            (root / '.semantic_index' / 'meta.json').write_text('[]', encoding='utf-8')
            (root / '.voice_index' / 'voices.jsonl').write_text('\n'.join([
                json.dumps({'id': 'voice:旧显示名:1', 'talker': '旧显示名', 'text': '语音里的秘密正文一'},
                           ensure_ascii=False),
                json.dumps({'id': 'voice:v2:wxid_hidden:2', 'talker': '隐藏会话',
                            'talkerId': 'wxid_hidden', 'text': '语音里的秘密正文二'}, ensure_ascii=False),
                json.dumps({'id': 'voice:v2:wxid_visible:3', 'talker': '可见会话',
                            'talkerId': 'wxid_visible', 'text': '语音里的秘密正文三'}, ensure_ascii=False),
            ]) + '\n', encoding='utf-8')
            saved = (ss.OUTPUT_ROOT, ss.PHRASE_DB, ss.META_FILE)
            ss.OUTPUT_ROOT = str(root)
            ss.PHRASE_DB = root / '.phrase_index' / 'phrase.sqlite'
            ss.META_FILE = root / '.semantic_index' / 'meta.json'
            try:
                with patch.object(ss, 'load_config', return_value=cfg):
                    stats = ss.build_phrase_index()
                    active = ss.phrase_search('秘密正文')
                with patch.object(ss, 'load_config', return_value={'readVisibility': 'off'}):
                    off = ss.phrase_search('秘密正文')
            finally:
                ss.OUTPUT_ROOT, ss.PHRASE_DB, ss.META_FILE = saved
            self.assertEqual(stats['byLine'], {'voice': 1}, 'old + hidden voice must be skipped')
            self.assertEqual(active['total'], 1)
            self.assertEqual([h['label'] for h in active['hits']], ['可见会话'])
            self.assertEqual(off['total'], 1, 'after active build only the visible v2 row exists')
            self.assertNotIn('隐藏会话', json.dumps(active, ensure_ascii=False))

    def test_topic_dismiss_number_uses_visible_list(self):
        import io
        import json
        import os
        import tempfile
        from contextlib import redirect_stdout
        from unittest.mock import patch
        import topic_space as ts
        cfg = {'readVisibility': 'blacklist',
               'blacklistEntries': [{'wxid': 'wxid_hidden'}],
               'whitelistEntries': []}
        with tempfile.TemporaryDirectory() as tmp, \
             patch.dict(os.environ, {'WEFLOW_OUTPUT_DIR': tmp}), \
             patch.object(ts, 'load_config', return_value=cfg):
            ts.save_topic({
                'schema': ts.SCHEMA, 'id': 'demo', 'name': '示例', 'status': 'active',
                'keywords': ['k'], 'talkers': [], 'items': [
                    {'key': 'chat:hidden', 'source': 'chat', 'title': '隐藏会话', 'text': '秘密',
                     'when': 9, 'read': False, 'ref': {'talker': 'wxid_hidden'}},
                    {'key': 'chat:visible', 'source': 'chat', 'title': '可见会话', 'text': '公开',
                     'when': 8, 'read': False, 'ref': {'talker': 'wxid_visible'}},
                ], 'dismissed': []})
            buf = io.StringIO()
            with patch.object(sys, 'argv', ['topic_space.py', '--json', 'dismiss', 'demo', '1']), \
                 redirect_stdout(buf):
                code = ts.main()
            out = json.loads(buf.getvalue().strip().splitlines()[-1])
            self.assertEqual(code, 0)
            self.assertEqual(out['key'], 'chat:visible')
            saved = json.loads((Path(tmp) / 'topics' / 'demo.json').read_text(encoding='utf-8'))
            self.assertEqual([it['key'] for it in saved['items']], ['chat:hidden'],
                             'hidden item must not be removed by a visible-list index')

    def test_chat_stats_transfers_filter_hidden_and_unmapped_tables(self):
        import hashlib
        import sqlite3
        from unittest.mock import patch
        import chat_stats as cs
        conn = sqlite3.connect(':memory:')
        conn.execute('CREATE TABLE Name2Id (rowid INTEGER, user_name TEXT)')
        conn.executemany('INSERT INTO Name2Id(rowid, user_name) VALUES (?, ?)',
                         [(1, 'wxid_self'), (2, 'wxid_hidden'), (3, 'wxid_visible')])
        for talker, amount in (('wxid_hidden', 100), ('wxid_visible', 200), ('wxid_orphan', 300)):
            table = 'Msg_' + hashlib.md5(talker.encode()).hexdigest()
            conn.execute('CREATE TABLE "%s" (create_time INTEGER, message_content TEXT,'
                         ' real_sender_id INTEGER, local_type INTEGER)' % table)
            conn.execute('INSERT INTO "%s" VALUES (?, ?, ?, ?)' % table,
                         (1700000000, '收到转账%d元' % amount, 2 if talker != 'wxid_visible' else 3,
                          8589934592049))
        conn.commit()
        state = v.load_state({'readVisibility': 'blacklist',
                              'blacklistEntries': [{'wxid': 'wxid_hidden'}],
                              'whitelistEntries': []})
        with patch.object(cs, 'open_db', return_value=conn):
            active = cs.extract_transfers('x.db', '', '', 1699999999, 1700000100,
                                          {'wxid_hidden': '隐藏', 'wxid_visible': '可见'},
                                          'wxid_self', state)
        self.assertEqual([t['contact'] for t in active], ['可见'],
                         'hidden table, unmapped orphan table and empty contacts must fail closed')
        conn = sqlite3.connect(':memory:')
        conn.execute('CREATE TABLE Name2Id (rowid INTEGER, user_name TEXT)')
        conn.executemany('INSERT INTO Name2Id(rowid, user_name) VALUES (?, ?)',
                         [(1, 'wxid_self'), (2, 'wxid_hidden'), (3, 'wxid_visible')])
        for talker, amount in (('wxid_hidden', 100), ('wxid_visible', 200), ('wxid_orphan', 300)):
            table = 'Msg_' + hashlib.md5(talker.encode()).hexdigest()
            conn.execute('CREATE TABLE "%s" (create_time INTEGER, message_content TEXT,'
                         ' real_sender_id INTEGER, local_type INTEGER)' % table)
            conn.execute('INSERT INTO "%s" VALUES (?, ?, ?, ?)' % table,
                         (1700000000, '收到转账%d元' % amount, 2 if talker != 'wxid_visible' else 3,
                          8589934592049))
        conn.commit()
        with patch.object(cs, 'open_db', return_value=conn):
            off = cs.extract_transfers('x.db', '', '', 1699999999, 1700000100,
                                       {'wxid_hidden': '隐藏', 'wxid_visible': '可见'},
                                       'wxid_self',
                                       v.load_state({'readVisibility': 'off'}))
        self.assertEqual(len(off), 3, 'off keeps all transfer rows')


if __name__ == '__main__':
    unittest.main()
