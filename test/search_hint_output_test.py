"""C3：search-messages 的下一步提示（纯函数 + Python 入口输出/交互门控）。

不读真实微信库、不碰真实 HOME：
- `_search_hint` 直接用合成 payload 测顺序、门控、保守措辞与隐私；
- `main()` 用替身模块驱动，在临时 HOME 下以子进程跑真实入口输出，验证
  `WEFLOW_INTERNAL_HINT_TTY=1` 的文本模式才会打印 `下一步`，管道/未设置/`--json`
  下没有新增尾注，且既有 JSON 字段与覆盖说明保持不变。
"""
from __future__ import annotations

import importlib.util
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import textwrap
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('search_messages_hint_under_test', SCRIPTS / 'search_messages.py')
sm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sm)

ALLOWED_FLAGS = {'--deep', '--json', '--since', '--until', '--all', '--limit', '--talker', '--with-text'}


def sample(built=True, stale=False, failed=0, hits=0, **opts):
    return dict(
        success=True,
        hits=[{} for _ in range(hits)],
        coverage=dict(
            index=dict(built=built, stale=stale),
            shards=dict(failed=failed, scanned=2, opened=2 - failed),
        ),
        **opts,
    )


def hint(payload, **opts):
    return sm._search_hint(payload, tty=opts.pop('tty', True), limit=opts.pop('limit', 20), **opts)


class SearchHintPureTest(unittest.TestCase):
    def test_zero_hits_stale_index_points_to_index_status(self):
        out = hint(sample(stale=True))
        self.assertIn('weflow-cli index status', out)
        self.assertNotIn('同步', out)
        self.assertNotIn('构建', out)
        self.assertNotIn('build', out)

    def test_zero_hits_skipped_shards_points_to_index_status(self):
        p = sample()
        p['coverage']['index']['skippedShards'] = ['DEMO_LOCAL_PATH']
        out = hint(p)
        self.assertIn('weflow-cli index status', out)
        self.assertNotIn('DEMO', out)

    def test_zero_hits_index_not_built_points_to_index_status(self):
        out = hint(sample(built=False))
        self.assertIn('weflow-cli index status', out)
        self.assertNotIn('--limit', out)

    def test_unreadable_shards_beat_index_and_truncation(self):
        for n in (0, 1, 20):
            advice = hint(sample(stale=True, failed=1, hits=n, truncated=True))
            self.assertIn('weflow-cli check --deep --json', advice)
            self.assertNotIn('index status', advice)
            self.assertNotIn('--limit', advice)

    def test_all_words_only_when_multiple_terms(self):
        multi = hint(sample(allWords=True, query=['甲', '乙']))
        self.assertIn('去掉 --all', multi)
        self.assertIn('任一', multi)
        single = hint(sample(allWords=True, query=['甲']))
        self.assertNotIn('--all', single)
        no_all = hint(sample(allWords=False, query=['甲', '乙']))
        self.assertNotIn('--all', no_all)

    def test_date_range_hint_uses_real_flags(self):
        since = hint(sample(since='30d'))
        until = hint(sample(until='2026-01-01'))
        for out in (since, until):
            self.assertIn('--since', out)
            self.assertIn('--until', out)
        self.assertNotIn('DEMO', hint(sample(since='DEMO_DATE')))

    def test_zero_hits_falls_back_to_short_word(self):
        out = hint(sample())
        self.assertIn('短词', out)
        self.assertNotIn('--all', out)
        self.assertNotIn('--since', out)

    def test_missing_or_failed_payload_has_no_hint(self):
        self.assertIsNone(hint({}))
        self.assertIsNone(hint(dict(success=False, hits=[])))
        self.assertIsNone(hint(dict(success=True, hits='not-a-list')))
        self.assertIsNone(hint(dict(success=True)))

    def test_only_interactive_tty_gets_hint(self):
        self.assertIsNone(hint(sample(stale=True), tty=False))
        self.assertIsNone(hint(sample(stale=True), tty=None))
        self.assertIsNone(hint(sample(stale=True), tty='1'))
        self.assertIsNotNone(hint(sample(stale=True), tty=True))

    def test_truncated_limit_is_conservative(self):
        out = hint(sample(hits=2, truncated=True), limit=20)
        self.assertIn('可能还有更多', out)
        self.assertIn('--limit 设为 40', out)
        self.assertIn('--limit 设为 100', hint(sample(hits=2, truncated=True), limit=75))
        at_cap = hint(sample(hits=2, truncated=True), limit=100)
        self.assertIn('可能还有更多', at_cap)
        self.assertNotIn('--limit', at_cap)
        self.assertIn('--talker', at_cap)
        self.assertIn('时间范围', at_cap)

    def test_truncated_limit_ignores_non_positive_or_non_int(self):
        for bad in (0, -5, None, '20', True):
            out = hint(sample(hits=2, truncated=True), limit=bad)
            self.assertNotIn('--limit', out)

    def test_multiple_hits_not_truncated_is_quiet(self):
        self.assertIsNone(hint(sample(hits=2)))

    def test_single_hit_suggests_json_or_with_text_json(self):
        plain = hint(sample(hits=1))
        self.assertIn('--with-text --json', plain)
        self.assertIn('1500', plain)
        detailed = hint(sample(hits=1), detail_requested=True)
        self.assertIn('--json', detailed)
        self.assertNotIn('--with-text', detailed)

    def test_no_user_data_or_unknown_flags_in_any_suggestion(self):
        payloads = [
            sample(stale=True),
            sample(built=False),
            sample(allWords=True, query=['DEMO_PRIVATE_TEXT', 'OTHER_PRIVATE']),
            sample(since='DEMO_SINCE', until='DEMO_UNTIL', query=['DEMO_PRIVATE_TEXT']),
            sample(hits=2, truncated=True),
            sample(hits=2, truncated=True),
            sample(hits=1).copy(),
            sample(failed=1, stale=True, hits=1, truncated=True),
        ]
        payloads[5]['coverage']['index']['skippedShards'] = ['DEMO_LOCAL_PATH']
        payloads[6]['query'] = ['DEMO_PRIVATE_TEXT']
        payloads[6]['snippet'] = 'DEMO_SNIPPET'
        payloads[6]['coverage']['note'] = 'DEMO_NOTE'
        payloads[6]['coverage']['index']['skippedShards'] = ['http://DEMO_URL/x']
        for p in payloads:
            for out in (hint(p), hint(p, limit=75)):
                if out is None:
                    continue
                self.assertNotIn('DEMO', out)
                self.assertNotIn('http', out)
                self.assertNotIn('/', out)
                self.assertNotIn('\\', out)
                flags = set(re.findall(r'--[a-z][a-z0-9-]*', out))
                self.assertTrue(flags <= ALLOWED_FLAGS, '提示用了不存在的参数: %s' % (flags - ALLOWED_FLAGS))
                # 命令片段只允许已知入口。
                for cmd in re.findall(r'weflow-cli [a-z-]+', out):
                    self.assertIn(cmd, {'weflow-cli check', 'weflow-cli index'})


