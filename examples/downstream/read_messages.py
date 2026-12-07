"""最小下游示例：把 weflow-cli 当子进程用，读 JSON、按退出码分支。

跑法（先 `npm i -g weflow-cli` 或 `pip` 无需安装——本项目是 npm 包）：

    python examples/downstream/read_messages.py "联系人A" --limit 5

为什么这么写（三条规矩，与 docs/EMBEDDING.md 一致）：
1. **只要 JSON**：`--json` 之外的人类可读输出会随版本变；
2. **按退出码分支**：0 成功 / 1 运行时失败 / 2 没跑（缺前置条件），三者处理方式不同；
3. **失败时读信封**：`{"success": false, "code": ..., "error": ...}`，`code` 才是给你分支的。
"""
from __future__ import annotations

import argparse
import json
import os
import shlex
import subprocess
import sys

EXIT_OK, EXIT_RUNTIME, EXIT_NOT_RUN = 0, 1, 2


def run(*args: str) -> tuple[int, dict]:
    # 允许 `WEFLOW_CLI="node cli.cjs"` 这种写法：没装全局包时也能跑（CI / 本地开发）
    cmd = shlex.split(os.environ.get('WEFLOW_CLI', 'weflow-cli'))
    try:
        # **必须显式 UTF-8**：Windows 上 text=True 按 GBK 解码，CLI 输出的是 UTF-8，
        # reader 线程会 UnicodeDecodeError 并把 stdout 变成 None（这个坑本机实测踩过）。
        proc = subprocess.run([*cmd, *args], capture_output=True,
                              encoding='utf-8', errors='replace')
    except FileNotFoundError:
        print(f'找不到 {cmd[0]} —— 先 `npm i -g weflow-cli`，或用 WEFLOW_CLI 指定可执行文件', file=sys.stderr)
        raise SystemExit(EXIT_NOT_RUN)
    # 输出是**美化过的多行 JSON**（不是一行），所以先整体解析，失败再退化成"截取最后一个 JSON 块"
    payload = parse_json(proc.stdout or '')
    return proc.returncode, payload


def parse_json(text: str) -> dict:
    text = text.strip()
    try:
        data = json.loads(text)
        return data if isinstance(data, dict) else {}
    except json.JSONDecodeError:
        pass
    start = text.find('{')
    end = text.rfind('}')
    if start >= 0 and end > start:
        try:
            data = json.loads(text[start:end + 1])
            return data if isinstance(data, dict) else {}
        except json.JSONDecodeError:
            pass
    return {}


def main() -> int:
    ap = argparse.ArgumentParser(description='读最近几条消息（下游接入示例）')
    ap.add_argument('talker', help='会话名或 wxid')
    ap.add_argument('-n', '--limit', type=int, default=5)
    args = ap.parse_args()

    code, data = run('messages', args.talker, '--json', '-n', str(args.limit))
    # 注意：**未初始化退的是 1**（信封 code=NOT_INITIALIZED），不是 2。
    # 2 只表示"这条命令根本没执行"（如 decide 未配模型）；具体原因一律看 code。
    if code == EXIT_NOT_RUN:
        print('这条命令没有执行（通常是没配置模型）：按提示去配置', file=sys.stderr)
        return EXIT_NOT_RUN
    if code != EXIT_OK or not data.get('success', False):
        # 失败信封里的 code 是稳定的（如 NOT_INITIALIZED / DATABASE_CONNECTION_FAILED）
        # code 不一定有（个别边缘路径只有 error），所以给一个可读的兜底
        print(f"失败 [{data.get('code') or f'exit {code}'}]: {data.get('error', '')}", file=sys.stderr)
        return EXIT_RUNTIME

    for msg in data.get('messages', []):
        who = msg.get('senderDisplay') or msg.get('senderUsername') or '?'
        print(f"[{msg.get('createTime')}] {who}: {str(msg.get('parsedContent') or '')[:80]}")
    return EXIT_OK


if __name__ == '__main__':
    raise SystemExit(main())
