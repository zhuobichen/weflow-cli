"""biz-daily 文章元数据缓存（只读、只存 frontmatter 元数据，不存正文）。

为什么：年度报告的 `collect_article_stats` 只需要每篇的 source/tags/日期/主题，
却要读 58k 个 `.md`（约 410MB）再解析 frontmatter；热路径基线里这是 4.5s，冷态更高。
这里把「路径 + mtime_ns + size → source/tags/date/topic」落到 `output/.cache/`，下次
只 stat 文件、命中就不读正文；文件改了（mtime/size 变）自动重读，删了自动从结果里消失。

边界：
- 只缓存元数据，不缓存正文；缓存文件本身是本地 JSON，不进 git；
- `WEFLOW_ARTICLE_CACHE=0` 可关闭缓存（benchmark/对照用）；
- 缓存损坏/不可写时静默回退到全量扫描，不影响统计结果；
- 日期过滤时只扫选中的日期目录；未选中的历史条目保留在缓存里。
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from _utils import parse_frontmatter

CACHE_VERSION = 1
CACHE_FILENAME = 'article-meta-v1.json'


def cache_file_for(biz_dir) -> Path:
    """默认缓存位置：`<output_root>/.cache/article-meta-v1.json`。"""
    return Path(biz_dir).parent / '.cache' / CACHE_FILENAME


def _cache_enabled(explicit=None) -> bool:
    if explicit is not None:
        return bool(explicit)
    return os.environ.get('WEFLOW_ARTICLE_CACHE', '1') != '0'


def _load_cache(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return {}
    if not isinstance(data, dict) or data.get('version') != CACHE_VERSION:
        return {}
    entries = data.get('entries')
    return entries if isinstance(entries, dict) else {}


def _save_cache(path: Path, entries: dict) -> None:
    tmp = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f'.{path.name}.{os.getpid()}.tmp')
        tmp.write_text(json.dumps({'version': CACHE_VERSION, 'entries': entries},
                                  ensure_ascii=False, default=str), encoding='utf-8')
        os.replace(tmp, path)
    except Exception:
        # 缓存只是加速；写不了不影响统计。
        if tmp is not None:
            try:
                tmp.unlink()
            except Exception:
                pass


FRONTMATTER_HEAD_CHARS = 4096


def _parse_meta(md_file: Path) -> tuple[bool, object, object]:
    """返回 (ok, source, tags)。读/解析失败时 ok=False（缓存里也记下，下次不重复读）。

    冷构建时 5 万+ 篇文章只需要 frontmatter；旧实现 read_text() 读完整篇（合计上百 MB）。
    先只读开头 4KB；只有当文件以 `---` 开头、且这 4KB 里还没出现结束 `---` 时才回退读全文，
    因此正常 frontmatter 的解析结果与全文读取完全一致。
    """
    try:
        with md_file.open('r', encoding='utf-8') as fh:
            content = fh.read(FRONTMATTER_HEAD_CHARS)
            if content.startswith('---') and content.find('---', 3) == -1:
                content += fh.read()
        meta, _ = parse_frontmatter(content)
    except Exception:
        return False, None, []
    source = meta.get('source')
    tags = meta.get('tags')
    if isinstance(tags, tuple):
        tags = list(tags)
    return True, source, tags


def collect_article_metadata(biz_dir, *, date_filter=None, cache_path=None, use_cache=None):
    """收集 `biz-daily/<date>/<topic>/*.md` 的元数据（与 annual_report 原扫描范围一致）。

    Returns list of dicts: `{date, topic, source, tags, rel}`（顺序=目录/文件遍历顺序）。
    `date_filter(date_str) -> bool` 可选：只扫描/返回选中的日期目录。
    `use_cache=False` 或 `WEFLOW_ARTICLE_CACHE=0` 时不读写缓存，直接全量读。
    """
    biz_dir = Path(biz_dir)
    if not biz_dir.is_dir():
        return []
    use_cache = _cache_enabled(use_cache)
    cache_path = Path(cache_path) if cache_path else cache_file_for(biz_dir)
    entries = _load_cache(cache_path) if use_cache else {}
    dirty = False
    out = []
    scanned_dates = set()
    seen = set()

    for date_dir in biz_dir.iterdir():
        if not date_dir.is_dir():
            continue
        date = date_dir.name
        if date_filter is not None and not date_filter(date):
            continue
        scanned_dates.add(date)
        for topic_dir in date_dir.iterdir():
            if not topic_dir.is_dir() or topic_dir.name.startswith('.'):
                continue
            topic = topic_dir.name
            for md_file in topic_dir.glob('*.md'):
                if md_file.name == 'README.md' or md_file.name.startswith('.'):
                    continue
                try:
                    rel = md_file.relative_to(biz_dir).as_posix()
                    st = md_file.stat()
                except OSError:
                    continue
                seen.add(rel)
                old = entries.get(rel)
                if (use_cache and isinstance(old, dict)
                        and old.get('mtime_ns') == st.st_mtime_ns
                        and old.get('size') == st.st_size
                        and old.get('date') == date and old.get('topic') == topic):
                    if not old.get('ok'):
                        continue
                    out.append({'date': date, 'topic': topic, 'source': old.get('source'),
                                'tags': old.get('tags') if isinstance(old.get('tags'), list) else [],
                                'rel': rel})
                    continue

                ok, source, tags = _parse_meta(md_file)
                entries[rel] = {
                    'mtime_ns': st.st_mtime_ns, 'size': st.st_size, 'ok': ok,
                    'date': date, 'topic': topic, 'source': source,
                    'tags': tags,
                }
                dirty = True
                if ok:
                    out.append({'date': date, 'topic': topic, 'source': source,
                                'tags': tags if isinstance(tags, list) else [],
                                'rel': rel})

    if use_cache:
        # 只清理本次扫描过的日期里已经消失的文件；未扫描日期的缓存保留。
        for rel, entry in list(entries.items()):
            if (isinstance(entry, dict) and entry.get('date') in scanned_dates
                    and rel not in seen):
                del entries[rel]
                dirty = True
        if dirty:
            _save_cache(cache_path, entries)
    return out
