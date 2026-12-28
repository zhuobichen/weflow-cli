"""`ask` v1 原型：一条问句走完整条管线，**可中断续跑**。

    plan → route → retrieve → judge → compose → verify → answer

三条硬约束：
1. **每条结论必须挂原话**；挂不上就不许出现在结论里（verify 阶段拦）。
2. **判不了就说判不了**（`insufficient`），不挑一个最像的。
3. **没实现的路由说自己没实现**，不硬凑答案。

状态：每次运行落两个文件——`record.jsonl`（审计，只追加）与
`state.json`（可续跑的阶段产物，原子替换）。前者回答"它做了什么"，
后者回答"它做到哪了"。
"""
from __future__ import annotations

import glob
import hashlib
import json
import os
import pathlib
import re
import sys
import time
from datetime import datetime, timedelta, timezone

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import ask_routes as policy          # 分权表与路由同在"怎么选"这一层
import visibility as visibility_mod
from answer_boundary import (
    asserted_negative,
    boundary_note,
    complete_note,
    coverage_phrase,
    derive_coverage,
    partial_hits_note,
    shards_from_connect,
    withheld_conclusion,
)
from ask_judge import classify_promise
from ask_routes import ROUTES, ROUTE_IDS, rule_route
from _cli import emit  # 方向 4：统一信封（排版与 ensure_ascii 保持原样）

TZ = timezone(timedelta(hours=8))
MAX_EVIDENCE = 8
IMPLEMENTED = ('promises', 'search_chats', 'stats')

# 没实现的路由不是终点：每条都给一个**已经存在**的命令，用户照抄就能继续。
ROUTE_COMMANDS = {
    'export': 'weflow-cli export "联系人A" html',
    'daily': 'weflow-cli daily --date YYYY-MM-DD',
    'relations': 'weflow-cli network --with "联系人A"',
    'contacts': 'weflow-cli contacts --keyword "联系人A"',
    'search_knowledge': 'weflow-cli search "关键词"',
    'unknown': None,
}

# 检索用的停用词：问句里去掉这些才剩下"要找的词"
STOPWORDS = ('找一下', '找找', '帮我', '那段', '这段', '对话', '聊天记录', '什么',
             '哪些', '有没有', '是不是', '怎么', '为什么', '可以', '一下', '关于',
             '说过', '提到', '里面', '里有没有', '我的', '我们', '他们', '然后',
             '那个', '这个', '还有', '以及')


class Run:
    """一次运行的状态容器。record 只追加，state 原子替换。"""

    def __init__(self, question, profile, root=None):
        key = '%s|%s' % (question, profile)
        self.id = 'r-' + hashlib.sha1(key.encode('utf-8')).hexdigest()[:10]
        self.question = question
        self.profile = profile
        base = pathlib.Path(root) if root else (
            pathlib.Path(os.path.expanduser('~')) / '.weflow-cli' / 'runs')
        self.dir = base / self.id
        self.dir.mkdir(parents=True, exist_ok=True)
        self.record = self.dir / 'record.jsonl'
        self.state_path = self.dir / 'state.json'
        self.t0 = time.perf_counter()
        self.degraded: list[str] = []
        self.resumed: list[str] = []
        self._state = self._load()
        self._log('plan', {'question': question, 'profile': profile,
                           'resumed_from': sorted(self._state)})

    # ── 状态 ────────────────────────────────────────────────
    def _load(self) -> dict:
        if not self.state_path.exists():
            return {}
        try:
            return json.loads(self.state_path.read_text(encoding='utf-8'))
        except Exception:
            return {}

    def _log(self, stage, payload):
        rec = {'stage': stage, 't': round(time.perf_counter() - self.t0, 3)}
        rec.update(payload)
        with self.record.open('a', encoding='utf-8') as fh:
            fh.write(json.dumps(rec, ensure_ascii=False) + '\n')

    def get(self, key):
        return self._state.get(key)

    def put(self, key, value):
        self._state[key] = value
        tmp = self.state_path.with_suffix('.tmp')
        tmp.write_text(json.dumps(self._state, ensure_ascii=False, indent=1),
                       encoding='utf-8')
        os.replace(str(tmp), str(self.state_path))   # 原子替换：半截文件不会被当成完成

    def has(self, key):
        return key in self._state


# ── 各阶段 ──────────────────────────────────────────────────
def _inherit_route_if_anaphoric(run, route, thread):
    """句子里有指代词、而路由没认出来时，借用上一轮的路由。

    **必须带指代词才借**：不带的话（"帮我写个周报"）新话题会被上一轮拖走，
    而那正是"判不了就别猜"最容易退化的地方。
    """
    if route != 'unknown' or thread is None or not thread.enabled:
        return route
    if not any(w in run.question for w in ANAPHORA):
        return route
    prev = (thread.last() or {}).get('route')
    if not prev or prev == 'unknown':
        return route
    run.resumed.append('thread-route')
    run._log('route', {'inherited_from_thread': prev, 'question': run.question})
    return prev


