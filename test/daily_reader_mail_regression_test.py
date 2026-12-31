"""WF27-18 / D-294：本地日报阅读器与邮件回归（合成数据，不联网）。

覆盖 7 月验收面：
- 三种宽度（手机 ≤640 / 窄屏桌面 ≤820 / 宽屏 ≥1190/1250）的响应式规则与阅读行长约束；
- 已读识别**不依赖颜色**：文字「未读/已读」+ 圆点/对勾图形 + 卡片轮廓，且 localStorage 持久化；
- 回退：文章页「← 返回日报」、列表筛选（未读/已读）、滚动位置、专题标签与已读标识保留（session/localStorage + pageshow）；
- 关图/加载失败：正文不依赖图片；文章配图失败替换为「配图暂不可用」；列表小图失败移除；邮件纯表格无图片；
- 减少动画：两页均有 prefers-reduced-motion:reduce 兜底 + JS 即时滚动 + 动画仅在 no-preference 下；
- 原文入口：文章页来源/时间/「阅读原文 ↗」（新窗口 noopener）；邮件标题链接 + 纯文本 URL + 本地阅读器兜底命令。

只读生成结果做回归，不启动浏览器；真实三宽度/5 人试用由负责人 WF27-19 执行（见 docs/ops/2027-18-reader-mail-regression.md）。
"""
from __future__ import annotations

import html
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path.cwd() / 'scripts'))
import generate_html as reader  # noqa: E402
import daily_mail as mail  # noqa: E402

DATE = '2026-10-18'
ARTICLE_A = '''---
title: "合成样刊：有原文的文章"
source: "合成来源"
tags: ["阅读", "回归"]
---
# 合成样刊：有原文的文章

> 来源：合成来源  
> 时间：2026-10-18 09:30  
> 原文：[阅读原文](https://example.invalid/a1)

---

## AI 摘要

【核心观点】这是摘要正文。

## 正文

正文第一段，包含**加粗**与 [链接](https://example.invalid/ref)。

![示意图](https://mmbiz.qpic.cn/sample/a.jpg)

正文第二段，用来验证图片失败后仍可读完。
'''

ARTICLE_B = '''---
title: "无原文无图"
source: "另一来源"
tags: ["阅读"]
---
# 无原文无图

> 来源：另一来源  
> 时间：2026-10-18 08:10  

---

## AI 摘要

【核心观点】无图文章也能读。

## 正文

没有图片也没有原文链接，仍然可以读。
'''


def build_reader() -> tuple[str, str]:
    with tempfile.TemporaryDirectory() as tmp:
        day = Path(tmp) / 'biz-daily' / DATE
        (day / 'AI').mkdir(parents=True)
        (day / 'AI' / 'a.md').write_text(ARTICLE_A, encoding='utf-8')
        (day / 'AI' / 'b.md').write_text(ARTICLE_B, encoding='utf-8')
        topics = reader.collect_articles(str(day))
        lst = reader.generate_html(DATE, topics, False, '<em>合成导读</em>')
        art_path = Path(tmp) / 'article.html'
        reader.generate_article_viewer(str(art_path))
        art = art_path.read_text(encoding='utf-8')
    return lst, art


class ReaderRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.list_html, cls.article_html = build_reader()

    # ---- 三种宽度 ----
    def test_three_widths_responsive_layout(self):
        lst, art = self.list_html, self.article_html
        # 移动视口
        for page in (lst, art):
            self.assertIn('name="viewport"', page)
            self.assertIn('width=device-width, initial-scale=1.0', page)
        # 列表：默认 / 窄屏桌面 ≤820 / 手机 ≤640 / 宽屏 ≥1190
        self.assertIn('width:min(992px,92%)', lst, '列表默认容器有界')
        self.assertIn('@media(max-width:820px)', lst)
        self.assertIn('@media(max-width:640px)', lst)
        self.assertIn('.container{width:calc(100% - 32px)}', lst, '手机屏收窄边距，避免横向溢出')
        self.assertIn('.edition{width:100%}', lst, '手机屏标题区占满整行')
        self.assertIn('@media(min-width:1190px)', lst)
        self.assertIn('width:min(1416px,91%)', lst, '宽屏容器有上限')
        self.assertIn('grid-template-columns:repeat(2,minmax(0,1fr))', lst, '宽屏双列卡片')
        self.assertIn('.card-cover{width:122px;height:86px', lst)
        self.assertIn('.card-cover{width:82px;height:74px', lst, '手机屏小图缩小')
        self.assertIn('@media(max-width:365px){.card-cover{width:64px;height:64px}}', lst)
        # 文章：手机 ≤700/≤768 / 宽屏 ≥1250 三栏书页（目录 | 正文 min(55vw,820px) | 出处）
        self.assertIn('max-width: 844px', art, '默认正文容器有上限')
        self.assertIn('.container#app{max-width:880px}', art)
        self.assertIn('@media(max-width:700px)', art)
        self.assertIn('@media(max-width:768px)', art)
        self.assertIn('grid-template-columns:minmax(176px,1fr) minmax(0, min(55vw,820px)) minmax(176px,1fr)', art,
                      '宽屏两侧栏 + 正文行长上限 820px')
        self.assertIn('body:not(:has(.notes-sidebar.open)) #app{max-width:1592px', art)
        self.assertIn('.article-body{font-size:18px;line-height:1.88}', art, '窄屏正文字号/行高')
        self.assertIn('flex-wrap:wrap', art, '窄屏顶栏换行')

    # ---- 已读不依赖颜色 ----
    def test_read_state_has_text_and_shape_not_color_only(self):
        lst = self.list_html
        # 初始状态：文字「未读」+ 筛选按钮文字
        self.assertIn('<span class="read-badge">未读</span>', lst)
        for word in ['全部', '未读', '已读']:
            self.assertIn(word, lst)
        # JS 更新文字标签（不是只切 class/颜色）
        self.assertIn("card.querySelector('.read-badge').textContent=read?'已读':'未读'", lst)
        self.assertIn("card.querySelector('.toggle-label').textContent=read?'标为未读':'标为已读'", lst)
        self.assertIn("card.querySelector('.read-label').textContent=read?'再次阅读':'阅读全文'", lst)
        self.assertIn('card.dataset.read=String(read)', lst)
        self.assertIn('card.classList.toggle(\'read\',read)', lst)
        # CSS：未读 = 圆点；已读 = 对勾（border 旋转），并配卡片轮廓
        self.assertIn('.read-badge::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}', lst)
        self.assertIn('.read .read-badge::before{width:9px;height:5px;border-radius:0;background:none;border-left:2px solid;border-bottom:2px solid;transform:translateY(-1px) rotate(-45deg)', lst)
        self.assertIn('.card.read{background:var(--seen-paper);box-shadow:none;border-color:var(--border)}', lst)
        # 持久化 + bfcache 恢复 + 撤销提示
        self.assertIn("const STORAGE_KEY = 'weflow_read_2026-10-18'", lst)
        self.assertIn('localStorage.setItem(STORAGE_KEY, JSON.stringify(state))', lst)
        self.assertIn("window.addEventListener('pageshow',e=>{", lst)
        self.assertIn("read?'已标为已读':'已恢复为未读'", lst)
        self.assertIn('role="status"', lst)

    # ---- 回退：筛选/滚动/已读保留 ----
    def test_back_navigation_keeps_filter_scroll_and_read_state(self):
        lst, art = self.list_html, self.article_html
        # 文章页返回入口（顶栏 + 加载失败兜底）
        self.assertGreaterEqual(art.count('href="./index.html"'), 2)
        self.assertIn('\\u2190 \\u8fd4\\u56de\\u65e5\\u62a5', art, "返回入口在文章页 JS 模板里（unicode 转义）")
        # 列表：打开文章前先标已读（点击标题 / 阅读全文两条路径）
        self.assertEqual(lst.count("onclick=\"markRead(this.closest('.card').dataset.id)\""), 2)
        # 链接由列表页重写到文章查看器
        self.assertIn("a.setAttribute('href', 'article.html?file=' + encodeURIComponent(id) + '&date=2026-10-18')", lst)
        # 筛选模式用 sessionStorage 保留并在初始化时读回
        self.assertIn("let mode = ({'1':'unread', '2':'read'})[sessionStorage.getItem(UNREAD_KEY)] || 'all'", lst)
        self.assertIn("sessionStorage.setItem(UNREAD_KEY,({all:'0',unread:'1',read:'2'})[mode])", lst)
        # 专题标签保留
        self.assertIn("sessionStorage.setItem('weflow_tab_2026-10-18', topic)", lst)
        self.assertIn("sessionStorage.getItem('weflow_tab_2026-10-18')", lst)
        # 滚动位置：点击文章链接时立即保存 + 滚动节流保存 + 返回/bfcache 恢复
        self.assertIn("const KEY = 'weflow_scroll_2026-10-18'", lst)
        self.assertIn('restoreScroll();', lst)
        self.assertIn("if (e.persisted) restoreScroll();", lst)
        self.assertIn("sessionStorage.setItem(KEY, String(window.scrollY))", lst)
        self.assertIn("if (link) sessionStorage.setItem(KEY, String(window.scrollY));", lst)
        # 已读状态在返回/bfcache 时重新应用
        self.assertIn("if (e.persisted) { applyState(); applyFavState(); }", lst)

    # ---- 减少动画 ----
    def test_reduced_motion_disables_animation_but_state_remains(self):
        for name, page in (('list', self.list_html), ('article', self.article_html)):
            with self.subTest(page=name):
                self.assertIn('@media(prefers-reduced-motion:reduce)', page)
                reduce_at = page.index('@media(prefers-reduced-motion:reduce)')
                reduce_block = page[reduce_at:reduce_at + 260]
                self.assertIn('animation:none!important', reduce_block)
                self.assertIn('transition:none!important', reduce_block)
                self.assertIn('scroll-behavior:auto!important', reduce_block)
        # 具体动画只在 no-preference 下定义
        lst = self.list_html
        no_pref = lst.index('@media(prefers-reduced-motion:no-preference)')
        self.assertLess(no_pref, lst.index('@keyframes confirmRead'), '已读确认动效仅在允许动画时播放')
        self.assertLess(no_pref, lst.index('@keyframes unfoldCard'), '卡片入场动效仅在允许动画时播放')
        art = self.article_html
        art_no_pref = art.index('@media(prefers-reduced-motion:no-preference)')
        self.assertLess(art_no_pref, art.index('@keyframes inkHeader'), '文章页头动效仅在允许动画时播放')
        # 目录跳转在减少动画时用 instant
        self.assertIn("matchMedia('(prefers-reduced-motion:reduce)').matches", art)
        self.assertIn("behavior:reduced?'instant':'smooth'", art)
        # 状态识别（文字/对勾）本身不依赖动画
        self.assertIn("read?'已读':'未读'", lst)

    # ---- 关图 / 加载失败 / 原文入口 ----
    def test_images_off_or_broken_still_readable_and_source_entry(self):
        lst, art = self.list_html, self.article_html
        # 列表小图失败：移除小图，不挡标题/摘要/已读状态
        self.assertIn("for (const img of document.querySelectorAll('.card-cover'))", lst)
        self.assertIn("img.addEventListener('error', dropBrokenCover, { once: true })", lst)
        self.assertIn("if (img.complete && img.naturalWidth === 0) dropBrokenCover()", lst)
        self.assertIn('const dropBrokenCover = () => { img.remove(); }', lst)
        # 列表小图只来自本地内嵌/本地缓存，不把外链远程图塞进列表
        self.assertIn("if cover and cover.startswith('data:image/jpeg;base64,')", reader.__file__ and Path(reader.__file__).read_text(encoding='utf-8'))
        # 文章配图失败：逐个候选源尝试 → 替换为文字占位；懒加载；正文文字与图片无关
        self.assertIn('function prepareImages(fragment)', art)
        self.assertIn("img.loading = 'lazy'", art)
        self.assertIn("img.addEventListener('error',tryNext)", art)
        self.assertIn("label.className = 'image-missing'", art)
        self.assertIn("'配图暂不可用'", art)
        self.assertIn('img.replaceWith(label)', art)
        self.assertIn('.image-missing{display:block;text-align:center;', art)
        # 加载失败/缺 file 时仍能返回列表
        self.assertIn('\\u52a0\\u8f7d\\u5931\\u8d25: ', art, "加载失败兜底（unicode 转义）")
        self.assertIn('\\u7f3a\\u5c11 file \\u53c2\\u6570', art, "缺少 file 参数兜底（unicode 转义）")
        # 原文入口：来源、时间、阅读原文（新窗口 + noopener）
        self.assertIn("add(info,'strong','publisher',source)", art)
        self.assertIn("add(info,'time','pub-time',date)", art)
        self.assertIn("add(info,'a','open-source','阅读原文 ↗')", art)
        self.assertIn("a.target = '_blank'", art)
        self.assertIn("a.rel = 'noopener noreferrer'", art)
        self.assertIn('原文：', art, '从文章头信息 blockquote 识别原文链接')
        self.assertIn('article-source', art)
        # 列表卡片显示来源与标题（核对来源）
        self.assertIn('class="source"', lst)
        self.assertIn('card-preview', lst)


class MailRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = [
            dict(title='合成标题〈一〉', source='合成来源', time='09:30', url='https://example.invalid/a1',
                 summary='【核心观点】这是摘要正文；第二句。', relevance='高'),
            dict(title='无链接文章', source='另一来源', time='08:15', url='', summary='', relevance=''),
        ]
        cls.txt, cls.page, cls.count = mail.render(DATE, {'AI': cls.rows}, {'AI': '合成导读'}, {})

    def test_mail_readable_with_images_disabled_title_source_summary_and_link(self):
        page, txt = self.page, self.txt
        self.assertEqual(self.count, 2)
        # 标题 / 来源 / 摘要 / 原文入口在 HTML 与纯文本里都可见
        self.assertIn(html.escape('合成标题〈一〉'), page)
        self.assertIn('合成来源', page)
        self.assertIn('这是摘要正文', page)
        self.assertIn('href="https://example.invalid/a1"', page)
        self.assertIn('合成标题〈一〉', txt)
        self.assertIn('合成来源', txt)
        self.assertIn('这是摘要正文', txt)
        self.assertIn('https://example.invalid/a1', txt)
        # 单篇没有 url/summary 时仍可读，且不产出空 href
        self.assertIn('无链接文章', page)
        self.assertIn('无链接文章', txt)
        self.assertIn('另一来源', page)
        self.assertNotIn('href=""', page)
        # 本地阅读器兜底入口
        self.assertIn('daily-server --date 2026-10-18', txt)
        self.assertIn('weflow-cli daily-server --date 2026-10-18 --open', txt)

    def test_mail_has_no_remote_images_or_tracking_pixels(self):
        low = self.page.lower()
        # 没有图片 / 远程资源 / 跟踪像素：邮件正文是纯表格 + 文字 + 普通链接
        for forbidden in ['<img', '<svg', '<script', '<iframe', '<link', '<form', '<object', '<embed',
                          'background-image', 'url(', 'width="1"', 'height="1"', 'pixel']:
            self.assertNotIn(forbidden, low, '邮件不应依赖图片/远程资源/跟踪像素: ' + forbidden)
        # 无自动拉取远程图片的权限/开关；正文未含任何图片标签
        self.assertNotRegex(self.page, r'<img\b')
        self.assertNotRegex(self.page, r'(?i)<(script|iframe|link|object|embed|form)\b')
        self.assertIn('max-width:660px', self.page, '邮件正文容器有界，窄屏可读')


if __name__ == '__main__':
    unittest.main()
