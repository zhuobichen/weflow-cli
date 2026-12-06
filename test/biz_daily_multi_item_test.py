"""一条群发消息里**所有**图文都要收下（EXP-048）。

钉住一个生产环境实测的 bug：`extract_article_info` 只取第一个 `<title>`/`<url>`，
而公众号一次群发可以带 1–8 篇（结构上是若干个 `<item>`，同一 `mid` 下 `idx=1..N`）。

2026-12-06 在服务器库上实测（一天的量）：
  - 326 条消息 → 按 URL 去重后 848 篇文章
  - 只取第一篇的实现拿到 285 篇 = 32%
  稳定每天只覆盖 32–34%，漏掉约 1,100 篇/天。

这些用例只用合成的 XML，不含任何真实数据。
"""
import sys
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))

import biz_daily  # noqa: E402


def appmsg(items, *, top_title=None, top_url=None):
    """拼一条群发消息的 XML；items 是 [(title, url), ...]。"""
    if top_title is None and items:
        top_title, top_url = items[0]
    blocks = ''.join(
        '<item><title><![CDATA[%s]]></title><url><![CDATA[%s]]></url></item>' % (t, u)
        for t, u in items
    )
    return (
        '<msg><appmsg appid="" sdkver="0">'
        '<title><![CDATA[%s]]></title>'
        '<des><![CDATA[摘要]]></des>'
        '<type>5</type>'
        '<url><![CDATA[%s]]></url>'
        '<mmreader>%s</mmreader>'
        '</appmsg></msg>' % (top_title, top_url, blocks)
    )


class MultiItemTests(unittest.TestCase):
    def test_four_item_push_yields_four_articles(self):
        """一条 4 图文推送必须产出 4 篇，而不是 1 篇。"""
        urls = [
            'http://mp.weixin.qq.com/s?__biz=MzA&mid=100&idx=1&sn=a',
            'http://mp.weixin.qq.com/s?__biz=MzA&mid=100&idx=2&sn=b',
            'http://mp.weixin.qq.com/s?__biz=MzA&mid=100&idx=3&sn=c',
            'http://mp.weixin.qq.com/s?__biz=MzA&mid=100&idx=4&sn=d',
        ]
        titles = ['第一篇', '第二篇', '第三篇', '第四篇']
        xml = appmsg(list(zip(titles, urls)))

        infos = biz_daily.extract_article_infos(xml.encode('utf-8'))

        self.assertEqual(len(infos), 4)
        self.assertEqual([i['title'] for i in infos], titles)
        self.assertEqual([i['url'] for i in infos], urls)

    def test_top_level_copy_of_first_item_is_not_double_counted(self):
        """顶层 <appmsg> 常重复第一篇；不能因此多算一篇。"""
        items = [
            ('甲', 'http://mp.weixin.qq.com/s?idx=1'),
            ('乙', 'http://mp.weixin.qq.com/s?idx=2'),
        ]
        xml = appmsg(items)
        infos = biz_daily.extract_article_infos(xml.encode('utf-8'))
        self.assertEqual(len(infos), 2)

    def test_single_item_push_still_yields_one(self):
        xml = appmsg([('只有一篇', 'http://mp.weixin.qq.com/s?idx=1')])
        infos = biz_daily.extract_article_infos(xml.encode('utf-8'))
        self.assertEqual(len(infos), 1)
        self.assertEqual(infos[0]['title'], '只有一篇')

    def test_message_without_item_tags_falls_back_to_whole_xml(self):
        """老格式没有 <item>，仍要能取到顶层那一篇。"""
        xml = (
            '<msg><appmsg><title><![CDATA[无 item 的老格式]]></title>'
            '<url><![CDATA[http://mp.weixin.qq.com/s?idx=1]]></url></appmsg></msg>'
        )
        infos = biz_daily.extract_article_infos(xml.encode('utf-8'))
        self.assertEqual(len(infos), 1)
        self.assertEqual(infos[0]['title'], '无 item 的老格式')

    def test_top_level_article_is_kept_when_it_is_not_item_one(self):
        """顶层那一篇常是独立的一篇（不是 item[0] 的重复），不能漏。

        2026-12-06 结构化解析实测：12-05 顶层 326 篇 + item 里 527 篇 = 853 条路径，
        去重后 850 篇。只解析 item 会丢掉每条消息的第一篇。
        """
        xml = (
            '<msg><appmsg><title><![CDATA[顶层独立篇]]></title><type>5</type>'
            '<url><![CDATA[http://mp.weixin.qq.com/s?top]]></url>'
            '<mmreader><category>'
            '<item><title><![CDATA[item 里的一篇]]></title>'
            '<url><![CDATA[http://mp.weixin.qq.com/s?item1]]></url></item>'
            '</category></mmreader></appmsg></msg>'
        )
        infos = biz_daily.extract_article_infos(xml.encode('utf-8'))
        self.assertEqual(len(infos), 2)
        self.assertEqual([i['title'] for i in infos], ['顶层独立篇', 'item 里的一篇'])

    def test_single_article_api_keeps_first(self):
        """兼容签名 `extract_article_info` 仍返回第一篇。"""
        items = [
            ('第一篇', 'http://mp.weixin.qq.com/s?idx=1'),
            ('第二篇', 'http://mp.weixin.qq.com/s?idx=2'),
        ]
        info = biz_daily.extract_article_info(appmsg(items).encode('utf-8'))
        self.assertEqual(info['title'], '第一篇')

    def test_empty_input_returns_empty(self):
        self.assertEqual(biz_daily.extract_article_infos(b''), [])
        info = biz_daily.extract_article_info(b'')
        self.assertEqual(info['title'], '')


