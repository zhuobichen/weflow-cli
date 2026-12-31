#!/usr/bin/env python3
"""独立下游消费者示例（Python 标准库，零仓库依赖）：回读离线导出文件。

与 `consume_export.mjs` 语义一致（WF27-24 / D-297）：读取旧版 raw JSON、`weflow-message/v1`
信封与 JSONL，输出归一化消息 + 覆盖缺口 + 字段缺口。**缺字段时保留不确定性**：
缺失的 `createTime` / 发送者标识 / 内容 / 类型一律标记为 unknown/null 并列入 `missingFields`，
不从显示名、正文或时间邻近值猜测；`coverage` 只是查询元数据，不等于数据库完整。

用法：
    python consume_export.py <导出文件> [--json]
退出码：0 = 可读（可能有 gaps，看 completeness/gaps）；1 = 读不出来（错误 JSON 带 code）。
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:  # pragma: no cover - 无 reconfigure 的流
    pass

CONSUMER = 'weflow-downstream-offline/v1'
MESSAGE_TYPES = {
    1: 'text', 3: 'image', 34: 'voice', 42: 'card', 43: 'video', 47: 'emoji',
    48: 'location', 49: 'link', 50: 'call', 10000: 'system', 10002: 'quote',
}
KNOWN_TYPE_NAMES = set(MESSAGE_TYPES.values()) | {'other'}
SEVERE_WARNINGS = {'READ_FAILED', 'RANGE_TRUNCATED_EARLY', 'SHARD_READ_FAILED', 'SHARD_UNREADABLE'}
MAX_BYTES = 200 * 1024 * 1024


class InputError(Exception):
    def __init__(self, code: str, message: str, **extra):
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _is_nonempty_str(value) -> bool:
    return isinstance(value, str) and value.strip() != ''


def _opt_number(value):
    return int(value) if _is_number(value) else None


def _snapshot_meta(meta):
    if not isinstance(meta, dict):
        return {
            'reported': False, 'coverage': None,
            'shards': {'scanned': None, 'opened': None, 'failed': None},
            'warnings': [], 'next': None, 'failureReported': False,
        }
    shards = meta.get('shards') if isinstance(meta.get('shards'), dict) else {}
    warnings = [w for w in (meta.get('warnings') if isinstance(meta.get('warnings'), list) else []) if isinstance(w, str)]
    return {
        'reported': True,
        'coverage': meta.get('coverage') if isinstance(meta.get('coverage'), str) else None,
        'shards': {
            'scanned': _opt_number(shards.get('scanned')),
            'opened': _opt_number(shards.get('opened')),
            'failed': _opt_number(shards.get('failed')),
        },
        'warnings': warnings,
        'next': meta.get('next') if isinstance(meta.get('next'), str) else None,
        'failureReported': bool(meta.get('failure')),
    }


def _snapshot_failure(data, meta):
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


def normalize_message(item, index: int) -> dict:
    missing: list[str] = []
    if not isinstance(item, dict):
        raise InputError('INVALID_MESSAGE', f'messages[{index}] 不是对象')

    local_id = item.get('localId')
    if not (_is_number(local_id) or _is_nonempty_str(local_id)):
        missing.append('localId')
        local_id = None

    is_send = item.get('isSend') if isinstance(item.get('isSend'), bool) else None
    if is_send is None:
        missing.append('isSend')

    time_raw = item.get('createTime')
    time_known = _is_number(time_raw)
    time_val = int(time_raw) if time_known else None
    if not time_known:
        missing.append('createTime')

    sender_raw = item.get('senderUsername')
    sender_known = _is_nonempty_str(sender_raw)
    if not sender_known:
        missing.append('senderUsername')
    sender_display = item.get('senderDisplay') if _is_nonempty_str(item.get('senderDisplay')) else None

    mt = item.get('messageType')
    lt = item.get('localType')
    lt_num = lt if _is_number(lt) else None
    if lt_num is None:
        missing.append('localType')
    if not _is_nonempty_str(mt):
        missing.append('messageType')
    if isinstance(mt, str) and mt in KNOWN_TYPE_NAMES:
        msg_type, type_known, type_source = mt, True, 'messageType'
    elif lt_num is not None and int(lt_num) in MESSAGE_TYPES:
        msg_type, type_known, type_source = MESSAGE_TYPES[int(lt_num)], True, 'localType'
    else:
        msg_type, type_known, type_source = 'other', False, 'unknown'

    parsed = item.get('parsedContent')
    rawc = item.get('rawContent')
    if _is_nonempty_str(parsed):
        content, content_source, content_known = parsed, 'parsedContent', True
    elif _is_nonempty_str(rawc):
        content, content_source, content_known = rawc, 'rawContent', True
    else:
        content, content_source, content_known = None, 'missing', False
    if not _is_nonempty_str(parsed):
        missing.append('parsedContent')
    if not _is_nonempty_str(rawc):
        missing.append('rawContent')

    return {
        'index': index,
        'localId': local_id,
        'isSend': is_send,
        'time': time_val,
        'timeKnown': time_known,
        'sender': sender_raw if sender_known else 'unknown',
        'senderKnown': sender_known,
        'senderDisplay': sender_display,
        'type': msg_type,
        'typeKnown': type_known,
        'typeSource': type_source,
        'localType': int(lt_num) if lt_num is not None else None,
        'content': content,
        'contentSource': content_source,
        'contentKnown': content_known,
        'missingFields': sorted(set(missing)),
    }


def _audit(messages: list[dict]) -> dict:
    counts: dict[str, int] = {}
    with_missing = 0
    total_missing = 0
    unknown_type = 0
    no_time = no_sender = no_parsed = no_content = 0
    for m in messages:
        if m['missingFields']:
            with_missing += 1
            total_missing += len(m['missingFields'])
        for f in m['missingFields']:
            counts[f] = counts.get(f, 0) + 1
        if not m['typeKnown']:
            unknown_type += 1
        if not m['timeKnown']:
            no_time += 1
        if not m['senderKnown']:
            no_sender += 1
        if 'parsedContent' in m['missingFields']:
            no_parsed += 1
        if not m['contentKnown']:
            no_content += 1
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


def analyze(fmt: str, schema: str, meta, coverage, failure, messages, gaps, completeness):
    fields = _audit(messages)
    if fields['totalMissingFieldOccurrences'] > 0:
        gaps.append(_gap('MISSING_FIELDS', 'fields', fields['totalMissingFieldOccurrences']))
    if fields['messagesWithUnknownType'] > 0:
        gaps.append(_gap('UNKNOWN_TYPE', 'fields', fields['messagesWithUnknownType']))
    if fields['messagesWithoutCreateTime'] > 0:
        gaps.append(_gap('TIME_BOUNDS_PARTIAL', 'coverage'))
    return {
        'consumer': CONSUMER,
        'ok': True,
        'input': None,  # 调用方填文件名
        'format': fmt,
        'schema': schema,
        'recordCount': len(messages),
        'completeness': completeness,
        'coverage': coverage,
        'meta': meta,
        'failure': failure,
        'gaps': gaps,
        'fieldGaps': fields,
        'messages': messages,
    }


def analyze_envelope(data: dict, input_name: str) -> dict:
    raw_messages = data.get('messages')
    if not isinstance(raw_messages, list):
        raise InputError('INVALID_ENVELOPE', 'weflow-message/v1 信封缺少 messages 数组')
    if not raw_messages:
        raise InputError('EMPTY_EXPORT', '信封里没有消息')
    messages = [normalize_message(m, i) for i, m in enumerate(raw_messages)]

    cov = data.get('coverage') if isinstance(data.get('coverage'), dict) else None
    meta_raw = data.get('meta') if isinstance(data.get('meta'), dict) else None
    meta = _snapshot_meta(meta_raw)
    failure = _snapshot_failure(data, meta_raw)
    coverage = {
        'reported': cov is not None,
        'requestedFrom': _opt_number(cov.get('requestedFrom')) if cov else None,
        'requestedTo': _opt_number(cov.get('requestedTo')) if cov else None,
        'requestedLimit': _opt_number(cov.get('requestedLimit')) if cov else None,
        'returned': _opt_number(cov.get('returned')) if cov else None,
        'mayHaveMore': cov.get('mayHaveMore') if cov and isinstance(cov.get('mayHaveMore'), bool) else None,
        'oldestCreateTime': _opt_number(cov.get('oldestCreateTime')) if cov else None,
        'newestCreateTime': _opt_number(cov.get('newestCreateTime')) if cov else None,
    }

    gaps: list[dict] = []
    meta_coverage = meta['coverage'] if meta['coverage'] in ('complete', 'partial', 'unverified') else 'unverified'
    warnings = meta['warnings'] if meta['reported'] else []
    failed_shards = meta['shards']['failed'] if meta['reported'] else None

    may_have_more = (
        coverage['mayHaveMore'] is True
        or (coverage['requestedLimit'] is not None and coverage['requestedLimit'] > 0
            and coverage['returned'] is not None and coverage['returned'] >= coverage['requestedLimit'])
    )
    if isinstance(meta_raw, dict) and isinstance(meta_raw.get('pagination'), dict):
        if meta_raw['pagination'].get('mayHaveMore') is True:
            may_have_more = True

    if cov is None:
        gaps.append(_gap('COVERAGE_MISSING', 'coverage'))
        completeness = 'partial' if may_have_more else 'unverified'
    elif not meta['reported']:
        gaps.append(_gap('COVERAGE_META_MISSING', 'coverage'))
        completeness = 'partial' if may_have_more else 'unverified'
    else:
        if meta_coverage == 'partial':
            gaps.append(_gap('COVERAGE_PARTIAL', 'coverage'))
        elif meta_coverage == 'unverified':
            gaps.append(_gap('COVERAGE_UNVERIFIED', 'coverage'))
        seen = set()
        for w in warnings:
            if w not in seen:
                gaps.append(_gap(w, 'coverage'))
                seen.add(w)
        if failed_shards is not None and failed_shards > 0:
            gaps.append(_gap('SHARDS_FAILED', 'read'))
        if failure is not None:
            gaps.append(_gap('FAILURE_REPORTED', 'read'))
        hard = (
            meta_coverage == 'partial'
            or any(w in SEVERE_WARNINGS for w in warnings)
            or (failed_shards is not None and failed_shards > 0)
            or failure is not None
            or may_have_more
        )
        if hard:
            completeness = 'partial'
        elif meta_coverage == 'unverified':
            completeness = 'unverified'
        else:
            completeness = 'complete'

    if may_have_more:
        gaps.append(_gap('MAY_HAVE_MORE', 'pagination'))

    out = analyze('weflow-message/v1', 'weflow-message/v1', meta, coverage, failure, messages, gaps, completeness)
    out['input'] = input_name
    return out


def analyze_raw_array(items: list, input_name: str) -> dict:
    if not items:
        raise InputError('EMPTY_EXPORT', 'JSON 数组为空')
    messages = [normalize_message(m, i) for i, m in enumerate(items)]
    coverage = {
        'reported': False, 'requestedFrom': None, 'requestedTo': None, 'requestedLimit': None,
        'returned': None, 'mayHaveMore': None, 'oldestCreateTime': None, 'newestCreateTime': None,
    }
    meta = _snapshot_meta(None)
    gaps = [_gap('OLD_FORMAT_NO_ENVELOPE', 'format'), _gap('COVERAGE_UNKNOWN', 'coverage')]
    out = analyze('raw-json', 'weflow-export/raw', meta, coverage, None, messages, gaps, 'unverified')
    out['input'] = input_name
    return out


def analyze_jsonl(items: list, input_name: str) -> dict:
    if not items:
        raise InputError('EMPTY_EXPORT', 'JSONL 没有任何消息行')
    messages = [normalize_message(m, i) for i, m in enumerate(items)]
    coverage = {
        'reported': False, 'requestedFrom': None, 'requestedTo': None, 'requestedLimit': None,
        'returned': None, 'mayHaveMore': None, 'oldestCreateTime': None, 'newestCreateTime': None,
    }
    meta = _snapshot_meta(None)
    gaps = [_gap('NO_COVERAGE_METADATA', 'coverage')]
    out = analyze('jsonl', 'weflow-export-jsonl/v1', meta, coverage, None, messages, gaps, 'unverified')
    out['input'] = input_name
    return out


def consume(path: str) -> dict:
    p = Path(path)
    if not p.exists():
        raise InputError('NOT_FOUND', f'文件不存在：{path}')
    if not p.is_file():
        raise InputError('NOT_A_FILE', f'不是普通文件：{path}')
    if p.stat().st_size == 0:
        raise InputError('EMPTY_FILE', '文件为空')
    if p.stat().st_size > MAX_BYTES:
        raise InputError('TOO_LARGE', '文件超过 200MB，拒绝整体读入')
    ext = p.suffix.lower()
    try:
        raw = p.read_text(encoding='utf-8-sig')
    except (OSError, UnicodeDecodeError) as exc:
        raise InputError('READ_FAILED', f'读取失败：{exc}')
    name = p.name
    if ext == '.json':
        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise InputError('INVALID_JSON', f'JSON 解析失败：{exc.msg}', line=exc.lineno, column=exc.colno)
        if isinstance(data, list):
            return analyze_raw_array(data, name)
        if isinstance(data, dict) and data.get('schema') == 'weflow-message/v1':
            return analyze_envelope(data, name)
        if isinstance(data, dict) and isinstance(data.get('messages'), list):
            return analyze_raw_array(data['messages'], name)
        raise InputError('UNSUPPORTED_SHAPE', 'JSON 顶层既不是消息数组，也不是 weflow-message/v1 信封')
    if ext == '.jsonl':
        items: list = []
        for lineno, line in enumerate(raw.splitlines(), 1):
            stripped = line.strip()
            if not stripped:
                continue
            try:
                item = json.loads(stripped)
            except json.JSONDecodeError as exc:
                raise InputError('INVALID_JSONL', f'第 {lineno} 行不是合法 JSON：{exc.msg}', line=lineno)
            if not isinstance(item, dict):
                raise InputError('INVALID_MESSAGE', f'第 {lineno} 行不是消息对象', line=lineno)
            items.append(item)
        return analyze_jsonl(items, name)
    raise InputError('UNSUPPORTED_FORMAT', f'消费者只支持 .json / .jsonl：{ext or "(无扩展名)"}')


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='独立下游消费者：回读 weflow-cli 离线导出（仅标准库）')
    ap.add_argument('file', help='导出文件路径（可位于仓库外任意目录）')
    ap.add_argument('--json', action='store_true', help='输出机器可读 JSON')
    args = ap.parse_args(argv)
    try:
        result = consume(args.file)
    except InputError as exc:
        err = {'consumer': CONSUMER, 'ok': False, 'input': os.path.basename(args.file),
               'code': exc.code, 'error': exc.message, **exc.extra}
        if args.json:
            sys.stdout.write(json.dumps(err, ensure_ascii=False, indent=2) + '\n')
        else:
            print(f"✗ 读取失败 [{exc.code}]：{exc.message}", file=sys.stderr)
        return 1
    if args.json:
        sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    else:
        print(f"格式: {result['format']} / {result['schema']} / {result['recordCount']} 条 / 完整度: {result['completeness']}")
        codes = ', '.join(g['code'] for g in result['gaps']) or '无'
        print(f"缺口: {codes}")
        for m in result['messages']:
            when = str(m['time']) if m['timeKnown'] else '时间未知'
            who = m['sender'] if m['senderKnown'] else '发送者未知'
            what = m['content'] if m['contentKnown'] else '内容未知'
            print(f"  [{when}] {who} ({m['type']}): {str(what)[:80]}")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
