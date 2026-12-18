"""linux_capture.py 的断点偏移表：只收实测/核对过的版本，值要精确，未知版本要明确拒绝。"""
import io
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


class _FakeProc:
    """假调试器进程：可立即退出（带 stderr）或一直活着。"""

    def __init__(self, stderr: str = '', code: int = 0, alive: bool = False):
        import io
        self.stderr = io.StringIO(stderr)
        self.returncode = None if alive else code
        self._alive = alive

    def poll(self):
        return None if self._alive else self.returncode

    def terminate(self):
        self._alive = False
        if self.returncode is None:
            self.returncode = 0

    def wait(self, timeout=None):
        return self.returncode

    def kill(self):
        self._alive = False
        self.returncode = -9


class _Tty(io.StringIO):
    def isatty(self):
        return True


class CaptureSudoFallbackTests(unittest.TestCase):
    """issue #25 新评论：sudo -n 需要密码时命令不能报成「登录可能没触发」。"""

    def _run_capture(self, popen, stdin=None, timeout=1):
        import io as _io
        from contextlib import redirect_stdout
        from unittest.mock import patch
        with patch.object(linux_capture, 'find_wechat_pid', return_value=1), \
             patch.object(linux_capture, 'wechat_version', return_value='4.1.13.29'), \
             patch.object(linux_capture, 'pie_base', return_value=0x1000), \
             patch.object(linux_capture.subprocess, 'Popen', popen), \
             patch.object(linux_capture.sys, 'stdin', stdin if stdin is not None else _io.StringIO('')):
            out = _io.StringIO()
            with redirect_stdout(out):
                try:
                    linux_capture.capture(timeout=timeout, log_path=pathlib.Path('/tmp/never-hits.log'))
                    return 'NO-ERROR', out.getvalue()
                except SystemExit as e:
                    return str(e), out.getvalue()

    def test_password_required_without_tty_says_so_instead_of_login_missed(self):
        def popen(cmd, **kw):
            if cmd[0] == 'gdb':
                return _FakeProc('ptrace: Operation not permitted\n', 1)
            return _FakeProc('sudo: a password is required\n', 1)
        msg, out = self._run_capture(popen)
        self.assertIn('权限不足，改用 sudo 重试', out)
        self.assertIn('调试器在等登录之前就退出了', msg)
        self.assertNotIn('登录可能没触发', msg)

    def test_password_required_with_tty_retries_plain_sudo_and_waits(self):
        seen = []

        def popen(cmd, **kw):
            seen.append(cmd[0] if cmd[0] != 'gdb' else 'gdb')
            if cmd[0] == 'gdb':
                return _FakeProc('ptrace: Operation not permitted\n', 1)
            if cmd[:2] == ['sudo', '-n']:
                return _FakeProc('sudo: a password is required\n', 1)
            return _FakeProc('', 0, alive=True)      # 普通 sudo：留在等登录

        msg, out = self._run_capture(popen, stdin=_Tty(''), timeout=1)
        self.assertIn('sudo 需要密码', out)
        self.assertIn('等待 1 秒没有记录到命中', msg)
        self.assertIn('sudo', seen)


class SettleTests(unittest.TestCase):
    def test_early_exit_reports_stderr(self):
        import subprocess
        p = subprocess.Popen(
            [sys.executable, '-c', 'import sys; sys.stderr.write("ptrace: Operation not permitted\n"); sys.exit(1)'],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        reason = linux_capture._settle(p, seconds=2)
        self.assertIsNotNone(reason)
        self.assertIn('ptrace', reason)

    def test_running_debugger_is_not_reported_as_failed(self):
        import subprocess
        p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'],
                             stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        try:
            self.assertIsNone(linux_capture._settle(p, seconds=0.3))
        finally:
            p.terminate()
            p.wait(timeout=5)
