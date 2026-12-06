"""sns stats 的"我发了多少条"要认得出连目录后缀的 wxid。

背景：`config.wxid` 是**账号目录名**（`wxid_xxx_4c8e`），而 `SnsTopItem_1.username` 存的是
**裸 wxid**（`wxid_xxx`）。2026-12-06 审计时发现两边直接相等比较会恒为 0 —— 本机缓存里恰好
没有自己的动态，所以这个 bug 不会自己冒出来；一旦用户发了朋友圈就会一直显示 0。
"""
import os
import sqlite3
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))


class SnsStatsTest(unittest.TestCase):
    def _db(self, tmp):
        path = os.path.join(tmp, 'sns.db')
        con = sqlite3.connect(path)
        con.execute('CREATE TABLE SnsTopItem_1 (tid TEXT, username TEXT, summary TEXT, create_time INTEGER)')
        rows = [
            ('t1', 'wxid_me', 'a', 1),
            ('t2', 'wxid_me', 'b', 2),
            ('t3', 'wxid_friend', 'c', 3),
        ]
        con.executemany('INSERT INTO SnsTopItem_1 VALUES (?,?,?,?)', rows)
        con.commit()
        return con

    def test_dir_suffixed_wxid_matches_bare_username(self):
        import nt_decrypt as m
        with tempfile.TemporaryDirectory() as tmp:
            con = self._db(tmp)
            r = m.get_sns_stats(con.cursor(), 'wxid_me_4c8e')
            con.close()
        self.assertTrue(r['success'], r)
        self.assertEqual(r['data']['myPosts'], 2, '带 _4c8e 后缀也要能数到自己的 2 条')
        self.assertEqual(r['data']['totalPosts'], 3)
        self.assertEqual(r['data']['totalFriends'], 2)

    def test_without_suffix_still_works(self):
        import nt_decrypt as m
        with tempfile.TemporaryDirectory() as tmp:
            con = self._db(tmp)
            r = m.get_sns_stats(con.cursor(), 'wxid_me')
            con.close()
        self.assertEqual(r['data']['myPosts'], 2)

    def test_zero_own_posts_is_reported_as_zero_not_none(self):
        import nt_decrypt as m
        with tempfile.TemporaryDirectory() as tmp:
            con = self._db(tmp)
            r = m.get_sns_stats(con.cursor(), 'wxid_stranger_abcd')
            con.close()
        self.assertEqual(r['data']['myPosts'], 0)


if __name__ == '__main__':
    unittest.main()
