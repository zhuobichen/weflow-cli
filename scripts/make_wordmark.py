"""生成 README 字标（SVG，文字转路径）—— 三个候选风格。

为什么用"代码生成 + 转路径"而不是直接写艺术字：
1. PNG 在高分屏会糊、深色模式没法单独出一版；
2. Unicode 伪粗体（`𝗪𝗲𝗙𝗹𝗼𝘄`）不可搜索、复制出来是乱码字母、读屏软件读不出；
3. 文字转成 `<path>` 后，读者机器上有没有这个字体都不影响渲染，改字重跑一次即可。

跑法：
    python scripts/make_wordmark.py            # 三个候选写到 tmp_test/wordmark/
    python scripts/make_wordmark.py --pick a   # 只出选中的那一版，写 docs/assets/
"""
from __future__ import annotations

import argparse
import os
import pathlib
import sys

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.misc.transform import Transform
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONTS = pathlib.Path(os.environ.get('WINDIR', r'C:\Windows')) / 'Fonts'
# LXGW WenKai 是 OFL-1.1 的开源字体（27k★），不随仓库分发：要用时下载到缓存目录。
# SVG 是**已经转成路径**的，读者不需要它；只有改字重/改字时才需要这份字体。
LXGW_URL = 'https://github.com/lxgw/LxgwWenKai/releases/download/v1.520/LXGWWenKai-Medium.ttf'
FONT_CACHE = pathlib.Path(os.environ.get('LOCALAPPDATA') or pathlib.Path.home()) / 'weflow-cli' / 'fonts'
WORD = 'weflow-cli'

# 三种风格：字体、字重、字号、渐变、阴影、是否带终端前缀
STYLES = {
    'a': {
        'label': 'Bahnschrift 700 · 品牌绿渐变 · 细描边',
        'font': FONTS / 'bahnschrift.ttf', 'wght': 700,
        'size': 120, 'tracking': 0, 'prefix': '',
        'grad': ('#07C160', '#0B8F4B'), 'shadow': None, 'stroke': ('#045F32', 1.5),
        'dark_grad': ('#4BE38B', '#18B564'), 'dark_stroke': ('#0A6B3C', 1.5),
    },
    'b': {
        'label': 'Cascadia Code Bold · 终端风（等宽 + $ 前缀）',
        'font': FONTS / 'CascadiaCode.ttf', 'wght': 700,
        'size': 104, 'tracking': 0, 'prefix': '$ ',
        'grad': ('#5EEAD4', '#07C160'), 'shadow': ('#0B2B1E', 6, 6), 'stroke': None,
        'dark_grad': ('#A7F3D0', '#34D399'), 'dark_stroke': None,
    },
    'd': {
        # 设计工作台「霞鹜文楷 LXGW WenKai」（ty-lxgw-lxgwwenkai）：楷体骨架、带手写起伏；
        # 要点里写了"字重少（Light/Regular/Medium）""标题重压时配思源黑"——所以这里只用 Medium、
        # 不加描边/硬投影（楷体配硬阴影会显脏），靠字号和字距撑气场。
        'label': 'LXGW WenKai Medium · 楷体手写感 · 柔和绿',
        'font': FONT_CACHE / 'LXGWWenKai-Medium.ttf', 'wght': 500,
        'size': 132, 'tracking': 1.0, 'prefix': '',
        # 1px 同色系描边：楷体笔画细，README 里缩到 ~360px 宽时纯填充会发虚（本地对比过 d 与 d2）
        'grad': ('#0DBE63', '#07924A'), 'shadow': None, 'stroke': ('#0AA555', 1.0),
        'dark_grad': ('#57E39B', '#1FB86A'), 'dark_stroke': ('#2FC97C', 1.0),
        'download': (LXGW_URL, 'LXGWWenKai-Medium.ttf'),
    },
    'e': {
        # 纯黑版：和品牌绿拉开，适合"极简/纸质"观感；深色模式用近白，避免黑底黑字看不见。
        'label': 'LXGW WenKai Medium · 纯黑（深色模式近白）',
        'font': FONT_CACHE / 'LXGWWenKai-Medium.ttf', 'wght': 500,
        'size': 132, 'tracking': 1.0, 'prefix': '',
        'grad': ('#111111', '#111111'), 'shadow': None, 'stroke': None,
        'dark_grad': ('#F2F2F2', '#F2F2F2'), 'dark_stroke': None,
        'download': (LXGW_URL, 'LXGWWenKai-Medium.ttf'),
    },
    'c': {
        'label': 'Segoe UI Black · 错位投影 · 青绿渐变',
        'font': FONTS / 'segoeuib.ttf', 'wght': 700,
        'size': 124, 'tracking': 1.5, 'prefix': '',
        'grad': ('#22D3EE', '#07C160'), 'shadow': ('#062A22', 5, 6), 'stroke': None,
        'dark_grad': ('#67E8F9', '#34D399'), 'dark_stroke': None,
    },
}


