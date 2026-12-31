"""OPT-1 守卫：微信库密钥的 PBKDF2 派生只允许一处定义。

审计实测：同一套 `PBKDF2-HMAC-SHA512 / 256000 轮 / 32 字节` 曾在 `scripts/` 下重复
4–6 份（含 1.24.4 新加的一份）。微信改轮数时要改 N 处，漏一处是**静默解不开**。

这条测试做两件事：
1. 扫真实仓库，除 `nt_common.py` 外不许再出现「pbkdf2_hmac 调用里带字面量 256000」；
2. **变异控制**：把一份违规样本喂给同一个检查函数，必须能判红——否则"0 处"可能只是
   检查器写错了（空对照不算证据）。
"""
from __future__ import annotations

import ast
import pathlib
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / 'scripts'
CANONICAL = 'nt_common.py'
ROUNDS = 256000


def offenders(sources: dict[str, str]) -> list[str]:
    """返回「在 pbkdf2_hmac 调用里写死轮数」的文件名（canonical 除外）。"""
    bad = []
    for name, src in sources.items():
        if name == CANONICAL:
            continue
        try:
            tree = ast.parse(src)
        except SyntaxError:
            continue
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            fn = node.func
            fname = getattr(fn, 'attr', None) or getattr(fn, 'id', None)
            if fname != 'pbkdf2_hmac':
                continue
            for arg in list(node.args) + [kw.value for kw in node.keywords]:
                if isinstance(arg, ast.Constant) and arg.value == ROUNDS:
                    bad.append(name)
                    break
    return sorted(set(bad))


class DerivationTest(unittest.TestCase):
    def test_only_one_definition_in_repo(self):
        sources = {p.name: p.read_text(encoding='utf-8', errors='replace')
                   for p in SCRIPTS.rglob('*.py') if '__pycache__' not in p.parts}
        self.assertGreater(len(sources), 20, '脚本没扫到，检查器本身可能坏了')
        self.assertEqual(offenders(sources), [],
                         '这些文件自己写死了密钥派生轮数，应改为调用 nt_common.derive_key_from_salt')

    def test_mutation_control_catches_a_copy(self):
        # 正对照：一模一样的派生写进另一个文件，必须被判红
        sample = {
            'nt_common.py': 'def f():\n    return hashlib.pbkdf2_hmac("sha512", a, b, 256000, 32)\n',
            'another.py': 'import hashlib\ndef g():\n    return hashlib.pbkdf2_hmac("sha512", a, b, 256000, 32)\n',
        }
        self.assertEqual(offenders(sample), ['another.py'])

    def test_variable_rounds_is_not_flagged(self):
        # 负对照：暴力探测那种"轮数是变量"的调用不是本项要管的重复
        sample = {'scan.py': 'import hashlib\ndef g(iters):\n'
                             '    return hashlib.pbkdf2_hmac("sha512", a, b, iters, 32)\n'}
        self.assertEqual(offenders(sample), [])

    def test_canonical_helper_reproduces_known_vector(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('nt_common', SCRIPTS / 'nt_common.py')
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        import hashlib
        salt = bytes(range(16))
        self.assertEqual(mod.derive_key_from_salt(salt, '00' * 8),
                         hashlib.pbkdf2_hmac('sha512', bytes(8), salt, 256000, 32).hex())


if __name__ == '__main__':
    unittest.main()
