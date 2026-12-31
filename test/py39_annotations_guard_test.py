#!/usr/bin/env python3
"""守卫：`scripts/*.py` 里用 `X | Y` 注解的文件必须带 `from __future__ import annotations`。

为什么这条值得单独一个测试
--------------------------
Python **3.10 才**支持 `str | None` 这种注解语法；3.9 会在**定义时**求值并抛
`TypeError: unsupported operand type(s) for |: 'type' and 'NoneType'`——而且是在 `import`
阶段，所以整条命令直接崩，不是某个功能降级。

这个坑是在**真机**上暴露的（2026-12-05，macOS Ventura 自带的 Python 3.9.6）：
`_utils.py` 里新加的一个 `platform_name: str | None` 让 `media-export` 整个起不来。
Windows 开发机上 Python 3.11 一切正常，所以**没有任何东西会红**——正是本项目最在意的那类失效。

判据（两条都看，宁可漏报也不误报）：
1. 文件没有 `from __future__ import annotations`；
2. 出现 `def` 签名里的 `X | Y`（返回注解 `->` 或参数注解），排除注释行。
"""
import ast
import io
import pathlib
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parent.parent / 'scripts'
FUTURE = 'from __future__ import annotations'


def has_future_import(tree: ast.Module) -> bool:
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and node.module == '__future__':
            if any(alias.name == 'annotations' for alias in node.names):
                return True
    return False


def union_in_annotation(node: ast.AST) -> bool:
    """注解里是否出现 `A | B`（ast.BinOp + BitOr）。"""
    for sub in ast.walk(node):
        if isinstance(sub, ast.BinOp) and isinstance(sub.op, ast.BitOr):
            return True
    return False


def offending_functions(source: str) -> list[str]:
    tree = ast.parse(source)
    if has_future_import(tree):
        return []
    bad: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            annotations = [a.annotation for a in node.args.args + node.args.kwonlyargs if a.annotation]
            if node.args.vararg and node.args.vararg.annotation:
                annotations.append(node.args.vararg.annotation)
            if node.returns:
                annotations.append(node.returns)
            if any(union_in_annotation(a) for a in annotations):
                bad.append(node.name)
    return bad


class Py39AnnotationTests(unittest.TestCase):
    def test_scripts_do_not_use_pep604_unions_without_future_import(self):
        broken: list[str] = []
        checked = 0
        for path in sorted(p for p in SCRIPTS.rglob('*.py') if '__pycache__' not in p.parts):
            source = io.open(path, encoding='utf-8').read()
            checked += 1
            names = offending_functions(source)
            if names:
                broken.append(f'{path.name}: {", ".join(sorted(set(names))[:3])}')
        self.assertGreater(checked, 50, 'scripts/ 下应当有几十个脚本，路径或匹配写错了')
        self.assertEqual(
            broken, [],
            '这些脚本在 Python 3.9（macOS 自带版本）上 import 就会崩——'
            '要么把 `X | Y` 改成 Optional/Tuple，要么在文件顶部加 `from __future__ import annotations`：\n  '
            + '\n  '.join(broken))

    def test_guard_itself_detects_a_planted_violation(self):
        """正控：造一个违规样本必须被抓到，否则这条守卫是"永远绿"的摆设。"""
        planted = 'def f(x: str | None = None) -> str:\n    return ""\n'
        self.assertEqual(offending_functions(planted), ['f'])

    def test_guard_accepts_the_future_import_escape(self):
        ok = FUTURE + '\n\ndef f(x: str | None = None) -> str:\n    return ""\n'
        self.assertEqual(offending_functions(ok), [])

    def test_guard_ignores_bit_or_in_bodies(self):
        """函数体里的 `a | b`（位或）不是注解，不能被误报。"""
        body = 'def f(a, b):\n    return a | b\n'
        self.assertEqual(offending_functions(body), [])


if __name__ == '__main__':
    unittest.main()
