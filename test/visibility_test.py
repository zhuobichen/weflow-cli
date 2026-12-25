"""Read-side chat visibility helper (issue #31): pure, no DB or real config."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import visibility as v  # noqa: E402


class VisibilityTests(unittest.TestCase):
    def test_off_shows_everything(self):
        st = v.load_state({'readVisibility': 'off'})
        self.assertTrue(v.is_visible('wxid_a', st))
        self.assertTrue(v.is_visible('123@chatroom', st))

    def test_blacklist_and_whitelist_with_blacklist_priority(self):
        cfg = {
            'readVisibility': 'blacklist',
            'blacklistEntries': [{'wxid': 'wxid_family'}],
            'whitelistEntries': [],
        }
        st = v.load_state(cfg)
        self.assertFalse(v.is_visible('wxid_family', st))
        self.assertTrue(v.is_visible('wxid_work', st))

        cfg['readVisibility'] = 'whitelist'
        cfg['whitelistEntries'] = [{'wxid': 'wxid_work'}, {'wxid': 'wxid_family'}]
        st = v.load_state(cfg)
        self.assertTrue(v.is_visible('wxid_work', st))
        self.assertFalse(v.is_visible('wxid_family', st), 'blacklist must win')
        self.assertFalse(v.is_visible('wxid_other', st))

    def test_empty_whitelist_fails_closed_and_aliases_are_not_keys(self):
        st = v.load_state({'readVisibility': 'whitelist', 'whitelistEntries': [],
                           'blacklistEntries': []})
        self.assertFalse(v.is_visible('wxid_any', st))
        # Entries are canonical wxid; a display-name string is never treated as a
        # chat identity, so a config called displayName cannot accidentally match
        # a different chat whose id happens to contain it.
        st2 = v.load_state({'readVisibility': 'blacklist', 'blacklistEntries': ['联系人A']})
        self.assertTrue(v.is_visible('wxid_contact_a', st2))
        self.assertFalse(v.is_visible('联系人A', st2))

    def test_mode_aliases_and_invalid_values(self):
        self.assertEqual(v.normalize_mode('block'), 'blacklist')
        self.assertEqual(v.normalize_mode('allow'), 'whitelist')
        self.assertEqual(v.normalize_mode('weird'), 'off')


if __name__ == '__main__':
    unittest.main()
