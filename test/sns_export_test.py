"""朋友圈归档导出的单元测试：XML 解析、媒体提取、日期边界、页面转义。

不依赖真实 sns.db：直接喂合成 XML。
"""
from __future__ import annotations

import importlib.util
import pathlib
import shutil
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SCRIPTS = HERE.parent / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('sns_export', SCRIPTS / 'sns_export.py')
se = importlib.util.module_from_spec(spec)
spec.loader.exec_module(se)

POST = """<TimelineObject>
  <id>123</id>
  <username>wxid_demo</username>
  <createTime>1700000000</createTime>
  <contentDesc>今天下雨了</contentDesc>
  <mediaList count="2">
    <media><id>1</id><url type="1">https://example.invalid/a.jpg</url><thumb>https://example.invalid/a_t.jpg</thumb></media>
    <media><id>2</id><url type="1">https://example.invalid/b.jpg</url></media>
  </mediaList>
</TimelineObject>"""


class ParsePostTest(unittest.TestCase):
    def test_fields_and_media(self):
        p = se.parse_post(POST)
        self.assertEqual(p['time'], 1700000000)
        self.assertEqual(p['author'], 'wxid_demo')
        self.assertEqual(p['text'], '今天下雨了')
        self.assertEqual(len(p['media']), 2)
        self.assertEqual(p['media'][0]['url'], 'https://example.invalid/a.jpg')
        self.assertEqual(p['media'][0]['thumb'], 'https://example.invalid/a_t.jpg')
        self.assertEqual(p['media'][1]['thumb'], '')

    def test_missing_create_time_is_skipped(self):
        """没有 createTime 的动态不能算进来（否则会排在最前面污染时间线）。"""
        self.assertIsNone(se.parse_post('<TimelineObject><id>1</id></TimelineObject>'))

    def test_empty_content_is_skipped(self):
        self.assertIsNone(se.parse_post(''))

    def test_malformed_xml_falls_back_to_regex(self):
        broken = ('<TimelineObject><username>wxid_x</username>'
                  '<createTime>1700000001</createTime>'
                  '<contentDesc>半截')  # 没有闭合
        p = se.parse_post(broken)
        self.assertIsNotNone(p)
        self.assertEqual(p['time'], 1700000001)
        self.assertEqual(p['author'], 'wxid_x')

    def test_text_only_post_has_no_media(self):
        p = se.parse_post('<TimelineObject><username>u</username>'
                          '<createTime>1700000002</createTime><contentDesc>hi</contentDesc></TimelineObject>')
        self.assertEqual(p['media'], [])
        self.assertEqual(p['text'], 'hi')


class IndexTest(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix='sns-idx-'))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_escapes_and_lists_media(self):
        # 2026-12-09：页面改用昵称（wxid 不上页面），所以转义测试的输入换成昵称
        posts = [{'author': 'wxid_demo', 'nickname': '<作者>', 'timeText': '2026-01-01 00:00', 'text': '<b>正文</b>',
                  'media': [{'url': 'https://x.invalid/a.jpg', 'thumb': ''}]}]
        se.write_index(self.tmp, posts, ['说明一条'], {'generatedAt': '2026-01-01'})
        html = (self.tmp / 'index.html').read_text(encoding='utf-8')
        self.assertNotIn('<作者>', html)
        self.assertIn('&lt;作者&gt;', html)
        self.assertIn('https://x.invalid/a.jpg', html)
        self.assertIn('说明一条', html)

    def test_post_without_text_still_renders(self):
        posts = [{'author': 'u', 'timeText': '2026-01-01', 'text': '', 'media': []}]
        se.write_index(self.tmp, posts, [], {'generatedAt': 'x'})
        html = (self.tmp / 'index.html').read_text(encoding='utf-8')
        self.assertIn('class="post"', html)


