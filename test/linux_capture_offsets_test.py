"""linux_capture.py 的断点偏移表：只收实测/核对过的版本，值要精确，未知版本要明确拒绝。"""
import pathlib
import sys
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

import linux_capture  # noqa: E402


class KnownCallSitesTests(unittest.TestCase):
    def test_verified_versions_keep_their_exact_offsets(self):
        # 偏移敲错是这类修复最致命的回归：不能只断言"在范围里"。
        self.assertEqual(linux_capture.KNOWN_CALL_SITES['4.1.13.26'], 0x62A2C73)
        self.assertEqual(linux_capture.KNOWN_CALL_SITES['4.1.13.29'], 0x62A2A36)

    def test_offsets_are_nonzero(self):
        for version, offset in linux_capture.KNOWN_CALL_SITES.items():
            self.assertGreater(offset, 0, f'{version} 的断点偏移不能是 0')
            self.assertLess(offset, 0x10000000, f'{version} 的偏移看起来不像 PIE 内偏移')


class UnknownVersionTests(unittest.TestCase):
    def test_unknown_version_is_rejected_instead_of_guessing(self):
        with patch.object(linux_capture, 'find_wechat_pid', return_value=1234), \
             patch.object(linux_capture, 'wechat_version', return_value='9.9.9.99'):
            with self.assertRaises(SystemExit) as ctx:
                linux_capture.capture(timeout=1, log_path=pathlib.Path('/tmp/never-used.log'))
        message = str(ctx.exception)
        self.assertIn('还没有验证过断点偏移', message)
        self.assertIn('4.1.13.29', message, '已支持列表里要有 4.1.13.29')


if __name__ == '__main__':
    unittest.main()
