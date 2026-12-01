"""rag_chat 的纯逻辑：format_context / build_prompt（EXP-043）。

这两块直接决定「答案的事实性」——脚本自己的注释里写着：空结果被说成「知识库没有」
而不是「这条线没有」，就是事实性错误。所以这里钉住三件事：
  1. 空结果必须带上**是哪条线**，且不能说成"知识库"；
  2. article / chat / 未知类型各自的形状；
  3. 正文截断到 500（超长文本不能整段塞进 prompt）。
"""
import sys
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
import rag_chat  # noqa: E402


class FormatContextTests(unittest.TestCase):
    def test_empty_says_which_line(self):
        out = rag_chat.format_context([], 'chat')
        self.assertIn(rag_chat.line_label('chat'), out)
        self.assertIn('没找到', out)
        # **不能说成"知识库没有"**——那是错的事实
        self.assertNotIn('知识库', out)

    def test_empty_all_line(self):
        out = rag_chat.format_context([], 'all')
        self.assertIn(rag_chat.line_label('all'), out)

    def test_article_shape(self):
        out = rag_chat.format_context([{
            'type': 'article', 'date': '2026-09-01', 'topic': 'AI',
            'title': '标题甲', 'text': '正文乙',
        }])
        self.assertIn('公众号文章', out)  # 类型标记在（输出是人读的中文，不是 type 字段）
        self.assertIn('标题甲', out)
        self.assertIn('正文乙', out)

    def test_chat_shape(self):
        out = rag_chat.format_context([{
            'type': 'chat', 'talker': '甲', 'time': '2026-09-01 10:00', 'text': '你好',
        }])
        self.assertIn('甲', out)
        self.assertIn('你好', out)

    def test_text_truncated_to_500(self):
        out = rag_chat.format_context([
            {'type': 'chat', 'talker': '甲', 'time': 't', 'text': 'x' * 900}])
        self.assertIn('x' * 500, out)
        self.assertNotIn('x' * 501, out)

    def test_unknown_type_falls_back(self):
        out = rag_chat.format_context([{'text': '无类型内容'}])
        self.assertIn('无类型内容', out)


class BuildPromptTests(unittest.TestCase):
    def test_without_history_has_no_history_section(self):
        p = rag_chat.build_prompt('问题甲', [], None, 'all')
        self.assertNotIn('对话历史', p)
        self.assertIn('问题甲', p)

    def test_with_history_includes_section(self):
        p = rag_chat.build_prompt('问题甲', [], [{'question': 'q1', 'answer': 'a1'}], 'all')
        self.assertIn('对话历史', p)
        self.assertIn('q1', p)
        self.assertIn('a1', p)

    def test_history_keeps_last_six(self):
        hist = [{'question': 'q%d' % i, 'answer': 'a%d' % i} for i in range(10)]
        p = rag_chat.build_prompt('问题甲', [], hist, 'all')
        self.assertIn('q9', p)
        self.assertNotIn('q0', p)  # 只留最近 6 条（3 轮）


if __name__ == '__main__':
    unittest.main()
