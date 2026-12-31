"""方向 4 的第一步：`scripts/_cli.py` 的信封与退出码语义。

只测 helper 本身（纯 stdout + exit code），不碰真实库。
"""
from __future__ import annotations

import io
import json
import pathlib
import re
import sys
import unittest
from contextlib import redirect_stdout

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

import _cli  # noqa: E402


class EnvelopeTest(unittest.TestCase):
    def run_emit(self, fn):
        buf = io.StringIO()
        with redirect_stdout(buf):
            fn()
        return json.loads(buf.getvalue().strip())

    def test_ok_shape(self):
        got = self.run_emit(lambda: _cli.ok(hits=[1, 2]))
        self.assertIs(got['success'], True)
        self.assertEqual(got['hits'], [1, 2])

    def test_emit_keeps_success_flag(self):
        got = self.run_emit(lambda: _cli.emit({'success': False, 'error': 'x'}))
        self.assertIs(got['success'], False)

    def test_fail_prints_envelope_and_exits_1(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            with self.assertRaises(SystemExit) as ctx:
                _cli.fail('读不到库', 'NO_DB')
        self.assertEqual(ctx.exception.code, 1)
        got = json.loads(buf.getvalue().strip())
        self.assertEqual(got, {'success': False, 'error': '读不到库', 'code': 'NO_DB'})

    def test_fail_truncates_long_error(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            with self.assertRaises(SystemExit):
                _cli.fail('x' * 2000)
        self.assertLessEqual(len(json.loads(buf.getvalue())['error']), 500)

    def test_json_mode_helper(self):
        self.assertTrue(_cli.is_json_mode(['--json']))
        self.assertFalse(_cli.is_json_mode(['--query', 'x']))

    def test_envelope_is_valid_json(self):
        # 中文不转义：脚本输出的可读性约定
        buf = io.StringIO()
        with redirect_stdout(buf):
            _cli.ok(提示='中文')
        raw = buf.getvalue().strip()
        self.assertIn('中文', raw)
        self.assertEqual(json.loads(raw)['提示'], '中文')

def adopters() -> list[str]:
    """哪些脚本已经改用共享信封（只许变多）。"""
    out = []
    for path in sorted(p for p in (ROOT / 'scripts').rglob('*.py') if '__pycache__' not in p.parts):
        if path.name == '_cli.py':
            continue
        src = path.read_text(encoding='utf-8', errors='replace')
        if 'from _cli import' in src or 'import _cli' in src:
            out.append(path.name)
    return out


class AdoptionTest2(unittest.TestCase):
    #: 迁移进度：每收一个脚本就把这里 +1（只许变多，防回潮）
    BASELINE = 44

    def test_adoption_only_grows(self):
        got = adopters()
        self.assertGreaterEqual(len(got), self.BASELINE,
                                '有脚本退回了自己拼信封：%s' % got)

    def test_detector_has_positive_control(self):
        # 正对照：检测器必须真能认出"用了 _cli"的源文件，否则"0 个采用者"是假结论
        sample = 'from _cli import emit' + chr(10)
        self.assertTrue('from _cli import' in sample or 'import _cli' in sample)
        self.assertIn('search_messages.py', adopters())

    def test_adopted_scripts_still_compile(self):
        import py_compile
        for name in adopters():
            py_compile.compile(str(ROOT / 'scripts' / name), doraise=True)

class EquivalenceTest(unittest.TestCase):
    """`emit` 必须与它替换掉的 `print(json.dumps(...))` **逐字等价**。

    批量替换敢做的前提就是这条等价性；把它写成测试，将来有人改 emit 的默认值会立刻红。
    """

    def capture(self, fn):
        buf = io.StringIO()
        with redirect_stdout(buf):
            fn()
        return buf.getvalue()

    def test_default_matches_json_dumps_default(self):
        payload = {'error': '读不到库', 'n': 1}
        # json.dumps 默认 ensure_ascii=True；emit 默认 False，所以替换时必须显式补 True
        self.assertEqual(self.capture(lambda: _cli.emit(payload, ensure_ascii=True)),
                         json.dumps(payload) + chr(10))

    def test_ascii_false_matches(self):
        payload = {'error': '读不到库'}
        self.assertEqual(self.capture(lambda: _cli.emit(payload)),
                         json.dumps(payload, ensure_ascii=False) + chr(10))

    def test_indent_matches(self):
        payload = {'a': {'b': 1}}
        self.assertEqual(self.capture(lambda: _cli.emit(payload, indent=2)),
                         json.dumps(payload, ensure_ascii=False, indent=2) + chr(10))

class RemainingEnvelopeTest(unittest.TestCase):
    """还没收的 `print(json.dumps(` **只许变少**。

    采用度基线管"别退回去"，这条管"别再加新的"。剩下的 53 处多是
    `file=sys.stderr` / 多参数 print / 非信封输出，要逐个判断，不能机械替换。
    """

    BASELINE = 53

    def count(self):
        total = 0
        for path in (p for p in pathlib.Path(ROOT / 'scripts').rglob('*.py') if '__pycache__' not in p.parts):
            src = path.read_text(encoding='utf-8', errors='replace')
            total += len(re.findall(r'print\(json\.dumps\(', src))
        return total

    def test_remaining_only_shrinks(self):
        got = self.count()
        self.assertLessEqual(got, self.BASELINE,
                             '又新增了手写信封（%d > %d）：请用 _cli.emit/ok/fail' % (got, self.BASELINE))

    def test_counter_has_positive_control(self):
        # 正对照：计数器必须真能数到东西，否则"0 处剩余"是假结论
        self.assertGreater(self.count(), 0)




class FailureEnvelopeCodeTest(unittest.TestCase):
    """**每条失败信封都要有 `code`**（2026-12-08 审核 P1-2）。

    契约（docs/DOWNSTREAM.md §4）说下游按 `code` 分支，那就不能有"只有 error"的失败信封。
    这条扫的是脚本源码里的字面量对象：`{'success': False, ...}` 里必须有 `code`。
    `_cli.fail()` 默认补 `FAILED`，所以新脚本只要走它就不会漏。
    """

    def test_every_failure_literal_has_code(self):
        missing = []
        for path in (p for p in pathlib.Path(ROOT / 'scripts').rglob('*.py') if '__pycache__' not in p.parts):
            src = path.read_text(encoding='utf-8', errors='replace')
            for m in re.finditer(r"\{\s*['\"]success['\"]\s*:\s*False", src):
                i = src.rfind('{', 0, m.end())
                depth, j = 0, i
                while j < len(src):
                    if src[j] == '{':
                        depth += 1
                    elif src[j] == '}':
                        depth -= 1
                        if depth == 0:
                            break
                    j += 1
                block = src[i:j + 1]
                if "'code'" not in block and '"code"' not in block:
                    missing.append('%s:%d' % (path.name, src[:i].count('\n') + 1))
        self.assertEqual(missing, [], '这些失败信封没有 code（下游分支会落空）：%s' % missing)

    def test_fail_helper_defaults_to_a_code(self):
        src = (ROOT / 'scripts' / '_cli.py').read_text(encoding='utf-8')
        self.assertIn("'code': code or 'FAILED'", src,
                      '_cli.fail 必须给默认 code，否则漏传 code 的调用点又会产出无 code 信封')


if __name__ == '__main__':
    unittest.main()
