"""`extras money` 的解析与去重（2026-12-09）。

两个坑都是实机撞出来的，不是设想：

1. **一笔转账在库里有两行**：同一个 `transferid`，`paysubtype` 分别是 1（转账本身）与 3（已收款）。
   不去重时「收」和「付」的总额会**完全相等**——第一版跑出来就是这样，一眼假。
2. **红包的金额不在消息体里**（`<des>` 只有"我给你发了一个红包，赶紧去拆"），
   所以它必须落进"金额未知"，不许按 0 计入合计。
"""
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('money', SCRIPTS / 'money.py')
money = importlib.util.module_from_spec(spec)
spec.loader.exec_module(money)


def transfer_xml(amount='67.70', subtype='1', tid='1000050001', kind='2000'):
    return (
        '<msg><appmsg><title><![CDATA[微信转账]]></title>'
        '<des><![CDATA[收到转账%s元。如需收钱，请点此升级至最新版本]]></des>'
        '<type><![CDATA[%s]]></type>'
        '<wcpayinfo><paysubtype>%s</paysubtype><feedesc><![CDATA[￥%s]]></feedesc>'
        '<transferid><![CDATA[%s]]></transferid></wcpayinfo>'
        '</appmsg></msg>' % (amount, kind, subtype, amount, tid)
    )


def redpack_xml():
    return ('<msg><appmsg><title><![CDATA[微信红包]]></title>'
            '<des><![CDATA[我给你发了一个红包，赶紧去拆!]]></des>'
            '<type><![CDATA[2001]]></type><wcpayinfo><paysubtype>1</paysubtype></wcpayinfo>'
            '</appmsg></msg>')


class ParseTransferTest(unittest.TestCase):
    def test_amount_from_feedesc(self):
        info = money.parse_transfer(transfer_xml('67.70'), 8589934592049)
        self.assertEqual(info['kind'], '转账')
        self.assertAlmostEqual(info['amount'], 67.70)
        self.assertEqual(info['subtype'], 1)
        self.assertEqual(info['transferId'], '1000050001')

    def test_amount_falls_back_to_des(self):
        xml = ('<msg><appmsg><title><![CDATA[微信转账]]></title>'
               '<des><![CDATA[收到转账5000.00元。]]></des><type><![CDATA[2000]]></type>'
               '</appmsg></msg>')
        info = money.parse_transfer(xml, 8589934592049)
        self.assertAlmostEqual(info['amount'], 5000.00)

    def test_red_packet_has_no_amount(self):
        info = money.parse_transfer(redpack_xml(), (2001 << 32) | 0x31)
        self.assertEqual(info['kind'], '红包')
        self.assertIsNone(info['amount'], '红包金额不在消息体里，必须如实为 None 而不是 0')

    def test_garbage_does_not_crash(self):
        info = money.parse_transfer('<not xml', 8589934592049)
        self.assertIsNone(info['amount'])


class DedupeTest(unittest.TestCase):
    def row(self, subtype, tid='T1', direction='out', amount=66.0, when=1_800_000_000):
        return {'time': when, 'kind': '转账', 'amount': amount, 'note': '微信转账',
                'subtype': subtype, 'transferId': tid, 'direction': direction, 'peer': '甲'}

    def test_same_transfer_keeps_one_row_and_prefers_subtype_1(self):
        rows = [self.row(3, direction='in'), self.row(1, direction='out')]
        out = money._dedupe(rows)
        self.assertEqual(len(out), 1, '一笔转账两行，去重后必须只剩一行')
        self.assertEqual(out[0]['subtype'], 1, '要留转账本身（paysubtype=1），不是已收款')

    def test_distinct_transfers_survive(self):
        rows = [self.row(1, tid='A'), self.row(1, tid='B')]
        self.assertEqual(len(money._dedupe(rows)), 2)

    def test_rows_without_transferid_dedupe_within_five_minutes(self):
        rows = [self.row(None, tid='', when=1_800_000_000),
                self.row(None, tid='', when=1_800_000_100)]
        self.assertEqual(len(money._dedupe(rows)), 1)
        rows_far = [self.row(None, tid='', when=1_800_000_000),
                    self.row(None, tid='', when=1_800_001_000)]
        self.assertEqual(len(money._dedupe(rows_far)), 2, '隔得远的两次转账不能被合并')


class SummariseTest(unittest.TestCase):
    def test_unknown_amount_never_enters_totals(self):
        rows = [
            {'time': 1_800_000_000, 'kind': '转账', 'amount': 100.0, 'note': '', 'subtype': 1,
             'transferId': 'A', 'direction': 'in', 'peer': '甲'},
            {'time': 1_800_000_001, 'kind': '红包', 'amount': None, 'note': '', 'subtype': 1,
             'transferId': '', 'direction': 'in', 'peer': '乙'},
        ]
        summary = money.summarise(rows, top=5)
        self.assertAlmostEqual(summary['inAmount'], 100.0)
        self.assertEqual(summary['amountUnknown'], 1)
        self.assertEqual([r['peer'] for r in summary['topIn']], ['甲'],
                         '金额未知的条目不许进金额榜')

    def test_out_amount_counted_separately(self):
        rows = [{'time': 1, 'kind': '转账', 'amount': 50.0, 'note': '', 'subtype': 1,
                 'transferId': 'A', 'direction': 'out', 'peer': '甲'}]
        summary = money.summarise(rows, top=5)
        self.assertAlmostEqual(summary['outAmount'], 50.0)
        self.assertAlmostEqual(summary['inAmount'], 0.0)


class OwnWxidTest(unittest.TestCase):
    def test_strips_account_suffix(self):
        self.assertEqual(money.own_wxid_base('wxid_abc123_4c8e'), 'wxid_abc123')

    def test_keeps_plain_ids(self):
        self.assertEqual(money.own_wxid_base('wxid_abc123'), 'wxid_abc123')
        self.assertEqual(money.own_wxid_base(''), '')


if __name__ == '__main__':
    unittest.main()
