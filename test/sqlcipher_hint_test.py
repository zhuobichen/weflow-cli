#!/usr/bin/env python3
"""Python 脚本侧的 `sqlcipher3` 安装提示也按平台给（issue #21 的 macOS 真机教训）。

同一句 `pip install sqlcipher3` 在三个平台不是一回事：Windows 有预编译轮子；
macOS 没有（2026-12-05 真机实测：Ventura 13.7.8 + 系统 Python 3.9.6，
`pip install sqlcipher3-binary` 直接 No matching distribution），必须先 `brew install
sqlcipher`；Linux 要 `libsqlcipher-dev`。提示写错时用户会去修一个不存在的问题。
"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'scripts'))

import _utils as u  # noqa: E402


class SqlcipherHintTests(unittest.TestCase):
    def test_windows_is_plain_pip(self):
        hint = u.sqlcipher_install_hint('win32')
        self.assertIn('pip install sqlcipher3', hint)
        self.assertNotIn('brew', hint)
        self.assertNotIn('apt', hint)

    def test_macos_points_at_venv_not_brew(self):
        # 2026-12-05 真机纠正：macOS 上 pip 能直接装 sqlcipher3，不需要 brew。
        hint = u.sqlcipher_install_hint('darwin')
        self.assertIn('cryptography<42', hint)
        self.assertNotIn('brew install sqlcipher', hint)

    def test_macos_hint_includes_venv_and_pinned_cryptography(self):
        """真机实测：系统 Python 3.9 + 老 pip 装 cryptography 最新版会去编译 Rust 然后失败。

        所以 mac 的提示必须同时给出 venv 与 41.0.7 这个有 abi3 轮子的版本——
        少任何一条，用户照做仍然装不上。
        """
        hint = u.sqlcipher_install_hint('darwin')
        self.assertIn('venv', hint)
        # 用 <42 而不是钉死 41.0.7：真机验证过 41.x 能装，而 <42 让用户还能拿到 41 里的安全更新
        self.assertIn('cryptography<42', hint)

    def test_linux_points_at_distro_package(self):
        self.assertIn('libsqlcipher-dev', u.sqlcipher_install_hint('linux'))

    def test_default_arg_uses_running_platform(self):
        """不给参数时按当前平台判定；这条只要求"不炸且是字符串"。"""
        self.assertIsInstance(u.sqlcipher_install_hint(), str)


if __name__ == '__main__':
    unittest.main()
