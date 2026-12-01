"""opinion_timeline.parse_md 的解析契约（EXP-046）。

它做的是"一篇 md → 一条观点"，而且**解析不出来就返回 None**（不让一篇坏文件毁掉整条
时间线）。所以这里钉住：正常解析、引号去除、无 frontmatter、摘要截断、坏文件。
"""
import sys
import pathlib
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
import opinion_timeline  # noqa: E402

NL = chr(10)


class ParseMdTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = pathlib.Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def write(self, name, text):
        p = self.tmp / name
        p.write_text(text, encoding='utf-8')
        return p

    def test_frontmatter_and_summary(self):
        text = (
            '---' + NL
            + 'title: 标题甲' + NL
            + 'source: 公众号乙' + NL
            + 'date: 2026-09-01' + NL
            + 'relevance: 高' + NL
            + 'topic: AI' + NL
            + 'url: https://example.com/x' + NL
            + '---' + NL + NL
            + '## AI 摘要' + NL + NL
            + '这是摘要内容。' + NL
        )
        got = opinion_timeline.parse_md(self.write('a.md', text))
        self.assertEqual(got['title'], '标题甲')
        self.assertEqual(got['source'], '公众号乙')
        self.assertEqual(got['date'], '2026-09-01')
        self.assertEqual(got['topic'], 'AI')
        self.assertIn('这是摘要内容', got['summary'])

    def test_quotes_stripped(self):
        text = '---' + NL + 'title: "带引号的标题"' + NL + '---' + NL + NL + '## AI 摘要' + NL + NL + '正文' + NL
        self.assertEqual(opinion_timeline.parse_md(self.write('b.md', text))['title'], '带引号的标题')

    def test_no_frontmatter_still_finds_summary(self):
        text = '## AI 摘要' + NL + NL + '没有 frontmatter 也有摘要。' + NL
        got = opinion_timeline.parse_md(self.write('c.md', text))
        self.assertEqual(got['title'], '')
        self.assertIn('没有 frontmatter 也有摘要', got['summary'])

    def test_summary_truncated_to_200(self):
        text = '---' + NL + 'title: t' + NL + '---' + NL + NL + '## AI 摘要' + NL + NL + ('x' * 400) + NL
        self.assertLessEqual(len(opinion_timeline.parse_md(self.write('d.md', text))['summary']), 200)

    def test_bad_file_returns_none(self):
        self.assertIsNone(opinion_timeline.parse_md(self.tmp / '不存在.md'))


if __name__ == '__main__':
    unittest.main()