def stage_route(run, providers, thread=None):
    if run.has('route'):
        run.resumed.append('route')
        return run.get('route')

    question = run.question
    if providers['route'] == 'cloud':
        try:
            from jev_client import create_client
            # 必须走配置路径：显式传 key 会落到官方端点（api.typesafe.ai），
            # 本机 451 地区封锁；配置里那对「302 中转 + lock: key」才是通的。
            client = create_client()
            if client is not None:
                answers, usage = client.decide(
                    state='用户问题：%s' % question,
                    questions={'route': {
                        'type': 'choice',
                        'instructions': '这个问题该由哪一类工具处理？'
                                        '不是关于用户自己的微信历史的，选 unknown。',
                        'criteria': {rid: ROUTES[rid]['criteria'] for rid in ROUTE_IDS},
                    }},
                )
                rid = _inherit_route_if_anaphoric(run, answers['route']['choice'], thread)
                run.put('route', rid)
                run._log('route', {'by': 'cloud', 'route': rid,
                                   'model': getattr(client, 'last_model', None),
                                   'tokens': usage.get('input_tokens')})
                return rid
            run.degraded.append('route:no-key->rule')
        except Exception as exc:
            run.degraded.append('route:cloud-error->rule')
            run._log('route', {'by': 'rule(fallback)', 'error': str(exc)[:160]})
    else:
        run.degraded.append('route:%s->rule' % providers['route'])

    rid, hit = rule_route(question)
    rid = _inherit_route_if_anaphoric(run, rid, thread)
    run.put('route', rid)
    run._log('route', {'by': 'rule', 'route': rid, 'hit': hit})
    return rid


def _open_demo_or_real():
    """打开消息分片，同时把「哪些分片没打开」带回来（B3）。

    旧写法用 `connect_message_shards`，打不开的分片被静默跳过；于是问答把
    「只读了一部分」当成「读完了」，把没找到交付证据说成没兑现。
    """
    import nt_decrypt as nd
    import promises as P
    cfg = P.load_config()
    db = cfg.get('ntDbPath') or ''
    if not db:
        raise RuntimeError('配置里没有 ntDbPath')
    key = P.decrypt_lock(cfg.get('ntKey', '') or '')
    salt = P.decrypt_lock(cfg.get('ntSalt', '') or '')
    pw = P.decrypt_lock(cfg.get('favPassphrase', '') or cfg.get('decryptKey', '') or '')
    pairs, failures = nd.connect_message_shards_detailed(db, key, salt, pw)
    return P, cfg, pairs, failures


def _load_names(cfg):
    """会话标识 → 显示名（联系人库可用时）。拿不到就返回空表，不阻断问答。

    只用于在答案里把「谁」说清楚与识别重名；它不是消息数据源，缺了就用会话 ID。
    """
    try:
        from network import load_graph
        people, rooms, _members = load_graph(cfg)
        names = {}
        for person in (people or {}).values():
            username = (person.get('username') or '').strip()
            if not username:
                continue
            label = (person.get('remark') or person.get('nick') or username).strip()
            names[username] = label or username
        for room in (rooms or {}).values():
            username = (room.get('username') or '').strip()
            if username:
                names[username] = (room.get('name') or username).strip() or username
        return names
    except Exception:
        return {}


def _visible_talkers(by_talker, names):
    """当前可读会话的显示名映射：`{talker_id: label}`。"""
    out = {}
    for talker in by_talker:
        out[talker] = (names.get(talker) or talker)
    return out


def _resolve_talker_scope(question, labels, known_labels=None):
    """从问题里认出被点名的会话；返回 (selected, ambiguous)。

    - 一个问题里没点任何会话名 → selected=None（看全部可见会话，沿用旧行为）；
    - 点了唯一一个名字/ID → 只在该会话里找，避免把别人的记录串进来；
    - 同名对应多个会话 → selected 是**这几个**会话的集合，并登记 ambiguous，
      由答案明确说明「没有合并、分别列出」，不替用户挑一个。
    - `known_labels`：联系人库里所有可见会话的显示名（含当前可读分片里**没有**
      消息的会话）。点名了 A、而 A 的消息全在坏分片里时，必须把范围收到 A（结果为空 +
      未读提示），不能因为「A 没出现在可读数据里」就退化成扫全部可见会话。
    """
    if not labels and not known_labels:
        return None, []
    pool = dict(known_labels or {})
    pool.update(labels or {})
    matched = set()
    # 先认完整会话 ID（wxid / @chatroom 不会误匹配普通问句）
    for talker in pool:
        if talker and talker in question:
            matched.add(talker)
    by_name = {}
    for talker, label in pool.items():
        label = (label or '').strip()
        if len(label) >= 2:
            by_name.setdefault(label, []).append(talker)
    ambiguous = []
    for label, talkers in sorted(by_name.items()):
        if label not in question:
            continue
        matched.update(talkers)
        if len(talkers) > 1:
            ambiguous.append({'name': label, 'talkers': sorted(talkers)})
    if not matched:
        return None, []
    return matched, ambiguous


def _message_identity(talker, ts, text):
    """一条消息的可回查身份：会话 + 秒级时间 + 原文摘要。

    **不能只用时间戳当身份**：同秒可以有多条消息（承诺与「已发」同秒正是要测的场景）。
    """
    digest = hashlib.sha1((text or '').encode('utf-8')).hexdigest()[:10]
    return '%s|%s|%s' % (talker, ts, digest)


def _coverage_or_unverified(run):
    """取本次运行的覆盖结论；旧版续跑状态里没有它时按 unverified 处理，不冒充完整。"""
    cov = run.get('coverage')
    if isinstance(cov, dict) and cov.get('coverage') in ('complete', 'unverified', 'partial'):
        return cov
    return derive_coverage(None)


def _keywords(question):
    """中文没有空格，按"词"切会把「提到会议纪要的」整块当成一个词，永远匹配不上。

    改用 n-gram：去掉停用词与虚词后，取 2~3 字的连续片段（「会议」「纪要」
    「会议纪」都会出来），再用它们去命中消息文本。取 3 字是为了压掉一部分噪声，
    但**这一步是原型级的**——真实语料上应该换成分词或嵌入，见 README「已知限制」。
    """
    text = question
    for w in STOPWORDS:
        text = text.replace(w, ' ')
    # 只留汉字/字母/数字，按非字词符号断开
    chunks = [c for c in re.split(r'[^\u4e00-\u9fa5A-Za-z0-9]+', text) if c]
    virtual = tuple('的了吗呢吧啊在是我你他她它和与及就都要会能')
    grams = []
    for chunk in chunks:
        for n in (3, 2):
            for i in range(len(chunk) - n + 1):
                g = chunk[i:i + n]
                if all(ch in virtual for ch in g):
                    continue
                if g not in grams:
                    grams.append(g)
    return grams[:12]