class SystemAccountTests(unittest.TestCase):
    """系统通知号不能被当成公众号混进日报。"""

    def test_notifymessage_is_excluded(self):
        self.assertIn('notifymessage', biz_daily.SYSTEM_ACCOUNTS)

    def test_real_accounts_are_not_excluded(self):
        # 非 gh_ 前缀的真实公众号用户名（占位符代替真名）；它们必须留在枚举结果里。
        for user in ('example_publisher', 'sample_app', 'custom_name_01', 'gh_0000000000'):
            self.assertNotIn(user, biz_daily.SYSTEM_ACCOUNTS)


class ArticleIdentityTests(unittest.TestCase):
    """同一篇文章的 url 会带不同的 chksm，身份不能拿整条 url 当键。

    2026-12-06 实测：一条群发的顶层 url 与 item 里第一篇只有 `chksm` 不同，
    按整条 url 去重会把同一篇算成两篇 —— 12-05 因此多出 318 条重复。
    """

    BASE = 'http://mp.weixin.qq.com/s?__biz=MzA5&mid=2247&idx=1&sn=abc&scene=0&xtrack=1'

    def test_same_article_with_different_chksm_has_one_identity(self):
        a = self.BASE + '&chksm=aaaa#rd'
        b = self.BASE + '&chksm=bbbb#rd'
        self.assertEqual(biz_daily.article_identity(a), biz_daily.article_identity(b))

    def test_different_idx_are_different_articles(self):
        a = self.BASE
        b = self.BASE.replace('idx=1', 'idx=2')
        self.assertNotEqual(biz_daily.article_identity(a), biz_daily.article_identity(b))

    def test_top_level_and_item_copy_dedupe_to_one(self):
        """一条消息里顶层与 item 是同一篇（chksm 不同）时只能算一篇。"""
        top = self.BASE + '&chksm=aaaa#rd'
        item = self.BASE + '&chksm=bbbb#rd'
        xml = (
            '<msg><appmsg><title><![CDATA[同一篇]]></title><type>5</type>'
            '<url><![CDATA[%s]]></url>'
            '<mmreader><category>'
            '<item><title><![CDATA[同一篇]]></title><url><![CDATA[%s]]></url></item>'
            '</category></mmreader></appmsg></msg>'
        ) % (top, item)
        infos = biz_daily.extract_article_infos(xml.encode('utf-8'))
        self.assertEqual(len(infos), 1)

    def test_non_wechat_url_falls_back_to_itself(self):
        self.assertEqual(biz_daily.article_identity('https://example.com/a#x'),
                         'https://example.com/a')


class ArticleIdentityEdgeTests(unittest.TestCase):
    def test_empty_url_has_empty_identity(self):
        self.assertEqual(biz_daily.article_identity(''), '')


if __name__ == '__main__':
    unittest.main()
