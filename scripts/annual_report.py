#!/usr/bin/env python3
"""
年度报告生成器 — 汇总全年聊天 + 公众号数据，生成精美 HTML 报告。

用法:
  python scripts/annual_report.py 2026
  python scripts/annual_report.py 2026 --output report.html --share

输出: output/annual-report-2026.html
"""

from __future__ import annotations

import sys, os, json, hashlib, re, statistics, base64
from datetime import datetime, timezone, timedelta
from pathlib import Path
from collections import defaultdict, Counter

try:
    from sqlcipher3 import dbapi2 as sqlcipher
except ImportError:
    from _utils import sqlcipher_install_hint
    from _cli import emit
    emit({"error": sqlcipher_install_hint()}, ensure_ascii=True)
    sys.exit(1)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _utils import load_config, decrypt_lock, parse_frontmatter, call_deepseek
import visibility as visibility_mod
import article_meta_cache
from nt_common import decode_content, connect_readonly
from _cli import emit  # 方向 4：统一信封

TZ = timezone(timedelta(hours=8))
OUTPUT_ROOT = 'output'


# ====== Database ======

def open_db(db_path, key_hex, salt_hex):
    raw_key = f"x'{key_hex}{salt_hex}'"
    conn, c = connect_readonly(db_path, raw_key)
    c.execute("SELECT count(*) FROM sqlite_master")
    return conn


def get_name_map(contact_db, contact_key, contact_salt):
    name_map = {}
    if not contact_db or not contact_key or not os.path.exists(contact_db):
        return name_map
    try:
        conn = open_db(contact_db, contact_key, contact_salt)
        c = conn.cursor()
        c.execute("SELECT username, COALESCE(NULLIF(remark,''), NULLIF(nick_name,''), username) FROM contact")
        for r in c.fetchall():
            name_map[r[0]] = r[1]
        conn.close()
    except:
        pass
    return name_map


# ====== Data Collection ======

_MSG_TYPE_NAMES = {
    1: 'text', 3: 'image', 34: 'voice', 42: 'card', 43: 'video', 47: 'emoji',
    48: 'location', 49: 'app', 10000: 'system', 10002: 'quote',
}
_EMOJI_RE = re.compile(r'\[[^\[\]\s]{1,8}\]')
_EMOJI_IGNORE = frozenset('''
微信团队 图片 登录操作通知 消息 视频 语音 文件 表情 位置 名片 链接 小程序 聊天记录 转账 红包
撤回 系统消息 未读消息 微信 通知 应用消息 公众号 订阅号 服务号 视频号 直播 音乐 游戏 购物
'''.split())


def _emoji_tokens(text):
    """从正文提取真正的 WeChat 表情：只认内置表情表/官方原图，排除 [图片]/[小程序] 等噪声。"""
    out = []
    known = None
    try:
        import wechat_emoji
        known = wechat_emoji.ALL_NAMES
    except Exception:
        known = None
    for match in _EMOJI_RE.finditer(text or ''):
        token = match.group(0)
        inner = token[1:-1]
        if inner in _EMOJI_IGNORE:
            continue
        if known is not None:
            if inner not in known and inner != '赞':
                continue
        else:
            # 极端兜底（wechat_emoji 模块缺失）：只保留含中文的方括号 token
            if not re.search(r'[\u4e00-\u9fff]', inner):
                continue
            if re.fullmatch(r'[A-Za-z0-9_.+#-]+', inner):
                continue
        out.append(token)
    return out


def attach_emoji_assets(stats):
    """给 top_emojis 附上可显示素材：官方原图 data URI，或标准 Unicode 近似；无图回退文字。"""
    assets = {}
    try:
        import wechat_emoji as we
    except Exception:
        stats['emoji_assets'] = assets
        return
    for row in stats.get('top_emojis') or []:
        try:
            token = row[0]
        except Exception:
            continue
        inner = token[1:-1] if isinstance(token, str) and token.startswith('[') and token.endswith(']') else str(token)
        item = {'name': inner, 'kind': 'text', 'text': inner}
        if inner in we.IMAGE_FACES:
            try:
                b64 = base64.b64encode(we.IMAGE_FACES[inner].read_bytes()).decode('ascii')
                item = {'name': inner, 'kind': 'image', 'src': 'data:image/png;base64,' + b64}
            except Exception:
                pass
        elif inner in getattr(we, '_FACES', {}):
            item = {'name': inner, 'kind': 'unicode', 'text': we._FACES[inner]}
        assets[token] = item
    stats['emoji_assets'] = assets


def _type_label(local_type) -> str:
    try:
        t = int(local_type or 0)
    except Exception:
        t = 0
    if t > 0xffffffff:
        t &= 0xffffffff
    return _MSG_TYPE_NAMES.get(t, 'other')


def _longest_streak(dates) -> int:
    ordered = sorted(set(dates))
    best = cur = 0
    prev = None
    for d in ordered:
        cur = (cur + 1) if prev is not None and (d - prev).days == 1 else 1
        best = max(best, cur)
        prev = d
    return best


def _self_candidates(wxid):
    """账号目录常带 `_xxxx` 后缀，而 Name2Id 存的是不带后缀的 username。"""
    wxid = str(wxid or '')
    out = [wxid] if wxid else []
    m = re.match(r'^(.*)_[0-9A-Za-z]{4}$', wxid)
    if m and m.group(1) not in out:
        out.append(m.group(1))
    return out


def _find_self_id(conn, wxid):
    """尽力从 Name2Id 找「自己」的 real_sender_id；找不到就返回 None（回复时长如实为 null）。"""
    if not wxid:
        return None
    try:
        cur = conn.cursor()
        for candidate in _self_candidates(wxid):
            cur.execute('SELECT rowid FROM Name2Id WHERE user_name = ?', (candidate,))
            row = cur.fetchone()
            if row:
                return int(row[0])
    except Exception:
        return None
    return None


_WORD_STOPWORDS = frozenset('''
的 了 是 我 你 他 她 它 我们 你们 他们 她们 这 那 这个 那个 这些 那些 就 也 都 还 再 又 只 才 已经 可能 应该 需要 觉得 知道 看到 现在 今天 明天 昨天 时候 东西 事情 问题 感觉 真的 哈哈 哈哈哈 好的 谢谢 嗯 哦 噢 诶 唉 一个 一下 一些 一点 什么 怎么 为什么 可以 没有 不是 还是 然后 因为 所以 如果 但是 而且 就是 自己 比较 非常 特别 其实 不过 只是 这样 那样 怎么样 是不是 有没有 能不能 要不要 会不会 可以吗 好 好吧 行 不行 对 不对 有 没有 在 和 与 及 或 但 而 之 其 于 为 以 把 被 让 给 从 到 比 很 太 更 最 不 没 别 要 会 能 说 去 来 上 下 中 里 外 前 后 左 右 大 小 多 少 个 条 次 天 年 月 日 点 分 秒 时 得 地 着 过 吧 呢 吗 啊 呀 啦 嘛 哈 呵 嘿 嗯嗯 谢谢 老板 请问 麻烦 帮忙 谢谢啦 好滴 好的呀 收到 知道了 明白了 ok OK OK了 好的好的 哈哈哈 哈哈哈哈 哈哈哈哈 哈哈哈哈哈 呜呜 啊啊 卧槽 我靠 天哪 好家伙 原来 虽然 不过 既然 只要 只有 无论 不管 即使 甚至 以及 并且 或者 另外 此外 同时 目前 之前 之后 以后 以前 时候 期间 每天 每次 一直 总是 经常 偶尔 突然 马上 立刻 刚刚 刚才 现在 今天 明天 昨天 今年 去年 明年 上午 下午 晚上 早上 中午 凌晨 晚安 早安 午安
'''.split())


_URL_RE = re.compile(
    r'https?://\S+|www\.\S+|\b[A-Za-z0-9-]+\.(?:com|cn|net|org|io|cc|me|top|xyz|tv|info|link|app)\b(?:[/?#]\S*)?',
    re.I,
)
_WORD_STRIP = ' \t\r\n.,;:!?，。！？；：、~…"\'“”‘’()（）[]【】'


def _python_word_counts(texts, jieba, excluded=frozenset()):
    """Reference word-cloud tokenizer/filter; also used when Rust is absent."""
    counts = Counter()
    for text in texts:
        clean_text = _URL_RE.sub(' ', text)
        tokens = jieba.lcut(clean_text) if jieba is not None else _fallback_word_tokens(clean_text)
        for raw_token in tokens:
            tok = str(raw_token or '').strip().strip(_WORD_STRIP)
            tok = tok.lower()
            if len(tok) < 2 or len(tok) > 12:
                continue
            if tok in _WORD_STOPWORDS or tok in _WORD_NOISE or tok in excluded:
                continue
            if tok.startswith('wxid') or '@chatroom' in tok or tok.startswith('http'):
                continue
            if tok.isdigit():
                continue
            if re.fullmatch(r'[\W_]+', tok):
                continue
            counts[tok] += 1
    return counts
_WORD_NOISE = frozenset('''
com cn net org io cc me top xyz info link app http https www click openim tb jd taobao tmall
weixin wechat qq mp html htm php jsp utm source share url plus plm b23 bilibili douyin kuaishou
sogou baidu tencent alipay wepay wxid chatroom local-msg image img jpg jpeg png gif webp mp4
'''.split())


def _fallback_word_tokens(text):
    return re.findall(r'[A-Za-z][A-Za-z0-9_+#.-]{1,}|[\u4e00-\u9fff]{2,4}', str(text or ''))


_AD_NAME_RE = re.compile(
    r'好价|领券|优惠|福利|羊毛|薅|折扣|特价|秒杀|拼团|团购|返利|线报|捡漏|神价|白菜|内购|代购|'
    r'购物|好物|推广|广告|互推|引流|资源群|宠粉|促销|特卖|清仓|甩卖|低价|省钱|买买|剁手|种草|粉丝群|券'
)
_PROMO_RE = re.compile(
    r'好价|领券|优惠|福利|薅羊毛|折扣|特价|秒杀|拼团|团购|返利|线报|捡漏|神价|白菜|内购|代购|'
    r'购物|好物|推广|广告|互推|引流|凑单|到手价|下单|复制|淘宝|京东|拼多多|红包|口令|自营|跳转'
)
_NON_CHAT_SESSIONS = frozenset('''
filehelper weixin floatbottle medianote newsapp notifymessage officialaccounts fmessage qmessage
qqmail tmessage mphelper weixin_team wework
'''.split())