# 指代词：出现这些词时，用户的意图多半依赖上一轮（"那后来呢""他回了吗"）
ANAPHORA = ('他', '她', '它', '那', '那个', '这条', '那条', '上面', '刚才',
            '后来', '继续', '然后呢', '同上', '还有呢')


class Thread:
    """线程态：只存**指代所需的最小信息**，不存原文。

    为什么不存原文：存了就会想把它喂给模型，然后 prompt 无界增长；
    而且原话已经在本地库里，随时可回查。这里只留"上一轮在问谁、找什么词"。
    """

    def __init__(self, thread_id=None, root=None):
        self.id = thread_id
        base = pathlib.Path(root) if root else (
            pathlib.Path(os.path.expanduser('~')) / '.weflow-cli' / 'threads')
        self.path = (base / ('%s.json' % thread_id)) if thread_id else None
        self.data = {}
        if self.path and self.path.exists():
            try:
                self.data = json.loads(self.path.read_text(encoding='utf-8'))
            except Exception:
                self.data = {}

    @property
    def enabled(self):
        return self.path is not None

    def last(self):
        return self.data.get('last') or {}

    def save(self, payload):
        if not self.path:
            return
        self.data['last'] = payload
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix('.tmp')
        tmp.write_text(json.dumps(self.data, ensure_ascii=False, indent=1), encoding='utf-8')
        os.replace(str(tmp), str(self.path))


def _needs_context(question, keywords):
    """要不要借上一轮的上下文：没有可用关键词，或者句子里出现了指代词。"""
    if not keywords:
        return True
    return any(w in question for w in ANAPHORA)


def _db_fingerprint(cfg):
    """库的指纹：路径 + 每个分片及其 -wal/-shm 的 (size, mtime_ns)。

    **为什么续跑必须校验它**：证据是从库里取出来的。库变了而 run 复用旧证据，
    用户看到的是"过期的原话"，而界面上没有任何提示——这比慢更糟。
    分片也算进来：原来只盯主库，`message_1.db` 被写/被换掉时续跑仍复用旧证据，
    而分片 1 里的后续恰恰可能改变「有没有交付」的判断。
    """
    db = (cfg or {}).get('ntDbPath') or ''
    if not db:
        return None
    paths = [db]
    stem, ext = os.path.splitext(db)
    if ext:
        siblings = sorted(p for p in glob.glob(stem + '_*' + ext) if p != db)
        paths.extend(siblings)
    parts = [db]
    for path in paths:
        for suffix in ('', '-wal', '-shm'):
            try:
                st = os.stat(path + suffix)
                parts.append('%s%s:%d:%d' % (os.path.basename(path), suffix, st.st_size, st.st_mtime_ns))
            except OSError:
                parts.append('%s%s:missing' % (os.path.basename(path), suffix))
    return hashlib.sha1('|'.join(parts).encode('utf-8')).hexdigest()[:12]


def _grams_of(text):
    """从一段文本取 2~3 字片段（不删停用词）。

    与 `_keywords` 的区别：那个是**从问句里**提检索词，会去掉"的了吗"这类词；
    这里是**从一句原话里**取可比对的片段，去掉了反而对不上。
    """
    grams = []
    for chunk in re.split(r'[^\u4e00-\u9fa5A-Za-z0-9]+', text or ''):
        if not chunk:
            continue
        for n in (3, 2):
            for i in range(len(chunk) - n + 1):
                g = chunk[i:i + n]
                if g not in grams:
                    grams.append(g)
    return grams[:16]


def _gram_hits(text, grams):
    """返回命中的 gram 列表（保持 grams 的顺序，便于复现）。"""
    return [g for g in grams if g in text]


def _is_relevant(hits):
    """相关性判据：一个 3-gram，或者至少两个不同的 2-gram。

    只有一个 2-gram 命中不判相关——中文里两字词太容易撞上，
    "会议"能同时命中"会议纪要""开会""会议室"，那不是同一件事。
    """
    if not hits:
        return False
    if any(len(g) >= 3 for g in hits):
        return True
    return len(set(hits)) >= 2


