#!/usr/bin/env python3
"""取钥 provider 插件层（P1-5）：配置里用户提供的外部取钥命令，按链式顺序兜底。

**边界**（安全审阅必看）：
- provider 是**用户自己在 `config.json` 的 `keyProviders` 里配置的本地命令**，默认关闭/空列表；
  内置取钥路径（内存扫描 / passphrase 派生 / dbkey）保持原样，provider 只在需要时由调用方显式链式调用。
- 协议：stdin 收到 `{"dbPath": "...", "wechatVersion": "...", "platform": "win32|darwin|linux"}`（**不传任何密钥**）；
  stdout 最后一行 JSON 返回 `{"keys": {"<basename(dbPath)> | "primary": {"key": "<64位hex>", "salt": "<hex>"}}}`。
- **密钥不进错误/日志**：失败时只回 `provider <id> 失败（exit N / 无有效 key）`，不回显 provider 的
  stdout/stderr；成功时密钥只走 stdout 给调用方（调用方负责加密写入配置，不打印）。
- 该脚本不包含、也不记录任何具体平台的取钥细节；机制说明见 docs/NT_DATABASES.md 的 provider 协议。

用法（由 `weflow-cli key-provider ...` / 内部服务调用）：
  python scripts/key_provider.py --status --json
  python scripts/key_provider.py --resolve --json [--db <path>] [--version <ver>] [--platform <p>]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit  # noqa: E402
from _utils import load_config  # noqa: E402

PLATFORM_NAMES = {'win32', 'darwin', 'linux'}
HEX_RE = re.compile(r'^[0-9a-fA-F]+$')


def _platform() -> str:
    if sys.platform.startswith('win'):
        return 'win32'
    if sys.platform == 'darwin':
        return 'darwin'
    return 'linux'


def parse_providers(raw) -> tuple[list[dict], list[dict]]:
    """解析配置里的 keyProviders（字符串 JSON 或数组）；返回 (valid, invalid)。"""
    if raw is None or raw == '':
        return [], []
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
    except Exception:
        return [], [{'id': '', 'reason': 'keyProviders 不是合法 JSON'}]
    if not isinstance(data, list):
        return [], [{'id': '', 'reason': 'keyProviders 必须是数组'}]
    valid, invalid = [], []
    for index, item in enumerate(data):
        if not isinstance(item, dict):
            invalid.append({'id': '#%d' % index, 'reason': '条目不是对象'})
            continue
        pid = str(item.get('id') or '').strip()
        command = item.get('command')
        args = item.get('args', [])
        platforms = item.get('platforms', [])
        versions = item.get('wechatVersions', [])
        reason = ''
        if not pid:
            reason = '缺少 id'
        elif not isinstance(command, str) or not command.strip():
            reason = '缺少 command'
        elif not isinstance(args, list) or not all(isinstance(a, str) for a in args):
            reason = 'args 必须是字符串数组'
        elif not isinstance(platforms, list) or not all(isinstance(p, str) for p in platforms):
            reason = 'platforms 必须是字符串数组'
        elif not isinstance(versions, list) or not all(isinstance(v, str) for v in versions):
            reason = 'wechatVersions 必须是字符串数组'
        elif platforms and not any(p in PLATFORM_NAMES for p in platforms):
            reason = 'platforms 只支持 win32/darwin/linux'
        if reason:
            invalid.append({'id': pid or '#%d' % index, 'reason': reason})
            continue
        valid.append({
            'id': pid,
            'command': command.strip(),
            'args': args,
            'platforms': platforms,
            'wechatVersions': versions,
        })
    return valid, invalid


def _providers(config) -> tuple[list[dict], list[dict]]:
    return parse_providers((config or {}).get('keyProviders', ''))


def _command_found(command: str) -> bool:
    if os.path.isabs(command) or os.sep in command or (os.altsep and os.altsep in command):
        return os.path.isfile(command)
    path = os.environ.get('PATH', '')
    exts = ['']
    if os.name == 'nt':
        exts += [e for e in os.environ.get('PATHEXT', '.EXE;.CMD;.BAT').split(';') if e]
    for directory in path.split(os.pathsep):
        if not directory:
            continue
        for ext in exts:
            candidate = os.path.join(directory, command + ext)
            if os.path.isfile(candidate):
                return True
    return False


def provider_status(providers: list[dict], invalid: list[dict]) -> dict:
    rows = []
    for item in providers:
        rows.append({
            'id': item['id'],
            'platforms': item['platforms'],
            'wechatVersions': item['wechatVersions'],
            'commandConfigured': True,
            'commandFound': _command_found(item['command']),
        })
    return {'success': True, 'count': len(rows), 'providers': rows, 'invalid': invalid}


def _matches(provider: dict, platform: str, version: str) -> bool:
    platforms = provider.get('platforms') or []
    if platforms and platform not in platforms:
        return False
    versions = provider.get('wechatVersions') or []
    if versions:
        if not version:
            return False     # 版本未知时不拿版本受限的 provider 冒险
        if not any(version == v or version.startswith(v + '.') or version.startswith(v + '-')
                   or version.startswith(v + '_') for v in versions):
            return False
    return True


def _parse_provider_output(text: str) -> dict | None:
    for line in reversed([x for x in str(text or '').splitlines() if x.strip()]):
        try:
            data = json.loads(line)
        except Exception:
            continue
        if isinstance(data, dict) and isinstance(data.get('keys'), dict):
            return data
    return None


def _normalize_key(entry) -> tuple[str, str] | None:
    if isinstance(entry, dict):
        key = str(entry.get('key') or '').strip().lower()
        salt = str(entry.get('salt') or '').strip().lower()
    elif isinstance(entry, str) and ':' in entry:
        key, salt = [x.strip().lower() for x in entry.split(':', 1)]
    else:
        return None
    if not re.fullmatch(r'[0-9a-f]{64}', key):
        return None
    if not (8 <= len(salt) <= 64 and len(salt) % 2 == 0 and HEX_RE.fullmatch(salt)):
        return None
    return key, salt


def resolve(config, db_path: str, version: str = '', platform: str = '', timeout: int = 20) -> dict:
    valid, invalid = _providers(config)
    if not valid:
        return {'success': False, 'code': 'NO_PROVIDER', 'error': '配置里没有可用的 keyProviders（keyProviders 为空或条目无效）',
                'invalid': invalid}
    db_path = str(db_path or '').strip()
    if not db_path:
        return {'success': False, 'code': 'NO_DATABASE', 'error': '没有可解析的数据库路径（先 init）'}
    platform = platform or _platform()
    if platform not in PLATFORM_NAMES:
        return {'success': False, 'code': 'INVALID_ARGUMENT', 'error': 'platform 只能是 win32/darwin/linux'}
    base = os.path.basename(db_path.replace('\\', '/'))
    attempted = []
    for provider in valid:
        if not _matches(provider, platform, version):
            attempted.append({'id': provider['id'], 'result': 'skipped-platform-or-version'})
            continue
        request = json.dumps({'dbPath': db_path, 'wechatVersion': version or '', 'platform': platform},
                             ensure_ascii=False)
        try:
            proc = subprocess.run(
                [provider['command']] + provider['args'],
                input=request, capture_output=True, text=True, encoding='utf-8', errors='replace',
                timeout=timeout, shell=False,
            )
        except subprocess.TimeoutExpired:
            attempted.append({'id': provider['id'], 'result': 'timeout'})
            continue
        except OSError:
            attempted.append({'id': provider['id'], 'result': 'command-unavailable'})
            continue
        if proc.returncode != 0:
            # 不回显 provider 的 stdout/stderr（可能带敏感信息/密钥）
            attempted.append({'id': provider['id'], 'result': 'exit-%s' % proc.returncode})
            continue
        data = _parse_provider_output(proc.stdout)
        if not data:
            attempted.append({'id': provider['id'], 'result': 'no-valid-json'})
            continue
        keys = data.get('keys') or {}
        entry = keys.get(base)
        if entry is None:
            entry = keys.get('primary')
        normalized = _normalize_key(entry) if entry is not None else None
        if not normalized:
            attempted.append({'id': provider['id'], 'result': 'no-valid-key-for-db'})
            continue
        key, salt = normalized
        return {
            'success': True,
            'providerId': provider['id'],
            'db': base,
            'key': key,
            'salt': salt,
            'attempted': attempted,
        }
    return {'success': False, 'code': 'PROVIDER_FAILED',
            'error': '所有 provider 都未返回有效密钥（%d 个尝试）' % len([a for a in attempted if a['result'] not in ('skipped-platform-or-version',)]),
            'attempted': attempted}


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    parser = argparse.ArgumentParser(description='取钥 provider 插件层（keyProviders）')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--status', action='store_true', help='列出 provider（不执行、不回显 command/args）')
    group.add_argument('--resolve', action='store_true', help='按链式顺序调用 provider（密钥只走 stdout 给调用方）')
    parser.add_argument('--db', default='', help='数据库路径（默认取配置 ntDbPath）')
    parser.add_argument('--version', default='', help='微信版本（如 4.1.15.56）')
    parser.add_argument('--platform', default='', help='win32/darwin/linux（默认当前平台）')
    parser.add_argument('--timeout', type=int, default=20, help='每个 provider 的超时秒数（1-120）')
    parser.add_argument('--json', action='store_true', help='输出 JSON（resolve 必须加）')
    args = parser.parse_args()

    config = load_config() or {}
    valid, invalid = _providers(config)
    if args.status:
        payload = provider_status(valid, invalid)
        emit(payload)
        return 0
    if args.resolve:
        if not args.json:
            emit({'success': False, 'code': 'JSON_REQUIRED', 'error': '--resolve 必须配合 --json（密钥只走机器可读 stdout）'})
            return 2
        if not 1 <= args.timeout <= 120:
            emit({'success': False, 'code': 'INVALID_ARGUMENT', 'error': '--timeout 必须是 1-120 的整数'})
            return 2
        db = args.db or str(config.get('ntDbPath') or '')
        result = resolve(config, db, version=args.version, platform=args.platform, timeout=args.timeout)
        emit(result)
        return 0 if result.get('success') else 1
    # 默认等同 --status（不执行 provider）
    emit(provider_status(valid, invalid))
    return 0


if __name__ == '__main__':
    sys.exit(main())