HARNESS = textwrap.dedent('''
    import json
    import os
    import sys
    import types

    sys.path.insert(0, os.environ['WEFLOW_TEST_SCRIPTS'])
    import search_messages as sm

    scenario = json.loads(os.environ['WEFLOW_TEST_SCENARIO'])
    status = scenario.get('index_status') or {}
    fake_index = types.ModuleType('msg_index')
    fake_index.status = lambda config: dict(status)
    fake_index.query = lambda *args, **kwargs: []
    fake_index.build = lambda *args, **kwargs: {'ok': True}
    fake_index.describe = lambda *args, **kwargs: ''
    sys.modules['msg_index'] = fake_index

    sm.load_config = lambda: {'ntDbPath': scenario.get('dbPath', '')}
    sm.visibility_mod.load_state = lambda config: {'mode': 'off'}
    sm.rc._open_fts = lambda config: (None, '')
    sm.rc.display_names = lambda config: dict(scenario.get('names') or {})
    sm.rc.classify = lambda username: '单聊'

    def fake_search(conn, terms, since, until, limit, all_words=False, sort_by='time', visibility_state=None):
        rows = [dict(r) for r in (scenario.get('rows') or [])]
        return rows[:limit], ['message_fts_v4_0'], len(rows)

    sm.search = fake_search
    sm.coverage = lambda config, conn, tables: dict(scenario.get('coverage') or {})

    sys.argv = ['search_messages.py'] + list(scenario.get('args') or [])
    raise SystemExit(sm.main())
''')