def _is_chat_session(talker, display):
    """是否是真正的聊天会话：排除公众号/系统通知/openim 服务号。"""
    t = str(talker or '')
    d = str(display or '')
    if t.startswith('gh_') or t.endswith('@openim'):
        return False
    if t in _NON_CHAT_SESSIONS or d in _NON_CHAT_SESSIONS:
        return False
    if d in ('微信团队', '微信支付', '文件传输助手', '服务通知', '订阅号消息', '公众号', '微信运动'):
        return False
    if t == 'weixin' or t.startswith('weixin_'):
        return False
    return True


def _weekday_calendar_counts(start_dt, end_dt):
    """[start, end) 每个星期几的日历天数（周一=0）。"""
    counts = [0] * 7
    day = start_dt.date()
    end = end_dt.date()
    while day < end:
        counts[day.weekday()] += 1
        day += timedelta(days=1)
    return counts


def _reply_bucket(values):
    ordered = sorted(values)
    return {
        'under_1m': sum(1 for v in ordered if v < 60),
        'm1_to_5': sum(1 for v in ordered if 60 <= v < 300),
        'm5_to_30': sum(1 for v in ordered if 300 <= v < 1800),
        'm30_to_4h': sum(1 for v in ordered if 1800 <= v <= 14400),
        'samples': len(ordered),
    }