def stage_retrieve(run, route, thread=None):
    # 只读配置算指纹——不打开数据库，所以校验本身几乎没有成本。
    import promises as _P
    fp = _db_fingerprint(_P.load_config())

    if run.has('candidates'):
        if run.get('db_fp') == fp:
            run.resumed.append('retrieve')
            return run.get('candidates')
        # 库变了：旧证据作废，连带下游一起重算。**这是续跑最容易出错的点**——
        # 复用旧证据会给出"过期的原话"，而界面上看不出任何异常。
        for k in ('candidates', 'items', 'composed', 'verified', 'coverage',
                  'read_report', 'ambiguous_names', 'scope'):
            run._state.pop(k, None)
        run._state['db_fp'] = fp
        run.put('_stale', True)
        run._log('retrieve', {'stale': True, 'reason': 'db fingerprint changed'})

    P, cfg, pairs, failures = _open_demo_or_real()
    conns = [conn for _path, conn in pairs]
    read_report = {}
    try:
        vis_state = visibility_mod.load_state(cfg)
        # 隐藏会话在 load_messages 里就跳过：既不读它的表，也不参与统计/检索/答案。
        by_talker = P.load_messages(conns, 60, cfg.get('wxid') or '',
                                    visibility_state=vis_state, report=read_report)
    finally:
        for c in conns:
            try:
                c.close()
            except Exception:
                pass

    shards = shards_from_connect(pairs, failures)
    read_failed = (read_report.get('name2id_errors', 0) + read_report.get('table_errors', 0)) > 0
    cov = derive_coverage(shards, read_failed=read_failed)
    run.put('coverage', cov)
    run.put('read_report', dict(read_report))

    names = _load_names(cfg)
    labels = _visible_talkers(by_talker, names)
    known_labels = {t: n for t, n in names.items()
                    if n and t != (cfg.get('wxid') or '')
                    and visibility_mod.is_visible(t, vis_state)}
    selected, named_ambiguous = _resolve_talker_scope(run.question, labels, known_labels)
    scoped = (selected & set(by_talker)) if selected is not None else set(by_talker)
    # 同名会话：即使问题没点名，只要当前范围内有重名，也要在答案里把两个会话分开标出来，
    # 不能都只显示「联系人A」——那等于把两个人的记录混成一个「联系人A」。
    by_name = {}
    for talker, label in {**known_labels, **labels}.items():
        if (label or '').strip():
            by_name.setdefault(label.strip(), []).append(talker)
    ambiguous = []
    named_ids = {e['name'] for e in named_ambiguous}
    for label, talkers in sorted(by_name.items()):
        in_scope = sorted(t for t in talkers if t in scoped)
        if len(talkers) > 1 and in_scope:
            ambiguous.append({'name': label, 'talkers': in_scope,
                              'named': label in named_ids})
    ambiguous_ids = {tid for entry in ambiguous for tid in entry['talkers']}

    def label_of(talker):
        label = labels.get(talker, talker)
        return '%s（会话：%s）' % (label, talker) if talker in ambiguous_ids else label

    run.put('ambiguous_names', ambiguous)
    run.put('scope', sorted(scoped) if selected is not None else None)

    out = []
    if route == 'promises':
        for talker in sorted(scoped):
            msgs = by_talker.get(talker) or []
            for i, (ts, is_me, _who, text) in enumerate(msgs):
                if not is_me or not P.PROMISE_RE.search(text) or P._NOT_PROMISE.search(text):
                    continue
                out.append({'kind': 'promise', 'ts': ts, 'talker': label_of(talker),
                            'talkerId': talker, 'said': text[:100],
                            'promise_text': text,
                            'identity': _message_identity(talker, ts, text),
                            'follow': [[bool(m[1]), m[3], m[0]] for m in msgs[i + 1:i + 20]]})
    elif route == 'stats':
        # 聚合类：不找"哪一句"，而是给口径。数据全部来自同一次 load_messages，
        # 所以"共 N 条"与下面各会话的数字天然一致，不会两处算两遍。
        per = {}
        stamps = []
        for talker in sorted(scoped):
            msgs = by_talker.get(talker) or []
            if not msgs:
                continue
            per[talker] = len(msgs)
            stamps.extend(m[0] for m in msgs)
        if stamps:
            lo = datetime.fromtimestamp(min(stamps), tz=TZ).strftime('%Y-%m-%d')
            hi = datetime.fromtimestamp(max(stamps), tz=TZ).strftime('%Y-%m-%d')
            top = sorted(per.items(), key=lambda kv: kv[1], reverse=True)[:5]
            summary = ('共 %d 条消息，覆盖 %d 个会话，时间范围 %s ~ %s'
                       % (sum(per.values()), len(per), lo, hi))
            out.append({'kind': 'stat', 'ts': max(stamps),
                        'talker': '（所选会话）' if selected is not None else '（全部会话）',
                        'said': summary, 'top': [[label_of(t), n] for t, n in top]})
    elif route == 'search_chats':
        kws = _keywords(run.question)
        if thread is not None and thread.enabled and _needs_context(run.question, kws):
            inherited = (thread.last() or {}).get('keywords') or []
            if inherited:
                # 指代解析：**用上一轮的检索词，不改用户的问题**。
                kws = inherited
                run.resumed.append('thread-context')
                run._log('retrieve', {'resolved_from_thread': True, 'keywords': kws})
        for talker in sorted(scoped):
            msgs = by_talker.get(talker) or []
            for ts, _is_me, _who, text in msgs:
                hits = _gram_hits(text, kws)
                if _is_relevant(hits):
                    out.append({'kind': 'hit', 'ts': ts, 'talker': label_of(talker),
                                'talkerId': talker, 'said': text[:100],
                                'identity': _message_identity(talker, ts, text),
                                'keywords': kws, 'hits': hits})
    out.sort(key=lambda c: (c['ts'], c.get('talkerId') or '', c.get('identity') or ''), reverse=True)
    out = out[:MAX_EVIDENCE]
    run.put('candidates', out)
    run.put('db_fp', fp)
    run._log('retrieve', {'by': route, 'candidates': len(out), 'db_fp': fp,
                          'coverage': cov.get('coverage'), 'shards': cov.get('shards'),
                          'warnings': cov.get('warnings'),
                          'scope': sorted(scoped) if selected is not None else None,
                          'ambiguous': [a['name'] for a in ambiguous],
                          'keywords': _keywords(run.question) if route == 'search_chats' else None})
    return out


