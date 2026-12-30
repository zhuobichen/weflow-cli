"""D3：日报来源汇总必须把 ok / empty（未更新）/ failed（读取失败）/ skipped 分开。

这些是 `.articles.json.sourceStatus.summary` 与 `README.md`「来源状态」的直接来源；
CLI 包装只读取结构化字段，不应把 empty 说成 failed，也不应把 skipped 报成缺口。
"""
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import daily_sources as ds  # noqa: E402


def four_sources():
    return [
        ds.source_entry('rss', 1, state='ok', items=3, added=2),
        ds.source_entry('rss', 2, state='empty', items=0, added=0),
        ds.source_entry('browser-history', state='failed', error='BROWSER_HISTORY_READ_FAILED'),
        ds.source_entry('local', state='skipped'),
    ]


class DailySourceSummaryTests(unittest.TestCase):
    def test_summary_keeps_four_states_separate(self):
        summary = ds.summarize(four_sources())
        self.assertEqual(summary['total'], 4)
        self.assertEqual(summary['ok'], 1)
        self.assertEqual(summary['empty'], 1)
        self.assertEqual(summary['failed'], 1)
        self.assertEqual(summary['skipped'], 1)
        self.assertEqual(summary['keptArticles'], 2, '只统计 state=ok 的来源')
        self.assertEqual(summary['failedSources'], ['浏览记录'])
        self.assertEqual(summary['emptySources'], ['RSS 订阅源 #2'])
        self.assertNotIn('RSS 订阅源 #2', summary['failedSources'],
                         '未更新不是失败，不能进 failedSources')
        self.assertNotIn('浏览记录', summary['emptySources'])

    def test_gap_is_attention_flag_not_failure_count(self):
        """summary.gap 在 empty 或 failed 时都为真，调用方不能拿它当 failed 用。"""
        empty_only = ds.summarize([ds.source_entry('rss', 1, state='empty')])
        self.assertEqual(empty_only['failed'], 0)
        self.assertEqual(empty_only['empty'], 1)
        self.assertTrue(empty_only['gap'])
        self.assertEqual(empty_only['failedSources'], [])
        failed_only = ds.summarize([ds.source_entry('rss', 1, state='failed', error='RSS_FETCH_FAILED')])
        self.assertEqual(failed_only['empty'], 0)
        self.assertEqual(failed_only['failed'], 1)
        self.assertTrue(failed_only['gap'])

    def test_skipped_is_not_a_gap_and_not_failure(self):
        summary = ds.summarize([
            ds.source_entry('rss', 1, state='ok', added=1),
            ds.source_entry('local', state='skipped'),
        ])
        self.assertEqual(summary['skipped'], 1)
        self.assertEqual(summary['failed'], 0)
        self.assertEqual(summary['empty'], 0)
        self.assertFalse(summary['gap'], '明确跳过不算缺口')
        brief = ds.render_brief([
            ds.source_entry('rss', 1, state='ok', added=1),
            ds.source_entry('local', state='skipped'),
        ])
        self.assertIn('跳过 1 个', brief)
        self.assertNotIn('缺口', brief, '没有 failed/empty 时不能制造缺口告警')
        self.assertNotIn('失败', brief)

    def test_render_brief_separates_empty_from_failed_and_keeps_success(self):
        brief = ds.render_brief(four_sources())
        self.assertIn('成功 1 个（RSS 订阅源 #1：2 篇）', brief)
        self.assertIn('未更新 1 个（RSS 订阅源 #2）', brief)
        self.assertIn('失败 1 个（浏览记录：BROWSER_HISTORY_READ_FAILED）', brief)
        self.assertIn('跳过 1 个', brief)
        self.assertIn('1 个来源失败、1 个来源未更新', brief)
        self.assertIn('成功来源的 2 篇已保留', brief)
        # empty 来源不能被列进失败括号里
        failed_part = brief.split('失败 1 个（', 1)[1].split('）', 1)[0]
        self.assertNotIn('RSS 订阅源 #2', failed_part)

    def test_render_brief_empty_only_does_not_say_failed(self):
        brief = ds.render_brief([
            ds.source_entry('rss', 1, state='empty'),
            ds.source_entry('local', state='ok', added=1),
        ])
        self.assertIn('未更新 1 个', brief)
        self.assertNotIn('失败', brief)
        self.assertIn('1 个来源未更新', brief)

    def test_render_lines_readme_buckets_are_separate(self):
        lines = ds.render_lines(four_sources())
        text = '\n'.join(lines)
        self.assertIn('## 来源状态', text)
        self.assertIn('- 成功：RSS 订阅源 #1（2 篇，命中 3）', text)
        self.assertIn('- 未更新：RSS 订阅源 #2', text)
        self.assertIn('- 失败：浏览记录（BROWSER_HISTORY_READ_FAILED）', text)
        self.assertIn('- 跳过：本地订阅号推送', text)
        self.assertIn('1 个来源失败、1 个来源未更新', text)
        failed_line = [ln for ln in lines if ln.startswith('- 失败：')][0]
        self.assertNotIn('RSS 订阅源 #2', failed_line)
        empty_line = [ln for ln in lines if ln.startswith('- 未更新：')][0]
        self.assertNotIn('浏览记录', empty_line)

    def test_error_codes_are_aggregate_only(self):
        entry = ds.source_entry('rss', 1, state='failed', error='https://example.invalid/feed?token=x')
        self.assertEqual(entry['error'], 'UNKNOWN_SOURCE_FAILURE')
        missing = ds.source_entry('rss', 1, state='failed')
        self.assertEqual(missing['error'], 'UNKNOWN_SOURCE_FAILURE')
        self.assertNotIn('example.invalid', str(entry))
        self.assertNotIn('/', str(entry.get('error', '')))

    def test_merge_keeps_old_untried_sources_and_current_summary(self):
        previous = {'sources': four_sources()}
        current = [ds.source_entry('rss', 1, state='ok', items=4, added=3)]
        merged = ds.merge_sources(previous, current)
        by_name = {s['name']: s for s in merged['sources']}
        self.assertEqual(by_name['rss#1']['added'], 3, '本次尝试过的来源以本次为准')
        self.assertEqual(by_name['rss#2']['state'], 'empty', '本次没尝试的旧状态要保留')
        self.assertEqual(by_name['browser-history']['state'], 'failed')
        self.assertEqual(by_name['local']['state'], 'skipped')
        self.assertEqual(merged['summary']['ok'], 1)
        self.assertEqual(merged['summary']['empty'], 1)
        self.assertEqual(merged['summary']['failed'], 1)
        self.assertEqual(merged['summary']['skipped'], 1)
        self.assertEqual(merged['summary']['keptArticles'], 3)

    def test_empty_inputs_render_nothing(self):
        self.assertEqual(ds.render_brief([]), '')
        self.assertEqual(ds.render_lines([]), [])
        self.assertEqual(ds.summarize([])['total'], 0)
        self.assertFalse(ds.summarize([])['gap'])

    def test_unknown_state_entry_is_counted_as_failed_only_in_summarize_source_entry(self):
        # source_entry 把非法 state 归一成 failed；summarize 对未知 state 不计数（不会静默变 ok）
        entry = ds.source_entry('rss', 1, state='bogus')
        self.assertEqual(entry['state'], 'failed')
        self.assertEqual(entry['error'], 'UNKNOWN_SOURCE_FAILURE')
        summary = ds.summarize([{'name': 'x', 'state': 'bogus'}])
        self.assertEqual(summary['total'], 1)
        self.assertEqual(summary['ok'], 0)
        self.assertEqual(summary['failed'], 0)


if __name__ == '__main__':
    unittest.main()