def collect_chat_stats_multi(conns, year, name_map, self_id=None, *, tz=TZ,
                             start_ts=None, end_ts=None, chat_filter=None, top=15,
                             self_ids=None, word_cloud=True, ad_filter=True,
                             visibility_state=None):
    """跨全部分片聚合统计（升级版：保留旧字段，补收发/逐日/完整性所需维度）。

    只统计能解出非空正文的消息（与旧口径一致）；role 由 Name2Id 的 self_id 判断。
    没有 self_id 时 sent/received 为 0、unknown_sender=total，不猜发送方。
    被跳过的范围如实计数：unreadable_tables（会话表查询异常）、
    empty_content_messages（正文解出为空）、skipped_shards（打开阶段失败，由调用方合并）。
    """
    if start_ts is None:
        start_ts = int(datetime(year, 1, 1, tzinfo=tz).timestamp())
    if end_ts is None:
        end_ts = int(datetime(year + 1, 1, 1, tzinfo=tz).timestamp())

    monthly_msg = [0] * 12
    monthly_chars = [0] * 12
    monthly_sent = [0] * 12
    monthly_received = [0] * 12
    monthly_unknown = [0] * 12
    hourly = [0] * 24
    heatmap = [[0] * 24 for _ in range(7)]
    weekday = [0] * 7
    day_counts = Counter()
    day_roles = defaultdict(lambda: {'total': 0, 'sent': 0, 'received': 0, 'unknown_sender': 0})
    by_type = Counter()
    emojis = Counter()
    private_count = Counter()
    group_count = Counter()
    contact_count = Counter()
    sender_count = Counter()
    latencies = []
    pending = {}
    last_role = {}
    self_gaps = []
    other_gaps = []
    voice = {'total': 0, 'sent': 0, 'received': 0, 'unknown_sender': 0,
             'months': [0] * 12, 'days': set()}
    files = {'total': 0, 'sent': 0, 'received': 0, 'unknown_sender': 0,
             'months': [0] * 12, 'days': set()}
    month_contact = [Counter() for _ in range(12)]
    excluded_chats = []
    unreadable_tables = 0
    empty_content_messages = 0
    first_ts = None
    last_ts = None
    word_counts = Counter()
    word_text_messages = 0
    word_texts = []
    word_excluded = {str(v).strip().lower() for v in (name_map or {}).values() if isinstance(v, str) and len(str(v).strip()) >= 2}
    word_excluded |= {str(k).strip().lower() for k in (name_map or {}) if isinstance(k, str) and len(str(k).strip()) >= 2}
    rust_word_cloud = False
    if word_cloud:
        try:
            import rust_core
            rust_word_cloud = rust_core.available()
        except Exception:
            rust_word_cloud = False
    word_engine = ('jieba-rs' if rust_word_cloud else 'jieba') if word_cloud else ''
    jieba = None
    if word_cloud and not rust_word_cloud:
        try:
            import jieba as _jieba
            try:
                _jieba.setLogLevel(60)
            except Exception:
                pass
            jieba = _jieba
        except Exception:
            word_engine = 'bigram-fallback'

    for shard_idx, conn in enumerate(conns):
        shard_self = self_ids.get(shard_idx) if self_ids is not None else self_id
        c = conn.cursor()
        try:
            c.execute("SELECT user_name FROM Name2Id WHERE is_session = 1")
            sessions = [r[0] for r in c.fetchall()]
        except Exception:
            c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'Msg_%'")
            sessions = [r[0] for r in c.fetchall()]

        for talker in sessions:
            tbl = f"Msg_{hashlib.md5(talker.encode()).hexdigest()}" if not str(talker).startswith('Msg_') else talker
            name = name_map.get(talker, talker)
            if chat_filter and str(talker) != str(chat_filter) and str(name) != str(chat_filter):
                continue
            if not _is_chat_session(talker, name):
                continue
            if visibility_state is not None and not visibility_mod.is_visible(talker, visibility_state):
                continue
            try:
                c.execute(f'SELECT COUNT(*) FROM sqlite_master WHERE name="{tbl}"')
                if not c.fetchone()[0]:
                    continue
                try:
                    c.execute(
                        f'SELECT create_time, real_sender_id, local_type, message_content FROM "{tbl}" '
                        'WHERE create_time >= ? AND create_time < ?',
                        (start_ts, end_ts))
                    rows = [(ts, sid, ltype, content) for ts, sid, ltype, content in c.fetchall()]
                except Exception:
                    c.execute(
                        f'SELECT create_time, real_sender_id, message_content FROM "{tbl}" '
                        'WHERE create_time >= ? AND create_time < ?',
                        (start_ts, end_ts))
                    rows = [(ts, sid, 0, content) for ts, sid, content in c.fetchall()]
            except Exception:
                # A table that cannot be queried is not "empty": count it so
                # callers can tell partial coverage from a complete read.
                unreadable_tables += 1
                continue

            rows.sort(key=lambda r: int(r[0] or 0))
            is_group = '@chatroom' in str(talker)
            if is_group and not chat_filter and ad_filter:
                # 自动屏蔽广告群：群名命中广告词且内容促销占比高，或内容高度促销。
                text_n = promo_n = 0
                for _ts, _sid, _ltype, _content in rows:
                    if _type_label(_ltype) != 'text':
                        continue
                    txt = decode_content(_content)
                    if not txt or '<' in txt or '>' in txt:
                        continue
                    text_n += 1
                    if _PROMO_RE.search(txt):
                        promo_n += 1
                ratio = (promo_n / text_n) if text_n else 0.0
                if text_n >= 20 and ((_AD_NAME_RE.search(str(name)) and ratio >= 0.25) or ratio >= 0.75):
                    excluded_chats.append({
                        'name': str(name), 'messages': len(rows),
                        'text_messages': text_n, 'promo_ratio': round(ratio, 3),
                        'reason': 'ad_group',
                    })
                    continue
            pending_key = (shard_idx, talker)
            for ts, sender_id, local_type, content in rows:
                text = decode_content(content)
                if not text:
                    empty_content_messages += 1
                    continue
                try:
                    ts = int(ts or 0)
                except Exception:
                    continue
                if not (start_ts <= ts < end_ts):
                    continue
                dt = datetime.fromtimestamp(ts, tz=tz)
                month_idx = dt.month - 1
                if first_ts is None or ts < first_ts:
                    first_ts = ts
                if last_ts is None or ts > last_ts:
                    last_ts = ts
                role = 'unknown'
                if shard_self is not None:
                    try:
                        role = 'self' if int(sender_id) == int(shard_self) else 'other'
                    except Exception:
                        role = 'unknown'
                is_self = role == 'self'

                monthly_msg[month_idx] += 1
                monthly_chars[month_idx] += len(text)
                if role == 'self':
                    monthly_sent[month_idx] += 1
                elif role == 'other':
                    monthly_received[month_idx] += 1
                else:
                    monthly_unknown[month_idx] += 1
                hourly[dt.hour] += 1
                weekday[dt.weekday()] += 1
                heatmap[dt.weekday()][dt.hour] += 1
                day_counts[dt.date()] += 1
                dr = day_roles[dt.date().isoformat()]
                dr['total'] += 1
                if role == 'self':
                    dr['sent'] += 1
                elif role == 'other':
                    dr['received'] += 1
                else:
                    dr['unknown_sender'] += 1

                label = _type_label(local_type)
                by_type[label] += 1
                if word_cloud and label == 'text' and '<' not in text and '>' not in text:
                    word_text_messages += 1
                    word_texts.append(text)
                if label == 'text' and '<' not in text and '>' not in text:
                    # 只从真正的文本聊天消息提取表情；appmsg/小程序里的方括号名称不算表情。
                    for emo in _emoji_tokens(text):
                        emojis[emo] += 1
                is_file = label == 'app' and '<type>6</type>' in text
                if label == 'voice':
                    voice['total'] += 1
                    if role == 'self':
                        voice['sent'] += 1
                    elif role == 'other':
                        voice['received'] += 1
                    else:
                        voice['unknown_sender'] += 1
                    voice['months'][month_idx] += 1
                    voice['days'].add(dt.date().isoformat())
                elif is_file:
                    files['total'] += 1
                    if role == 'self':
                        files['sent'] += 1
                    elif role == 'other':
                        files['received'] += 1
                    else:
                        files['unknown_sender'] += 1
                    files['months'][month_idx] += 1
                    files['days'].add(dt.date().isoformat())

                contact_count[name] += 1
                sender_count[str(sender_id)] += 1
                if is_group:
                    group_count[name] += 1
                else:
                    private_count[name] += 1
                    month_contact[month_idx][name] += 1

                if shard_self is not None:
                    # 旧 reply_latency 口径原样保留（跨天 24h 内对方→本人）
                    if is_self:
                        arrived = pending.pop(pending_key, None)
                        if arrived is not None:
                            delta = ts - arrived
                            if 0 <= delta <= 86400:
                                latencies.append(delta)
                    else:
                        pending[pending_key] = ts
                    # 新四档回复分桶：同一会话相邻换边、4 小时内
                    if role in ('self', 'other'):
                        prev = last_role.get(pending_key)
                        if prev is not None and prev[0] != role:
                            gap = ts - prev[1]
                            if 0 <= gap <= 14400:
                                if role == 'self':
                                    self_gaps.append(gap)
                                else:
                                    other_gaps.append(gap)
                        last_role[pending_key] = (role, ts)

    top_contacts = [(n, c) for n, c in contact_count.most_common(top) if not n.startswith('wxid_')]
    top_chats = [(n, c) for n, c in private_count.most_common(top) if not n.startswith('wxid_')]
    top_groups = [(n, c) for n, c in group_count.most_common(top) if not n.startswith('wxid_')]
    total_msgs = sum(monthly_msg)
    peak_day = None
    if day_counts:
        d, cnt = max(day_counts.items(), key=lambda kv: (kv[1], kv[0]))
        peak_day = {'date': d.isoformat(), 'messages': cnt}

    reply_latency = None
    if latencies:
        reply_latency = {
            'avg_seconds': round(sum(latencies) / len(latencies), 1),
            'median_seconds': round(statistics.median(latencies), 1),
            'samples': len(latencies),
        }

    start_dt = datetime.fromtimestamp(start_ts, tz=tz)
    end_dt = datetime.fromtimestamp(end_ts, tz=tz)
    calendar_days = _weekday_calendar_counts(start_dt, end_dt)
    weekday_averages = [
        round(weekday[i] / calendar_days[i], 2) if calendar_days[i] else None
        for i in range(7)
    ]
    workday_den = sum(calendar_days[:5])
    weekend_den = sum(calendar_days[5:])
    daily = [
        {'date': d, **day_roles[d]}
        for d in sorted(day_roles)
    ]
    monthly_activity = [
        {'month': f'{year:04d}-{i + 1:02d}', 'total': monthly_msg[i],
         'sent': monthly_sent[i], 'received': monthly_received[i],
         'unknown_sender': monthly_unknown[i]}
        for i in range(12)
    ]
    monthly_top_chats = [
        {'month': f'{year:04d}-{i + 1:02d}',
         'items': [{'name': n, 'count': c} for n, c in month_contact[i].most_common()
                   if not str(n).startswith('wxid_')][:3]}
        for i in range(12)
    ]
    first_message = None
    if first_ts is not None:
        dt0 = datetime.fromtimestamp(first_ts, tz=tz)
        first_message = {'ts': first_ts, 'date': dt0.strftime('%Y-%m-%d'), 'time': dt0.strftime('%H:%M')}
    last_message = None
    if last_ts is not None:
        dt1 = datetime.fromtimestamp(last_ts, tz=tz)
        last_message = {'ts': last_ts, 'date': dt1.strftime('%Y-%m-%d'), 'time': dt1.strftime('%H:%M')}
    calendar_days = max(1, (end_dt.date() - start_dt.date()).days)
    quarterly = [sum(monthly_msg[i * 3:i * 3 + 3]) for i in range(4)]
    emoji_total = sum(emojis.values())
    top5_chats = sum(c for _, c in contact_count.most_common(5))
    conversation_total = sum(contact_count.values())
    top5_emojis = sum(c for _, c in emojis.most_common(5))
    type_percent = {
        k: round(v * 100.0 / total_msgs, 2) for k, v in by_type.items()
    } if total_msgs else {}

    def _ext(row):
        return {
            'status': 'ok',
            'count': row['total'],
            'sent': row['sent'],
            'received': row['received'],
            'unknown_sender': row['unknown_sender'],
            'months': row['months'],
            'active_days': len(row['days']),
        }

    word_top = []
    word_max = 1
    if word_cloud:
        used_rust = False
        if rust_word_cloud:
            try:
                import rust_core
                result = rust_core.compute_word_cloud(
                    word_texts,
                    stopwords=_WORD_STOPWORDS,
                    noise=_WORD_NOISE,
                    excluded=word_excluded,
                    url_pattern=_URL_RE.pattern,
                    strip_chars=_WORD_STRIP,
                )
            except Exception:
                result = None
            if result:
                rows = result.get('words') or []
                word_top = [
                    (str(r.get('word')), int(r.get('count') or 0))
                    for r in rows if isinstance(r, dict) and r.get('word')
                ][:24]
                word_max = word_top[0][1] if word_top else 1
                word_engine = str(result.get('engine') or 'jieba-rs')
                used_rust = True
        if not used_rust:
            if jieba is None:
                try:
                    import jieba as _jieba
                    try:
                        _jieba.setLogLevel(60)
                    except Exception:
                        pass
                    jieba = _jieba
                    word_engine = 'jieba'
                except Exception:
                    word_engine = 'bigram-fallback'
            word_counts = _python_word_counts(word_texts, jieba, word_excluded)
            word_top = word_counts.most_common(24)
            word_max = word_top[0][1] if word_top else 1
    word_cloud_rows = [
        {'word': w, 'count': c, 'weight': round(c / max(1, word_max), 3)}
        for w, c in word_top if c >= 2 or word_max < 2
    ] if word_cloud else []
    return {
        'monthly_msg': monthly_msg,
        'monthly': monthly_msg,
        'monthly_activity': monthly_activity,
        'monthly_top_chats': monthly_top_chats,
        'first_message': first_message,
        'last_message': last_message,
        'calendar_days': calendar_days,
        'avg_per_active_day': round(total_msgs / len(day_counts), 2) if day_counts else 0,
        'avg_per_calendar_day': round(total_msgs / calendar_days, 2) if calendar_days else 0,
        'active_ratio': round(len(day_counts) / calendar_days, 4) if calendar_days else 0,
        'emoji_total': sum(emojis.values()),
        'monthly_chars': monthly_chars,
        'hourly': hourly,
        'heatmap': heatmap,
        'weekday_totals': weekday,
        'weekday_averages': weekday_averages,
        'workday_avg': round(sum(weekday[:5]) / workday_den, 2) if workday_den else None,
        'weekend_avg': round(sum(weekday[5:]) / weekend_den, 2) if weekend_den else None,
        'top_contacts': top_contacts[:top],
        'top_chats': top_chats[:top],
        'top_group_chats': top_groups[:top],
        'top_emojis': emojis.most_common(top),
        'by_type': dict(by_type),
        'type_percent': type_percent,
        'total_msgs': total_msgs,
        'total_messages': total_msgs,
        'total_chars': sum(monthly_chars),
        'contact_count': len([c for c in contact_count if not c.startswith('wxid_')]),
        'active_days': len(day_counts),
        'longest_streak_days': _longest_streak(day_counts.keys()),
        'night_owl_ratio': round(sum(hourly[:6]) / total_msgs, 4) if total_msgs else 0,
        'peak_day': peak_day,
        'peak_hour': hourly.index(max(hourly)) if total_msgs else None,
        'peak_weekday': weekday.index(max(weekday)) if total_msgs else None,
        'peak_month': (monthly_msg.index(max(monthly_msg)) + 1) if total_msgs else None,
        'sent': sum(monthly_sent),
        'received': sum(monthly_received),
        'unknown_sender': sum(monthly_unknown),
        'daily': daily,
        'quarterly': quarterly,
        'reply_latency': reply_latency,
        'reply_buckets': {
            'self': _reply_bucket(self_gaps),
            'other': _reply_bucket(other_gaps),
        },
        'concentration': {
            'top5_chats': top5_chats,
            'top5_chats_share': round(top5_chats / conversation_total, 4) if conversation_total else None,
            'top5_emojis': top5_emojis,
            'top5_emojis_share': round(top5_emojis / emoji_total, 4) if emoji_total else None,
        },
        'extensions': {
            'voice': _ext(voice),
            'files': _ext(files),
        },
        'word_cloud': word_cloud_rows,
        'word_cloud_scope': (
            f'自动抽取 {year} 年 {word_text_messages} 条文本消息，{word_engine} 分词；'
            '已过滤停用词与联系人名；仅本地词频统计，未调用云端模型'
            if word_cloud else '本次未生成词云（--no-word-cloud）'
        ),
        'word_cloud_engine': word_engine,
        'excluded_chats': excluded_chats,
        'skipped_shards': [],
        'unreadable_tables': unreadable_tables,
        'empty_content_messages': empty_content_messages,
    }

def collect_chat_stats(conn, year, name_map, self_id=None):
    """单连接兼容入口（旧调用方/测试）。"""
    return collect_chat_stats_multi([conn], year, name_map, self_id)


def collect_article_stats(year, start_ts=None, end_ts=None, tz=TZ):
    """Collect article stats from biz-daily output (optionally within [start_ts, end_ts))."""
    if start_ts is None:
        start_ts = int(datetime(year, 1, 1, tzinfo=tz).timestamp())
    if end_ts is None:
        end_ts = int(datetime(year + 1, 1, 1, tzinfo=tz).timestamp())
    biz_dir = Path(OUTPUT_ROOT) / 'biz-daily'
    monthly_topic = [defaultdict(int) for _ in range(12)]
    monthly_count = [0] * 12
    total_articles = 0
    all_sources = Counter()
    all_tags = Counter()

    if not biz_dir.is_dir():
        return {
            'monthly_count': monthly_count, 'monthly_topic': {}, 'topic_totals': {},
            'total_articles': 0, 'top_sources': [], 'top_tags': [], 'active_months': 0,
        }

    def _in_range(date_str):
        try:
            d = datetime.strptime(date_str, '%Y-%m-%d')
        except Exception:
            return False
        date_ts = int(d.replace(tzinfo=tz).timestamp())
        return start_ts <= date_ts < end_ts

    # 元数据缓存：只存 frontmatter 的 source/tags（不存正文）；未选中的年份目录不读也不 stat。
    try:
        entries = article_meta_cache.collect_article_metadata(biz_dir, date_filter=_in_range)
    except Exception:
        entries = []
    for item in entries:
        try:
            month_idx = datetime.strptime(item['date'], '%Y-%m-%d').month - 1
        except Exception:
            continue
        total_articles += 1
        monthly_count[month_idx] += 1
        monthly_topic[month_idx][item['topic']] += 1
        source = item.get('source')
        if source:
            all_sources[source] += 1
        tags = item.get('tags')
        if tags:
            for tag in tags:
                all_tags[tag] += 1

    # Aggregate topic totals across months
    topic_totals = defaultdict(int)
    for mt in monthly_topic:
        for t, c in mt.items():
            topic_totals[t] += c

    # Monthly topic data for stacked chart
    topics_set = sorted(topic_totals.keys())
    monthly_topic_data = {t: [monthly_topic[i].get(t, 0) for i in range(12)] for t in topics_set}

    return {
        'monthly_count': monthly_count,
        'monthly_topic': monthly_topic_data,
        'topic_totals': dict(topic_totals),
        'total_articles': total_articles,
        'top_sources': all_sources.most_common(8),
        'top_tags': all_tags.most_common(15),
        'active_months': sum(1 for c in monthly_count if c > 0),
    }


