#!/usr/bin/env python3
"""从**共享口令**派生 sns.db（朋友圈）的密钥 —— 不需要 Hook、也不需要点开朋友圈。

为什么会需要它：`sns capture-key` 原来只有两条路 ——
  1. 扫进程内存（代码里自己也写着"在已登录的 4.x 上从未成功过"）；
  2. Hook 微信进程，要求用户在 30 秒内点开朋友圈（issue #16 的 Howie59 卡在这一步）。
但 2026-12-06 在本机实测：sns.db 与消息库用的是**同一套**方案 ——
    key = PBKDF2-HMAC-SHA512(口令, 该库自己的 16 字节 salt, 256000)
且首页 HMAC-SHA512 校验通过。既然有口令就能算，就不该再要求用户去点朋友圈。

用法：
    python scripts/sns_derive_key.py --db <sns.db> [--json]
输出（--json）：{"ok":true,"salt":"<32hex>","key":"<64hex>","via":"passphrase"} /
               {"ok":false,"reason":"..."}
"""
from __future__ import annotations

import argparse
import json
import os
import sys

from _cli import emit as _emit

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

from _utils import decrypt_lock, load_config  # noqa: E402
from nt_common import derive_key_from_salt  # noqa: E402
from nt_decrypt import verify_passphrase_native  # noqa: E402


def passphrase_hex() -> str:
    """配置里的共享口令（`favPassphrase` 优先，其次 `decryptKey`），解掉 lock: 前缀。"""
    cfg = load_config() or {}
    for key in ('favPassphrase', 'decryptKey'):
        raw = str(cfg.get(key) or '')
        if not raw:
            continue
        try:
            value = decrypt_lock(raw) if raw.startswith('lock:') else raw
        except Exception:
            continue
        value = str(value or '').strip()
        if len(value) == 64:
            return value
    return ''


def derive_for(db_path: str) -> dict:
    if not os.path.isfile(db_path):
        return {'ok': False, 'reason': '找不到 sns.db: ' + db_path}
    with open(db_path, 'rb') as handle:
        salt = handle.read(16)
    if len(salt) != 16 or salt == b'\x00' * 16:
        return {'ok': False, 'reason': '读不到库头的 salt'}
    salt_hex = salt.hex()

    phrase = passphrase_hex()
    if not phrase:
        return {'ok': False, 'salt': salt_hex, 'reason': '配置里没有可用的共享口令'}

    # 先确认这个口令确实能解开这个库（首页 HMAC），再用它算出来的 key。
    # 少了这一步，口令错的时候会把一个错密钥写进配置，报错点会飘到后面读库时。
    verdict = verify_passphrase_native(phrase, db_path)
    if verdict is not True:
        return {'ok': False, 'salt': salt_hex,
                'reason': '口令与这个库对不上' if verdict is False else '无法校验（库太小或口令不是 hex）'}

    return {'ok': True, 'salt': salt_hex, 'key': derive_key_from_salt(salt, phrase),
            'via': 'passphrase'}


def main() -> int:
    ap = argparse.ArgumentParser(description='从共享口令派生 sns.db 密钥')
    ap.add_argument('--db', required=True, help='sns.db 路径')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    result = derive_for(args.db)
    if args.json:
        _emit(result)
    else:
        if result.get('ok'):
            # 别用非 GBK 字符（GBK 控制台下会 UnicodeEncodeError），有守卫测试拦这条
            print('  [OK] 已用共享口令派生出 sns.db 密钥（不需要点朋友圈）')
        else:
            print('  [FAIL] ' + str(result.get('reason')))
    # 一律返回 0：`ok:false` 是"这条路没命中"，不是脚本崩了。
    # 返回非 0 会让调用方（execFile）抛 `Command failed`，把"没有口令"这种正常情况
    # 显示成错误 —— 2026-12-06 在无口令环境实测就是这个观感。
    return 0


if __name__ == '__main__':
    sys.exit(main())