def ensure_font(style):
    """风格声明了 `download` 且本地没有时，下载到缓存目录（OFL，不写进仓库）。"""
    spec = style.get('download')
    path = pathlib.Path(style['font'])
    if not spec or path.exists():
        return
    url, name = spec
    path.parent.mkdir(parents=True, exist_ok=True)
    import urllib.request
    print('下载字体（OFL-1.1，仅本地缓存）：%s' % url)
    urllib.request.urlretrieve(url, path)


def load_font(path: pathlib.Path, wght: int):
    font = TTFont(str(path), fontNumber=0)
    if 'fvar' in font:
        axes = {a.axisTag: a for a in font['fvar'].axes}
        if 'wght' in axes:
            low, high = axes['wght'].minValue, axes['wght'].maxValue
            font = instantiateVariableFont(font, {'wght': max(low, min(high, wght))})
    return font


def glyph_paths(font, text: str, tracking: float):
    """文本 → (合并后的 path, 总步进)。**坐标保持字体单位**：缩放交给 `<g transform>`。

    2026-12-07 踩过一次：用 `TransformPen` 把缩放塞进 path 时，导出的坐标仍是字体单位
    （group 里再 scale 就对了）；把缩放写进 path 反而让字标缩成左上角一小团。
    现在 path 只做拼接，`scale` 放在外层 `<g>`，一眼可验。
    """
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    hmtx = font['hmtx']
    x = 0.0
    parts = []
    for ch in text:
        gname = cmap.get(ord(ch))
        if not gname:
            continue
        pen = SVGPathPen(glyphs)
        glyphs[gname].draw(pen)
        d = pen.getCommands()
        if d:
            parts.append('<g transform="translate(%.3f,0)"><path d="%s"/></g>' % (x, d))
        x += hmtx[gname][0] + tracking
    return ''.join(parts), x


def svg_doc(inner: str, width: float, height: float, group_open: str, grad, shadow, fg='url(#g)'):

    def stops(colors):
        return (f'<stop offset="0" stop-color="{colors[0]}"/>'
                f'<stop offset="1" stop-color="{colors[1]}"/>')

    shadow_svg = ''
    if shadow:
        color, dx, dy = shadow
        shadow_svg = f'<g transform="translate({dx},{dy})">{group_open}{inner}</g></g>'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" height="{height:.0f}"
     viewBox="0 0 {width:.0f} {height:.0f}" role="img" aria-label="{WORD}">
  <title>{WORD}</title>
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">{stops(grad)}</linearGradient></defs>
  {shadow_svg}
  <g fill="{fg}">{group_open}{inner}</g></g>
