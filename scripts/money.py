"""转账与红包汇总：谁给过你、你给过谁、一共多少。

补的是**内容类型的广度**（2026-12-09 调研：本仓命令面最全，但"可导出的内容类型"比 GUI 类
工具窄，转账/红包一直是缺口）。

数据来源：消息分片里 `local_type >> 32 ∈ {2000, 2001}` 的 AppMsg。
- 金额：`<wcpayinfo><feedesc>￥67.70</feedesc>`（首选）或 `<des>` 里的「67.70元」；
- 方向：**按发送者判定**（sender 是不是自己），不靠 `<des>` 的措辞（措辞随版本变）；
- **红包的金额不在消息体里**（微信只把「发了个红包」写进消息，金额在领取记录里），
  所以红包会落进 `amountUnknown`，如实计数而不是算成 0 混进总额。

用法：
  python scripts/money.py
  python scripts/money.py --days 90 --json
  python scripts/money.py --top 10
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
from _extras_scan import ExtrasScan, own_wxid_base  # noqa: E402

SCHEMA = 'weflow-money/v1'

FEEDESC_RE = re.compile(r'<feedesc>\s*(?:<!\[CDATA\[)?\s*[￥¥]?\s*([0-9]+(?:\.[0-9]{1,2})?)\s*(?:\]\]>)?\s*</feedesc>')
DES_AMOUNT_RE = re.compile(r'([0-9]+(?:\.[0-9]{1,2})?)\s*元')
TITLE_RE = re.compile(r'<title>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</title>')
SUB_RE = re.compile(r'<paysubtype>\s*(?:<!\[CDATA\[)?\s*(\d+)\s*(?:\]\]>)?\s*</paysubtype>')
TID_RE = re.compile(r'<transferid>\s*(?:<!\[CDATA\[)?\s*(\d+)\s*(?:\]\]>)?\s*</transferid>')
DES_RE = re.compile(r'<des>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</des>')


def _text(match) -> str:
    return (match.group(1) or '').strip() if match else ''


def parse_transfer(raw, local_type) -> dict:
    """一条 2000/2001 消息 → {kind, amount, note}。

    **解析不出来就明说**（`amount=None`），不拿 0 冒充金额——实测红包与一批
    「请升级到最新版本收钱」的占位消息里根本没有钱。
    """
    kind = '红包' if (int(local_type or 0) >> 32) == 2001 else '转账'
    body = str(raw or '')
    amount = None
    match = FEEDESC_RE.search(body)
    if match:
        amount = round(float(match.group(1)), 2)
    else:
        match = DES_AMOUNT_RE.search(_text(DES_RE.search(body)))
        if match:
            amount = round(float(match.group(1)), 2)
    subtype = SUB_RE.search(body)
    tid = TID_RE.search(body)
    return {
        'kind': kind,
        'amount': amount,
        'note': _text(TITLE_RE.search(body)) or _text(DES_RE.search(body))[:40],
        # **一次转账会在库里出现两条**（实测：同一 transferid，paysubtype 1 与 3）：
        # 1 = 转账本身、3 = 已收款。不按 transferid 去重就会把一笔钱算成收、付各一次。
        'subtype': int(subtype.group(1)) if subtype else None,
        'transferId': tid.group(1) if tid else '',
    }


def collect(days=None):
    """扫 2000/2001 子类型 → 原始行（去重前）。

    扫描基础设施在 `_extras_scan`（与 `extras mini` 共用一份）：打开分片、会话名反查、
    解码正文这些事只该有一个实现。
    """
    scan = ExtrasScan([2000, 2001], days=days)
    if scan.error:
        return None, {'error': scan.error}
    rows = []
    for item in scan.rows():
        # parse_transfer 收的是**原始 local_type**（它自己右移取子类型）；
        # 这里拿到的是已经移过的 kind，拼回去再传，免得两套口径。
        info = parse_transfer(item['payload'], (int(item['kind']) << 32) | 0x31)
        rows.append({
            'time': item['time'],
            'kind': info['kind'],
            'amount': info['amount'],
            'note': info['note'],
            'subtype': info['subtype'],
            'transferId': info['transferId'],
            'direction': 'out' if item['is_self'] else 'in',
            'peer': item['talkerName'],
        })
    rows = _dedupe(rows)
    return rows, scan.meta


def _dedupe(rows: list) -> list:
    """一笔转账只留一条。

    实测同一笔钱在库里有两行：同一 `transferid`，`paysubtype` 分别是 1（转账本身）与 3（已收款）。
    不去重的话「收」和「付」的总额会完全相等——那正是第一版跑出来的样子，一眼假。
    """
    kept = {}
    order = []
    for row in rows:
        tid = row.get('transferId') or ''
        # 没有 transferid 的（红包、老的占位消息）：同一个人 5 分钟内的同类只留一条。
        # 这会把「一口气发三个红包」少算成一条 —— 所以红包的笔数是**下限**，文案里写明。
        key = ('tid', tid) if tid else ('win', row['peer'], row['kind'], row['time'] // 300)
        current = kept.get(key)
        if current is None:
            kept[key] = row
            order.append(key)
            continue
        # 同组里优先留 paysubtype=1（转账本身），它才代表"谁付的钱"
        if row.get('subtype') == 1 and current.get('subtype') != 1:
            kept[key] = row
    return [kept[k] for k in order]


def summarise(rows, top) -> dict:
    def total(items):
        return round(sum(float(r['amount'] or 0) for r in items), 2)

    incoming = [r for r in rows if r['direction'] == 'in']
    outgoing = [r for r in rows if r['direction'] == 'out']
    unknown = [r for r in rows if r['amount'] is None]

    def by_peer(items):
        """只对**有金额**的条目排名：红包参与金额排名只会得到一排 ￥0.00，那是噪声。"""
        agg = {}
        for r in items:
            if r['amount'] is None:
                continue
            slot = agg.setdefault(r['peer'], {'peer': r['peer'], 'count': 0, 'amount': 0.0})
            slot['count'] += 1
            slot['amount'] = round(slot['amount'] + float(r['amount']), 2)
        return sorted(agg.values(), key=lambda x: (-x['amount'], -x['count']))[:top]

    def unknown_peers(items):
        agg = {}
        for r in items:
            agg[r['peer']] = agg.get(r['peer'], 0) + 1
        return sorted(agg.items(), key=lambda kv: -kv[1])[:top]

    return {
        'count': len(rows),
        'transfers': sum(1 for r in rows if r['kind'] == '转账'),
        'redPacks': sum(1 for r in rows if r['kind'] == '红包'),
        'inCount': len(incoming),
        'outCount': len(outgoing),
        'inAmount': total(incoming),
        'outAmount': total(outgoing),
        # 解析不出金额的单独计数：不许把它算成 0 混进总额
        'amountUnknown': len(unknown),
        'inUnknown': sum(1 for r in incoming if r['amount'] is None),
        'outUnknown': sum(1 for r in outgoing if r['amount'] is None),
        'topIn': by_peer(incoming),
        'topOut': by_peer(outgoing),
        'unknownByPeer': [{'peer': k, 'count': v} for k, v in unknown_peers(unknown)],
        'recent': [
            {**r, 'timeText': time.strftime('%Y-%m-%d %H:%M', time.localtime(r['time']))}
            for r in sorted(rows, key=lambda r: -int(r['time']))[:top]
        ],
    }


def _print_human(summary) -> None:
    print('转账与红包（共 %d 条：转账 %d / 红包 %d）' % (
        summary['count'], summary['transfers'], summary['redPacks']))
    def line(label, count, amount, unknown):
        tail = '，其中 %d 笔金额未知' % unknown if unknown else ''
        print('  %s：%d 笔 ￥%.2f%s' % (label, count, amount, tail))

    line('收', summary['inCount'], summary['inAmount'], summary.get('inUnknown', 0))
    line('付', summary['outCount'], summary['outAmount'], summary.get('outUnknown', 0))
    if summary['amountUnknown']:
        print('  另有 %d 条没有金额（红包的金额不在消息体里，微信只记「发了个红包」），未计入合计'
              % summary['amountUnknown'])
        for row in summary['unknownByPeer']:
            print('    %s：%d 笔（金额未知）' % (row['peer'], row['count']))
    for label, key in (('最大来源', 'topIn'), ('最大去向', 'topOut')):
        if not summary[key]:
            continue
        print('\n  %s：' % label)
        for row in summary[key]:
            print('    %s  ￥%.2f（%d 笔）' % (row['peer'], row['amount'], row['count']))
    if summary['recent']:
        print('\n  最近：')
        for row in summary['recent']:
            amount = '￥%.2f' % row['amount'] if row['amount'] is not None else '金额未知'
            print('    %s  收/付：%s  %s  %s' % (
                row['timeText'], '收' if row['direction'] == 'in' else '付', amount, row['peer']))


def main() -> int:
    parser = argparse.ArgumentParser(description='转账与红包汇总')
    parser.add_argument('--days', type=int, default=0, help='只看最近 N 天（默认全部）')
    parser.add_argument('--top', type=int, default=5, help='榜单与最近记录的条数（默认 5）')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()

    try:
        rows, meta = collect(args.days or None)
    except Exception as error:  # noqa: BLE001 - 交给统一信封
        return fail('读取消息分片失败：%s' % error, code='MONEY_SCAN_FAILED')
    if rows is None:
        return fail('读不到消息库（先运行 weflow-cli check 看数据源状态）',
                    code='MONEY_NO_DATA', detail=meta)

    summary = summarise(rows, max(1, args.top))
    payload = {'schema': SCHEMA, 'days': args.days or None, **meta, **summary}
    if args.json:
        # emit() 自己会 json.dumps：传字符串会变成**双重编码**（实测下游解析出来是字符串）
        emit(payload)
    else:
        _print_human(summary)
    return 0


if __name__ == '__main__':
    sys.exit(main())
