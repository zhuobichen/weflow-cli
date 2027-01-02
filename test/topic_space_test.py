"""专题空间（topic_space.py）：创建、扫描、增量、dismiss、状态与来源匹配。

不碰真实聊天库/收藏库：`WEFLOW_OUTPUT_DIR` 指到临时目录，四类来源函数按需 stub。
这些测试钉住的是产品的核心承诺——**跨来源汇集、增量不重复、可回溯、可纠正**。
"""
from __future__ import annotations

import io
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

import topic_space as ts  # noqa: E402


def _run(argv):
    """跑一次 CLI；返回 (exit_code, 最后一行 JSON)。"""
    buf = io.StringIO()
    with patch.object(sys, 'argv', ['topic_space.py', '--json'] + argv), redirect_stdout(buf):
        try:
            code = ts.main()
        except SystemExit as e:
            code = int(e.code or 0)
    out = buf.getvalue().strip()
    data = json.loads(out.splitlines()[-1]) if out else {}
    return code, data


def _run_plain(argv):
    """跑一次文本模式 CLI；返回 (exit_code, stdout)。"""
    buf = io.StringIO()
    with patch.object(sys, 'argv', ['topic_space.py'] + argv), redirect_stdout(buf):
        try:
            code = ts.main()
        except SystemExit as e:
            code = int(e.code or 0)
    return code, buf.getvalue()


class TempOutputMixin:
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        patcher = patch.dict(os.environ, {'WEFLOW_OUTPUT_DIR': self._tmp.name})
        patcher.start()
        self.addCleanup(patcher.stop)
        cfg = patch.object(ts, 'load_config', return_value={})
        cfg.start()
        self.addCleanup(cfg.stop)
        self.root = pathlib.Path(self._tmp.name)

    def stub_sources(self, chat=(), article=(), todo=(), fav=(), errors=None):
        """把四个来源函数换成测试桩；返回候选用 `_cand(...)` 造。"""
        cands = {'chat': list(chat), 'article': list(article),
                 'todo': list(todo), 'favorite': list(fav)}
        errs = errors or {}

        def mk(name):
            def fn(topic):
                return list(cands[name]), errs.get(name)
            return fn

        fn_map = {'chat': '_candidates_chat', 'article': '_candidates_articles',
                  'todo': '_candidates_todos', 'favorite': '_candidates_favorites'}
        for name in ('chat', 'article', 'todo', 'favorite'):
            fn = fn_map[name]
            p = patch.object(ts, fn, mk(name))
            p.start()
            self.addCleanup(p.stop)


def _cand(key, source='chat', title='某条', when=1_700_000_000, text='内容'):
    return {'key': key, 'source': source, 'title': title, 'text': text,
            'when': when, 'ref': {'id': key}, 'why': '测试关键词'}


class CreateAndListTests(TempOutputMixin, unittest.TestCase):
    def test_create_then_list(self):
        code, out = _run(['create', '--name', '数学建模', '--keywords', '数学建模,校赛'])
        self.assertEqual(code, 0)
        self.assertTrue(out['success'])
        self.assertTrue(out['topic']['id'])
        self.assertEqual(out['topic']['status'], 'active')

        code, out = _run(['list'])
        self.assertEqual(code, 0)
        names = [t['name'] for t in out['topics']]
        self.assertIn('数学建模', names)

    def test_duplicate_name_is_rejected(self):
        _run(['create', '--name', '论文', '--keywords', '论文'])
        code, out = _run(['create', '--name', '论文', '--keywords', '论文'])
        self.assertNotEqual(code, 0)
        self.assertFalse(out['success'])
        self.assertEqual(out['code'], 'ALREADY_EXISTS')

    def test_missing_keywords_is_rejected(self):
        code, out = _run(['create', '--name', '空关键词'])
        self.assertNotEqual(code, 0)
        self.assertEqual(out['code'], 'INVALID_ARGUMENT')

    def test_same_slug_gets_distinct_ids(self):
        _run(['create', '--name', 'A B', '--keywords', 'x'])
        _run(['create', '--name', 'A-B', '--keywords', 'x'])
        _, out = _run(['list'])
        ids = [t['id'] for t in out['topics']]
        self.assertEqual(len(ids), len(set(ids)), '两个不同名字不许撞 id')


