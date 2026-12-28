"""日报阅读器 v2 版式 + 日报邮件：栏目/正文/笔记入口/紧凑上限/分组/告警/长信（江上晨读，合成数据）。

来源：weflow-daily-read-v2 checks/test_edition.py；不联网、不读真实数据。
"""
import sys,unittest,tempfile
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/'scripts'))
import generate_html as reader
import daily_mail as mail

def row(i):
    return dict(title=f'材料〈{i}〉 & <样本>',time='12:38',source='自然簿',url=f'https://example.invalid/{i}',summary='一段试读',relevance='高')

class Edition(unittest.TestCase):
    def test_reader(self):
        page=reader.generate_html('2026-10-18',{},False,'<em>导读</em>')
        for text in ['class="landscape"', 'aria-label="搜索文章标题、来源或标签"', '&lt;em&gt;导读', 'id="unread-count"', 'id="fav-cards"']:
            self.assertIn(text,page)
    def test_article(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'article.html'
            reader.generate_article_viewer(str(path))
            s=path.read_text(encoding='utf-8')
            self.assertIn('data-edition="ink"',s)
            self.assertIn('initNotesUI()',s)
    def test_article_dedupes_real_markdown_h1(self):
        """真实日报 md 带 `# 标题` 且 frontmatter 有 title：页头已渲染标题，正文首个 h1 要去掉。"""
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'article.html'
            reader.generate_article_viewer(str(path))
            s=path.read_text(encoding='utf-8')
            self.assertIn(r"body = body.replace(/^\s*#\s+[^\n]*(?:\n+|$)/, '').trim();", s)

    def test_mail(self):
        data={'AI':[row(1)],'新闻':[row(i) for i in range(10,25)]}
        txt,page,count=mail.render('2026-10-18',data,{'AI':'<em>虚构</em>'})
        self.assertEqual(count,16)
        self.assertIn('本信列出 13 篇',page)
        self.assertIn('本信列出 13 篇',txt)
        self.assertIn('&lt;em&gt;虚构',page)
        self.assertNotIn('<样本>',page)
        self.assertIn('https://example.invalid/21',txt)
        self.assertNotIn('https://example.invalid/22',page)
        self.assertEqual(len(mail.articles_in_email(data)),13)
        self.assertIn('daily-server --date 2026-10-18 --open',txt)
        self.assertNotRegex(page.lower(),r'<(img|script|iframe|form|link|svg)\b')
    def test_clusters(self):
        a,b=row(1),row(2)
        b.update(url='',relevance='',summary='')
        txt,page,_=mail.render('2026-10-18',{'AI':[a,b]}, {},{a['url']:'https://github.com/example/alpha'}, {'AI':[('乙组',[b]),('甲组',[a])]})
        self.assertLess(page.index('乙组'),page.index('甲组'))
        self.assertIn('https://github.com/example/alpha',page)
        self.assertNotIn('href=""',page)
        self.assertIn('乙组',txt)
    def test_notice(self):
        self.assertTrue(hasattr(mail,"_mail_notice"),"notice renderer unavailable")
        _,page,_=mail.render('2026-10-18',{'AI':[row(1)]},{})
        page=mail._mail_notice(page,'低量 <提醒>')
        self.assertTrue(page.startswith('<!doctype html>'))
        self.assertLess(page.index('<body'),page.index('低量 &lt;提醒&gt;'))
        self.assertLess(page.index('低量 &lt;提醒&gt;'),page.index('材料〈1〉'))
    def test_long_mail(self):
        data={'AI':[row(i) for i in range(100)]}
        for r in data['AI']:
            r.update(summary='示例内容'*60)
        txt,page,total=mail.render('2026-10-18',data,{})
        self.assertIn('材料〈99〉',page)
        self.assertIn('材料〈99〉',txt)
        self.assertEqual(page.count('border:1px solid #eef0f3'),100)
        self.assertEqual(total,100)
if __name__=='__main__':unittest.main()
