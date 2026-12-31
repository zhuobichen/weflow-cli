"""只读不变式守卫：读微信加密库的脚本必须走只读 helper，不许裸 `sqlcipher.connect`。

2026-12-09 整体审核抓到 17 个脚本用默认**读写**的 `sqlcipher.connect(原库)` + PRAGMA key，
即使只 SELECT 也会在 WAL 库旁建 `-wal`/`-shm`，微信客户端判"数据库损坏"并重建库
（2026-11-03 真实事故）。修法：统一走 `nt_common.connect_readonly` / `nt_decrypt.connect_readonly`
（无 WAL→immutable，有 WAL→副本）。

这条守卫钉住：除只读 helper 自身（nt_decrypt / nt_common）外，任何脚本都不许再出现
裸 `sqlcipher.connect(` / `sqlcipher3.connect(`——那等于绕过只读纪律。
"""
import os
import re
import unittest

SCRIPTS = os.path.join(os.path.dirname(__file__), '..', 'scripts')
# 只读 helper 与副本/缓存机制所在模块：它们内部 connect 的是 URI(immutable) 或临时副本，合法。
ALLOWED = {'nt_decrypt.py', 'nt_common.py'}
BARE_CONNECT = re.compile(r'sqlcipher3?\.connect\(')


class ReadonlyConnectGuard(unittest.TestCase):
    def test_no_bare_sqlcipher_connect_outside_helpers(self):
        offenders = []
        # WP4（D-285）：递归扫 scripts/<domain>/ 里的实现，不能只看顶层（否则迁移即静默漏检）
        for dirpath, dirnames, filenames in os.walk(SCRIPTS):
            dirnames[:] = sorted(d for d in dirnames if d != '__pycache__')
            for name in sorted(filenames):
                if not name.endswith('.py') or name in ALLOWED:
                    continue
                path = os.path.join(dirpath, name)
                rel = os.path.relpath(path, SCRIPTS).replace('\\', '/')
                with open(path, encoding='utf-8') as fh:
                    for i, line in enumerate(fh, 1):
                        if BARE_CONNECT.search(line):
                            offenders.append(f'{rel}:{i}: {line.strip()}')
        self.assertEqual(
            offenders, [],
            '这些脚本裸用 sqlcipher.connect（读写，会在微信库旁留 -wal/-shm）；'
            '改走 nt_common.connect_readonly：\n' + '\n'.join(offenders))


if __name__ == '__main__':
    unittest.main()
