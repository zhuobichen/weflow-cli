"""发信幂等：同一天成功发过就不再自动重发（EXP-049）。

2026-12-08 那天为了修问题重跑四五次，每次都会发信，收件箱堆了四封，
其中一封的分类还是坏的。这里钉住"有标记就跳过、坏标记不堵死、--force 能覆盖"。
"""
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

import daily_mail  # noqa: E402


class MailSentMarkerTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._tmp.name)
        self._patch = mock.patch.object(daily_mail, '_daily_root', lambda: self.root)
        self._patch.start()

    def tearDown(self):
        self._patch.stop()
        self._tmp.cleanup()

    def write_marker(self, date='2026-12-08', payload=None):
        day = self.root / date
        day.mkdir(parents=True, exist_ok=True)
        (day / '.mail_sent.json').write_text(
            json.dumps(payload if payload is not None else {'sent_at': '2026-12-08 01:00:00'}),
            encoding='utf-8')

    def test_no_marker_means_not_sent(self):
        self.assertEqual(daily_mail.read_mail_sent('2026-12-08'), {})

    def test_marker_is_read(self):
        self.write_marker()
        self.assertEqual(daily_mail.read_mail_sent('2026-12-08').get('sent_at'),
                         '2026-12-08 01:00:00')

    def test_broken_marker_does_not_block_sending(self):
        """坏标记要当成"没发过"——否则一封坏文件会让这一天永远发不出去。"""
        day = self.root / '2026-12-08'
        day.mkdir(parents=True, exist_ok=True)
        (day / '.mail_sent.json').write_text('{not json', encoding='utf-8')
        self.assertEqual(daily_mail.read_mail_sent('2026-12-08'), {})

    def test_marker_path_is_per_day(self):
        self.assertEqual(daily_mail.mail_sent_marker('2026-12-08'),
                         self.root / '2026-12-08' / '.mail_sent.json')

    def test_marker_is_per_label_so_noon_and_night_both_send(self):
        """一天两趟（noon + night）是设计如此，不能被同一条幂等标记堵掉。"""
        self.write_marker('2026-12-08')
        # 中午那趟：默认标记存在，但它的标记是另一个文件 → 照样能发
        self.assertEqual(daily_mail.read_mail_sent('2026-12-08', 'noon'), {})
        self.assertTrue(daily_mail.read_mail_sent('2026-12-08'))
        self.assertEqual(daily_mail.mail_sent_marker('2026-12-08', 'noon'),
                         self.root / '2026-12-08' / '.mail_sent-noon.json')


class ForceFlagTests(unittest.TestCase):
    def test_force_argument_exists(self):
        """`--force` 是重发的唯一出口，别在重构里弄丢。"""
        src = (ROOT / 'scripts' / 'daily_mail.py').read_text(encoding='utf-8')
        self.assertIn("'--force'", src)
        self.assertIn('read_mail_sent', src)


if __name__ == '__main__':
    unittest.main()