class SearchHintEntryTest(unittest.TestCase):
    """真实 Python 入口（替身数据库）在临时 HOME 下的文本/JSON输出。"""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix='weflow-search-hint-')
        self.home = pathlib.Path(self._tmp.name) / 'home'
        self.home.mkdir()
        self.harness = pathlib.Path(self._tmp.name) / 'harness.py'
        self.harness.write_text(HARNESS, encoding='utf-8')

    def tearDown(self):
        self._tmp.cleanup()

    def run_entry(self, args, *, marker=None, scenario=None):
        scenario = dict(scenario or {})
        scenario['args'] = list(args)
        scenario.setdefault('index_status', {
            'mode': 'fts5', 'built': True, 'stale': False, 'rows': 5,
            'updatedAt': '', 'skippedShards': [],
        })
        scenario.setdefault('coverage', {
            'indexed': 10, 'total': 20, 'percent': 50.0,
            'note': '合成覆盖说明', 'shards': {'scanned': 2, 'opened': 2, 'failed': 0},
        })
        scenario.setdefault('rows', [])
        scenario.setdefault('names', {})
        env = {k: v for k, v in os.environ.items()
               if k not in ('WEFLOW_INTERNAL_HINT_TTY', 'WEFLOW_TALKER', 'WEFLOW_OUTPUT_FORMAT')}
        env.update({
            'HOME': str(self.home),
            'USERPROFILE': str(self.home),
            'PYTHONIOENCODING': 'utf-8',
            'WEFLOW_TEST_SCRIPTS': str(SCRIPTS),
            'WEFLOW_TEST_SCENARIO': json.dumps(scenario, ensure_ascii=False),
        })
        if marker is not None:
            env['WEFLOW_INTERNAL_HINT_TTY'] = marker
        proc = subprocess.run(
            [sys.executable, '-B', str(self.harness)],
            cwd=str(self.home), env=env, capture_output=True,
            text=True, encoding='utf-8', timeout=60,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return proc.stdout

    def hint_lines(self, out):
        return [line for line in out.splitlines() if line.startswith('下一步')]

    def test_text_tty_zero_hits_shows_one_hint_and_keeps_coverage_caveat(self):
        out = self.run_entry(['--query', 'DEMO_PRIVATE_QUERY'], marker='1', scenario={
            'index_status': {'mode': 'fts5', 'built': True, 'stale': True, 'rows': 5,
                             'updatedAt': '', 'skippedShards': []},
        })
        self.assertEqual(len(self.hint_lines(out)), 1, out)
        self.assertIn('weflow-cli index status', self.hint_lines(out)[0])
        self.assertIn('覆盖', out)
        self.assertIn('未命中不能证明', out)
        self.assertNotIn('DEMO_PRIVATE_QUERY', out)

    def test_text_pipe_without_marker_has_no_hint_but_keeps_coverage_caveat(self):
        for marker in (None, '0'):
            out = self.run_entry(['--query', '部署'], marker=marker, scenario={
                'index_status': {'mode': 'fts5', 'built': True, 'stale': True, 'rows': 5,
                                 'updatedAt': '', 'skippedShards': []},
            })
            self.assertEqual(self.hint_lines(out), [], out)
            self.assertIn('本次范围内未命中字面关键词', out)
            self.assertIn('未命中不能证明', out)

    def test_text_tty_unreadable_shards_beats_stale_index(self):
        out = self.run_entry(['--query', '部署'], marker='1', scenario={
            'index_status': {'mode': 'fts5', 'built': True, 'stale': True, 'rows': 5,
                             'updatedAt': '', 'skippedShards': ['DEMO_LOCAL_PATH']},
            'coverage': {'indexed': 10, 'total': 20, 'percent': 50.0, 'note': '合成',
                         'shards': {'scanned': 5, 'opened': 4, 'failed': 1}},
        })
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('weflow-cli check --deep --json', lines[0])
        self.assertNotIn('index status', lines[0])
        self.assertIn('1 个分片不可读', out)
        self.assertNotIn('DEMO', out)

    def test_text_tty_zero_hits_index_not_built(self):
        out = self.run_entry(['--query', '部署'], marker='1', scenario={
            'index_status': {'mode': 'fts5', 'built': False, 'stale': False, 'rows': 0,
                             'updatedAt': '', 'skippedShards': []},
        })
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('weflow-cli index status', lines[0])
        self.assertIn('未启用', lines[0])

    def test_text_tty_zero_hits_all_words_and_date_range_use_real_flags(self):
        out = self.run_entry(['--query', '部署 上线', '--all'], marker='1')
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('去掉 --all', lines[0])
        self.assertNotIn('部署', lines[0])

        out = self.run_entry(['--query', 'DEMO_PRIVATE_QUERY', '--since', '7d'], marker='1')
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('--since', lines[0])
        self.assertIn('--until', lines[0])
        self.assertNotIn('DEMO_PRIVATE_QUERY', lines[0])

    def test_text_tty_one_hit_suggests_detail_without_leaking_snippet(self):
        scenario = {
            'names': {'wxid_demo': '示例群'},
            'rows': [{'talker': 'wxid_demo', 'time': 1700000000, 'localId': 1,
                      'content': 'DEMO_SNIPPET 部署完成', 'kindHint': ''}],
        }
        out = self.run_entry(['--query', '部署'], marker='1', scenario=scenario)
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('--with-text --json', lines[0])
        self.assertNotIn('DEMO_SNIPPET', lines[0])
        self.assertIn('命中 1 条', out)
        self.assertIn('未命中不能证明', out)

        out = self.run_entry(['--query', '部署', '--with-text'], marker='1', scenario=scenario)
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('--json', lines[0])
        self.assertNotIn('--with-text', lines[0])

    def test_text_tty_truncated_hints_real_limit_or_talker(self):
        rows = [{'talker': 'wxid_demo', 'time': 1700000000 + i, 'localId': i + 1,
                 'content': '部署 %d' % i, 'kindHint': ''} for i in range(2)]
        out = self.run_entry(['--query', '部署', '--limit', '2'], marker='1', scenario={
            'names': {'wxid_demo': '示例群'}, 'rows': rows,
        })
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('--limit 设为 4', lines[0])
        self.assertIn('可能还有更多', lines[0])

        rows = [{'talker': 'wxid_demo', 'time': 1700000000 + i, 'localId': i + 1,
                 'content': '部署 %d' % i, 'kindHint': ''} for i in range(100)]
        out = self.run_entry(['--query', '部署', '--limit', '100'], marker='1', scenario={
            'names': {'wxid_demo': '示例群'}, 'rows': rows,
        })
        lines = self.hint_lines(out)
        self.assertEqual(len(lines), 1, out)
        self.assertIn('--talker', lines[0])
        self.assertNotIn('--limit', lines[0])

    def test_json_mode_keeps_single_parseable_object_and_never_adds_hint(self):
        scenario = {
            'index_status': {'mode': 'fts5', 'built': True, 'stale': True, 'rows': 5,
                             'updatedAt': '', 'skippedShards': []},
            'names': {'wxid_demo': '示例群'},
            'rows': [{'talker': 'wxid_demo', 'time': 1700000000, 'localId': 1,
                      'content': '部署完成', 'kindHint': ''}],
        }
        out = self.run_entry(['--query', '部署', '--limit', '1', '--json'], marker='1', scenario=scenario)
        self.assertNotIn('下一步', out)
        payload = json.loads(out)
        self.assertTrue(payload['success'])
        self.assertEqual(payload['query'], ['部署'])
        self.assertEqual(len(payload['hits']), 1)
        self.assertTrue(payload['truncated'])
        self.assertTrue(payload['coverage']['index']['stale'])
        for key in ('success', 'query', 'since', 'until', 'scope', 'allWords', 'sort', 'talkers',
                    'scannedTables', 'coverage', 'scannedRows', 'elapsedMs', 'hits', 'truncated'):
            self.assertIn(key, payload)
        # 空命中 JSON 也必须是单份 JSON，无提示。
        empty = self.run_entry(['--query', '不存在', '--json'], marker='1', scenario={
            'index_status': scenario['index_status'],
            'coverage': {'indexed': 10, 'total': 20, 'percent': 50.0, 'note': '合成',
                         'shards': {'scanned': 2, 'opened': 2, 'failed': 0}},
        })
        self.assertNotIn('下一步', empty)
        payload = json.loads(empty)
        self.assertEqual(payload['hits'], [])
        self.assertFalse(payload['truncated'])
        self.assertIn('index', payload['coverage'])

    def test_text_tty_never_suggests_unknown_flags(self):
        scenarios = [
            (['--query', '部署'], {}),
            (['--query', '部署', '--all'], {'rows': []}),
            (['--query', '部署 上线', '--all'], {}),
            (['--query', '部署', '--since', '7d'], {}),
            (['--query', '部署', '--limit', '2'], {'names': {'wxid_demo': '示例群'}, 'rows': [
                {'talker': 'wxid_demo', 'time': 1700000000 + i, 'localId': i + 1,
                 'content': '部署 %d' % i, 'kindHint': ''} for i in range(2)]}),
            (['--query', '部署'], {'names': {'wxid_demo': '示例群'}, 'rows': [
                {'talker': 'wxid_demo', 'time': 1700000000, 'localId': 1,
                 'content': '部署完成', 'kindHint': ''}]}),
        ]
        for args, extra in scenarios:
            base = {'index_status': {'mode': 'fts5', 'built': True, 'stale': True, 'rows': 5,
                                     'updatedAt': '', 'skippedShards': []}}
            base.update(extra)
            out = self.run_entry(args, marker='1', scenario=base)
            for line in self.hint_lines(out):
                flags = set(re.findall(r'--[a-z][a-z0-9-]*', line))
                self.assertTrue(flags <= ALLOWED_FLAGS, '%s -> %s' % (args, flags - ALLOWED_FLAGS))


if __name__ == '__main__':
    unittest.main()
