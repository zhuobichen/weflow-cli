"""方向 1 的漂移守卫：CLI 调 Python 不许再长出新样板。

背景（审计 CODE-DIRECTION-2026-12-04 方向 1）：`bin/weflow-cli.ts` 里曾有 48 个命令各自
`import('child_process')` → `promisify(execFile)` → 拼 argv → try/catch → JSON 信封 → exit。
`pythonBridge` 早就把这些做好了（可注入 runner、统一超时/env），只是 CLI 没用。

这条测试**只许数字变小**：每迁走一个命令就把常量下调一格。想新增 raw execFile 必须先
把这里的常量改大——那一步会让人停下来看一眼"是不是又绕开桥接了"，这就是守卫的作用。
"""
from __future__ import annotations

import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
BIN = ROOT / 'bin' / 'weflow-cli.ts'

#: 迁移进度记录：每批完成后更新（只许减少）。
#: `RAW_EXECFILE_BASELINE` 统计 `execFileAsync(getPythonCommand()`（命令式一次性调用）。
#: `PROMISIFY_BASELINE` 统计所有 `promisify(execFile)`——其中两处是**合法的例外**：
#:   1. `scripts/archive_zip.py` 那个 helper：失败要**返回错误**给上层，不是 exit；
#:   2. `check` 的 `key-status` 探针：失败要**安静跳过**，不能把 check 弄挂；
#:   3. `vault` 里用 `execFileAsync('git', …)` 跑 git（不是 Python）。
RAW_EXECFILE_BASELINE = 0
PROMISIFY_BASELINE = 4


class BridgeDriftTest(unittest.TestCase):
    def setUp(self):
        # 方向 3：命令按域分文件了，所以"bin 的源码"= 主文件 + bin/commands/*.ts
        parts = [BIN.read_text(encoding='utf-8')]
        cmd_dir = BIN.parent / 'commands'
        if cmd_dir.is_dir():
            for f in sorted(cmd_dir.glob('*.ts')):
                parts.append(f.read_text(encoding='utf-8'))
        self.src = '\n'.join(parts)

    def test_raw_execfile_does_not_grow(self):
        actual = self.src.count('execFileAsync(getPythonCommand()')
        self.assertLessEqual(
            actual, RAW_EXECFILE_BASELINE,
            'CLI 里又出现了新的 raw execFile 调 Python（应走 runPythonCli / pythonBridge）；'
            '确实需要例外就把基线调大并在提交信息里说明')

    def test_promisify_execfile_does_not_grow(self):
        # 注释里提到这个词不算（本文件头上就写着"曾经 48 个命令各自 promisify(execFile)"）
        actual = sum(1 for line in self.src.splitlines()
                     if 'promisify(execFile)' in line
                     and not line.lstrip().startswith(('*', '//', '#')))
        self.assertLessEqual(
            actual, PROMISIFY_BASELINE,
            'promisify(execFile) 的样板变多了：新命令请用 runPythonCli')

    def test_adapter_goes_through_bridge(self):
        # 适配器本身必须走 pythonBridge，不许自己再 spawn 一份
        # 动态 import 是刻意的（命令注册时不加载桥接），所以认路径即可
        # 适配器已抽到 bin/cliHelpers.ts（方向 3）：两处都认，别因为搬家就判红
        helpers = (ROOT / 'bin' / 'cliHelpers.ts').read_text(encoding='utf-8')
        both = self.src + helpers
        self.assertIn("../src/services/pythonBridge.js'", both)
        self.assertIn('runPythonScript(', both)

    def test_migrated_commands_use_adapter(self):
        # 已迁移的这批命令：不许再出现 raw execFile（防止有人改回旧写法）
        for name in ('bonds', 'today', 'daily-stats', 'search-messages', 'contact-schema', 'ask'):
            # 命令名可能带必填参数（如 `ask <question>`），只匹配前缀
            idx = self.src.find(".command('%s" % name)
            self.assertGreater(idx, 0, name)
            block = self.src[idx:idx + 4000]
            self.assertIn('runPythonCli(', block, '%s 没用桥接适配器' % name)


if __name__ == '__main__':
    unittest.main()