def stage_judge(run, candidates, providers):
    if run.has('items'):
        run.resumed.append('judge')
        return run.get('items')

    judge = None
    if providers['judge'] == 'local':
        try:
            import jev_client as jc
            client = jc.LocalJevClient()
            client.decide(state='探测', questions={'q': {
                'type': 'noul', 'instructions': '探测', 'criteria': jc.BINARY}})

            def judge(instruction, text):
                a, _u = client.decide(state=text, questions={'q': {
                    'type': 'noul', 'instructions': instruction,
                    'criteria': {'true': '是', 'false': '不是'}}})
                return float(a['q']['noul'])
        except Exception:
            run.degraded.append('judge:local-unavailable->rule')

    cov = _coverage_or_unverified(run)
    complete = complete_note(cov)
    items = []
    for c in candidates:
        base = {'time': _day(c['ts']), 'ts': c['ts'], 'talker': c['talker'],
                'talkerId': c.get('talkerId') or '', 'identity': c.get('identity') or '',
                'said': c['said']}
        if c['kind'] == 'stat':
            items.append(dict(base, kind='stat', state='found', evidence=c['said'],
                              verdict='answered', path='aggregate',
                              top=c.get('top') or [], withheld=False, reason=None))
            continue
        if c['kind'] == 'hit':
            items.append(dict(base, kind='hit', state='found', evidence=c['said'],
                              verdict='answered', path='direct-hit',
                              withheld=False, reason=None))
            continue
        # 承诺：交付证据必须与本承诺说的是同一件事（另一事项的「已发」不算），
        # 并且把「没找到证据」和「没交付」分开——覆盖不全时尤其不能下否定判断。
        result = classify_promise(
            c['follow'], promise_text=c.get('promise_text'), judge=judge)
        state = result['state']
        path = result['path']
        other = result.get('other_evidence')
        if state in ('delivered', 'acked'):
            withheld, reason = False, None
        elif state == 'chased':
            withheld = not complete
            reason = None if complete else 'coverage-incomplete'
        elif path in ('rule-weak-no-judge', 'rule-weak-mid'):
            withheld, reason = True, 'judge-unavailable'
        else:
            withheld = True
            if not complete:
                reason = 'coverage-incomplete'
            elif other:
                reason = 'other-matter-delivery'
            else:
                reason = 'no-delivery-in-scope'
        items.append(dict(base, kind='promise', state=state,
                          evidence=result['evidence'], verdict=result['verdict'],
                          path=path, other_evidence=other,
                          evidence_ts=result.get('evidence_ts'),
                          other_ts=result.get('other_ts'),
                          withheld=withheld, reason=reason))

    run.put('items', items)
    run._log('judge', {'by': 'local' if judge else 'rule', 'items': len(items),
                       'coverage': cov.get('coverage'),
                       'states': {s: sum(1 for i in items if i['state'] == s)
                                  for s in ('delivered', 'acked', 'chased', 'unknown', 'found')},
                       'withheld': sum(1 for i in items if i.get('withheld'))})
    return items


LBL = {'delivered': '已兑现', 'acked': '已确认收货', 'chased': '可能还欠着',
       'unknown': '看不清', 'found': '命中'}


def _model_compose(route, items, timeout=60):
    """用配置里的对话模型把已定好的事实串成人话。

    **它不参与判断**：输入是已经判好的条目，输出只允许重写措辞。
    所以这段代码不关心"这条算不算已交付"——那是 L4 的事。
    """
    import json as _json
    import urllib.request
    import _utils

    base, model = _utils.get_chat_endpoint() or (None, None)
    key = _utils.get_api_key() or ''
    if not (base and model and key):
        # 与 router 同一条兜底：aiEngine=deepseek 时用官方端点
        if (_utils.get_ai_engine() or '').strip().lower() == 'deepseek':
            from jev_client import DEEPSEEK_BASE
            base, model = DEEPSEEK_BASE, 'deepseek-chat'
            key = _utils.decrypt_lock(_utils.load_config().get('deepseekApiKey', '') or '')
    if not (base and model and key):
        return None, 'no-chat-endpoint'

    facts = []
    for n, it in enumerate(items, 1):
        if it.get('kind') == 'promise':
            state = it.get('state')
            if it.get('evidence'):
                label = {'delivered': '已兑现', 'acked': '已确认收货',
                         'chased': '对方催过'}.get(state, '后续证据')
                tail = '后续（%s）：%s' % (label, it['evidence'])
            elif it.get('other_evidence'):
                tail = ('后续：只看到另一事项的记录「%s」，它不是本承诺的交付证据；'
                        '本承诺是否交付无法确认' % it['other_evidence'])
            elif it.get('withheld'):
                tail = ('后续：没有找到本承诺的交付证据（只说明记录里没找到，'
                        '不能据此断言未完成或未兑现）')
            else:
                tail = '后续：没有可引用的证据'
        else:
            tail = '后续：%s' % it['evidence'] if it.get('evidence') else '后续：没有可引用的证据'
        line = '[E%d] %s · %s｜我说：%s｜%s' % (n, it['time'], it['talker'], it['said'], tail)
        if it.get('kind') == 'promise' and it.get('evidence'):
            line += '；后续原话 [E%df]：%s' % (n, it['evidence'])
        if it.get('other_evidence'):
            line += '；另一事项原话 [E%db]：%s' % (n, it['other_evidence'])
        facts.append(line)
    prompt = (
        '把下面这些**已经确认的事实**写成一段简短的中文说明，给用户自己核对。\n'
        '硬性要求：\n'
        '1. 每个结论后面必须带对应的编号，例如 [E1]；出现 [E1b] 这类编号也要写进正文；\n'
        '2. 只能使用给出的内容，不许补充没有的信息，也不许替用户下判断；\n'
        '3. 标着「后续」的条目，必须把后续那件事写出来；只有标着「后续：没有可引用的证据」的，\n'
        '   才可以写「还没有看到后续证据」；\n'
        '4. 不许把「对方催过」写成「没有后续证据」。\n'
        '5. 只看到另一件事的「已发」时，必须写「无法确认本承诺是否交付」，'
        '不许把另一件事的交付算到本承诺头上；\n'
        '6. 不许把「没有找到交付证据」写成「未完成 / 没兑现」——没找到证据不等于没做；\n'
        '7. 覆盖不完整时，不许说「没有」「不存在」「从未」；只说明在可读范围内没找到。\n\n'
        + '\n'.join(facts)
    )
    payload = _json.dumps({
        'model': model,
        'messages': [{'role': 'user', 'content': prompt}],
        'temperature': 0,
        'max_tokens': 400,
    }).encode('utf-8')
    req = urllib.request.Request(
        base.rstrip('/') + '/chat/completions', data=payload, method='POST',
        headers={'Content-Type': 'application/json', 'Authorization': 'Bearer %s' % key})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = _json.loads(resp.read())
        text = (data['choices'][0]['message']['content'] or '').strip()
        return (text or None), None
    except Exception as exc:
        return None, '%s: %s' % (type(exc).__name__, str(exc)[:80])


