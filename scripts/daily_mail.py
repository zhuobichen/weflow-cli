"""把当天日报按主题整理成一封邮件（AI / 文学 / 学术），SMTP 发出。

为什么不发 HTML 阅读器：`output/biz-daily/<日期>/index.html` 的图片是**本地相对路径**，
发到邮箱里会全部裂掉；内联 base64 又会让邮件变成好几 MB。所以正文走「文本 + 原文链接」，
要带图的完整版仍在电脑上开阅读器。

"每篇都由 AI 读过"不是这里做的：逐篇摘要（`【核心观点】/【关键细节】`）是 `biz_daily.py`
在抓取阶段用决策模型生成的，本脚本只负责**按主题聚合 + 写每个主题的综述**（每个主题一次调用）。

用法：
    python scripts/daily_mail.py --date 2026-10-18
    python scripts/daily_mail.py --date 2026-10-18 --to someone@example.com --dry-run
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import pathlib
import re
import smtplib
import sys
import tempfile
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from email.header import Header
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr, formatdate

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))

from _utils import get_api_key, load_config  # noqa: E402

ROOT = SCRIPT_DIR.parent


def _daily_root() -> pathlib.Path:
    """日报产物所在根目录。

    必须与 `biz_daily` 写盘时用的同一个根（`_utils.output_root()`）：
    包目录在系统级安装时是**只读**的，按 `ROOT/output` 找必然找不到
    （2026-11-03 在服务器上实测：`daily_mail --date` 报"没有这一天的数据"）。
    """
    try:
        from _utils import output_root
        return pathlib.Path(output_root()) / 'biz-daily'
    except Exception:
        return ROOT / 'output' / 'biz-daily'
#: **政治不进默认**：2026-10-26 实测，含政治题材的邮件被 QQ SMTP 直接拒收
#: （`550 The mail may contain inappropriate words or content.`），去掉后同一封信
#: 立刻发出。政治类仍然在本地阅读器里（`daily-server`），只是不走邮件。
DEFAULT_TOPICS = ('AI', '学术', '新闻', '文学', '投资')
#: 只有这两类生成 AI 综述 + 聚类。其余题材**照常发出**（标题 + 一句摘要），但不额外
#: 花钱：六个主题全做综述和聚类是 12 次调用，而新闻/文学/投资/政治通常只需扫一眼标题。
DIGEST_TOPICS = ('AI', '学术')
#: 非重点主题最多列几条。六个主题全量渲染是 10 万字符（2026-10-26 实测 356 篇），
#: 多数邮件客户端会截断；只留最前面这些，其余让读的人在本地阅读器里翻。
OTHER_TOPIC_LIMIT = 12
SMTP_CONFIG = pathlib.Path(os.path.expanduser('~/.weflow-issue-watch.json'))


def articles_path(date: str) -> pathlib.Path:
    return _daily_root() / date / '.articles.json'


def load_articles(date: str, topics):
    path = articles_path(date)
    if not path.is_file():
        raise SystemExit(f'没有这一天的数据：{path}')
    data = json.loads(path.read_text(encoding='utf-8'))
    arts = [a for a in (data.get('articles') or []) if a.get('topic') in topics and a.get('title')]
    return data, arts


def group_by_topic(articles, topics):
    groups = {t: [] for t in topics}
    for a in articles:
        groups.setdefault(a.get('topic'), []).append(a)
    for t in groups:
        groups[t].sort(key=lambda a: (a.get('time') or '', a.get('relevanceScore') or 0), reverse=True)
    return groups


def _canonical_article_url(url: str) -> str:
    """Remove tracking query values so URL changes do not resend the same article."""
    try:
        parts = urlsplit(url or '')
    except ValueError:
        return (url or '').strip()
    if not parts.scheme or not parts.netloc:
        return (url or '').strip()
    tracking_keys = {'ascene', 'chksm', 'clicktime', 'enterid', 'from', 'isappinstalled',
                     'scene', 'sessionid', 'subscene'}
    query = sorted((key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True)
                   if not key.lower().startswith('utm_') and key.lower() not in tracking_keys)
    path = parts.path.rstrip('/')
    normalized_query = urlencode(query)
    if not path and not normalized_query:
        return f'{parts.scheme.lower()}://{parts.netloc.lower()}'
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), path,
                       normalized_query, ''))


def article_fingerprint(article: dict) -> str:
    """Stable, content-free key for one official-account article."""
    url = _canonical_article_url(article.get('url', ''))
    identity = url or '\0'.join((article.get('source') or '', article.get('title') or '',
                                  article.get('time') or ''))
    return hashlib.sha256(identity.encode('utf-8')).hexdigest()


def mail_state_path(date: str) -> pathlib.Path:
    return articles_path(date).with_name('.mail-sent.json')


def load_sent_fingerprints(path: pathlib.Path) -> set[str]:
    if not path.is_file():
        return set()
    try:
        if path.stat().st_size > 10 * 1024 * 1024:
            raise ValueError('mail state too large')
        state = json.loads(path.read_text(encoding='utf-8'))
        if state.get('version') != 1:
            raise ValueError('unsupported mail state version')
        fingerprints = state.get('fingerprints')
        if isinstance(fingerprints, list) and all(
                isinstance(value, str) and re.fullmatch(r'[0-9a-f]{64}', value)
                for value in fingerprints):
            return set(fingerprints)
    except (OSError, ValueError, json.JSONDecodeError, AttributeError):
        pass
    print('[WARN] 已发送邮件状态无效，按完整日报发送以避免漏报', file=sys.stderr)
    return set()


def save_sent_fingerprints(path: pathlib.Path, fingerprints: set[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps({'version': 1, 'fingerprints': sorted(fingerprints)}, indent=2)
    fd, temp_name = tempfile.mkstemp(prefix='.mail-sent-', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def deliver_mail(user, auth, to, subject, text_body, html_body, *,
                 incremental=False, state_path=None, sent=None, articles=()):
    send(user, auth, to, subject, text_body, html_body)
    if incremental:
        sent = set(sent or ())
        sent.update(article_fingerprint(article) for article in articles)
        save_sent_fingerprints(state_path, sent)


def only_unsent_articles(articles: list[dict], sent: set[str]) -> list[dict]:
    return [article for article in articles if article_fingerprint(article) not in sent]


def articles_in_email(groups: dict, clusters: dict | None = None) -> list[dict]:
    """Return only articles actually rendered, including compact-topic limits."""
    clusters = clusters or {}
    shown = []
    for topic, items in groups.items():
        section_clusters = clusters.get(topic) or [(topic, list(items))]
        for _name, cluster_items in section_clusters:
            shown.extend(cluster_items if topic in DIGEST_TOPICS
                         else cluster_items[:OTHER_TOPIC_LIMIT])
    return shown


GITHUB_RE = re.compile(r'https?://github\.com/[\w\-./]+', re.I)
_TAG_RE = re.compile(r'【[^】]{1,12}】')


def clean_summary(summary: str, limit=170) -> str:
    """把 `【核心观点】…【关键细节】1. …；2. …` 压成**一句人话**。

    邮件里那串标签是给机器分段的，对读者只是噪音：谁在手机上读日报，都不会去分辨
    「核心观点」和「关键细节」的区别。所以只取【核心观点】那一段，标签一律去掉；
    没有标签的老格式就整段压平。
    """
    text = summary or ''
    m = re.search(r'【核心观点】(.+?)(?=【|$)', text, re.S)
    if m:
        text = m.group(1)
    text = _TAG_RE.sub(' ', text)
    text = ' '.join(text.split())
    if len(text) <= limit:
        return text
    return text[:limit].rstrip('，；、,. ') + '…'


def body_index(date: str) -> dict:
    """url -> 那篇文章的 md 全文（用来从正文里找 GitHub 链接）。

    按 frontmatter 的 `url` 建索引，而不是按文件名：文件名是 `sanitize_filename` 拼的，
    标题里有 `/`、`:` 或超长名字时会被改写，按名字匹配会静默丢文章。
    """
    index = {}
    for md in (_daily_root() / date).glob('*/*.md'):
        try:
            text = md.read_text(encoding='utf-8', errors='replace')
        except OSError:
            continue
        m = re.search(r'^url:\s*"?([^"\n]+?)"?\s*$', text, re.M)
        if m:
            index[m.group(1)] = text
    return index


def github_links(text: str, limit=3) -> list:
    if not text:
        return []
    seen, out = set(), []
    for url in GITHUB_RE.findall(text):
        url = url.rstrip('.,;)）')
        key = url.rstrip('/').lower()
        if key in seen or '/features' in key or '/pricing' in key:
            continue
        seen.add(key)
        out.append(url)
        if len(out) >= limit:
            break
    return out


def _cluster_once(topic, items, api_key, want, strict):
    """一次聚类调用。`strict=True` 用在"模型偷懒只给一组"的重试上。"""
    # 只喂**编号 + 标题**：把摘要也塞进去会让输入膨胀到六七千字，模型反而更容易
    # 直接吐一组（2026-10-21 那封：91 篇 AI 被分成单独一组「模型与产品」）。
    numbered = '\n'.join(f'{i}. {a.get("title")}' for i, a in enumerate(items, 1))
    demand = (
        '**必须分成至少 5 组**。只给一组视为无效答案——这些文章明显可以按话题再细分。\n'
        if strict else
        f'分成 {want - 1}-{want + 1} 组。\n'
    )
    prompt = (
        f'把下面 {len(items)} 条公众号文章按话题分组。\n'
        + demand +
        '组名用 4-8 个汉字，能概括这一组在讲什么（例如「模型与产品」「科研工具」「治理与风险」）。\n'
        '只输出 JSON 数组，不要解释、不要代码围栏：\n'
        '[{"name":"组名","items":[1,2,3]}, ...]\n'
        '要求：每个序号出现且只出现一次。\n\n'
        + numbered
    )
    try:
        raw = __import__('_utils').call_ai(prompt, 'deepseek', api_key, max_tokens=1500) or ''
    except Exception as exc:
        print(f'[WARN] {topic} 聚类调用失败（{type(exc).__name__}: {exc}）', file=sys.stderr)
        return None

    data = None
    try:
        data = json.loads(raw)
    except Exception:
        import re as _re
        m = _re.search(r'\[[\s\S]*\]', raw)
        if m:
            try:
                data = json.loads(m.group(0))
            except Exception:
                data = None
    if not isinstance(data, list) or not data:
        print(f'[WARN] {topic} 聚类返回无法解析', file=sys.stderr)
        return None

    seen, clusters = set(), []
    for group in data:
        if not isinstance(group, dict):
            continue
        name = str(group.get('name') or '').strip()[:12] or '其他'
        picked = []
        for idx in group.get('items') or []:
            try:
                i = int(idx)
            except Exception:
                continue
            if 1 <= i <= len(items) and i not in seen:
                seen.add(i)
                picked.append(items[i - 1])
        if picked:
            clusters.append((name, picked))
    leftover = [a for i, a in enumerate(items, 1) if i not in seen]
    if leftover:
        if clusters and len(leftover) <= max(3, len(items) // 4):
            clusters[-1][1].extend(leftover)
        else:
            clusters.append(('其他', leftover))
    return clusters or None


def cluster_items(topic: str, items, api_key: str, want=5):
    """把同一主题下的文章再分一次类（让几十篇的段落不再是一根长肠子）。

    为什么不用现成的 `tags`：实测 68 篇 AI 文章里有 **382 个不同标签**，频次最高的才 6 次——
    按标签聚类会碎成一地。所以交给模型分一次。

    **退化要重试**：2026-10-21 那天模型把 91 篇 AI 全塞进一组「模型与产品」，
    版式当场退回上线前的样子（一根长肠子），而且完全不报错。现在"只给一组但篇数很多"
    会被当成失败、用更硬的指令再要一次。

    返回 `[(类名, [文章...])]`；任何一步失败都退回"一组=全部"，**绝不因此不发信**。
    """
    if len(items) < 8 or not api_key:
        return [(topic, list(items))]

    result = None
    for strict in (False, True):
        result = _cluster_once(topic, items, api_key, want, strict)
        degenerate = result and len(result) == 1 and len(items) > 20
        if result and not degenerate:
            return result
        if degenerate:
            print(f'[WARN] {topic} 聚类退化成 1 组（{len(items)} 篇），{"再要求一次" if not strict else "仍失败"}',
                  file=sys.stderr)
    return result or [(topic, list(items))]


def topic_digest(topic: str, items, api_key: str) -> str:
    """每个主题一次调用：让它读完全部标题+摘要，写一段综述。失败就返回空串（不影响发信）。"""
    if not api_key:
        return ''
    lines = [f'- {a.get("title")}｜{a.get("source")}｜{clean_summary(a.get("summary"), 90)}' for a in items]
    prompt = (
        f'下面是今天「{topic}」主题下 {len(items)} 篇公众号文章的标题与要点。\n'
        '请用中文写一段 150-250 字的综述：今天这个主题主要在讨论什么、有哪些值得注意的进展或分歧、'
        '其中哪一两篇值得优先精读（给出标题）。不要罗列全部篇目，不要空话，不要用列表。\n\n'
        + '\n'.join(lines)
    )
    try:
        return api_key and __import__('_utils').call_ai(prompt, 'deepseek', api_key, max_tokens=600) or ''
    except Exception as exc:
        print(f'[WARN] {topic} 综述生成失败（{type(exc).__name__}: {exc}），邮件里跳过这一段', file=sys.stderr)
        return ''


def render(date: str, groups, digests, bodies=None, clusters=None) -> tuple[str, str, int]:
    """同一份内容输出纯文本和内联 HTML，沿用 articles_in_email 的选文规则。"""
    from _utils import RELEVANCE_NAMES as levels
    esc = html.escape
    bodies, clusters = bodies or {}, clusters or {}
    total = sum(len(v) for v in groups.values())
    shown = len(articles_in_email(groups, clusters))
    stats = f'共收录 {total} 篇 · 本信列出 {shown} 篇'
    stats_by_topic = '　'.join(f'{topic} {len(rows)}' for topic, rows in groups.items() if rows)
    text_lines = [f'公众号日报 {date}', stats, stats_by_topic, '']
    blocks = []
    table = '<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"'
    accent = '#78521c'
    for topic, items in groups.items():
        if not items:
            continue
        digest = (digests or {}).get(topic) or ''
        text_lines.append(f'=== {topic}（{len(items)} 篇）===')
        if digest:
            text_lines.append(digest)
        text_lines.append('')
        compact = topic not in DIGEST_TOPICS
        counts = [(k, sum(a.get('relevance') == k for a in items)) for k in reversed(levels)]
        breakdown = '　'.join(f'{esc(k)} {n}' for k,n in counts if n)
        breakdown = f' · 相关度　{breakdown}' if breakdown else ''
        blocks.append(
            '<tr><td style="padding:26px 6% 0">'
            f'{table} style="border-top:2px solid #997334"><tr><td style="padding:12px 0">'
            f'<span style="font-size:23px;line-height:1.45;font-weight:bold;color:#33251b">{esc(topic)}</span>'
            f'<span style="font-size:13px;color:#705b3f">　{len(items)} 篇{breakdown}</span>'
            '</td></tr></table></td></tr>'
        )
        if digest:
            blocks.append(
                '<tr><td style="padding:0 6% 4px">'
                '<div style="padding:13px 16px;color:#4d3b25;font-size:15px;line-height:1.8;'
                'border-left:3px solid #c8963e;background:#f8f3e7">'
                f'<strong style="color:{accent}">导读　</strong>{esc(digest)}</div></td></tr>'
            )
        sections = clusters.get(topic) or [(topic, list(items))]
        position = 0
        for cname, rows in sections:
            if len(sections) > 1:
                blocks.append(
                    '<tr><td style="padding:19px 6% 0;font-size:15px;font-weight:bold;'
                    f'color:{accent}">{esc(cname)} · {len(rows)}</td></tr>'
                )
                text_lines.append(f'-- {cname}（{len(rows)}）--')
            for a in (rows[:OTHER_TOPIC_LIMIT] if compact else rows):
                position += 1
                num = f'{position:02d}'
                title = a.get('title') or '未命名文章'
                source = a.get('source') or ''
                when = (a.get('time') or '')[:5]
                rel = a.get('relevance') or ''
                url = (a.get('url') or '').strip()
                if not re.match(r'^https?://[^/\s]+', url, re.I):
                    url = ''
                meta = ' · '.join(x for x in (source, when) if x)
                high = rel == levels[2]
                label = f'{rel}相关' if rel else ''
                detail = ' · '.join(x for x in (meta, label) if x)
                star = '★ ' if high and not compact else ''
                text_lines.append(f'{num}. {star}{title}' + (f' — {detail}' if detail else ''))
                if url:
                    title_html = (f'<a href="{esc(url)}" style="color:#593811;text-decoration:underline;text-decoration-color:#cfb889;'
                                  f'text-underline-offset:4px">{esc(title)}</a>')
                else:
                    title_html = esc(title)
                if compact:
                    blocks.append(
                        '<tr><td style="padding:0 6%"><div style="padding:11px 0;border-bottom:1px solid #e7dfce;'
                        'font-size:16px;line-height:1.65">'
                        f'<span style="font-size:13px;color:#705b3f">{num}　</span>{title_html}'
                        + (f'<div style="font-size:13px;color:#705b3f;margin:3px 0 0 29px">{esc(detail)}</div>' if detail else '')
                        + '</div></td></tr>'
                    )
                else:
                    summary = (clean_summary(a.get('summary'), 190 if high else 120)
                               if rel in (levels[1], levels[2]) else '')
                    repos = github_links(bodies.get(url, '')) if url else []
                    if summary:
                        text_lines.append(f'    {summary}')
                    text_lines.extend(f'    GitHub: {repo}' for repo in repos)
                    badge = (f'<b style="color:#645017;background:#f5e8bd;padding:2px 6px">{esc(label)}</b>'
                             if high else esc(label))
                    meta_html = '　'.join(x for x in (num, esc(meta), badge) if x)
                    blocks.append(
                        '<tr><td style="padding:12px 6% 0">'
                        '<div style="border:1px solid #eef0f3;border-color:#e8ddc8;border-radius:10px;padding:16px;background:#fffdfa">'
                        f'<div style="font-size:13px;line-height:1.8;color:#705b3f">{meta_html}</div>'
                        f'<div style="font-size:19px;line-height:1.62;font-weight:bold;margin-top:5px">{title_html}</div>'
                        + (f'<div style="font-size:16px;line-height:1.86;color:#473c30;margin-top:8px">'
                           f'{esc(summary)}</div>' if summary else '')
                        + ''.join(f'<div style="margin-top:9px;font-size:14px"><a style="color:{accent}" '
                                  f'href="{esc(repo)}">GitHub · {esc(repo.split("github.com/")[-1])}</a></div>'
                                  for repo in repos)
                        + '</div></td></tr>'
                    )
                if url:
                    text_lines.append(f'    {url}')
        if position < len(items):
            more = f'另有 {len(items)-position} 篇，请在本地阅读器查看。'
            text_lines.append(more)
            blocks.append(f'<tr><td style="padding:12px 6% 0;font-size:14px;color:#705b3f">{more}</td></tr>')
        text_lines.append('')

    cmd = f'weflow-cli daily-server --date {date} --open'
    text_lines.extend(['在已生成日报的电脑上打开完整版', cmd])
    page = (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<title>公众号日报 {esc(date)}</title></head>'
        '<body style="margin:0;padding:0;background:#f5f0e8;color:#392f24;'
        'font-family:Arial,\'PingFang SC\',\'Microsoft YaHei\',sans-serif">'
        '<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">'
        f'{esc(stats)} · {esc(stats_by_topic)}</div>'
        f'{table} bgcolor="#f5f0e8"><tr><td align="center" style="padding:16px 0">'
        '<!--[if mso]><table role="presentation" width="660"><tr><td><![endif]-->'
        f'{table} bgcolor="#fefcf8" style="max-width:660px;width:100%;table-layout:fixed;'
        'word-break:break-word;overflow-wrap:anywhere;text-align:left">'
        '<tr><td bgcolor="#f4ead3" style="border-top:4px solid #8b6914;padding:24px 6% 25px">'
        f'{table}><tr><td style="font-size:17px;font-weight:bold;color:#3a2c1c">'
        '<span style="background:#8b6914;color:#fff;font:bold 14px monospace;padding:4px 5px;border-radius:5px">&gt;_</span>'
        f'　weflow<span style="color:{accent}">-cli</span></td>'
        f'<td align="right" style="font:13px monospace;color:#695336">{esc(date)}</td></tr></table>'
        '<h1 style="font-family:Georgia,Songti SC,STSong,SimSun,serif;font-size:32px;line-height:1.4;letter-spacing:2px;margin:20px 0 6px;color:#2a2018">公众号日报</h1>'
        f'<div style="font-size:16px;line-height:1.7;color:#534332">{stats}</div>'
        f'<div style="font-size:14px;line-height:1.8;color:#685036;margin-top:7px">{esc(stats_by_topic)}</div>'
        '</td></tr><!--daily-notice-->'
        + ''.join(blocks)
        + '<tr><td style="padding:30px 6%"><div style="border-top:1px solid #dfcfb5;'
        'padding-top:17px;font-size:14px;line-height:1.8;color:#705b3f">在已生成日报的电脑上打开完整版<br>'
        f'<code style="color:#503b25;overflow-wrap:anywhere">{esc(cmd)}</code></div></td></tr>'
        '</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>'
    )
    return '\n'.join(text_lines), page, total


def _mail_notice(page, note):
    notice = ('<tr><td style="padding:15px 6% 0"><div style="padding:12px 14px;background:#fff4e5;'
              'border-left:3px solid #d77a13;color:#763d03;font-size:15px;line-height:1.7">'
              + html.escape(note) + '</div></td></tr>')
    return page.replace('<!--daily-notice-->', notice, 1)


def smtp_settings():
    if not SMTP_CONFIG.is_file():
        raise SystemExit(f'找不到发信凭据 {SMTP_CONFIG}（需要 smtp_user 与 smtp_auth）')
    cfg = json.loads(SMTP_CONFIG.read_text(encoding='utf-8'))
    if not cfg.get('smtp_user') or not cfg.get('smtp_auth'):
        raise SystemExit(f'{SMTP_CONFIG} 里缺 smtp_user / smtp_auth')
    return cfg['smtp_user'], cfg['smtp_auth']


def send(user, auth, to, subject, text_body, html_body):
    msg = MIMEMultipart('alternative')
    msg['From'] = formataddr((str(Header('WeFlow CLI 日报', 'utf-8')), user))
    msg['To'] = to
    msg['Subject'] = Header(subject, 'utf-8')
    msg['Date'] = formatdate(localtime=True)
    msg.attach(MIMEText(text_body, 'plain', 'utf-8'))
    msg.attach(MIMEText(html_body, 'html', 'utf-8'))
    with smtplib.SMTP_SSL('smtp.qq.com', 465, timeout=45) as smtp:
        smtp.login(user, auth)
        refused = smtp.sendmail(user, [to], msg.as_string())
    if refused:
        raise SystemExit(f'被拒收：{refused}')


def mail_sent_marker(date: str, label: str = '') -> pathlib.Path:
    """当天「已经成功发过信」的标记文件路径。

    按 `label` 分开：`daily_task` 一天有两趟（中午 `--label noon` + 夜间无 label），
    两封是**设计如此**，不能被同一条幂等标记堵掉。没有 label 的那趟用 `.mail_sent.json`。
    """
    suffix = f'-{label}' if label else ''
    return _daily_root() / date / f'.mail_sent{suffix}.json'


def read_mail_sent(date: str, label: str = '') -> dict:
    """读过标记；没有/坏掉都返回空 dict（坏标记不能让发信被永久堵住）。"""
    path = mail_sent_marker(date, label)
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def main():
    ap = argparse.ArgumentParser(description='把某天的日报按主题整理成邮件并发送')
    ap.add_argument('--date', required=True, help='YYYY-MM-DD')
    ap.add_argument('--to', default='', help='收件人；缺省用配置 dailyMailTo，再缺省发给自己')
    ap.add_argument('--topics', default=','.join(DEFAULT_TOPICS), help='逗号分隔的主题')
    ap.add_argument('--label', default='', help='标题后缀，如「截至中午」——区分半日速览与次日完整版')
    ap.add_argument('--incremental', action='store_true',
                    help='只发送该日期尚未成功发送的文章；发送成功后记录内容指纹')
    ap.add_argument('--no-digest', action='store_true', help='不生成每主题的 AI 综述（省钱、更快）')
    ap.add_argument('--force', action='store_true',
                    help='即使今天已经成功发过，也再发一封（默认跳过，见 .mail_sent.json）')
    ap.add_argument('--dry-run', action='store_true', help='只渲染，不发送或更新已发送状态；配合 --incremental 时预览真实增量')
    args = ap.parse_args()

    topics = [t.strip() for t in args.topics.split(',') if t.strip()]
    data, all_articles = load_articles(args.date, set(topics))
    state_path = mail_state_path(args.date)
    sent = load_sent_fingerprints(state_path) if args.incremental else set()
    articles = only_unsent_articles(all_articles, sent)
    groups = group_by_topic(articles, topics)
    total = sum(len(v) for v in groups.values())
    print(f'{args.date}: 命中 {total} 篇（{", ".join(f"{t}={len(v)}" for t, v in groups.items())}）')
    if not total:
        if args.incremental:
            print('没有新文章需要发送')
            return
        raise SystemExit('没有可发送的文章')

    cfg = load_config()
    # `--no-digest` 只关"每主题一段综述"；聚类是版式结构，仍要做（两件事分开开关，
    # 否则想看新版式的人一加 `--no-digest` 就退回一根长肠子）。
    api_key = get_api_key(cfg)
    digests = {} if args.no_digest else {
        t: topic_digest(t, items, api_key)
        for t, items in groups.items() if items and t in DIGEST_TOPICS}
    # 聚类只给重点主题做。非重点主题分 4-6 组没有收益（新闻/文学本来就是几条标题的
    # 流水），却要为每个主题多付一次调用。
    clusters = {t: cluster_items(t, items, api_key, want=5)
                for t, items in groups.items()
                if len(items) >= 8 and t in DIGEST_TOPICS}
    for t, cs in clusters.items():
        print(f'  {t} 分了 {len(cs)} 组: ' + ' / '.join(f'{n}({len(v)})' for n, v in cs))

    bodies = body_index(args.date)
    with_repo = sum(1 for a in articles if github_links(bodies.get(a.get('url'), '')))
    print(f'正文含 GitHub 链接: {with_repo} 篇')

    mailed_articles = articles_in_email(groups, clusters)
    text_body, html_body, total = render(args.date, groups, digests, bodies, clusters)
    # **`--label` 支持 ASCII 代号**，中文在这里映射。原因：调用方 `daily_task.ps1` 是
    # 无 BOM 的 UTF-8，Windows PowerShell 5.1 会按 GBK 解码它，直接传中文会变成
    # `鎴嚦涓崍` 那种乱码进到邮件主题（2026-10-26 实际发生）。
    LABELS = {'noon': '截至中午'}
    label = (args.label or '').strip()
    label = LABELS.get(label, label)
    suffix = f'（{label}）' if label else ''
    subject = f'公众号日报 {args.date}{suffix}：{" / ".join(t for t in topics if groups.get(t))} {total} 篇'
    if label:
        text_body = f'【{label}】截至当前共收录 {total} 篇。\n\n' + text_body
    if args.incremental:
        text_body = f'本次筛出 {total} 篇尚未成功发送的文章，实际列出数量见下方。\n\n' + text_body
    # **安静的一天和"客户端没开"必须能分辨**，见 biz_daily.detect_low_volume。
    # 这一行比它下面所有内容都重要：它是这封邮件唯一能告诉你"今天可能是数据缺了"的地方。
    low = data.get('lowVolume') if isinstance(data, dict) else None
    if isinstance(low, dict) and low.get('median'):
        note = (f'⚠ 本日只采到 {low.get("today")} 篇，最近 {low.get("sample")} 天的中位数是 '
                f'{low.get("median")} 篇。公众号推送只在微信客户端运行时才写进本地库，'
                f'客户端没开的时段补不回来——先确认它当时在运行。')
        text_body = note + '\n\n' + text_body
        html_body = _mail_notice(html_body, note)
    user, auth = smtp_settings()
    to = args.to or str(cfg.get('dailyMailTo') or '') or user

    # **同一天只发一次**（2026-12-08 教训）：那天为了修问题重跑了四五次，每次都会发信，
    # 收件箱里堆了四封（其中一封的分类还是坏的）。成功发出后落一个标记，之后重跑默认跳过；
    # 真要重发加 `--force`。标记放在当天产物目录里，跟这一天绑在一起。
    sent_marker = mail_sent_marker(args.date, (args.label or '').strip())
    # `--incremental` 是**故意一天发多趟**的（只发这趟新到的），所以它不受幂等标记约束；
    # 一天两趟（noon + night）也是同理，靠 label 分开而不是靠标记堵。
    if not args.force and not args.dry_run and not args.incremental:
        prev = read_mail_sent(args.date, (args.label or '').strip())
        if prev:
            when = prev.get('sent_at') or '（时间未知）'
            print(f'今天已经发过一封（{when}），跳过；要重发加 --force')
            return

    print(f'收件人: {to}  主题: {subject}  正文字符: {len(text_body)}')
    if args.dry_run:
        out = _daily_root().parent / f'daily-mail-{args.date}.html'
        out.write_text(html_body, encoding='utf-8')
        print(f'[dry-run] 已渲染到 {out}')
        return
    deliver_mail(user, auth, to, subject, text_body, html_body,
                 incremental=args.incremental, state_path=state_path,
                 sent=sent, articles=mailed_articles)
    print(f'已发送到 {to}')
    try:
        sent_marker.parent.mkdir(parents=True, exist_ok=True)
        sent_marker.write_text(json.dumps({
            'sent_at': time.strftime('%Y-%m-%d %H:%M:%S'),
            'to': to,
            'subject': subject,
            'articles': total,
        }, ensure_ascii=False, indent=2), encoding='utf-8')
    except OSError as exc:
        print(f'  [WARN] 发信幂等标记没写下来（不影响已发出的邮件）：{exc}')


if __name__ == '__main__':
    main()
