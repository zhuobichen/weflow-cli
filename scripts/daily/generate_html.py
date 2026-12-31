#!/usr/bin/env python3
"""
生成公众号日报 HTML 页面 — 分类展示、已读/未读标记（localStorage 持久化）。

用法:
  python scripts/generate_html.py --date 2026-05-18
  python scripts/generate_html.py --date 2026-05-18 --output custom.html
"""
import sys, os, json, re, shutil
from pathlib import Path
from datetime import datetime

# WP4（D-285）：实现位于 scripts/daily/，SCRIPTS_DIR 仍是 scripts/、PROJECT_ROOT 仍是仓库根
SCRIPTS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_ROOT = os.path.dirname(SCRIPTS_DIR)
# 输出根必须可写：全局安装时 PROJECT_ROOT 属于 root（Linux 实测三步骤全 exit=1）
try:
    from _utils import output_root as _output_root
    SOURCE_ROOT = os.path.join(_output_root(), 'biz-daily')
except Exception:
    SOURCE_ROOT = os.path.join(PROJECT_ROOT, 'output', 'biz-daily')

sys.path.insert(0, SCRIPTS_DIR)
from _utils import load_config, excluded_topics  # noqa: E402


def _inline_marked_js(html_path: str):
    """Replace CDN marked.js with local inline copy to eliminate network dependency."""
    marked_js_path = os.path.join(PROJECT_ROOT, 'resources', 'js', 'marked.min.js')
    if not os.path.exists(marked_js_path):
        print(f'  [WARN] marked.js not found: {marked_js_path}')
        return
    with open(marked_js_path, 'r', encoding='utf-8') as f:
        marked_js = f.read()
    with open(html_path, 'r', encoding='utf-8') as f:
        html = f.read()
    cdn_tag = '<script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>'
    inline_tag = '<script>' + marked_js + '</script>'
    if cdn_tag in html:
        html = html.replace(cdn_tag, inline_tag, 1)
        with open(html_path, 'w', encoding='utf-8') as f:
            f.write(html)

TOPIC_LABELS = {
    'AI': ('AI', '#8b5cf6', '🤖'),
    '学术': ('学术', '#3b82f6', '📚'),
    '新闻': ('新闻', '#f59e0b', '📰'),
    '文学': ('文学', '#ec4899', '📝'),
    '投资': ('投资', '#10b981', '💰'),
    '政治': ('政治', '#0f766e', '🏛️'),
}

TOPIC_ORDER = ['AI', '学术', '新闻', '文学', '投资', '政治']


def parse_frontmatter(text: str) -> dict:
    """解析 YAML frontmatter（简易版，兼容现有格式）。"""
    if not text.startswith('---'):
        return {}
    end = text.find('\n---', 3)
    if end == -1:
        return {}
    fm_text = text[3:end].strip()
    meta = {}
    for line in fm_text.split('\n'):
        line = line.strip()
        if ':' in line:
            key, _, val = line.partition(':')
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if val.startswith('[') and val.endswith(']'):
                val = [v.strip().strip('"').strip("'") for v in val[1:-1].split(',') if v.strip()]
            meta[key] = val
    return meta


def get_body_preview(text: str, max_chars=200) -> str:
    """提取正文预览（跳过 frontmatter 和标题行）。"""
    if text.startswith('---'):
        end = text.find('\n---', 3)
        text = text[end + 4:] if end != -1 else text
    lines = text.strip().split('\n')
    body_lines = []
    for line in lines:
        line = line.strip()
        if re.match(r'^#{1,6}\s', line) or line.startswith(('> ', '---')):
            continue
        if line:
            body_lines.append(line)
    preview = ' '.join(body_lines)
    if len(preview) > max_chars:
        preview = preview[:max_chars] + '...'
    return preview


def _day_image_map(date_dir):
    try:
        data = json.loads((Path(date_dir) / '.image_map.json').read_text(encoding='utf-8'))
        if isinstance(data, dict):
            return {key: value for key, value in data.items() if isinstance(value, str) and
                    re.fullmatch(r'images/[0-9a-f]{12}\.(?:png|jpg|webp|gif)', value)}
    except (OSError, ValueError):
        pass
    return {}


def _prior_covers(date_dir):
    """夜间增量重建时，中午的原图可能已经清理。只复用本期同一路径的内嵌 JPEG。"""
    path = Path(date_dir) / 'index.html'
    try:
        if path.is_file() and not path.is_symlink() and path.stat().st_size <= 32*1024*1024:
            pattern = (r'<img class="card-cover" data-cover="(images/[0-9a-f]{12}\.(?:png|jpg|webp|gif))" '
                       r'src="(data:image/jpeg;base64,/9j/[A-Za-z0-9+/=]{1,24572})"')
            return dict(re.findall(pattern, path.read_text(encoding='utf-8')))
    except (OSError, UnicodeError):
        pass
    return {}


def _card_image(markdown, date_dir, image_map, prior):
    """只读取已缓存的正文图。内嵌小图在 images/ 清理后仍可显示。"""
    if not image_map:
        return '', ''
    try:
        import base64
        from io import BytesIO
        from PIL import Image, ImageOps
    except ImportError:
        return '', ''
    root = Path(date_dir)
    for m in re.finditer(r'!\[[^\]\n]*\]\((https?://[^)\s]+)\)', markdown):
        rel = image_map.get(m[1])
        if not rel:
            continue
        if rel in prior:
            return rel, prior[rel]
        path = root / rel
        try:
            if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
                continue
            with Image.open(path, formats=('JPEG', 'PNG', 'GIF', 'WEBP')) as im:
                w, h = im.size
                if min(w, h) < 144 or not .55 <= w / h <= 2.5 or w * h > 16_000_000:
                    continue
                im.draft('RGB', (260, 230))
                im.thumbnail((260, 230))
                thumb = ImageOps.exif_transpose(im).convert('RGB')
                buf = BytesIO()
                thumb.save(buf, 'JPEG', quality=70)
                if buf.tell() <= 18 * 1024:
                    return rel, 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            continue
    return '', ''


def collect_articles(date_dir: str, exclude=()) -> dict:
    """收集所有文章，按主题分组。

    `exclude` 里的主题**整个目录都不扫**（不是扫完再滤）：读者页和 AI 报告共用同一份
    排除集，两边才不会一个说排掉了、另一个还在列。展示层开关，md 产物不动。
    """
    image_map = _day_image_map(date_dir)
    prior = _prior_covers(date_dir) if image_map else {}
    topics = {}
    for topic in TOPIC_ORDER:
        if topic in exclude:
            continue
        topic_dir = Path(date_dir) / topic
        if not topic_dir.is_dir():
            continue
        articles = []
        for md_file in sorted(topic_dir.glob('*.md')):
            try:
                content = md_file.read_text(encoding='utf-8')
            except Exception:
                continue
            # Skip articles with empty body
            body_part = content.split('## 正文')
            if len(body_part) > 1:
                body_text = body_part[1].strip()
                body_text = ''.join(c for c in body_text if c not in ' \n\r\t')
                if len(body_text) < 30:
                    continue
            meta = parse_frontmatter(content)
            cover_key, cover = _card_image(content, date_dir, image_map, prior)
            preview = get_body_preview(re.sub(r'!\[[^\]\n]*\]\([^\n)]*\)', '', content))
            if preview.startswith('【核心观点】'):
                preview = preview[6:].split('【', 1)[0].strip() or preview
            articles.append({
                'filename': md_file.name,
                'rel_path': f'{topic}/{md_file.name}',
                'title': meta.get('title', md_file.stem),
                'source': meta.get('source', ''),
                'topic': topic,
                'tags': meta.get('tags', []),
                'relevance': meta.get('relevance', ''),
                'url': meta.get('url', ''),
                'preview': preview,
                'cover': cover, 'cover_key': cover_key,
            })
        if articles:
            topics[topic] = articles
    return topics


def escape_html(text: str) -> str:
    return text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


def simple_markdown_to_html(md_text: str) -> str:
    """轻量 Markdown 转 HTML：支持标题、加粗、列表、引用、复选框、链接、分隔线。"""
    import re
    lines = md_text.split('\n')
    html_parts = []
    in_list = False
    in_ul = False
    in_blockquote = False

    def close_lists():
        nonlocal in_list, in_ul
        if in_list:
            html_parts.append('</ol>')
            in_list = False
        if in_ul:
            html_parts.append('</ul>')
            in_ul = False

    def close_blockquote():
        nonlocal in_blockquote
        if in_blockquote:
            html_parts.append('</blockquote>')
            in_blockquote = False

    for line in lines:
        stripped = line.strip()

        # 空行
        if not stripped:
            close_lists()
            close_blockquote()
            continue

        # 分隔线
        if re.match(r'^---+$', stripped):
            close_lists()
            close_blockquote()
            html_parts.append('<hr>')
            continue

        # 标题
        h_match = re.match(r'^(#{1,4})\s+(.+)$', stripped)
        if h_match:
            close_lists()
            close_blockquote()
            level = len(h_match.group(1))
            text = h_match.group(2)
            text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
            html_parts.append(f'<h{level}>{text}</h{level}>')
            continue

        # 引用
        if stripped.startswith('> '):
            close_lists()
            if not in_blockquote:
                html_parts.append('<blockquote>')
                in_blockquote = True
            text = stripped[2:]
            text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
            text = re.sub(r'\[(.+?)\]\((.+?)\)', r'<a href="\2">\1</a>', text)
            html_parts.append(f'<p>{text}</p>')
            continue
        else:
            close_blockquote()

        # 有序列表
        ol_match = re.match(r'^(\d+)\.\s+(.+)$', stripped)
        if ol_match:
            close_blockquote()
            if in_ul:
                html_parts.append('</ul>')
                in_ul = False
            if not in_list:
                html_parts.append('<ol>')
                in_list = True
            text = ol_match.group(2)
            text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
            text = re.sub(r'\[(.+?)\]\((.+?)\)', r'<a href="\2">\1</a>', text)
            # 复选框
            text = re.sub(r'^\[ \]\s*', '<input type="checkbox" disabled> ', text)
            text = re.sub(r'^\[x\]\s*', '<input type="checkbox" checked disabled> ', text, flags=re.IGNORECASE)
            html_parts.append(f'<li>{text}</li>')
            continue

        # 无序列表
        ul_match = re.match(r'^[-*•]\s+(.+)$', stripped)
        if ul_match:
            close_blockquote()
            if in_list:
                html_parts.append('</ol>')
                in_list = False
            if not in_ul:
                html_parts.append('<ul>')
                in_ul = True
            text = ul_match.group(1)
            text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
            text = re.sub(r'\[(.+?)\]\((.+?)\)', r'<a href="\2">\1</a>', text)
            text = re.sub(r'^\[ \]\s*', '<input type="checkbox" disabled> ', text)
            text = re.sub(r'^\[x\]\s*', '<input type="checkbox" checked disabled> ', text, flags=re.IGNORECASE)
            html_parts.append(f'<li>{text}</li>')
            continue

        # 普通段落
        close_lists()
        close_blockquote()
        text = stripped
        text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
        text = re.sub(r'\[(.+?)\]\((.+?)\)', r'<a href="\2">\1</a>', text)
        html_parts.append(f'<p>{text}</p>')

    close_lists()
    close_blockquote()
    return '\n'.join(html_parts)


def generate_action_html(date_str: str, md_path: str, out_path: str):
    """生成行动建议 HTML 页面，风格与 index.html 一致。"""
    with open(md_path, 'r', encoding='utf-8') as f:
        md_content = f.read()
    content_html = simple_markdown_to_html(md_content)

    html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>行动建议 — {date_str}</title>
<style>
* {{ margin: 0; padding: 0; box-sizing: border-box; }}
body {{
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg); color: var(--text); line-height: 1.75;
    min-height: 100vh; -webkit-font-smoothing: antialiased;
}}
.page {{ max-width: 780px; margin: 0 auto; padding: 32px 24px 60px; }}

