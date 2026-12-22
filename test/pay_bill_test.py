# -*- coding: utf-8 -*-
"""`scripts/pay_bill.py`（微信支付账单 → 消费报告）的判据。

全部用**合成账单**（openpyxl 现造一份），不碰本机真实账单：金额/商户/单号都属于敏感数据，
按 AGENTS.md 不进测试夹具。

钉住的四件事，每件都对应一个真实踩过的坑：
1. 表头**按 `交易时间` 定位**，不硬编码行号（微信账单前面是 16~18 行说明）；
2. `收/支` 三态里的 `/`（提现/充值）**不算消费也不算收入**；
3. `-退款` 那类是"收入"形态但不是收入：单列退款，并从净支出里扣；
4. 多份账单重叠时按 `交易单号` 去重；阶段月均按**有记录的月份**算（缺口月份不稀释）。
"""
import os
import shutil
import sys
import tempfile
import unittest
from datetime import datetime

try:
    import openpyxl
except ImportError:
    openpyxl = None

SCRIPTS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'scripts')
sys.path.insert(0, SCRIPTS)

import pay_bill as pb  # noqa: E402

if openpyxl is None:
    raise unittest.SkipTest('需要可选依赖 openpyxl（合成账单用）')

HEADER = ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)',
          '支付方式', '当前状态', '交易单号', '商户单号', '备注']

ROWS = [
    # 校内食堂：应归「校内餐饮」
    ['2021-03-01 12:10:00', '商户消费', '福州大学', '玫瑰园餐厅二楼', '支出', '12.50',
     '零钱', '支付成功', 'N1', 'M1', '/'],
    # 校内大额：应归「学费与住宿」
    ['2021-09-01 09:00:00', '商户消费', '福州大学', '福州大学-消费', '支出', '5800',
     '建设银行储蓄卡(9618)', '支付成功', 'N2', 'M2', '/'],
    # 游戏
    ['2021-05-05 20:00:00', '商户消费', '深圳市腾讯计算机系统有限公司', '王者荣耀点券', '支出', '98',
     '零钱', '支付成功', 'N3', 'M3', '/'],
    # 退款：收入形态，但不是收入
    ['2021-05-06 10:00:00', '京东商城平台商户-退款', '京东商城平台商户', '京东商城平台商户',
     '收入', '20', '/', '已全额退款', 'N4', 'M4', '/'],
    # 中性：提现
    ['2021-05-07 08:00:00', '零钱提现', '建设银行(9618)', '/', '/', '100',
     '/', '提现已到账', 'N5', 'M5', '/'],
    # 人情：转账给个人
    ['2021-06-01 19:00:00', '转账', '示例联系人A', '/', '支出', '200',
     '零钱', '已转账', 'N6', 'M6', '/'],
    # 真实收入：收款
    ['2021-06-02 19:00:00', '二维码收款', '示例联系人B', '/', '收入', '300',
     '零钱', '已收钱', 'N7', 'M7', '/'],
]


def make_bill(path, rows, header_offset=16):
    wb = openpyxl.Workbook()
    ws = wb.active
    for i in range(header_offset):
        ws.append(['说明行 %d' % (i + 1)] if i == 0 else [None])
    ws.append(HEADER)
    for r in rows:
        ws.append(r)
    wb.save(path)


class PayBillTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='paybill-')

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _bill(self, name, rows, header_offset=16):
        p = os.path.join(self.tmp, name)
        make_bill(p, rows, header_offset)
        return p

    def test_header_is_found_by_the_time_column_not_by_row_number(self):
        # 同一批数据放到第 3 行与第 20 行起始，都必须读全
        a = self._bill('a.xlsx', ROWS, header_offset=3)
        b = self._bill('b.xlsx', ROWS, header_offset=20)
        self.assertEqual(len(pb.read_bill(a)), len(ROWS))
        self.assertEqual(len(pb.read_bill(b)), len(ROWS))

    def test_overlapping_bills_are_deduped_by_trade_number(self):
        a = self._bill('a.xlsx', ROWS)
        b = self._bill('b.xlsx', ROWS)          # 同一区间导出两次
        rows, meta = pb.load_bills([a, b])
        self.assertEqual(len(rows), len(ROWS))
        self.assertEqual(meta['duplicates'], len(ROWS))

    def test_neutral_and_refund_rows_never_count_as_spending(self):
        rows, _ = pb.load_bills([self._bill('a.xlsx', ROWS)])
        cats = {r['tradeNo']: pb.classify(r, pb.CATEGORY_RULES) for r in rows}
        self.assertEqual(cats['N5'], '中性', '提现是中性交易')
        self.assertEqual(cats['N4'], '退款', '退款单独一类，不计消费也不计收入')
        self.assertEqual(cats['N7'], '人情往来', '二维码收款属于钱换手')

    def test_categories_follow_the_keywords(self):
        rows, _ = pb.load_bills([self._bill('a.xlsx', ROWS)])
        by_no = {r['tradeNo']: pb.classify(r, pb.CATEGORY_RULES) for r in rows}
        self.assertEqual(by_no['N1'], '校内餐饮')
        self.assertEqual(by_no['N2'], '学费与住宿', '校内商户的大额当学费/住宿')
        self.assertEqual(by_no['N3'], '游戏')
        self.assertEqual(by_no['N6'], '人情往来')

    def test_stage_monthly_average_uses_covered_months(self):
        # 只有 2021-03 与 2021-09 两个月有记录，阶段跨度 7 个月：
        # 月均必须按"有记录月"算，否则缺口月份把均值稀释成假的
        rows, meta = pb.load_bills([self._bill('a.xlsx', ROWS)])
        stages = [('本科', datetime(2021, 3, 1), datetime(2021, 9, 30))]
        text = pb.build_report(rows, meta, stages, None)
        self.assertIn('4 / 7', text, '要同时报出"有记录月/总月"（有记录的月份是 03/05/06/09）')
        self.assertIn('6110.50', text.replace(',', ''), '支出合计 = 12.5 + 5800 + 98 + 200')

    def test_month_gaps_are_reported(self):
        rows, meta = pb.load_bills([self._bill('a.xlsx', ROWS)])
        text = pb.build_report(rows, meta, [], None)
        # 2021-04、2021-07、2021-08 没有任何记录
        self.assertIn('2021-04', text)
        self.assertIn('2021-07', text)

    def test_amount_parsing_tolerates_currency_and_refund_suffix(self):
        self.assertEqual(pb.parse_amount('¥1,234.56'), 1234.56)
        self.assertEqual(pb.parse_amount('30.46(已退款0.06)'), 30.46)
        self.assertIsNone(pb.parse_amount(''))
        self.assertIsNone(pb.parse_amount('/'))

    def test_merchant_names_are_normalized(self):
        self.assertEqual(pb.normalize_party('华南理工大学'), '华南理工大学（校内）')
        self.assertEqual(pb.normalize_party('西亚兴安生活超市(华南理工大学城分店)'),
                         '西亚兴安生活超市')
        self.assertEqual(pb.normalize_party('京东商城平台商户'), '京东')


if __name__ == '__main__':
    unittest.main()
