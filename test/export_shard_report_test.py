"""A2: structured shard report from export_chat_html.fetch_messages_from_shards.

The outer HTML/markdown export meta is built from this report, not parsed from
stderr text. A shard that opens and then fails is `opened: true` + READ_FAILED
(partial); one that never opens is `opened: false` + OPEN_FAILED (unverified).
"""
import io
import sys
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import export_chat_html


class _Conn:
    def __init__(self, name):
        self.name = name
        self.closed = False

    def close(self):
        self.closed = True


class ExportShardReportTest(unittest.TestCase):
    def test_opened_then_failed_is_partial_and_never_opened_is_unverified(self):
        paths = ['/tmp/x/message_0.db', '/tmp/x/message_1.db', '/tmp/x/message_2.db']
        ok0, bad_read = _Conn('0'), _Conn('2')

        def fake_fetch(conn, talker, date):
            if conn is bad_read:
                raise RuntimeError('synthetic read failure')
            # (local_id, ..., create_time at index 5) - sorted by create_time, local_id.
            return [(2, 0, 0, 0, 0, 200), (1, 0, 0, 0, 0, 100)]

        def fake_connect2(path, *args, **kwargs):
            if path == '/tmp/x/message_1.db':
                raise OSError('synthetic open failure')
            return ok0 if path == '/tmp/x/message_0.db' else bad_read, None

        stderr = io.StringIO()
        with mock.patch.object(export_chat_html, 'discover_message_shards', return_value=paths), \
             mock.patch.object(export_chat_html, 'derive_database_key', return_value=(b'k', b's')), \
             mock.patch.object(export_chat_html, 'connect', side_effect=fake_connect2), \
             mock.patch.object(export_chat_html, 'fetch_messages', side_effect=fake_fetch), \
             redirect_stderr(stderr):
            messages, report = export_chat_html.fetch_messages_from_shards(
                '/tmp/x', 'k', 's', 'wxid_synthetic_contact')

        self.assertEqual([m[0] for m in messages], [1, 2], 'readable rows remain, sorted by time/id')
        self.assertEqual(report['scanned'], 3)
        self.assertEqual(report['opened'], 2)
        self.assertEqual(report['failed'], 1)
        by_name = {i['name']: i for i in report['items']}
        self.assertEqual(by_name['message_0.db'], {'name': 'message_0.db', 'opened': True, 'reason': None})
        self.assertEqual(by_name['message_1.db'], {'name': 'message_1.db', 'opened': False, 'reason': 'OPEN_FAILED'})
        self.assertEqual(by_name['message_2.db'], {'name': 'message_2.db', 'opened': True, 'reason': 'READ_FAILED'})
        # Raw exception text stays on stderr, never in the structured report.
        self.assertIn('synthetic open failure', stderr.getvalue())
        self.assertNotIn('synthetic', repr(report))

    def test_all_clean_report_is_complete(self):
        paths = ['/tmp/x/message_0.db', '/tmp/x/message_1.db']
        conn = _Conn('ok')
        with mock.patch.object(export_chat_html, 'discover_message_shards', return_value=paths), \
             mock.patch.object(export_chat_html, 'derive_database_key', return_value=(b'k', b's')), \
             mock.patch.object(export_chat_html, 'connect', return_value=(conn, None)), \
             mock.patch.object(export_chat_html, 'fetch_messages', return_value=[(1, 0, 0, 0, 0, 100)]):
            messages, report = export_chat_html.fetch_messages_from_shards('/tmp/x', 'k', 's', 't')
        self.assertEqual(len(messages), 2)
        self.assertEqual(report['scanned'], 2)
        self.assertEqual(report['opened'], 2)
        self.assertEqual(report['failed'], 0)
        self.assertEqual([i['reason'] for i in report['items']], [None, None])


if __name__ == '__main__':
    unittest.main()