NEGATED_EVIDENCE = ('没有可引用的证据', '还没有看到后续证据', '没有看到后续证据',
                    '没有后续证据', '无后续证据')


def _compose_conflicts(text, items):
    """找出"这一条其实有后续，但被写成没有"的引用编号。

    句子级判断：按句号/分号/换行切开，只看含 [En] 的那一句。
    宁可误判（回退模板），不可放过——模板至少不会改事实。
    """
    import re as _re
    bad = []
    # 先把换行统一成句号，再用单个分隔符切——避免在正则里写转义（这一行前后有
    # 多层引号，转义很容易被吃掉，实测踩过一次）。
    flat = (text or '').replace(chr(10), '。')
    for chunk in _re.split(r'[。；;]', flat):
        for n, it in enumerate(items, 1):
            ref = '[E%d]' % n
            ref_f = '[E%df]' % n
            if ref not in chunk and ref_f not in chunk:
                continue
            # 有交付原话、或后续里有「另一事项」的记录，都不能被写成"没有后续证据"。
            if (it.get('evidence') or it.get('other_evidence')) and any(
                    w in chunk for w in NEGATED_EVIDENCE):
                # 返回**裸 ref**（E1），与 citations 里的 ref 同形；
                # 带方括号是正文里的写法，不该泄漏到数据里。
                bad.append('E%d' % n)
    return bad


def _citations_for(items):
    """把条目变成可回查的引用：带会话身份与消息身份，便于按 talker+秒+原文核对。

    承诺条目会带**两处**（或三处）引用：承诺原话 `E{n}`、后续交付/催问原话 `E{n}f`、
    另一事项的「已发」原话 `E{n}b`（仅用于说明歧义，不算本承诺的交付证据）。
    """
    cites = []
    for n, it in enumerate(items, 1):
        entry = {'ref': 'E%d' % n, 'time': it['time'], 'said': it['said']}
        for key in ('talker', 'talkerId', 'ts', 'identity'):
            if it.get(key) not in (None, ''):
                entry[key] = it[key]
        cites.append(entry)
        evidence = it.get('evidence')
        if evidence and it.get('kind') == 'promise':
            follow = {'ref': 'E%df' % n, 'said': evidence}
            evidence_ts = it.get('evidence_ts')
            follow['time'] = _day(evidence_ts) if evidence_ts else it['time']
            for key in ('talker', 'talkerId'):
                if it.get(key) not in (None, ''):
                    follow[key] = it[key]
            if evidence_ts is not None:
                follow['ts'] = evidence_ts
                if it.get('talkerId'):
                    follow['identity'] = _message_identity(it['talkerId'], evidence_ts, evidence)
            follow['note'] = '本承诺的后续原话'
            cites.append(follow)
        other = it.get('other_evidence')
        if other:
            extra = {'ref': 'E%db' % n, 'said': other,
                     'note': '另一事项的记录，不是本承诺的交付证据'}
            other_ts = it.get('other_ts')
            extra['time'] = _day(other_ts) if other_ts else it['time']
            for key in ('talker', 'talkerId'):
                if it.get(key) not in (None, ''):
                    extra[key] = it[key]
            if other_ts is not None:
                extra['ts'] = other_ts
            cites.append(extra)
    return cites


def _promise_follow_lines(it, n, complete):
    """承诺条目的「后续」行。核心：没找到交付证据 ≠ 没兑现；另一事项的「已发」不算。"""
    state = it.get('state')
    evidence = it.get('evidence')
    other = it.get('other_evidence')
    lines = []
    if evidence:
        if state == 'chased':
            label = LBL['chased'] if complete else '可读范围内被催过；是否已交付无法判断'
        else:
            label = LBL.get(state, state)
        lines.append('     后续（%s）：%s [E%df]' % (label, evidence, n))
    elif other:
        if complete:
            lines.append('     后续：在完整读取的范围内没有找到本承诺的交付证据；'
                         '不排除线下或其他渠道已完成，不能据此判断未完成')
        else:
            lines.append('     后续：可读范围内没有找到本承诺的交付证据；'
                         '未读部分仍无法判断，不能据此断言未完成或未兑现')
    elif it.get('reason') == 'judge-unavailable':
        lines.append('     后续：有一条弱交付表述，但判断层不可用，无法确认是否已交付；'
                     '不能据此断言未完成或未兑现')
    elif complete:
        lines.append('     后续：在完整读取的范围内没有找到交付证据；'
                     '不排除线下或其他渠道已完成，不能据此判断未完成')
    else:
        lines.append('     后续：未读部分可能还有交付证据，无法判断是否已交付；'
                     '不能据此断言未完成或未兑现')
    if other:
        lines.append('     后续还看到另一事项的记录「%s」 [E%db]；'
                     '它不是本承诺的交付证据，不能算作本承诺已交付。' % (other, n))
    return lines


def _ambiguity_note(ambiguous):
    """重名会话的说明：不替用户挑一个，也不把两个人合成一个。"""
    lines = []
    for entry in ambiguous or []:
        ids = '、'.join(entry.get('talkers') or [])
        name = entry.get('name') or ''
        if entry.get('named'):
            lines.append('注意：「%s」对应 %d 个会话（%s），以下分别列出、没有合并；'
                         '请用会话 ID 核对。' % (name, len(entry.get('talkers') or []), ids))
        else:
            lines.append('注意：有 %d 个会话同名「%s」（%s），已分别标注会话 ID，没有合并。'
                         % (len(entry.get('talkers') or []), name, ids))
    return '\n'.join(lines)


