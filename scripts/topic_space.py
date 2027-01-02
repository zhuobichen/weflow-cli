#!/usr/bin/env python3
"""专题空间（Topic）：围绕"一件正在推进的事"跨来源汇集信息。

和知识库的分工：**知识库记"我知道什么"，专题记"这件事进行到哪里了"**。
这里不复制原始数据，只存关联关系 + 证据引用（会话/时间/文章 URL/待办 id），
原始内容仍在聊天记录、日报、收藏、待办里。

用法：
  python scripts/topic_space.py create --name "数学建模竞赛" --keywords 数学建模,校赛 --talkers 队友A,建模群
  python scripts/topic_space.py list
  python scripts/topic_space.py scan                 # 扫描全部 active 专题
  python scripts/topic_space.py scan <专题>          # 只扫描一个（id 或名字子串）
  python scripts/topic_space.py show <专题> [--new]  # --new 只看未读，并把它们标成已读
  python scripts/topic_space.py dismiss <专题> <键或序号>
  python scripts/topic_space.py status <专题> active|paused|archived
  python scripts/topic_space.py delete <专题> --yes

设计要点：
- **本地**：四个来源（聊天 FTS、公众号日报、收藏、待办）都是本地文件/本地库，不联网。
- **增量**：每条 item 有稳定 key；已存在或用户 dismiss 过的 key 不会再加回来。
- **可回溯**：每条的 `ref` 指向原始证据（会话+localId+时间 / 文章日期+URL / 待办 id）。
- **可纠正**：`dismiss` 把它移出并记下 key，之后扫描不再加回。
- 数据落在 `<output_root>/topics/<id>.json`（schema `weflow-topic/v1`）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import sys
import time
from datetime import datetime, timezone, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit, fail, ok  # noqa: E402
from _utils import load_config, output_root  # noqa: E402
import visibility as visibility_mod

TZ = timezone(timedelta(hours=8))
SCHEMA = 'weflow-topic/v1'
TEXT_CAP = 400              # 每条 item 的 text 截断长度
ARTICLE_DAYS = 180          # 扫描公众号日报时回看多少天
CHAT_LIMIT = 100            # 每个关键词每次从聊天索引取多少条


# --------------------------------------------------------------------- 存储

def _now_iso() -> str:
    return datetime.now(TZ).isoformat(timespec='seconds')


def topics_root() -> pathlib.Path:
    d = pathlib.Path(output_root()) / 'topics'
    d.mkdir(parents=True, exist_ok=True)
    return d


def _topic_id(name: str) -> str:
    """由名字生成稳定、可读的 id；中文名用短哈希，冲突时加序号。"""
    slug = re.sub(r'[^a-z0-9]+', '-', name.strip().lower()).strip('-')
    if len(slug) < 2:
        slug = 'topic-' + hashlib.sha1(name.strip().encode('utf-8')).hexdigest()[:8]
    root = topics_root()
    base, candidate, n = slug, slug, 2
    while (root / f'{candidate}.json').exists():
        # 同名文件已经存在时：若它就是这个专题（同 name）直接用，否则加序号
        try:
            if json.loads((root / f'{candidate}.json').read_text(encoding='utf-8')).get('name') == name.strip():
                return candidate
        except Exception:
            pass
        candidate = f'{base}-{n}'
        n += 1
    return candidate


def load_topic(topic_id: str) -> dict:
    p = topics_root() / f'{topic_id}.json'
    if not p.is_file():
        raise FileNotFoundError(f'找不到专题 {topic_id}（{p}）')
    return json.loads(p.read_text(encoding='utf-8'))


def save_topic(topic: dict) -> None:
    topic['updatedAt'] = _now_iso()
    p = topics_root() / f"{topic['id']}.json"
    tmp = p.with_suffix('.json.tmp')
    tmp.write_text(json.dumps(topic, ensure_ascii=False, indent=1), encoding='utf-8')
    os.replace(tmp, p)


def find_topic(ref: str) -> dict:
    """按 id 或名字找专题：先精确，再唯一子串；有歧义就列出候选。"""
    root = topics_root()
    files = sorted(root.glob('*.json'))
    topics = []
    for f in files:
        try:
            topics.append(json.loads(f.read_text(encoding='utf-8')))
        except Exception:
            continue
    for t in topics:
        if t.get('id') == ref or t.get('name') == ref:
            return t
    hits = [t for t in topics if ref in t.get('id', '') or ref in t.get('name', '')]
    if len(hits) == 1:
        return hits[0]
    if not hits:
        raise ValueError(f'找不到专题「{ref}」')
    raise ValueError('「%s」对应多个专题：%s' % (ref, '、'.join(t['name'] for t in hits)))


def _sorted_items(topic: dict) -> list[dict]:
    return sorted(topic.get('items') or [], key=lambda it: (-(it.get('when') or 0), it.get('key', '')))


def _unread(topic: dict) -> list[dict]:
    return [it for it in _sorted_items(topic) if not it.get('read')]


def _item_visible(it: dict, state) -> bool:
    """Read-side filter for stored topic items (issue #31).

    Chat items carry the canonical talker in ref.talker; hidden or unknown chat
    talkers are dropped on read, because topics may have been scanned before
    readVisibility was enabled (or a chat was added to the blacklist later).
    Non-chat sources are unaffected.
    """
    if not state or state.get('mode') == 'off':
        return True
    if it.get('source') != 'chat':
        return True
    talker = str(((it.get('ref') or {}).get('talker')) or '')
    if not talker:
        return False
    return visibility_mod.is_visible(talker, state)


def _visible_items(topic: dict, state=None) -> list[dict]:
    state = state if state is not None else visibility_mod.load_state(load_config() or {})
    return [it for it in _sorted_items(topic) if _item_visible(it, state)]


# --------------------------------------------------------------------- 匹配

def _match_keyword(text: str, keywords: list[str]) -> str | None:
    low = (text or '').lower()
    for kw in keywords:
        if kw and kw.lower() in low:
            return kw
    return None


def _epoch_from(date_str: str, time_str: str = '') -> int:
    """'2026-12-10' + '10:57' → unix 秒；解析失败返回 0（排序用，不影响回溯）。"""
    try:
        y, m, d = (int(x) for x in date_str.split('-')[:3])
        hh = mm = 0
        if time_str:
            parts = time_str.split(':')
            hh, mm = int(parts[0]), int(parts[1]) if len(parts) > 1 else 0
        return int(datetime(y, m, d, hh, mm, tzinfo=TZ).timestamp())
    except Exception:
        return 0


# ------------------------------------------------------------- 数据源：聊天

def _candidates_chat(topic: dict) -> tuple[list[dict], str | None]:
    """聊天消息（微信自带 FTS + 本地补充索引）。

    只读：`rc._open_fts` 打开的是明文 FTS 索引；补充索引（msg_index）是本地明文库，
    只有建过才会命中纯媒体/文件。两者都没有时返回错误原因（不影响其余来源）。
    """
    try:
        import route_cards as rc
        import search_messages as sm
    except Exception as e:                      # noqa: BLE001
        return [], f'聊天检索不可用：{e}'
    cfg = load_config()
    try:
        conn, _fts = rc._open_fts(cfg)
    except SystemExit as e:
        return [], str(e)
    except Exception as e:                      # noqa: BLE001
        return [], f'打开聊天索引失败：{e}'
    names = rc.display_names(cfg)
    vis_state = visibility_mod.load_state(cfg)
    allowed_talkers = None
    if vis_state.get('mode') != 'off':
        canonical = set(names.keys())
        try:
            canonical |= set(rc.session_usernames(conn.cursor()).values())
        except Exception:
            pass
        allowed_talkers = {t for t in canonical if visibility_mod.is_visible(t, vis_state)}
    talkers = [t for t in (topic.get('talkers') or []) if t]
    seen, out = set(), []
    for kw in topic.get('keywords') or []:
        try:
            rows, _tables, _scanned = sm.search(conn, [kw], None, None, CHAT_LIMIT,
                                                visibility_state=vis_state)
        except Exception as e:                  # noqa: BLE001
            return out, f'聊天检索「{kw}」失败：{e}'
        for row in rows:
            talker = row.get('talker') or ''
            if not talker:
                continue
            name = names.get(talker) or talker
            if talkers and not any(w in name or w in talker for w in talkers):
                continue
            key = f"chat:{talker}:{row.get('localId')}:{row.get('time')}"
            if key in seen:
                continue
            seen.add(key)
            out.append({
                'key': key, 'source': 'chat',
                'title': name, 'text': sm._clean(row.get('content'))[:TEXT_CAP],
                'when': int(row.get('time') or 0),
                'ref': {'talker': talker, 'localId': row.get('localId'),
                        'time': row.get('time')},
                'why': f'聊天关键词「{kw}」',
            })
    # 本地补充索引（若已建、未过期）：覆盖纯媒体/文件消息
    try:
        import msg_index
        st = msg_index.status(cfg)
        if st.get('rows') and not st.get('stale'):
            for kw in topic.get('keywords') or []:
                for r in msg_index.query(cfg, [kw], None, None, CHAT_LIMIT,
                                         allowed_talkers=allowed_talkers):
                    talker = r.get('talker') or ''
                    name = names.get(talker) or talker
                    if talkers and not any(w in name or w in talker for w in talkers):
                        continue
                    key = f"chat:{talker}:{r.get('localId')}:{r.get('time')}"
                    if key in seen:
                        continue
                    seen.add(key)
                    out.append({
                        'key': key, 'source': 'chat',
                        'title': name, 'text': (r.get('text') or '')[:TEXT_CAP],
                        'when': int(r.get('time') or 0),
                        'ref': {'talker': talker, 'localId': r.get('localId'),
                                'time': r.get('time')},
                        'why': f'补充索引关键词「{kw}」({r.get("kind") or "媒体"})',
                    })
    except Exception:
        pass
    return out, None


# ------------------------------------------------------------- 数据源：日报

def _candidates_articles(topic: dict) -> tuple[list[dict], str | None]:
    """公众号日报（`biz-daily/<date>/.articles.json`）里的标题/摘要/标签命中。

    每个日期目录里有当天所有文章的结构化数据；标题里有 URL，点进去就是原文。
    key 优先用稳定链接（同日同题不同链接是不同的两篇）；没有链接才退回来源+标题。
    同时带上旧版“日期+标题哈希”key，供 `scan_topic` 兼容按旧规则收录/忽略过的专题。
    """
    root = pathlib.Path(output_root()) / 'biz-daily'
    if not root.is_dir():
        return [], '还没有公众号日报（先跑一次 daily）'
    keywords = [k for k in (topic.get('keywords') or []) if k]
    days = sorted((p for p in root.iterdir() if p.is_dir()), reverse=True)[:ARTICLE_DAYS]
    out = []
    for day in days:
        aj = day / '.articles.json'
        if not aj.is_file():
            continue
        try:
            data = json.loads(aj.read_text(encoding='utf-8'))
        except Exception:
            continue
        arts = data.get('articles') if isinstance(data, dict) else data
        for a in arts or []:
            hay = ' '.join(str(a.get(k) or '') for k in ('title', 'summary', 'tags'))
            kw = _match_keyword(hay, keywords)
            if not kw:
                continue
            title = str(a.get('title') or '')
            date_str = str(a.get('date') or day.name)
            legacy_key = 'article:%s:%s' % (date_str, hashlib.sha1(title.encode('utf-8')).hexdigest()[:10])
            link = str(a.get('url') or '').strip()
            basis = ('url\n' + link) if link else ('meta\n%s\n%s' % (a.get('source') or '', title))
            key = 'article:%s:%s' % (date_str, hashlib.sha1(basis.encode('utf-8')).hexdigest()[:10])
            out.append({
                'key': key, 'source': 'article',
                'title': title, 'text': str(a.get('summary') or '')[:TEXT_CAP],
                'when': _epoch_from(date_str, str(a.get('time') or '')),
                'ref': {'date': date_str, 'url': a.get('url') or '',
                        'source': a.get('source') or '', 'title': title},
                'why': f'公众号文章关键词「{kw}」',
                'legacyKey': legacy_key,
            })
    return out, None


# ------------------------------------------------------------- 数据源：待办

def _todo_created_epoch(it: dict) -> int:
    """待办创建时间（秒）：兼容旧字段 `createdAt`（数字秒）与 extract_todos 写的
    `created_at`（`YYYY-MM-DD HH:MM`，UTC+8 本地时间）。读不出来返回 0（显示为 ?）。"""
    for key in ('createdAt', 'created_at'):
        raw = it.get(key)
        if raw is None or raw == '':
            continue
        if isinstance(raw, (int, float)):
            return int(raw)
        text = str(raw).strip()
        if not text:
            continue
        if text.isdigit():
            return int(text)
        try:
            iso = text[:-1] + '+00:00' if text.endswith('Z') else text
            dt = datetime.fromisoformat(iso)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=TZ)
            return int(dt.timestamp())
        except ValueError:
            for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M', '%Y-%m-%d'):
                try:
                    return int(datetime.strptime(text, fmt).replace(tzinfo=TZ).timestamp())
                except ValueError:
                    continue
    return 0


def _candidates_todos(topic: dict) -> tuple[list[dict], str | None]:
    """待办（`~/.weflow-cli/todos.json`，extract_todos.py 的产物）。"""
    p = pathlib.Path.home() / '.weflow-cli' / 'todos.json'
    if not p.is_file():
        return [], None                      # 还没提取过待办，不算错误
    try:
        data = json.loads(p.read_text(encoding='utf-8'))
    except Exception as e:                   # noqa: BLE001
        return [], f'读待办失败：{e}'
    rows = data.get('items') if isinstance(data, dict) else data
    keywords = [k for k in (topic.get('keywords') or []) if k]
    out = []
    for it in rows or []:
        if not isinstance(it, dict):
            continue
        text = ' '.join(str(it.get(k) or '') for k in ('task', 'text', 'title', 'deadline'))
        kw = _match_keyword(text, keywords)
        if not kw:
            continue
        tid = str(it.get('id') or hashlib.sha1(text.encode('utf-8')).hexdigest()[:10])
        out.append({
            'key': f'todo:{tid}', 'source': 'todo',
            'title': str(it.get('task') or it.get('text') or it.get('title') or '(待办)'),
            'text': ('urgency=%s deadline=%s' % (it.get('urgency') or '?',
                                                  it.get('deadline') or '未提及'))[:TEXT_CAP],
            'when': _todo_created_epoch(it),
            'ref': {'id': tid, 'deadline': it.get('deadline') or '',
                    'urgency': it.get('urgency') or '', 'status': it.get('status') or ''},
            'why': f'待办关键词「{kw}」',
        })
    return out, None


# ------------------------------------------------------------- 数据源：收藏

def _candidates_favorites(topic: dict) -> tuple[list[dict], str | None]:
    """微信收藏（`favorite.db`，只读）。没配置收藏库时返回原因，不影响其他来源。"""
    cfg = load_config()
    fav_db = cfg.get('favDbPath') or ''
    if not fav_db:
        return [], '收藏库未配置（没有 favDbPath）'
    try:
        import nt_decrypt
        from _utils import decrypt_lock
        got = nt_decrypt.get_favorites(fav_db, decrypt_lock(cfg.get('favKey') or ''), limit=1000)
        if isinstance(got, dict) and got.get('error'):
            return [], f'读收藏失败：{got["error"]}'
        items = got.get('favorites') if isinstance(got, dict) else got
    except Exception as e:                   # noqa: BLE001
        return [], f'读收藏失败：{e}'
    keywords = [k for k in (topic.get('keywords') or []) if k]
    out = []
    for it in items or []:
        hay = ' '.join(str(it.get(k) or '') for k in ('title', 'desc', 'content', 'summary', 'link'))
        kw = _match_keyword(hay, keywords)
        if not kw:
            continue
        text = (it.get('desc') or it.get('content') or it.get('summary') or '')[:TEXT_CAP]
        out.append({
            'key': f'fav:{it.get("local_id") or it.get("server_id")}', 'source': 'favorite',
            'title': str(it.get('title') or '(收藏)')[:200],
            'text': str(text),
            'when': int(it.get('update_time') or 0),
            'ref': {'localId': it.get('local_id'), 'type': it.get('type_name') or it.get('type')},
            'why': f'收藏关键词「{kw}」',
        })
    return out, None


# ----------------------------------------------------------------- 扫描/展示

def scan_topic(topic: dict) -> dict:
    """扫描一个专题：收集候选 → 去重（已有 + dismiss）→ 写回。"""
    seen = {it.get('key') for it in topic.get('items') or []}
    seen |= {d.get('key') for d in topic.get('dismissed') or []}
    # 旧版文章 key 只按“日期+标题哈希”：记录旧 key 对应条目实际来自哪个链接，
    # 这样同一标题、不同链接的新文章不会被旧 key 误并（旧条目没有记录链接时才保守跳过）。
    legacy_owner_urls: dict[str, set[str]] = {}
    for it in topic.get('items') or []:
        if it.get('source') != 'article':
            continue
        ref = it.get('ref') or {}
        if ref.get('title') is None:
            continue
        date_str = str(ref.get('date') or '')
        if not date_str:
            parts = str(it.get('key') or '').split(':')
            date_str = parts[1] if len(parts) > 2 else ''
        old_key = 'article:%s:%s' % (date_str, hashlib.sha1(str(ref.get('title')).encode('utf-8')).hexdigest()[:10])
        legacy_owner_urls.setdefault(old_key, set()).add(str(ref.get('url') or '').strip())
    by_source = {}
    errors = []
    added = 0
    for name, fn in (('chat', _candidates_chat), ('article', _candidates_articles),
                     ('todo', _candidates_todos), ('favorite', _candidates_favorites)):
        try:
            cands, err = fn(topic)
        except Exception as e:               # noqa: BLE001
            cands, err = [], f'{name} 扫描异常：{e}'
        if err:
            errors.append(f'{name}: {err}')
        n = 0
        for c in cands:
            if c['key'] in seen:
                continue
            legacy = c.get('legacyKey')
            if legacy and legacy in seen:
                cand_url = str((c.get('ref') or {}).get('url') or '').strip()
                owners = legacy_owner_urls.get(legacy)
                if owners is None or not cand_url or any(not u or u == cand_url for u in owners):
                    continue
            c.pop('legacyKey', None)
            seen.add(c['key'])
            c['addedAt'] = _now_iso()
            c['read'] = False
            topic.setdefault('items', []).append(c)
            n += 1
        by_source[name] = n
        added += n
    topic['lastScanAt'] = _now_iso()
    save_topic(topic)
    state = visibility_mod.load_state(load_config() or {})
    return {'id': topic['id'], 'name': topic.get('name'), 'new': added,
            'bySource': by_source, 'total': len(_visible_items(topic, state)),
            'errors': errors}


def _summarize(topic: dict, with_items: bool, only_new: bool) -> dict:
    items = _visible_items(topic)
    unread = [it for it in items if not it.get('read')]
    out = {
        'id': topic.get('id'), 'name': topic.get('name'), 'status': topic.get('status'),
        'keywords': topic.get('keywords') or [], 'talkers': topic.get('talkers') or [],
        'createdAt': topic.get('createdAt'), 'lastScanAt': topic.get('lastScanAt'),
        'lastViewedAt': topic.get('lastViewedAt'),
        'total': len(items), 'newCount': len(unread),
        'items': (unread if only_new else items) if with_items else [],
    }
    return out


def cmd_create(args) -> int:
    name = (args.name or '').strip()
    if not name:
        fail('name 不能为空', 'INVALID_ARGUMENT')
        return 1
    keywords = [k.strip() for k in (args.keywords or '').split(',') if k.strip()]
    talkers = [t.strip() for t in (args.talkers or '').split(',') if t.strip()]
    if not keywords:
        fail('至少给一个关键词（--keywords a,b）', 'INVALID_ARGUMENT')
        return 1
    tid = _topic_id(name)
    existing = topics_root() / f'{tid}.json'
    if existing.exists():
        fail(f'专题已存在：{tid}', 'ALREADY_EXISTS', id=tid)
        return 1
    topic = {'schema': SCHEMA, 'id': tid, 'name': name, 'status': 'active',
             'keywords': keywords, 'talkers': talkers,
             'createdAt': _now_iso(), 'updatedAt': _now_iso(),
             'lastScanAt': None, 'lastViewedAt': None, 'items': [], 'dismissed': []}
    save_topic(topic)
    ok(topic=topic)
    return 0


def cmd_list(args) -> int:
    root = topics_root()
    topics = []
    for f in sorted(root.glob('*.json')):
        try:
            t = json.loads(f.read_text(encoding='utf-8'))
        except Exception:
            continue
        if not t.get('id'):
            continue
        items = _visible_items(t)
        topics.append({
            'id': t.get('id'), 'name': t.get('name'), 'status': t.get('status'),
            'total': len(items), 'newCount': sum(1 for it in items if not it.get('read')),
            'keywords': t.get('keywords') or [], 'talkers': t.get('talkers') or [],
            'lastScanAt': t.get('lastScanAt'), 'lastViewedAt': t.get('lastViewedAt'),
        })
    if args.json:
        ok(topics=topics, dir=str(root))
    else:
        print(f'专题空间（{root}）')
        if not topics:
            print('  （还没有专题。create --name "…" --keywords a,b 创建）')
        for t in topics:
            print(f"  {t['id']:24} {t['name']}  [{t['status']}]  {t['total']} 条"
                  f"（未读 {t['newCount']}）")
    return 0


def cmd_scan(args) -> int:
    if args.topic:
        targets = [find_topic(args.topic)]
    else:
        targets = []
        for f in sorted(topics_root().glob('*.json')):
            try:
                t = json.loads(f.read_text(encoding='utf-8'))
            except Exception:
                continue
            targets.append(t)
    results = []
    for t in targets:
        if t.get('status') != 'active' and not args.force:
            results.append({'id': t['id'], 'name': t.get('name'), 'skipped': f"status={t.get('status')}"})
            continue
        results.append(scan_topic(t))
    if args.json:
        ok(results=results)
    else:
        for r in results:
            if r.get('skipped'):
                print(f"  - {r['name']}（{r['id']}）：跳过（{r['skipped']}）")
                continue
            print(f"  + {r['name']}（{r['id']}）：新增 {r['new']} 条，共 {r['total']} 条  "
                  f"{r['bySource']}")
            for e in r.get('errors') or []:
                print(f"      [WARN] {e}")
    return 0


def cmd_show(args) -> int:
    t = find_topic(args.topic)
    vis_state = visibility_mod.load_state(load_config() or {})
    visible = _visible_items(t, vis_state)
    unread_before = [it for it in visible if not it.get('read')]
    if args.new:
        shown = unread_before
        for it in shown:
            it['read'] = True
        t['lastViewedAt'] = _now_iso()
        if shown:
            save_topic(t)
    else:
        shown = visible
    if args.json:
        payload = _summarize(t, with_items=False, only_new=False)
        payload['newCount'] = len(unread_before)
        # 序号始终是“完整可见列表”里的位置：`show --new` 只显示未读时，屏幕上的编号
        # 仍能直接交给 `dismiss <序号>`，不会移走另一条已读条目。
        visible_pos = {id(it): i for i, it in enumerate(visible, 1)}
        payload['items'] = [
            {'index': visible_pos[id(it)], 'key': it.get('key'), 'source': it.get('source'), 'title': it.get('title'),
             'text': it.get('text'), 'when': it.get('when'), 'ref': it.get('ref'),
             'why': it.get('why'), 'read': it.get('read')} for it in shown]
        ok(topic=payload)
        return 0
    print(f"专题：{t.get('name')}（{t.get('id')}） · {t.get('status')}")
    print(f"  关键词：{'、'.join(t.get('keywords') or []) or '（无）'}"
          f"  联系人/群：{'、'.join(t.get('talkers') or []) or '（全部）'}")
    print(f"  共 {len(visible)} 条，未读 {len(unread_before)} 条；"
          f"上次扫描：{t.get('lastScanAt') or '从未'}")
    if args.new:
        print(f'  —— 自上次查看以来新增 {len(shown)} 条（已标为已读） ——')
    visible_pos = {id(it): i for i, it in enumerate(visible, 1)}
    for it in shown:
        i = visible_pos[id(it)]
        when = (datetime.fromtimestamp(it.get('when') or 0, TZ).strftime('%m-%d %H:%M')
                if it.get('when') else '?')
        mark = '' if it.get('read') else ' [新]'
        print(f"  {i:>3}.{mark} [{it.get('source')}] {when} {it.get('title', '')[:60]}")
        if it.get('text'):
            print(f"        {str(it.get('text'))[:120]}")
        print(f"        key={it.get('key')}  why={it.get('why')}")
    return 0


def cmd_dismiss(args) -> int:
    t = find_topic(args.topic)
    ref = str(args.item or '').strip()
    # Numeric refs must use the same visible list as `show`; otherwise `dismiss 1`
    # could target a hidden item whose index is never displayed (M2 regression).
    items = _visible_items(t, visibility_mod.load_state(load_config() or {}))
    chosen = None
    if ref.isdigit():
        idx = int(ref) - 1
        if 0 <= idx < len(items):
            chosen = items[idx]
    if chosen is None:
        chosen = next((it for it in items if it.get('key') == ref), None)
    if chosen is None:
        fail(f'没有这一条：{ref}（传 key 或 show 里的序号）', 'NOT_FOUND')
        return 1
    key = chosen.get('key')
    t['items'] = [it for it in t.get('items') or [] if it.get('key') != key]
    t.setdefault('dismissed', []).append({'key': key, 'at': _now_iso()})
    save_topic(t)
    ok(topic=t['id'], key=key, removed=True)
    return 0


def cmd_status(args) -> int:
    if args.status not in ('active', 'paused', 'archived'):
        fail('status 只能是 active / paused / archived', 'INVALID_ARGUMENT')
        return 1
    t = find_topic(args.topic)
    t['status'] = args.status
    save_topic(t)
    ok(topic=t['id'], status=args.status)
    return 0


def cmd_delete(args) -> int:
    t = find_topic(args.topic)
    if not args.yes:
        fail('删除专题要 --yes 确认（只删关联记录，不删原始数据）', 'CONFIRM_REQUIRED')
        return 1
    p = topics_root() / f"{t['id']}.json"
    p.unlink()
    ok(topic=t['id'], deleted=True)
    return 0


def main() -> int:
    try:                                     # Windows 控制台默认 gbk，emoji 会炸
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    ap = argparse.ArgumentParser(description='专题空间：围绕一件事汇集跨来源信息')
    ap.add_argument('--json', action='store_true', help='机器可读输出')
    sub = ap.add_subparsers(dest='cmd')

    p = sub.add_parser('create'); p.add_argument('--name', required=True)
    p.add_argument('--keywords', default=''); p.add_argument('--talkers', default='')

    sub.add_parser('list')

    p = sub.add_parser('scan'); p.add_argument('topic', nargs='?')
    p.add_argument('--force', action='store_true', help='连 paused/archived 也扫')

    p = sub.add_parser('show'); p.add_argument('topic'); p.add_argument('--new', action='store_true')

    p = sub.add_parser('dismiss'); p.add_argument('topic'); p.add_argument('item')

    p = sub.add_parser('status'); p.add_argument('topic'); p.add_argument('status')

    p = sub.add_parser('delete'); p.add_argument('topic'); p.add_argument('--yes', action='store_true')

    args = ap.parse_args()
    if not args.cmd:
        ap.print_help()
        return 2
    try:
        return {'create': cmd_create, 'list': cmd_list, 'scan': cmd_scan, 'show': cmd_show,
                'dismiss': cmd_dismiss, 'status': cmd_status,
                'delete': cmd_delete}[args.cmd](args)
    except (ValueError, FileNotFoundError) as e:
        fail(str(e), 'TOPIC_NOT_FOUND' if isinstance(e, (ValueError, FileNotFoundError)) else 'FAILED')
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