def collect_payments(conn, year, start_ts=None, end_ts=None, tz=TZ):
    """Collect payment stats from messages (optionally within [start_ts, end_ts))."""
    if start_ts is None:
        start_ts = int(datetime(year, 1, 1, tzinfo=tz).timestamp())
    if end_ts is None:
        end_ts = int(datetime(year + 1, 1, 1, tzinfo=tz).timestamp())
    monthly_income = [0] * 12
    monthly_expense = [0] * 12
    total_count = 0

    c = conn.cursor()
    # Use chatroom "微信支付" or filter by content pattern
    try:
        c.execute("SELECT user_name FROM Name2Id WHERE is_session = 1")
        sessions = [r[0] for r in c.fetchall()]
    except:
        return None

    pay_talkers = []
    for t in sessions:
        if 'pay' in t.lower() or '支付' in t.lower() or 'weixin' in t.lower() or 'gh_22fbb5a5c21c' in t:
            pay_talkers.append(t)

    for talker in pay_talkers[:5]:
        tbl = f"Msg_{hashlib.md5(talker.encode()).hexdigest()}"
        try:
            c.execute(f'SELECT COUNT(*) FROM sqlite_master WHERE name="{tbl}"')
            if c.fetchone()[0] == 0:
                continue
            c.execute(f'''
                SELECT create_time, message_content
                FROM "{tbl}"
                WHERE create_time >= ? AND create_time < ?
            ''', (start_ts, end_ts))

            for ts, content in c.fetchall():
                if not isinstance(content, str):
                    continue
                dt = datetime.fromtimestamp(ts, tz=tz)
                if not (start_ts <= ts < end_ts):
                    continue

                total_count += 1
                # Extract amount
                import re
                amounts = re.findall(r'[¥￥](\d+\.?\d*)', content)
                for amt in amounts:
                    val = float(amt)
                    month_idx = dt.month - 1
                    if '收入' in content or '入账' in content or '收款' in content:
                        monthly_income[month_idx] += val
                    else:
                        monthly_expense[month_idx] += val
        except:
            pass

    if total_count == 0:
        return None

    return {
        'monthly_income': [round(x, 2) for x in monthly_income],
        'monthly_expense': [round(x, 2) for x in monthly_expense],
        'total_count': total_count,
    }


# ====== AI Summary ======

def generate_ai_summary(stats: dict, api_key: str) -> str:
    """Generate personalized year summary with AI."""
    if not api_key:
        return ''

    prompt = f"""你是一个年度报告生成助手。基于以下数据，为用户的 {stats['year']} 年生成一段 200-300 字的个人年度总结。

数据：
- 聊天消息总数：{stats.get('total_msgs', 0):,}
- 最常联系的人：{', '.join(f'{n}({c}条)' for n, c in stats.get('top_contacts', [])[:5])}
- 公众号文章阅读：{stats.get('total_articles', 0)} 篇
- 文章主题分布：{json.dumps(stats.get('topic_totals', {}), ensure_ascii=False)}
- 最爱公众号：{', '.join(f'{n}' for n, _ in stats.get('top_sources', [])[:5])}
- 活跃时段：{
    f'{stats.get("hourly", [0]*24).index(max(stats.get("hourly", [0]*24)))}点最活跃' if stats.get('hourly') else '无数据'
    }
- 活跃月份：{stats.get('active_months', 0)} 个月有公众号阅读

请用温暖、鼓励的中文写出总结（不要序号或列表，一个连贯的段落），突出你的数字生活亮点。"""

    try:
        return call_deepseek(prompt, api_key, max_tokens=500, timeout=60)
    except:
        return ''


# ====== HTML Generation ======

MONTH_LABELS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']

TOPIC_COLORS = {
    'AI': '#8b5cf6',
    '学术': '#3b82f6',
    '新闻': '#f59e0b',
    '文学': '#ec4899',
    '投资': '#10b981',
}

PALETTE = [
    '#818cf8', '#c084fc', '#f472b6', '#34d399', '#fbbf24',
    '#60a5fa', '#f87171', '#a78bfa', '#4ade80', '#fb923c',
    '#38bdf8', '#e879f9', '#22d3ee', '#facc15', '#ff6b6b',
    '#45b7d1', '#f8a5c2', '#7bed9f', '#70a1ff', '#eccc68',
]


def color_for(index: int) -> str:
    return PALETTE[index % len(PALETTE)]


