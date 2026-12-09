"""小程序分享汇总：谁在发、发的是哪些小程序。

补的仍是**内容类型的广度**（2026-12-09）：小程序消息（AppMsg 子类型 33）在导出里只会显示成
`[小程序] 标题`，没有可查询的汇总。本机实测 1,604 条，是除文件/聊天记录之外量最大的一类。

口径：
- 标题取 `<title>`（AppMsg 的标题就是小程序名/卡片标题）；`<des>` 常为空；
- 发送者按 `real_sender_id` 判定，用于区分「我发的」与「别人发的」；
- **不做去重**：同一张卡片转发两次是两次分享，这是真实行为。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit, fail  # noqa: E402
from _extras_scan import ExtrasScan  # noqa: E402

SCHEMA = 'weflow-mini/v1'
TITLE_RE = re.compile(r'<title>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</title>')
DES_RE = re.compile(r'<des>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</des>')
# 微信在部分版本里把卡片标题写成「当前版本不支持展示该内容」这类占位文案
PLACEHOLDER = re.compile(r'当前版本不支持|请升级至最新版本|内容无法显示')


def _text(match) -> str:
    return (match.group(1) or '').strip() if match else ''


def parse_mini(raw) -> dict:
    """一条类型 33 的载荷 → {title, note}。取不到标题时 title 为空串（调用方按"未命名"计）。"""
    body = str(raw or '')
    title = _text(TITLE_RE.search(body))
    note = _text(DES_RE.search(body))
    if title and PLACEHOLDER.search(title):
        title = ''
    return {'title': title[:60], 'note': note[:60]}


def collect(days=None):
    scan = ExtrasScan([33], days=days)
    if scan.error:
        return None, {'error': scan.error}
    rows = []
    for item in scan.rows():
        info = parse_mini(item['payload'])
        rows.append({
            'time': item['time'],
            'title': info['title'],
            'note': info['note'],
            'peer': item['talkerName'],
            'direction': 'out' if item['is_self'] else 'in',
        })
    return rows, scan.meta


def summarise(rows, top) -> dict:
    def rank(items):
        agg = {}
        for r in items:
            key = r['title'] or '（无标题）'
            agg[key] = agg.get(key, 0) + 1
        return [{'title': k, 'count': v}
                for k, v in sorted(agg.items(), key=lambda kv: (-kv[1], kv[0]))[:top]]

    return {
        'count': len(rows),
        'uniqueTitles': len({r['title'] or '（无标题）' for r in rows}),
        'inCount': sum(1 for r in rows if r['direction'] == 'in'),
        'outCount': sum(1 for r in rows if r['direction'] == 'out'),
        'topTitles': rank(rows),
        'topSenders': _rank_peers(rows, top),
        'recent': [
            {**r, 'timeText': time.strftime('%Y-%m-%d %H:%M', time.localtime(r['time']))}
            for r in sorted(rows, key=lambda r: -int(r['time']))[:top]
        ],
    }


def _rank_peers(rows, top):
    agg = {}
    for r in rows:
        agg[r['peer']] = agg.get(r['peer'], 0) + 1
    return [{'peer': k, 'count': v} for k, v in sorted(agg.items(), key=lambda kv: -kv[1])[:top]]


def _print_human(summary) -> None:
    print('小程序分享（共 %d 条，涉及 %d 个不同标题）' % (summary['count'], summary['uniqueTitles']))
    print('  我发的：%d 条；别人发的：%d 条' % (summary['outCount'], summary['inCount']))
    if summary['topTitles']:
        print('\n  最多的小程序：')
        for row in summary['topTitles']:
            print('    %s  %d 次' % (row['title'], row['count']))
    if summary['topSenders']:
        print('\n  发得最多的人/群：')
        for row in summary['topSenders']:
            print('    %s  %d 次' % (row['peer'], row['count']))
    if summary['recent']:
        print('\n  最近：')
        for row in summary['recent']:
            print('    %s  %s  %s' % (row['timeText'], row['title'] or '（无标题）', row['peer']))


def main() -> int:
    parser = argparse.ArgumentParser(description='小程序分享汇总')
    parser.add_argument('--days', type=int, default=0, help='只看最近 N 天（默认全部）')
    parser.add_argument('--top', type=int, default=8, help='榜单与最近记录条数（默认 8）')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()

    try:
        rows, meta = collect(args.days or None)
    except Exception as error:  # noqa: BLE001 - 交给统一信封
        return fail('读取消息分片失败：%s' % error, code='MINI_SCAN_FAILED')
    if rows is None:
        return fail('读不到消息库（先运行 weflow-cli check 看数据源状态）',
                    code='MINI_NO_DATA', detail=meta)

    summary = summarise(rows, max(1, args.top))
    payload = {'schema': SCHEMA, 'days': args.days or None, **meta, **summary}
    if args.json:
        emit(payload)
    else:
        _print_human(summary)
    return 0


if __name__ == '__main__':
    sys.exit(main())
