"""脚本共用的 CLI 约定（方向 4）：一份 JSON 信封 + 一套退出码语义。

为什么要有它：82 个脚本各自 `print(json.dumps(...))`、各自 `sys.exit(1)`，口径混用——
有的给 `{"success": false, "error": ...}`，有的只 `sys.exit("...")`（stderr 一行、无 JSON），
调用方只能靠"有没有 JSON"猜发生了什么。TS 侧要做类型契约时，形状不统一就没法建。

**约定**（只约束输出与退出码，不接管 argparse）：

- 成功：`{"success": true, ...}`，退出码 0；
- 失败：`{"success": false, "error": "...", "code": "OPTIONAL_CODE"}`，退出码 1；
- `--json` 与否由脚本自己决定**内容**（有些脚本人读模式不输出 JSON），但一旦输出 JSON，
  信封必须是上面这个形状。

用法：

    from _cli import emit, fail, ok
    ok(hits=hits, coverage=cov)          # {"success": true, "hits": [...], ...}
    fail('找不到 message_fts.db', 'NO_FTS')  # 打印并退出 1
"""
from __future__ import annotations

import json
import sys


def emit(payload: dict, indent: int | None = None, ensure_ascii: bool = False) -> None:
    """把信封打到 stdout（默认单行、不转义中文）。

    `indent` / `ensure_ascii` 留给**原来就有自己排版**的脚本：收敛信封不等于改排版，
    改了排版会让"输出逐字一致"这类回归失去判据。三个参数都与 `json.dumps` 同名同义，
    所以替换是**逐字等价**的，不需要逐个脚本跑一遍去证明。
    """
    print(json.dumps(payload, ensure_ascii=ensure_ascii, indent=indent))


def ok(**fields) -> None:
    """成功的信封：`success: true` 在前，其余字段照原样。"""
    emit({'success': True, **fields})


def fail(error, code: str | None = None, **extra) -> None:
    """失败的信封 + 退出码 1。**不抛异常**：脚本的 `main()` 直接 return 即可。

    `code` 默认 `FAILED`：下游按 `code` 分支（docs/DOWNSTREAM.md §4），所以**每条失败信封
    都必须有它**；能说清原因的调用方请传更具体的值（`NOT_CONFIGURED` / `INVALID_ARGUMENT` …）。
    """
    payload: dict = {'success': False, 'code': code or 'FAILED', 'error': str(error)[:500]}
    payload.update(extra)
    emit(payload)
    sys.exit(1)


def is_json_mode(argv) -> bool:
    """`--json` 是否在参数里（只给"要不要打 JSON"用，解析仍归脚本自己的 argparse）。"""
    return '--json' in argv