def generate_html(year: int, stats: dict, ai_summary: str, share_mode: bool = False,
                  *, show_names: bool = True, tz=TZ) -> str:
    """生成离线 HTML（无外部资源；图表为内联 Canvas JS）。"""
    import html as _html

    def esc(value):
        return _html.escape(str(value), quote=True)

    def display(name, index, kind='联系人'):
        if show_names:
            return str(name)
        return f'{kind} {index + 1:02d}'

    monthly_msg = stats.get('monthly_msg') or stats.get('monthly') or [0] * 12
    monthly_count = stats.get('monthly_count') or [0] * 12
    display_months = MONTH_LABELS
    display_msg = list(monthly_msg)[:12]
    display_article_count = list(monthly_count)[:12]
    topic_datasets = stats.get('monthly_topic') or {}
    topic_totals = stats.get('topic_totals') or {}
    hourly = stats.get('hourly') or [0] * 24
    payments = stats.get('payments')
    top_sources = stats.get('top_sources') or []
    top_tags = stats.get('top_tags') or []
    top_contacts = stats.get('top_contacts') or []
    top_chats = stats.get('top_chats') or []
    top_groups = stats.get('top_group_chats') or []
    hot_emojis = stats.get('top_emojis') or []
    skipped = stats.get('skipped_shards') or []
    integrity = stats.get('integrity') or {}

    integrity_html = ''
    if integrity and not integrity.get('ok', True):
        failed = [c.get('name') for c in integrity.get('checks', []) if not c.get('ok')]
        integrity_html += f'<div class="notice warn">⚠ 数据完整性校验未通过：{esc("、".join(failed) or "未知项")}；报告中的合计可能不可靠。</div>'
    if skipped:
        integrity_html += f'<div class="notice warn">⚠ 有 {len(skipped)} 个消息分片未读取，本报告只覆盖可读消息。</div>'
    unreadable = int(stats.get('unreadable_tables') or 0)
    if unreadable:
        integrity_html += f'<div class="notice warn">⚠ 有 {unreadable} 个会话表查询失败，未计入统计。</div>'
    empty_content = int(stats.get('empty_content_messages') or 0)
    if empty_content:
        integrity_html += f'<div class="notice warn">⚠ 有 {empty_content} 条消息内容为空或无法解码，未计入统计。</div>'
    excluded = stats.get('excluded_chats') or []
    if excluded:
        excluded_msgs = sum(int(x.get('messages') or 0) for x in excluded)
        integrity_html += f'<div class="notice">已自动过滤 {len(excluded)} 个广告群（{excluded_msgs:,} 条消息）；不计入消息合计、词云、表情与榜单。</div>'
    if not show_names:
        integrity_html += '<div class="notice">隐私模式：姓名已隐藏；用于统计的原始数据不在本报告 HTML 中。</div>'
    else:
        integrity_html += '<div class="notice">本报告含真实联系人/公众号名称，分享前请自行脱敏。</div>'

    # Hero
    hero = f'''
<div class="hero">
  <div class="year-badge">{year}</div>
  <div class="subtitle">我的数字生活年度报告</div>
  <div class="stats-row">
    <div class="stat-item"><div class="num">{stats.get('total_msgs', 0):,}</div><div class="label">条消息</div></div>
    <div class="stat-item"><div class="num">{stats.get('total_articles', 0):,}</div><div class="label">篇文章</div></div>
    <div class="stat-item"><div class="num">{stats.get('contact_count', 0)}</div><div class="label">位联系人</div></div>
  </div>
  <div class="hero-meta">
    <span>发出 {stats.get('sent', 0):,}</span><span>收到 {stats.get('received', 0):,}</span>
    <span>发送方不明 {stats.get('unknown_sender', 0):,}</span>
    <span>活跃 {stats.get('active_days', 0)} 天</span><span>最长连续 {stats.get('longest_streak_days', 0)} 天</span>
    <span>夜猫比例 {round((stats.get('night_owl_ratio') or 0) * 100, 1)}%</span>
  </div>
</div>
{integrity_html}
'''

    ai_text = ai_summary or stats.get('editorial_summary') or ''
    ai_html = f'''<div class="section highlight"><h2>🤖 年度总结</h2><p class="ai-summary">{esc(ai_text)}</p></div>''' if ai_text else ''

    # Weekday / reply / type / concentration summaries
    weekday_totals = stats.get('weekday_totals') or []
    weekday_avgs = stats.get('weekday_averages') or []
    weekday_names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    wd_rows = []
    max_avg = max([v for v in weekday_avgs if isinstance(v, (int, float))] or [0])
    for i in range(7):
        avg = weekday_avgs[i] if i < len(weekday_avgs) else None
        pct = int((avg / max_avg) * 100) if max_avg and isinstance(avg, (int, float)) else 0
        wd_rows.append(f'<div class="rowbar"><span class="rowlabel">{weekday_names[i]}</span><span class="track"><span class="fill" style="width:{pct}%"></span></span><span class="rowval">{avg if avg is not None else "—"} /天</span></div>')
    reply = stats.get('reply_buckets') or {}
    def bucket_rows(side, label):
        b = reply.get(side) or {}
        total = b.get('samples') or 0
        rows = []
        for key, name in [('under_1m', '1 分钟内'), ('m1_to_5', '1–5 分钟'), ('m5_to_30', '5–30 分钟'), ('m30_to_4h', '30 分钟–4 小时')]:
            n = b.get(key) or 0
            pct = int(n * 100 / total) if total else 0
            rows.append(f'<div class="rowbar"><span class="rowlabel">{name}</span><span class="track"><span class="fill" style="width:{pct}%"></span></span><span class="rowval">{n}</span></div>')
        return f'<div class="subblock"><h4>{label}（样本 {total}）</h4>{"".join(rows)}</div>'
    reply_html = bucket_rows('self', '我发起/回复') + bucket_rows('other', '对方回复')

    type_percent = stats.get('type_percent') or {}
    type_total = sum((stats.get('by_type') or {}).values()) or 0
    type_rows = []
    for t, c in sorted((stats.get('by_type') or {}).items(), key=lambda kv: -kv[1])[:10]:
        pct = type_percent.get(t)
        if pct is None and type_total:
            pct = round(c * 100.0 / type_total, 1)
        pct = pct or 0
        type_rows.append(f'<div class="rowbar"><span class="rowlabel">{esc(t)}</span><span class="track"><span class="fill" style="width:{min(100, int(pct))}%"></span></span><span class="rowval">{c:,} · {pct}%</span></div>')

    conc = stats.get('concentration') or {}
    conc_html = ''
    if conc:
        conc_html = (
            f'<div class="mini-grid">'
            f'<div class="mini-card"><b>{esc(round((conc.get("top5_chats_share") or 0) * 100, 1))}%</b><span>前 5 个会话消息占比</span></div>'
            f'<div class="mini-card"><b>{esc(round((conc.get("top5_emojis_share") or 0) * 100, 1))}%</b><span>前 5 个表情占比</span></div>'
            f'<div class="mini-card"><b>{stats.get("total_chars", 0):,}</b><span>文字字符数</span></div>'
            f'</div>'
        )

    ext = stats.get('extensions') or {}
    def ext_card(key, title, unit):
        row = ext.get(key) or {}
        status = row.get('status') or 'not_collected'
        if status in ('ok', 'partial'):
            val = row.get('count', 0)
            extra = f'发出 {row.get("sent", 0)} · 收到 {row.get("received", 0)} · {row.get("active_days", 0)} 天有记录'
            if key == 'favorites':
                extra = f'{row.get("active_days", 0)} 天有更新 · 按更新时间口径'
            if key == 'sns':
                extra = f'{row.get("active_days", 0)} 天有动态 · 文字 {row.get("with_text", 0)} / 媒体 {row.get("with_media", 0)} / 链接 {row.get("with_link", 0)}'
            note = '部分记录' if status == 'partial' else ''
            return f'<div class="ext-card"><b>{val:,}</b><span>{esc(title)}（{esc(unit)}）</span><small>{esc(extra)}{" · " + note if note else ""}</small></div>'
        reason = row.get('reason')
        msg = {'not_requested': '本次未选择', 'not_configured': '未配置', 'self_user_required': '尚未确认本人账号'}.get(reason, '数据暂不可用')
        return f'<div class="ext-card muted"><b>—</b><span>{esc(title)}</span><small>{esc(msg)}</small></div>'
    ext_html = ''
    if ext:
        ext_html = (
            '<div class="section"><h2>🎧 更多年度维度</h2><div class="ext-grid">'
            + ext_card('voice', '语音往来', '条') + ext_card('files', '文件往来', '条')
            + ext_card('favorites', '收藏夹', '条更新') + ext_card('sns', '朋友圈', '条动态')
            + '</div></div>'
        )

    word_cloud = stats.get('word_cloud') or []
    word_html = ''
    if word_cloud:
        words = ''.join(
            f'<span class="tag-item" title="{esc(w.get("note", ""))}">{esc(w.get("word"))} · {esc(w.get("count"))}</span>'
            for w in word_cloud if isinstance(w, dict) and w.get('word')
        )
        scope = stats.get('word_cloud_scope') or ''
        word_html = f'<div class="section"><h2>☁️ 词云</h2><div class="tag-cloud">{words}</div><p class="muted-note">{esc(scope)}</p></div>'

    highlights = stats.get('highlights') or []
    topics = stats.get('topics') or []
    extra_notes = ''
    if highlights or topics:
        bits = []
        if highlights:
            bits.append('<h4>年度亮点</h4><ul>' + ''.join(f'<li>{esc(h)}</li>' for h in highlights) + '</ul>')
        if topics:
            bits.append('<h4>年度主题</h4><ul>' + ''.join(
                f'<li>{esc(t.get("topic") if isinstance(t, dict) else t)}'
                + (f' · {esc(t.get("count"))}' if isinstance(t, dict) and t.get('count') is not None else '')
                + (f'：{esc(t.get("note"))}' if isinstance(t, dict) and t.get('note') else '') + '</li>'
                for t in topics) + '</ul>')
        extra_notes = '<div class="section"><h2>✨ 年度注记</h2>' + ''.join(bits) + '</div>'

    # Contacts / sources / tags
    contact_html = ''.join(
        f'<span class="contact-chip" style="background:{color_for(i)}20;color:{color_for(i)}">{esc(display(n, i, "联系人"))} · {c}条</span>'
        for i, (n, c) in enumerate(top_contacts[:10])
    )
    chats_html = ''.join(
        f'<span class="contact-chip" style="background:{color_for(i)}20;color:{color_for(i)}">{esc(display(n, i, "私聊"))} · {c}条</span>'
        for i, (n, c) in enumerate(top_chats[:10])
    )
    groups_html = ''.join(
        f'<span class="contact-chip" style="background:{color_for(i)}20;color:{color_for(i)}">{esc(display(n, i, "群聊"))} · {c}条</span>'
        for i, (n, c) in enumerate(top_groups[:10])
    )
    source_html = ''.join(
        f'<div class="source-item" style="border-color:{color_for(i)}40"><span class="cnt" style="color:{color_for(i)}">{c}</span><span style="color:#94a3b8">{esc(display(n, i, "公众号"))}</span></div>'
        for i, (n, c) in enumerate(top_sources[:8])
    )
    tag_html = ''.join(f'<span class="tag-item">{esc(t[0])} · {t[1]}</span>' for t in top_tags[:15])

    payment_html = ''
    if payments:
        payment_html = '<div class="section"><h2>💰 财务概览</h2><div class="chart-box"><canvas id="paymentChart" height="260"></canvas></div></div>'

    data = {
        'months': display_months,
        'monthly': display_msg,
        'articleCount': display_article_count,
        'topicDatasets': topic_datasets,
        'topicColors': {k: TOPIC_COLORS.get(k, PALETTE[i % len(PALETTE)]) for i, k in enumerate(topic_totals.keys())},
        'topicTotals': topic_totals,
        'hourly': hourly,
        'payments': payments,
    }

    css = r'''
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", "PingFang SC", sans-serif; background: #0a0a1a; color: #e2e8f0; min-height: 100vh; line-height: 1.6; }
.container { max-width: 800px; margin: 0 auto; padding: 40px 20px; }
.hero { text-align: center; padding: 60px 20px 40px; position: relative; }
.hero .year-badge { font-size: 96px; font-weight: 900; background: linear-gradient(135deg, #818cf8, #c084fc, #f472b6); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; line-height: 1; }
.hero .subtitle { font-size: 20px; color: #64748b; margin-top: 12px; font-weight: 300; letter-spacing: 4px; }
.hero .stats-row { display: flex; justify-content: center; gap: 40px; margin-top: 30px; flex-wrap: wrap; }
.stat-item { text-align: center; }
.stat-item .num { font-size: 36px; font-weight: 800; background: linear-gradient(135deg, #e2e8f0, #94a3b8); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; }
.stat-item .label { font-size: 13px; color: #475569; margin-top: 4px; }
.hero-meta { display: flex; justify-content: center; gap: 14px; flex-wrap: wrap; margin-top: 22px; color: #94a3b8; font-size: 13px; }
.hero-meta span { padding: 4px 10px; border: 1px solid #1e1e4a; border-radius: 999px; background: #111133; }
.notice { margin: 0 0 14px; padding: 10px 14px; border-radius: 10px; background: #111133; border: 1px solid #1e1e4a; color: #94a3b8; font-size: 13px; }
.notice.warn { background: #2a1d12; border-color: #6b4a20; color: #fbbf24; }
.section { background: #111133; border: 1px solid #1e1e4a; border-radius: 20px; padding: 32px 28px; margin-bottom: 24px; }
.section.highlight { background: linear-gradient(135deg, #1a1040, #0d1b3e); border-color: #2d2d6e; }
.section h2 { font-size: 20px; font-weight: 700; margin-bottom: 20px; display: flex; align-items: center; gap: 8px; }
.section h4 { font-size: 14px; color: #94a3b8; margin: 12px 0 8px; }
.chart-box { max-width: 100%; margin: 0 auto; }
.chart-box canvas { width: 100%; height: 260px; display: block; }
.chart-box canvas[height="300"] { height: 300px; }
.ai-summary { font-size: 16px; line-height: 2; color: #cbd5e1; white-space: pre-wrap; }
.contact-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.contact-chip { padding: 6px 14px; border-radius: 20px; font-size: 13px; font-weight: 500; }
.tag-cloud { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.tag-item { padding: 4px 10px; border-radius: 8px; font-size: 12px; background: #1e1e4a; color: #94a3b8; }
.source-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; margin-top: 8px; }
.source-item { padding: 8px 12px; border-radius: 10px; background: #1a1a40; font-size: 12px; text-align: center; border: 2px solid #334155; }
.source-item .cnt { font-size: 18px; font-weight: 700; display: block; }
.footer { text-align: center; padding: 40px 20px; color: #334155; font-size: 13px; }
.rowbar { display: grid; grid-template-columns: 86px 1fr 110px; align-items: center; gap: 10px; margin: 7px 0; font-size: 12px; color: #94a3b8; }
.rowlabel { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.track { height: 8px; background: #1e1e4a; border-radius: 999px; overflow: hidden; }
.fill { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, #818cf8, #c084fc); }
.rowval { text-align: right; font-variant-numeric: tabular-nums; }
.subblock + .subblock { margin-top: 14px; }
.mini-grid, .ext-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.mini-card, .ext-card { background: #0d0d2b; border: 1px solid #1e1e4a; border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 4px; }
.mini-card b, .ext-card b { font-size: 24px; color: #e2e8f0; }
.mini-card span, .ext-card span { font-size: 12px; color: #94a3b8; }
.ext-card small { font-size: 11px; color: #64748b; line-height: 1.5; }
.ext-card.muted { opacity: .65; }
.muted-note { color: #64748b; font-size: 12px; margin-top: 8px; }
.share-mode .container { max-width: 500px; }
.share-mode .hero .year-badge { font-size: 72px; }
.share-mode .section { padding: 24px 20px; }
@media (max-width: 600px) { .container { padding: 20px 14px; } .hero .year-badge { font-size: 72px; } .hero .stats-row { gap: 20px; } .stat-item .num { font-size: 28px; } .section { padding: 24px 18px; } .rowbar { grid-template-columns: 78px 1fr 86px; } }
'''

    js = r'''
(function () {
  const D = __DATA__;
  const C = ['#818cf8','#c084fc','#f472b6','#34d399','#fbbf24','#60a5fa','#f87171','#a78bfa','#4ade80','#fb923c','#38bdf8','#facc15'];
  const INK = '#94a3b8', GRID = '#1e1e4a', MUTED = '#64748b';
  function canvas(id, height) {
    const el = document.getElementById(id);
    if (!el) return null;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(280, el.clientWidth || 680);
    const h = height || 260;
    el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
    el.style.width = '100%'; el.style.height = h + 'px';
    const ctx = el.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }
  function axes(ctx, w, h, max, labels, step) {
    const L = 44, R = 12, T = 14, B = 28;
    const ph = h - T - B, pw = w - L - R;
    ctx.strokeStyle = GRID; ctx.fillStyle = MUTED; ctx.font = '11px -apple-system, sans-serif'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = T + ph - (ph * i / 4);
      ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + pw, y); ctx.stroke();
      ctx.fillText(Math.round(max * i / 4).toLocaleString(), 4, y + 4);
    }
    const every = Math.max(1, Math.ceil(labels.length / (step || 12)));
    labels.forEach((label, i) => {
      if (i % every !== 0 && i !== labels.length - 1) return;
      const x = L + (labels.length === 1 ? pw / 2 : pw * i / (labels.length - 1));
      ctx.fillText(String(label), Math.max(L, x - 12), h - 8);
    });
    return { L, R, T, B, ph, pw };
  }
  function bar(id, labels, values) {
    const c = canvas(id); if (!c) return;
    const { ctx, w, h } = c; const max = Math.max(1, ...values.map(v => Number(v) || 0));
    const a = axes(ctx, w, h, max, labels, 12);
    const bw = a.pw / Math.max(1, values.length) * 0.62;
    values.forEach((v, i) => {
      const x = a.L + a.pw * (i + 0.5) / values.length - bw / 2;
      const bh = a.ph * (Number(v) || 0) / max;
      const y = a.T + a.ph - bh;
      ctx.fillStyle = C[i % C.length];
      const r = Math.min(5, bw / 2);
      ctx.beginPath(); ctx.roundRect(x, y, bw, bh, [r, r, 0, 0]); ctx.fill();
    });
  }
  function stacked(id, labels, datasets) {
    const c = canvas(id); if (!c) return;
    const { ctx, w, h } = c;
    const names = Object.keys(datasets || {});
    const totals = labels.map((_, i) => names.reduce((s, n) => s + (Number(datasets[n][i]) || 0), 0));
    const max = Math.max(1, ...totals);
    const a = axes(ctx, w, h, max, labels, 12);
    const bw = a.pw / Math.max(1, labels.length) * 0.62;
    labels.forEach((_, i) => {
      let y = a.T + a.ph;
      const x = a.L + a.pw * (i + 0.5) / labels.length - bw / 2;
      names.forEach((n, j) => {
        const v = Number(datasets[n][i]) || 0;
        if (!v) return;
        const bh = a.ph * v / max;
        y -= bh;
        ctx.fillStyle = C[j % C.length] + 'c0';
        ctx.beginPath(); ctx.roundRect(x, y, bw, bh, [2, 2, 0, 0]); ctx.fill();
      });
    });
  }
  function line(id, labels, values) {
    const c = canvas(id); if (!c) return;
    const { ctx, w, h } = c; const max = Math.max(1, ...values.map(v => Number(v) || 0));
    const a = axes(ctx, w, h, max, labels, 8);
    const pts = values.map((v, i) => [a.L + a.pw * i / Math.max(1, values.length - 1), a.T + a.ph - a.ph * (Number(v) || 0) / max]);
    ctx.beginPath(); ctx.moveTo(pts[0][0], a.T + a.ph);
    pts.forEach(p => ctx.lineTo(p[0], p[1]));
    ctx.lineTo(pts[pts.length - 1][0], a.T + a.ph); ctx.closePath();
    ctx.fillStyle = 'rgba(129,140,248,.18)'; ctx.fill();
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    ctx.strokeStyle = '#818cf8'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#818cf8'; pts.forEach(p => { ctx.beginPath(); ctx.arc(p[0], p[1], 2.5, 0, Math.PI * 2); ctx.fill(); });
  }
  function doughnut(id, totals, colors) {
    const c = canvas(id); if (!c) return;
    const { ctx, w, h } = c;
    const entries = Object.entries(totals || {}).filter(([, v]) => Number(v) > 0);
    const total = entries.reduce((s, [, v]) => s + Number(v), 0);
    if (!total) return;
    const cx = w * 0.32, cy = h / 2, r = Math.min(w * 0.22, h * 0.36), inner = r * 0.58;
    let angle = -Math.PI / 2;
    entries.forEach(([k, v], i) => {
      const slice = Number(v) / total * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, angle, angle + slice); ctx.closePath();
      ctx.fillStyle = (colors[k] || C[i % C.length]) + 'c0'; ctx.fill();
      angle += slice;
    });
    ctx.globalCompositeOperation = 'destination-out'; ctx.beginPath(); ctx.arc(cx, cy, inner, 0, Math.PI * 2); ctx.fill(); ctx.globalCompositeOperation = 'source-over';
    ctx.font = '12px -apple-system, sans-serif'; ctx.fillStyle = INK;
    entries.forEach(([k, v], i) => {
      const y = 26 + i * 24;
      ctx.fillStyle = colors[k] || C[i % C.length]; ctx.fillRect(w * 0.60, y - 9, 10, 10);
      ctx.fillStyle = INK; ctx.fillText(String(k) + '  ' + Number(v).toLocaleString() + ' 篇', w * 0.60 + 18, y);
    });
  }
  function grouped(id, labels, a, b) {
    const c = canvas(id); if (!c) return;
    const { ctx, w, h } = c;
    const max = Math.max(1, ...a, ...b);
    const ax = axes(ctx, w, h, max, labels, 12);
    const gw = ax.pw / Math.max(1, labels.length) * 0.72, bw = gw / 2;
    labels.forEach((_, i) => {
      const x = ax.L + ax.pw * (i + 0.5) / labels.length - gw / 2;
      [[a, '#f87171'], [b, '#34d399']].forEach(([vals, col], j) => {
        const bh = ax.ph * (Number(vals[i]) || 0) / max;
        ctx.fillStyle = col + '90'; ctx.beginPath();
        ctx.roundRect(x + j * bw, ax.T + ax.ph - bh, bw * 0.9, bh, [3, 3, 0, 0]); ctx.fill();
      });
    });
  }
  function render() {
    bar('msgChart', D.months, D.monthly);
    if (Object.keys(D.topicDatasets || {}).length) stacked('articleChart', D.months, D.topicDatasets);
    else bar('articleChart', D.months, D.articleCount);
    doughnut('topicChart', D.topicTotals, D.topicColors);
    line('hourlyChart', Array.from({ length: 24 }, (_, i) => i + '时'), D.hourly);
    if (D.payments) grouped('paymentChart', D.months, D.payments.monthly_expense, D.payments.monthly_income);
  }
  render();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => render());
    document.querySelectorAll('.chart-box').forEach(el => ro.observe(el));
  }
})();
'''.replace('__DATA__', json.dumps(data, ensure_ascii=False).replace('<', '\\u003c'))

    html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{year} 年度数字生活报告</title>
