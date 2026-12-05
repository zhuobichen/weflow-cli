#!/usr/bin/env python3
"""macOS 4.x（含 4.2.1）取每个库的密钥：找到内存里被异或掩码保护的密钥 blob。

为什么是这条路（而不是断点/钩子）
--------------------------------
4.1.8 之后微信把库密钥**不以明文常驻内存**：明文只在"用"的一瞬间存在，
常驻的是 `x'<64hex key><32hex salt>'` 与一个 32 字节周期掩码逐字节异或后的结果。
所以按明文串或裸 32 字节扫描在 4.2.x 上必然 0 命中（本项目实测 5 种方案全灭）。

关键技巧：掩码可以被**反推**——blob 明文里的 salt 就是库文件第一页的前 16 字节，
本地可读；于是 mask = blob[66..97] XOR salt_hex 就能还原全部 32 个掩码字节。
再校验整段能解成 `x'[0-9a-f]{96}'`，并用库首页 HMAC 复核。

权限：读别的进程内存需要 task_for_pid。macOS 上要么关 SIP，要么把微信 ad-hoc 重签。
本脚本不替你改系统安全设置，只在被拒时说清楚原因。
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

from _cli import emit as _emit

C_SINGLE = pathlib.Path(__file__).with_name('macos_find_blob.c')
C_MULTI = pathlib.Path(__file__).with_name('macos_find_blob_multi.c')

DB_ROOTS = [
    '~/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files',
    '~/Library/Containers/com.tencent.WeChat/Data/Documents/xwechat_files',
]


def wechat_pid() -> int | None:
    for name in ('WeChat', 'Weixin'):
        try:
            out = subprocess.run(['pgrep', '-x', name], capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.SubprocessError):
            continue
        for tok in out.split():
            if tok.isdigit():
                return int(tok)
    return None


def db_files() -> list[pathlib.Path]:
    found: list[pathlib.Path] = []
    for root in DB_ROOTS:
        base = pathlib.Path(os.path.expanduser(root))
        if base.is_dir():
            found.extend(sorted(base.rglob('*.db')))
    return found


def build(cc: str, src: pathlib.Path, out: pathlib.Path) -> None:
    subprocess.run([cc, '-O2', '-o', str(out), str(src)], check=True,
                   capture_output=True, text=True)


def run_sudo(argv: list[str]) -> str:
    """以 root 运行扫描器：task_for_pid 需要权限；交互终端里 sudo 自己会问密码。"""
    proc = subprocess.run(['sudo', '-n'] + argv, capture_output=True, text=True)
    if proc.returncode == 0:
        return proc.stdout
    # -n 失败（没缓存）→ 走交互式 sudo，让用户在终端里输密码
    proc = subprocess.run(['sudo'] + argv, capture_output=True, text=True)
    if proc.returncode != 0 and 'task_for_pid' in (proc.stderr or ''):
        raise SystemExit(
            '调试/读内存被系统拒绝：macOS 上需要关闭 SIP，或把微信 ad-hoc 重签'
            '（sudo codesign --force --deep --sign - /Applications/WeChat.app）。'
            '本工具不替你改系统安全设置。')
    return proc.stdout


def main() -> int:
    ap = argparse.ArgumentParser(description='macOS 微信 4.x 库密钥扫描（异或掩码 blob）')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--time-budget', type=int, default=120)
    args = ap.parse_args()

    if sys.platform != 'darwin':
        raise SystemExit('这个脚本只用于 macOS')

    pid = wechat_pid()
    if not pid:
        msg = '没有找到运行中的微信（先启动并登录）'
        _emit({'ok': False, 'error': msg}) if args.json else print(msg)
        return 1

    dbs = db_files()
    if not dbs:
        msg = '找不到微信库目录（~/Library/Containers/com.tencent.xinWeChat/...）'
        _emit({'ok': False, 'error': msg}) if args.json else print(msg)
        return 1

    tmp = pathlib.Path(tempfile.mkdtemp(prefix='weflow-mac-dbkey-'))
    cc = shutil.which('cc') or '/usr/bin/cc'
    try:
        single = tmp / 'findblob'
        multi = tmp / 'findblobm'
        build(cc, C_SINGLE, single)
        build(cc, C_MULTI, multi)

        # 种子库：优先消息库（一定被打开过）
        seed = next((p for p in dbs if p.name.startswith('message_')), dbs[0])
        out = run_sudo([str(single), str(pid), str(seed)])
        addr = ''
        for line in out.splitlines():
            if line.startswith('HIT@'):
                addr = line[4:].split()[0]
                break
        if not addr:
            msg = '没有在内存里找到密钥 blob（确认微信已登录并有聊天记录）'
            _emit({'ok': False, 'error': msg}) if args.json else print(msg)
            return 1

        salts = tmp / 'salts.txt'
        with salts.open('w') as f:
            for p in dbs:
                try:
                    with p.open('rb') as fh:
                        salt = fh.read(16)
                except OSError:
                    continue
                if len(salt) == 16:
                    f.write(f'{salt.hex()} {p}\n')

        out2 = run_sudo([str(multi), str(pid), str(salts), addr, str(32 << 20)])
        keys: dict[str, str] = {}
        for line in out2.splitlines():
            parts = line.split('\t')
            if len(parts) < 3 or parts[0] != 'HIT':
                continue
            path, key = parts[1], parts[2]
            try:
                with open(path, 'rb') as fh:
                    salt = fh.read(16).hex()
            except OSError:
                continue
            keys[salt] = key
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    result = {'ok': bool(keys), 'keys': keys, 'count': len(keys),
              'dbTotal': len(dbs), 'pid': pid, 'seed': str(seed)}
    if args.json:
        _emit(result)
    else:
        print(f'  微信 pid={pid}  库={len(dbs)}  拿到密钥={len(keys)}')
        if not keys:
            print('  没有命中：确认微信已登录、库已打开')
    return 0 if keys else 1


if __name__ == '__main__':
    sys.exit(main())
