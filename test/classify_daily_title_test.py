"""classify_daily.extract_title_from_file 的取标题契约（EXP-047）。

钉住一个真实 bug：重建 README 时原来取 `fh.readline()`（第一行），而这批 md 的第一行是
frontmatter 的 `---`，于是整份日报的每个条目都变成 `1. [---](./AI/xxx.md)`——标题全空，
条目没法看出是哪篇。
"""
import sys
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
import classify_daily  # noqa: E402

NL = chr(10)


def md(frontmatter=None, body=''):
    text = ''
    if frontmatter is not None:
        text += '---' + NL + frontmatter + NL + '---' + NL + NL
    return text + body


class ExtractTitleTests(unittest.TestCase):
    def test_first_line_dash_is_not_title(self):
        # **这就是那个 bug**：第一行是 `---`，不能当标题
        text = md('title: 真标题', '正文' + NL)
        self.assertEqual(classify_daily.extract_title_from_file(text, '文件名'), '真标题')
        self.assertNotEqual(classify_daily.extract_title_from_file(text, '文件名'), '---')

    def test_quotes_stripped(self):
        text = md('title: "带引号的标题"', '原文' + NL)
        self.assertEqual(classify_daily.extract_title_from_file(text), '带引号的标题')

    def test_heading_when_no_frontmatter(self):
        text = '# 从正文取的标题' + NL + NL + '正文' + NL
        self.assertEqual(classify_daily.extract_title_from_file(text), '从正文取的标题')

    def test_fallback_to_stem(self):
        text = '没有任何标题' + NL
        self.assertEqual(classify_daily.extract_title_from_file(text, '文件名甲'), '文件名甲')

    def test_frontmatter_wins_over_heading(self):
        text = md('title: frontmatter 标题', '# 正文标题' + NL)
        self.assertEqual(classify_daily.extract_title_from_file(text), 'frontmatter 标题')


if __name__ == '__main__':
    unittest.main()
