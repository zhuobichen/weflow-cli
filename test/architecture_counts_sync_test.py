"""ARCHITECTURE.md 的计数必须与磁盘一致，且"算出来"的脚本自己也要过这条检查。

方向 6 第 5 条：这三项计数原来靠手工同步——测试会红，但红了你得自己数一遍再改。
`scripts/sync_architecture_counts.py --check` 让这一步机械可验；`--write` 直接写回。
"""
from __future__ import annotations

import pathlib
import subprocess
import sys
import unittest

# `errors='replace'` 不是洁癖：脚本若在 GBK 下吐中文，`capture_output` 的解码线程会抛
# `UnicodeDecodeError`，于是 `stdout` 变成 **None**，断言里 `stdout[-400:]` 报成
# `TypeError: 'NoneType' object is not subscriptable` —— 一个编码问题伪装成了解包问题
# （2026-12-04 实测：`sync_architecture_counts.py` 漏了 `sys.stdout.reconfigure` 就是这个症状）。

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'sync_architecture_counts.py'


class ArchitectureCountsTest(unittest.TestCase):
    def test_counts_are_in_sync(self):
        result = subprocess.run([sys.executable, str(SCRIPT), '--check'],
                                capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
        self.assertEqual(result.returncode, 0,
                         'ARCHITECTURE.md 的计数过期了，运行:\n'
                         '  python scripts/sync_architecture_counts.py --write\n'
                         + (result.stdout or '')[-600:])

    def test_script_can_rewrite_idempotently(self):
        # `--write` 之后必须立刻是"最新"——否则脚本自己就不自洽
        subprocess.run([sys.executable, str(SCRIPT), '--write'],
                       capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120, check=True)
        again = subprocess.run([sys.executable, str(SCRIPT), '--check'],
                               capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=120)
        self.assertEqual(again.returncode, 0, again.stdout[-400:])


if __name__ == '__main__':
    unittest.main()
