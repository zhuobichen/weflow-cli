"""B3 残留：promises/leads 的读取覆盖与零条边界（手写 MCP 也经同一脚本输出）。"""
import hashlib
import sqlite3
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from promises import load_messages, read_coverage


class PromisesLeadsCoverageTest(unittest.TestCase):
    def test_zero_items_with_complete_coverage_keeps_the_boundary(self):
        cov, note = read_coverage(2, [], {}, [])
        self.assertEqual(cov['coverage'], 'complete')
        self.assertEqual(cov['shards'], {'scanned': 2, 'opened': 2, 'failed': 0})
        self.assertEqual(cov['warnings'], [])
        self.assertIn('不能证明没有', note)
        self.assertIn('不是穷尽证明', note)

    def test_items_with_complete_coverage_has_no_noise_note(self):
        cov, note = read_coverage(2, [], {}, [{'x': 1}])
        self.assertEqual(cov['coverage'], 'complete')
        self.assertEqual(note, '')

    def test_unreadable_shard_is_unverified_and_forbids_negative_claim(self):
        cov, note = read_coverage(2, [{'name': 'message_1.db', 'reason': 'OPEN_FAILED'}], {}, [])
        self.assertEqual(cov['coverage'], 'unverified')
        self.assertEqual(cov['shards'], {'scanned': 3, 'opened': 2, 'failed': 1})
        self.assertIn('SHARD_UNREADABLE', cov['warnings'])
        self.assertIn('不能证明没有', note)
        self.assertNotIn('message_1.db', str(cov), 'coverage receipt carries aggregate counts only')

    def test_opened_table_errors_are_partial(self):
        cov, note = read_coverage(2, [], {'name2id_errors': 1, 'table_errors': 1}, [])
        self.assertEqual(cov['coverage'], 'partial')
        self.assertIn('SHARD_READ_FAILED', cov['warnings'])
        self.assertIn('覆盖未确认', note)

    def test_hidden_talkers_are_not_read_and_do_not_leak_a_count(self):
        conn = sqlite3.connect(':memory:')
        conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
        conn.execute("INSERT INTO Name2Id VALUES ('wxid_hidden', 1)")
        conn.execute("INSERT INTO Name2Id VALUES ('wxid_visible', 1)")
        conn.execute('CREATE TABLE Msg_%s (x INTEGER)' % hashlib.md5(b'wxid_visible').hexdigest())
        report = {}
        state = {'mode': 'blacklist', 'allowed': set(), 'blocked': {'wxid_hidden'}}
        load_messages([conn], 30, 'wxid_me', visibility_state=state, report=report)
        self.assertEqual(report.get('talkers_skipped_hidden'), 1, 'hidden table must not be touched')
        self.assertEqual(report.get('table_errors'), 1, 'visible malformed table is a read error')
        self.assertNotIn('wxid_hidden', repr(report), 'diagnostics are counts only')
        conn.close()


if __name__ == '__main__':
    unittest.main()
