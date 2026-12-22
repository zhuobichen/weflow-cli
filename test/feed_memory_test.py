"""Windows 信息流内存读取（scripts/feed_memory.py）的离线判据：合成内存块，不碰真实微信。

覆盖：sourceUsername/detailInfo 推送对象、同篇去重保留更完整副本、历史列表多篇展开、
本地留存合并（first_seen/last_seen）与日期过滤、CLI --json 输出形状。
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import timezone, timedelta
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import feed_memory as fm  # noqa: E402

TZ = timezone(timedelta(hours=8))


def push_blob(appmsg_id=123, title='测试标题', account='示例号', ts=1797952416,
              sort_ts=1797952702000, digest='摘要', idx=1, sn='aaa', biz='QUJD', total=2):
    return (
        '{"AppMsgId":%d,"DateTime":%d,"detailInfo":{"Title":"%s","ContentUrl":"https://mp.weixin.qq.com/s?__biz=%s&mid=%d&idx=%d&sn=%s",'
        '"Digest":"%s","ItemIndex":%d},"showName":"%s","sourceUsername":"gh_demo","totalCnt":%d,"sortSeqTime":%d,'
        '"uniqueId":"gh_demo@%d"}'
        % (appmsg_id, ts, title, biz, appmsg_id, idx, sn, digest, idx, account, total, sort_ts, appmsg_id)
    ).encode('utf-8')


def history_blob(appmsg_id=123, username='gh_demo', base='https://mp.weixin.qq.com/s?__biz=QUJD&mid=123'):
    return (
        '{"AccountInfo":{"UserName":"%s"},"MsgList":{"Msg":[{"AppMsg":{"BaseInfo":{"AppMsgId":%d},'
        '"DetailInfo":[{"Title":"篇一","ContentUrl":"%s&idx=1&sn=a","Digest":"d1","ItemIndex":1},'
        '{"Title":"篇二","ContentUrl":"%s&idx=2&sn=b","Digest":"d2","ItemIndex":2}]}}]}}'
        % (username, appmsg_id, base, base)
    ).encode('utf-8')


class ParseTests(unittest.TestCase):
    def test_parse_push_object(self):
        rows = fm.parse_push_objects(b'junk' + push_blob() + b'junk')
        self.assertEqual(len(rows), 1)
        o = rows[0]
        self.assertEqual(o['username'], 'gh_demo')
        self.assertEqual(o['account'], '示例号')
        self.assertEqual(o['title'], '测试标题')
        self.assertEqual(o['digest'], '摘要')
        self.assertEqual(o['appmsg_id'], 123)
        self.assertEqual(o['date_ts'], 1797952416)
        self.assertEqual(o['sort_ts'], 1797952702000)
        self.assertEqual(o['total_cnt'], 2)
        self.assertEqual(o['unique_id'], 'gh_demo@123')
        self.assertFalse(o['mismatched'])

    def test_parse_push_dedup_prefers_richer_copy(self):
        weak = push_blob(title='', account='', digest='', sort_ts=0)
        strong = push_blob(title='完整标题', account='完整号', digest='有摘要')
        rows = fm.parse_push_objects(weak + b'\0' + strong)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['title'], '完整标题')
        self.assertEqual(rows[0]['account'], '完整号')

    def test_parse_history_multiple_articles(self):
        hist = fm.parse_history_objects(b'x' + history_blob() + b'y')
        self.assertIn(('gh_demo', '123'), hist)
        arts = hist[('gh_demo', '123')]
        self.assertEqual([a['title'] for a in arts], ['篇一', '篇二'])
        self.assertTrue(all('idx=' in a['url'] for a in arts))

    def test_read_pid_expands_history(self):
        blob = push_blob() + b'\0' + history_blob()
        with patch.object(fm, 'read_regions', return_value=[blob]):
            rows = fm.read_pid(1)
        self.assertEqual(len(rows), 2)
        self.assertEqual({r['title'] for r in rows}, {'篇一', '篇二'})
        self.assertEqual({r['appmsg_id'] for r in rows}, {123})
        self.assertTrue(all(r['account'] == '示例号' for r in rows))
        self.assertTrue(all(r['date_ts'] == 1797952702 for r in rows))


class StoreTests(unittest.TestCase):
    def test_merge_store_accumulates_and_keeps_richer(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'feed.json'
            first = {'username': 'gh_demo', 'account': '示例号', 'title': '旧标题', 'url':
                     'https://mp.weixin.qq.com/s?__biz=QUJD&mid=1&idx=1&sn=x', 'digest': '', 'date_ts': 1797952416}
            second = {'username': 'gh_demo', 'account': '示例号', 'title': '新标题', 'url':
                      'https://mp.weixin.qq.com/s?__biz=QUJD&mid=1&idx=1&sn=x', 'digest': '有摘要', 'date_ts': 1797952416}
            fm.merge_store([first], path=path, now=100)
            s1 = json.loads(path.read_text(encoding='utf-8'))
            key = next(iter(s1['articles']))
            self.assertEqual(s1['articles'][key]['title'], '旧标题')
            fm.merge_store([second], path=path, now=200)
            s2 = json.loads(path.read_text(encoding='utf-8'))
            self.assertEqual(s2['articles'][key]['title'], '新标题')
            self.assertEqual(s2['articles'][key]['digest'], '有摘要')
            self.assertLessEqual(s2['articles'][key]['first_seen'], s2['articles'][key]['last_seen'])
            self.assertEqual(len(s2['articles']), 1)

    def test_filter_by_date_since_name(self):
        ts = 1797952416  # 2026-12-22 in +08
        rows = [
            {'username': 'gh_a', 'account': '号A', 'title': 't1', 'url': 'u1', 'date_ts': ts},
            {'username': 'gh_b', 'account': '号B', 'title': 't2', 'url': 'u2', 'date_ts': ts - 86400},
            {'username': 'gh_c', 'account': '号A2', 'title': 't3', 'url': 'u3', 'date_ts': None},
        ]
        self.assertEqual(len(fm.filter_articles(rows, date_str='2026-12-22', tz=TZ)), 1)
        self.assertEqual(len(fm.filter_articles(rows, since='2026-12-22', tz=TZ)), 1)
        self.assertEqual(len(fm.filter_articles(rows, name='号A', tz=TZ)), 2)

    def test_non_windows_paths_are_safe(self):
        with patch.object(fm.sys, 'platform', 'linux'):
            self.assertEqual(fm.main_weixin_pids(), [])
            self.assertIsNone(fm._kernel32())

    def test_cli_empty_articles_still_success(self):
        out = io.StringIO()
        with patch.object(fm, 'collect_articles', return_value=([], {'pids': [], 'memory_count': 0, 'stored_count': 0, 'persisted': False})), \
                contextlib.redirect_stdout(out):
            code = fm.main(['--no-store', '--json'])
        self.assertEqual(code, 0)
        data = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertTrue(data['success'])
        self.assertEqual(data['total'], 0)
        self.assertEqual(data['articles'], [])

    def test_cli_json_shape(self):
        row = {'username': 'gh_demo', 'account': '示例号', 'title': '标题', 'url': 'https://mp.weixin.qq.com/s?__biz=QUJD&mid=1&idx=1&sn=x'}
        out = io.StringIO()
        with patch.object(fm, 'collect_articles', return_value=([row], {'pids': [], 'memory_count': 1, 'stored_count': 1, 'persisted': True})), \
                patch.object(fm, 'main_weixin_pids', return_value=[]), \
                contextlib.redirect_stdout(out):
            code = fm.main(['--no-store', '--json'])
        self.assertEqual(code, 0)
        data = json.loads(out.getvalue().strip().splitlines()[-1])
        self.assertTrue(data['success'])
        self.assertEqual(data['total'], 1)
        self.assertEqual(data['articles'][0]['title'], '标题')


if __name__ == '__main__':
    unittest.main()