def stage_compose(run, items, route, composer=None):
    if run.has('composed'):
        run.resumed.append('compose')
        return run.get('composed')

    cov = _coverage_or_unverified(run)
    complete = complete_note(cov)
    ambiguous = run.get('ambiguous_names') or []
    amb_note = _ambiguity_note(ambiguous)

    if not items:
        if route == 'stats':
            text = coverage_phrase(cov) + '；没有可统计的消息。'
        elif complete:
            if route == 'promises':
                text = (coverage_phrase(cov) + '；在这段时间里没有找到符合承诺句式的记录'
                        '（只说明读取到的记录里没有，不排除口头或线下承诺）。')
            else:
                text = coverage_phrase(cov) + '；在请求的完整范围内没有找到相关记录。'
        else:
            if route == 'promises':
                text = (coverage_phrase(cov) + '；可读部分没有找到承诺记录，未读部分无法判断，'
                        '不能据此断言没有承诺或未兑现。')
            else:
                text = (coverage_phrase(cov) + '；可读部分没有找到相关记录，未读部分无法判断，'
                        '不能据此断言不存在或没发生过。')
        if amb_note:
            text = text + '\n' + amb_note
        composed = {'text': text, 'citations': [], 'verdict': 'insufficient'}
        run.put('composed', composed)
        run._log('compose', {'by': 'template', 'empty': True,
                             'coverage': cov.get('coverage')})
        return composed

    cites_preview = _citations_for(items)

    if composer is not None:
        text, why = composer(route, items)
        if text:
            missing = [c['ref'] for c in cites_preview if c['ref'] not in text]
            conflicts = _compose_conflicts(text, items) if not missing else []
            # **边界守卫**：模型把「没找到交付证据」升级成「你没兑现/未完成」时整段回退；
            # 覆盖不全时同样不许它说出不存在的否定判断。
            asserted = asserted_negative(text, cov)
            if not missing and not conflicts and not asserted:
                verdict = ('insufficient'
                           if all(i['state'] == 'unknown' or i.get('withheld') for i in items)
                           else 'answered')
                final_text = text
                if not complete:
                    topic = 'delivery' if route == 'promises' else 'search'
                    final_text = final_text.rstrip() + '\n\n' + boundary_note(cov, topic)
                if amb_note:
                    final_text = final_text.rstrip() + '\n' + amb_note
                composed = {'text': final_text, 'citations': cites_preview,
                            'verdict': verdict, 'by': 'model'}
                run.put('composed', composed)
                run._log('compose', {'by': 'model', 'citations': len(cites_preview),
                                     'coverage': cov.get('coverage')})
                return composed
            if missing:
                reason = 'missing_refs'
            elif conflicts:
                reason = 'fact_conflict'
            else:
                reason = 'forbidden_assertion'
            run._log('compose', {'by': 'model', 'fallback': reason,
                                 'missing': missing, 'conflicts': conflicts,
                                 'asserted': asserted})
        else:
            run._log('compose', {'by': 'model', 'fallback': why or 'empty'})

    lines, cites = [], []
    if route == 'stats':
        head = ('统计结果（只读本地库，口径写在括号里；可读部分，不是全量）：'
                if not complete else '统计结果（只读本地库，口径写在括号里）：')
    elif route == 'promises':
        head = ('最近 60 天里，"我"承诺过 %d 件事：' % len(items) if complete
                else '最近 60 天里，可读部分找到 %d 件承诺（未读部分可能还有）：' % len(items))
    else:
        head = ('找到 %d 条相关记录：' % len(items) if complete
                else '可读部分找到 %d 条相关记录（未读部分可能还有）：' % len(items))
    lines += [head, '']
    for n, it in enumerate(items, 1):
        tag = 'E%d' % n
        lines.append('[%s] %s · %s' % (tag, it['time'], it['talker']))
        if route == 'stats':
            lines.append('     口径：%s' % it['said'])
            for talker, count in (it.get('top') or []):
                lines.append('       - %s：%d 条' % (talker, count))
        elif route == 'promises':
            lines.append('     我说：%s' % it['said'])
            lines.extend(_promise_follow_lines(it, n, complete))
        else:
            lines.append('     %s' % it['said'])
        lines.append('')

    if route == 'promises':
        if not complete:
            lines += [boundary_note(cov, 'delivery'), '']
    elif route == 'stats':
        if not complete:
            lines += [boundary_note(cov, 'stats'), '']
    else:
        note = partial_hits_note(cov)
        if note:
            lines += [note, '']
    if amb_note:
        lines += [amb_note, '']

    cites = cites_preview
    verdict = ('insufficient' if all(i['state'] == 'unknown' or i.get('withheld') for i in items)
               else 'answered')
    composed = {'text': '\n'.join(lines), 'citations': cites, 'verdict': verdict,
                'by': 'template'}
    run.put('composed', composed)
    run._log('compose', {'by': 'template', 'citations': len(cites), 'verdict': verdict,
                         'coverage': cov.get('coverage')})
    return composed


