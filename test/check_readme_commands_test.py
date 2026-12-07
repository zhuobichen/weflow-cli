"""`check_readme_commands` 的等待纪律：**不许因为一条 CLI 调用卡死**。

背景（2026-12-07 发版）：脚本用 `subprocess.run(..., capture_output=True)` 调 `node cli.cjs … --help`，
在 Windows 上子进程再派生的孙进程会继承管道写端，孙进程不退出 ⇒ `communicate()` 等 reader 线程
永远不返回，`timeout=` 也救不了；整个发布流水线卡了 10 分钟，只能 kill。

修法：输出写临时文件（没有 reader 线程）、`stdin` 显式 DEVNULL、单条 60 秒上限，
超时变成一条 `[TIMEOUT]` finding 而不是静默挂住。

这里钉两件事：
1. 超时真的会抛 `CliHelpTimeout`（不是无休止地等）；
2. 正常调用仍拿得到帮助文本（别把修复写成"永远超时"）。
"""
import os
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))

CLI_READY = os.path.exists(os.path.join(ROOT, 'cli.cjs'))


@unittest.skipUnless(CLI_READY, '需要先 npm run build（cli.cjs 依赖 dist/）')
class RunCliWaitDisciplineTest(unittest.TestCase):
    def test_timeout_raises_instead_of_hanging(self):
        import check_readme_commands as m
        with self.assertRaises(m.CliHelpTimeout):
            # 1ms 必然不够 node 启动，用它当"超时必须结束"的探针
            m._run_cli(['--help'], timeout=0.001)

    def test_normal_call_returns_help_text(self):
        import check_readme_commands as m
        text = m._run_cli(['--help'], timeout=m.CLI_TIMEOUT)
        self.assertIn('Usage:', text)


if __name__ == '__main__':
    unittest.main()
