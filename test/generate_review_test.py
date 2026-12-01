"""generate_review.scan_today_articles 的扫描契约（EXP-046）。

它是"学习回顾"的取数入口：扫某一天的文章目录、解析 frontmatter、提取摘要。
四个「跳过」规则都不显然，所以逐个钉住：日期目录不存在、README.md、`.` 开头、无 frontmatter。
"""
import sys
import pathlib
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
import generate_review  # noqa: E402

NL = chr(10)


def article(title='标题甲', source='公众号乙', topic='AI', summary='摘要丙'):
    return (
        '---' + NL
        + 'title: ' + title + NL
        + 'source: ' + source + NL
        + 'topic: ' + topic + NL
        + '---' + NL + NL
        + '## AI 摘要' + NL + NL
        + summary + NL
    )


class ScanTodayArticlesTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = pathlib.Path(self._tmp.name)
        self.day = self.tmp / '2026-09-01'
        self.day.mkdir()

    def tearDown(self):
        self._tmp.cleanup()

    def scan(self, date='2026-09-01'):
        return generate_review.scan_today_articles(date, source=str(self.tmp))

    def test_missing_dir_returns_empty(self):
        self.assertEqual(self.scan('1999-01-01'), [])

    def test_one_article(self):
        (self.day / 'a.md').write_text(article(), encoding='utf-8')
        got = self.scan()
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0]['title'], '标题甲')
        self.assertEqual(got[0]['source'], '公众号乙')
        self.assertEqual(got[0]['topic'], 'AI')
        self.assertIn('摘要丙', got[0]['summary'])

    def test_readme_skipped(self):
        (self.day / 'README.md').write_text(article(title='不该出现'), encoding='utf-8')
        (self.day / 'a.md').write_text(article(title='应该出现'), encoding='utf-8')
        self.assertEqual([x['title'] for x in self.scan()], ['应该出现'])

    def test_dotfile_skipped(self):
        (self.day / '.hidden.md').write_text(article(title='隐藏页'), encoding='utf-8')
        (self.day / 'a.md').write_text(article(title='正常页'), encoding='utf-8')
        self.assertEqual([x['title'] for x in self.scan()], ['正常页'])

    def test_no_frontmatter_skipped(self):
        (self.day / 'nofm.md').write_text('## AI 摘要' + NL + NL + '没有 frontmatter' + NL, encoding='utf-8')
        self.assertEqual(self.scan(), [])

    def test_summary_truncated_to_300(self):
        (self.day / 'long.md').write_text(article(summary='x' * 600), encoding='utf-8')
        self.assertLessEqual(len(self.scan()[0]['summary']), 300)


if __name__ == '__main__':
    unittest.main()
