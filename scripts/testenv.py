"""T2 隔离读库环境：真实库的副本 + 独立 HOME，用来验证"读取路径"。

为什么需要它：在维护者的机器上直接跑，配置里躺着历史密钥、数据是喂熟的库，
结论会被环境掺假（见 docs/TESTING.md）。这里把两样东西换掉——

  HOME      → 临时目录里的空配置（不碰 ~/.weflow-cli）
  数据      → 拷到临时目录的副本（只读副本，原名原结构）

密钥仍然来自本机配置（`lock:` 绑定机器，换机器解不开），所以这个环境覆盖的是
**读路径与解析**，不是"取密钥"——后者属于 T3，必须在干净机器上验。

用法：
  python scripts/testenv.py --copy message --copy contact \
      -- node dist/bin/weflow-cli.js sessions -n 3
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REAL_HOME = Path(os.path.expanduser('~')) / '.weflow-cli'
STATE_KEYS = ('dbKeyMap', 'ntKey', 'ntSalt', 'contactKey', 'contactSalt', 'decryptKey')


def load_real_config() -> dict:
    p = REAL_HOME / 'config.json'
    return json.loads(p.read_text(encoding='utf-8')) if p.exists() else {}


def md5(path: Path, limit: int = 32 * 1024 * 1024) -> str:
    h = hashlib.md5()
    with path.open('rb') as fh:
        remaining = limit
        while remaining > 0:
            chunk = fh.read(min(1 << 20, remaining))
            if not chunk:
                break
            h.update(chunk)
            remaining -= len(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--copy', action='append', default=[], help='db_storage 下的子目录或文件名，可重复')
    ap.add_argument('--keep', action='store_true', help='保留沙箱，便于排查')
    ap.add_argument('cmd', nargs=argparse.REMAINDER, help='-- 之后是要在沙箱里跑的命令')
    args = ap.parse_args()

    cmd = args.cmd[1:] if args.cmd and args.cmd[0] == '--' else args.cmd
    if not cmd:
        print('缺少要执行的命令（放在 -- 之后）', file=sys.stderr)
        return 2

    real = load_real_config()
    acct = Path(real['dbPath']) / real['wxid']
    storage = acct / 'db_storage'

    stamp = time.strftime('%Y%m%d-%H%M%S')
    env_dir = ROOT / 'tmp_test' / f'env-{stamp}'
    home = env_dir / 'home'
    data_root = env_dir / 'xwechat_files' / real['wxid']
    (home / '.weflow-cli').mkdir(parents=True)
    data_root.mkdir(parents=True)

    copied: list[Path] = []
    for rel in args.copy or ['message', 'contact']:
        src = storage / rel
        dst = data_root / 'db_storage' / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        if src.is_dir():
            shutil.copytree(src, dst, dirs_exist_ok=True)
            copied.extend(p for p in dst.rglob('*') if p.is_file())
        elif src.exists():
            shutil.copy2(src, dst)
            copied.append(dst)
        else:
            print(f'跳过不存在的路径: {rel}', file=sys.stderr)

    # 沙箱配置：路径全指向副本，密钥沿用本机（lock: 绑定机器）
    cfg = {
        'dbPath': str(env_dir / 'xwechat_files'),
        'wxid': real['wxid'],
        'ntDbPath': str(data_root / 'db_storage' / 'message' / 'message_0.db'),
        'contactDbPath': str(data_root / 'db_storage' / 'contact' / 'contact.db'),
    }
    for k in STATE_KEYS:
        if real.get(k):
            cfg[k] = real[k]
    (home / '.weflow-cli' / 'config.json').write_text(
        json.dumps(cfg, ensure_ascii=False, indent=1), encoding='utf-8')

    env = dict(os.environ)
    env.update({'USERPROFILE': str(home), 'HOME': str(home)})
    for k in ('WEFLOW_PASSPHRASE', 'WEFLOW_DB_PATH', 'WEFLOW_HOME'):
        env.pop(k, None)
    env['PYTHONIOENCODING'] = 'utf-8'

    print(f'[T2] 沙箱: {env_dir}')
    print(f'[T2] HOME: {home}（配置为临时副本，真实 ~/.weflow-cli 未被读写）')
    print(f'[T2] 数据: {len(copied)} 个文件，共 {sum(p.stat().st_size for p in copied) / 1e6:.1f} MB')
    print(f'[T2] 指纹: message_0.db md5={md5(data_root / "db_storage" / "message" / "message_0.db")[:12]}')
    print(f'[T2] 命令: {" ".join(cmd)}')
    print('-' * 60)

    try:
        proc = subprocess.run(cmd, cwd=str(ROOT), env=env, text=True,
                              encoding='utf-8', errors='replace')
        return proc.returncode
    finally:
        if not args.keep:
            shutil.rmtree(env_dir, ignore_errors=True)
            print('-' * 60 + '\n[T2] 沙箱已清理（含库副本与临时配置）')
        else:
            print('-' * 60 + f'\n[T2] 沙箱保留: {env_dir}')


if __name__ == '__main__':
    raise SystemExit(main())
