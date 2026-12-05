#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""微信支付账单 → 消费报告（离线、只读、不联网）。

账单从哪来：微信 → 我 → 服务 → 钱包 → 账单 → 下载账单 → **用于个人对账** → 选时间范围 →
在微信里收到「微信支付账单流水文件」→ 保存/转发到电脑。得到的是 `.xlsx`（或 `.csv`）。

这个脚本只做一件事：把若干份账单合成一份可读报告 —— 总览、按月趋势、类别构成、
商户排行、订阅/周期性扣费、以及按"人生阶段"分段对比（比如本科 vs 研究生）。

设计上借了这几个同类项目的做法（都是同一套微信账单格式，踩过的坑也相同）：
  · **表头在第 18 行上下**，前面是昵称/区间/笔数汇总 —— 按 `交易时间` 这一行定位，
    不硬编码行号（支付宝那份是 24 行，微信是 16~18 行，硬编码迟早错）；
  · **收/支 三态**：支出 / 收入 / `/`（中性：零钱提现、充值、理财通存取）——
    中性交易既不是消费也不是收入，混进来会把总额全部算错；
  · **退款是"收入"的形态，但不是收入**：`交易类型` 带 `-退款`、状态 `已全额退款`，
    要单独计入"退款"，从消费里扣掉，而不是并进收入；
  · **多份账单会重叠**（同一个月区间导出两次），按 `交易单号` 去重；
  · **商户名要归一化**：`华南理工大学` 下面有上百个食堂窗口，`京东`/`京东商城平台商户`
    是同一家 —— 不归一化则"TOP 商户"全是窗口编号；
  · 类别靠**关键词映射**，不是模型分类：可复现、可审计、用户能改（`--map`）。

隐私：账单里的商户名、金额、交易单号都是敏感数据。报告只写到本地路径（默认
`output/`，已被 .gitignore 忽略），**不打印交易单号/商户单号**，不联网。

用法：
    python scripts/pay_bill.py report                     # output/pay-bills → output/pay-report.md
    python scripts/pay_bill.py report --bills D:/bills --out D:/r.md
    python scripts/pay_bill.py report --stage 本科:2020-09-01..2024-06-30 \
                                      --stage 研究生:2024-09-01..
    python scripts/pay_bill.py report --month 2026-11     # 附一个月的逐日明细
