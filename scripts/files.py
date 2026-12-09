"""文件分享汇总：谁在发文件、都是什么类型。

第三类内容（`extras` 系列）：AppMsg 子类型 **6（文件）** 与 **19（聊天记录卡片）**。
本机实测 2,088 条文件 + 585 条聊天记录卡片 —— 比小程序还多，此前导出里只有一行 `[文件] 名字`。

口径：
- 类型按文件名后缀归类（.pdf/.docx/.zip…），**没有后缀的单独一栏**，不猜；
- 「聊天记录卡片」不参与后缀榜（它不是文件），单独计数；
- 文件名不进榜（同名的多、且可能是隐私），只统计后缀与发送者。
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit, fail  # noqa: E402
from _extras_scan import ExtrasScan  # noqa: E402

SCHEMA = 'weflow-files/v1'
TITLE_RE = re.compile(r'<title>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</title>')
PLACEHOLDER = re.compile(r'当前版本不支持|请升级至最新版本|内容无法显示')


def _text(match) -> str:
    return (match.group(1) or '').strip() if match else ''


def parse_file(raw) -> dict:
    """一条 6/19 载荷 → {name, ext}。ext 为 '-' 表示没有后缀（不猜类型）。"""
    name = _text(TITLE_RE.search(str(raw or '')))
    if PLACEHOLDER.search(name):
        name = ''
    _, ext = os.path.splitext(name)
    ext = ext.lower().lstrip('.')
    return {'name': name[:80], 'ext': ext or '-'}


def collect(days=None):
    scan = ExtrasScan([6, 19], days=days)
    if scan.error:
        return None, {'error': scan.error}
    rows = []
    for item in scan.rows():
        info = parse_file(item['payload'])
        rows.append({
            'time': item['time'],
            'kind': '文件' if item['kind'] == 6 else '聊天记录',
            'ext': info['ext'] if item['kind'] == 6 else '-',
            'peer': item['talkerName'],
            'direction': 'out' if item['is_self'] else 'in',
        })
    return rows, scan.meta


def summarise(rows, top) -> dict:
    files = [r for r in rows if r['kind'] == '文件']
    records = [r for r in rows if r['kind'] == '聊天记录']

    ext_rank = {}
    for r in files:
        ext_rank[r['ext']] = ext_rank.get(r['ext'], 0) + 1
    peer_rank = {}
    for r in rows:
        peer_rank[r['peer']] = peer_rank.get(r['peer'], 0) + 1

    return {
        'count': len(rows),
        'files': len(files),
        'chatRecords': len(records),
        'outCount': sum(1 for r in rows if r['direction'] == 'out'),
        'inCount': sum(1 for r in rows if r['direction'] == 'in'),
        'topExts': [{'ext': k, 'count': v}
                    for k, v in sorted(ext_rank.items(), key=lambda kv: (-kv[1], kv[0]))[:top]],
        'topSenders': [{'peer': k, 'count': v}
                       for k, v in sorted(peer_rank.items(), key=lambda kv: -kv[1])[:top]],
        'recent': [
            {**r, 'timeText': time.strftime('%Y-%m-%d %H:%M', time.localtime(r['time']))}
            for r in sorted(rows, key=lambda r: -int(r['time']))[:top]
        ],
    }


def _print_human(summary) -> None:
    print('文件与聊天记录卡片（共 %d 条：文件 %d / 聊天记录 %d）' % (
        summary['count'], summary['files'], summary['chatRecords']))
    print('  我发的：%d 条；别人发的：%d 条' % (summary['outCount'], summary['inCount']))
    if summary['topExts']:
        print('\n  最多的文件类型：')
        for row in summary['topExts']:
            label = row['ext'] if row['ext'] != '-' else '（无后缀）'
            print('    %s  %d 个' % (label, row['count']))
    if summary['topSenders']:
        print('\n  发得最多的人/群：')
        for row in summary['topSenders']:
            print('    %s  %d 次' % (row['peer'], row['count']))


def main() -> int:
    parser = argparse.ArgumentParser(description='文件分享汇总')
    parser.add_argument('--days', type=int, default=0, help='只看最近 N 天（默认全部）')
    parser.add_argument('--top', type=int, default=8)
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()

    try:
        rows, meta = collect(args.days or None)
    except Exception as error:  # noqa: BLE001
        return fail('读取消息分片失败：%s' % error, code='FILES_SCAN_FAILED')
    if rows is None:
        return fail('读不到消息库（先运行 weflow-cli check 看数据源状态）',
                    code='FILES_NO_DATA', detail=meta)

    summary = summarise(rows, max(1, args.top))
    payload = {'schema': SCHEMA, 'days': args.days or None, **meta, **summary}
    if args.json:
        emit(payload)
    else:
        _print_human(summary)
    return 0


if __name__ == '__main__':
    sys.exit(main())