/* ---- Header ---- */
.header {{ text-align: center; margin-bottom: 36px; padding-top: 12px; position: relative; }}
.header::after {{
    content: ''; position: absolute; bottom: -12px; left: 50%; transform: translateX(-50%);
    width: 50px; height: 2px; background: linear-gradient(90deg, #8b6914, #c8963e); border-radius: 2px;
}}
.header h1 {{
    font-size: 30px; font-weight: 800; color: var(--text-title);
    display: inline-flex; align-items: center; gap: 10px;
}}
.back-link {{
    display: inline-block; margin-top: 16px;
    font-size: 18px; color: var(--text-muted); text-decoration: none;
    padding: 7px 18px; border-radius: 20px;
    background: var(--bg-soft); border: 1px solid #d4c5a060;
    transition: all .25s;
}}
.back-link:hover {{ color: var(--accent); border-color: #c8963e50; background: var(--bg-soft); }}

/* ---- Content ---- */
.content {{
    background: var(--bg-card); border-radius: 14px; padding: 32px 36px;
    border: 1px solid #d4c5a0; margin-top: 8px;
}}
.content h1 {{ font-size: 26px; font-weight: 700; color: var(--text-title); margin: 28px 0 14px; padding-bottom: 8px; border-bottom: 1px solid #d4c5a0; }}
.content h1:first-child {{ margin-top: 0; }}
.content h2 {{ font-size: 23px; font-weight: 700; color: #5a4a2a; margin: 24px 0 12px; }}
.content h3 {{ font-size: 21px; font-weight: 600; color: #6b5535; margin: 20px 0 10px; }}
.content h4 {{ font-size: 19px; font-weight: 600; color: #7a6545; margin: 16px 0 8px; }}
.content p {{ margin: 10px 0; font-size: 19px; color: #4a4035; }}
.content strong {{ color: var(--text-title); font-weight: 700; }}
.content a {{ color: var(--accent); text-decoration: none; border-bottom: 1px solid #c8963e40; transition: all .2s; }}
.content a:hover {{ border-bottom-color: #c8963e; }}
.content ul, .content ol {{ margin: 12px 0; padding-left: 28px; }}
.content li {{ margin: 8px 0; font-size: 19px; color: #4a4035; }}
.content li input[type="checkbox"] {{ margin-right: 8px; accent-color: var(--accent); }}
.content blockquote {{
    border-left: 3px solid #c8963e; padding: 10px 18px; margin: 16px 0;
    background: var(--bg-soft); border-radius: 0 10px 10px 0; color: #6b5535;
}}
.content blockquote p {{ margin: 4px 0; color: #6b5535; }}
.content hr {{ border: none; border-top: 1px solid #d4c5a0; margin: 28px 0; }}
.content code {{ background: #f0e8d5; padding: 2px 7px; border-radius: 5px; font-size: 18px; color: var(--accent); }}

@media (max-width: 640px) {{
    .page {{ padding: 20px 14px 40px; }}
    .content {{ padding: 20px 18px; border-radius: 10px; }}
    .header h1 {{ font-size: 26px; }}
}}
</style>
</head>
<body>
<div class="page">
    <div class="header">
        <h1>行动建议 — {date_str}</h1>
        <div><a href="./index.html" class="back-link">← 返回日报</a></div>
    </div>
    <div class="content">
        {content_html}
    </div>
</div>
</body>
</html>'''
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)


def generate_article_viewer(out_path: str):
    """生成 article.html — Markdown 渲染阅读器。"""
    html = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>文章阅读</title>
<script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
<script>
// Simple MD5 implementation for image fallback
function md5(string) {
  function md5cycle(x, k) {
    var a = x[0], b = x[1], c = x[2], d = x[3];
    a = ff(a, b, c, d, k[0], 7, -680876936);d = ff(d, a, b, c, k[1], 12, -389564586);c = ff(c, d, a, b, k[2], 17, 606105819);b = ff(b, c, d, a, k[3], 22, -1044525330);a = ff(a, b, c, d, k[4], 7, -176418897);d = ff(d, a, b, c, k[5], 12, 1200080426);c = ff(c, d, a, b, k[6], 17, -1473231341);b = ff(b, c, d, a, k[7], 22, -45705983);a = ff(a, b, c, d, k[8], 7, 1770035416);d = ff(d, a, b, c, k[9], 12, -1958414417);c = ff(c, d, a, b, k[10], 17, -42063);b = ff(b, c, d, a, k[11], 22, -1990404162);a = ff(a, b, c, d, k[12], 7, 1804603682);d = ff(d, a, b, c, k[13], 12, -40341101);c = ff(c, d, a, b, k[14], 17, -1502002290);b = ff(b, c, d, a, k[15], 22, 1236535329);a = gg(a, b, c, d, k[1], 5, -165796510);d = gg(d, a, b, c, k[6], 9, -1069501632);c = gg(c, d, a, b, k[11], 14, 643717713);b = gg(b, c, d, a, k[0], 20, -373897302);a = gg(a, b, c, d, k[5], 5, -701558691);d = gg(d, a, b, c, k[10], 9, 38016083);c = gg(c, d, a, b, k[15], 14, -660478335);b = gg(b, c, d, a, k[4], 20, -405537848);a = gg(a, b, c, d, k[9], 5, 568446438);d = gg(d, a, b, c, k[14], 9, -1019803690);c = gg(c, d, a, b, k[3], 14, -187363961);b = gg(b, c, d, a, k[8], 20, 1163531501);a = gg(a, b, c, d, k[13], 5, -1444681467);d = gg(d, a, b, c, k[2], 9, -51403784);c = gg(c, d, a, b, k[7], 14, 1735328473);b = gg(b, c, d, a, k[12], 20, -1926607734);a = hh(a, b, c, d, k[5], 4, -378558);d = hh(d, a, b, c, k[8], 11, -2022574463);c = hh(c, d, a, b, k[11], 16, 1839030562);b = hh(b, c, d, a, k[14], 23, -35309556);a = hh(a, b, c, d, k[1], 4, -1530992060);d = hh(d, a, b, c, k[4], 11, 1272893353);c = hh(c, d, a, b, k[7], 16, -155497632);b = hh(b, c, d, a, k[10], 23, -1094730640);a = hh(a, b, c, d, k[13], 4, 681279174);d = hh(d, a, b, c, k[0], 11, -358537222);c = hh(c, d, a, b, k[3], 16, -722521979);b = hh(b, c, d, a, k[6], 23, 76029189);a = hh(a, b, c, d, k[9], 4, -640364487);d = hh(d, a, b, c, k[12], 11, -421815835);c = hh(c, d, a, b, k[15], 16, 530742520);b = hh(b, c, d, a, k[2], 23, -995338651);a = ii(a, b, c, d, k[0], 6, -198630844);d = ii(d, a, b, c, k[7], 10, 1126891415);c = ii(c, d, a, b, k[14], 15, -1416354905);b = ii(b, c, d, a, k[5], 21, -57434055);a = ii(a, b, c, d, k[12], 6, 1700485571);d = ii(d, a, b, c, k[3], 10, -1894986606);c = ii(c, d, a, b, k[10], 15, -1051523);b = ii(b, c, d, a, k[1], 21, -2054922799);a = ii(a, b, c, d, k[8], 6, 1873313359);d = ii(d, a, b, c, k[15], 10, -30611744);c = ii(c, d, a, b, k[6], 15, -1560198380);b = ii(b, c, d, a, k[13], 21, 1309151649);a = ii(a, b, c, d, k[4], 6, -145523070);d = ii(d, a, b, c, k[11], 10, -1120210379);c = ii(c, d, a, b, k[2], 15, 718787259);b = ii(b, c, d, a, k[9], 21, -343485551);x[0] = add32(a, x[0]);x[1] = add32(b, x[1]);x[2] = add32(c, x[2]);x[3] = add32(d, x[3]);
  }
  function cmn(q, a, b, x, s, t) {a = add32(add32(a, q), add32(x, t));return add32((a << s) | (a >>> (32 - s)), b);}
  function ff(a, b, c, d, x, s, t) { return cmn((b & c) | ((~b) & d), a, b, x, s, t); }
  function gg(a, b, c, d, x, s, t) { return cmn((b & d) | (c & (~d)), a, b, x, s, t); }
  function hh(a, b, c, d, x, s, t) { return cmn(b ^ c ^ d, a, b, x, s, t); }
  function ii(a, b, c, d, x, s, t) { return cmn(c ^ (b | (~d)), a, b, x, s, t); }
  function md5blk(s) {var md5blks = [], i;for (i = 0; i < 64; i += 4) {md5blks[i >> 2] = s.charCodeAt(i) + (s.charCodeAt(i + 1) << 8) + (s.charCodeAt(i + 2) << 16) + (s.charCodeAt(i + 3) << 24);}return md5blks;}
  function add32(a, b) { return (a + b) & 0xFFFFFFFF; }
  function rhex(n) {var s = '', j = 0;for (; j < 4; j++)s += '0123456789abcdef'.charAt((n >> (j * 8 + 4)) & 0x0F) + '0123456789abcdef'.charAt((n >> (j * 8)) & 0x0F);return s;}
  function hex(x) {for (var i = 0; i < x.length; i++)x[i] = rhex(x[i]);return x.join('');}
  var n = string.length, state = [1732584193, -271733879, -1732584194, 271733878], i;
  for (i = 64; i <= n; i += 64) {md5cycle(state, md5blk(string.substring(i - 64, i)));}
  string = string.substring(i - 64);
  var tail = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0];
  for (i = 0; i < string.length; i++)tail[i >> 2] |= string.charCodeAt(i) << ((i % 4) << 3);
  tail[i >> 2] |= 0x80 << ((i % 4) << 3);
  if (i > 55) {md5cycle(state, tail);for (i = 0; i < 16; i++)tail[i] = 0;}
  tail[14] = n * 8;
  md5cycle(state, tail);
  return hex(state);
}
</script>
<style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg);
    color: var(--text);
    min-height: 100vh;
    line-height: 1.8;
    -webkit-font-smoothing: antialiased;
}
:root {
    --bg: #fbf8f2; --bg-soft: #f4eee2; --bg-card: #fffdfa;
    --text: #493e31; --text-title: #30251a; --text-muted: #756344; --accent: #86621c;
}
.container { max-width: 844px; margin: 0 auto; padding: 12px 36px 76px; overflow-wrap: anywhere; }
body:has(.notes-sidebar.open) { padding-right: 340px; }
.article-body table { display: block; overflow-x: auto; }
.top-bar {
    display: flex; align-items: center; gap: 12px; padding: 12px 0;
    margin-bottom: 24px; border-bottom: 1px solid #d4c5a0;
    position: sticky; top: 0; background: var(--bg); z-index: 10; flex-wrap: wrap;
}
.btn-back {
    color: var(--text-muted); text-decoration: none; font-size: 18px;
    padding: 6px 14px; border: 1px solid #d4c5a0; border-radius: 8px;
    transition: all .2s; white-space: nowrap; background: var(--bg-soft);
}
.btn-back:hover { color: var(--text-title); border-color: #c8963e; background: var(--bg-card); }
.article-source { color: var(--accent); font-size: 17px; font-weight: 600; margin-left: auto; background: #c8963e10; padding: 2px 10px; border-radius: 6px; }
.article-header { margin: 32px 0 26px; }
.article-header h1 { font-size: 30px; font-weight: 700; line-height: 1.4; margin-bottom: 12px; color: var(--text-title); }
.tags-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.tag { font-size: 15px; padding: 2px 8px; background: #f0e8d5; border-radius: 6px; color: var(--text-muted); }
.article-body { font-size: 20px; color: #4a4035; }
.article-body h2 { font-size: 26px; font-weight: 700; margin: 32px 0 16px; color: var(--text-title); border-bottom: 1px solid #d4c5a0; padding-bottom: 8px; }
.article-body h3 { font-size: 22px; font-weight: 600; margin: 24px 0 12px; color: #5a4a2a; }
.article-body h4 { font-size: 20px; font-weight: 600; margin: 20px 0 8px; color: #6b5535; }
.article-body p { margin: 12px 0; }
.article-body strong { color: var(--text-title); font-weight: 700; }
.article-body a { color: var(--accent); text-decoration: none; border-bottom: 1px solid #c8963e40; }
.article-body a:hover { border-bottom-color: #c8963e; }
.article-body img { max-width: 100%; height: auto; border-radius: 8px; margin: 16px 0; border: 1px solid #e0d5be; }
.article-body blockquote { border-left: 3px solid #c8963e; padding: 8px 16px; margin: 16px 0; background: var(--bg-soft); border-radius: 0 8px 8px 0; color: #6b5535; }
.article-body blockquote p { margin: 4px 0; }
.article-body code { background: #f0e8d5; padding: 2px 6px; border-radius: 4px; font-size: 18px; color: var(--accent); }
.article-body pre { background: var(--bg-soft); border: 1px solid #d4c5a0; border-radius: 10px; padding: 16px; overflow-x: auto; margin: 16px 0; font-size: 17px; line-height: 1.7; }
.article-body pre code { background: none; padding: 0; color: #4a4035; }
.article-body ul, .article-body ol { margin: 12px 0; padding-left: 24px; }
.article-body li { margin: 6px 0; color: #4a4035; }
.article-body hr { border: none; border-top: 1px solid #d4c5a0; margin: 24px 0; }
.article-body table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 18px; }
.article-body th { background: #f0e8d5; padding: 10px 14px; text-align: left; color: var(--text-title); font-weight: 600; border-bottom: 2px solid #d4c5a0; }
.article-body td { padding: 8px 14px; border-bottom: 1px solid #e0d5be; color: #5c4a32; }
.loading { text-align: center; padding: 80px 20px; color: #96876a; font-size: 20px; }
.error-box { background: #dc5b5b10; border: 1px solid #dc5b5b30; border-radius: 12px; padding: 20px; text-align: center; color: #b04444; margin: 40px 0; }
@media (max-width: 768px) {
    body:has(.notes-sidebar.open) { padding-right: 0; }
    .container { padding: 8px 18px 80px; }
    .article-header h1 { font-size: 24px; }
    .article-body { font-size: 19px; }
}
/* ---- Highlight & Notes ---- */
.article-body mark.hl { background: #fef08a; color: var(--text-title); padding: 1px 0; border-radius: 2px; cursor: pointer; transition: all .2s; }
.article-body mark.hl:hover { background: #fde047; }
.article-body mark.hl.active { background: #fbbf24; box-shadow: 0 0 0 2px #fbbf2440; }
.selection-popup { position: absolute; z-index: 1000; background: var(--bg-card); border: 1px solid #c8963e; border-radius: 10px; padding: 6px 10px; display: none; box-shadow: 0 8px 24px #3c3a3820; }
.selection-popup button { background: #8b6914; color: #fff; border: none; padding: 6px 14px; border-radius: 7px; cursor: pointer; font-size: 17px; font-weight: 600; white-space: nowrap; }
.selection-popup button:hover { background: #6b4c1e; }
.note-modal-overlay { position: fixed; inset: 0; background: #3c3a3840; z-index: 2000; display: flex; align-items: center; justify-content: center; }
.note-modal { background: var(--bg-card); border: 1px solid #d4c5a0; border-radius: 14px; padding: 24px; width: 90%; max-width: 480px; box-shadow: 0 16px 48px #3c3a3830; }
.note-modal h3 { color: var(--text-title); font-size: 20px; margin-bottom: 12px; }
.note-modal .hl-text { background: var(--bg-soft); border: 1px solid #d4c5a0; border-radius: 8px; padding: 10px 14px; color: #6b5535; font-size: 17px; margin-bottom: 14px; max-height: 100px; overflow-y: auto; line-height: 1.6; }
.note-modal textarea { width: 100%; height: 80px; background: var(--bg-soft); border: 1px solid #d4c5a0; border-radius: 8px; color: var(--text); padding: 10px 14px; font-size: 17px; resize: vertical; font-family: inherit; outline: none; }
.note-modal textarea:focus { border-color: #c8963e; }
.note-modal .btn-row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 14px; }
.note-modal .btn-row button { padding: 7px 18px; border-radius: 8px; font-size: 17px; font-weight: 600; cursor: pointer; border: none; }
.note-modal .btn-save { background: #8b6914; color: #fff; }
.note-modal .btn-save:hover { background: #6b4c1e; }
.note-modal .btn-cancel { background: #f0e8d5; color: var(--text-muted); }
.note-modal .btn-cancel:hover { background: #e8dcc0; }
.notes-sidebar { padding-bottom: 80px; position: fixed; right: 0; top: 0; width: 340px; height: 100vh; background: var(--bg-card); border-left: 1px solid #d4c5a0; z-index: 500; overflow-y: auto; transform: translateX(100%); transition: transform .3s ease; }
.notes-sidebar.open { transform: translateX(0); }
.notes-sidebar-header { padding: 16px 20px; border-bottom: 1px solid #d4c5a0; display: flex; align-items: center; justify-content: space-between; position: sticky; top: 0; background: var(--bg-card); z-index: 2; }
.notes-sidebar-header h3 { color: var(--text-title); font-size: 19px; font-weight: 700; }
.notes-sidebar-header button { background: none; border: none; color: #96876a; font-size: 22px; cursor: pointer; }
.notes-sidebar-header button:hover { color: var(--text-title); }
.note-item { padding: 14px 20px; border-bottom: 1px solid #e0d5be; }
.note-item .hl-text { color: var(--accent); font-size: 17px; line-height: 1.6; margin-bottom: 8px; border-left: 3px solid #c8963e; padding-left: 10px; }
.note-item .hl-note { color: #4a4035; font-size: 17px; line-height: 1.6; margin-bottom: 6px; }
.note-item .hl-meta { color: #b8a080; font-size: 15px; display: flex; align-items: center; gap: 10px; }
.note-item .hl-meta button { background: none; border: none; color: #dc5b5b; font-size: 15px; cursor: pointer; }
.note-item .hl-meta button:hover { color: #b04444; }
.notes-sidebar .empty { text-align: center; padding: 60px 20px; color: #b8a080; font-size: 18px; line-height: 2; }
.btn-notes-toggle { position: fixed; right: 16px; bottom: 24px; z-index: 501; background: #8b6914; color: #fff; border: none; width: 44px; height: 44px; border-radius: 12px; font-size: 22px; cursor: pointer; box-shadow: 0 4px 16px #8b691430; transition: all .2s; display: flex; align-items: center; justify-content: center; }
.btn-notes-toggle:hover { background: #6b4c1e; transform: scale(1.05); }
.btn-notes-toggle .badge { position: absolute; top: -4px; right: -4px; background: #ef4444; color: #fff; font-size: 14px; width: 18px; height: 18px; border-radius: 9px; display: flex; align-items: center; justify-content: center; font-weight: 700; }
@media (max-width: 768px) { .notes-sidebar { width: 100%; } }
</style>
<style data-edition="ink">
/* 江上晨读 · 沿用列表的明暗选择 */
:root{--bg:#fbf8f2;--bg-card:#fefcf8;--bg-soft:#f4eee2;--border:#dfd1b6;--border-soft:#e6dcc8;--text:#3f3429;--text-title:#2a2018;--text-muted:#705d46;--text-faint:#756344;--accent:#795514;--accent-light:#b48435;--serif:"Songti SC","Noto Serif CJK SC","Source Han Serif SC","STSong","SimSun",serif}
:root[data-theme="dark"]{color-scheme:dark;--bg:#1a1816;--bg-card:#252220;--bg-soft:#302a25;--border:#4e4336;--border-soft:#493d33;--text:#e0d7cb;--text-title:#f7ebdb;--text-muted:#c5b59f;--text-faint:#beaf9d;--accent:#e9bd6b;--accent-light:#cfa354}
:root body,:root .top-bar{background:var(--bg);color:var(--text);border-color:var(--border)}
.container#app{max-width:764px;padding-top:8px}
:root .btn-back,:root .article-source,:root .source-tag,:root .tag{font-size:14px;border:0;background:var(--bg-soft);color:var(--accent);border-radius:7px}
:root .btn-back{background:transparent;padding:6px 0;font-weight:600}
:root .article-source,:root .source-tag{padding:3px 10px}
:root .tag{color:var(--text-muted);font-size:13px}
:root .article-header{margin:42px 0 28px;padding-bottom:24px;border-bottom:1px solid var(--border)}
:root .article-header h1{font-family:var(--serif);font-size:clamp(27px,3.2vw,36px);letter-spacing:.01em;line-height:1.46;color:var(--text-title);text-wrap:balance;margin:0 0 14px}
:root .article-body{font-size:19px;line-height:1.95;letter-spacing:.015em;overflow-wrap:anywhere;color:var(--text)}
:root .article-body p{margin:1.05em 0}
:root .article-body h1,:root .article-body h2,:root .article-body h3,:root .article-body h4{color:var(--text-title);border:0;line-height:1.56;margin:1.65em 0 .56em;padding:0}
:root .article-body h2{font-family:var(--serif);font-size:1.32em}
:root .article-body h3{font-size:1.15em}
:root .article-body h4{font-size:1.05em}
:root .article-body a{color:var(--accent);border-color:var(--accent-light)}
:root .article-body blockquote{font-family:var(--serif);padding:15px 22px;background:var(--bg-soft);color:var(--text-title);border-left:3px solid var(--accent);margin:1.45em 0;border-radius:0 10px 10px 0}
:root .article-body blockquote p{margin:0}
:root .article-body img{max-width:100%;height:auto;border:0;box-shadow:none}
:root .article-body code,:root .article-body pre,:root .article-body th{color:var(--text-title);background:var(--bg-soft);border-color:var(--border);font-size:.94em}
:root .article-body pre{overflow:auto;padding:16px}
:root .article-body pre code{font-size:1em}
:root .article-body table{display:block;overflow:auto;font-size:16px}
:root .article-body td,:root .article-body li,:root .note-item .hl-note{color:var(--text);border-color:var(--border)}
:root .article-body mark.hl{color:#312600;background:#f5df98}
:root .note-modal,:root .note-modal textarea,:root .notes-sidebar,:root .notes-sidebar-header,:root .ai-sidebar,:root .selection-popup{color:var(--text);background:var(--bg-card);border-color:var(--border)}
:root .note-modal{max-width:94vw;max-height:90vh;overflow:auto}
:root .selection-popup button,:root .note-modal .btn-save,:root .btn-notes-toggle{background:#77531a;color:white}
:root .note-modal .btn-cancel,:root .note-modal .hl-text{background:var(--bg-soft);color:var(--text);border-color:var(--border)}
:root .note-item,:root .ai-sidebar-header,:root .ai-input-area{border-color:var(--border)}
:root .note-item .hl-meta,:root .notes-sidebar .empty,:root .notes-sidebar-header button{color:var(--text-muted)}
:root .note-item .hl-text{color:var(--accent)}
:root .notes-sidebar{max-width:100vw}
@media(max-width:768px){
    :root .article-header{margin:22px 0;padding-bottom:20px}
    :root .article-body{font-size:18px;line-height:1.88}
    :root .article-body blockquote{padding:12px 16px}
    .main-layout{padding:12px 18px}
    .article-col{padding:0;max-width:100%}
    .top-bar{flex-wrap:wrap}
}
:root .article-header h1,:root .article-body h2,:root .article-body h3{text-wrap:balance}
:root .article-body h2,:root .article-body h3{scroll-margin-top:88px}
:root .article-source{max-width:100%;overflow-wrap:anywhere}
:root .article-body p{text-wrap:pretty}
:root .article-body a{text-underline-offset:4px}
:root .article-body img{display:block;margin:1.4em auto}
:root .btn-back:focus-visible,:root button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
:root .btn-notes-toggle{box-shadow:0 3px 12px #43290124}
:root .notes-sidebar{box-shadow:-5px 0 22px #3e260b0c}
:root .note-item .hl-meta button{color:var(--accent)}
@media(prefers-reduced-motion:no-preference){
    @keyframes inkHeader{from{opacity:.72;transform:translateY(4px)}to{opacity:1;transform:none}}
    .article-header{animation:inkHeader .26s ease-out}
    .note-modal{animation:inkHeader .17s ease-out}
    .notes-sidebar{transition:transform .22s ease-out}
}
@media(prefers-reduced-motion:reduce){
    *,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}
    .btn-notes-toggle:hover{transform:none}
}

:root .top-bar{gap:10px;min-height:62px;padding:10px 0}
:root .article-source{white-space:nowrap;text-overflow:ellipsis;min-width:0;overflow:hidden;flex:0 1 auto;max-width:calc(100% - 153px)}
:root .article-source:empty{display:none}
:root .btn-back{margin-right:auto}
:root .top-bar .btn-notes-toggle{position:relative;inset:auto;width:40px;height:40px;box-shadow:none;border-radius:10px;background:var(--bg-soft);color:var(--accent);flex-shrink:0;z-index:auto;transition:background-color .18s}
:root .top-bar .btn-notes-toggle:hover{transform:none;background:var(--border)}
:root .top-bar .btn-notes-toggle .badge{background:#873c21;font-size:11px;color:#fff}
:root .notes-sidebar-header button{min-width:40px;min-height:40px}
:root .notes-sidebar{padding-bottom:24px}
:root .note-item .hl-text{font-family:var(--serif);border-color:var(--accent-light)}
:root[data-theme="dark"] .article-body mark.hl{background:#765627;color:#fff4d8}
/* 宽屏书页，窄屏保留出处和原文链接。 */
.container#app{max-width:880px}
:root .top-bar{margin-bottom:0}
.edition{display:grid;grid-template-columns:minmax(0,1fr);padding-top:36px}
:root .article-header{margin:0;padding-bottom:0;border:0}
:root .article-header h1{margin:0 0 18px}
:root .article-body{border-top:1px solid var(--border);min-width:0}
:root .article-body>:first-child{margin-top:1.1em}
:root .article-body hr{border-color:var(--border-soft);margin:1.9em 0}
:root .article-body hr+h2{margin-top:1em}
:root .article-body :is(h1,h2,h3){scroll-margin-top:94px}
.abstract-label{display:block;font-weight:650;font-size:.9em;color:var(--accent);margin:1em 0 .22em -.48em}
.abstract-label:first-child{margin-top:0}
.abstract-label+br{display:none}
.abstract-number{color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums;padding-right:.25em}
.image-missing{display:block;text-align:center;color:var(--text-muted);font-size:14px;background:var(--bg-soft);padding:12px;border-radius:8px}
.edition-nav,.edition-info .rail-title,.publisher{display:none}
.edition-info:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;margin:0 0 22px;font-size:14px;color:var(--text-muted)}
.edition-info .tags-row{width:100%;margin:5px 0 0}
.open-source{color:var(--accent);text-decoration:none;font-weight:600}
.open-source:hover{text-decoration:underline;text-underline-offset:4px}
:root .article-body img{border-radius:6px}
@media(max-width:700px){
  .edition{padding-top:23px}
  :root .article-header h1{margin-bottom:10px}
  .edition-info:not([hidden]){margin-bottom:15px}
  :root .article-body>:first-child{margin-top:20px}
}
@media(min-width:1250px){
  body:not(:has(.notes-sidebar.open)) #app{max-width:1592px;padding-inline:clamp(38px,4vw,72px)}
  body:not(:has(.notes-sidebar.open)) .edition{
    grid-template-columns:minmax(176px,1fr) minmax(0, min(55vw,820px)) minmax(176px,1fr);
    column-gap:clamp(34px,4vw,76px);align-items:start;padding-top:48px
  }
  .edition-nav,.edition-info{grid-row:1/4;position:sticky;top:102px;font-size:15px;max-height:calc(100vh - 124px);overflow:auto;scrollbar-width:thin}
  .edition-nav{grid-column:1}
  .edition-info{grid-column:3}
  body:not(:has(.notes-sidebar.open)) .edition-nav,
  body:not(:has(.notes-sidebar.open)) .edition-info:not([hidden]),
  body:not(:has(.notes-sidebar.open)) .edition-info :is(.publisher,.rail-title){display:block}
  body:not(:has(.notes-sidebar.open)) .edition>:is(.article-header,.article-body,.ending){grid-column:2}
  body:not(:has(.notes-sidebar.open)) .article-header h1{margin-bottom:28px}
  body:not(:has(.notes-sidebar.open)) .article-body{padding-top:5px}
  :root .rail-title{font:700 17px/1.6 var(--serif);color:var(--text-title);margin:5px 0 17px;letter-spacing:.06em}
  .rail-title:before{content:"";display:inline-block;width:16px;border-top:2px solid var(--accent-light);margin:0 9px 5px 0}
  .outline{position:relative;max-height:calc(100vh - 282px);overflow:auto;scrollbar-width:thin}
  .outline button{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;width:100%;background:transparent;text-align:left;font:inherit;line-height:1.55;color:var(--text-muted);border:none;border-left:2px solid var(--border-soft);padding:9px 12px;cursor:pointer;overflow-wrap:anywhere}
  .outline button.sub-section{padding-left:24px;font-size:14px}
  .outline button[aria-current],.outline button:hover{color:var(--accent);background:var(--bg-soft);border-color:var(--accent)}
  .outline button[aria-current]{font-weight:650}
  :root .outline button:focus-visible{outline-offset:-3px}
  .reading-status{margin-top:30px;display:flex;justify-content:space-between;color:var(--text-muted);font-size:13px}
  .edition-nav progress{display:block;height:4px;background:var(--border-soft);border:0;width:100%;margin:9px 0 3px;accent-color:var(--accent);border-radius:5px;overflow:hidden}
  .edition-nav progress::-webkit-progress-bar{background:var(--border-soft)}
  .edition-nav progress::-webkit-progress-value{background:var(--accent)}
  .publisher{font-size:16px;color:var(--text-title)}
  .pub-time{display:block;margin:3px 0 12px;font-variant-numeric:tabular-nums}
  :root .topics-label{border-top:1px solid var(--border-soft);padding-top:22px;margin:25px 0 12px}
  :root .edition-info .tag{padding:4px 9px}
  body:has(.notes-sidebar.open) .edition-info{position:static;grid-area:auto;max-height:none}
}
@media(prefers-reduced-motion:no-preference){
  .outline button,.open-source{transition:background-color .16s,border-color .16s,color .16s}
}
</style>
<script>
try {
  if (localStorage.getItem('theme') === 'dark') document.documentElement.dataset.theme='dark';
} catch (_) {}
</script>
</head>
<body>
<div class="container" id="app">
  <div class="loading">&#x1f4d6; 加载中...</div>
</div>
<script>
// 用惰性模板解析，避免浏览器先请求远程地址。映射中的文件可能已被 daily 清理。
function prepareImages(fragment) {
  const local = ['localhost','127.0.0.1'].includes(location.hostname);
  for (const img of fragment.querySelectorAll('img[src]')) {
    const raw = img.getAttribute('src');
    if (!/^https?:\/\/(?:[\w-]+\.)+qpic\.cn\//i.test(raw)) continue;
    const path = window._IMG_MAP?.[raw];
    const cached = /^images\/[a-f0-9]{12}\.(?:png|gif|webp|jpg)$/i.test(path || '');
    const proxy = '/proxy?url=' + encodeURIComponent(raw);
    const targets = [];
    if (cached) targets.push(path);
    if (local) {
      targets.push(proxy);
      if (!cached) {
        const ext = ['png','gif','webp'].find(x=>raw.includes('.'+x)||raw.includes('wx_fmt='+x)) || 'jpg';
        targets.push('images/'+md5(raw).slice(0,12)+'.'+ext);
      }
    } else if (!cached) {
      targets.push(raw);
    }
    img.loading = 'lazy';
    img.decoding = 'async';
    function tryNext() {
      if (targets.length) { img.src = targets.shift(); return; }
      img.removeEventListener('error',tryNext);
      const label = document.createElement('span');
      label.className = 'image-missing';
      label.textContent = '配图暂不可用' + (img.alt && img.alt !== '图片' ? ' · '+img.alt : '');
      img.replaceWith(label);
    }
    img.addEventListener('error',tryNext);
    tryNext();
  }
}

function composeArticle(fragment,title,source) {
  // 只识别 biz_daily 写出的文首信息。正文中的普通引用保持原样。
  const header = document.querySelector('.article-header');
  const info = document.querySelector('.edition-info');
  const first = fragment.firstElementChild;
  if (first?.matches('h1') && first.textContent.trim() === title.trim()) first.remove();
  const quote = fragment.firstElementChild;
  const rule = quote?.nextElementSibling;
  let date = '', original = null;
  if (quote?.matches('blockquote') && rule?.matches('hr') && quote.children.length===1 &&
      !quote.querySelector(':not(p,br,a)') && quote.querySelectorAll('a').length<=1) {
    const withBreaks = quote.cloneNode(true);
    withBreaks.querySelectorAll('br').forEach(br=>br.replaceWith('\n'));
    const lines = withBreaks.textContent.trim().match(/^来源：[ \t]*([^\n]+)\n\s*时间：\s*(\d{4}-\d\d-\d\d[ \t]+\d\d:\d\d(?::\d\d)?)\s*(?:\n\s*原文：\s*(阅读原文))?$/);
    const link = quote.querySelector('a');
    if (lines && (!source || lines[1].trim()===source.trim()) &&
        (lines[3] ? link && /^https?:\/\//i.test(link.getAttribute('href')) : !link)) {
      source = lines[1].trim();
      date = lines[2];
      original = link;
      quote.remove();
      rule.remove();
    }
  }
  function add(parent,type,cls,value) {
    const node = document.createElement(type);
    node.className = cls;
    node.textContent = value;
    parent.append(node);
    return node;
  }
  add(info,'h2','rail-title','文章信息');
  if (source) add(info,'strong','publisher',source);
  if (date) add(info,'time','pub-time',date);
  if (original) {
    const a = add(info,'a','open-source','阅读原文 ↗');
    a.href = original.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  const tags = header.querySelector('.tags-row');
  if (tags) {
    add(info,'h2','rail-title topics-label','相关标签');
    info.append(tags);
  }
  if (info.children.length===1) info.hidden = true;
  // 分段仅影响 AI 摘要的显示，不修改文件、正文和笔记匹配所用的文字。
  for (const h of fragment.querySelectorAll('h2')) {
    if (!/^AI\s*摘要$/.test(h.textContent.trim())) continue;
    h.classList.add('abstract-title');
    for (let p=h.nextElementSibling;p && !p.matches('hr,h1,h2,h3');p=p.nextElementSibling) {
      if (!p.matches('p') || !p.textContent.includes('【')) continue;
      for (const node of [...p.childNodes]) {
        if (node.nodeType!==Node.TEXT_NODE) continue;
        const pattern = /【[^【】\n]{2,10}】|(?<=[】；。])\s*\d{1,2}[.、](?!\d)/g;
        let pos=0;
        const parts = document.createDocumentFragment();
        for (const m of node.data.matchAll(pattern)) {
          parts.append(node.data.slice(pos,m.index));
          if (m[0].startsWith('【')) add(parts,'strong','abstract-label',m[0]);
          else {
            parts.append(document.createElement('br'));
            add(parts,'span','abstract-number',m[0]);
          }
          pos=m.index+m[0].length;
        }
        if (pos) {
          parts.append(node.data.slice(pos));
          node.replaceWith(parts);
        }
      }
    }
  }
  const body = document.querySelector('.article-body');
  body.replaceChildren(fragment);
  const rail = document.querySelector('.edition-nav');
  const headings = [...body.querySelectorAll(':scope > :is(h1,h2,h3)')].filter(h=>h.textContent.trim());
  const sections = [header,...headings];
  add(rail,'h2','rail-title','文章目录');
  const list = add(rail,'div','outline','');
  const controls = sections.map((h,i)=>{
    const label = i ? h.textContent.trim() : '文章开头';
    const b = add(list,'button',h.matches('h3')?'sub-section':'',label);
    b.title=label;
    b.onclick=()=>{
      const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;
      if (i) h.scrollIntoView({block:'start',behavior:reduced?'instant':'smooth'});
      else window.scrollTo({top:0,behavior:reduced?'instant':'smooth'});
    };
    return b;
  });
  const status = add(rail,'div','reading-status','阅读进度');
  const percent = add(status,'span','','0%');
  const bar = add(rail,'progress','','');
  bar.max=100;
  bar.setAttribute('aria-label','阅读进度');
  let queued=false, current=-1;
  function update() {
    queued=false;
    const range=document.documentElement.scrollHeight-innerHeight;
    const progress=range>0?Math.min(100,Math.max(0,Math.round(100*scrollY/range))):100;
    if (!bar.hasAttribute('value') || progress!==bar.value) { bar.value=progress; percent.textContent=progress+'%'; }
    let i=0;
    if (range>0 && scrollY>=range-2) i=sections.length-1;
    else while (i+1<sections.length && sections[i+1].getBoundingClientRect().top<115) i++;
    if (current===i) return;
    controls[current]?.removeAttribute('aria-current');
    current=i;
    const active=controls[i];
    active.setAttribute('aria-current','location');
    if (active.offsetTop<list.scrollTop || active.offsetTop+active.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=active.offsetTop-list.clientHeight/2;
  }
  const schedule=()=>{if(!queued){queued=true;requestAnimationFrame(update)}};
  addEventListener('scroll',schedule,{passive:true});
  addEventListener('resize',schedule);
  if (window.ResizeObserver) new ResizeObserver(schedule).observe(body);
  schedule();
}

const ARTICLE_ID = new URLSearchParams(location.search).get('file');
(async function() {
  const file = ARTICLE_ID;
  if (!file) {
    document.getElementById('app').innerHTML = '<div class="error-box">\u274c \u7f3a\u5c11 file \u53c2\u6570</div>';
    return;
  }
  let mdUrl = file;
  if (!file.startsWith('http') && !file.startsWith('/')) { mdUrl = './' + file; }
  try {
    const res = await fetch(mdUrl);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    let title = '', source = '', tags = [], body = text;
    if (text.startsWith('---')) {
      const endIdx = text.indexOf('---', 3);
      if (endIdx !== -1) {
        const fm = text.slice(3, endIdx).trim();
        body = text.slice(endIdx + 3).trim();
        fm.split('\n').forEach(line => {
          const ci = line.indexOf(':');
          if (ci === -1) return;
          const key = line.slice(0, ci).trim();
          let val = line.slice(ci + 1).trim().replace(/^["']|["']$/g, '');
          if (key === 'title') title = val;
          if (key === 'source') source = val;
          if (key === 'tags') {
            try { tags = JSON.parse(val); } catch(e) {
              tags = val.replace(/^\[|\]$/g, '').split(',').map(s => s.trim().replace(/["']/g, ''));
            }
          }
        });
      }
    }
    if (!title) {
      const h1m = body.match(/^#\s+(.+)/m);
      if (h1m) { title = h1m[1]; body = body.replace(h1m[0], '').trim(); }
    } else {
      // 真实日报的 md 以 `# 标题` 开头；页头已渲染 title，去掉正文首个重复 h1（样刊无 h1 不受影响）。
      body = body.replace(/^\s*#\s+[^\n]*(?:\n+|$)/, '').trim();
    }
    if (!title) title = file.split('/').pop().replace('.md', '');
    let htmlContent = '';
    if (typeof marked !== 'undefined') {
      marked.setOptions({ breaks: true, gfm: true });
      htmlContent = marked.parse(body);
    } else {
      htmlContent = body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>');
      htmlContent = '<p>' + htmlContent + '</p>';
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = htmlContent;
    prepareImages(tpl.content);
    const esc = x => String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    if (!Array.isArray(tags)) tags=[];
    const tagsHtml = tags.length ? '<div class="tags-row">' + tags.map(t => '<span class="tag">' + esc(t) + '</span>').join('') + '</div>' : '';
    document.getElementById('app').innerHTML =
      '<div class="top-bar">' +
        '<a href="./index.html" class="btn-back">\u2190 \u8fd4\u56de\u65e5\u62a5</a>' +
        '<span class="article-source">' + esc(source || '') + '</span>' +
        '<button class="btn-notes-toggle" id="btn-notes-toggle" onclick="toggleNotes()" aria-label="阅读笔记" title="\u7b14\u8bb0"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M14 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M8 16l1-4 10-10 3 3-10 10Z"/></svg><span class="badge" id="notes-badge" style="display:none">0</span></button>' +
      '</div>' +
      '<main class="edition">' +
      '<nav class="edition-nav" aria-label="文章目录"></nav>' +
      '<div class="article-header">' +
        '<h1>' + esc(title) + '</h1>' +
        tagsHtml +
      '</div>' +
      '<aside class="edition-info" aria-label="文章信息"></aside>' +
      '<div class="article-body"></div>' +
      '<div class="ending" style="text-align:center;padding:40px;color:var(--text-muted);font-size:14px;">\u2014 END \u2014</div>' +
      '</main>' +
      '<div class="notes-sidebar" id="notes-sidebar">' +
        '<div class="notes-sidebar-header"><h3>\ud83d\udcdd \u7b14\u8bb0</h3><button onclick="toggleNotes()">\u2715</button></div>' +
        '<div id="notes-list"><div class="empty">\u9009\u4e2d\u6587\u5b57\u540e\u70b9\u51fb\u201c\u6807\u8bb0\u7b14\u8bb0\u201d\u5373\u53ef\u6dfb\u52a0</div></div>' +
      '</div>';
    composeArticle(tpl.content,title,source);
    initNotesUI();
  } catch(e) {
    document.getElementById('app').innerHTML =
      '<div class="error-box">\u274c \u52a0\u8f7d\u5931\u8d25: ' + e.message + '<br><br><a href="./index.html" class="btn-back">\u2190 \u8fd4\u56de\u65e5\u62a5</a></div>';
  }
})();

// ---- Notes / Highlight Feature ----
const NOTES_API = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? '/api/notes' : null;
let allHighlights = [];
let hlPopup = null, hlModal = null;
let pendingQuote = '';

function initNotesUI() {
  hlPopup = document.createElement('div');
  hlPopup.className = 'selection-popup';
  hlPopup.innerHTML = '<button onclick="startNote()">\ud83d\udcdd \u6807\u8bb0\u7b14\u8bb0</button>';
  document.body.appendChild(hlPopup);

  const article = document.querySelector('.article-body');
  function updatePopup() {
    const sel = window.getSelection();
    const text = sel ? sel.toString().trim() : '';
    if (hlModal?.isConnected || text.length < 2 || text.length > 500 ||
        !article.contains(sel.anchorNode) || !article.contains(sel.focusNode)) {
      hlPopup.style.display = 'none';
      return;
    }
    const range = sel.getRangeAt(0);
    // 摘要分段由 CSS 与 br 呈现，跨段保存时用与高亮匹配相同的文本。
    const selected = range.cloneContents();
    pendingQuote = selected.querySelector('.abstract-label,.abstract-number')
      ? selected.textContent.trim() : text;
    const rect = range.getBoundingClientRect();
    hlPopup.style.display = 'block';
    hlPopup.style.left = Math.min(Math.max(8, rect.left + rect.width/2 - 72), window.innerWidth - 156) + 'px';
    hlPopup.style.top = (rect.bottom + window.scrollY + 8) + 'px';
  }
  document.addEventListener('selectionchange', updatePopup);
  hlPopup.addEventListener('mousedown', e => e.preventDefault());

  document.addEventListener('mousedown', (e) => {
    if (!hlPopup.contains(e.target)) hlPopup.style.display = 'none';
  });

  loadHighlights();
}

function startNote() {
  const text = pendingQuote;
  if (!text) return;
  hlPopup.style.display = 'none';
  if (hlModal) hlModal.remove();

  hlModal = document.createElement('div');
  hlModal.className = 'note-modal-overlay';
  hlModal.innerHTML =
    '<div class="note-modal">' +
      '<h3>\ud83d\udcdd \u6dfb\u52a0\u7b14\u8bb0</h3>' +
      '<div class="hl-text">' + text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</div>' +
      '<textarea id="note-input" placeholder="\u5199\u4e0b\u4f60\u7684\u611f\u60f3\u6216\u5907\u6ce8\uff08\u53ef\u9009\uff09"></textarea>' +
      '<div class="btn-row">' +
        '<button class="btn-cancel" onclick="this.closest(\'.note-modal-overlay\').remove()">\u53d6\u6d88</button>' +
        '<button class="btn-save" onclick="saveNote()">\u4fdd\u5b58</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(hlModal);
  document.getElementById('note-input').focus();
}

async function saveNote() {
  const noteText = document.getElementById('note-input').value.trim();
  const hlText = pendingQuote;
  if (!hlText) return;
  if (!NOTES_API) {
    const local = JSON.parse(localStorage.getItem('weflow_hl_' + ARTICLE_ID) || '[]');
    local.push({id: Date.now().toString(36), text: hlText, note: noteText, created: new Date().toLocaleString()});
    localStorage.setItem('weflow_hl_' + ARTICLE_ID, JSON.stringify(local));
    hlModal.remove();
    loadHighlights();
    return;
  }
  try {
    const res = await fetch(NOTES_API, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({article: ARTICLE_ID, text: hlText, note: noteText})});
    if (!res.ok || !(await res.json()).ok) throw new Error('HTTP ' + res.status);
    hlModal.remove();
    loadHighlights();
  } catch(e) { alert('\u4fdd\u5b58\u5931\u8d25: ' + e.message); }
}

async function loadHighlights() {
  if (NOTES_API) {
    try {
      const res = await fetch(NOTES_API + '?article=' + encodeURIComponent(ARTICLE_ID));
      allHighlights = await res.json();
    } catch(e) { allHighlights = []; }
  } else {
    allHighlights = JSON.parse(localStorage.getItem('weflow_hl_' + ARTICLE_ID) || '[]');
  }
  renderHighlights();
  renderNotesList();
}

function renderHighlights() {
  document.querySelectorAll('.article-body mark.hl').forEach(m => {
    const parent = m.parentNode;
    parent.replaceChild(document.createTextNode(m.textContent), m);
    parent.normalize();
  });
  if (allHighlights.length === 0) return;

  const body = document.querySelector('.article-body');
  if (!body) return;

  // 收集所有文本节点及其在拼接字符串中的偏移
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, null, false);
  const textNodes = [];
  let node;
  while (node = walker.nextNode()) {
    if (node.textContent.length > 0) textNodes.push(node);
  }

  // 构建拼接字符串和偏移映射
  let fullText = '';
  const offsets = []; // [{node, start, end}]
  textNodes.forEach(tn => {
    offsets.push({node: tn, start: fullText.length, end: fullText.length + tn.textContent.length});
    fullText += tn.textContent;
  });

  // 对每个高亮，在拼接字符串中查找并跨节点标记
  allHighlights.forEach(hl => {
    const searchText = hl.text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    // 尝试精确匹配，再尝试去除空白差异的模糊匹配
    let idx = fullText.indexOf(searchText);
    if (idx < 0) {
      // 模糊匹配：将搜索文本和全文的连续空白归一化为单空格
      const normFull = fullText.replace(/\s+/g, ' ');
      const normSearch = searchText.replace(/\s+/g, ' ');
      idx = normFull.indexOf(normSearch);
      if (idx < 0) return; // 找不到，跳过
      // 需要从 normFull 的 idx 映射回 fullText 的真实 idx
      let fi = 0, ni = 0;
      while (ni < idx) {
        if (/\s/.test(fullText[fi])) {
          while (fi < fullText.length && /\s/.test(fullText[fi])) fi++;
          ni++;
        } else {
          fi++; ni++;
        }
      }
      idx = fi;
    }
    const hlEnd = idx + searchText.length;

    // 找出涉及的文本节点并逐段标记
    for (const off of offsets) {
      if (off.end <= idx || off.start >= hlEnd) continue; // 不重叠
      const segStart = Math.max(idx, off.start) - off.start;
      const segEnd = Math.min(hlEnd, off.end) - off.start;
      try {
        const range = document.createRange();
        range.setStart(off.node, segStart);
        range.setEnd(off.node, segEnd);
        const mark = document.createElement('mark');
        mark.className = 'hl';
        mark.setAttribute('data-hid', hl.id);
        mark.title = hl.note || hl.text;
        mark.onclick = function(e) {
          if (hl.note) alert('\u7b14\u8bb0: ' + hl.note);
        };
        range.surroundContents(mark);
      } catch(e) {
        // 跨元素选区可能失败，静默跳过
      }
    }
  });
}

function renderNotesList() {
  const container = document.getElementById('notes-list');
  const badge = document.getElementById('notes-badge');
  if (!container) return;
  if (allHighlights.length === 0) {
    container.innerHTML = '<div class="empty">\u9009\u4e2d\u6587\u5b57\u540e\u70b9\u51fb\u201c\u6807\u8bb0\u7b14\u8bb0\u201d\u5373\u53ef\u6dfb\u52a0</div>';
    if (badge) badge.style.display = 'none';
    return;
  }
  if (badge) { badge.style.display = ''; badge.textContent = allHighlights.length; }
  container.innerHTML = allHighlights.map(hl =>
    '<div class="note-item">' +
      '<div class="hl-text">' + hl.text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</div>' +
      (hl.note ? '<div class="hl-note">\ud83d\udcac ' + hl.note.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</div>' : '') +
      '<div class="hl-meta"><span>' + (hl.created || '') + '</span>' +
        '<button onclick="deleteNote(\'' + hl.id + '\')">\u5220\u9664</button>' +
      '</div>' +
    '</div>'
  ).join('');
}

async function deleteNote(hid) {
  if (!confirm('\u5220\u9664\u8fd9\u6761\u7b14\u8bb0\uff1f')) return;
  if (NOTES_API) {
    try {
      await fetch(NOTES_API + '/delete', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({article: ARTICLE_ID, id: hid})});
    } catch(e) {}
  } else {
    allHighlights = allHighlights.filter(h => h.id !== hid);
    localStorage.setItem('weflow_hl_' + ARTICLE_ID, JSON.stringify(allHighlights));
  }
  loadHighlights();
}

function toggleNotes() {
  const sidebar = document.getElementById('notes-sidebar');
  if (sidebar) sidebar.classList.toggle('open');
}
</script>
</body>
</html>'''
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)


def generate_html(date_str: str, topics: dict, action_suggestions_exist: bool, briefing: str = '') -> str:
    """生成完整 HTML。"""
    total = sum(len(v) for v in topics.values())

    # 构建文章卡片 JSON
    articles_json = []
    for topic in TOPIC_ORDER:
        if topic not in topics:
            continue
        for art in topics[topic]:
            articles_json.append({
                'id': art['rel_path'],
                'topic': topic,
            })

    # 构建分类导航
    nav_items = []
    for topic in TOPIC_ORDER:
        if topic not in topics:
            continue
        count = len(topics[topic])
        nav_items.append(f'''
            <button class="tab-btn active" data-topic="{topic}"
                    onclick="switchTab('{topic}')">
                {topic} <span class="count">{count}</span>
            </button>''')

    # 构建文章列表
    topic_sections = []
    for topic in TOPIC_ORDER:
        if topic not in topics:
            continue
        cards = []
        for art in topics[topic]:
            all_tags = art['tags'] or []
            shown_tags = all_tags[:4]
            hidden_count = len(all_tags) - 4
            tags_html = ''.join(f'<span class="tag">{escape_html(t)}</span>' for t in shown_tags)
            if hidden_count > 0:
                tags_html += f'<span class="tag tag-more">+{hidden_count}</span>'
            relevance_badge = ''
            if art.get('relevance') == '高':
                relevance_badge = '<span class="relevance high">高相关</span>'
            elif art.get('relevance') == '中':
                relevance_badge = '<span class="relevance mid">中相关</span>'

            cover = art.get('cover')
            image = (f'<img class="card-cover" data-cover="{escape_html(art["cover_key"])}" src="{escape_html(cover)}" alt="" loading="lazy">'
                     if cover and cover.startswith('data:image/jpeg;base64,') else '')
            cards.append(f'''
                <article class="card" data-id="{escape_html(art['rel_path'])}" data-topic="{topic}" onclick="if(!event.target.closest('button,a')){{var a=this.querySelector('a[href]');if(a)a.click()}}" style="cursor:pointer">
                    <div class="card-copy">
                    {image}
                    <div class="card-header">
                        <div class="card-title-row">
                            <h3 class="card-title">
                                <a href="{escape_html(art['rel_path'])}"
                                   onclick="markRead(this.closest('.card').dataset.id)">
                                    {escape_html(art['title'])}
                                </a>
                            </h3>
                        </div>
                        <div class="card-meta">
                            <span class="read-badge">未读</span>
                            <span class="source">{escape_html(art['source'])}</span> {relevance_badge}
                        </div>
                    </div>
                    <p class="card-preview">{escape_html(art['preview'])}</p>
                    </div>
                    <div class="card-tags">{tags_html}</div>
                    <div class="card-actions">
                        <a href="{escape_html(art['rel_path'])}"
                           class="btn-read" onclick="markRead(this.closest('.card').dataset.id)">
                           <span class="read-label">阅读全文</span> <span class="arrow">→</span>
                        </a>
                        <button class="btn-toggle" onclick="event.stopPropagation();toggleRead(this.closest('.card').dataset.id)">
                           <span class="toggle-label"></span>
                        </button>
                        <button class="btn-fav" onclick="event.stopPropagation();toggleFav(this.closest('.card').dataset.id)" title="收藏">
                           <span class="fav-label"></span>
                        </button>
                    </div>
                </article>''')
        sections_html = '\n'.join(cards)

        topic_sections.append(f'''
            <section class="topic-section" id="section-{topic}" data-topic="{topic}">
                <h2 class="topic-heading">
                    {topic} <span class="count">{len(topics[topic])} 篇</span>
                </h2>
                <div class="cards-grid">
                    {sections_html}
                </div>
            </section>''')

    action_link = ''
    if action_suggestions_exist:
        action_link = '''
        <a href="./行动建议.html" class="action-link">行动建议</a>
        '''

    briefing_html = ''
    if briefing:
        briefing_html = f'''
<div class="briefing">
    <div class="briefing-text">{escape_html(briefing)}</div>
</div>'''

    html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>公众号日报 — {date_str}</title>
<style>
*{{box-sizing:border-box;margin:0;padding:0}}
:root{{--bg:#f5f0e8;--paper:#fefcf8;--ink:#2a2018;--text:#473c30;--muted:#705d46;--border:#e0d5be;--wash:#faf6ef;--accent:#805a16;--soft:#f4e9ce;--gold:#934026;--sky:#fbf6eb;--edge:#eedcb4;--note:#4b6842;--rule:#b48435;--serif:"Songti SC","Noto Serif CJK SC","Source Han Serif SC","STSong","SimSun",serif}}
[data-theme="dark"]{{color-scheme:dark;--bg:#1a1816;--paper:#252220;--ink:#f7ebdb;--text:#ddd3c7;--muted:#c5b59f;--border:#4e4336;--wash:#302a25;--accent:#e6b962;--soft:#433621;--gold:#f8bb8c;--sky:#252220;--edge:#544332;--note:#b7d3a2;--rule:#d4a853}}
body{{background:var(--bg);color:var(--text);font:16px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}}
button,input{{font:inherit;color:inherit;border:0;background:none;min-width:0}}
button,a{{cursor:pointer;touch-action:manipulation}}
a{{color:var(--accent);text-decoration:none}}
button:hover,a:hover,.active-mode{{color:var(--accent)}}
:focus-visible,.keyboard-focus{{outline:3px solid var(--accent);outline-offset:3px}}
.container{{width:min(992px,92%);margin:auto}}
.mast,.brand,.find,.dateline,.card-title-row,.card-actions,.tabs,.tab-btn,.topic-heading,.card-tags{{display:flex;align-items:center}}
.mast{{gap:12px;padding:21px 0}}
.brand{{font:800 22px Arial,sans-serif;letter-spacing:-.8px;gap:8px;color:var(--ink);white-space:nowrap}}
.brand b{{color:var(--accent)}}
.find,#theme-toggle{{background:var(--paper);border:1px solid var(--border);border-radius:10px;height:42px}}
.find{{margin-left:auto;color:var(--muted);gap:8px;padding:0 14px;width:min(350px,53%)}}
.find:focus-within{{box-shadow:0 0 0 2px var(--accent)}}
.search-box{{flex:1;outline:none;color:var(--ink);font-size:14px}}
.search-box::placeholder{{color:var(--muted)}}
#theme-toggle{{width:40px;font-size:22px;line-height:1;flex:none}}
.header{{position:relative;isolation:isolate;overflow:hidden;background:linear-gradient(110deg,var(--sky) 30%,var(--edge));border:1px solid var(--border);border-radius:14px}}
.landscape{{position:absolute;bottom:0;right:0;width:55%;z-index:-1;mask-image:linear-gradient(90deg,transparent 15%,#000 39%)}}
[data-theme="dark"] .landscape{{filter:brightness(.71) saturate(.73)}}
.edition{{width:52%;padding:28px 0 28px 35px;min-height:226px;display:flex;flex-direction:column;justify-content:center}}
.dateline{{gap:16px;flex-wrap:wrap;font-size:14px;color:var(--muted);font-weight:600;line-height:1.4}}
.dateline time{{letter-spacing:1.3px;font:600 14px ui-monospace,Consolas,monospace;color:var(--accent);border-right:1px solid var(--muted);padding-right:16px}}
.header h1{{color:var(--ink);font-family:var(--serif);font-size:clamp(34px,4vw,44px);line-height:1.24;letter-spacing:.06em;margin:12px 0 0}}
.briefing{{font-size:16px;line-height:1.85;overflow-wrap:anywhere;margin-top:12px;text-wrap:pretty}}
.toolbar{{display:flex;flex-direction:column-reverse;margin:14px 0 0}}
.tabs{{gap:clamp(16px,3vw,36px);overflow:auto;border-bottom:1px solid var(--border);scrollbar-width:thin}}
.tab-btn{{flex:none;font-size:16px;gap:8px;min-height:52px;position:relative;border-bottom:2px solid transparent;font-weight:600;color:var(--muted)}}
.tab-btn.active{{color:var(--accent);font-weight:700}}
.tab-btn::after{{content:"";height:3px;background:var(--rule);border-radius:3px;position:absolute;bottom:-2px;left:0;right:0;transform:scaleX(0)}}
.tab-btn.active::after{{transform:scaleX(1)}}
.tab-btn:focus-visible{{outline-offset:-3px}}
.count{{color:var(--muted);font:500 13px/1.6 Arial,sans-serif}}
.tab-btn .count{{min-width:23px;border-radius:6px;background:var(--wash);padding:1px 6px}}
.tab-btn.active .count{{background:var(--soft);color:var(--accent)}}
.topic-section{{display:none}}
.topic-section.active{{display:block}}
.topic-heading{{gap:10px;margin-top:12px;font-size:18px;line-height:2.4;border-bottom:1px solid var(--border);color:var(--ink)}}
body:not(:has(.search-box:not(:placeholder-shown))) .topic-heading{{display:none}}
.footer{{text-align:center;font-size:13px;color:var(--muted);padding:23px 0 36px}}
@media(max-width:820px){{
    .edition{{width:53%;padding:24px 0 24px 24px}}
 }}
@media(max-width:640px){{
    .container{{width:calc(100% - 32px)}}
    .brand{{gap:6px;margin-right:auto}}
    .find{{order:3;width:100%}}
    .edition{{width:100%}}
    .header{{border-radius:13px}}
    .tabs{{gap:0 14px;flex-wrap:wrap}}
    .tab-btn{{font-size:15px;gap:5px}}
    .tab-btn .count{{font-size:12px;min-width:14px;padding:0 3px}}
    .toolbar{{margin-top:6px}}

}}
/* 读态同时使用文字、图形和卡片轮廓。 */
:root{{--new:#a33c13;--stripe:#c85321;--new-tint:#fbe6d6;--seen:#346249;--seen-tint:#e0ebde;--seen-paper:#eeeae2;--seen-text:#655b4e}}
[data-theme="dark"]{{--new:#ffc49b;--stripe:#f38a52;--new-tint:#543124;--seen:#b3dcb8;--seen-tint:#233d31;--seen-paper:#211f1c;--seen-text:#c2b9ac}}
[hidden]{{display:none!important}}
.sr-only{{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}
.stats-bar,.issue,.view-filters,.view-filters button,.read-badge,.card-actions>*,#read-feedback{{display:flex;align-items:center}}
.stats-bar{{gap:18px;padding:16px 0;font-size:14px;color:var(--muted)}}
.view-filters{{padding:3px;gap:2px;background:var(--paper);border:1px solid var(--border);border-radius:12px}}
.view-filters button{{gap:7px;padding:0 16px;border-radius:9px;min-height:36px;white-space:nowrap;font-weight:600}}
.view-filters span{{font:500 13px system-ui,sans-serif;font-variant-numeric:tabular-nums}}
.view-filters button[aria-pressed="true"]{{background:var(--ink);color:var(--paper)}}
.view-filters button[aria-pressed="false"]:hover{{background:var(--soft)}}
.issue{{margin-left:auto;gap:12px;white-space:nowrap;font-variant-numeric:tabular-nums}}
.issue b{{color:var(--ink)}}
progress{{width:112px;height:6px;display:block;border:0;border-radius:6px;overflow:hidden;background:var(--border);accent-color:var(--seen)}}
progress::-webkit-progress-bar{{background:var(--border)}}
progress::-webkit-progress-value{{background:var(--seen);border-radius:6px}}
progress::-moz-progress-bar{{background:var(--seen)}}
.more{{position:relative}}
.more summary{{list-style:none;min-width:40px;line-height:38px;text-align:center;cursor:pointer;letter-spacing:2px;border:1px solid var(--border);border-radius:10px;background:var(--paper)}}
.more summary::-webkit-details-marker{{display:none}}
.more-panel{{position:absolute;right:0;top:calc(100% + 5px);display:grid;background:var(--paper);border:1px solid var(--border);border-radius:12px;box-shadow:0 10px 34px #24180720;z-index:4;padding:6px;width:168px}}
.more-panel button,.more-panel span{{text-align:left;padding:9px 12px}}
.more-panel button:disabled{{opacity:.5;cursor:default}}
.more-panel button:enabled:hover{{background:var(--soft)}}
.more-panel span{{font-size:12px;border-top:1px solid var(--border);color:var(--muted)}}
.cards-grid{{display:grid;gap:12px}}
.card{{position:relative;padding:20px 26px 18px 28px;background:var(--paper);border:1px solid var(--border);border-radius:13px;box-shadow:inset 4px 0 var(--stripe);overflow-wrap:anywhere;min-width:0}}
.card.read{{background:var(--seen-paper);box-shadow:none;border-color:var(--border)}}
.card-header{{display:flex;flex-direction:column-reverse;gap:6px}}
.card-meta{{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:14px;color:var(--muted)}}
.read-badge{{gap:6px;line-height:25px;padding:0 10px;font-size:13px;font-weight:700;border-radius:6px;color:var(--new);background:var(--new-tint);white-space:nowrap}}
.read-badge::before{{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}}
.read .read-badge{{background:var(--seen-tint);color:var(--seen)}}
.read .read-badge::before{{width:9px;height:5px;border-radius:0;background:none;border-left:2px solid;border-bottom:2px solid;transform:translateY(-1px) rotate(-45deg)}}
.card-title{{font-family:var(--serif);font-size:23px;line-height:1.52;font-weight:750}}
.card-title a{{color:var(--ink)}}
.card.read .card-title a{{font-weight:500;color:var(--seen-text)}}
.card.read .card-preview,.card.read .source{{color:var(--seen-text)}}
.card-title a:hover{{text-decoration:underline;text-decoration-color:var(--rule);text-underline-offset:.2em;text-decoration-thickness:1px}}
.relevance{{font-size:13px;color:var(--muted);border-left:1px solid var(--border);padding-left:10px;line-height:1.1}}
.card-preview{{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;line-height:1.82;margin:7px 0;color:var(--text);font-size:16px}}
.card-tags{{gap:6px;flex-wrap:wrap;margin-top:11px;float:left;max-width:53%}}
.tag{{color:var(--muted);font-size:13px;line-height:24px}}
.tag::before{{content:"#";opacity:.8;margin-right:2px}}
.card-actions{{margin-top:8px;gap:12px;justify-content:flex-end;color:var(--muted);font-size:14px;min-height:38px;flex-wrap:wrap}}
.card::after{{content:"";display:block;clear:both}}
.card-actions>*{{justify-content:center;white-space:nowrap;gap:5px;min-height:38px}}
.btn-read{{font-weight:650;margin-right:4px}}
.btn-toggle,.btn-fav{{border:1px solid var(--border);border-radius:9px;background:var(--paper);padding:0 13px;color:var(--text)}}
.btn-toggle:hover,.btn-fav:hover{{background:var(--soft);border-color:var(--rule);color:var(--ink)}}
.btn-toggle:active,.btn-fav:active{{background:var(--border)}}
.btn-toggle::before{{content:"✓";font:600 16px system-ui}}
.read .btn-toggle::before{{content:"↶"}}
.fav-label::before{{content:"☆ 收藏"}}
.faved .fav-label::before{{content:"★ 已收藏";color:var(--gold)}}
#no-results{{text-align:center;padding:38px 16px;background:var(--paper);border:1px solid var(--border);border-radius:12px}}
#no-results button{{display:block;margin:10px auto 0;min-height:40px;color:var(--accent);font-weight:600}}
#read-feedback{{position:fixed;z-index:12;bottom:max(18px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);gap:24px;white-space:nowrap;color:var(--paper);background:var(--ink);padding:3px 15px 3px 20px;border-radius:12px;box-shadow:0 6px 16px #20130026;font-size:14px}}
#read-feedback button{{color:inherit;font-weight:700;min-height:42px;padding:0 5px;text-decoration:underline;text-underline-offset:4px}}
#read-sync{{font-size:14px;color:var(--new);margin-bottom:12px}}
#read-sync button{{font-weight:700;text-decoration:underline}}
@media(max-width:820px){{
    .issue progress{{width:62px}}
    .card-tags{{float:none;max-width:100%}}
    .card-actions{{justify-content:flex-start}}
    .card{{padding:18px 20px 16px}}
}}
@media(max-width:640px){{
    .stats-bar{{gap:6px;padding:10px 0;flex-wrap:wrap}}
    .edition{{padding:15px 15px 16px;min-height:91px}}
    .landscape{{width:54%;top:0;bottom:auto}}
    .header h1{{font-size:clamp(22px,6.6vw,31px);margin-top:4px}}
    .dateline time{{font-size:12px;padding:0;border:0}}
    .dateline{{font-size:12px;gap:7px;width:55%;min-height:18px}}
    .briefing{{margin-top:12px;font-size:14px;line-height:1.73;padding-top:10px;border-top:1px solid var(--border)}}
    .header{{background:var(--sky)}}
    .landscape{{mask-image:linear-gradient(90deg,transparent,#000 33%),linear-gradient(#000 70%,transparent 100%);mask-composite:intersect;max-height:84px}}
    .mast{{padding:10px 0;gap:5px;flex-wrap:wrap}}
    .search-box{{font-size:16px}}
    .brand{{font-size:19px}}
    .find{{margin-top:1px;height:38px}}
    .tab-btn{{min-height:41px}}
    .more summary{{letter-spacing:0}}
    .card-actions{{clear:both}}
    .dateline time{{letter-spacing:.5px}}
    .read-badge{{line-height:24px;padding:0 8px}}
    .view-filters{{flex:1}}
    .view-filters button{{flex:1;justify-content:center;min-height:38px;font-size:14px;padding:0 4px;gap:5px}}
    .issue{{width:100%;order:3;margin:0;gap:10px;font-size:13px}}
    .issue progress{{flex:1}}
    .card{{padding:15px 14px 12px 18px}}
    .card-meta{{padding:0;font-size:13px;gap:8px}}
    .card-title{{font-size:20px}}
    .card-actions{{justify-content:space-between;gap:6px;margin-top:8px;font-size:14px}}
    .card-actions>*{{min-height:42px;line-height:1.4}}
    .btn-toggle,.btn-fav{{padding:0 9px}}
    .card-tags{{margin-top:6px}}
}}
@media(max-width:370px){{
    .btn-toggle,.btn-fav{{padding:0 5px}}
    .btn-toggle::before,.btn-read .arrow{{display:none}}
    .card-actions{{font-size:13px;gap:4px}}
}}
@media(prefers-reduced-motion:no-preference){{
    @keyframes confirmRead{{from{{transform:translateY(3px);opacity:.65}}to{{transform:none;opacity:1}}}}
    .card{{transition:background-color .18s,box-shadow .18s}}
    .read .read-badge{{animation:confirmRead .18s ease-out}}
    .view-filters button{{transition:background-color .15s,color .15s}}
}}

/* 仅在允许动效时播放一次。长文、滚动正文、未读点均静止。 */
@media(prefers-reduced-motion:no-preference){{
    @keyframes morning{{from{{transform:translateY(14px);opacity:.38}}to{{transform:none;opacity:1}}}}
    @keyframes drift{{from{{transform:translateX(-25px)}}to{{transform:none}}}}
    @keyframes wings{{from{{transform:translate(-17px,7px);opacity:.28}}to{{transform:none;opacity:1}}}}
    @keyframes shine{{0%,100%{{opacity:.85}}50%{{opacity:.45}}}}
    @keyframes selectStory{{from{{transform:translateY(4px);opacity:.8}}to{{transform:none;opacity:1}}}}
    @keyframes star{{0%,100%{{transform:scale(1)}}45%{{transform:scale(1.09)}}}}
    .dawn{{animation:morning 1.4s ease-out}}
    .skiff{{animation:drift 2.65s cubic-bezier(.2,.76,.45,1)}}
    .flock{{animation:wings 2s ease-out}}
    .glint{{animation:shine 2.4s ease-out}}
    .tab-btn::after{{transition:transform .2s ease-out}}
    .btn-fav.faved .fav-label{{display:inline-block;animation:star .24s ease-out}}
    body:has(.search-box:placeholder-shown) .topic-section.active{{animation:selectStory .18s ease-out}}
    .card-title a,.btn-read,.tab-btn,.btn-toggle,.btn-fav,.more-panel button{{transition:color .16s}}
    .arrow{{display:inline-block;transition:transform .16s}}
    .btn-read:hover .arrow{{transform:translateX(3px)}}
    #theme-toggle:active{{transform:scale(.94)}}
}}
@media(prefers-reduced-motion:reduce){{
    *,*::before,*::after{{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
}}
/* 卡片的图片来自本期已下载的缩略图，列表不访问外网。 */
.card{{cursor:pointer}}
.card-cover{{width:122px;height:86px;float:right;object-fit:cover;border-radius:9px;margin:2px 0 8px 20px;background:var(--wash)}}
.card:has(.card-cover) .card-tags{{clear:both}}
.card:has(.card-cover) .card-actions{{clear:both}}
.card:has(.card-cover) .card-tags{{float:none;max-width:none}}
@media(min-width:1190px){{
  .landscape{{max-width:566px}}
  .edition{{width:calc(100% - 478px)}}
  .briefing{{max-width:46em}}
  .container{{width:min(1416px,91%)}}
  .cards-grid{{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}}
  .card:not([hidden]){{display:flex;flex-direction:column}}
  .card:has(.card-cover) .card-copy{{display:grid;grid-template-columns:minmax(0,1fr) 122px;column-gap:18px}}
  .card-cover{{grid-column:2;grid-row:1/3;margin:5px 0 0;height:108px}}
  .card-tags{{float:none;max-width:none;margin:5px 0 13px}}
  .card-actions{{margin-top:auto;border-top:1px solid var(--border);padding-top:12px}}
  .card-actions .btn-read{{margin-right:auto}}
  .card-title{{font-size:22px}}
}}
@media(max-width:640px){{
  .card-cover{{width:82px;height:74px;margin:3px 0 6px 10px}}
  .card:has(.card-cover) .card-preview{{clear:both}}
}}
@media(max-width:365px){{.card-cover{{width:64px;height:64px}}}}
@media(hover:hover) and (pointer:fine){{
  .card:hover,.card:focus-within{{border-color:var(--accent);box-shadow:inset 4px 0 var(--stripe),0 9px 24px #45280014}}
  .card.read:hover,.card.read:focus-within{{box-shadow:0 9px 24px #45280014}}
  .card:hover .card-title a{{color:var(--accent)}}
  .card:hover .arrow{{transform:translateX(4px)}}
  .btn-toggle:hover,.btn-fav:hover{{background:var(--soft);border-color:var(--accent)}}
}}
@media(prefers-reduced-motion:no-preference){{
  @keyframes unfoldCard{{from{{opacity:.65;translate:0 7px}}to{{opacity:1;translate:0 0}}}}
  .topic-section.active .card:nth-child(-n+6){{animation:unfoldCard .27s ease-out backwards}}
  .topic-section.active .card:nth-child(n+3){{animation-delay:.05s}}
  .topic-section.active .card:nth-child(n+5){{animation-delay:.1s}}
  .card{{transition:background-color .18s,box-shadow .22s,border-color .22s,transform .22s cubic-bezier(.2,.75,.3,1)}}
  .card-cover,.btn-toggle,.btn-fav{{transition:transform .22s,background-color .18s,color .18s,border-color .18s}}
  @media(hover:hover) and (pointer:fine){{
    .card:hover{{transform:translateY(-4px)}}
    .card:hover .card-cover{{transform:scale(1.035)}}
  }}
  .card:active:not(:has(button:active)){{transform:scale(.996)}}
  .card-actions button:active{{transform:scale(.94)}}
}}
</style>
</head>
<body>
<div class="container">

<div class="mast">
    <div class="brand"><svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><path fill="#78521d" d="M6 2h20a4 4 0 014 4v16a4 4 0 01-4 4H15l-8 5v-5H6a4 4 0 01-4-4V6a4 4 0 014-4Z"/><path d="m9 9 5 5-5 5" stroke="white" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M17 19h6" stroke="#ffd987" stroke-width="3"/></svg><span>weflow<b>-cli</b></span></div>
    <label class="find"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="m12.5 12.5 5 5"/></svg>
    <input type="search" class="search-box" placeholder="搜索标题、来源或标签" aria-label="搜索文章标题、来源或标签" oninput="doSearch(this.value)"></label>
    <button id="theme-toggle" aria-label="切换阅读器明暗主题" title="切换明暗主题">☾</button>
</div>
<header class="header">
    <svg class="landscape" viewBox="0 0 600 250" preserveAspectRatio="xMaxYMax meet" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="lake" x2="0" y2="1"><stop stop-color="#edcf9a"/><stop offset=".48" stop-color="#e5cb9d"/><stop offset="1" stop-color="#cfb07e"/></linearGradient>
        <linearGradient id="mist" x2="0" y2="1"><stop stop-color="#b28a55"/><stop offset=".9" stop-color="#e8d5ae"/></linearGradient>
        <linearGradient id="rock" x2=".2" y2="1"><stop stop-color="#795434"/><stop offset="1" stop-color="#d5b37e"/></linearGradient>
        <linearGradient id="disc" x2="0" y2="1"><stop stop-color="#df7538"/><stop offset="1" stop-color="#f3b866"/></linearGradient>
        <pattern id="ripple" width="112" height="17" patternUnits="userSpaceOnUse">
          <path d="M15 4h18m9 6h38m-10 3h12m11-9h12" stroke="#fff6d9" stroke-width="1" opacity=".65"/>
        </pattern>
        <pattern id="etch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <path d="M0 0v6" stroke="#ffedbc" stroke-width="1" opacity=".48"/>
        </pattern>
        <path id="crag" d="M279 159l43-22 16-4 26-15 11 2 33-20 19-3 35-23 9 1 24-16 8 3 32-22 8 5 9-1 20-10 15 6 13-17v154Z"/>
        <path id="isle" d="M360 193l28-6 5-5 33-3 21-13 28-2 27-19 17 2 21-14 24-1 36-22v91l-102-3-29 4z"/>
        <g id="fir">
          <path fill="currentColor" d="M0 0l-2 42h4zM0 0l-6 14 4-2-7 10 6-2-9 12 12-5 11 4-8-11 6 1-8-10 5 2Z"/>
        </g>
        <g id="grove">
          <use href="#fir" transform="translate(0 20) scale(.6)"/><use href="#fir" transform="translate(9 8) scale(.79)"/>
          <use href="#fir" transform="translate(20 16) scale(.7)"/><use href="#fir" transform="translate(29 0)"/>
          <use href="#fir" transform="translate(42 15) scale(.8)"/><use href="#fir" transform="translate(48 12) scale(.93)"/>
        </g>
      </defs>
      <g class="dawn"><circle cx="327" cy="84" r="40" fill="url(#disc)"/></g>
      <path stroke="#fff6db" stroke-linecap="round" fill="none" opacity=".77" stroke-width="2.3" d="M207 83h87m-37-5h49m39 13h88m-142 10h71m-19-4h49m-150-49h23m111 6h60"/>
      <path d="M0 136l47-16 28 4 32-9 25-17 8 1 31-15 25 9 20-17 23 14 6-2 42 23 31-10 24 7 37-20 9 1 34-19 17 5 23-12 17 1 24-14 14 38v80H0Z" fill="url(#mist)" opacity=".59"/>
      <path d="M0 99l63-9 32 13 22 1 17 8 7-3 33 7 26-7 30 7 13-5 55 17 21 1 75 34H0Z" fill="url(#mist)"/>
      <use href="#crag" fill="url(#rock)"/><use href="#crag" fill="url(#etch)"/>
      <path d="M312 160l75-22 31 3 51-15 46-29 21 1 27-16 18 2 19-12v101Z" fill="#8f6b43" opacity=".85"/>
      <path d="M0 151h600v99H0Z" fill="url(#lake)"/><path d="M0 151h600v99H0Z" fill="url(#ripple)"/>
      <path fill="#ab895c" d="M0 132l69-11 25 9 28-4 24 14 39 2 25 9 53 5-50 4-93-2L0 170Z"/>
      <path fill="#876643" d="M367 151l44-8 33 3 49-13 58-27 49-15v71Z"/>
      <g stroke="#fff6cf" stroke-width="2.2" stroke-linecap="round" class="glint">
        <path d="M295 154h58m-53 5h31m7 0h10m-62 6h36m8 0h19m-46 7h53m-62 6h26m8 0h8m-26 7h36m-55 8h27m8 0h15m-36 7h46m-59 8h36m9 0h10m-30 10h24m-49 11h33m-16 10h25"/>
      </g>
      <g fill="none" stroke="#513421" stroke-linecap="round" stroke-width="1.8" class="flock">
        <path d="M187 57q9 0 13 6 2-8 12-11m6-15q8 1 10 6 2-5 8-8m14 18q6-1 10 4 1-6 9-7m-110 16q5 0 8 4 2-5 7-6"/>
      </g>
      <g color="#77512e"><use href="#grove" transform="translate(447 148) scale(.57)"/><use href="#grove" transform="translate(482 119) scale(.78)"/><use href="#grove" transform="translate(527 100) scale(.97)"/><use href="#grove" transform="translate(571 86) scale(.92)"/></g>
      <use href="#isle" fill="#715036"/><use href="#isle" fill="url(#etch)" opacity=".65"/>
      <g class="skiff">
        <path d="M193 193q31 6 73-1l-8 7-48 1z" fill="#412c1d"/>
        <path d="M213 195l4-9q12-6 24 1l5 8z" fill="#9f411e"/>
        <path d="M218 194l3-7 7-1 1 8m5 0v-8l5 2 3 6" fill="#fbe1a5"/>
        <path d="M206 194l2-10m-4 7 5-6 5 5m-18-10 25 20" stroke="#382817" stroke-width="1.7" fill="none"/>
        <circle cx="208" cy="182" r="2.1" fill="#382817"/>
        <path stroke="#70512e" opacity=".62" d="M194 204h71m-68 4h18m6 0h35m-26 4h20"/>
      </g>
      <path d="M600 162l-67 30-31 4-25 8-4 6-33 6-15 10-41 7-34 17h250Z" fill="#533b28"/>
      <g color="#483224"><use href="#grove" transform="translate(508 144) scale(1.45)"/><use href="#grove" transform="translate(550 91) scale(2.1)"/><use href="#grove" transform="translate(464 176) scale(.95)"/></g>
      <path fill="#33271d" d="M600 179l-47 15-29 12-49 10-26 15-57 19h208Z"/>
    </svg>
    <div class="edition">
      <div class="dateline"><time>{escape_html(date_str)}</time><span>共 {total} 篇</span>{action_link}</div>
      <h1>公众号日报</h1>
      {briefing_html}
    </div>
</header>

<div class="toolbar">
    <div class="stats-bar">
        <div class="view-filters" role="group" aria-label="筛选当前分类或搜索结果">
            <button data-filter="all" aria-pressed="true" onclick="setFilter('all')">全部 <span>0</span></button>
            <button data-filter="unread" id="btn-filter-unread" aria-pressed="false" onclick="setFilter('unread')">未读 <span>0</span></button>
            <button data-filter="read" aria-pressed="false" onclick="setFilter('read')">已读 <span>0</span></button>
        </div>
        <div class="issue" role="status">
            <span>本期已读 <b id="issue-read">0</b> / {total}</span>
            <progress id="issue-progress" max="{max(1,total)}" value="0" aria-label="本期阅读进度"></progress>
            <span class="sr-only">剩余 <span id="unread-count">0</span> 篇未读</span>
        </div>
        <details class="more">
            <summary aria-label="更多阅读操作" title="更多阅读操作">•••</summary>
            <div class="more-panel">
                <button id="mark-all" onclick="markAllRead()">整期标为已读</button>
                <button id="clear-all" onclick="clearAll()">整期标为未读</button>
                <button onclick="exportFav()" id="btn-export-fav">导出收藏</button>
                <span id="sync-indicator" style="display:none">本地模式</span>
            </div>
        </details>
    </div>

    <nav class="tabs">
    {''.join(nav_items)}
        <button class="tab-btn" data-topic="收藏"
                onclick="switchTab('收藏')">
            收藏 <span class="count" id="fav-count">0</span>
        </button>
    </nav>
</div>

<div id="read-sync" hidden role="status">已保存在本浏览器，暂未同步到本地服务。<button onclick="reconcileReads().then(applyState).catch(()=>{{}})">重试</button></div>
<div id="read-feedback" hidden><span role="status"></span><button type="button">撤销</button></div>
<div id="no-results" role="status" hidden><span></span><button onclick="setFilter('all')">显示全部</button></div>
            <section class="topic-section" id="section-收藏" data-topic="收藏">
                <h2 class="topic-heading">
                    收藏 <span class="count" id="fav-section-count">0 篇</span>
                </h2>
                <div class="cards-grid" id="fav-cards">
                    <div class="fav-empty">点击文章上的 ☆ 即可收藏<br>收藏的文章会显示在这里</div>
                </div>
            </section>

{''.join(topic_sections)}

<div class="footer">
    生成于 {datetime.now().strftime('%Y-%m-%d %H:%M')} · 阅读状态保存在浏览器中
</div>

</div>

<script>
const STORAGE_KEY = 'weflow_read_{date_str}';
const FAV_STORAGE_KEY = 'weflow_fav_{date_str}';
const ALL_IDS = {json.dumps([a['id'] for a in articles_json], ensure_ascii=False)};

function getState() {{
    try {{
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{{}}');
    }} catch(e) {{ return {{}}; }}
}}
function saveState(state) {{
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}}
const UNREAD_KEY = 'weflow_unread_{date_str}';
const PENDING_KEY = STORAGE_KEY + '_pending';
const KNOWN = new Set(ALL_IDS);
const originalCards = [...document.querySelectorAll('.topic-section:not(#section-收藏) .card')];
const cardIndex = new Map(originalCards.map(card=>[card.dataset.id,card]));
const filters = [...document.querySelectorAll('[data-filter]')];
const searchBox = document.querySelector('.search-box');
let mode = ({{'1':'unread', '2':'read'}})[sessionStorage.getItem(UNREAD_KEY)] || 'all';
let undoTimer, syncRunning = false, syncAgain = false;
function pendingReads() {{
    try {{ return JSON.parse(localStorage.getItem(PENDING_KEY) || '{{}}'); }}
    catch {{ return {{}}; }}
}}
function queueChanges(changes) {{
    if (!IS_LOCALHOST) return;
    const pending = Object.assign(pendingReads(), changes);
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    flushChanges();
}}
async function flushChanges() {{
    if (syncRunning) {{ syncAgain = true; return; }}
    syncRunning=true;
    const status=document.getElementById('read-sync');
    try {{
        for (const read of [true,false]) {{
            const ids=Object.entries(pendingReads()).filter(([id,value])=>KNOWN.has(id) && value===read).map(([id])=>id);
            for (let i=0;i<ids.length;i+=24) {{
                const part=ids.slice(i,i+24);
                const res=await fetch('/api/read/toggle',{{method:'POST',keepalive:true,
                    headers:{{'Content-Type':'application/json'}},body:JSON.stringify({{ids:part,read}})}});
                if (!res.ok || !(await res.json()).ok) throw new Error('read sync failed');
                const pending=pendingReads();
                for (const id of part) if (pending[id]===read) delete pending[id];
                localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
            }}
        }}
        status.hidden=true;
    }} catch {{
        status.hidden=false;
    }} finally {{
        syncRunning=false;
        if (syncAgain) {{ syncAgain=false; flushChanges(); }}
    }}
}}
async function reconcileReads() {{
    const response=await fetch('/api/read/list',{{cache:'no-store'}});
    if (!response.ok) throw new Error('read list failed');
    const remote=await response.json(), local=getState(), pending=pendingReads();
    for (const id of ALL_IDS) {{
        if (Object.hasOwn(pending,id)) continue;
        if (remote[id]) local[id]=true;
        else if (local[id]) pending[id]=true;
    }}
    saveState(local);
    queueChanges(pending);
}}
function showUndo(message, previous) {{
    const toast=document.getElementById('read-feedback');
    clearTimeout(undoTimer);
    toast.querySelector('span').textContent=message;
    toast.hidden=false;
    toast.querySelector('button').onclick=()=>{{
        toast.hidden=true;
        setReads(previous);
    }};
    undoTimer=setTimeout(()=>{{toast.hidden=true;}},5500);
}}
function setReads(targets, message) {{
    const state=getState(), changes={{}}, previous={{}};
    for (const [id,read] of Object.entries(targets)) {{
        if (!KNOWN.has(id) || !!state[id]===read) continue;
        previous[id]=!!state[id];
        changes[id]=read;
        if (read) state[id]=true;
        else delete state[id];
    }}
    if (!Object.keys(changes).length) return;
    saveState(state);
    queueChanges(changes);
    applyState();
    if (message) showUndo(message,previous);
}}
function markRead(id) {{ setReads({{[id]:true}}); }}
function toggleRead(id) {{
    const read=!getState()[id];
    setReads({{[id]:read}},read?'已标为已读':'已恢复为未读');
}}
function setIssue(read) {{
    const state=getState();
    const ids=ALL_IDS.filter(id=>!!state[id]!==read);
    const label=read?'已读':'未读';
    if (!ids.length || !confirm('将本期所有分类中的 '+ids.length+' 篇文章标为'+label+'？')) return;
    setReads(Object.fromEntries(ids.map(id=>[id,read])),ids.length+' 篇已标为'+label);
}}
function markAllRead() {{ setIssue(true); }}
function clearAll() {{ setIssue(false); }}
function applyState() {{
    const state=getState();
    let unread=0;
    for (const id of ALL_IDS) if (!state[id]) unread++;
    document.querySelectorAll('.card').forEach(card=>{{
        const read=!!state[card.dataset.id];
        if (card.dataset.read===String(read)) return;
        card.dataset.read=String(read);
        card.classList.toggle('read',read);
        card.querySelector('.read-badge').textContent=read?'已读':'未读';
        card.querySelector('.toggle-label').textContent=read?'标为未读':'标为已读';
        card.querySelector('.read-label').textContent=read?'再次阅读':'阅读全文';
    }});
    document.getElementById('unread-count').textContent=unread;
    document.getElementById('issue-read').textContent=ALL_IDS.length-unread;
    document.getElementById('issue-progress').value=ALL_IDS.length-unread;
    document.getElementById('mark-all').disabled=!unread;
    document.getElementById('clear-all').disabled=unread===ALL_IDS.length;
    updateList();
}}
function setFilter(next) {{
    mode=next;
    sessionStorage.setItem(UNREAD_KEY,({{all:'0',unread:'1',read:'2'}})[mode]);
    updateList();
}}
function updateList() {{
    const q=searchBox.value.trim().toLowerCase(), topic=currentTopic();
    const totals={{all:0,unread:0,read:0}};
    document.querySelectorAll('.topic-section').forEach(section=>{{
        const inScope=q?section.dataset.topic!=='收藏':section.dataset.topic===topic;
        let visible=0;
        if (inScope) section.querySelectorAll('.card').forEach(card=>{{
            const match=!q || (card.dataset.id+' '+card.querySelector('.card-title').textContent+' '+
                card.querySelector('.source').textContent+' '+card.querySelector('.card-tags').textContent+' '+
                card.querySelector('.card-preview').textContent).toLowerCase().includes(q);
            const key=card.classList.contains('read')?'read':'unread';
            if (match) {{ totals.all++; totals[key]++; }}
            const show=match && (mode==='all'||mode===key);
            card.hidden=!show;
            if (show) visible++;
            else card.classList.remove('keyboard-focus');
        }});
        section.classList.toggle('active',inScope && visible>0);
        if (q) section.querySelector('.topic-heading .count').textContent=visible+' 篇';
        else if (inScope) section.querySelector('.topic-heading .count').textContent=totals.all+' 篇';
    }});
    document.querySelectorAll('.tab-btn').forEach(b=>{{
        const selected=!q && b.dataset.topic===topic;
        b.classList.toggle('active',selected);
        b.setAttribute('aria-pressed',String(selected));
    }});
    filters.forEach(b=>{{
        b.setAttribute('aria-pressed',String(b.dataset.filter===mode));
        b.querySelector('span').textContent=totals[b.dataset.filter];
    }});
    const empty=document.getElementById('no-results');
    empty.hidden=totals[mode]>0;
    if (!empty.hidden) {{
        const scope=q?'匹配的文章':topic==='收藏'?'收藏夹':'「'+topic+'」';
        empty.querySelector('span').textContent=totals.all
            ? (mode==='unread'?scope+'已全部读完。':scope+'暂无已读文章。')
            : q?'没有匹配的文章，试试其他关键词。':topic==='收藏'?'收藏夹还是空的，点击文章下方的 ☆ 收藏。':'本期暂无文章。';
        empty.querySelector('button').hidden=!totals.all;
    }}
}}
function switchTab(topic) {{
    searchBox.value='';
    sessionStorage.setItem('weflow_tab_{date_str}', topic);
    try {{ history.replaceState(null, '', '#' + topic); }} catch(e) {{}}
    if (topic==='收藏') renderFavSection();
    updateList();
}}
function doSearch() {{ updateList(); }}

function currentTopic() {{
    const topics = [...document.querySelectorAll('.tab-btn')].map(b => b.dataset.topic);
    const hash = window.location.hash.slice(1);
    const fromHash = topics.find(t => encodeURIComponent(t) === hash || t === hash);
    const saved = sessionStorage.getItem('weflow_tab_{date_str}');
    return fromHash || (topics.includes(saved) ? saved : topics[0]);
}}
// --- Favorites ---
const IS_LOCALHOST = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const API_BASE = IS_LOCALHOST ? '/api/fav' : null;

function getFavState() {{
    try {{
        return JSON.parse(localStorage.getItem(FAV_STORAGE_KEY) || '[]');
    }} catch(e) {{ return []; }}
}}
function saveFavState(arr) {{
    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(arr));
}}
function isFaved(id) {{
    return getFavState().includes(id);
}}
async function toggleFav(id) {{
    if (API_BASE) {{
        // 实时模式：调 API 写入磁盘
        try {{
            const res = await fetch(API_BASE + '/toggle', {{
                method: 'POST',
                headers: {{'Content-Type': 'application/json'}},
                body: JSON.stringify({{id: id}})
            }});
            const data = await res.json();
            if (data.ok) {{
                await loadFavFromServer();
            }}
        }} catch(e) {{
            console.error('API 请求失败，回退到本地模式', e);
            toggleFavLocal(id);
        }}
    }} else {{
        toggleFavLocal(id);
    }}
}}
function toggleFavLocal(id) {{
    const arr = getFavState();
    const idx = arr.indexOf(id);
    if (idx >= 0) {{ arr.splice(idx, 1); }}
    else {{ arr.push(id); }}
    saveFavState(arr);
    applyFavState();
}}
async function loadFavFromServer() {{
    try {{
        const res = await fetch(API_BASE + '/list');
        const data = await res.json();
        saveFavState(data);
        applyFavState();
    }} catch(e) {{
        console.error('加载收藏列表失败', e);
    }}
}}
function applyFavState() {{
    const favs = getFavState();
    // Update fav buttons
    document.querySelectorAll('.btn-fav').forEach(btn => {{
        const card = btn.closest('.card');
        if (!card) return;
        const id = card.getAttribute('data-id');
        if (favs.includes(id)) {{
            btn.classList.add('faved');
            card.classList.add('faved');
        }} else {{
            btn.classList.remove('faved');
            card.classList.remove('faved');
        }}
    }});
    const countEl=document.getElementById('fav-count');
    if (countEl) countEl.textContent=favs.filter(id=>cardIndex.has(id)).length;
    if (currentTopic()==='收藏') {{
        renderFavSection();
        updateList();
    }}
}}
function renderFavSection() {{
    const container=document.getElementById('fav-cards');
    const clones=[];
    for (const id of new Set(getFavState())) {{
        const card=cardIndex.get(id);
        if (!card) continue;
        const copy=card.cloneNode(true);
        copy.classList.remove('keyboard-focus');
        clones.push(copy);
    }}
    container.replaceChildren(...clones);
}}
document.addEventListener('click',e=>{{
    const more=document.querySelector('.more');
    if (!more.contains(e.target)||e.target.closest('button')) more.open=false;
}});
document.addEventListener('keydown',e=>{{
    const more=document.querySelector('.more');
    if (e.key==='Escape' && more.open) {{
        more.open=false;
        more.querySelector('summary').focus();
        e.stopImmediatePropagation();
    }}
}});
function applyViewMode() {{
    // 默认 HTML 渲染模式，所有链接指向 article.html
    document.querySelectorAll('.card-title a, .btn-read').forEach(a => {{
        const card = a.closest('.card');
        if (!card) return;
        const id = card.getAttribute('data-id');
        if (!id) return;
        a.setAttribute('href', 'article.html?file=' + encodeURIComponent(id) + '&date={date_str}');
    }});
}}

function exportFav() {{
    const favs = getFavState();
    if (IS_LOCALHOST) {{
        alert('✅ 收藏已实时同步到磁盘！\\n\\n' + favs.length + ' 篇收藏在 收藏/ 文件夹中');
        return;
    }}
    const blob = new Blob([JSON.stringify(favs, null, 2)], {{type: 'application/json'}});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '.fav_state.json';
    a.click();
    URL.revokeObjectURL(url);
    alert('已导出 ' + favs.length + ' 篇收藏到 .fav_state.json\\n\\n运行: python scripts/sync_fav.py --date {date_str}');
}}

// Init
(async function() {{
    initDarkMode();
    // 关图 / 缩略图加载失败：去掉小图，标题、来源、摘要与已读状态照常可用（WF27-18）。
    for (const img of document.querySelectorAll('.card-cover')) {{
        const dropBrokenCover = () => {{ img.remove(); }};
        img.addEventListener('error', dropBrokenCover, {{ once: true }});
        if (img.complete && img.naturalWidth === 0) dropBrokenCover();
    }}
    applyViewMode();
    applyState();
    applyFavState();
    window.addEventListener('storage',e=>{{
        if (e.key===STORAGE_KEY) applyState();
        if (e.key===FAV_STORAGE_KEY) applyFavState();
    }});
    window.addEventListener('pageshow',e=>{{
        if (e.persisted) {{ applyState(); applyFavState(); }}
    }});

    // 恢复滚动位置（兼容 bfcache）
    const KEY = 'weflow_scroll_{date_str}';
    function restoreScroll() {{
        const y = sessionStorage.getItem(KEY);
        if (y) window.scrollTo(0, parseInt(y));
    }}
    restoreScroll();
    window.addEventListener('pageshow', (e) => {{ if (e.persisted) restoreScroll(); }});

    // 滚动时保存
    let scrollTimer;
    window.addEventListener('scroll', () => {{
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => sessionStorage.setItem(KEY, String(window.scrollY)), 150);
    }}, {{passive: true}});

    // 点击文章链接时立即保存
    document.addEventListener('click', (e) => {{
        const link = e.target.closest('.card-title a, .btn-read');
        if (link) sessionStorage.setItem(KEY, String(window.scrollY));
    }});
    if (IS_LOCALHOST) {{
        await loadFavFromServer();
        try {{ await reconcileReads(); }}
        catch {{ document.getElementById('read-sync').hidden=false; }}
        const indicator = document.getElementById('sync-indicator');
        if (indicator) {{ indicator.style.display = ''; }}
        const exportBtn = document.getElementById('btn-export-fav');
        if (exportBtn) {{ exportBtn.textContent = '导出收藏'; exportBtn.title = '收藏已实时同步到磁盘'; }}
    }}
    // 无论是否 localhost，都应用已读状态到界面
    applyState();
    initKeyboard();
}})();

// ==== Dark Mode ====
function initDarkMode() {{
    const toggle = document.getElementById('theme-toggle');
    if (!toggle) return;
    toggle.addEventListener('click', () => {{
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        document.documentElement.setAttribute('data-theme', isDark ? '' : 'dark');
        toggle.textContent = isDark ? '☾' : '☀';
        localStorage.setItem('theme', isDark ? 'light' : 'dark');
    }});
    const saved = localStorage.getItem('theme');
    if (saved === 'dark') {{
        document.documentElement.setAttribute('data-theme', 'dark');
        toggle.textContent = '☀';
    }}
}}

// ==== Keyboard Shortcuts ====
function initKeyboard() {{
    let focused = null;
    function focusCard(card) {{
        if (focused) focused.classList.remove('keyboard-focus');
        focused = card;
        if (!card) return;
        card.classList.add('keyboard-focus');
        card.scrollIntoView({{block:'center', behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'}});
    }}
    document.querySelector('.search-box').addEventListener('input', () => focusCard(null));
    document.querySelector('.toolbar').addEventListener('click', () => focusCard(null));
    document.addEventListener('keydown', (e) => {{
        if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing ||
            e.target.closest('input, textarea, select, [contenteditable]')) return;
        const key = e.key.toLowerCase();
        if (key === 'escape') {{
            focusCard(null);
            document.querySelector('.search-box').focus();
            return;
        }}
        if (!['j', 'k', 'enter', 'f'].includes(key)) return;
        const cards = [...document.querySelectorAll('.topic-section.active .card')]
            .filter(card => card.getClientRects().length);
        if (!cards.length) return;
        const index = cards.indexOf(focused);
        if (key === 'j' || key === 'k') {{
            if (e.target.closest('button,a,summary')) e.target.blur();
            e.preventDefault();
            const next = index + (key === 'j' ? 1 : -1);
            focusCard(cards[Math.max(0, Math.min(cards.length - 1, next))]);
        }} else if (index >= 0 && key === 'enter' && !e.target.closest('button,a,summary')) {{
            e.preventDefault();
            focused.querySelector('a[href]')?.click();
        }} else if (index >= 0 && key === 'f') {{
            toggleFav(focused.dataset.id);
        }}
    }});
}}
</script>
</body>
</html>'''
    return html


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    import argparse
    parser = argparse.ArgumentParser(description='生成公众号日报 HTML 页面')
    parser.add_argument('--date', help='日期 YYYY-MM-DD, 默认今天')
    parser.add_argument('--output', help='输出路径（默认在日报目录下的 index.html）')
    parser.add_argument('--exclude-topics', default='',
                        help='不展示的主题，逗号分隔（如 新闻,投资）；只影响这一页，不改产物')
    args = parser.parse_args()

    if args.date:
        target_date = datetime.strptime(args.date, '%Y-%m-%d')
    else:
        from datetime import timezone, timedelta
        tz = timezone(timedelta(hours=8))
        target_date = datetime.now(tz)
    date_str = target_date.strftime('%Y-%m-%d')
    date_dir = os.path.join(SOURCE_ROOT, date_str)

    if not os.path.isdir(date_dir):
        print(f'[ERROR] 目录不存在: {date_dir}')
        sys.exit(1)

    exclude = excluded_topics(load_config(), args.exclude_topics,
                              protected=(TOPIC_ORDER[0],))  # 第一项=这份日报的主体
    if exclude:
        print('🚫 已排除主题: ' + '/'.join(t for t in TOPIC_ORDER if t in exclude))
    topics = collect_articles(date_dir, exclude)
    if not topics:
        print(f'[ERROR] 未找到任何文章')
        sys.exit(1)

    action_exist = os.path.exists(os.path.join(date_dir, '行动建议.md'))

    # Extract briefing from README
    briefing = ''
    readme_path = os.path.join(date_dir, 'README.md')
    if os.path.exists(readme_path):
        try:
            with open(readme_path, 'r', encoding='utf-8') as f:
                readme = f.read()
            # Find briefing line, extract all subsequent > lines (blockquote)
            lines = readme.split('\n')
            in_briefing = False
            briefing_lines = []
            for line in lines:
                if '📋' in line and '简报' in line:
                    in_briefing = True
                    continue
                if in_briefing:
                    if line.startswith('> '):
                        text = line[2:].strip()
                        if text:
                            briefing_lines.append(text)
                    elif not line.startswith('>') and briefing_lines:
                        break  # End of blockquote
            briefing = ' '.join(briefing_lines)
        except:
            pass

    html = generate_html(date_str, topics, action_exist, briefing)

    out_path = args.output or os.path.join(date_dir, 'index.html')
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)

    # 生成行动建议 HTML
    action_md_path = os.path.join(date_dir, '行动建议.md')
    action_html_path = os.path.join(date_dir, '行动建议.html')
    if os.path.exists(action_md_path):
        generate_action_html(date_str, action_md_path, action_html_path)
        print(f'✓ 行动建议 HTML 生成完成: {action_html_path}')

    # 生成 article.html — 从永久模板复制
    article_html_path = os.path.join(date_dir, 'article.html')
    template = os.path.join(SOURCE_ROOT, '.template', 'article.html')
    if os.path.exists(template):
        shutil.copy2(template, article_html_path)
    else:
        generate_article_viewer(article_html_path)
    _inline_marked_js(article_html_path)

    # 注入本地图片映射，优先用本地图片避免代理延迟
    image_map_path = os.path.join(date_dir, '.image_map.json')
    if os.path.exists(image_map_path):
        img_map = _day_image_map(date_dir)
        if img_map and os.path.exists(article_html_path):
            with open(article_html_path, 'r', encoding='utf-8') as f:
                article_html = f.read()
            # Escape < in JSON to prevent XSS via </script> injection
            img_map_json = json.dumps(img_map, ensure_ascii=False).replace('<', '\\u003c')
            img_map_js = '<script>window._IMG_MAP=' + img_map_json + ';</script>'
            # 注入到 </head> 之前
            article_html = article_html.replace('</head>', img_map_js + '\n</head>', 1)
            with open(article_html_path, 'w', encoding='utf-8') as f:
                f.write(article_html)

    total = sum(len(v) for v in topics.values())
    print(f'✓ HTML 生成完成: {out_path}')
    print(f'  共 {total} 篇文章, {len(topics)} 个主题')


if __name__ == '__main__':
    main()