class IncrementalScanTests(TempOutputMixin, unittest.TestCase):
    def _create(self):
        code, out = _run(['create', '--name', '比赛', '--keywords', '比赛'])
        self.assertEqual(code, 0)
        return out['topic']['id']

    def test_scan_adds_then_second_scan_adds_nothing(self):
        self.stub_sources(chat=[_cand('chat:1')], article=[_cand('article:1', 'article')])
        self._create()
        code, out = _run(['scan'])
        self.assertEqual(code, 0)
        self.assertEqual(out['results'][0]['new'], 2)
        code, out = _run(['scan'])
        self.assertEqual(out['results'][0]['new'], 0, '同一批内容第二次不该再加')

    def test_scan_error_from_one_source_does_not_block_others(self):
        self.stub_sources(chat=[_cand('chat:1')], errors={'article': '没有日报'})
        self._create()
        code, out = _run(['scan'])
        self.assertEqual(code, 0)
        self.assertEqual(out['results'][0]['new'], 1)
        self.assertTrue(any('没有日报' in e for e in out['results'][0]['errors']))

    def test_items_carry_traceable_ref_and_why(self):
        self.stub_sources(chat=[_cand('chat:1')])
        self._create()
        _run(['scan'])
        _, out = _run(['show', '比赛'])
        item = out['topic']['items'][0]
        self.assertEqual(item['ref'], {'id': 'chat:1'})
        self.assertIn('关键词', item['why'])
        self.assertIn('source', item)

    def test_paused_topic_is_not_scanned(self):
        self.stub_sources(chat=[_cand('chat:1')])
        self._create()
        code, _ = _run(['status', '比赛', 'paused'])
        self.assertEqual(code, 0)
        code, out = _run(['scan'])
        self.assertEqual(out['results'][0]['skipped'], 'status=paused')
        # 指定名字也不扫（除非 --force）
        code, out = _run(['scan', '比赛'])
        self.assertEqual(out['results'][0]['skipped'], 'status=paused')
        code, out = _run(['scan', '比赛', '--force'])
        self.assertEqual(code, 0)
        self.assertEqual(out['results'][0]['new'], 1)


class ShowAndDismissTests(TempOutputMixin, unittest.TestCase):
    def _create_and_scan(self):
        self.stub_sources(chat=[_cand('chat:1', when=1_700_000_000),
                                _cand('chat:2', when=1_700_000_100)])
        _run(['create', '--name', '团建', '--keywords', '团建'])
        _run(['scan'])

    def test_show_new_lists_only_unread_and_marks_read(self):
        self._create_and_scan()
        code, out = _run(['show', '团建', '--new'])
        self.assertEqual(code, 0)
        self.assertEqual(len(out['topic']['items']), 2)
        self.assertEqual(out['topic']['newCount'], 2)
        code, out = _run(['show', '团建', '--new'])
        self.assertEqual(len(out['topic']['items']), 0, '看过之后就不该再算新增')
        self.assertEqual(out['topic']['newCount'], 0)

    def test_dismiss_by_key_removes_and_is_not_re_added(self):
        self._create_and_scan()
        code, out = _run(['dismiss', '团建', 'chat:1'])
        self.assertEqual(code, 0)
        self.assertTrue(out['removed'])
        _, shown = _run(['show', '团建'])
        keys = [it['key'] for it in shown['topic']['items']]
        self.assertNotIn('chat:1', keys)
        # 重新扫描：被 dismiss 的 key 不再回来
        _, out = _run(['scan'])
        self.assertEqual(out['results'][0]['new'], 0)
        _, shown = _run(['show', '团建'])
        self.assertNotIn('chat:1', [it['key'] for it in shown['topic']['items']])

    def test_dismiss_by_index(self):
        self._create_and_scan()
        _, shown = _run(['show', '团建'])
        first_key = shown['topic']['items'][0]['key']     # 排序后第一条
        code, out = _run(['dismiss', '团建', '1'])
        self.assertEqual(code, 0)
        self.assertEqual(out['key'], first_key)

    def test_show_new_uses_full_visible_index_for_dismiss(self):
        """`show --new` 只显示未读，但屏幕序号必须仍是完整可见列表里的位置：
        否则看到第 1 条是"示例进度"，`dismiss 1` 却移走已读的"示例公告"。"""
        self._create_and_scan()
        topic_file = ts.topics_root() / f"{ts.find_topic('团建')['id']}.json"
        _, shown = _run(['show', '团建'])
        keys = [it['key'] for it in shown['topic']['items']]
        first_key, second_key = keys[0], keys[1]

        def set_read(first_read: bool, second_read: bool):
            data = json.loads(topic_file.read_text(encoding='utf-8'))
            by_key = {it['key']: it for it in data['items']}
            by_key[first_key]['read'] = first_read
            by_key[second_key]['read'] = second_read
            topic_file.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')

        # 第 1 条已读、第 2 条未读：--new 只列第 2 条，文本编号是 2（不是 1）。
        set_read(True, False)
        code, plain = _run_plain(['show', '团建', '--new'])
        self.assertEqual(code, 0)
        self.assertIn('  2.', plain)
        self.assertNotIn('  1.', plain)

        # JSON 同样带完整列表序号；拿它去 dismiss 移走的正是第 2 条（未读那条）。
        set_read(True, False)
        code, out = _run(['show', '团建', '--new'])
        self.assertEqual(code, 0)
        self.assertEqual(len(out['topic']['items']), 1)
        self.assertEqual(out['topic']['items'][0]['key'], second_key)
        self.assertEqual(out['topic']['items'][0]['index'], 2)
        code, out = _run(['dismiss', '团建', str(out['topic']['items'][0]['index'])])
        self.assertEqual(code, 0)
        self.assertEqual(out['key'], second_key, 'dismiss 2 必须移走 show --new 显示的那一条')
        _, left = _run(['show', '团建'])
        self.assertEqual([it['key'] for it in left['topic']['items']], [first_key])

    def test_dismiss_unknown_item_fails(self):
        self._create_and_scan()
        code, out = _run(['dismiss', '团建', 'nope'])
        self.assertNotEqual(code, 0)
        self.assertEqual(out['code'], 'NOT_FOUND')