class NicknameAndCsvTest(unittest.TestCase):
    """2026-12-09：昵称进产物、另出 posts.csv / posts.md。

    两条纪律：
    - **wxid 不摆在人读的产物里**：HTML/CSV/MD 优先昵称，拿不到写「（未知作者）」；
    - CSV 用标准库 csv + utf-8-sig（带 BOM），否则 Excel 双击打开中文乱码。
    """

    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix='sns-csv-'))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_parse_post_keeps_nickname(self):
        xml = POST.replace('<username>wxid_demo</username>',
                           '<username>wxid_demo</username><nickname>小王</nickname>')
        post = se.parse_post(xml)
        self.assertEqual(post['nickname'], '小王')

    def test_index_prefers_nickname_over_wxid(self):
        posts = [{'author': 'wxid_demo', 'nickname': '小王', 'timeText': '2026-01-01 00:00',
                  'text': '', 'media': []}]
        se.write_index(self.tmp, posts, [], {'generatedAt': 'x'})
        html = (self.tmp / 'index.html').read_text(encoding='utf-8')
        self.assertIn('小王', html)
        self.assertNotIn('wxid_demo', html, '人读的页面里不摆 wxid')

    def test_index_falls_back_without_leaking_id(self):
        posts = [{'author': 'wxid_demo', 'timeText': '2026-01-01', 'text': '', 'media': []}]
        se.write_index(self.tmp, posts, [], {'generatedAt': 'x'})
        html = (self.tmp / 'index.html').read_text(encoding='utf-8')
        self.assertIn('（未知作者）', html)
        self.assertNotIn('wxid_demo', html)

    def test_csv_has_bom_and_quotes_multiline_content(self):
        posts = [{'timeText': '2026-01-01 00:00', 'nickname': '小王',
                  'text': '第一行\n第二行,带逗号', 'media': [], 'likeCount': 1, 'commentCount': 0}]
        path = se._write_csv(self.tmp, posts)
        raw = path.read_bytes()
        self.assertEqual(raw[:3], b'\xef\xbb\xbf', 'UTF-8 BOM：Excel 打开中文不乱码')
        import csv as csvmod
        import io as iomod
        rows = list(csvmod.reader(iomod.StringIO(raw.decode('utf-8-sig'))))
        self.assertEqual(rows[0], ['time', 'author', 'content', 'media', 'files', 'likes', 'comments'])
        self.assertEqual(rows[1][1], '小王')
        self.assertIn('第二行,带逗号', rows[1][2], '含逗号与换行的正文必须被引号包住')

    def test_markdown_lists_each_post(self):
        posts = [{'timeText': '2026-01-01 00:00', 'nickname': '小王', 'text': '正文',
                  'media': [{'url': 'x'}], 'likeCount': 2, 'commentCount': 1}]
        path = se._write_md(self.tmp, posts, {'generatedAt': '2026-01-01'})
        text = path.read_text(encoding='utf-8')
        self.assertIn('## 2026-01-01 00:00 · 小王', text)
        self.assertIn('正文', text)
        self.assertIn('媒体 1', text)


class LocalMediaTest(unittest.TestCase):
    """`--media` 落盘之后，产物要指向**本地相对路径**而不是远程 URL。

    理由：远程地址会过期（`posts.json` 里那串 `http://...` 现在就已经打不开），
    归档的意义就是"几年后还能看"。渲染层只认 `mediaFiles`（文件名），拼 `media/` 前缀，
    这样整个归档目录搬走也不坏。
    """

    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix='sns-local-'))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_index_embeds_local_video_and_image(self):
        posts = [{'author': 'u', 'nickname': '小王', 'timeText': '2026-01-01',
                  'text': '', 'media': [{'url': 'https://x.invalid/a.jpg', 'thumb': ''}],
                  'mediaFiles': ['100_0.mp4', '100_1.jpg']}]
        se.write_index(self.tmp, posts, [], {'generatedAt': 'x'})
        html = (self.tmp / 'index.html').read_text(encoding='utf-8')
        self.assertIn('<video src="media/100_0.mp4"', html)
        self.assertIn('<img src="media/100_1.jpg"', html)
        self.assertNotIn(self.tmp.as_posix(), html, '页面里不该出现绝对路径')

    def test_csv_has_files_column_and_counts(self):
        posts = [{'timeText': '2026-01-01', 'nickname': '小王', 'text': '正文',
                  'media': [{'url': 'a'}, {'url': 'b'}], 'mediaFiles': ['x_0.jpg']}]
        path = se._write_csv(self.tmp, posts)
        import csv as csvmod
        import io as iomod
        rows = list(csvmod.reader(iomod.StringIO(path.read_bytes().decode('utf-8-sig'))))
        self.assertEqual(rows[0], ['time', 'author', 'content', 'media', 'files', 'likes', 'comments'])
        self.assertEqual(rows[1][3], '2', '媒体总数')
        self.assertEqual(rows[1][4], '1', '已落盘数')

    def test_markdown_mentions_landed_count(self):
        posts = [{'timeText': '2026-01-01', 'nickname': '小王', 'text': '正文',
                  'media': [{'url': 'a'}, {'url': 'b'}], 'mediaFiles': ['x_0.jpg']}]
        path = se._write_md(self.tmp, posts, {'generatedAt': '2026-01-01'})
        self.assertIn('媒体 2（已落盘 1）', path.read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()
