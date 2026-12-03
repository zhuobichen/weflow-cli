"""补充索引的可检索文本抽取：纯函数，不碰真实库。"""
from __future__ import annotations

import importlib.util
import pathlib
import sys
import unittest

SCRIPTS = pathlib.Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('msg_index', SCRIPTS / 'msg_index.py')
mi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mi)


class ExtractTest(unittest.TestCase):
    def test_plain_text(self):
        text, kind = mi.extract_text('晚上七点开会')
        self.assertEqual(kind, '文本')
        self.assertEqual(text, '晚上七点开会')

    def test_file_message_keeps_filename(self):
        # 这一条是"按文件名找文件"的基础：微信 FTS 不索引它，补充索引必须留下文件名
        raw = '<msg><appmsg><title>行测-试卷.pdf</title><type>6</type></appmsg></msg>'
        text, kind = mi.extract_text(raw)
        self.assertEqual(kind, '文件')
        self.assertIn('行测-试卷.pdf', text)

    def test_link_and_chat_record_kinds(self):
        link = '<msg><appmsg><title>某篇文章</title><type>5</type></appmsg></msg>'
        record = '<msg><appmsg><title>群聊的聊天记录</title><type>19</type></appmsg></msg>'
        self.assertEqual(mi.extract_text(link)[1], '链接')
        self.assertEqual(mi.extract_text(record)[1], '聊天记录')

    def test_pure_media_gets_kind_so_it_is_still_findable(self):
        # 图片没有可抽的文本，但仍要进索引：让"图片"这类词能定位到它
        for raw, want in (('<msg><img src="x"/></msg>', '图片'),
                          ('<msg><videomsg/></msg>', '视频'),
                          ('<msg><voicemsg/></msg>', '语音')):
            text, kind = mi.extract_text(raw)
            self.assertEqual(kind, want)
            self.assertEqual(text, '')

    def test_empty_is_blank(self):
        self.assertEqual(mi.extract_text(b'')[1], '空')

    def test_long_text_is_capped(self):
        text, _ = mi.extract_text('字' * 9000)
        self.assertLessEqual(len(text), 4000)


class PathTest(unittest.TestCase):
    def test_index_path_honours_override(self):
        import os
        old = os.environ.get('WEFLOW_INDEX_DIR')
        os.environ['WEFLOW_INDEX_DIR'] = str(SCRIPTS.parent / 'tmp_test' / 'idx-unit')
        try:
            self.assertTrue(mi.index_path().endswith('search-index.db'))
        finally:
            if old is None:
                os.environ.pop('WEFLOW_INDEX_DIR', None)
            else:
                os.environ['WEFLOW_INDEX_DIR'] = old


if __name__ == '__main__':
    unittest.main()
