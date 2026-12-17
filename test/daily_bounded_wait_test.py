"""有界等待、超时兜底、发信幂等（EXP-049）。

钉住 2026-12-08 那次真实事故：
  * 上游"接受连接但不回字节"，`urlopen(timeout=120)` 没兜住（py-spy 上同一栈停留 >10 分钟）；
  * `pool.map` / `as_completed` 没有超时参数 → 主线程永远等 → 整批日报卡死三次；
  * 每次重跑都发一封信，收件箱里堆了四封，其中一封的分类还是坏的。

于是补三样东西，这个文件钉住其中两样可单测的（发信幂等见 daily_mail 那组）。
"""
import sys
import pathlib
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

import biz_daily  # noqa: E402


class RunBoundedTests(unittest.TestCase):
    def test_hung_item_does_not_block_within_budget(self):
        """一个 worker 卡住时，必须在预算内返回，而不是等它。"""

        def work(index):
            if index == 1:
                time.sleep(30)          # 模拟"连上但不回包"
            return index * 10

        started = time.time()
        got = biz_daily._run_bounded(work, [0, 1, 2], workers=3, budget_s=1, label='测试')
        elapsed = time.time() - started

        self.assertLess(elapsed, 5, f'超过预算还在等：{elapsed:.1f}s')
        self.assertEqual(got[0], 0)
        self.assertEqual(got[2], 20)
        self.assertIsNone(got[1], '卡住的那篇应当按"没拿到结果"返回 None')

    def test_all_items_finish_normally_when_fast(self):
        got = biz_daily._run_bounded(lambda i: i + 1, [0, 1, 2], workers=2, budget_s=5)
        self.assertEqual(got, {0: 1, 1: 2, 2: 3})

    def test_exception_becomes_a_value_not_a_crash(self):
        def work(index):
            raise RuntimeError('boom')

        got = biz_daily._run_bounded(work, [0], workers=1, budget_s=2)
        self.assertIsInstance(got[0], RuntimeError)

    def test_empty_input(self):
        self.assertEqual(biz_daily._run_bounded(lambda i: i, [], workers=2, budget_s=1), {})


class TimeoutCoercionTests(unittest.TestCase):
    """`urlopen(timeout=None)` 等于没有超时；两个客户端都不许把 None 传下去。"""

    def test_ai_engine_rejects_zero_and_none(self):
        from _utils import AIEngine

        for bad in (None, 0, 0.0):
            engine = AIEngine('key', 'https://example.invalid', 'm', timeout=bad)
            self.assertEqual(engine.timeout, 45, f'timeout={bad!r} 没被兜住')

    def test_ai_engine_keeps_positive_value(self):
        from _utils import AIEngine

        self.assertEqual(AIEngine('key', 'https://example.invalid', 'm', timeout=15).timeout, 15)

    def test_jev_client_rejects_none(self):
        from jev_client import JevClient

        self.assertEqual(JevClient('key', timeout=None).timeout, 120)
        self.assertEqual(JevClient('key', timeout=30).timeout, 30)


class MissingResponseTests(unittest.TestCase):
    """没拿到模型响应时要带原因抛出去，不能让 None 流进正则解析。

    2026-12-11 实测：1034 篇 × 10 并发超出 240s 的默认预算，408 篇被判"没拿到响应"，
    但主循环把 None 直接交给 `re.search`，熔断日志的"首个错误"变成
    `TypeError: expected string or bytes-like object, got 'NoneType'`——与真正的原因无关，
    排障时被引到错误方向。空串更隐蔽：`re.search` 不报错，会被当成成功、留下 0 字摘要。
    """

    def test_missing_response_points_at_the_real_cause(self):
        with self.assertRaises(RuntimeError) as ctx:
            biz_daily._require_model_response((None, None))
        self.assertIn('没拿到模型响应', str(ctx.exception))

    def test_empty_response_is_a_failure_not_a_zero_length_summary(self):
        with self.assertRaises(ValueError) as ctx:
            biz_daily._require_model_response(('   ', None))
        self.assertIn('空响应', str(ctx.exception))

    def test_a_call_error_is_re_raised_unchanged(self):
        err = RuntimeError('boom')
        with self.assertRaises(RuntimeError) as ctx:
            biz_daily._require_model_response((None, err))
        self.assertIs(ctx.exception, err)

    def test_a_normal_response_passes_through(self):
        self.assertEqual(biz_daily._require_model_response(('【摘要】x', None)), '【摘要】x')

    def test_budget_timeout_maps_to_a_timeout_error_with_the_budget(self):
        from unittest.mock import patch

        articles = [{'title': 'T', 'account_name': 'A', 'fetched_md': '正文' * 200}]
        with patch.object(biz_daily, '_run_bounded', return_value={0: None}):
            results = biz_daily._summarise_articles_parallel(articles, 'deepseek', 'k')
        self.assertIsNone(results[0][0])
        self.assertIsInstance(results[0][1], TimeoutError)
        self.assertIn('预算', str(results[0][1]))


class SpeedBudgetTests(unittest.TestCase):
    """等待与并发的取值区间（EXP-051）。

    2026-12-09 实测：连续两晚在午夜前后，摘要上游"连上不回包"。`urlopen(timeout=)` 本身
    是有效的（本地静默服务实测 timeout=2 → 2.0s 抛 TimeoutError；timeout=None → 挂到底），
    所以慢不是因为"没超时"，而是**单次超时 × 篇数**在累加：1000 篇里几十篇卡住，
    6 并发 × 60 秒就是十几分钟。这几条把区间钉住，免得以后又悄悄调回"等三分钟"。
    """

    def test_batch_budget_is_minutes_not_quarter_hours(self):
        self.assertGreater(biz_daily.AI_BATCH_BUDGET_S, 0)
        self.assertLessEqual(biz_daily.AI_BATCH_BUDGET_S, 300,
                             '整批预算不该超过 5 分钟：一晚卡一次就够久了')

    def test_workers_are_raised_but_not_reckless(self):
        self.assertGreaterEqual(biz_daily.SUMMARY_WORKERS, 8)
        self.assertLessEqual(biz_daily.SUMMARY_WORKERS, 16, '并发太高会撞上游限流')
        self.assertGreaterEqual(biz_daily.JEV_WORKERS, 6)
        self.assertLessEqual(biz_daily.JEV_WORKERS, 12)

    def test_single_request_timeout_is_short(self):
        from _utils import AIEngine, DeepSeekEngine

        self.assertEqual(AIEngine('k', 'https://example.invalid', 'm').timeout, 45)
        self.assertEqual(DeepSeekEngine('k').timeout, 60)


if __name__ == '__main__':
    unittest.main()
