"""朋友圈 XML / 评论表的解析契约。

2026-12-06 把 sns 这块"补完"时定的几条边界，都钉在这里：

1. `media_count` 数的是**媒体条目**（几张图/几个视频），不是 `<ContentObject>` 标签数
   —— 一条动态通常只有 1 个 ContentObject，但里面可以有 9 张图。
2. 媒体条目即使 `URL` 为空也要保留（本地缓存常常只有 md5 和尺寸）。
3. 评论/点赞来自 `SnsMessage_tmp3`：`type=2` 是评论（有正文），`type=1` 是点赞（**没有正文**，
   不能拿 content 空当解析失败）。
4. `tid` / `feed_id` 是 19 位整数，**必须以字符串输出**（JS 的 JSON.parse 会截断）。
"""
import os
import sqlite3
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))

TWO_MEDIA_XML = '''<SnsDataItem><TimelineObject>
<id>14345129081097105933</id><username>wxid_author</username><createTime>1710072646</createTime>
<contentDesc>两条媒体</contentDesc>
<ContentObject><mediaList>
  <media><id>1</id><type>2</type><url type="1" md5="AAAA"><URL>http://a/1.jpg</URL></url>
    <size width="10" height="20"/><videoDuration>0</videoDuration></media>
  <media><id>2</id><type>6</type><url type="1" md5="BBBB"><URL></URL></url>
    <size width="30" height="40"/><videoDuration>5</videoDuration></media>
</mediaList></ContentObject>
<LocalExtraInfo><tid>14345129081097105933</tid><nickname>小明</nickname></LocalExtraInfo>
</TimelineObject></SnsDataItem>'''


class ParseSnsTest(unittest.TestCase):
    def test_media_count_is_item_count_not_object_count(self):
        import nt_decrypt as m
        r = m.parse_sns_content(TWO_MEDIA_XML)
        self.assertEqual(r['media_count'], 2, '两个 <media> 条目 → media_count 应该是 2')
        self.assertEqual(len(r['media']), 2)
        self.assertEqual(r['content'], '两条媒体')
        self.assertEqual(r['nickname'], '小明')
        self.assertEqual(r['object_id'], '14345129081097105933')

    def test_media_entry_kept_when_url_empty(self):
        import nt_decrypt as m
        media = m.parse_sns_media(TWO_MEDIA_XML)
        self.assertEqual(media[0]['url'], 'http://a/1.jpg')
        self.assertEqual(media[0]['md5'], 'aaaa')
        self.assertEqual((media[0]['width'], media[0]['height']), (10, 20))
        self.assertEqual(media[1]['url'], '', 'URL 为空也要留条目')
        self.assertEqual(media[1]['type'], 6)
        self.assertEqual(media[1]['video_duration'], 5)


class CommentsTest(unittest.TestCase):
    def _con(self, tmp):
        path = os.path.join(tmp, 'sns.db')
        con = sqlite3.connect(path)
        con.execute('CREATE TABLE SnsMessage_tmp3 (feed_id INTEGER, type INTEGER, create_time INTEGER,'
                    ' from_username TEXT, from_nickname TEXT, to_username TEXT, to_nickname TEXT,'
                    ' content TEXT, is_relative_me INTEGER)')
        rows = [
            (111, 2, 100, 'wxid_a', '甲', 'wxid_me', '我', '评论正文', 0),
            (111, 1, 101, 'wxid_b', '乙', '', '', '', 0),
            (222, 1, 102, 'wxid_c', '丙', '', '', '', 0),
            (111, 1, 103, 'wxid_d', '丁', '', '', '', 0),
        ]
        con.executemany('INSERT INTO SnsMessage_tmp3 VALUES (?,?,?,?,?,?,?,?,?)', rows)
        con.commit()
        return con

    def test_comments_and_likes_are_split_by_type(self):
        import nt_decrypt as m
        with tempfile.TemporaryDirectory() as tmp:
            con = self._con(tmp)
            agg = m.get_sns_comments(con.cursor())
            con.close()
        self.assertEqual(len(agg[111]['comments']), 1)
        self.assertEqual(agg[111]['comments'][0]['text'], '评论正文')
        self.assertEqual(agg[111]['comments'][0]['to_nickname'], '我')
        self.assertEqual(len(agg[111]['likes']), 2, 'type=1 是点赞，没有正文')
        self.assertEqual(agg[222]['likes'][0]['from_nickname'], '丙')
        self.assertEqual(agg[222]['comments'], [])

    def test_feed_filter_and_limit(self):
        import nt_decrypt as m
        with tempfile.TemporaryDirectory() as tmp:
            con = self._con(tmp)
            only = m.get_sns_comments(con.cursor(), feed_ids=[222])
            limited = m.get_sns_comments(con.cursor(), feed_ids=[111], limit=1)
            con.close()
        self.assertEqual(list(only.keys()), [222])
        self.assertEqual(len(limited[111]['comments']) + len(limited[111]['likes']), 1)


if __name__ == '__main__':
    unittest.main()
