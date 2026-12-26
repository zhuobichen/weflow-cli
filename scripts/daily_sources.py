"""日报来源状态（B3）：把「来源失败」和「来源没有更新」分开计数，并报告缺口。

为什么需要它：日报的数据来自多个来源（本地订阅号推送、浏览记录、信息流内存、
RSS/OPML 订阅源、外部文章 JSON）。此前一个来源失败只打一行 stderr、一个来源
当天没有新文章则什么都不说——两种状态在产物里都看不见。于是：

  - 用户读到的是一份「共 N 篇」的完整日报，不知道还有来源没读到；
  - 「失败」（压根没读到）和「没有更新」（读到了，只是当天没有新文章）被混为一谈；
  - 成功来源的文章虽然保留了，却没有任何地方说明「缺口在哪」。

本模块只放纯函数：状态归一、计数、合并、渲染。抓取与写盘在 `biz_daily.py`。
状态四档：

  ok       读成功，且拿到至少 1 篇当天文章
  empty    读成功，但当天没有新文章（「没有更新」——不是失败）
  failed   读取失败（只记错误码，不记 URL/路径/异常原文）
  skipped  未尝试/未配置（如仅用外部源时没有本地库），不算缺口
"""
from __future__ import annotations

STATES = ('ok', 'empty', 'failed', 'skipped')

#: 来源类型 → 人读标签前缀。编号由调用方加（`RSS 订阅源 #1`）。
KIND_LABELS = {
    'local': '本地订阅号推送',
    'browser-history': '浏览记录',
    'feed-memory': '信息流内存',
    'rss': 'RSS 订阅源',
    'articles-json': '外部文章 JSON',
}

#: 只允许聚合错误码进入状态文件；不带 URL、路径、异常原文。
ERROR_CODES = (
    'RSS_FETCH_FAILED',
    'RSS_FEED_UNREADABLE',
    'RSS_PARSE_FAILED',
    'ARTICLES_JSON_UNREADABLE',
    'BROWSER_HISTORY_READ_FAILED',
    'FEED_MEMORY_READ_FAILED',
    'LOCAL_BIZ_DB_UNREADABLE',
)


def source_entry(kind, index=1, state='ok', items=0, added=0, error=None, label=None):
    """一条来源状态（聚合字段，不含 URL/路径/正文）。"""
    state = state if state in STATES else 'failed'
    if not error and state == 'failed':
        error = 'UNKNOWN_SOURCE_FAILURE'
    if error and error not in ERROR_CODES:
        error = 'UNKNOWN_SOURCE_FAILURE'
    name = '%s#%d' % (kind, index) if kind in ('rss', 'articles-json') else kind
    base = str(label or KIND_LABELS.get(kind) or kind)
    display = ('%s #%d' % (base, index)) if kind in ('rss', 'articles-json') else base
    return {
        'name': name,
        'kind': kind,
        'label': display,
        'state': state,
        'items': max(0, int(items or 0)),
        'added': max(0, int(added or 0)),
        **({'error': error} if error else {}),
    }


def summarize(sources):
    """分开计数：ok / empty（没有更新） / failed / skipped；`gap` 为真表示有缺口。"""
    counts = {state: 0 for state in STATES}
    for entry in sources or []:
        state = entry.get('state') if isinstance(entry, dict) else None
        if state in counts:
            counts[state] += 1
    return {
        'total': len(sources or []),
        'ok': counts['ok'],
        'empty': counts['empty'],
        'failed': counts['failed'],
        'skipped': counts['skipped'],
        'gap': (counts['failed'] + counts['empty']) > 0,
        'keptArticles': sum(int(e.get('added') or 0) for e in (sources or [])
                            if isinstance(e, dict) and e.get('state') == 'ok'),
        'failedSources': [e.get('label') or e.get('name') for e in (sources or [])
                          if isinstance(e, dict) and e.get('state') == 'failed'],
        'emptySources': [e.get('label') or e.get('name') for e in (sources or [])
                         if isinstance(e, dict) and e.get('state') == 'empty'],
    }