<style>{css}</style>
<style>{_extra_css()}</style>
</head>
<body>
<div class="container {'share-mode' if share_mode else ''}">
{hero}
{ai_html}
<div class="section"><h2>💬 每月消息量</h2><div class="chart-box"><canvas id="msgChart" height="260"></canvas></div></div>
<div class="section"><h2>📚 文章阅读趋势</h2><div class="chart-box"><canvas id="articleChart" height="260"></canvas></div></div>
<div class="section"><h2>🎯 主题分布</h2><div class="chart-box"><canvas id="topicChart" height="300"></canvas></div></div>
<div class="section"><h2>⏰ 活跃时段</h2><div class="chart-box"><canvas id="hourlyChart" height="260"></canvas></div></div>
<div class="section"><h2>🗓️ 一周节奏</h2><div class="subblock">{''.join(wd_rows)}</div>{conc_html}</div>
<div class="section"><h2>⏱️ 回复分布</h2>{reply_html}</div>
<div class="section"><h2>🧩 消息类型</h2>{''.join(type_rows)}</div>
<div class="section"><h2>👥 最常联系的人</h2><div class="contact-list">{contact_html}</div></div>
<div class="section"><h2>💬 常聊私聊 / 群聊</h2><div class="contact-list">{chats_html}</div><div class="contact-list" style="margin-top:12px">{groups_html}</div></div>
<div class="section"><h2>📰 最爱公众号</h2><div class="source-list">{source_html}</div></div>
<div class="section"><h2>🏷️ 热门标签</h2><div class="tag-cloud">{tag_html}</div></div>
{ext_html}
{word_html}
{extra_notes}
{payment_html}
<div class="footer">由 weflow-cli 生成 · {datetime.now(tz).strftime('%Y-%m-%d %H:%M')}</div>
</div>
<script>{js}</script>
</body>
</html>'''
    return html


def _extra_css():
    # 旧模板使用 `.chart-box canvas { max-height: 300px; }` 等规则；保留空函数便于主题兼容扩展
    return ''



# ====== Main ======

RICH_LAYOUT = Path(__file__).resolve().parent / 'data' / 'annual_report_rich.html'
# Keep the existing CSS-only names separate from the interactive editions.
_RICH_PRESETS = {
    'rich-letter': 'warm-editorial',
    'rich-press': 'swiss-mono',
    'rich-orbit': 'linear-bento',
    'rich-atlas': 'precision-data',
    'rich-ink': 'song-block',
    'rich-pop': 'tanaka',
}
_REPORT_THEMES = list(_RICH_PRESETS.values())


def parse_tz(value):
    """解析 +08:00 / -05:30 / Z；非法抛 ValueError。"""
    if not value:
        return TZ
    text = str(value).strip()
    if text in ('Z', 'z', 'UTC'):
        return timezone.utc
    m = re.fullmatch(r'([+-])(\d{1,2}):?(\d{2})', text)
    if not m:
        raise ValueError('时区格式应为 +08:00 / -05:30 / Z')
    sign, hours, minutes = m.group(1), int(m.group(2)), int(m.group(3))
    if hours > 23 or minutes > 59:
        raise ValueError('时区偏移超出范围')
    delta = timedelta(hours=hours, minutes=minutes)
    return timezone(delta if sign == '+' else -delta)


def parse_day(value, tz, end=False):
    """YYYY-MM-DD → Unix 秒；end=True 时取当天结束（次日 00:00，不含）。"""
    try:
        day = datetime.strptime(str(value), '%Y-%m-%d').replace(tzinfo=tz)
    except ValueError:
        raise ValueError('日期格式应为 YYYY-MM-DD')
    if end:
        day += timedelta(days=1)
    return int(day.timestamp())


def _collect_favorites_extension(config, start_ts, end_ts, tz=TZ):
    """收藏摘要：只统计更新时间为本报告范围内的条目（不称为当年新增）。"""
    fav_db = config.get('favDbPath') or ''
    if not fav_db:
        return {'status': 'unavailable', 'reason': 'not_configured'}
    try:
        import nt_decrypt as nd
        got = nd.get_favorites(fav_db, decrypt_lock(config.get('favKey') or ''), limit=5000)
        if isinstance(got, dict) and got.get('error'):
            return {'status': 'unavailable', 'reason': 'read_failed'}
        items = got.get('favorites') if isinstance(got, dict) else got
        items = list(items or [])
        months = [0] * 12
        types = Counter()
        days = set()
        count = 0
        for item in items:
            try:
                stamp = int(item.get('update_time') or 0)
            except Exception:
                continue
            if not (start_ts <= stamp < end_ts):
                continue
            count += 1
            dt = datetime.fromtimestamp(stamp, tz=tz)
            months[dt.month - 1] += 1
            days.add(dt.date().isoformat())
            types[str(item.get('type_name') or item.get('type') or 'other')] += 1
        status = 'partial' if len(items) >= 5000 else 'ok'
        return {
            'status': status,
            'count': count,
            'months': months,
            'active_days': len(days),
            'by_type': dict(types),
            'scope': 'update_time',
            'truncated': len(items) >= 5000,
        }
    except Exception:
        return {'status': 'unavailable', 'reason': 'read_failed'}


def _collect_sns_extension(config, start_ts, end_ts, tz=TZ):
    """朋友圈摘要：使用配置的 snsDbPath/snsKey/snsSalt 读本机缓存时间线。

    SnsTimeLine 含好友与本人已缓存的动态；本人动态按 wxid/去后缀的 wxid 统计，
    不把“本人 0 条”当成读取失败。只返回计数，不返回作者名或动态正文。
    """
    db = str(config.get('snsDbPath') or '')
    key_enc = config.get('snsKey') or ''
    salt = str(config.get('snsSalt') or '')
    if not db or not key_enc or not salt:
        return {'status': 'unavailable', 'reason': 'not_configured'}
    if not os.path.exists(db):
        return {'status': 'unavailable', 'reason': 'no_sns_db'}
    try:
        import nt_decrypt as nd
        key = decrypt_lock(key_enc)
        conn, cur = nd.connect_nt_db(db, key, salt)
        try:
            result = nd.get_sns_timeline(
                cur, limit=10000, offset=0, start_time=start_ts,
                end_time=max(start_ts, end_ts - 1))
        finally:
            try:
                conn.close()
            except Exception:
                pass
        if not result.get('success'):
            return {'status': 'unavailable', 'reason': 'read_failed'}
        posts = result.get('timeline') or []
        candidates = {str(x) for x in _self_candidates(config.get('wxid') or '') if x}
        months = [0] * 12
        days = set()
        authors = set()
        with_text = with_media = with_link = own_count = 0
        count = 0
        for p in posts:
            try:
                ct = int(p.get('create_time') or 0)
            except Exception:
                continue
            if not (start_ts <= ct < end_ts):
                continue
            count += 1
            dt = datetime.fromtimestamp(ct, tz=tz)
            months[dt.month - 1] += 1
            days.add(dt.date().isoformat())
            if p.get('content'):
                with_text += 1
            if p.get('media_count'):
                with_media += 1
            if 'http' in str(p.get('content') or ''):
                with_link += 1
            username = str(p.get('username') or '')
            if username:
                authors.add(username)
                if username in candidates:
                    own_count += 1
        return {
            'status': 'ok',
            'count': count,
            'own_count': own_count,
            'authors': len(authors),
            'months': months,
            'active_days': len(days),
            'with_text': with_text,
            'with_media': with_media,
            'with_link': with_link,
            'scope': 'cached_timeline',
        }
    except Exception:
        return {'status': 'unavailable', 'reason': 'read_failed'}


def compute_integrity(stats):
    """关键合计必须自洽；不可信的数据不冒充可信报告。"""
    total = int(stats.get('total_msgs') or 0)
    sent = int(stats.get('sent') or 0)
    received = int(stats.get('received') or 0)
    unknown = int(stats.get('unknown_sender') or 0)
    monthly = stats.get('monthly_activity') or []
    daily = stats.get('daily') or []
    checks = [
        {'name': 'sent+received+unknown', 'expected': total, 'actual': sent + received + unknown},
        {'name': 'sum(monthly_activity)', 'expected': total,
         'actual': sum(int(r.get('total') or 0) for r in monthly)},
        {'name': 'sum(daily)', 'expected': total, 'actual': sum(int(r.get('total') or 0) for r in daily)},
    ]
    for c in checks:
        c['ok'] = c['expected'] == c['actual']
    return {'ok': all(c['ok'] for c in checks), 'checks': checks}


def apply_template(html: str, template: str, templates_dir: Path | None = None) -> str:
    """把 scripts/data/annual_templates/<name>.html 作为主题样式注入 `</head>` 前（自包含）。"""
    name = template or 'classic'
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', name):
        raise ValueError('模板名只能包含字母/数字/下划线/连字符')
    folder = templates_dir or (Path(__file__).resolve().parent / 'data' / 'annual_templates')
    path = folder / (name + '.html')
    if not path.is_file():
        raise ValueError('模板不存在: %s' % name)
    extra = path.read_text(encoding='utf-8')
    if not extra.strip():
        return html
    return html.replace('</head>', extra + '\n</head>', 1)


def render_rich_html(stats, show_names=True, initial_theme='warm-editorial'):
    """渲染完整版式（单文件：6 套插画版式 + 隐私开关 + 故事 + 海报）。"""
    if not RICH_LAYOUT.is_file():
        raise ValueError('完整版式模板不存在: %s' % RICH_LAYOUT.name)
    template = RICH_LAYOUT.read_text(encoding='utf-8')
    token = '__WEFLOW_REPORT_JSON__'
    if template.count(token) != 1:
        raise ValueError('完整版式占位符异常')
    payload = dict(stats)
    payload['presentation'] = {
        'privacy_default': not show_names,
        'themes': list(_REPORT_THEMES),
        'initial_theme': initial_theme,
    }
    raw = json.dumps(payload, ensure_ascii=False, allow_nan=False)
    # 以 JSON 规范化后的形态比对：直接扫描得到的榜单可能是 tuple，
    # json.dumps/loads 会把它变成 list，不能拿原始 payload 做 ==。
    expected = json.loads(raw)
    raw = raw.replace('<', '\\u003c').replace(token, '\\u005f' + token[1:])
    page = template.replace(token, raw, 1)
    if token in page:
        raise ValueError('完整版式数据注入失败')
    m = re.search(r'<script [^>]*id="weflow-report-data"[^>]*>(.*?)</script>', page, re.S)
    if not m:
        raise ValueError('完整版式数据节点缺失')
    if json.loads(m.group(1)) != expected:
        raise ValueError('完整版式数据回读不一致')
    return page


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    import argparse
    parser = argparse.ArgumentParser(description='年度报告生成器')
    parser.add_argument('year', nargs='?', type=int, default=datetime.now(TZ).year,
                        help='年份（默认今年）')
    parser.add_argument('--output', help='输出路径')
    parser.add_argument('--share', action='store_true', help='分享模式（卡片布局）')
    parser.add_argument('--api-key', help='DeepSeek API key')
    parser.add_argument('--skip-ai', action='store_true', help='跳过 AI 总结')
    parser.add_argument('--format', choices=['html', 'json'], default='html',
                        help='输出格式；json = 纯本地结构化统计（不写文件、不调用 AI）')
    parser.add_argument('--template', default='rich',
                        help='HTML 模板：默认 rich 交互年报（可用 rich-letter/rich-press/rich-orbit/rich-atlas/rich-ink/rich-pop 指定首屏）；旧 CSS 模板 classic/minimal/dark/warm-editorial/swiss-mono/linear-bento/precision-data/song-block/tanaka 仍可显式指定')
    parser.add_argument('--since', help='起始日期 YYYY-MM-DD（含当天；与 year 边界互斥）')
    parser.add_argument('--until', help='截止日期 YYYY-MM-DD（含当天）')
    parser.add_argument('--tz', help='时区偏移，如 +08:00 / -05:30 / Z（默认 +08:00）')
    parser.add_argument('--chat', help='只统计一个会话（匹配 username 或显示名）')
    parser.add_argument('--top', type=int, default=15, help='榜单条数（1-50，默认 15）')
    parser.add_argument('--no-word-cloud', action='store_true', help='不自动抽取正文生成词云（默认自动生成；仅本地词频）')
    parser.add_argument('--no-ad-filter', action='store_true', help='不自动过滤广告群（默认自动识别并跳过）')
    parser.add_argument('--hide-names', action='store_true', help='HTML 隐藏真实姓名（默认显示；分享/截图前用）')
    parser.add_argument('--show-names', action='store_true', help='（兼容）默认已显示真实姓名；保留此参数不改变行为')
    parser.add_argument('--stats-json', help='从已有 --format json 统计文件渲染 HTML（不重新读库）')
    parser.add_argument('--json', action='store_true', help='（兼容）等同 --format json')
    args = parser.parse_args()
    if args.json:
        args.format = 'json'

    def fail(msg):
        emit({'success': False, 'code': 'ANNUAL_REPORT_FAILED', 'error': msg})
        return 1

    if not 1970 <= args.year <= 2100:
        return fail('year 必须在 1970-2100 之间')
    if not 1 <= args.top <= 50:
        return fail('top 必须在 1-50 之间')
    try:
        tz = parse_tz(args.tz)
        year_start = int(datetime(args.year, 1, 1, tzinfo=tz).timestamp())
        year_end = int(datetime(args.year + 1, 1, 1, tzinfo=tz).timestamp())
        if args.since or args.until:
            start_ts = parse_day(args.since, tz) if args.since else year_start
            end_ts = parse_day(args.until, tz, end=True) if args.until else year_end
            if start_ts < year_start or end_ts > year_end:
                return fail('since/until 必须落在 %d 年内（跨年请分年生成）' % args.year)
            if start_ts >= end_ts:
                return fail('since 必须早于 until')
        else:
            start_ts, end_ts = year_start, year_end
    except ValueError as exc:
        return fail(str(exc))

    template_name = args.template or 'rich'
    rich_theme = _RICH_PRESETS.get(template_name)
    if template_name == 'rich':
        rich_theme = _RICH_PRESETS['rich-letter']
    if args.format == 'html' and rich_theme is None:
        try:
            apply_template('</head>', template_name)
        except ValueError as exc:
            return fail(str(exc))
    if args.format == 'html' and rich_theme and not RICH_LAYOUT.is_file():
        return fail('完整版式模板不存在')

    year = args.year
    config = load_config() or {}
    visibility_state = visibility_mod.load_state(config)
    # 年度报告默认纯本地：只有显式 --api-key 或进程环境 DEEPSEEK_API_KEY 才调用云端总结。
    # 不再从配置文件自动取 key（避免“只是生成报告”却把联系人/统计发给云端）。
    api_key = args.api_key or os.environ.get('DEEPSEEK_API_KEY', '')
    quiet = args.format == 'json'

    def note(message):
        if not quiet:
            print(message)

    stats = {}
    if args.stats_json:
        try:
            loaded = json.loads(Path(args.stats_json).read_text(encoding='utf-8'))
            if not isinstance(loaded, dict):
                return fail('stats-json 必须是对象')
            if 'total_msgs' not in loaded:
                return fail('stats-json 缺少 total_msgs（请用当前版本 --format json 生成）')
            loaded.pop('success', None)
            loaded.pop('schema', None)
            stats = loaded
            year = int(stats.get('year') or year)
        except Exception as exc:
            return fail('stats-json 读取失败: %s' % exc)
    else:
        stats = {'year': year, 'scope': {
            'mode': 'chat' if args.chat else ('range' if (args.since or args.until) else 'year'),
            'year': year,
            'since': args.since or '',
            'until': args.until or '',
            'tz': args.tz or '+08:00',
            'chat': args.chat or '',
            'top': args.top,
        }}
        stats.update(collect_chat_stats_multi([], year, {}, tz=tz, start_ts=start_ts, end_ts=end_ts,
                                              chat_filter=args.chat, top=args.top))
        note(f'📊 正在生成 {year} 年度报告...')
        nt_db = config.get('ntDbPath', '')
        if nt_db:
            nt_key = decrypt_lock(config.get('ntKey', ''))
            nt_salt = config.get('ntSalt', '')
            contact_key = decrypt_lock(config.get('contactKey', ''))
            contact_salt = config.get('contactSalt', '')
            msg_dir = os.path.dirname(nt_db.replace('\\', '/'))
            wxid_dir = os.path.dirname(os.path.dirname(msg_dir))
            contact_db = os.path.join(wxid_dir, 'db_storage', 'contact', 'contact.db')
            name_map = get_name_map(contact_db, contact_key, contact_salt)
            conns = []
            try:
                try:
                    from nt_decrypt import connect_message_shards_detailed
                    passphrase = decrypt_lock(config.get('favPassphrase') or config.get('decryptKey') or '')
                    pairs, failures = connect_message_shards_detailed(nt_db, nt_key, nt_salt, passphrase)
                    conns = [c for _p, c in pairs]
                    stats['skipped_shards'] = failures or []
                except Exception as exc:
                    note(f'  [WARN] 分片打开失败，回退主库: {exc}')
                    conns = [open_db(nt_db, nt_key, nt_salt)]
                if not conns:
                    raise RuntimeError('没有可打开的消息分片')
                self_ids = {i: _find_self_id(conn, config.get('wxid', '')) for i, conn in enumerate(conns)}
                chat_stats = collect_chat_stats_multi(
                    conns, year, name_map, tz=tz,
                    start_ts=start_ts, end_ts=end_ts, chat_filter=args.chat,
                    top=args.top, self_ids=self_ids, word_cloud=not args.no_word_cloud,
                    ad_filter=not args.no_ad_filter, visibility_state=visibility_state)
                # The collector only sees open connections. Keep failures from the opener.
                chat_stats['skipped_shards'] = stats.get('skipped_shards', []) + chat_stats.get('skipped_shards', [])
                stats.update(chat_stats)
                note(f'  ✓ 聊天数据: {chat_stats["total_msgs"]:,} 条消息')
                if not args.chat:
                    merged_payments = None
                    for conn in conns:
                        part = collect_payments(conn, year, start_ts, end_ts, tz)
                        if not part:
                            continue
                        if merged_payments is None:
                            merged_payments = {'monthly_income': list(part['monthly_income']),
                                               'monthly_expense': list(part['monthly_expense']),
                                               'total_count': part['total_count']}
                        else:
                            merged_payments['total_count'] += part['total_count']
                            for i in range(12):
                                merged_payments['monthly_income'][i] = round(merged_payments['monthly_income'][i] + part['monthly_income'][i], 2)
                                merged_payments['monthly_expense'][i] = round(merged_payments['monthly_expense'][i] + part['monthly_expense'][i], 2)
                    if merged_payments:
                        stats['payments'] = merged_payments
                        note(f'  ✓ 支付数据: {merged_payments["total_count"]} 条')
            except Exception as exc:
                note(f'  [WARN] 聊天数据: {exc}')
            finally:
                for c in conns:
                    try:
                        c.close()
                    except Exception:
                        pass

        if not args.chat:
            try:
                article_stats = collect_article_stats(year, start_ts, end_ts, tz)
                stats.update(article_stats)
                note(f'  ✓ 文章数据: {article_stats["total_articles"]} 篇')
            except Exception as exc:
                note(f'  [WARN] 文章数据: {exc}')
        else:
            stats.update({'monthly_count': [0] * 12, 'monthly_topic': {}, 'topic_totals': {},
                          'total_articles': 0, 'top_sources': [], 'top_tags': [], 'active_months': 0})

        ext = stats.setdefault('extensions', {})
        if args.chat:
            ext['favorites'] = {'status': 'not_requested', 'reason': 'scope_chat'}
            ext['sns'] = {'status': 'not_requested', 'reason': 'scope_chat'}
        else:
            ext['favorites'] = _collect_favorites_extension(config, start_ts, end_ts, tz)
            ext['sns'] = _collect_sns_extension(config, start_ts, end_ts, tz)
        stats['integrity'] = compute_integrity(stats)

    if not stats.get('integrity'):
        stats['integrity'] = compute_integrity(stats)
    stats.setdefault('skipped_shards', [])
    show_names = not args.hide_names
    stats['presentation'] = {'privacy_default': not show_names, 'themes': list(_REPORT_THEMES)}

    if args.format == 'json':
        emit({'success': True, 'schema': 'weflow-annual-report/v1', **stats})
        return 0

    # 图片素材只在 HTML 渲染时内嵌；--format json/MCP 不携带 base64，避免工具结果膨胀。
    attach_emoji_assets(stats)
    ai_summary = ''
    if not args.skip_ai and api_key:
        note('  ⏳ 生成 AI 总结...')
        ai_summary = generate_ai_summary(stats, api_key)
        if ai_summary:
            stats['editorial_summary'] = ai_summary
            note('  ✓ AI 总结生成完成')

    if rich_theme:
        try:
            html = render_rich_html(stats, show_names=show_names, initial_theme=rich_theme)
        except ValueError as exc:
            return fail(str(exc))
    else:
        html = generate_html(year, stats, ai_summary, share_mode=args.share,
                             show_names=show_names, tz=tz)
        html = apply_template(html, template_name)
    out_path = args.output or os.path.join(OUTPUT_ROOT, f'annual-report-{year}.html')
    os.makedirs(os.path.dirname(out_path) or '.', exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)
    note(f'\n✓ 报告已生成: {out_path}')
    note(f'  文件大小: {len(html) / 1024:.1f} KB')
    return 0


if __name__ == '__main__':
    sys.exit(main() or 0)
