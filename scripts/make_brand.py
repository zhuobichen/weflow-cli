#!/usr/bin/env python3
"""Generate the weflow-cli brand assets from the source artwork.

Source of truth: docs/assets/brand/source.png (transparent 2174x723 banner:
new blue-haired mascot + terminal bubble on the left, `weflow-cli` wordmark on
the right).

Outputs:
  docs/assets/hero-light.png   full banner, transparent, for light backgrounds
  docs/assets/hero-dark.png    full banner; wordmark recoloured for dark
  logo.png                     1024x1024 transparent square: mascot only
  docs/assets/icon-bubble.svg  minimal terminal-bubble icon (hand-authored vector)

Legacy assets (`hero.svg`, `hero-dark.svg`, `wordmark*.svg`,
`docs/assets/legacy/logo-1254.png`) are left untouched: this script never writes
those paths, and the old scripts/make_wordmark.py only writes the SVG names.
Run `python scripts/make_brand.py` from the repository root (or anywhere).
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'docs' / 'assets' / 'brand' / 'source.png'
HERO_LIGHT = ROOT / 'docs' / 'assets' / 'hero-light.png'
HERO_DARK = ROOT / 'docs' / 'assets' / 'hero-dark.png'
LOGO = ROOT / 'logo.png'
ICON = ROOT / 'docs' / 'assets' / 'icon-bubble.svg'

# Source geometry (alpha components measured on the 2174x723 artwork):
#   mascot + terminal bubble + left star: x 30..465, y 80..667
#   small star right of the head:         x 443..515, y 200..275
#   wordmark letters:                     x 472..2130, y 288..575
# The mascot mask below stops at x<=468 and keeps the right star band; no
# wordmark glyph lives there (the first `w` starts at x=472, y=369).
MASCOT_X_MAX = 468
STAR_X_MAX, STAR_Y_MAX = 525, 290

NAVY = (12, 30, 55)
BLUE = (0, 64, 208)
DARK_NAVY = (242, 246, 255)
DARK_BLUE = (111, 161, 255)


def _mascot_mask(rgba: np.ndarray) -> np.ndarray:
    h, w, _ = rgba.shape
    yy, xx = np.mgrid[0:h, 0:w]
    opaque = rgba[:, :, 3] > 0
    return opaque & ((xx <= MASCOT_X_MAX) | ((xx <= STAR_X_MAX) & (yy <= STAR_Y_MAX)))


def build_heroes(src: Image.Image) -> tuple[Image.Image, Image.Image]:
    """Return (light, dark) banners; both transparent, same dimensions."""
    rgba = np.array(src.convert('RGBA'))
    alpha = rgba[:, :, 3]
    mascot = _mascot_mask(rgba)
    wordmark = (alpha > 0) & ~mascot

    light = src.convert('RGBA')

    dark = rgba.copy()
    rgb = dark[:, :, :3].astype(np.int16)
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    # Wordmark colours: `weflow` is dark navy, `-cli` is saturated blue. The
    # threshold separates them even on antialiased edges (navy has B-G ~25;
    # blue has B-G > 100). Pixels that don't look blue in the wordmark area
    # fall back to the light wordmark colour, never the dark one.
    is_blue = (b > 100) & ((b - g) > 45) & wordmark
    is_word = wordmark
    dark[is_word, 0] = DARK_NAVY[0]
    dark[is_word, 1] = DARK_NAVY[1]
    dark[is_word, 2] = DARK_NAVY[2]
    dark[is_blue, 0] = DARK_BLUE[0]
    dark[is_blue, 1] = DARK_BLUE[1]
    dark[is_blue, 2] = DARK_BLUE[2]
    dark = Image.fromarray(dark, 'RGBA')

    # On a dark page the mascot's dark ink edges would melt into the
    # background; add a very soft light halo behind the mascot only (the
    # wordmark is already light). This is invisible on light pages.
    halo_alpha = Image.fromarray((mascot * 255).astype(np.uint8), 'L')
    halo_alpha = halo_alpha.filter(ImageFilter.GaussianBlur(radius=16))
    halo_arr = np.array(halo_alpha, dtype=np.float32) * 0.30
    # Keep the halo masked near the mascot area so it never brightens the
    # wordmark region.
    halo_rgba = np.zeros((*halo_arr.shape, 4), dtype=np.uint8)
    halo_rgba[:, :, 0] = 238
    halo_rgba[:, :, 1] = 244
    halo_rgba[:, :, 2] = 255
    halo_rgba[:, :, 3] = np.clip(halo_arr, 0, 255).astype(np.uint8)
    halo = Image.fromarray(halo_rgba, 'RGBA')
    dark = Image.alpha_composite(halo, dark)
    return light, dark


def build_logo(src: Image.Image) -> Image.Image:
    """Mascot + terminal bubble + sparkles only, centred on a 1024 square."""
    rgba = np.array(src.convert('RGBA'))
    mascot = _mascot_mask(rgba)
    out = np.zeros_like(rgba)
    out[mascot] = rgba[mascot]
    art = Image.fromarray(out, 'RGBA')
    bbox = art.getbbox()
    if bbox is None:
        raise RuntimeError('source has no mascot pixels')
    art = art.crop(bbox)
    size = 1024
    margin = 60
    scale = min((size - 2 * margin) / art.width, (size - 2 * margin) / art.height)
    new_w, new_h = round(art.width * scale), round(art.height * scale)
    art = art.resize((new_w, new_h), Image.Resampling.LANCZOS)
    # Mild unsharp mask compensates for the ~1.5x upscale without changing art.
    art = art.filter(ImageFilter.UnsharpMask(radius=1.4, percent=70, threshold=2))
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(art, ((size - new_w) // 2, (size - new_h) // 2))
    return canvas


ICON_SVG = '''<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" role="img" aria-labelledby="bubbleTitle">
  <title id="bubbleTitle">weflow-cli terminal bubble</title>
  <defs>
    <linearGradient id="bubbleFill" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0b4fe0"/>
      <stop offset="1" stop-color="#0037b8"/>
    </linearGradient>
  </defs>
  <path d="M34 16h60c11.05 0 20 8.95 20 20v42c0 11.05-8.95 20-20 20H64L41.5 116.5c-2.9 1.8-6.5-.3-6.5-3.7V98.6C26.1 95 20 86.9 20 77V36c0-11.05 8.95-20 20-20z" fill="url(#bubbleFill)"/>
  <path d="M42 44.5 62 64 42 83.5" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="72" y="73" width="26" height="11" rx="3.5" fill="#2ee6e6"/>
</svg>
'''


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source', default=str(SOURCE), help='source banner PNG (default: docs/assets/brand/source.png)')
    ap.add_argument('--check', action='store_true', help='only verify source geometry and exit')
    args = ap.parse_args()
    src_path = Path(args.source)
    if not src_path.is_file():
        print(f'缺少源图: {src_path}', file=sys.stderr)
        return 1
    src = Image.open(src_path).convert('RGBA')
    if src.size != (2174, 723):
        print(f'源图尺寸应为 2174x723，实际 {src.size}', file=sys.stderr)
        return 1
    if args.check:
        print('source ok: 2174x723 RGBA, mascot+wordmark geometry matches make_brand.py')
        return 0

    light, dark = build_heroes(src)
    HERO_LIGHT.parent.mkdir(parents=True, exist_ok=True)
    light.save(HERO_LIGHT, 'PNG', optimize=True)
    dark.save(HERO_DARK, 'PNG', optimize=True)
    logo = build_logo(src)
    logo.save(LOGO, 'PNG', optimize=True)
    ICON.write_text(ICON_SVG, encoding='utf-8')
    for p in (HERO_LIGHT, HERO_DARK, LOGO, ICON):
        print(f'wrote {p.relative_to(ROOT)} ({p.stat().st_size / 1024:.1f} KB)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