class SourceMatcherTests(TempOutputMixin, unittest.TestCase):
    def test_keyword_match_is_case_insensitive(self):
        self.assertEqual(ts._match_keyword('Math Modeling 比赛', ['math']), 'math')
        self.assertIsNone(ts._match_keyword('没有相关词', ['数学建模']))

    def test_articles_are_matched_from_daily_json(self):
        day = self.root / 'biz-daily' / '2026-12-10'
        day.mkdir(parents=True)
        day.joinpath('.articles.json').write_text(json.dumps({'articles': [
            {'title': '数学建模竞赛通知', 'summary': '校赛报名开始', 'date': '2026-12-10',
             'time': '10:57', 'url': 'https://example.invalid/a', 'tags': ['新闻']},
            {'title': '无关文章', 'summary': '别的内容', 'date': '2026-12-10', 'time': '11:00'},
        ]}, ensure_ascii=False), encoding='utf-8')
        topic = {'keywords': ['数学建模'], 'talkers': []}
        cands, err = ts._candidates_articles(topic)
        self.assertIsNone(err)
        self.assertEqual(len(cands), 1)
        c = cands[0]
        self.assertEqual(c['source'], 'article')
        self.assertTrue(c['key'].startswith('article:2026-12-10:'))
        self.assertEqual(c['ref']['url'], 'https://example.invalid/a')
        self.assertGreater(c['when'], 0)

    def _write_daily(self, articles):
        day = self.root / 'biz-daily' / '2026-12-10'
        day.mkdir(parents=True, exist_ok=True)
        day.joinpath('.articles.json').write_text(
            json.dumps({'articles': articles}, ensure_ascii=False), encoding='utf-8')

    def test_same_title_different_links_are_distinct_articles(self):
        """同日 3 篇同题文章（两篇来源/链接不同 + 一篇无链接）：key 优先稳定链接，不能按标题误并。"""
        self._write_daily([
            {'title': '数学建模竞赛通知', 'summary': 'A', 'date': '2026-12-10', 'time': '10:00',
             'url': 'https://example.invalid/a', 'source': '号甲'},
            {'title': '数学建模竞赛通知', 'summary': 'B', 'date': '2026-12-10', 'time': '11:00',
             'url': 'https://example.invalid/b', 'source': '号乙'},
            {'title': '数学建模竞赛通知', 'summary': 'C', 'date': '2026-12-10', 'time': '12:00',
             'url': '', 'source': '号丙'},
        ])
        cands, err = ts._candidates_articles({'keywords': ['数学建模'], 'talkers': []})
        self.assertIsNone(err)
        self.assertEqual(len(cands), 3)
        self.assertEqual(len({c['key'] for c in cands}), 3, '同题不同链接必须是不同 key')
        self.assertTrue(all(c['key'].startswith('article:2026-12-10:') for c in cands))

    def test_same_title_articles_are_all_collected_on_scan(self):
        self._write_daily([
            {'title': '数学建模竞赛通知', 'summary': 'A', 'date': '2026-12-10', 'time': '10:00',
             'url': 'https://example.invalid/a', 'source': '号甲'},
            {'title': '数学建模竞赛通知', 'summary': 'B', 'date': '2026-12-10', 'time': '11:00',
             'url': 'https://example.invalid/b', 'source': '号乙'},
            {'title': '数学建模竞赛通知', 'summary': 'C', 'date': '2026-12-10', 'time': '12:00',
             'url': '', 'source': '号丙'},
        ])
        for name in ('_candidates_chat', '_candidates_todos', '_candidates_favorites'):
            p = patch.object(ts, name, lambda topic: ([], None))
            p.start()
            self.addCleanup(p.stop)
        _run(['create', '--name', '比赛', '--keywords', '数学建模'])
        code, out = _run(['scan', '比赛'])
        self.assertEqual(code, 0)
        self.assertEqual(out['results'][0]['new'], 3, '同日 3 篇应全部收录（旧实现只收 2 篇）')
        self.assertEqual(out['results'][0]['bySource']['article'], 3)

    def test_legacy_title_key_does_not_swallow_a_different_link(self):
        """旧专题按"日期+标题哈希"收过链接 A；重扫时同题链接 B 应作为新文章补进来。"""
        self._write_daily([
            {'title': '数学建模竞赛通知', 'summary': 'A', 'date': '2026-12-10', 'time': '10:00',
             'url': 'https://example.invalid/a', 'source': '号甲'},
            {'title': '数学建模竞赛通知', 'summary': 'B', 'date': '2026-12-10', 'time': '11:00',
             'url': 'https://example.invalid/b', 'source': '号乙'},
        ])
        old_key = 'article:2026-12-10:' + hashlib.sha1('数学建模竞赛通知'.encode('utf-8')).hexdigest()[:10]
        ts.save_topic({
            'schema': ts.SCHEMA, 'id': 'lab', 'name': 'lab', 'status': 'active',
            'keywords': ['数学建模'], 'talkers': [],
            'items': [{'key': old_key, 'source': 'article', 'title': '数学建模竞赛通知', 'text': '旧',
                       'when': 1, 'read': True,
                       'ref': {'date': '2026-12-10', 'url': 'https://example.invalid/a',
                               'source': '号甲', 'title': '数学建模竞赛通知'},
                       'why': '旧'}],
            'dismissed': [],
        })
        for name in ('_candidates_chat', '_candidates_todos', '_candidates_favorites'):
            p = patch.object(ts, name, lambda topic: ([], None))
            p.start()
            self.addCleanup(p.stop)
        code, out = _run(['scan', 'lab'])
        self.assertEqual(code, 0)
        self.assertEqual(out['results'][0]['new'], 1, '只补链接 B 这一篇，不重复收录链接 A')
        _, shown = _run(['show', 'lab'])
        keys = [it['key'] for it in shown['topic']['items']]
        self.assertIn(old_key, keys)
        self.assertEqual(len(keys), 2)

    def test_todos_are_matched_from_todos_json(self):
        home = self.root / '.weflow-cli'
        home.mkdir(parents=True)
        home.joinpath('todos.json').write_text(json.dumps({'items': [
            {'id': 't1', 'task': '确认数学建模的最终模型', 'urgency': '高', 'deadline': '周五'},
            {'id': 't2', 'task': '无关待办'},
        ]}, ensure_ascii=False), encoding='utf-8')
        with patch.object(pathlib.Path, 'home', return_value=self.root):
            cands, err = ts._candidates_todos({'keywords': ['数学建模'], 'talkers': []})
        self.assertIsNone(err)
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0]['key'], 'todo:t1')
        self.assertEqual(cands[0]['source'], 'todo')

    def test_todo_created_at_is_parsed_as_utc8_local_time(self):
        """extract_todos 写 `created_at`（UTC+8 的 YYYY-MM-DD HH:MM）；旧字段 `createdAt`（秒）仍兼容。"""
        home = self.root / '.weflow-cli'
        home.mkdir(parents=True)
        home.joinpath('todos.json').write_text(json.dumps({'items': [
            {'id': 't1', 'task': '确认数学建模的最终模型', 'urgency': '高', 'deadline': '周五',
             'created_at': '2027-01-02 12:34'},
            {'id': 't2', 'task': '数学建模旧格式待办', 'urgency': '中', 'deadline': '未提及',
             'createdAt': 1767197100},
        ]}, ensure_ascii=False), encoding='utf-8')
        with patch.object(pathlib.Path, 'home', return_value=self.root):
            cands, err = ts._candidates_todos({'keywords': ['数学建模'], 'talkers': []})
        self.assertIsNone(err)
        by_key = {c['key']: c for c in cands}
        expected = int(datetime(2027, 1, 2, 12, 34, tzinfo=ts.TZ).timestamp())
        self.assertEqual(by_key['todo:t1']['when'], expected, 'created_at 应按 UTC+8 解析，不能变成 0')
        self.assertNotEqual(by_key['todo:t1']['when'], 0)
        self.assertEqual(by_key['todo:t2']['when'], 1767197100, '旧的 createdAt 秒级时间戳继续生效')


