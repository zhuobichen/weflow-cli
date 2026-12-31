"""WP4（D-285）：重型脚本迁入 scripts/<domain>/ 后，顶层转发壳的守卫。

背景：`export_chat_html.py` / `biz_daily.py` / `generate_html.py` / `semantic_search.py` 的实现已迁到
`scripts/export/`、`scripts/daily/`、`scripts/search/`；原路径只留薄转发壳，保证 CLI 调用、外部脚本、
`import <name>` 与 monkeypatch 不破（见 docs/PROJECT_LAYOUT.md layout-v5）。

判据：
1. 每个带 `# weflow-shim: <rel>` 的顶层脚本，其实现文件必须存在、且实现不能自己又是壳；
   壳必须足够薄（≤60 行，只做转发）且模板齐全（`runpy.run_path(..., run_name='__main__')` +
   `sys.modules[__name__] = _mod` 别名）。
2. 迁移集合与预期一致；`nt_decrypt.py` 必须仍是顶层实现（它是 VENDORED_SCRIPTS 钉住的下游拷贝入口，
   迁走会让拷贝集超过 10 个文件的上限）。
3. 行为（不是只看源码）：
   - `import generate_html` 拿到的是实现模块（`__file__` 指向 `scripts/daily/`、模块名不变、
     `sys.modules['generate_html']` 是同一个对象、`mock.patch.object` 打在实现上）；
   - `python scripts/generate_html.py --help` 通过壳执行实现（argparse 输出 usage）；
   - `python scripts/generate_html.py --definitely-bad` 的退出码 2 由实现里的 argparse 产生——
     证明壳真的把控制权交给了实现，而不是悄悄什么都没跑。
"""
import importlib
import pathlib
import subprocess
import sys
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / 'scripts'
SHIM_MARK = '# weflow-shim:'

EXPECTED_SHIMS = {
    'export_chat_html.py': 'export/export_chat_html.py',
    'biz_daily.py': 'daily/biz_daily.py',
    'generate_html.py': 'daily/generate_html.py',
    'semantic_search.py': 'search/semantic_search.py',
}


def find_shims() -> dict:
    """顶层 scripts/*.py 里带 `# weflow-shim: <rel>` 的壳 → 实现的相对路径。"""
    out = {}
    for path in sorted(SCRIPTS.glob('*.py')):
        for line in path.read_text(encoding='utf-8').splitlines():
            if line.startswith(SHIM_MARK):
                out[path.name] = line[len(SHIM_MARK):].strip()
                break
    return out


class ShimStaticTests(unittest.TestCase):
    def test_expected_moved_scripts_have_a_shim(self):
        self.assertEqual(find_shims(), EXPECTED_SHIMS,
                         '迁移壳集合变了：同步 EXPECTED_SHIMS、docs/PROJECT_LAYOUT.md 的 layout-v5 与 D-285')

    def test_every_shim_points_at_a_real_thin_impl(self):
        for name, rel in find_shims().items():
            with self.subTest(shim=name):
                impl = SCRIPTS / rel
                self.assertTrue(impl.is_file(), f'{name} 的壳指向不存在的实现 {rel}')
                self.assertEqual(impl.name, name, '实现文件名应与顶层入口同名（usage/prog 与外部约定不变）')
                self.assertNotIn(SHIM_MARK, impl.read_text(encoding='utf-8'), f'{rel} 自己又是壳，形成转发环')
                src = (SCRIPTS / name).read_text(encoding='utf-8')
                self.assertIn("runpy.run_path(_IMPL, run_name='__main__')", src)
                self.assertIn('sys.modules[__name__] = _mod', src)
                self.assertLessEqual(len(src.splitlines()), 60,
                                     f'{name} 的壳应保持薄（只转发）；业务逻辑放回 {rel}')

    def test_nt_decrypt_stays_top_level_for_vendored_contract(self):
        # 它属于 vendored 拷贝面（VENDORED_SCRIPTS ≤10 文件）；加壳会多出 2 个文件并破坏下游拷贝
        self.assertNotIn('nt_decrypt.py', find_shims())
        src = (SCRIPTS / 'nt_decrypt.py').read_text(encoding='utf-8')
        # 两个入口符号仍在顶层文件里（从 nt_common 导入并暴露，见 vendored_scripts_test 的同一断言）
        self.assertIn('derive_database_key', src)
        self.assertIn('discover_message_shards', src)


class ShimBehaviorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if str(SCRIPTS) not in sys.path:
            sys.path.insert(0, str(SCRIPTS))

    def _run(self, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPTS / 'generate_html.py'), *args],
            cwd=str(ROOT), capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=60,
        )

    def test_import_returns_the_impl_module_and_patch_applies(self):
        gen = importlib.import_module('generate_html')
        self.assertEqual(pathlib.Path(gen.__file__).resolve(), (SCRIPTS / 'daily' / 'generate_html.py').resolve())
        self.assertEqual(gen.__name__, 'generate_html')
        self.assertIs(sys.modules['generate_html'], gen, 'import 拿到的应是实现模块本身（sys.modules 别名）')
        with mock.patch.object(gen, 'generate_html', return_value='PATCHED') as patched:
            self.assertEqual(gen.generate_html('2026-01-01', {}, False, ''), 'PATCHED')
            patched.assert_called_once()
        self.assertNotEqual(gen.generate_html, 'PATCHED', '退出 patch 后应恢复实现')

    def test_cli_runs_impl_through_the_shim(self):
        ok = self._run('--help')
        self.assertEqual(ok.returncode, 0, ok.stderr[-300:])
        self.assertIn('usage: generate_html.py', ok.stdout)
        self.assertIn('生成公众号日报 HTML 页面', ok.stdout)
        # 负对照：退出码 2 由实现里的 argparse 产生（壳没跑实现的话不会有这个 stderr）
        bad = self._run('--definitely-not-a-flag')
        self.assertEqual(bad.returncode, 2, bad.stderr[-300:])
        self.assertIn('unrecognized arguments', bad.stderr)


if __name__ == '__main__':
    unittest.main()
