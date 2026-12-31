"""「把脚本拷进自己仓库」这条路的守卫（vendored snapshot）。

背景（2026-12-08 下游调研）：WeChatAgent / WeChatAgent-MI / WhaleStart 三个下游都在
`components/weflow-cli/scripts/` 里只拷了 `nt_decrypt.py` + `nt_common.py` 的旧快照。
现在的 `nt_decrypt.py` 还 import `_cli` / `_utils` / `database_cache` / `key_cache` ——
**只拷两个文件会直接 ImportError**，而这件事没有任何地方会报错：下游的拷贝在升级时静默坏掉。

所以这里把"本地 import 闭包"与 `src/services/cliContract.ts` 的 `VENDORED_SCRIPTS` 对钉：
我们哪天给这条链加一条本地 import，测试立刻变红，逼着同步清单与文档。
"""
import ast
import pathlib
import re
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / 'scripts'


def module_files() -> dict[str, pathlib.Path]:
    """本地模块名 → 文件。子包用 `点分名`（WP4 起有 `scripts/common/`）。"""
    mods = {p.stem: p for p in SCRIPTS.glob('*.py')}
    for pkg in sorted(p for p in SCRIPTS.iterdir() if p.is_dir() and (p / '__init__.py').exists()):
        for f in pkg.glob('*.py'):
            mods['%s.%s' % (pkg.name, f.stem)] = f
    return mods


def local_import_closure(entry: str) -> set[str]:
    """从 `entry` 出发的本地 import 闭包（只算 scripts/ 里的模块，子包算 `pkg.mod`）。

    子包里的任一模块被用到 ⇒ **包文件本身**（`pkg.__init__`）也必须带走，
    否则 `from common.formatting import …` 会因为 `common` 不是包而失败。
    """
    mods = module_files()
    seen: set[str] = set()
    todo = [entry]
    while todo:
        cur = todo.pop()
        if cur in seen or cur not in mods:
            continue
        seen.add(cur)
        tree = ast.parse(mods[cur].read_text(encoding='utf-8'))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name in mods:
                        todo.append(alias.name)
            elif isinstance(node, ast.ImportFrom) and node.module:
                if node.module in mods:
                    todo.append(node.module)
                elif '%s.__init__' % node.module in mods:
                    todo.append('%s.__init__' % node.module)
    for name in list(seen):
        if '.' in name:
            seen.add('%s.__init__' % name.split('.')[0])
    return seen


def declared_vendored() -> set[str]:
    """`cliContract.ts` 里 VENDORED_SCRIPTS 声明的文件名（去目录与前缀）。"""
    src = (ROOT / 'src' / 'services' / 'cliContract.ts').read_text(encoding='utf-8')
    block = src[src.index('VENDORED_SCRIPTS'):]
    block = block[:block.index('] as const')]
    # `scripts/common/formatting.py` → `common.formatting`；顶层 `scripts/_utils.py` → `_utils`
    names = []
    for path in re.findall(r"scripts/([\w/]+)\.py", block):
        names.append(path.replace('/', '.'))
    return set(names)


class VendoredSnapshotTest(unittest.TestCase):
    def test_declared_list_equals_real_closure(self):
        real = local_import_closure('nt_decrypt')
        declared = declared_vendored()
        self.assertEqual(
            sorted(declared), sorted(real),
            'VENDORED_SCRIPTS 与 nt_decrypt 的真实本地依赖闭包不一致：'
            f'声明 {sorted(declared)} / 实际 {sorted(real)}。\n'
            '加了一条本地 import 就要同步清单 + docs/EMBEDDING.md，否则下游照旧清单拷贝会 ImportError。')

    def test_closure_is_small_enough_to_vendor(self):
        # 这条是"别把这条路做大"的提醒：超过 10 个文件时，应该改推荐子进程而不是继续加文件
        real = local_import_closure('nt_decrypt')
        self.assertLessEqual(len(real), 10,
                             f'拷贝集已涨到 {len(real)} 个文件：该重新考虑嵌入策略了')

    def test_docs_list_the_same_files(self):
        doc = (ROOT / 'docs' / 'EMBEDDING.md').read_text(encoding='utf-8')
        mods = module_files()
        for name in sorted(declared_vendored()):
            path = mods.get(name)
            self.assertIsNotNone(path, 'VENDORED_SCRIPTS 里的 %s 在 scripts/ 下找不到对应文件' % name)
            rel = path.relative_to(ROOT).as_posix()
            self.assertIn(rel, doc, 'EMBEDDING.md 没列出 %s（下游照文档拷会缺文件）' % rel)

    def test_entry_point_symbols_exist(self):
        # 下游实际调用的是这些入口；改名等于破坏嵌入面
        src = (SCRIPTS / 'nt_decrypt.py').read_text(encoding='utf-8')
        for symbol in ('derive_database_key', 'discover_message_shards'):
            self.assertIn(symbol, src, f'nt_decrypt.py 里找不到 {symbol}（嵌入面被改动了）')


if __name__ == '__main__':
    unittest.main()
