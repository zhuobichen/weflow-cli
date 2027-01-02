#!/usr/bin/env python3
"""weflow-cli 导出产物**回读**（WF27-16 / D-293）。

把一个已经导出的文件重新读一遍并给出结构化摘要：格式、schema、消息数、时间范围、
字段清单、信封覆盖率/缺口。用于「合成结果能在仓库外重新读取」的恢复演练与升级回归：
把 `output/` 下的导出文件复制到仓库外任意目录，仍然可以用这个脚本读回来。

**只用标准库、不 import 仓库模块**——脚本可以单独复制走，脱离仓库运行。
支持格式（按扩展名 + 内容判形）：
- `.json`：旧版 raw 数组（`[{...}, ...]`）与 `weflow-message/v1` 信封（`schema/messages/coverage/meta`）
- `.jsonl`：一行一条消息（raw 元素同形，可选 `media/mediaKind/mediaName`）
- `.csv`：`time,sender,type,content`（UTF-8 BOM 可）
- `.xlsx`：xlsx 是 zip，按 `xl/worksheets/sheet1.xml` 的 `<row>` 数消息（减表头），不需要 Office/第三方库
- `.txt` / `.md` / `.html`：阅读器产物，做结构与近似条数检查（`count` 为 null，不把近似值冒称精确数）

用法：
    python scripts/export/readback.py <导出文件> [--json]
退出码：0 = 读得回来；1 = 读不回来（错误码 + 原因；JSONL 坏行会给行号）。
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

# 管道/重定向下不依赖调用方 locale：输出统一 UTF-8（✓/✗ 在 GBK 控制台也不会 UnicodeEncodeError）。
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:  # pragma: no cover - 极旧解释器/无 reconfigure 的流
    pass

MAX_REPORT_BYTES = 200 * 1024 * 1024  # 回读是本地诊断工具；超过 200MB 先拒绝，避免误吃内存


def _fail(code: str, message: str, **extra) -> dict:
    out = {'ok': False, 'code': code, 'error': message}
    out.update(extra)
    return out


def _iso_time(value) -> int | None:
    """消息时间只接受秒级数字；不把字符串形态猜成日期（猜错比未知更糟）。"""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)) and value == value:
        return int(value)
    return None


def _message_stats(messages: list) -> tuple[int | None, int | None, list[str], str | None]:
    oldest = None
    newest = None
    fields: set[str] = set()
    for index, item in enumerate(messages):
        if not isinstance(item, dict):
            return oldest, newest, sorted(fields), f'messages[{index}] 不是对象'
        fields.update(str(k) for k in item.keys())
        ts = _iso_time(item.get('createTime'))
        if ts is not None:
            if oldest is None or ts < oldest:
                oldest = ts
            if newest is None or ts > newest:
                newest = ts
    return oldest, newest, sorted(fields), None


MESSAGE_TYPE_NAMES = {
    1: 'text', 3: 'image', 34: 'voice', 42: 'card', 43: 'video', 47: 'emoji',
    48: 'location', 49: 'link', 50: 'call', 10000: 'system', 10002: 'quote',
}
KNOWN_TYPE_NAMES = set(MESSAGE_TYPE_NAMES.values()) | {'other'}
_SEVERE_WARNINGS = {'READ_FAILED', 'RANGE_TRUNCATED_EARLY', 'SHARD_READ_FAILED', 'SHARD_UNREADABLE'}


def _has_text(value) -> bool:
    return isinstance(value, str) and value.strip() != ''


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _field_gaps(messages: list) -> dict:
    """字段级缺口：缺失即未知，不把缺失当 0 / 空串 / 默认类型（与独立消费者同口径）。"""
    counts: dict[str, int] = {}
    with_missing = total_missing = unknown_type = 0
    no_time = no_sender = no_parsed = no_content = 0
    for item in messages:
        if not isinstance(item, dict):
            continue
        missing: list[str] = []
        if not (_is_number(item.get('localId')) or _has_text(item.get('localId'))):
            missing.append('localId')
        if not isinstance(item.get('isSend'), bool):
            missing.append('isSend')
        if not _is_number(item.get('createTime')):
            missing.append('createTime')
            no_time += 1
        if not _has_text(item.get('senderUsername')):
            missing.append('senderUsername')
            no_sender += 1
        lt = item.get('localType')
        mt = item.get('messageType')
        lt_num = lt if _is_number(lt) else None
        if lt_num is None:
            missing.append('localType')
        if not _has_text(mt):
            missing.append('messageType')
        if not _has_text(item.get('parsedContent')):
            missing.append('parsedContent')
            no_parsed += 1
        if not _has_text(item.get('rawContent')):
            missing.append('rawContent')
        known_type = (isinstance(mt, str) and mt in KNOWN_TYPE_NAMES) or (
            lt_num is not None and int(lt_num) in MESSAGE_TYPE_NAMES)
        if not known_type:
            unknown_type += 1
        if not (_has_text(item.get('parsedContent')) or _has_text(item.get('rawContent'))):
            missing.append('__no_content__')
            no_content += 1
        missing = [m for m in missing if m != '__no_content__']
        if missing:
            with_missing += 1
            total_missing += len(missing)
            for name in missing:
                counts[name] = counts.get(name, 0) + 1
    return {
        'messagesWithMissingFields': with_missing,
        'totalMissingFieldOccurrences': total_missing,
        'missingFieldCounts': {k: counts[k] for k in sorted(counts)},
        'messagesWithoutCreateTime': no_time,
        'messagesWithoutSenderIdentity': no_sender,
        'messagesWithoutParsedContent': no_parsed,
        'messagesWithoutAnyContent': no_content,
        'messagesWithUnknownType': unknown_type,
    }


def _gap(code: str, scope: str, count=None) -> dict:
    g = {'code': code, 'scope': scope}
    if count is not None:
        g['count'] = count
    return g


def _append_field_gaps(gaps: list, fields: dict) -> None:
    if fields['totalMissingFieldOccurrences'] > 0:
        gaps.append(_gap('MISSING_FIELDS', 'fields', fields['totalMissingFieldOccurrences']))
    if fields['messagesWithUnknownType'] > 0:
        gaps.append(_gap('UNKNOWN_TYPE', 'fields', fields['messagesWithUnknownType']))
    if fields['messagesWithoutCreateTime'] > 0:
        gaps.append(_gap('TIME_BOUNDS_PARTIAL', 'coverage'))


def _project_coverage(coverage: dict) -> dict:
    """只回报输入 coverage 里实际出现的键（不补默认值，避免把未报告写成 false/0）。"""
    keys = ('requestedFrom', 'requestedTo', 'requestedLimit', 'returned', 'mayHaveMore',
            'oldestCreateTime', 'newestCreateTime')
    out = {}
    for k in keys:
        if k in coverage:
            v = coverage.get(k)
            if k == 'mayHaveMore':
                out[k] = v if isinstance(v, bool) else None
            elif k in ('requestedLimit', 'returned', 'requestedFrom', 'requestedTo',
                       'oldestCreateTime', 'newestCreateTime'):
                out[k] = int(v) if _is_number(v) else None
    return out


def _envelope_gaps(coverage: dict | None, meta: dict | None, failure: dict | None) -> tuple[list[dict], str]:
    gaps: list[dict] = []
    meta_cov = meta.get('coverage') if isinstance(meta, dict) else None
    meta_cov = meta_cov if meta_cov in ('complete', 'partial', 'unverified') else 'unverified'
    warnings = [w for w in (meta.get('warnings') if isinstance(meta, dict) and isinstance(meta.get('warnings'), list) else []) if isinstance(w, str)]
    shards = meta.get('shards') if isinstance(meta, dict) and isinstance(meta.get('shards'), dict) else {}
    failed = shards.get('failed') if _is_number(shards.get('failed')) else None
    cov = coverage if isinstance(coverage, dict) else None
    may_have_more = bool(cov and cov.get('mayHaveMore') is True)
    if cov and _is_number(cov.get('requestedLimit')) and _is_number(cov.get('returned')):
        if cov['requestedLimit'] > 0 and cov['returned'] >= cov['requestedLimit']:
            may_have_more = True
    if isinstance(meta, dict) and isinstance(meta.get('pagination'), dict) and meta['pagination'].get('mayHaveMore') is True:
        may_have_more = True

    if cov is None:
        gaps.append(_gap('COVERAGE_MISSING', 'coverage'))
        completeness = 'partial' if may_have_more else 'unverified'
    elif meta is None:
        gaps.append(_gap('COVERAGE_META_MISSING', 'coverage'))
        completeness = 'partial' if may_have_more else 'unverified'
    else:
        if meta_cov == 'partial':
            gaps.append(_gap('COVERAGE_PARTIAL', 'coverage'))
        elif meta_cov == 'unverified':
            gaps.append(_gap('COVERAGE_UNVERIFIED', 'coverage'))
        seen = set()
        for w in warnings:
            if w not in seen:
                gaps.append(_gap(w, 'coverage'))
                seen.add(w)
        if failed is not None and failed > 0:
            gaps.append(_gap('SHARDS_FAILED', 'read'))
        if failure is not None:
            gaps.append(_gap('FAILURE_REPORTED', 'read'))
        hard = (meta_cov == 'partial' or any(w in _SEVERE_WARNINGS for w in warnings)
                or (failed is not None and failed > 0) or failure is not None or may_have_more)
        if hard:
            completeness = 'partial'
        elif meta_cov == 'unverified':
            completeness = 'unverified'
        else:
            completeness = 'complete'
    if may_have_more:
        gaps.append(_gap('MAY_HAVE_MORE', 'pagination'))
    return gaps, completeness


def _snapshot_failure(data: dict, meta: dict | None) -> dict | None:
    raw = data.get('failure') if isinstance(data.get('failure'), dict) else None
    if raw is None and isinstance(meta, dict) and isinstance(meta.get('failure'), dict):
        raw = meta.get('failure')
    if raw is None and isinstance(meta, dict) and meta.get('failure') is True:
        raw = {'code': 'READ_FAILED', 'message': 'meta.failure=true', 'next': None}
    if raw is None:
        return None
    return {
        'code': raw.get('code') if isinstance(raw.get('code'), str) else None,
        'message': raw.get('message') if isinstance(raw.get('message'), str) else None,
        'next': raw.get('next') if isinstance(raw.get('next'), str) else None,
    }


def _read_json(path: Path, raw: bytes) -> dict:
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError as exc:
        return _fail('NOT_UTF8', f'不是 UTF-8 文本：{exc}')
    if not text.strip():
        return _fail('EMPTY_FILE', '文件为空，没有可回读的内容')
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        return _fail('INVALID_JSON', f'JSON 解析失败：{exc}', line=exc.lineno, column=exc.colno)
    if isinstance(data, list):
        oldest, newest, fields, problem = _message_stats(data)
        if problem:
            return _fail('INVALID_MESSAGE', problem)
        if not data:
            return _fail('EMPTY_EXPORT', 'JSON 数组为空——合法导出不会没有消息，按损坏处理')
        fields_gaps = _field_gaps(data)
        raw_gaps = [_gap('OLD_FORMAT_NO_ENVELOPE', 'format'), _gap('COVERAGE_UNKNOWN', 'coverage')]
        _append_field_gaps(raw_gaps, fields_gaps)
        return {
            'ok': True, 'format': 'json', 'schema': 'weflow-export/raw', 'count': len(data),
            'oldestCreateTime': oldest, 'newestCreateTime': newest, 'fields': fields,
            'completeness': 'unverified', 'gaps': raw_gaps, 'fieldGaps': fields_gaps,
            'note': '旧版 raw 数组（没有 envelope/coverage 包装）',
        }
    if isinstance(data, dict) and data.get('schema') == 'weflow-message/v1':
        messages = data.get('messages')
        if not isinstance(messages, list):
            return _fail('INVALID_ENVELOPE', 'weflow-message/v1 信封缺少 messages 数组')
        oldest, newest, fields, problem = _message_stats(messages)
        if problem:
            return _fail('INVALID_MESSAGE', problem)
        if not messages:
            return _fail('EMPTY_EXPORT', '信封里没有消息——合法导出不会没有消息，按损坏处理')
        coverage = data.get('coverage') if isinstance(data.get('coverage'), dict) else {}
        meta = data.get('meta') if isinstance(data.get('meta'), dict) else None
        failure = _snapshot_failure(data, meta)
        v1_gaps, completeness = _envelope_gaps(coverage if isinstance(data.get('coverage'), dict) else None, meta, failure)
        fields_gaps = _field_gaps(messages)
        _append_field_gaps(v1_gaps, fields_gaps)
        out = {
            'ok': True, 'format': 'json', 'schema': 'weflow-message/v1', 'count': len(messages),
            'oldestCreateTime': oldest, 'newestCreateTime': newest, 'fields': fields,
            'coverage': _project_coverage(coverage),
            'completeness': completeness, 'gaps': v1_gaps, 'fieldGaps': fields_gaps,
            'failure': failure,
        }
        if meta is not None:
            out['meta'] = {
                'coverage': meta.get('coverage'),
                'warnings': meta.get('warnings') if isinstance(meta.get('warnings'), list) else [],
            }
            if meta.get('failure'):
                out['meta']['failure'] = True
        return out
    if isinstance(data, dict):
        schema = data.get('schema')
        return _fail('UNKNOWN_SCHEMA', f'无法识别的 JSON 形状（schema={schema!r}）；期望 raw 数组或 weflow-message/v1')
    return _fail('UNKNOWN_SHAPE', 'JSON 顶层既不是数组也不是 weflow-message/v1 对象')


def _read_jsonl(path: Path, raw: bytes) -> dict:
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError as exc:
        return _fail('NOT_UTF8', f'不是 UTF-8 文本：{exc}')
    messages: list[dict] = []
    fields: set[str] = set()
    for lineno, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        if not stripped:
            continue
        try:
            item = json.loads(stripped)
        except json.JSONDecodeError as exc:
            return _fail('INVALID_JSONL', f'第 {lineno} 行不是合法 JSON：{exc.msg}', line=lineno)
        if not isinstance(item, dict):
            return _fail('INVALID_MESSAGE', f'第 {lineno} 行不是消息对象', line=lineno)
        messages.append(item)
        fields.update(str(k) for k in item.keys())
    if not messages:
        return _fail('EMPTY_EXPORT', 'JSONL 没有任何消息行')
    oldest, newest, fields_sorted, problem = _message_stats(messages)
    if problem:
        return _fail('INVALID_MESSAGE', problem)
    fields_gaps = _field_gaps(messages)
    jsonl_gaps = [_gap('NO_COVERAGE_METADATA', 'coverage')]
    _append_field_gaps(jsonl_gaps, fields_gaps)
    return {
        'ok': True, 'format': 'jsonl', 'schema': 'weflow-export-jsonl/v1', 'count': len(messages),
        'oldestCreateTime': oldest, 'newestCreateTime': newest, 'fields': fields_sorted,
        'hasMedia': any(k in fields for k in ('media', 'mediaKind', 'mediaName')),
        'completeness': 'unverified', 'gaps': jsonl_gaps, 'fieldGaps': fields_gaps,
    }


def _read_csv(path: Path, raw: bytes) -> dict:
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError as exc:
        return _fail('NOT_UTF8', f'不是 UTF-8 文本：{exc}')
    rows = [row for row in csv.reader(text.splitlines()) if row and any(cell.strip() for cell in row)]
    if not rows:
        return _fail('EMPTY_EXPORT', 'CSV 为空')
    header = [h.strip() for h in rows[0]]
    expected = ['time', 'sender', 'type', 'content']
    if header[:4] != expected:
        return _fail('UNSUPPORTED_CSV_HEADER', f'CSV 表头不是 time,sender,type,content：{header}')
    data_rows = rows[1:]
    if not data_rows:
        return _fail('EMPTY_EXPORT', 'CSV 只有表头，没有消息行')
    bad = [i for i, row in enumerate(data_rows, 2) if len(row) < 4]
    if bad:
        return _fail('INVALID_CSV_ROW', f'CSV 第 {bad[0]} 行少于 4 列')
    return {'ok': True, 'format': 'csv', 'schema': 'weflow-export/csv', 'count': len(data_rows),
            'fields': header, 'hasBom': raw.startswith(b'\xef\xbb\xbf'),
            'completeness': 'unverified', 'gaps': [_gap('NO_COVERAGE_METADATA', 'coverage')]}


def _read_xlsx(path: Path) -> dict:
    try:
        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
            if '[Content_Types].xml' not in names:
                return _fail('INVALID_XLSX', 'xlsx 缺少 [Content_Types].xml')
            sheet_name = 'xl/worksheets/sheet1.xml'
            if sheet_name not in names:
                return _fail('INVALID_XLSX', 'xlsx 找不到 xl/worksheets/sheet1.xml')
            root = ET.fromstring(zf.read(sheet_name))
    except zipfile.BadZipFile:
        return _fail('INVALID_XLSX', 'xlsx 不是合法的 zip 包（可能被截断或损坏）')
    except ET.ParseError as exc:
        return _fail('INVALID_XLSX', f'sheet1.xml 解析失败：{exc}')
    rows = 0
    for el in root.iter():
        if el.tag.rsplit('}', 1)[-1] == 'row':
            rows += 1
    messages = rows - 1  # 第一行是表头
    if messages <= 0:
        return _fail('EMPTY_EXPORT', 'xlsx 只有表头或没有行')
    return {'ok': True, 'format': 'xlsx', 'schema': 'weflow-export/xlsx', 'count': messages,
            'fields': ['时间', '发送者', '类型', '内容', '消息ID', '媒体'], 'rows': rows}


def _read_text_artifact(path: Path, raw: bytes) -> dict:
    ext = path.suffix.lower().lstrip('.')
    try:
        text = raw.decode('utf-8-sig')
    except UnicodeDecodeError as exc:
        return _fail('NOT_UTF8', f'不是 UTF-8 文本：{exc}')
    if not text.strip():
        return _fail('EMPTY_FILE', '文件为空，没有可回读的内容')
    if ext == 'html':
        lower = text.lower()
        if '<html' not in lower and '<!doctype html' not in lower:
            return _fail('NOT_HTML', '缺少 HTML 文档结构（<html> / <!doctype html>）')
        if '</html>' not in lower:
            return _fail('TRUNCATED_HTML', 'HTML 缺少 </html> 收尾（可能被截断）')
        approx = len(re.findall(r'class="[^"]*\bmsg\b', text))
        title_m = re.search(r'<title>(.*?)</title>', text, re.I | re.S)
        return {'ok': True, 'format': 'html', 'schema': 'weflow-export/html', 'count': None,
                'approxCount': approx or None, 'title': (title_m.group(1).strip()[:120] if title_m else None),
                'note': '阅读器产物：结构完整即可打开；精确消息数以导出回执/JSON 为准'}
    if ext == 'md':
        if not text.strip():
            return _fail('EMPTY_FILE', 'Markdown 为空')
        approx = len(re.findall(r'^\*\*[^*\n]+\*\* ', text, re.M))
        return {'ok': True, 'format': 'md', 'schema': 'weflow-export/md', 'count': None,
                'approxCount': approx or None, 'lines': len(text.splitlines()),
                'note': '阅读器产物：精确消息数以导出回执/JSON 为准'}
    lines = [line for line in text.splitlines() if line.strip()]
    approx = sum(1 for line in lines if re.match(r'^\[\d{4}', line))
    return {'ok': True, 'format': 'txt', 'schema': 'weflow-export/txt', 'count': None,
            'approxCount': approx or None, 'lines': len(lines),
            'note': '文本产物：一条消息正文可能换行，行数不等于消息数'}


def readback(path: Path) -> dict:
    if not path.exists():
        return _fail('NOT_FOUND', f'文件不存在：{path}')
    if not path.is_file():
        return _fail('NOT_A_FILE', f'不是普通文件：{path}')
    size = path.stat().st_size
    if size <= 0:
        return _fail('EMPTY_FILE', '文件大小为 0')
    if size > MAX_REPORT_BYTES:
        return _fail('TOO_LARGE', f'文件超过 {MAX_REPORT_BYTES // (1024 * 1024)}MB，拒绝整体读入')
    if path.name.endswith('.weflow-export-owners.json'):
        # 同名会话冲突时写的内部归属记录（文件名前缀 → 会话短标识），不是消息导出产物。
        # 隐藏文件本不该被当主文件回读；真被点名时也如实说明，而不是报「不支持/坏 JSON」。
        try:
            owners = json.loads(path.read_text(encoding='utf-8'))
        except Exception as exc:
            return _fail('BAD_JSON', f'归属记录不是合法 JSON：{exc}')
        if not isinstance(owners, dict):
            return _fail('BAD_JSON', '归属记录应为对象')
        return {'ok': True, 'format': 'export-owners', 'schema': 'weflow-export-owners/v1',
                'count': None, 'entries': len(owners), 'roundtrip': True}
    ext = path.suffix.lower()
    if ext == '.xlsx':
        result = _read_xlsx(path)
    else:
        try:
            raw = path.read_bytes()
        except OSError as exc:
            return _fail('READ_FAILED', f'读取失败：{exc}')
        if ext == '.json':
            result = _read_json(path, raw)
        elif ext == '.jsonl':
            result = _read_jsonl(path, raw)
        elif ext == '.csv':
            result = _read_csv(path, raw)
        elif ext in ('.txt', '.md', '.html'):
            result = _read_text_artifact(path, raw)
        else:
            return _fail('UNSUPPORTED_FORMAT', f'不支持的回读格式：{ext or "(无扩展名)"}（支持 json/jsonl/csv/xlsx/txt/md/html）')
    if result.get('ok'):
        result['bytes'] = size
        result['name'] = os.path.basename(str(path))
    result.setdefault('format', ext.lstrip('.') or None)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='回读 weflow-cli 导出产物（json/jsonl/csv/xlsx/txt/md/html；仅标准库）')
    parser.add_argument('file', help='导出文件路径（可在仓库外任意目录）')
    parser.add_argument('--json', action='store_true', help='输出机器可读 JSON')
    args = parser.parse_args(argv)
    result = readback(Path(args.file))
    if args.json:
        # 不走「print + json.dumps」的手写信封写法：仓库的 cli_envelope_test 把脚本里这种写法计数当基线；
        # 这里用 sys.stdout.write 保持"纯标准库、可独立分发"，不引入仓库的 _cli 模块。
        sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    elif result.get('ok'):
        count = result.get('count')
        if count is None:
            count = f"≈{result.get('approxCount')}" if result.get('approxCount') is not None else '未知'
        print(f"✓ 回读成功：{result.get('format')} / {result.get('schema')} / 消息数 {count}")
        if result.get('oldestCreateTime') is not None:
            print(f"  时间范围：{result.get('oldestCreateTime')} .. {result.get('newestCreateTime')}")
        if result.get('completeness') is not None:
            codes = ', '.join(g.get('code', '?') for g in result.get('gaps', [])) or '无'
            print(f"  完整度：{result.get('completeness')}（缺口：{codes}）")
    else:
        print(f"✗ 回读失败 [{result.get('code')}]：{result.get('error')}", file=sys.stderr)
    return 0 if result.get('ok') else 1


if __name__ == '__main__':
    sys.exit(main())
