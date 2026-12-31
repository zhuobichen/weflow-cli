"""Markdown frontmatter 的原子写入与解析（WP4 从 scripts/_utils.py 拆出）。

`_utils.write_with_frontmatter` / `parse_frontmatter` 继续作为兼容 re-export。
"""
from __future__ import annotations

import os

# ======================================================================
# Markdown / Frontmatter
# ======================================================================

def write_with_frontmatter(filepath: str, frontmatter: dict, body: str):
    import tempfile as _tmp
    fm_lines = ['---']
    for k, v in frontmatter.items():
        if isinstance(v, list):
            fm_lines.append(f'{k}: [{", ".join(v)}]')
        elif isinstance(v, str) and ('"' in v or ':' in v or '#' in v):
            vs = v.strip()
            fm_lines.append(f'{k}: "{vs}"' if not (vs.startswith('"') and vs.endswith('"'))
                            else f'{k}: {v}')
        else:
            fm_lines.append(f'{k}: {v}')
    fm_lines.append('---')
    fm_block = '\n'.join(fm_lines) + '\n\n'
    dir_name = os.path.dirname(filepath) or '.'
    fd, tmp_path = _tmp.mkstemp(suffix='.md', dir=dir_name)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(fm_block)
            f.write(body)
        os.replace(tmp_path, filepath)
    except Exception:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise


def _unquote(item: str) -> str:
    """拆掉**成对的**外层引号；不成对就一个字都不动。

    原来这里写的是 `item.strip().strip('"\\'')` —— `.strip()` 的语义是"剥掉首尾**所有**这些
    字符"，于是项**内部**末尾的引号也被吃掉：`AI 长出"手脚"` 读回来变成 `AI 长出"手脚`。
    一个字符之差、不报错，下游只表现为"这个名字对不上"（2026-10-01：一张概念页的别名因此
    永远匹配不上卡片里的链接，那页被报成孤儿）。成对判断把它修好，同时保住"外层引号是语法"。
    """
    item = item.strip()
    if len(item) >= 2 and item[0] == item[-1] and item[0] in '"\'':
        return item[1:-1]
    return item


def parse_frontmatter(content: str) -> tuple[dict, str]:
    """解析 Markdown 文件中的 YAML frontmatter。"""
    if not content.startswith('---'):
        return {}, content
    end = content.find('---', 3)
    if end == -1:
        return {}, content
    fm_text = content[3:end].strip()
    body = content[end + 3:].lstrip('\n')
    result = {}
    for line in fm_text.split('\n'):
        line = line.strip()
        if not line or ':' not in line:
            continue
        key, _, val = line.partition(':')
        key = key.strip()
        val = val.strip()
        if val.startswith('[') and val.endswith(']'):
            inner = val[1:-1]
            items = [_unquote(v) for v in inner.split(',')] if inner.strip() else []
            result[key] = items
        elif val.startswith('"') and val.endswith('"'):
            result[key] = val[1:-1]
        elif val.startswith("'") and val.endswith("'"):
            result[key] = val[1:-1]
        else:
            result[key] = val
    return result, body
