"""D4（weflow-output-handoff）：promises/leads 条件不满足时保留边界，不把零条当没有，
也不给出"直接联系对方/发消息"之类建议；覆盖不足先指向 check。

ask 的路由/判定/引用/覆盖分离由既有 test/ask_pipeline_test.py（insufficient、引用校验、
unimplemented）与 test/ask-consumer.test.ts（人类输出与 JSON 判定）钉住；这里补
promises/leads 共享边界说明的阴性对照，避免两者口径漂移。
"""
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from promises import read_coverage  # noqa: E402


class PromisesLeadsBoundaryTests(unittest.TestCase):
    def test_zero_items_complete_says_rule_list_not_exhaustive(self):
        cov, note = read_coverage(2, [], {}, [], subject='承诺')
        self.assertEqual(cov['coverage'], 'complete')
        self.assertEqual(cov['warnings'], [])
        self.assertIn('零条不能证明没有承诺', note)
        self.assertNotIn('联系', note)
        self.assertNotIn('发消息', note)

    def test_zero_items_unverified_or_partial_points_to_check(self):
        for failures, report, want in [([{'x': 1}], {}, 'unverified'), ([], {'table_errors': 1}, 'partial')]:
            cov, note = read_coverage(1, failures, report, [], subject='线索')
            self.assertEqual(cov['coverage'], want)
            self.assertIn('不能证明没有线索', note)
            self.assertIn('weflow-cli check --deep --json', note)
            self.assertNotIn('发消息', note)

    def test_items_with_complete_coverage_no_boundary_noise(self):
        cov, note = read_coverage(2, [], {}, [{'x': 1}], subject='承诺')
        self.assertEqual(cov['coverage'], 'complete')
        self.assertEqual(note, '')


if __name__ == '__main__':
    unittest.main()