"""
from __future__ import annotations

import argparse
import glob
import io
import json
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime

# ---------------------------------------------------------------- 类别映射

# 顺序有意义：先匹配到的赢。左边是类别，右边是关键词（商户名 / 商品名 / 交易类型里出现即算）。
# 想改分类直接改这里，或 --map 指向自己的 JSON（{类别: [关键词, ...]}），后者完全覆盖前者。
CATEGORY_RULES: list[tuple[str, tuple[str, ...]]] = [
    ('校内餐饮', ('大学食堂', '合作食堂', '玫瑰园', '风味小吃', '饭堂', '食堂', '华工大', '福大牢煌',
                  '西区食堂', '南区食堂', '北区食堂', '教工餐厅', 'D5食堂', 'D1食堂', 'D2食堂')),
    ('校内一卡通', ('一卡通', '校园卡', '福州大学-消费', '华南理工-消费')),
    ('学费与住宿', ('学费', '住宿费', '公寓费', '学杂费')),
    ('水电洗浴', ('洗浴', '热水', '能源发展', '水费', '电费', '燃气')),
    ('外卖', ('饿了么', '美团外卖', '美团平台', '外卖')),
    ('餐饮', ('肯德基', '麦当劳', '汉堡', '咖啡', '奶茶', '茶饮', '瑞幸', '星巴克', '蜜雪', '喜茶',
              '餐馆', '餐厅', '饭店', '小吃', '烧烤', '火锅', '米粉', '面馆', '早餐', '食堂',
              '料理', '萨莉亚', '鱼庄', '串串', '炖品', '粉店', '面店', '茶餐厅', '酒楼')),
    ('超市日用', ('超市', '便利店', '生活超市', '百货', '7-ELEVEN', '全家', '罗森', '美宜佳',
                  '西亚兴安', '闽辉', '利家', '必见福', '小鱼生活', '水果', '生鲜', '菜场', '市场',
                  '博学')),
    ('网购', ('京东商城', '京东', '拼多多', '淘宝', '天猫', '得物', '唯品会', '苏宁', '闲鱼',
              '抖音商城', '小程序商城', '商城')),
    ('游戏', ('Valve', 'Steam', '网易游戏', '米哈游', '游戏', '王者荣耀', '点券', '金铲铲',
              '小黑盒', 'H币', '腾讯天游', 'Game Century', 'HAPPYDAY', '钻石', '礼包',
              '手游', '飞车', '点卡', '充值')),
    ('数字阅读', ('起点中文网', '起点读书', 'QQ阅读', '微信读书', '掌阅', '番茄小说', '中文网')),
    ('影音会员', ('腾讯视频', '爱奇艺', '优酷', '哔哩哔哩', 'B站', '网易云音乐', 'QQ音乐',
                  'Apple Music', '会员')),
    ('AI与工具', ('深度求索', 'DeepSeek', 'OpenCode', 'OpenAI', 'Anthropic', 'Claude', 'ChatGPT',
                  'API服务', 'Github', 'JetBrains', 'Copilot', 'Notion', 'iCloud')),
    ('交通出行', ('中铁网络', '12306', '铁路', '滴滴', '高德', '打车', 'T3出行', '曹操', '地铁',
                  '公交', '航空', '机票', '携程', '同程', '飞猪', '哈啰', '青桔', '骑行', '单车',
                  '自行车', '加油站', '停车', '智行', '先骑后付', '车费', '代扣')),
    ('通信网络', ('联通', '移动', '电信', '宽带', '话费')),
    ('医疗健康', ('口腔', '门诊', '医院', '药房', '大药房', '诊所', '体检', '卫生服务', '牙科')),
    ('个人护理', ('发型', '理发', '美发', '美容', '洗浴中心', '足浴', '按摩')),
    ('快递物流', ('快递', '货运', '顺丰', '菜鸟', '物流', '邮政')),
    ('税费社保', ('税务局', '社保', '医保缴费', '缴税', '城乡居民社会')),
    ('学习与考试', ('学费', '考试', '报名', '课程', '培训', '书店', '博库', '当当', '知网',
                    '论文', '打印', '复印', '教材')),
    ('住宿房租', ('房租', '物业', '住宿', '酒店', '民宿', '宾馆')),
    ('娱乐休闲', ('电影', '影城', '淘票票', 'KTV', '酒吧', '景区', '门票', '演出', '剧本杀',
                  '桌游', '健身', '球馆')),
    ('人情往来', ('微信红包', '群收款', '发给', '转账', '收款')),
]

# 转账/红包这类"钱换手"，不是消费；单独归到「转出」而不是消费类目
# 支付宝那一侧：`交易分类` 是它自己给的类目，直接映射到本项目的类目名
ALIPAY_CATEGORY_MAP = {
    '餐饮美食': '餐饮',
    '交通出行': '交通出行',
    '服饰装扮': '网购',
    '日用百货': '超市日用',
    '数码电器': '网购',
    '文化休闲': '娱乐休闲',
    '医疗健康': '医疗健康',
    '住房物业': '住宿房租',
    '教育培训': '学习与考试',
    '酒店旅游': '交通出行',
    '运动户外': '娱乐休闲',
    '美容美发': '个人护理',
    '充值缴费': '通信网络',
    '商业服务': '其他',
    '转账红包': '人情往来',
    '亲友代付': '人情往来',
    '账户存取': '中性',
    '投资理财': '中性',
    '信用借还': '中性',
    '保险': '税费社保',
    '其他': '其他',
}

# 支付宝里"钱没过手"的类目（充值/提现/余额宝/还款）
ALIPAY_NEUTRAL_CATEGORIES = ('账户存取', '投资理财', '信用借还')

TRANSFER_TYPES = ('转账', '微信红包', '微信红包（单发）', '微信红包（群红包）', '群收款',
                  '二维码收款', '零钱提现', '零钱充值')

# 中性交易：既不是消费也不是收入（充值/提现/理财通/信用卡还款）
NEUTRAL_TYPES = ('零钱提现', '零钱充值', '理财通', '信用卡还款', '零钱通',
                 '账户存取', '投资理财', '信用借还')

HEADER_TAG = '交易时间'
COL_TIME = '交易时间'
COL_TYPE = '交易类型'
COL_PARTY = '交易对方'
COL_GOODS = '商品'
COL_DIR = '收/支'
COL_AMOUNT = '金额(元)'
COL_PAY = '支付方式'
COL_STATUS = '当前状态'
COL_TRADE_NO = '交易单号'


def parse_amount(text) -> float | None:
    if text is None:
        return None
    s = str(text).replace(',', '').replace('¥', '').replace('￥', '').strip()
    # 退款会把差额写在金额里：`12.00(已退款3.00)` 这种，取主金额
    m = re.match(r'^-?\d+(?:\.\d+)?', s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except ValueError:
        return None


def parse_time(text) -> datetime | None:
    s = str(text or '').strip()
    for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M', '%Y/%m/%d %H:%M:%S', '%Y-%m-%d'):
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    return None


def _read_wechat_bill(path: str) -> list[dict]:
    """读一份微信账单。表头按 `交易时间` 定位；不猜行号。"""
    rows: list[dict] = []
    if path.lower().endswith(('.xlsx', '.xlsm')):
        import openpyxl
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        try:
            ws = wb[wb.sheetnames[0]]
            raw = list(ws.iter_rows(values_only=True))
        finally:
            wb.close()
    else:
        return rows   # csv 走 WeChat 的 "csv 版" 时再补；xlsx 是官方推荐的那一档
    header_at = None
    for i, row in enumerate(raw):
        if row and str(row[0]).strip() == HEADER_TAG:
            header_at = i
            break
    if header_at is None:
        return rows
    header = [str(c).strip() if c is not None else '' for c in raw[header_at]]
    for row in raw[header_at + 1:]:
        if not row or row[0] in (None, ''):
            continue
        item = dict(zip(header, row))
        t = parse_time(item.get(COL_TIME))
        amt = parse_amount(item.get(COL_AMOUNT))
        if t is None or amt is None:
            continue
        rows.append({
            'time': t,
            'type': str(item.get(COL_TYPE) or '').strip(),
            'party': str(item.get(COL_PARTY) or '').strip(),
            'goods': str(item.get(COL_GOODS) or '').strip(),
            'dir': str(item.get(COL_DIR) or '').strip(),
            'amount': amt,
            'pay': str(item.get(COL_PAY) or '').strip(),
            'status': str(item.get(COL_STATUS) or '').strip(),
            'tradeNo': str(item.get(COL_TRADE_NO) or '').strip(),
            'file': os.path.basename(path),
            'source': 'wechat',
        })
    return rows


def _read_text_any(path: str) -> str:
    """支付宝导出常见 GBK；也兼容 UTF-8（带不带 BOM）。"""
    raw = open(path, 'rb').read()
    for enc in ('utf-8-sig', 'gbk', 'utf-8', 'gb18030'):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode('utf-8', 'replace')


def read_alipay_bill(path: str):
    """读一份支付宝交易明细 CSV → (行列表, 账单自带的汇总)。"""
    text = _read_text_any(path)
    lines = text.splitlines()
    header_at = None
    for i, line in enumerate(lines[:60]):
        if line.startswith('交易时间,') or line.startswith('交易时间，'):
            header_at = i
            break
    declared = {}
    for line in lines[:header_at or 30]:
        m = re.search(r'共(\d+)笔记录', line)
        if m:
            declared['rows'] = int(m.group(1))
        m = re.match(r'\s*(收入|支出|不计收支)：\s*(\d+)笔\s*([\d.]+)元', line)
        if m:
            declared[m.group(1)] = (int(m.group(2)), float(m.group(3)))
    if header_at is None:
        return [], declared
    header = [c.strip() for c in lines[header_at].rstrip(',').split(',')]
    rows = []
    for line in lines[header_at + 1:]:
        if not line.strip() or line.startswith('---'):
            continue
        # 备注里可能有逗号，用 split 后多余的合并回最后一列
        parts = line.split(',')
        if len(parts) < len(header) - 1:
            continue
        if len(parts) > len(header):
            head = parts[:len(header) - 1]
            tail = ','.join(parts[len(header) - 1:])
            parts = head + [tail]
        item = dict(zip(header, parts))
        t = parse_time(item.get('交易时间'))
        amt = parse_amount(item.get('金额'))
        if t is None or amt is None:
            continue
        direction = (item.get('收/支') or '').strip()
        dir_norm = {'支出': '支出', '收入': '收入', '不计收支': '/', '': '/'}.get(direction, '/')
        rows.append({
            'time': t,
            'type': (item.get('交易分类') or '').strip(),
            'party': (item.get('交易对方') or '').strip(),
            'goods': (item.get('商品说明') or '').strip(),
            'dir': dir_norm,
            'amount': amt,
            'pay': (item.get('收/付款方式') or '').strip(),
            'status': (item.get('交易状态') or '').strip(),
            'tradeNo': (item.get('交易订单号') or '').strip(),
            'file': os.path.basename(path),
            'source': 'alipay',
        })
    return rows, declared


def read_bill(path: str):
    """按后缀分发：.xlsx 走微信，.csv 走支付宝。"""
    if path.lower().endswith(('.csv', '.txt')):
        return read_alipay_bill(path)[0]
    return _read_wechat_bill(path)


def read_bill_range(path: str):
    """读一份账单**自己声明**的覆盖区间（第 2~3 行的 `起始时间：[…] 终止时间：[…]`）。

    为什么要单独读它：光看"哪些月份有行"分不清两件事 ——
      · 这个月**没有任何账单覆盖**（真的缺数据）；
      · 这个月**被覆盖了，但一笔都没有**（零交易，是事实不是缺陷）。
    本机 8 份账单的文件名与这里的区间都把 2019-12-04 → 2026-12-04 铺满了，
    2020-05/06 属于后者；我第一版把它们写成了"账单没导出"，那是推断。
    """
    if path.lower().endswith(('.csv', '.txt')):
        blob = _read_text_any(path)[:4000]
        m = re.search(r'起始时间：\[(\d{4}-\d{2}-\d{2})[^\]]*\]\s*终止时间：\[(\d{4}-\d{2}-\d{2})', blob)
        if m:
            try:
                return (datetime.strptime(m.group(1), '%Y-%m-%d'),
                        datetime.strptime(m.group(2), '%Y-%m-%d'))
            except ValueError:
                return None
        return None
    text = []
    try:
        if path.lower().endswith(('.xlsx', '.xlsm')):
            import openpyxl
            wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
            try:
                ws = wb[wb.sheetnames[0]]
                for i, row in enumerate(ws.iter_rows(values_only=True)):
                    if i > 16:
                        break
                    if row and row[0]:
                        text.append(str(row[0]))
            finally:
                wb.close()
        else:
            with io.open(path, encoding='utf-8', errors='replace') as fh:
                text = [next(fh) for _ in range(16)]
    except Exception:
        return None
    blob = ' '.join(text)
    m = re.search(r'起始时间：\[(\d{4}-\d{2}-\d{2})[^\]]*\]\s*终止时间：\[(\d{4}-\d{2}-\d{2})',
                  blob)
    if not m:
        return None
    try:
        return (datetime.strptime(m.group(1), '%Y-%m-%d'),
                datetime.strptime(m.group(2), '%Y-%m-%d'))
    except ValueError:
        return None


def load_bills(paths: list[str]) -> tuple[list[dict], dict]:
    all_rows: list[dict] = []
    per_file = []
    for p in paths:
        rows = read_bill(p)
        per_file.append({'file': os.path.basename(p), 'rows': len(rows),
                         'source': 'alipay' if p.lower().endswith(('.csv', '.txt')) else 'wechat'})
        all_rows.extend(rows)
    # 去重：同一 `交易单号` 只留一条（多份账单可能覆盖同一区间）
    seen = set()
    deduped = []
    dup = 0
    for r in all_rows:
        key = r['tradeNo'] or (r['time'].isoformat(), r['party'], r['amount'], r['dir'])
        if key in seen:
            dup += 1
            continue
        seen.add(key)
        deduped.append(r)
    deduped.sort(key=lambda r: r['time'])
    ranges = []
    for p in paths:
        rng = read_bill_range(p)
        if rng:
            ranges.append({'file': os.path.basename(p), 'start': rng[0], 'end': rng[1]})
    return deduped, {'perFile': per_file, 'rawRows': len(all_rows), 'duplicates': dup,
                     'ranges': ranges}


CITY_TRAVEL_HINTS = ('中铁网络', '12306', '铁路', '航空', '机票', '携程', '同程', '飞猪',
                     '智行', '空港', '高铁', '东航', '南航', '国航')


def is_city_travel(row: dict) -> bool:
    """这笔算不算"城际交通"（家庭↔学校往返、跨城）。

    单独识别它是因为对标口径：麦可思那份 1,744 元明确**扣除了学费与家校往返交通**，
    要比就得能把这块摘出来。
    """
    if classify(row, CATEGORY_RULES) != '交通出行':
        return False
    hay = (row.get('party') or '') + (row.get('goods') or '')
    return any(k in hay for k in CITY_TRAVEL_HINTS)


def classify(row: dict, rules) -> str:
    """一行 → 类别。转出类先判（避免"转账给某饭店"被算成餐饮消费）。"""
    t = row['type']
    status = row['status']
    # 退款只认**非支出方向**的入账：
    #   · 微信：类型带「-退款」/「微信红包-退款」，方向是收入；
    #   · 支付宝：状态「退款成功」，方向是「不计收支」（本机 6 份账单实测 2/2 行如此）。
    # 支出方向、状态「已退款¥9.04」的那种是**原单**（钱先付出去、后来退了一部分），
    # 必须留在支出里；否则会在「支出」和「退款」两侧各减一次，净支出被多减一倍
    # （本机实测差 4,590.96 元）。
    if row['dir'] != '支出' and ('退款' in t or '退款' in status):
        return '退款'
    if t in NEUTRAL_TYPES or row['dir'] == '/':
        return '中性'
    if t in TRANSFER_TYPES or '红包' in t:
        return '人情往来'
    # 校内商户先按**金额**分档：商品名往往只有"XX大学-消费"，区分不了学费还是饭钱
    # （本机实测：≥800 的那几笔都是学费/住宿）。放在关键词之前，否则那句通用商品名
    # 会先把学费也归进「校内一卡通」。
    if row['party'] in ('福州大学', '华南理工大学') and row['amount'] >= 800:
        return '学费与住宿'
    if row.get('source') == 'alipay':
        cat = ALIPAY_CATEGORY_MAP.get(t)
        if cat == '中性':
            return '中性'
        if cat:
            return cat
    hay = ' '.join((row['party'], row['goods'], t))
    for name, keys in rules:
        if any(k.lower() in hay.lower() for k in keys):
            return name
    if row['party'] in ('福州大学', '华南理工大学'):
        return '校内一卡通'
    return '其他'


def normalize_party(name: str) -> str:
    """商户名归一化：去掉窗口编号/括号后缀/手机号，合并明显同店。"""
    s = re.sub(r'[（(][^）)]*[）)]', '', name)      # 括号内容（门店、手机号、卡号）
    s = re.sub(r'\d{2,}', '', s)                   # 纯数字（窗口号）
    s = re.sub(r'\s+', '', s).strip(' -—·')
    aliases = {
        '华南理工大学': '华南理工大学（校内）',
        '福州大学': '福州大学（校内）',
        '京东商城平台商户': '京东',
        '美团平台商户': '美团',
        '拼多多平台商户': '拼多多',
    }
    return aliases.get(s, s or '(空)')


def build_report(rows: list[dict], meta: dict, stages: list[tuple[str, datetime | None, datetime | None]],
                 month: str | None) -> str:
    lines: list[str] = []
    add = lines.append

    spend = [r for r in rows if classify(r, CATEGORY_RULES) not in ('退款', '中性')
             and r['dir'] == '支出']
    income = [r for r in rows if r['dir'] == '收入' and '退款' not in r['type']
              and classify(r, CATEGORY_RULES) != '退款']
    refund = [r for r in rows if classify(r, CATEGORY_RULES) == '退款']
    neutral = [r for r in rows if classify(r, CATEGORY_RULES) == '中性']

    total_spend = sum(r['amount'] for r in spend)
    total_income = sum(r['amount'] for r in income)
    total_refund = sum(r['amount'] for r in refund)
    first = min(r['time'] for r in rows)
    last = max(r['time'] for r in rows)
    days = (last.date() - first.date()).days + 1

    add('# 微信支付消费报告')
    add('')
    add('> 数据：%d 份账单、%d 条记录（去重 %d 条），覆盖 **%s ~ %s**（%d 天）。'
        % (len(meta['perFile']), meta['rawRows'], meta['duplicates'],
           first.strftime('%Y-%m-%d'), last.strftime('%Y-%m-%d'), days))
    add('> 口径：`支出`＝所有支出方向的交易（含后来部分退款的原始消费）；`退款` 只取'
        '**收入方向**的退款入账，单独统计、并从净支出里扣；中性（提现/充值）不计入。')
    add('')
    uncovered, zero = _coverage(rows, meta)
    if uncovered:
        add('> **注意：账单覆盖有缺口** —— %s 没有任何一份账单覆盖，这段时间的数据是缺的，'
            '不是"没花钱"。' % '、'.join(uncovered))
        add('')
    if zero:
        add('> **零交易月** —— %s 有账单覆盖，但那几个月一笔交易都没有（是事实，不是数据缺陷）。'
            % '、'.join(zero))
        add('')

    # ---------- 总览
    add('## 一、总览')
    add('')
    add('| 指标 | 值 |')
    add('| --- | --- |')
    add('| 总支出 | **%.2f 元** |' % total_spend)
    add('| 总笔数（支出） | %d 笔 |' % len(spend))
    add('| 日均支出 | %.2f 元 |' % (total_spend / days if days else 0))
    add('| 月均支出 | %.2f 元 |' % (total_spend / (days / 30.44) if days else 0))
    add('| 单笔中位数 | %.2f 元 |' % _median([r['amount'] for r in spend]))
    add('| 单笔最大 | %.2f 元 |' % (max((r['amount'] for r in spend), default=0)))
    add('| 总收入（不含退款） | %.2f 元 |' % total_income)
    add('| 退款 | %.2f 元（%d 笔） |' % (total_refund - 0, len(refund)))
    add('| 净支出（支出 − 退款） | **%.2f 元** |' % (total_spend - total_refund))
    add('| 中性交易（提现/充值） | %d 笔，%.2f 元 |'
        % (len(neutral), sum(r['amount'] for r in neutral)))
    add('')

    # ---------- 阶段
    if stages:
        add('## 二、按阶段对比')
        add('')
        add('| 阶段 | 区间 | 有记录月/总月 | 天数 | 支出 | 月均 | 日均 | 笔数 | 单笔均 |')
        add('| --- | --- | --- | --- | --- | --- | --- | --- | --- |')
        for name, s, e in stages:
            sub = [r for r in spend
                   if (s is None or r['time'] >= s) and (e is None or r['time'] <= e)]
            if not sub:
                add('| %s | （账单里没有这一段） | - | - | - | - | - | - |' % name)
                continue
            ss = s or min(r['time'] for r in sub)
            ee = e or max(r['time'] for r in sub)
            d = max(1, (ee.date() - ss.date()).days + 1)
            tot = sum(r['amount'] for r in sub)
            # 有记录的月份数：缺口月份不能拿来当分母（否则 2024 缺半年会把"研究生月均"稀释掉）
            covered = len({r['time'].strftime('%Y-%m') for r in sub})
            add('| %s | %s ~ %s | %d / %d | %d | %.2f | %.2f | %.2f | %d | %.2f |'
                % (name, ss.strftime('%Y-%m'), ee.strftime('%Y-%m'), covered,
                   _months_between(ss, ee), d, tot, tot / covered if covered else 0,
                   tot / d, len(sub), tot / len(sub)))
        add('')

        # 每个阶段的钱花在哪：只列前 5 类，用来比较"同样一个人、不同身份"的结构差异
        add('各阶段前 5 类：')
        add('')
        for name, s, e in stages:
            sub = [r for r in spend
                   if (s is None or r['time'] >= s) and (e is None or r['time'] <= e)]
            if not sub:
                continue
            agg = defaultdict(float)
            tot = sum(r['amount'] for r in sub) or 1
            for r in sub:
                agg[classify(r, CATEGORY_RULES)] += r['amount']
            top = sorted(agg.items(), key=lambda kv: -kv[1])[:5]
            add('- **%s**：%s' % (name, '、'.join('%s %.0f 元（%.0f%%）'
                                                % (k, v, v / tot * 100) for k, v in top)))
        add('')

    # ---------- 按年
    add('## 三、按年')
    add('')
    by_year = defaultdict(float)
    cnt_year = Counter()
    for r in spend:
        by_year[r['time'].year] += r['amount']
        cnt_year[r['time'].year] += 1
    add('| 年 | 支出 | 笔数 | 单笔均 |')
    add('| --- | --- | --- | --- |')
    for y in sorted(by_year):
        add('| %d | %.2f | %d | %.2f |' % (y, by_year[y], cnt_year[y], by_year[y] / cnt_year[y]))
    add('')

    # ---------- 按月
    add('## 四、按月')
    add('')
    by_month = defaultdict(float)
    cnt_month = Counter()
    for r in spend:
        k = r['time'].strftime('%Y-%m')
        by_month[k] += r['amount']
        cnt_month[k] += 1
    peak = max(by_month.values()) if by_month else 1
    add('| 月份 | 支出 | 笔数 | 相对峰值 |')
    add('| --- | --- | --- | --- |')
    for k in sorted(by_month):
        bar = '█' * max(1, int(round(by_month[k] / peak * 20)))
        add('| %s | %.2f | %d | %s |' % (k, by_month[k], cnt_month[k], bar))
    add('')

    # ---------- 类别
    add('## 五、钱花在哪（类别）')
    add('')
    by_cat = defaultdict(float)
    cnt_cat = Counter()
    for r in spend:
        c = classify(r, CATEGORY_RULES)
        by_cat[c] += r['amount']
        cnt_cat[c] += 1
    add('| 类别 | 金额 | 占比 | 笔数 | 单笔均 |')
    add('| --- | --- | --- | --- | --- |')
    for c, v in sorted(by_cat.items(), key=lambda kv: -kv[1]):
        add('| %s | %.2f | %.1f%% | %d | %.2f |'
            % (c, v, v / total_spend * 100 if total_spend else 0, cnt_cat[c], v / cnt_cat[c]))
    add('')

    # 「其他」占比高就说明规则没覆盖住，必须把里面的大额摊开，否则读者只能猜
    others = [r for r in spend if classify(r, CATEGORY_RULES) == '其他']
    if others:
        om = defaultdict(float)
        oc = Counter()
        for r in others:
            om[normalize_party(r['party'])] += r['amount']
            oc[normalize_party(r['party'])] += 1
        add('**「其他」里剩下的大额**（规则没覆盖住的，按商户列前 10，便于补关键词）：')
        add('')
        add('| 商户 | 金额 | 笔数 |')
        add('| --- | --- | --- |')
        for p, v in sorted(om.items(), key=lambda kv: -kv[1])[:10]:
            add('| %s | %.2f | %d |' % (p, v, oc[p]))
        add('')

    # ---------- 人情往来的严格拆分
    hagg, hdetail = human_split(rows)
    if hagg:
        add('### 人情往来：按证据拆开')
        add('')
        add('“人情往来”是个**兜底类目**（转账/红包/群收款/个人码扫码），不等于都是礼尚往来。'
            '下面按账单里能查到的证据分级，判据写在最后一行：')
        add('')
        add('| 子桶 | 笔数 | 金额 | 笔均 | 判据 |')
        add('| --- | --- | --- | --- | --- |')
        rule = {'gift': '类型是红包，或备注含「赠与/随礼/份子」',
                'daishou': '备注含「班费/资料费/书费/团费/AA/分摊/代买/预收」',
                'loan': '本人确认的借款对象，或同对象、金额±5%、±90 天内有反向进账',
                'big': '转账/转账到银行卡 ≥500，且无上面三条证据',
                'small': '扫二维码付款 <100（笔均十几元，多为买东西/零钱代付）',
                'shared': '本人确认的群体收款（宿舍分摊，只算 1/4）',
                'rest': '100–500 的个人码扫码、无备注转账、群收款'}
        for k in ('gift', 'daishou', 'loan', 'shared', 'big', 'small', 'rest'):
            v = hagg.get(k)
            if not v:
                continue
            add('| %s | %d | %.2f | %.2f | %s |'
                % (HUMAN_LABELS[k], v['n'], v['amount'], v['amount'] / v['n'], rule[k]))
        add('')
        add('由此得到两种口径下的生活费（月均，元）：')
        add('')
        add('| 阶段 | 宽：含全部人情 | **严（默认）：剔借款、代收、他人分摊** |')
        add('| --- | --- | --- |')
        h_all = {k: v['amount'] for k, v in hagg.items()}
        for name, s, e in stages:
            sub = [r for r in spend if (s is None or r['time'] >= s) and (e is None or r['time'] <= e)]
            if not sub:
                continue
            cov = len({r['time'].strftime('%Y-%m') for r in sub}) or 1
            tot = sum(r['amount'] for r in sub)
            tu = sum(r['amount'] for r in sub if classify(r, CATEGORY_RULES) == '学费与住宿')
            tr = sum(r['amount'] for r in sub if classify(r, CATEGORY_RULES) == '交通出行')
            base = tot - tu - tr
            hh = [r for r in sub if classify(r, CATEGORY_RULES) == '人情往来']
            inc2 = [r for r in rows if r['dir'] == '收入']
            g = {}
            for r in hh:
                b = human_bucket(r, inc2)
                g[b] = g.get(b, 0.0) + r['amount']
            wide = base / cov
            a_ = (base - g.get('loan', 0) - g.get('daishou', 0)) / cov
            b_ = (base - g.get('loan', 0) - g.get('daishou', 0) - g.get('big', 0)
                  - _shared_in(sub, inc2)) / cov
            add('| %s | %.0f | **%.0f** |' % (name, wide, b_))
        add('')
        add('默认口径取**严**：红包（真人情）保留；借款、明确代收、宿舍分摊里不属于我的部分剔除。'
            '“借款”有两类证据：① 本人确认的借款对象（李鑫/🌛/彪弟/咿呀/闫学昊）；'
            '② 同对象、金额±5%、±90 天内有反向进账。对象级规则优先于类型规则——'
            '借钱也会用红包（实测 🌛 50 笔里 48 笔是红包），只看类型会漏。')
        add('')
        big_list = sorted([] if hagg.get('big') else [], key=lambda r: -r['amount'])[:12]
        if big_list:
            add('**④ 大额转账（≥500，性质待定）逐笔：**')
            add('')
            add('| 日期 | 金额 | 对方 | 备注 |')
            add('| --- | --- | --- | --- |')
            for r in big_list:
                add('| %s | %.2f | %s | %s |' % (r['time'].strftime('%Y-%m-%d'), r['amount'],
                                                 r['party'][:14], (r['goods'] or '')[:30]))
            add('')

    # ---------- TOP 商户（归一化）
    add('## 六、TOP 商户（归一化后）')
    add('')
    by_party = defaultdict(float)
    cnt_party = Counter()
    for r in spend:
        p = normalize_party(r['party'])
        by_party[p] += r['amount']
        cnt_party[p] += 1
    add('| 商户 | 金额 | 笔数 |')
    add('| --- | --- | --- |')
    for p, v in sorted(by_party.items(), key=lambda kv: -kv[1])[:25]:
        add('| %s | %.2f | %d |' % (p, v, cnt_party[p]))
    add('')

    # ---------- 订阅/周期性扣费
    add('## 七、订阅与周期性扣费（同一商户 ≥3 个不同月份都扣过）')
    add('')
    months_by_party = defaultdict(set)
    amt_by_party = defaultdict(list)
    for r in spend:
        p = normalize_party(r['party'])
        months_by_party[p].add(r['time'].strftime('%Y-%m'))
        amt_by_party[p].append(r['amount'])
    subs = [(p, len(months_by_party[p]), sum(amt_by_party[p]), len(amt_by_party[p]))
            for p in months_by_party if len(months_by_party[p]) >= 3]
    subs.sort(key=lambda x: -x[2])
    if subs:
        add('| 商户 | 覆盖月数 | 累计 | 次数 | 平均单次 |')
        add('| --- | --- | --- | --- | --- |')
        for p, m, tot, n in subs[:20]:
            add('| %s | %d | %.2f | %d | %.2f |' % (p, m, tot, n, tot / n))
    else:
        add('（没有覆盖 3 个月以上的重复商户）')
    add('')

    # ---------- 支付方式
    add('## 八、支付方式')
    add('')
    by_pay = defaultdict(float)
    for r in spend:
        by_pay[re.sub(r'\(\d+\)', '', r['pay']) or '(空)'] += r['amount']
    add('| 方式 | 金额 | 占比 |')
    add('| --- | --- | --- |')
    for p, v in sorted(by_pay.items(), key=lambda kv: -kv[1]):
        add('| %s | %.2f | %.1f%% |' % (p, v, v / total_spend * 100 if total_spend else 0))
    add('')

    # ---------- 节奏
    add('## 九、消费节奏')
    add('')
    wk = Counter()
    wk_amt = defaultdict(float)
    hour = Counter()
    for r in spend:
        wk[r['time'].weekday()] += 1
        wk_amt[r['time'].weekday()] += r['amount']
        hour[r['time'].hour] += 1
    names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    add('| 星期 | 笔数 | 金额 |')
    add('| --- | --- | --- |')
    for i in range(7):
        add('| %s | %d | %.2f |' % (names[i], wk[i], wk_amt[i]))
    add('')
    top_hours = hour.most_common(5)
    add('最常下单的时段：' + '、'.join('%d 点（%d 笔）' % (h, c) for h, c in top_hours))
    add('')

    # ---------- 大额
    add('## 十、最大的 20 笔（单笔支出）')
    add('')
    add('| 时间 | 商户 | 金额 | 类别 |')
    add('| --- | --- | --- | --- |')
    for r in sorted(spend, key=lambda r: -r['amount'])[:20]:
        add('| %s | %s | %.2f | %s |'
            % (r['time'].strftime('%Y-%m-%d'), normalize_party(r['party'])[:28],
               r['amount'], classify(r, CATEGORY_RULES)))
    add('')

    # ---------- 单月逐日
    if month:
        add('## 十一、%s 逐日明细' % month)
        add('')
        day_amt = defaultdict(float)
        day_cnt = Counter()
        for r in spend:
            if r['time'].strftime('%Y-%m') == month:
                d = r['time'].strftime('%Y-%m-%d')
                day_amt[d] += r['amount']
                day_cnt[d] += 1
        if not day_amt:
            add('（该月没有支出记录）')
        else:
            add('| 日期 | 支出 | 笔数 |')
            add('| --- | --- | --- |')
            for d in sorted(day_amt):
                add('| %s | %.2f | %d |' % (d, day_amt[d], day_cnt[d]))
        add('')

    # ---------- 数据完整性
    add('## 十二、数据完整性')
    add('')
    add('| 账单文件 | 记录数 |')
    add('| --- | --- |')
    for f in meta['perFile']:
        add('| %s | %d |' % (f['file'], f['rows']))
    add('')
    uncovered, zero = _coverage(rows, meta)
    add('账单声明区间（每份第 2~3 行的「起始时间 / 终止时间」）：')
    add('')
    add('| 账单 | 声明区间 |')
    add('| --- | --- |')
    for r in (meta.get('ranges') or []):
        add('| %s | %s ~ %s |' % (r['file'], r['start'].strftime('%Y-%m-%d'),
                                  r['end'].strftime('%Y-%m-%d')))
    add('')
    add('**没有账单覆盖的月份**：%s' % ('、'.join(uncovered) if uncovered else '无（时间轴是连续铺满的）'))
    add('')
    add('**有账单覆盖、但零交易的月份**：%s' % ('、'.join(zero) if zero else '无'))
    add('')
    add('> 这两者要分开看：前者该去补一份账单，后者是那几个月真的没发生交易。')
    add('')
    return '\n'.join(lines)


def _months_between(a: datetime, b: datetime) -> int:
    return max(1, (b.year - a.year) * 12 + (b.month - a.month) + 1)


def _median(values: list[float]) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    n = len(s)
    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2


def _months_span(a: datetime, b: datetime):
    cur = datetime(a.year, a.month, 1)
    out = []
    while cur <= b:
        out.append(cur.strftime('%Y-%m'))
        cur = datetime(cur.year + (cur.month // 12), (cur.month % 12) + 1, 1)
    return out


def _coverage(rows, meta):
    """返回 (没有账单覆盖的月份, 账单覆盖但零交易的月份)。

    前者是**数据缺口**（该补账单），后者是**事实**（那几个月真没花钱）——两者在报告里
    必须分开写，否则就会把"零交易"说成"没导出"。
    """
    have = {r['time'].strftime('%Y-%m') for r in rows}
    ranges = meta.get('ranges') or []
    if not ranges:
        # 拿不到声明区间时退回旧行为：只报"没有记录的月份"，且不声称是缺口
        months = sorted(have)
        if not months:
            return [], []
        span = _months_span(datetime(int(months[0][:4]), int(months[0][5:7]), 1),
                            datetime(int(months[-1][:4]), int(months[-1][5:7]), 1))
        return [], [m for m in span if m not in have]
    covered = set()
    for r in ranges:
        for m in _months_span(r['start'], r['end']):
            covered.add(m)
    start = min(r['start'] for r in ranges)
    end = max(r['end'] for r in ranges)
    span = _months_span(start, end)
    uncovered = [m for m in span if m not in covered]
    zero = [m for m in span if m in covered and m not in have]
    return uncovered, zero


def parse_stage(spec: str):
    """`名称:起始..结束`（任一端可省略）。日期 `YYYY-MM-DD`，也接受 `YYYY-MM`。"""
    name, _, rng = spec.partition(':')
    if not rng:
        raise ValueError('阶段要写成 名称:起始..结束，例如 本科:2020-09-01..2024-06-30')
    a, _, b = rng.partition('..')

    def one(s):
        s = s.strip()
        if not s:
            return None
        if re.fullmatch(r'\d{4}-\d{2}', s):
            return datetime.strptime(s, '%Y-%m')
        return datetime.strptime(s, '%Y-%m-%d')

    return name.strip(), one(a), one(b)


def main(argv=None):
    p = argparse.ArgumentParser(description='微信支付账单 → 消费报告（离线）')
    sub = p.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('report', help='生成 Markdown 报告')
    r.add_argument('--bills', action='append', default=None,
                   help='账单目录或文件，可重复：微信 .xlsx 与支付宝 .csv 都可，'
                        '默认 output/pay-bills')
    r.add_argument('--out', default=os.path.join('output', 'pay-report.md'), help='输出 Markdown')
    r.add_argument('--json', help='同时把聚合结果写成 JSON（可选）')
    r.add_argument('--stage', action='append', default=[],
                   help='阶段，可重复：本科:2020-09-01..2024-06-30')
    r.add_argument('--month', help='额外附一个月的逐日明细，如 2026-11')
    r.add_argument('--map', help='类别映射 JSON（{类别: [关键词,...]}），给了就覆盖内置规则')
    r.add_argument('--html', help='同时输出一份「报纸」样式的 HTML（huashu · 日报 Daily Paper）')
    args = p.parse_args(argv)

    files = []
    for entry in (args.bills or [os.path.join('output', 'pay-bills')]):
        if os.path.isdir(entry):
            files += sorted(glob.glob(os.path.join(entry, '*.xlsx')))
            files += sorted(glob.glob(os.path.join(entry, '*.csv')))
        elif os.path.isfile(entry):
            files.append(entry)
    files = [f for f in files if not os.path.basename(f).startswith('~$')]
    if not files:
        print('没有找到账单：%s/*.xlsx' % args.bills)
        print('导出路径：微信 → 我 → 服务 → 钱包 → 账单 → 下载账单 → 用于个人对账')
        return 2

    rules = CATEGORY_RULES
    if args.map:
        with io.open(args.map, encoding='utf-8') as fh:
            custom = json.load(fh)
        rules = [(k, tuple(v)) for k, v in custom.items()]

    rows, meta = load_bills(files)
    stages = [parse_stage(s) for s in args.stage]
    text = build_report(rows, meta, stages, args.month)

    out_dir = os.path.dirname(os.path.abspath(args.out))
    os.makedirs(out_dir, exist_ok=True)
    with io.open(args.out, 'w', encoding='utf-8') as fh:
        fh.write(text + '\n')

    if args.json:
        spend = [x for x in rows if x['dir'] == '支出']
        data = {
            'rows': len(rows), 'files': meta['perFile'], 'duplicates': meta['duplicates'],
            'spendTotal': round(sum(x['amount'] for x in spend), 2),
            'spendCount': len(spend),
            'byCategory': _sum_by(rows, lambda x: classify(x, rules)),
            'byMonth': _sum_by(rows, lambda x: x['time'].strftime('%Y-%m')),
        }
        with io.open(args.json, 'w', encoding='utf-8') as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)

    if args.html:
        # 排版单独一个模块：CSS + 四个版，份量远大于聚合，混在一起本文件会难读
        if os.path.dirname(os.path.abspath(__file__)) not in sys.path:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from pay_bill_html import render_html
        html_text = render_html(aggregate_for_html(rows, meta, stages))
        html_dir = os.path.dirname(os.path.abspath(args.html))
        os.makedirs(html_dir, exist_ok=True)
        with io.open(args.html, 'w', encoding='utf-8') as fh:
            fh.write(html_text)
        print('HTML 已生成：%s' % args.html)

    print('报告已生成：%s（%d 条记录）' % (args.out, len(rows)))
    return 0


def _sum_by(rows, keyfn):
    out = defaultdict(float)
    for x in rows:
        if x['dir'] == '支出':
            out[keyfn(x)] += x['amount']
    return {k: round(v, 2) for k, v in sorted(out.items())}

# ---------------------------------------------------------------- HTML 版聚合

# **借款对象名单**（本人 2026-12-04 确认）：这些人的转出全部是借出去的钱，不是消费也不是人情。
# 对象级规则优先于类型规则——因为借钱也会用「红包」的形式（本机实测：🌛 50 笔里 48 笔是红包）。
LOAN_PARTIES = ('李鑫', '🌛', '彪弟', '咿呀', '闫学昊')

# **整笔剔除的借款对象**（本人 2026-12-04 追加）：钱确实是借出去的、且注定不是我的花费，
# 不管有没有回流，全部从"个人生活总花费"里剔掉。
LOAN_EXCLUDE_ALWAYS = ('闫学昊',)

# **群体收款按份额计入**（本人 2026-12-04 定性）：这几个人名下的「扫二维码付款」是多人分摊，
# 我只出这个比例。值与理由写在一起，改的时候只改这里。
SHARED_PAY_PARTIES = {'陈杉源': 0.25}   # 宿舍 4 人，我出 1/4

# **宿舍水电费按 1/4 计**（本人 2026-12-04）：只摊"明显比较多"的那几笔——电费、冷水费。
# 单次 15–20 元的「水控消费/洗浴」是个人洗澡用水，不摊。
UTILITY_SHARE = 0.0   # 本人 2026-12-04：水电算个人花费，不摊（留 0.25 即可恢复）
UTILITY_MIN = 50.0
UTILITY_WORDS = ('电费', '用电', '水费', '冷水', '水电', '空调')
# 注意：华工的空调费/宿舍用电被账单归到「校内一卡通」分类下（`（国）学生宿舍空调费缴费`、
# `国际校区学生宿舍用电缴费`），所以这里按**名称**判定，不能只按分类。
UTILITY_PERSONAL = ('洗浴', '水控', '热水', '洗澡')

# 明确是班级代收的关键词（这类整笔算代收，不按份额）
CLASS_FEE_WORDS = ('书费', '班费', '团费', '资料费')

HUMAN_GIFT_TYPES = ('微信红包', '微信红包（单发）', '微信红包（群红包）')
HUMAN_DAISHOU_WORDS = ('班费', '资料费', '书费', '团费', 'AA', '分摊', '合买', '代买', '代付',
                       '均摊', '凑钱', '预收')
HUMAN_GIFT_WORDS = ('赠与', '随礼', '份子')
HUMAN_LABELS = {
    'gift': '① 礼尚往来（红包/赠与）',
    'daishou': '② 明确代收代付（班费/资料费/AA）',
    'loan': '③ 借款（对象已确认 / 有反向回流）',
    'big': '④ 大额转账（性质待定）',
    'small': '⑤ 个人码小额（多为买东西/代付零钱）',
    'shared': '④ 群体收款（宿舍分摊，只算我这一份）',
    'rest': '⑥ 其余（100–500 扫码、无备注转账、群收款）',
}


def _human_memo(row) -> str:
    return ' '.join(x for x in (row.get('goods') or '', row.get('party') or '') if x)


def _has_reverse(row, income_rows):
    """同对象、金额±5%、时间±90 天内有没有反向进账。借还/AA 的强信号。"""
    for q in income_rows:
        if q['party'] != row['party']:
            continue
        if abs(q['amount'] - row['amount']) > max(1.0, row['amount'] * 0.05):
            continue
        if abs((q['time'] - row['time']).days) > 90:
            continue
        return q
    return None


def is_shared_utility(row) -> bool:
    """这笔是不是"宿舍共摊的水电费"（而不是个人洗澡水）。"""
    if row['dir'] != '支出':
        return False
    hay = (row.get('party') or '') + (row.get('goods') or '')
    if any(k in hay for k in UTILITY_PERSONAL):
        return False
    if not any(k in hay for k in UTILITY_WORDS):
        return False
    return row['amount'] >= UTILITY_MIN


BOOK_WORDS = ('图书', '书店', '教材', '书本', '书费', '资料费', '教材费')


def book_fee_rows(rows):
    """书本费：图书/书店/教材 + 书费/资料费。打印费不算（单列，可另议）。"""
    return [r for r in rows
            if r['dir'] == '支出'
            and classify(r, CATEGORY_RULES) != '退款'
            and any(k in ((r.get('party') or '') + (r.get('goods') or '')) for k in BOOK_WORDS)]


def _party_key(name: str) -> str:
    """同一人的不同显示名归一：「发给🌛」与「🌛」是同一人；借款对象按名单归并。"""
    raw = (name or '').strip()
    if raw.startswith('发给'):
        raw = raw[2:]
    for p in LOAN_PARTIES:
        if p in raw:
            return p
    return raw


def repaid_loans(rows):
    """借出去并且**已经还回来**的钱（跨来源配对，允许一次还款对应 1–3 笔借出）。

    这是"个人生活总花费"里唯一该剔的借款：钱回来过，就不是消费。
    没配上的按损失处理（本人 2026-12-04 决定：李鑫那类没还的算自己花掉）。
    """
    income = [r for r in rows if r['dir'] == '收入']
    out = [r for r in rows
           if r['dir'] == '支出' and classify(r, CATEGORY_RULES) == '人情往来']
    used = set()
    matched = []
    for inc in sorted(income, key=lambda x: x['time']):
        key = _party_key(inc['party'])
        cands = [r for r in out
                 if id(r) not in used and _party_key(r['party']) == key
                 and 0 <= (inc['time'] - r['time']).days <= 60]
        if not cands:
            continue
        target = inc['amount']
        hit = None
        for r in cands:
            if abs(r['amount'] - target) <= 0.01:
                hit = [r]
                break
        if hit is None:
            for i in range(len(cands)):
                for j in range(i + 1, len(cands)):
                    if abs(cands[i]['amount'] + cands[j]['amount'] - target) <= 1.0:
                        hit = [cands[i], cands[j]]
                        break
                if hit:
                    break
        if hit is None:
            for i in range(len(cands)):
                for j in range(i + 1, len(cands)):
                    for k in range(j + 1, len(cands)):
                        s3 = cands[i]['amount'] + cands[j]['amount'] + cands[k]['amount']
                        if abs(s3 - target) <= 1.0:
                            hit = [cands[i], cands[j], cands[k]]
                            break
                    if hit:
                        break
                if hit:
                    break
        if hit:
            for r in hit:
                used.add(id(r))
                matched.append(r)
    return matched


def daishou_rows(rows):
    """明确代收代付的支出行（与书本费按交易单号去重，避免同一笔扣两次）。"""
    income = [r for r in rows if r['dir'] == '收入']
    book_keys = {r['tradeNo'] for r in book_fee_rows(rows)}
    out = []
    for r in rows:
        if r['dir'] != '支出' or classify(r, CATEGORY_RULES) != '人情往来':
            continue
        if human_bucket(r, income) != 'daishou':
            continue
        if r['tradeNo'] in book_keys:
            continue
        out.append(r)
    return out


def human_bucket(row, income_rows):
    """一行「人情往来」按证据落到六个子桶之一。"""
    text = _human_memo(row)
    # 对象级规则优先：这几个人的钱是借的，不管走的是转账还是红包
    if any(p in (row.get('party') or '') for p in LOAN_PARTIES):
        return 'loan'
    # 群体收款：宿舍分摊只算自己那一份
    for name, share in SHARED_PAY_PARTIES.items():
        if name in (row.get('party') or '') and share < 1:
            if any(k in text for k in CLASS_FEE_WORDS):
                return 'daishou'          # 班级费用：整笔不是我的消费
            if row['type'] == '扫二维码付款':
                return 'shared'           # 宿舍分摊：只有 share 那份算我的
            break
    if row['type'] in HUMAN_GIFT_TYPES or any(k in text for k in HUMAN_GIFT_WORDS):
        return 'gift'
    if any(k in text for k in HUMAN_DAISHOU_WORDS):
        return 'daishou'
    if _has_reverse(row, income_rows):
        return 'loan'
    if row['type'] in ('转账', '转账到银行卡') and row['amount'] >= 500:
        return 'big'
    if row['type'] == '扫二维码付款' and row['amount'] < 100:
        return 'small'
    return 'rest'


def shared_excluded(rows):
    """群体收款里**不属于我**的那部分金额（等于总金额 ×(1−share)），口径里要剔掉。"""
    income = [r for r in rows if r['dir'] == '收入']
    total = 0.0
    for r in rows:
        if r['dir'] != '支出':
            continue
        if UTILITY_SHARE > 0 and is_shared_utility(r):
            total += r['amount'] * (1 - UTILITY_SHARE)
            continue
        if classify(r, CATEGORY_RULES) != '人情往来':
            continue
        if human_bucket(r, income) != 'shared':
            continue
        for name, share in SHARED_PAY_PARTIES.items():
            if name in (r.get('party') or ''):
                total += r['amount'] * (1 - share)
                break
    return total


def human_split(rows):
    """返回 (子桶聚合, 逐桶明细)。只统计支出方向的人情往来。"""
    income = [r for r in rows if r['dir'] == '收入']
    human = [r for r in rows if r['dir'] == '支出' and classify(r, CATEGORY_RULES) == '人情往来']
    agg = {}
    detail = {}
    for r in human:
        b = human_bucket(r, income)
        d = agg.setdefault(b, {'n': 0, 'amount': 0.0})
        d['n'] += 1
        d['amount'] += r['amount']
        detail.setdefault(b, []).append(r)
    return agg, detail


def _shared_in(rows_sub, income_rows):
    total = 0.0
    for r in rows_sub:
        if UTILITY_SHARE > 0 and is_shared_utility(r):
            total += r['amount'] * (1 - UTILITY_SHARE)
            continue
        if classify(r, CATEGORY_RULES) != '人情往来':
            continue
        if human_bucket(r, income_rows) != 'shared':
            continue
        for name, share in SHARED_PAY_PARTIES.items():
            if name in (r.get('party') or ''):
                total += r['amount'] * (1 - share)
                break
    return total


def aggregate_for_html(rows, meta, stages) -> dict:
    """报纸版需要的聚合（口径与 Markdown 版一致，只是切法不同）。

    注意两个容易算错的地方，都在这里钉住：
      · 阶段占比的分母必须是**该阶段总支出**，不能是"该阶段前 5 类之和"；
      · 月均的分母是**有记录的月份**，缺口月份不能摊进去。
    """
    import html as _html

    def e(s):
        return _html.escape(str(s))

    # 本文件里没有这两个格式化小工具（它们在排版模块里），这里就地定义
    def _int(v):
        return '{:,.0f}'.format(v)

    def _money2(v):
        return '%.2f' % v if abs(v) < 1000 else '{:,.0f}'.format(v)

    def cls(r):
        return classify(r, CATEGORY_RULES)

    spend = [r for r in rows if r['dir'] == '支出' and cls(r) not in ('退款', '中性')]
    refund = [r for r in rows if cls(r) == '退款']
    first, last = min(r['time'] for r in rows), max(r['time'] for r in rows)
    days = (last.date() - first.date()).days + 1
    total = sum(r['amount'] for r in spend) or 1

    by_month = defaultdict(float)
    cnt_month = Counter()
    for r in spend:
        k = r['time'].strftime('%Y-%m')
        by_month[k] += r['amount']
        cnt_month[k] += 1
    months = sorted(by_month.items())

    # ---- 阶段
    st_list = []
    for name, s, e2 in stages:
        sub = [r for r in spend if (s is None or r['time'] >= s) and (e2 is None or r['time'] <= e2)]
        if not sub:
            st_list.append({'label': name, 'short': re.sub(r'[（(].*?[）)]', '', name),
                            'range': '-', 'covered': 0, 'total': 0, 'count': 0,
                            'monthly': 0.0, 'lifeMonthly': 0.0, 'avg': 0.0, 'max': 0.0})
            continue
        cov = len({r['time'].strftime('%Y-%m') for r in sub})
        tot = sum(r['amount'] for r in sub)
        life = sum(r['amount'] for r in sub if cls(r) not in ('学费与住宿', '人情往来'))
        ss = s or min(r['time'] for r in sub)
        ee = e2 or max(r['time'] for r in sub)
        st_list.append({
            'label': name,
            'short': re.sub(r'[（(].*?[）)]', '', name),
            'range': '%s ~ %s' % (ss.strftime('%Y-%m'), ee.strftime('%Y-%m')),
            'covered': cov, 'total': tot, 'count': len(sub),
            'monthly': tot / cov if cov else 0.0,
            'lifeMonthly': life / cov if cov else 0.0,
            'avg': tot / len(sub) if sub else 0.0,
            'max': max(r['amount'] for r in sub),
        })

    # ---- 阶段 × 类别（分母＝该阶段总支出）
    per_stage = []
    for (name, s, e2) in stages:
        sub = [r for r in spend if (s is None or r['time'] >= s) and (e2 is None or r['time'] <= e2)]
        acc = defaultdict(float)
        for r in sub:
            acc[cls(r)] += r['amount']
        tot = sum(acc.values()) or 1
        per_stage.append((acc, tot))
    cat_names = []
    for acc, _ in per_stage:
        for c, _v in sorted(acc.items(), key=lambda kv: -kv[1])[:5]:
            if c not in cat_names:
                cat_names.append(c)
    rows_html = []
    for cat in cat_names[:8]:
        cells = []
        for acc, tot in per_stage:
            v = acc.get(cat)
            cells.append('<td class="n">%s</td>' % ('%.0f%%' % (v / tot * 100) if v else '—'))
        rows_html.append('<tr><td>%s</td>%s</tr>' % (e(cat), ''.join(cells)))
    stage_cat_rows = ''.join(rows_html)

    # ---- 类别
    cat_agg = defaultdict(float)
    for r in spend:
        cat_agg[cls(r)] += r['amount']
    ranked = sorted(cat_agg.items(), key=lambda kv: -kv[1])
    peak = ranked[0][1] if ranked else 1
    cats = [{'name': c, 'amount': v, 'pct': v / peak * 100} for c, v in ranked[:10]]
    canteen = [r for r in spend if cls(r) == '校内餐饮']

    # ---- 日常开销（剔除学费与人情）
    daily = [r for r in spend if cls(r) not in ('学费与住宿', '人情往来')]
    daily_total = sum(r['amount'] for r in daily)

    # ---- 支付方式
    def norm_pay(text):
        # 支付宝的收/付款方式常是复合值：`账户余额&花呗立减`、`中国银行储蓄卡&支付宝立减`
        # 只取第一个渠道，并去掉"立减/红包/抵价券"这类营销后缀，否则光"支付方式"就能列出几十行
        first = re.split(r'[&＆+]', str(text or ''))[0]
        first = re.sub(r'[（(]\d+[）)]', '', first).strip()
        first = first.replace('账户余额', '余额')
        if not first:
            return '(空)'
        if '花呗' in first:
            return '花呗'
        if '余额宝' in first:
            return '余额宝'
        if '余额' in first:
            return '支付宝余额'
        return first

    pay = defaultdict(float)
    for r in spend:
        pay[norm_pay(r['pay'])] += r['amount']
    pay_top = sorted(pay.items(), key=lambda kv: -kv[1])
    if len(pay_top) > 6:
        rest = sum(v for _k, v in pay_top[5:])
        pay_top = pay_top[:5] + [('其余 %d 种' % (len(pay_top) - 5), rest)]
    pay_rows = ''.join(
        '<tr><td>%s</td><td class="n">%s</td><td class="n">%.0f%%</td></tr>'
        % (e(k), '{:,.0f}'.format(v), v / total * 100) for k, v in pay_top)

    # ---- 节奏
    wk = Counter()
    hour = Counter()
    for r in spend:
        wk[r['time'].weekday()] += 1
        hour[r['time'].hour] += 1
    wk_names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    hour_top = '、'.join('%d 点 %d 笔' % (h, c) for h, c in hour.most_common(3))
    weekday_top = wk_names[max(wk, key=lambda k: wk[k])] if wk else '-'

    # ---- 按年
    y_total = defaultdict(float)
    y_cnt = Counter()
    for r in spend:
        y_total[r['time'].year] += r['amount']
        y_cnt[r['time'].year] += 1
    y_peak = max(y_total.values()) if y_total else 1
    year_rows = ''.join(
        '<tr><td>%d</td><td class="n">%s</td><td class="n">%d</td>'
        '<td class="n">%.2f</td><td><span class="bar" style="width:%.0f%%"></span></td></tr>'
        % (y, '{:,.0f}'.format(v), y_cnt[y], v / y_cnt[y], v / y_peak * 100)
        for y, v in sorted(y_total.items()))

    # ---- 商户 / 订阅 / 大额
    party = defaultdict(float)
    party_cnt = Counter()
    raw_names = set()
    for r in spend:
        p = normalize_party(r['party'])
        party[p] += r['amount']
        party_cnt[p] += 1
        raw_names.add(r['party'])
    def plain(name):
        # 这份排版是单色印刷风：彩色 emoji 会破坏整体，只留汉字/字母/数字
        keep = []
        for ch in str(name):
            o = ord(ch)
            if 0x3000 <= o <= 0x9FFF or 0xFF00 <= o <= 0xFF60 or o < 0x2000 or ch in '·-—()（）':
                keep.append(ch)
        out = ''.join(keep).strip()
        return out or '(空)'

    merchant_rows = ''.join(
        '<tr><td>%s</td><td class="n">%s</td><td class="n">%d</td></tr>'
        % (e(plain(p)[:20]), '{:,.0f}'.format(v), party_cnt[p])
        for p, v in sorted(party.items(), key=lambda kv: -kv[1])[:18])

    months_by = defaultdict(set)
    amt_by = defaultdict(float)
    for r in spend:
        p = normalize_party(r['party'])
        months_by[p].add(r['time'].strftime('%Y-%m'))
        amt_by[p] += r['amount']
    subs = sorted(((p, len(months_by[p]), amt_by[p]) for p in months_by if len(months_by[p]) >= 3),
                  key=lambda x: -x[2])[:12]
    sub_rows = ''.join('<tr><td>%s</td><td class="n">%s</td><td class="n">%d</td></tr>'
                       % (e(plain(p)[:18]), '{:,.0f}'.format(v), m) for p, m, v in subs)

    big_rows = ''.join(
        '<tr><td>%s</td><td>%s</td><td>%s</td><td class="n">%s</td></tr>'
        % (r['time'].strftime('%Y-%m-%d'), e(normalize_party(r['party'])[:14]),
           e(cls(r)), '{:,.0f}'.format(r['amount']))
        for r in sorted(spend, key=lambda r: -r['amount'])[:8])

    # ---- 逐月格子（6 列）
    cells = ['<div class="m"><span>%s</span><b>%s</b></div>'
             % (k, '{:,.0f}'.format(v)) for k, v in months]
    month_cells = ''.join(cells) or '<div class="note">（无）</div>'

    # ---- 峰值月
    peak_months = sorted(months, key=lambda kv: -kv[1])[:6]
    peak_rows = []
    for k, v in peak_months:
        sub = [r for r in spend if r['time'].strftime('%Y-%m') == k]
        acc = defaultdict(float)
        for r in sub:
            acc[cls(r)] += r['amount']
        tops = sorted(acc.items(), key=lambda kv: -kv[1])[:2]
        peak_rows.append('<tr><td>%s</td><td class="n">%s</td><td class="n">%d</td>'
                         '<td>%s</td></tr>'
                         % (k, '{:,.0f}'.format(v), cnt_month[k],
                            e('、'.join('%s %s' % (c, '{:,.0f}'.format(a)) for c, a in tops))))
    peak_rows = ''.join(peak_rows)

    # ---- 账单文件
    file_rows = ''.join('<tr><td>%s</td><td class="n">%d</td></tr>'
                        % (e(f['file'].replace('微信支付账单流水文件', '').strip()), f['rows'])
                        for f in meta['perFile'])

    takeaway = [r for r in spend if cls(r) == '外卖']
    uncovered, zero = _coverage(rows, meta)
    narrative = (
        '同一只钱包，三段身份的节奏完全不同：本科四年是“一卡通 + 食堂 + 网购”的稳定三层结构；'
        '研究生阶段学费与人情往来各占一大块，把这俩剔掉，生活月均从 %.0f 元涨到 %.0f 元。'
        % (st_list[1]['lifeMonthly'] if len(st_list) > 1 else 0,
           st_list[2]['lifeMonthly'] if len(st_list) > 2 else 0),
        '涨的部分主要落在三处：跨城交通、网购客单价、以及吃的场景变化——食堂笔均 %.2f 元、'
        '外卖笔均 %.2f 元；笔数比单价更能解释总额。'
        % ((sum(r['amount'] for r in canteen) / len(canteen)) if canteen else 0,
           (sum(r['amount'] for r in takeaway) / len(takeaway)) if takeaway else 0))

    stage_mini = [
        (_int(len(spend)), '总笔数'),
        ('%.2f' % (sum(r['amount'] for r in spend) / len(spend)) if spend else '0', '笔均（元）'),
        (months[peak_months and months.index(peak_months[0])][0] if months else '-', '峰值月'),
        (_int(len(months_by)), '出现过的商户数'),
    ]

    # ---- 按年条形（头版底部用）
    y_max = max(y_total.values()) if y_total else 1
    year_bars = ''.join(
        '<div class="yb"><span>%d</span><span class="ybar"><i style="width:%.0f%%"></i></span>'
        '<b>%s</b></div>'
        % (y, v / y_max * 100, '{:,.0f}'.format(v))
        for y, v in sorted(y_total.items()))

    # ---- 商户集中度
    pv = sorted(party.values(), reverse=True)
    top1_share = pv[0] / total * 100 if pv else 0
    top5_share = sum(pv[:5]) / total * 100 if pv else 0
    tail_cnt = len([1 for p in party if party[p] < 500])

    # ---- 开学月（8—9 月）与平常月
    season_rows = []
    for y in sorted(y_total):
        aug_sep = sum(v for k, v in months if k.startswith(str(y)) and k[5:7] in ('08', '09'))
        others = [v for k, v in months if k.startswith(str(y)) and k[5:7] not in ('08', '09')]
        if not others and not aug_sep:
            continue
        avg_other = (sum(others) / len(others)) if others else 0
        ratio = (aug_sep / 2) / avg_other if avg_other else 0
        season_rows.append(
            '<tr><td>%d</td><td class="n">%s</td><td class="n">%s</td><td class="n">%.1f×</td></tr>'
            % (y, '{:,.0f}'.format(aug_sep), '{:,.0f}'.format(avg_other), ratio))
    season_rows = ''.join(season_rows)

    # ---- 两段小结（第二版「阶段」用）
    # 方向必须**从数据里算**：第一版把"食堂笔数变少"写死了，实际研究生食堂笔数更多
    # （华工食堂更近），掉下去的是外卖（402 → 5 笔）。写死的故事会和数相反。
    def cat_items(items, name):
        return [r for r in items if cls(r) == name]

    base_ = [r for r in spend if st_list[1]['range'].split(' ~ ')[0] <= r['time'].strftime('%Y-%m')
             <= st_list[1]['range'].split(' ~ ')[1]]
    grad_ = [r for r in spend if r['time'].strftime('%Y-%m') >= st_list[2]['range'].split(' ~ ')[0]]
    b_cant, g_cant = cat_items(base_, '校内餐饮'), cat_items(grad_, '校内餐饮')
    b_take, g_take = cat_items(base_, '外卖'), cat_items(grad_, '外卖')
    b_tra, g_tra = cat_items(base_, '交通出行'), cat_items(grad_, '交通出行')

    def _pm(items, months):
        return sum(r['amount'] for r in items) / months if months else 0

    def _avg_ticket(items):
        return (sum(r['amount'] for r in items) / len(items)) if items else 0

    summary = (
        '吃：本科食堂 %d 笔、笔均 %.2f 元，外卖 %d 笔；研究生食堂 %d 笔、笔均 %.2f 元，'
        '外卖只有 %d 笔。不是更省，是华工食堂更近更便宜——外卖那条线几乎消失。'
        % (len(b_cant), _avg_ticket(b_cant), len(b_take),
           len(g_cant), _avg_ticket(g_cant), len(g_take)),
        '行：交通笔数从 %d 降到 %d，但月均从 %.0f 元涨到 %.0f 元——笔数少了、单笔贵了，'
        '跨城往返是读研之后才变成固定开销的。'
        % (len(b_tra), len(g_tra),
           _pm(b_tra, st_list[1]['covered']), _pm(g_tra, st_list[2]['covered'])))

    compare = [
        ('%.2f' % _avg_ticket(b_cant), '本科食堂笔均（元）'),
        ('%.2f' % _avg_ticket(g_cant), '研究生食堂笔均（元）'),
        (str(len(b_take)), '本科外卖笔数'),
        (str(len(g_take)), '研究生外卖笔数'),
    ]

    # ---- 对标用的三档月均（与外部调查口径对齐）
    bench = []
    for idx, (name, s0, e0) in enumerate(stages):
        sub = [r for r in spend if (s0 is None or r['time'] >= s0) and (e0 is None or r['time'] <= e0)]
        if not sub:
            continue
        cov = st_list[idx]['covered'] or 1
        tuition = sum(r['amount'] for r in sub if cls(r) == '学费与住宿')
        human = sum(r['amount'] for r in sub if cls(r) == '人情往来')
        city = sum(r['amount'] for r in sub if is_city_travel(r))
        tot = sum(r['amount'] for r in sub)
        traffic = sum(r['amount'] for r in sub if cls(r) == '交通出行')
        inc_rows = [r for r in rows if r['dir'] == '收入']
        hh = [r for r in sub if cls(r) == '人情往来']
        hb = {}
        for r in hh:
            b = human_bucket(r, inc_rows)
            hb[b] = hb.get(b, 0.0) + r['amount']
        bench.append({
            'name': st_list[idx]['label'],
            # 宽口径：扣学费与交通，人情全部保留（用户最初的定义）
            'life': (tot - tuition - traffic) / cov,
            # 严口径（默认）：再剔掉借出、明确代收、大额待定
            'lifeStrict': (tot - tuition - traffic - hb.get('loan', 0)
                           - hb.get('daishou', 0) - hb.get('big', 0)
                           - _shared_in(sub, inc_rows)) / cov,
            'gift': hb.get('gift', 0) / cov,
            'loan': hb.get('loan', 0) / cov,
            'big': hb.get('big', 0) / cov,
            'daishou': hb.get('daishou', 0) / cov,
            # 敏感性：只扣城际交通（不含市内通勤/骑行）；以及再把人情人情剔掉
            'onlyCity': (tot - tuition - city) / cov,
            'noHuman': (tot - tuition - traffic - human) / cov,
            'human': human / cov,
            'cityAll': traffic / cov,
            'cityFar': city / cov,
            'tuition': tuition / cov,
        })

    # ---- 月均构成（能和公开口径对上的几项）
    def stage_items(idx):
        s0, e0 = stages[idx][1], stages[idx][2]
        return [r for r in spend if (s0 is None or r['time'] >= s0) and (e0 is None or r['time'] <= e0)]

    mix_rows = []
    spec = [('吃（食堂＋外卖＋餐饮）', ('校内餐饮', '外卖', '餐饮')),
            ('超市日用', ('超市日用',)),
            ('网购', ('网购',)),
            ('非刚需（游戏/影音/阅读/AI）', ('游戏', '影音会员', '数字阅读', 'AI与工具')),
            ('人情往来（含大额转账）', ('人情往来',))]
    for label, cat_names_ in spec:
        cells = []
        for idx in (1, 2):
            items = stage_items(idx)
            cov = st_list[idx]['covered'] or 1
            cells.append(sum(r['amount'] for r in items if cls(r) in cat_names_) / cov)
        ref = '500–800（含日用品，约占生活费一半）' if label.startswith('吃') else '—'
        mix_rows.append('<tr><td>%s</td><td class="n">%s</td><td class="n">%s</td><td>%s</td></tr>'
                        % (e(label), '{:,.0f}'.format(cells[0]), '{:,.0f}'.format(cells[1]), e(ref)))
    bench_mix = ''.join(mix_rows)

    # ---- 来源拆分（微信 / 支付宝）
    src_agg = {}
    for r in rows:
        s = r.get('source', 'wechat')
        d = src_agg.setdefault(s, {'n': 0, 'files': set(), 'spend': 0.0, 'spend_n': 0,
                                   'refund': 0.0, 'refund_n': 0, 'income': 0.0,
                                   'neutral': 0.0, 'net': 0.0})
        d['n'] += 1
        c = cls(r)
        if c == '退款':
            d['refund'] += r['amount']
            d['refund_n'] += 1
        elif r['dir'] == '支出':
            d['spend'] += r['amount']
            d['spend_n'] += 1
        elif r['dir'] == '收入':
            d['income'] += r['amount']
        else:
            d['neutral'] += r['amount']
    for d in src_agg.values():
        d['net'] = d['spend'] - d['refund']
    # 份数从 meta 数：被整份去重掉的那份账单在 rows 里一条都不剩，不能反推
    for f in meta['perFile']:
        d = src_agg.setdefault(f.get('source', 'wechat'),
                               {'n': 0, 'files': set(), 'spend': 0.0, 'spend_n': 0,
                                'refund': 0.0, 'refund_n': 0, 'income': 0.0,
                                'neutral': 0.0, 'net': 0.0})
        d['files'].add(f['file'])
    label = {'wechat': '微信支付', 'alipay': '支付宝'}
    source_rows_short = ''.join(
        '<tr><td>%s</td><td class="n">%d</td><td class="n">%s</td>'
        '<td class="n">%s</td><td class="n">%s</td></tr>'
        % (e(label.get(k, k)), len(v['files']), '{:,.0f}'.format(v['spend']),
           '{:,.0f}'.format(v['net']), '{:,.0f}'.format(v['income']))
        for k, v in sorted(src_agg.items(), key=lambda kv: -kv[1]['spend']))

    src_rows = ''.join(
        '<tr><td>%s</td><td class="n">%d</td><td class="n">%s</td><td class="n">%s</td>'
        '<td class="n">%s</td><td class="n">%s</td></tr>'
        % (e(label.get(k, k)), len(v['files']), '{:,.0f}'.format(v['spend']),
           '{:,.0f}'.format(v['refund']), '{:,.0f}'.format(v['net']),
           '{:,.0f}'.format(v['income']))
        for k, v in sorted(src_agg.items(), key=lambda kv: -kv[1]['spend']))
    src_text = ' + '.join('%s %d 份' % (label.get(k, k), len(v['files']))
                          for k, v in sorted(src_agg.items(), key=lambda kv: -kv[1]['spend']))
    alipay_share = (src_agg.get('alipay', {}).get('spend', 0) / total * 100) if total else 0

    # ---- 总账：严格口径（2026-12-04 本人定义）
    #   扣：学费与住宿、书本费、**只扣已还的借款**、交通、纯班费代收
    #   不扣：未还的借款（损失，算自己花掉）、宿舍费与水电、群体收款里他人份额
    _tuition = sum(r['amount'] for r in spend if cls(r) == '学费与住宿')
    _book = book_fee_rows(rows)
    _repaid = repaid_loans(rows)
    _traffic = sum(r['amount'] for r in spend if cls(r) == '交通出行')
    _daishou = daishou_rows(rows)
    _always = [r for r in spend
               if cls(r) == '人情往来' and any(p in (r.get('party') or '')
                                               for p in LOAN_EXCLUDE_ALWAYS)]
    _always_amt = sum(r['amount'] for r in _always)
    _book_amt = sum(r['amount'] for r in _book)
    _repaid_amt = sum(r['amount'] for r in _repaid)
    _daishou_amt = sum(r['amount'] for r in _daishou)
    final_total = (total - _tuition - _book_amt - _repaid_amt - _traffic - _daishou_amt
                   - _always_amt)
    # 没还的借款（算个人花费/损失）
    _loan_all = sum(r['amount'] for r in spend
                    if cls(r) == '人情往来' and any(p in (r.get('party') or '')
                                                    for p in LOAN_PARTIES))
    _unrepaid = _loan_all - sum(r['amount'] for r in _repaid
                                if any(p in (r.get('party') or '') for p in LOAN_PARTIES))
    ladder = [
        ('总支出（发生额）', total),
        ('− 学费与住宿', _tuition),
        ('− 书本费（图书/教材/书费）', _book_amt),
        ('− 已还回来的借款', _repaid_amt),
        ('− 交通出行（跨城 + 市内）', _traffic),
        ('− 纯班费代收（他人费用）', _daishou_amt),
        ('− 确认不属于我的借款（闫学昊等）', _always_amt),
    ]
    ladder_rows = ''.join(
        '<tr><td>%s</td><td class="n">%s</td></tr>' % (e(it[0]), '{:,.2f}'.format(it[1]))
        for it in ladder)

    # ---- 人情 6 桶（第七版右栏用）
    hagg2, _hd = human_split(rows)
    human_rows = ''.join(
        '<tr><td>%s</td><td class="n">%d</td><td class="n">%s</td></tr>'
        % (e(HUMAN_LABELS[k].split('（')[0]), hagg2[k]['n'],
           '{:,.0f}'.format(hagg2[k]['amount']))
        for k in ('gift', 'daishou', 'loan', 'shared', 'big', 'small', 'rest') if k in hagg2)
    human_rows += ('<tr><td>合计</td><td class="n">%d</td><td class="n">%s</td></tr>'
                   % (sum(v['n'] for v in hagg2.values()),
                      '{:,.0f}'.format(sum(v['amount'] for v in hagg2.values()))))

    rules_rows = ''.join(
        '<tr><td>%s</td><td class="note" style="font-size:12.5px">%s</td></tr>'
        % (e(name), e('、'.join(keys[:4])))
        for name, keys in CATEGORY_RULES[:9])

    # 峰值月由什么构成（第五版底部那句）
    top_peak = [k for k, _v in sorted(months, key=lambda kv: -kv[1])[:6]]
    peak_items = [r for r in spend if r['time'].strftime('%Y-%m') in top_peak]
    peak_tot = sum(r['amount'] for r in peak_items) or 1
    pe = defaultdict(float)
    for r in peak_items:
        pe[cls(r)] += r['amount']
    top3 = sorted(pe.items(), key=lambda kv: -kv[1])[:3]
    spike_text = ('这 6 个峰值月合计 %s 元，占全部支出的 %.1f%%；构成是 %s。'
                  '换句话说：尖峰不是“某个月突然乱花”，而是学费、人情与搬家这几件'
                  '有明确日期的事挤在了一起。'
                  % ('{:,.0f}'.format(peak_tot), peak_tot / total * 100,
                     '、'.join('%s %s 元（%.0f%%）' % (c, '{:,.0f}'.format(v), v / peak_tot * 100)
                              for c, v in top3)))

    school_names = ('华南理工大学（校内）', '福州大学（校内）')
    school_total = sum(v for p, v in party.items() if p in school_names)
    disc = sum(v for p, v in party.items()
               if any(k in p for k in ('京东', '拼多多', '淘宝', '天猫', '得物', 'Valve', '腾讯',
                                       '起点', '美团', '饿了么')))

    return {
        'issue': len(meta['perFile']),
        'today': last.strftime('%Y年%m月%d日'),
        'range': '%s ~ %s' % (first.strftime('%Y-%m-%d'), last.strftime('%Y-%m-%d')),
        'wan': '%.1f' % (total / 10000),
        'deck': '七年间的一笔笔支出，按时间、按身份、按去处摊开：食堂一顿 7.9 元，'
                '学费一笔 9,500 元，都记在同一本账上。',
        'spendTotal': total,
        'spendNet': total - sum(r['amount'] for r in refund),
        'spendCount': len(spend),
        'median': _median([r['amount'] for r in spend]),
        'perDay': total / days,
        'avgTicket': total / len(spend) if spend else 0,
        'months': months,
        'monthCount': len(months),
        'monthRange': ('%s ~ %s' % (months[0][0], months[-1][0])) if months else '-',
        'stage': st_list,
        'stageCatRows': stage_cat_rows,
        'stageNarrative': narrative,
        'stageMini': stage_mini,
        'cats': cats,
        'canteenCount': len(canteen),
        'canteenAvg': (sum(r['amount'] for r in canteen) / len(canteen)) if canteen else 0,
        'topCatName': ranked[0][0] if ranked else '-',
        'topCatPct': (ranked[0][1] / total * 100) if ranked else 0,
        'dailyTotal': daily_total,
        'dailyPct': daily_total / total * 100 if total else 0,
        'payRows': pay_rows,
        'hourTop': hour_top,
        'weekdayTop': weekday_top,
        'yearRows': year_rows,
        'merchantRows': merchant_rows,
        'aliasCount': len(raw_names),
        'subRows': sub_rows,
        'bigRows': big_rows,
        'monthCells': month_cells,
        'peakMonth': peak_months[0][0] if peak_months else '-',
        'peakRows': peak_rows,
        'fileRows': file_rows,
        'fileCount': len(meta['perFile']),
        'rawRows': meta['rawRows'],
        'duplicates': meta['duplicates'],
        'rows': len(rows),
        'refundTotal': sum(r['amount'] for r in refund),
        'refundCount': len(refund),
        'yearBars': year_bars,
        'schoolTotal': school_total,
        'schoolPct': school_total / total * 100,
        'discretionaryTotal': disc,
        'discretionaryPct': disc / total * 100,
        'top1Share': top1_share,
        'top5Share': top5_share,
        'tailCount': tail_cnt,
        'seasonRows': season_rows,
        'summaryParas': summary,
        'spikeText': spike_text,
        'rulesRows': rules_rows,
        'humanRows': human_rows,
        'finalTotal': final_total,
        'trafficTotal': _traffic,
        'bookTotal': _book_amt,
        'repaidTotal': _repaid_amt,
        'daishouTotal': _daishou_amt,
        'alwaysTotal': _always_amt,
        'unrepaidTotal': _unrepaid,
        'unrepaidLeft': _unrepaid - _always_amt,
        'tuitionTotal': _tuition,
        'ladderRows': ladder_rows,
        'finalMonthly': final_total / max(1, len(months)),
        'finalYearly': final_total / max(1, len(months)) * 12,
        'finalDaily': final_total / max(1, days),
        'sourceRows': src_rows,
        'sourceRowsShort': source_rows_short,
        'sourceText': src_text,
        'alipayShare': alipay_share,
        'bench': bench,
        'benchMix': bench_mix,
        'stageCompare': compare,
        'uncoveredText': '、'.join(uncovered) if uncovered else '无',
        'zeroText': '、'.join(zero) if zero else '无',
    }


if __name__ == '__main__':
    sys.exit(main())