def stage_verify(run, items):
    if run.has('verified'):
        run.resumed.append('verify')
        return run.get('verified')
    # 三条检查：
    #  1. 有结论的条目必须有原话（`unknown` 豁免——它就是在说没证据）
    #  2. 引用编号必须真的出现在答案正文里（否则"引用了但没写上"，读者核对不了）
    #  3. 答案不能把「没找到证据」写成「没做/没发生」（覆盖不全与完整范围都一样）
    bad = [i for i in items if i['state'] != 'unknown' and not i.get('evidence')]
    composed = run.get('composed') or {}
    text = composed.get('text') or ''
    cites = composed.get('citations') or []
    missing_refs = [c['ref'] for c in cites if c.get('ref') and c['ref'] not in text]
    asserted = asserted_negative(text, run.get('coverage'))
    # 相关性：引用里那句原话要在正文里留下可识别的片段。
    # 判据与检索一致（一个 3-gram 或两个 2-gram）——允许改写措辞，不允许换一件事。
    unrelated = []
    for c in cites:
        said = (c.get('said') or '').strip()
        if not said:
            continue
        # 太短的原话（≤3 字）用逐字包含判断：它凑不出两个 n-gram，
        # 用 n-gram 判据会把正确的引用误杀。
        if len(said) <= 3:
            if said not in text:
                unrelated.append(c['ref'])
            continue
        grams = _grams_of(said)
        if not _is_relevant(_gram_hits(text, grams)):
            unrelated.append(c['ref'])
    ok = not bad and not missing_refs and not unrelated and not asserted
    run.put('verified', {'ok': ok, 'failed': len(bad), 'missing_refs': missing_refs,
                         'unrelated': unrelated, 'asserted': asserted})
    run._log('verify', {'ok': ok,
                        'checks': ['citation_for_claim', 'ref_present_in_text',
                                   'citation_matches_text', 'no_overclaim_when_evidence_missing'],
                        'failed': len(bad), 'missing_refs': missing_refs,
                        'unrelated': unrelated, 'asserted': asserted})
    return {'ok': ok, 'failed': len(bad), 'missing_refs': missing_refs,
            'unrelated': unrelated, 'asserted': asserted}


def _day(ts):
    return datetime.fromtimestamp(ts, tz=TZ).strftime('%Y-%m-%d')


# ── 入口 ────────────────────────────────────────────────────
def ask(question, profile='balanced', root=None, resume=True, thread_id=None,
        thread_root=None):
    providers = policy.profile(profile)
    thread = Thread(thread_id, root=thread_root)
    run = Run(question, profile, root=root)
    if not resume:
        run._state = {}
        run.put('_fresh', True)

    route = stage_route(run, providers, thread)
    if route not in IMPLEMENTED:
        run._log('answer', {'route': route, 'implemented': False})
        hint = ROUTE_COMMANDS.get(route)
        note = '已实现 %s；这条被判为 %s，尚未实现（本次没有生成答案）。' % (' / '.join(IMPLEMENTED), route)
        if hint:
            note += '可以直接用现成命令：%s' % hint
        return {'success': True, 'route': route, 'answer': None,
                'verdict': 'unimplemented', 'run_id': run.id, 'note': note,
                'suggest': hint,
                'degraded': run.degraded, 'resumed': run.resumed}

    candidates = stage_retrieve(run, route, thread)
    items = stage_judge(run, candidates, providers)
    composer = _model_compose if providers['compose'] == 'cloud' else None
    composed = stage_compose(run, items, route, composer=composer)
    check = stage_verify(run, items)

    # 只在线程模式下记录实体：默认不落盘，避免"忘了关"变成长期留存。
    if thread.enabled:
        thread.save({
            'question': question,
            'route': route,
            'keywords': _keywords(question) or (thread.last() or {}).get('keywords') or [],
            'talkers': sorted({i['talker'] for i in items})[:5],
        })

    cov = _coverage_or_unverified(run)
    ambiguous = run.get('ambiguous_names') or []
    run._log('answer', {'route': route, 'verdict': composed['verdict'],
                        'ok': check['ok'], 'citations': len(composed['citations']),
                        'coverage': cov.get('coverage'),
                        'withheld': sum(1 for i in items if i.get('withheld'))})
    return {'success': True, 'route': route, 'answer': composed['text'],
            'citations': composed['citations'], 'verdict': composed['verdict'],
            'verified': check['ok'], 'run_id': run.id,
            'run_dir': str(run.dir), 'degraded': run.degraded,
            'resumed': run.resumed,
            # B3：把「这次读到了多少、哪些判断被保留」一并交出去，调用方不必从文案里猜。
            'coverage': cov.get('coverage'), 'shards': cov.get('shards') or {},
            'warnings': cov.get('warnings') or [],
            'withheld': [i for i in items if i.get('withheld')],
            'ambiguous': ambiguous}


def main():
    args = [a for a in sys.argv[1:]]
    if not args or args[0] in ('-h', '--help'):
        print('用法: python ask.py "问题" [--profile balanced|offline|cloud] '
              '[--thread <id>] [--json] [--fresh]')
        raise SystemExit(2)
    question = args[0]
    profile = args[args.index('--profile') + 1] if '--profile' in args else 'balanced'
    thread_id = args[args.index('--thread') + 1] if '--thread' in args else None
    result = ask(question, profile, resume='--fresh' not in args, thread_id=thread_id)

    if '--json' in args:
        emit(result, indent=2)
        return

    print('问题：%s' % question)
    print('路由：%s ｜ 档位：%s' % (result['route'], profile))
    if result.get('coverage'):
        print('覆盖：%s' % coverage_phrase({
            'coverage': result['coverage'], 'shards': result.get('shards') or {},
            'warnings': result.get('warnings') or []}))
    if result['degraded']:
        print('降级：%s' % ', '.join(result['degraded']))
    if result.get('resumed'):

        print('续跑：跳过 %s' % ', '.join(result['resumed']))
    print()
    print(result.get('answer') or result.get('note'))
    print('判定：%s ｜ 引用校验：%s ｜ run: %s'
          % (result['verdict'],
             '通过' if result.get('verified') else '失败/未执行',
             result['run_id']))


if __name__ == '__main__':
    main()