class TodoRescanSnapshotTests(TempOutputMixin, unittest.TestCase):
    """T04：锁定同一 id 待办改期后的旧快照，以及来源失败时的扫描缺口。

    对应 `weflow-agent-handoff/verification/rescan.py` 的两组现状复现：
    1) 同一 id 的待办从 D1/pending 改为 D2/done，第二次扫描新增 0，存储仍是旧值；
    2) 第三次扫描一个来源不可用，返回值带 errors、lastScanAt 仍更新，但磁盘不保存 errors。

    这里钉住的是**当前缺口**，不是期望的最终行为；T05 实现待办现值回查与来源覆盖后，
    应改写这些断言而不是删除它们。
    """

    def setUp(self):
        super().setUp()
        cfg = self.root / '.weflow-cli'
        cfg.mkdir(parents=True, exist_ok=True)
        self.todo = cfg / 'todos.json'
        self._write_todo('D1', 'pending')
        # 只保留真实待办适配器；其余三个来源用替身，不碰真实聊天/日报/收藏。
        for name in ('_candidates_chat', '_candidates_articles', '_candidates_favorites'):
            p = patch.object(ts, name, lambda topic: ([], None))
            p.start()
            self.addCleanup(p.stop)
        home = patch.object(pathlib.Path, 'home', return_value=self.root)
        home.start()
        self.addCleanup(home.stop)

    def _write_todo(self, deadline, state):
        self.todo.write_text(json.dumps([
            {'id': 'sample', 'task': 'lab', 'deadline': deadline, 'status': state,
             'createdAt': 1767197100},
        ], ensure_ascii=False), encoding='utf-8')

    def _new_topic(self):
        return {'id': 'lab', 'name': 'lab', 'keywords': ['lab'], 'items': [],
                'status': 'active'}

    def _on_disk(self):
        return json.loads((ts.topics_root() / 'lab.json').read_text(encoding='utf-8'))

    def test_same_id_todo_update_keeps_indexed_snapshot(self):
        t = self._new_topic()
        first = ts.scan_topic(t)
        self.assertEqual(first['new'], 1)
        self.assertEqual(t['items'][0]['ref'], {
            'id': 'sample', 'deadline': 'D1', 'urgency': '', 'status': 'pending'})

        # 待办源把同一 id 改期为 D2 且已完成。
        self._write_todo('D2', 'done')
        latest = ts._candidates_todos(t)[0][0]['ref']
        self.assertEqual((latest['deadline'], latest['status']), ('D2', 'done'))

        second = ts.scan_topic(t)
        self.assertEqual([first['new'], second['new']], [1, 0],
                         '同一 key 第二次扫描不应重复收录')
        on_disk = self._on_disk()
        indexed = on_disk['items'][0]['ref']
        self.assertEqual(indexed, {
            'id': 'sample', 'deadline': 'D1', 'urgency': '', 'status': 'pending'},
            '收录时快照保持首次值；T05 之前不会回写同一 id 的现值')
        self.assertNotEqual(latest, indexed,
                            '当前缺口：重扫不更新旧快照，读专题不能当作待办现值')
        self.assertEqual(on_disk['items'][0]['key'], 'todo:sample')

    def test_source_error_is_reported_but_not_persisted_and_snapshot_kept(self):
        t = self._new_topic()
        first = ts.scan_topic(t)
        self.assertEqual(first['new'], 1)
        self.assertTrue(self._on_disk().get('lastScanAt'))

        # 第四次来源失败：聊天适配器抛错/返回错误，其他来源为空。
        with patch.object(ts, '_candidates_chat',
                          lambda topic: ([], 'fixture-unavailable')):
            third = ts.scan_topic(t)

        self.assertTrue(third['errors'], '调用结果应带回来源错误')
        self.assertTrue(any('fixture-unavailable' in e for e in third['errors']))
        on_disk = self._on_disk()
        self.assertEqual(on_disk['items'][0]['ref'], {
            'id': 'sample', 'deadline': 'D1', 'urgency': '', 'status': 'pending'},
            '来源失败不应清掉已有快照')
        self.assertTrue(on_disk.get('lastScanAt'), '失败扫描仍会更新 lastScanAt')
        self.assertFalse(on_disk.get('errors'),
                         '当前缺口：errors 只在当次返回值里，磁盘不保留扫描缺口')


if __name__ == '__main__':
    unittest.main()