def merge_sources(previous, current):
    """同日多次运行（午报 + 深夜）合并来源状态。

    本次尝试过的来源以本次为准；本次**没有尝试**的旧来源保留上一条记录——
    否则第二次运行只带 RSS 时，会把上午「本地库失败」的缺口悄悄抹掉。
    """
    old = []
    if isinstance(previous, dict):
        old = previous.get('sources') or []
    elif isinstance(previous, list):
        old = previous
    current = list(current or [])
    by_name = {}
    order = []
    for entry in current:
        if not isinstance(entry, dict):
            continue
        name = entry.get('name') or entry.get('kind')
        if not name:
            continue
        if name not in by_name:
            order.append(name)
        by_name[name] = entry
    for entry in old:
        if not isinstance(entry, dict):
            continue
        name = entry.get('name') or entry.get('kind')
        if name and name not in by_name:
            order.append(name)
            by_name[name] = entry
    merged = [by_name[name] for name in order]
    return {'sources': merged, 'summary': summarize(merged)}


def render_brief(sources):
    """一行式（助手/MCP 用）：把失败与未更新分别列出来，并说明成功来源已保留。"""
    summary = summarize(sources)
    if not summary['total']:
        return ''
    parts = []
    if summary['ok']:
        ok_items = ['%s：%d 篇' % (e.get('label') or e.get('name'), e.get('added') or 0)
                    for e in sources if e.get('state') == 'ok']
        parts.append('成功 %d 个（%s）' % (summary['ok'], '；'.join(ok_items)))
    if summary['empty']:
        parts.append('未更新 %d 个（%s）' % (summary['empty'], '、'.join(summary['emptySources'])))
    if summary['failed']:
        failed = []
        for e in sources:
            if e.get('state') != 'failed':
                continue
            label = e.get('label') or e.get('name')
            failed.append('%s：%s' % (label, e.get('error') or 'UNKNOWN_SOURCE_FAILURE'))
        parts.append('失败 %d 个（%s）' % (summary['failed'], '；'.join(failed)))
    if summary['skipped']:
        parts.append('跳过 %d 个' % summary['skipped'])
    line = '来源状态：' + ' · '.join(parts) + '。'
    if summary['gap']:
        gap = []
        if summary['failed']:
            gap.append('%d 个来源失败' % summary['failed'])
        if summary['empty']:
            gap.append('%d 个来源未更新' % summary['empty'])
        line += ('缺口：%s；成功来源的 %d 篇已保留，缺口内容未包含在内。'
                 % ('、'.join(gap), summary['keptArticles']))
    return line


def render_lines(sources):
    """README 用的多行来源状态；无来源状态时返回空列表。"""
    summary = summarize(sources)
    if not summary['total']:
        return []
    lines = ['## 来源状态', '']
    buckets = (
        ('ok', '成功'),
        ('empty', '未更新'),
        ('failed', '失败'),
        ('skipped', '跳过'),
    )
    for state, title in buckets:
        items = [e for e in sources if e.get('state') == state]
        if not items:
            continue
        rendered = []
        for e in items:
            label = e.get('label') or e.get('name')
            if state == 'failed':
                rendered.append('%s（%s）' % (label, e.get('error') or 'UNKNOWN_SOURCE_FAILURE'))
            elif state == 'ok':
                rendered.append('%s（%d 篇%s）' % (
                    label, e.get('added') or 0,
                    '' if not e.get('items') else '，命中 %d' % e['items']))
            else:
                rendered.append(label)
        lines.append('- %s：%s' % (title, '；'.join(rendered)))
    if summary['gap']:
        gap = []
        if summary['failed']:
            gap.append('%d 个来源失败' % summary['failed'])
        if summary['empty']:
            gap.append('%d 个来源未更新' % summary['empty'])
        lines += ['', '> 缺口：%s；成功来源的 %d 篇已保留，缺口内容未包含在内。'
                  % ('、'.join(gap), summary['keptArticles'])]
    lines.append('')
    return lines
