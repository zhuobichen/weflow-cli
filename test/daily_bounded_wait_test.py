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
            self.assertEqual(engine.timeout, 60, f'timeout={bad!r} 没被兜住')

    def test_ai_engine_keeps_positive_value(self):
        from _utils import AIEngine

        self.assertEqual(AIEngine('key', 'https://example.invalid', 'm', timeout=15).timeout, 15)

    def test_jev_client_rejects_none(self):
        from jev_client import JevClient

        self.assertEqual(JevClient('key', timeout=None).timeout, 120)
        self.assertEqual(JevClient('key', timeout=30).timeout, 30)


if __name__ == '__main__':
    unittest.main()
