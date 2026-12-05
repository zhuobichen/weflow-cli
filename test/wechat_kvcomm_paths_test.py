#!/usr/bin/env python3
"""kvcomm 目录发现的回归测试（issue #21）。

为什么需要这一条：路径写错时**没有任何东西会红**——`_kvcomm_dirs()` 只是返回几条
不存在的路径，`find_uin_candidates()` 拿到空列表，最后报的是"客户端换了密钥推导"。
2026-12-05 在真机（macOS Ventura + 微信 4.2.1）上就是这么被误诊的，
所以这里把**两个平台的真实布局**都钉成断言，用临时目录造结构，不依赖本机有没有装微信。

断言的四件事：
1. macOS 走沙箱容器 `~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data`；
2. macOS 真机**只有 net / ilink，没有 net_1** —— 缺 net_1 不能被当成"没找到"；
3. Windows 仍走 `%APPDATA%\\Tencent\\xwechat`（不能为了修 mac 把 windows 弄坏）；
4. `only_existing` / `first_kvcomm_dir` 只给真实存在的目录（调用方要 `listdir`）。
"""
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'scripts'))

import _wxpaths as wx  # noqa: E402


class AppDataRootTests(unittest.TestCase):
    def test_macos_roots_point_into_the_sandbox_container(self):
        home = pathlib.Path('/Users/example')
        roots = wx.app_data_roots(home=home, platform_name='darwin')
        self.assertIn(
            home / 'Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data',
            roots)
        # 旧/变体包名也要留，否则那类用户就是"找不到 kvcomm"
        self.assertIn(
            home / 'Library/Containers/com.tencent.WeChat/Data/Documents/app_data',
            roots)

    def test_windows_root_still_uses_appdata_tencent_xwechat(self):
        home = pathlib.Path('C:/Users/example')
        roots = wx.app_data_roots(home=home, appdata='C:/Users/example/AppData/Roaming', platform_name='win32')
        self.assertEqual(roots[0], pathlib.Path('C:/Users/example/AppData/Roaming/Tencent/xwechat'))

    def test_linux_root_does_not_leak_into_macos(self):
        home = pathlib.Path('/Users/example')
        roots = wx.app_data_roots(home=home, platform_name='darwin')
        self.assertNotIn(home / 'Tencent/xwechat', roots)


class KvcommDirTests(unittest.TestCase):
    def _make_macos_layout(self, home, shards):
        app_data = home / 'Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data'
        for shard in shards:
            kv = app_data / shard / 'kvcomm'
            kv.mkdir(parents=True)
            (kv / 'key_135792468_1_v2.statistic').write_text('')
        return app_data

    def test_macos_real_layout_net_and_ilink_without_net_1(self):
        """真机只有 net / ilink：两个都要出现，且不能因为缺 net_1 就判失败。"""
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            app_data = self._make_macos_layout(home, ['net', 'ilink'])
            existing = wx.kvcomm_dirs(home=home, platform_name='darwin', only_existing=True)
            self.assertEqual(
                sorted(p.parent.name for p in existing), ['ilink', 'net'])
            # 字面候选里仍然保留 net_1（Windows 分片），但它不在 existing 里
            literal = wx.kvcomm_dirs(home=home, platform_name='darwin')
            self.assertIn(app_data / 'net_1' / 'kvcomm', literal)
            self.assertNotIn(app_data / 'net_1' / 'kvcomm', existing)

    def test_unknown_shard_directory_is_discovered_by_scanning(self):
        """用户在非常规分片（net_2）上装时，扫一层子目录能自己发现，不靠平台名猜。"""
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            app_data = self._make_macos_layout(home, ['net_2'])
            existing = wx.kvcomm_dirs(home=home, platform_name='darwin', only_existing=True)
            self.assertIn(app_data / 'net_2' / 'kvcomm', existing)

    def test_first_kvcomm_dir_is_none_when_nothing_exists(self):
        """一条都不存在时必须给 None——调用方据此报"找不到"，而不是拿字面路径去 listdir。"""
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            self.assertIsNone(wx.first_kvcomm_dir(home=home, platform_name='darwin'))

    def test_first_kvcomm_dir_returns_the_existing_one(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            app_data = self._make_macos_layout(home, ['net'])
            self.assertEqual(wx.first_kvcomm_dir(home=home, platform_name='darwin'),
                             app_data / 'net' / 'kvcomm')


class CallerWiringTests(unittest.TestCase):
    """两个调用方都要真的走这份解析——否则测试全绿而线上仍然是 Windows 路径。"""

    def test_media_export_uses_shared_resolver(self):
        import media_export
        self.assertIs(media_export.kvcomm_dirs, wx.kvcomm_dirs)

    def test_export_chat_html_uses_shared_resolver(self):
        import export_chat_html
        self.assertIs(export_chat_html.first_kvcomm_dir, wx.first_kvcomm_dir)

    def test_media_export_kvcomm_dirs_matches_platform_resolution(self):
        """`media_export._kvcomm_dirs()` 是 `kvcomm_dirs()` 的薄包装，不能各自维护一份。"""
        import media_export
        self.assertEqual(
            [str(p) for p in media_export._kvcomm_dirs()],
            [str(p) for p in wx.kvcomm_dirs()])


if __name__ == '__main__':
    unittest.main()