</svg>
'''


def build(style: dict, dark: bool = False):
    ensure_font(style)
    font = load_font(style['font'], style['wght'])
    upm = font['head'].unitsPerEm
    text = style['prefix'] + WORD
    path_d, adv_units = glyph_paths(font, text, style['tracking'] * upm / style['size'])
    scale = style['size'] / upm
    pad = 14
    width = adv_units * scale + pad * 2
    height = style['size'] * 1.5
    grad = style['dark_grad'] if dark else style['grad']
    stroke = (style.get('dark_stroke') if dark else style['stroke']) if dark else style['stroke']
    if dark and not style.get('dark_stroke'):
        stroke = None
    shadow = style['shadow']
    if dark and shadow:
        shadow = ('#04140E', shadow[1], shadow[2])
    baseline = style['size'] * 0.95
    body = ('<g transform="translate(%.2f,%.2f) scale(%.6f,%.6f)">'
            % (pad, baseline, scale, -scale))
    inner = path_d
    if stroke:
        inner = ('<g stroke="%s" stroke-width="%.2f" stroke-linejoin="round" fill="none">%s</g>%s'
                 % (stroke[0], stroke[1] / scale, path_d, path_d))
    svg = svg_doc(inner, width, height, body, grad, shadow, fg='url(#g)')
    return svg, path_d, width, height


def _mascot_data_uri(size: int = 260) -> str:
    """把 logo.png 缩到 `size` 见方、转 base64，嵌进 SVG。

    为什么不直接 `<image href="./logo.png">`：SVG 被当成 `<img>` 引时，外链会被浏览器拦掉，
    所以只能内嵌；缩到 260 也就 ~40KB，比 README 里那张原图（1.4MB）小得多。
    """
    import base64
    import io as _io
    from PIL import Image

    img = Image.open(ROOT / 'logo.png').convert('RGBA')
    img.thumbnail((size, size), Image.LANCZOS)
    buf = _io.BytesIO()
    img.save(buf, 'PNG', optimize=True)
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()


def _ink_bounds(font, text: str, tracking: float):
    """整行文字的**墨迹**边界（字体单位）→ (yMin, yMax)。

    不做这一步就只能拍脑袋写基线偏移；中文/西文字形的上下留白不一样，眼睛调出来的
    "居中"往往是字看起来偏低（标点在基线以下）。用 BoundsPen 量真边界再对中。
    """
    from fontTools.pens.boundsPen import BoundsPen

    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    hmtx = font['hmtx']
    x = 0.0
    ymin, ymax = 1e9, -1e9
    for ch in text:
        gname = cmap.get(ord(ch))
        if not gname:
            continue
        pen = BoundsPen(glyphs)
        glyphs[gname].draw(pen)
        if pen.bounds:
            x0, y0, x1, y1 = pen.bounds
            ymin, ymax = min(ymin, y0), max(ymax, y1)
        x += hmtx[gname][0] + tracking
    return ymin, ymax


def build_hero(style: dict, mascot_px: int = 180, text_h: int = 132):
    """吉祥物在左、字标在右，**按墨迹垂直居中**，输出一张 `<svg>`。"""
    ensure_font(style)
    font = load_font(style['font'], style['wght'])
    upm = font['head'].unitsPerEm
    tracking = style['tracking'] * upm / text_h
    path_d, adv_units = glyph_paths(font, WORD, tracking)
    scale = text_h / upm
    text_w = adv_units * scale
    ymin, ymax = _ink_bounds(font, WORD, tracking)
    ink_h = (ymax - ymin) * scale

    gap = 20
    pad = 8
    h = max(mascot_px, ink_h) + pad * 2
    w = mascot_px + gap + text_w + pad * 2
    mascot_y = (h - mascot_px) / 2
    # 基线位置：让墨迹中心落在画布中线
    baseline = h / 2 + (ymin + ymax) / 2 * scale
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{w:.0f}" height="{h:.0f}"
     viewBox="0 0 {w:.0f} {h:.0f}" role="img" aria-label="weflow-cli">
  <title>weflow-cli</title>
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="{style['grad'][0]}"/><stop offset="1" stop-color="{style['grad'][1]}"/>
  </linearGradient></defs>
  <image x="{pad}" y="{mascot_y:.1f}" width="{mascot_px}" height="{mascot_px}" href="{_mascot_data_uri()}"/>
  <g transform="translate({pad + mascot_px + gap:.2f},{baseline:.2f}) scale({scale:.6f},{-scale:.6f})" fill="url(#g)">
    {path_d}
  </g>
</svg>
'''


def build_hero_dark(style: dict, mascot_px: int = 180, text_h: int = 132):
    """深色模式：只换字标颜色（吉祥物是彩色插图，两种模式一样）。

    尺寸参数必须与 `build_hero` 的默认值一致 —— 之前写成 168 vs 180，导致深色版的画布
    比浅色版小一圈（834×196 vs 822×184），两张图切主题时会跳。
    """
    light = build_hero(style, mascot_px, text_h)
    return light.replace(style['grad'][0], style['dark_grad'][0]).replace(style['grad'][1], style['dark_grad'][1])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--pick', choices=sorted(STYLES), help='只产出这一版并写入 docs/assets/')
    ap.add_argument('--out', default='tmp_test/wordmark')
    args = ap.parse_args()

    if args.pick:
        style = STYLES[args.pick]
        target = ROOT / 'docs' / 'assets'
        target.mkdir(parents=True, exist_ok=True)
        light, _, _, _ = build(style)
        dark, _, _, _ = build(style, dark=True)
        (target / 'wordmark.svg').write_text(light, encoding='utf-8')
        (target / 'wordmark-dark.svg').write_text(dark, encoding='utf-8')
        (target / 'hero.svg').write_text(build_hero(style), encoding='utf-8')
        (target / 'hero-dark.svg').write_text(build_hero_dark(style), encoding='utf-8')
        print('写出 docs/assets/wordmark{,-dark}.svg + hero{,-dark}.svg（风格 %s）' % args.pick)
        return 0

    out = ROOT / args.out
    out.mkdir(parents=True, exist_ok=True)
    for key, style in STYLES.items():
        light, _, w, h = build(style)
        dark, _, _, _ = build(style, dark=True)
        (out / f'wordmark-{key}.svg').write_text(light, encoding='utf-8')
        (out / f'wordmark-{key}-dark.svg').write_text(dark, encoding='utf-8')
        print('%s  %-46s %dx%d' % (key, style['label'], w, h))
    return 0


if __name__ == '__main__':
    sys.exit(main())
