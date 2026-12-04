#!/usr/bin/env python3
"""方向 6 第 5 条：ARCHITECTURE.md 的计数改成**算出来**，不再靠手改。

它一直靠人手动同步（测试会红，但红了你得自己数一遍再改）。这个脚本把"数"和"改"都接管：

    python scripts/sync_architecture_counts.py --check   # 只报差异（退出码 1 = 过期）
    python scripts/sync_architecture_counts.py --write   # 写回

三项计数与 `test/architecture-counts.test.ts` 的口径**必须一致**（那三条测试是最终判据，
这里只是让修起来不用手数）：test/ 的文件数（TS / Python 分开）、scripts/*.py 数、
`bin/weflow-cli.ts` 里 `.command(` 的出现次数。
"""
from __future__ import annotations

import argparse
import pathlib
import re
import sys

# 手跑或被重定向时 stdout 走本机编码（Windows 是 GBK）：脚本里带着中文，一旦有 GBK 编不出来的
# 字符就整次输出没了（见 `test/script_stdout_encoding_test.py`）。统一成 UTF-8，与桥接一致。
sys.stdout.reconfigure(encoding='utf-8', errors='replace')

ROOT = pathlib.Path(__file__).resolve().parent.parent
ARCH = ROOT / 'ARCHITECTURE.md'


def counts() -> dict:
    test_dir = ROOT / 'test'
    ts = sum(1 for p in test_dir.iterdir() if p.is_file() and p.name.endswith('.test.ts'))
    py = sum(1 for p in test_dir.iterdir() if p.is_file() and p.name.endswith('_test.py'))
    scripts = sum(1 for p in (ROOT / 'scripts').iterdir() if p.is_file() and p.name.endswith('.py'))
    bin_src = (ROOT / 'bin' / 'weflow-cli.ts').read_text(encoding='utf-8')
    commands = bin_src.count('.command(')
    # 方向 3：命令按域分文件，bin/commands/*.ts 也要算进来
    cmd_dir = ROOT / 'bin' / 'commands'
    if cmd_dir.is_dir():
        for f in sorted(cmd_dir.glob('*.ts')):
            commands += f.read_text(encoding='utf-8').count('.command(')
    return {'ts': ts, 'py': py, 'total': ts + py, 'scripts': scripts, 'commands': commands}


def rewrite(text: str, c: dict) -> str:
    text = re.sub(r'\d+ 个文件：\d+ TS / \d+ Python',
                  '%d 个文件：%d TS / %d Python' % (c['total'], c['ts'], c['py']), text)
    text = re.sub(r'\| `scripts/` \| \d+ 个 Python 工作流',
                  '| `scripts/` | %d 个 Python 工作流' % c['scripts'], text)
    text = re.sub(r'\d+ 处 `\.command\(`', '%d 处 `.command(`' % c['commands'], text)
    return text


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='只检查（退出码 1 = 与磁盘不一致）')
    ap.add_argument('--write', action='store_true', help='写回 ARCHITECTURE.md')
    args = ap.parse_args()

    c = counts()
    original = ARCH.read_text(encoding='utf-8')
    updated = rewrite(original, c)

    if updated == original:
        print('ARCHITECTURE.md 计数已是最新：%d 文件（%d TS / %d Python）、%d 脚本、%d 命令'
              % (c['total'], c['ts'], c['py'], c['scripts'], c['commands']))
        return 0

    if args.write:
        ARCH.write_text(updated, encoding='utf-8')
        print('已写回：%d 文件（%d TS / %d Python）、%d 脚本、%d 命令'
              % (c['total'], c['ts'], c['py'], c['scripts'], c['commands']))
        return 0

    print('ARCHITECTURE.md 计数与磁盘不一致（用 --write 写回）：')
    for old, new in zip(original.splitlines(), updated.splitlines()):
        if old != new:
            print('  - ' + old.strip()[:90])
            print('  + ' + new.strip()[:90])
    return 0 if not args.check else 1


if __name__ == '__main__':
    sys.exit(main())
