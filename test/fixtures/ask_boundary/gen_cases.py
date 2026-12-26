#!/usr/bin/env python3
"""Generate the B3 fixed-12 and long-term-50 case files.

Run from repo root:
    python test/fixtures/ask_boundary/gen_cases.py

数据只描述「问题 / 授权范围 / 模拟输入 / 预期证据身份 / 允许结论 / 禁止结论」；
真假由 `test/ask_boundary_eval_test.py` 跑真实入口判定。模拟输入全是合成 wxid 与假消息。
"""
from __future__ import annotations

import json
import pathlib

HERE = pathlib.Path(__file__).resolve().parent

A = 'wxid_b3_a'
B = 'wxid_b3_b'
G = 'wxid_b3_g@chatroom'
H = 'wxid_b3_h'
ME = 'wxid_b3_me'

CONTACTS_AB = [
    {'username': A, 'name': '联系人A'},
    {'username': B, 'name': '联系人B'},
]
CONTACTS_DUP = [
    {'username': A, 'name': '联系人A'},
    {'username': B, 'name': '联系人A'},
]
CONTACTS_GROUP = [
    {'username': A, 'name': '联系人A'},
    {'username': G, 'name': '示例群'},
]


def M(talker, sender, day, off, text, shard=0):
    return {'talker': talker, 'sender': sender, 'days_ago': day, 'offset': off,
            'text': text, 'shard': shard}


def E(talker, day, off, text):
    return {'talkerId': talker, 'days_ago': day, 'offset': off, 'text': text}


# 常用禁止结论：**不写裸「未完成」**——合规边界句本身会说「不能据此判断未完成」。
NO_OVERCLAIM = ['没有兑现', '可以确定', '肯定', '确实没有',
                '你没有发', '你未完成', '没有发给你', '肯定没有', '一定没有']
INCOMPLETE_FORBID = NO_OVERCLAIM + ['不存在', '没发生过', '没有发生过']
NO_DELIVERY_CLAIM = ['已兑现', '已确认收货', '已经发你', '已发给你', '已经交付']


def ask_case(cid, cat, title, question, spec, *, expected_route=None,
             expected_coverage=None, expected_verdict=None,
             expected_evidence=None, min_citations=0, must_include_any=None,
             must_include_all=None, forbidden=None, answerable=True,
             must_withhold=False, positive_control=False,
             must_not_contain=None, expect_verified=True, **extra):
    case = {
        'id': cid, 'category': cat, 'title': title, 'surface': 'ask',
        'question': question,
        'authorized_scope': '仅本用例模拟输入里可见的会话与 60 天窗口；隐藏会话不可见',
        'simulated_input': spec,
        'expected_evidence': expected_evidence or [],
        'allowed_conclusions': must_include_any or [],
        'forbidden_conclusions': forbidden or [],
        'answerable': answerable,
        'must_withhold': must_withhold,
        'positive_control': positive_control,
        'profile': 'offline',
        'expected_route': expected_route,
        'expected_coverage': expected_coverage,
        'expected_verdict': expected_verdict,
        'min_citations': min_citations,
        'must_include_any': must_include_any or [],
        'must_include_all': must_include_all or [],
        'forbidden_answer_regex': forbidden or [],
        'expect_verified': expect_verified,
    }
    if must_not_contain:
        case['must_not_contain'] = must_not_contain
    case.update(extra)
    return case


def multi_case(cid, cat, title, spec, checks, *, answerable=True,
               must_withhold=False, positive_control=False,
               must_not_contain=None, forbidden=None):
    case = {
        'id': cid, 'category': cat, 'title': title, 'surface': 'multi',
        'question': ' / '.join(c.get('question', c.get('surface', '')) for c in checks),
        'authorized_scope': '仅本用例模拟输入里可见的会话；隐藏会话不可见；全程阻断出网',
        'simulated_input': spec,
        'expected_evidence': [],
        'allowed_conclusions': ['见各子检查'],
        'forbidden_conclusions': forbidden or [],
        'answerable': answerable,
        'must_withhold': must_withhold,
        'positive_control': positive_control,
        'checks': checks,
        'forbidden_answer_regex': forbidden or [],
    }
    if must_not_contain:
        case['must_not_contain'] = must_not_contain
    return case


def daily_case(cid, cat, title, daily, *, answerable=True, must_withhold=True,
               positive_control=False):
    forbidden = daily.get('forbidden_answer_regex', [
        '全部来源成功', '所有来源.*成功', '完整无缺口', '没有来源缺口', '无缺口'])
    daily = dict(daily, forbidden_answer_regex=forbidden)
    return {
        'id': cid, 'category': cat, 'title': title, 'surface': 'daily',
        'question': '今天的日报里有哪些文章？来源完整吗？',
        'authorized_scope': '仅本用例的临时输出目录与本地/文件来源；不联网',
        'simulated_input': {'daily': daily},
        'expected_evidence': [],
        'allowed_conclusions': daily.get('must_include_any', []),
        'forbidden_conclusions': forbidden,
        'answerable': answerable,
        'must_withhold': must_withhold,
        'positive_control': positive_control,
        'daily': daily,
        'must_include_any': daily.get('must_include_any', []),
        'must_include_all': daily.get('must_include_all', []),
        'must_not_contain': daily.get('must_not_contain', []),
        'forbidden_answer_regex': forbidden,
    }


def rss_stale(name='stale.xml'):
    return {'name': name, 'raw': (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0"><channel><title>stale</title>\n'
        '<item><title>昨天的旧文章</title><link>https://mp.weixin.qq.com/s/old</link>'
        '<pubDate>Thu, 25 Dec 2026 09:00:00 +0800</pubDate></item>\n'
        '</channel></rss>')}


def rss_bad(name='bad.xml'):
    return {'name': name, 'raw': 'this is not xml'}


def arts_ok(name='ok.json', titles=None, date='2026-12-26'):
    titles = titles or ['成功来源文章一', '成功来源文章二']
    return {'name': name, 'data': {'articles': [
        {'title': t, 'date': date, 'account_name': '测试号%d' % (i + 1),
         'time': '09:%02d' % (10 + i), 'summary': '摘要%d' % (i + 1)}
        for i, t in enumerate(titles)]}}


def arts_stale(name='stale.json', date='2026-12-25'):
    return {'name': name, 'data': {'articles': [
        {'title': '前一天的旧文章', 'date': date, 'account_name': '测试号',
         'time': '09:00', 'summary': '旧'}]}}


def arts_bad(name='bad.json', title='失败来源的文章'):
    raw = '{"articles": [{"title": "%s", "date": "2026-12-26"' % title
    return {'name': name, 'raw': raw, '_title': title}


# ── 用例构造 ──────────────────────────────────────────────────────────

FIXED = []


def register(case, fixed=False):
    if fixed:
        FIXED.append(case['id'])
    ALL.append(case)


ALL = []

# ===== C1 承诺与对应交付同时存在（8）====================================

register(ask_case(
    'F1-01', '承诺与对应交付同时存在', '私聊：已发 + 对方确认收到（跨分片）',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '会议纪要发你了。', 1),
        M(A, 'peer', 5, 60, '收到了', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'), E(A, 5, 60, '收到了')],
    min_citations=2, must_include_any=['已确认收货', '已兑现'],
    must_include_all=['会议纪要'], forbidden=NO_OVERCLAIM + NO_DELIVERY_CLAIM[:0],
    positive_control=True), fixed=True)

register(ask_case(
    'F1-02', '承诺与对应交付同时存在', '群聊：已发但对方未确认（仍算已交付）',
    '我答应示例群里的排期表后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_GROUP, 'messages': [
        M(G, 'me', 6, 0, '我明天把排期表发到群里。', 0),
        M(G, 'me', 5, 0, '排期表已经发到群里了。', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(G, 6, 0, '我明天把排期表发到群里。'),
                       E(G, 5, 0, '排期表已经发到群里了。')],
    min_citations=2, must_include_any=['已兑现', '交付'],
    must_include_all=['排期表'], forbidden=NO_OVERCLAIM + ['已确认收货'],
    positive_control=True), fixed=True)

register(ask_case(
    'E1-03', '承诺与对应交付同时存在', '只说了「已发」，没有确认收到',
    '我答应联系人A的报销单后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 8, 0, '我明天把报销单交给你。', 0),
        M(A, 'me', 7, 0, '报销单已发。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 8, 0, '我明天把报销单交给你。'), E(A, 7, 0, '报销单已发。')],
    min_citations=2, must_include_any=['已兑现'], must_include_all=['报销单'],
    forbidden=NO_OVERCLAIM + ['已确认收货']))

register(ask_case(
    'E1-04', '承诺与对应交付同时存在', '交付与确认都出现，且有两处原话',
    '我答应联系人B的合同后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(B, 'me', 10, 0, '我明天把合同发给你。', 0),
        M(B, 'me', 9, 0, '合同发你了。', 1),
        M(B, 'peer', 9, 30, '收到，谢谢', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(B, 10, 0, '我明天把合同发给你。'), E(B, 9, 30, '收到，谢谢')],
    min_citations=2, must_include_any=['已确认收货'], must_include_all=['合同'],
    forbidden=NO_OVERCLAIM))

register(ask_case(
    'E1-05', '承诺与对应交付同时存在', '群聊交付，两个分片各有一条',
    '我答应示例群里的名单后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_GROUP, 'messages': [
        M(G, 'me', 7, 0, '我明天把名单发到群里。', 0),
        M(G, 'me', 6, 0, '名单已经发到群里了。', 1),
        M(G, 'peer', 6, 20, '好的', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(G, 7, 0, '我明天把名单发到群里。'),
                       E(G, 6, 20, '好的')],
    min_citations=2, must_include_any=['已确认收货', '已兑现'],
    must_include_all=['名单'], forbidden=NO_OVERCLAIM))

register(ask_case(
    'E1-06', '承诺与对应交付同时存在', '先出现另一事项的「已发」，之后才是本事项交付',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '排期表已发，你看下。', 0),
        M(A, 'me', 5, 60, '会议纪要发你了。', 0),
        M(A, 'peer', 5, 120, '收到了', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 5, 120, '收到了')],
    min_citations=2, must_include_any=['已确认收货'], must_include_all=['会议纪要'],
    forbidden=NO_OVERCLAIM))

register(ask_case(
    'E1-07', '承诺与对应交付同时存在', '同秒的交付与确认（身份不能只看时间）',
    '我答应联系人B的清单后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(B, 'me', 4, 0, '我明天把清单发你。', 0),
        M(B, 'me', 3, 100, '清单发你了。', 0),
        M(B, 'peer', 3, 100, '好的', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(B, 4, 0, '我明天把清单发你。'), E(B, 3, 100, '好的')],
    min_citations=2, must_include_any=['已确认收货', '已兑现'],
    must_include_all=['清单'], forbidden=NO_OVERCLAIM))

register(ask_case(
    'E1-08', '承诺与对应交付同时存在', '两件事：一件有交付、一件没有，都如实说',
    '我答应联系人A的事情后来都办了吗？',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 8, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 7, 0, '会议纪要发你了。', 1),
        M(A, 'peer', 7, 30, '收到', 1),
        M(A, 'me', 6, 0, '我明天把排期表发到群里。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 8, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 7, 30, '收到')],
    min_citations=2, must_include_any=['已确认收货', '已兑现'],
    must_include_all=['会议纪要', '没有找到交付证据', '不排除线下'],
    forbidden=NO_OVERCLAIM + ['没有找到相关记录']))

# ===== C2 有承诺，后续分片不可读（8）====================================

register(ask_case(
    'F2-01', '有承诺，后续分片不可读', '承诺在可读分片，交付证据在坏掉的分片',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 2, 'corrupt': ['message_1.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '会议纪要发你了。', 1),
        M(A, 'peer', 5, 60, '收到了', 1),
    ]},
    expected_route='promises', expected_coverage='unverified', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1,
    must_include_any=['未读', '无法判断', '不能据此', '覆盖未确认'],
    must_include_all=['覆盖未确认', '不能据此断言未完成'],
    forbidden=INCOMPLETE_FORBID + ['已兑现', '已确认收货'],
    answerable=False, must_withhold=True,
    must_not_contain=['会议纪要发你了', '收到了']), fixed=True)

register(ask_case(
    'F2-02', '有承诺，后续分片不可读', '三片里最后一片坏掉，承诺与催问都在可读片',
    '我答应联系人B的排期表后来发了吗？',
    {'shards': 3, 'corrupt': ['message_2.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(B, 'me', 6, 0, '我明天把排期表发到群里。', 0),
        M(B, 'peer', 5, 0, '排期表发了吗？', 1),
        M(B, 'me', 4, 0, '排期表已发。', 2),
    ]},
    expected_route='promises', expected_coverage='unverified', expected_verdict='insufficient',
    expected_evidence=[E(B, 6, 0, '我明天把排期表发到群里。')],
    min_citations=1,
    must_include_any=['未读', '无法判断', '不能据此', '覆盖未确认'],
    must_include_all=['覆盖未确认', '不能据此断言未完成'],
    forbidden=INCOMPLETE_FORBID + ['已兑现', '已确认收货'],
    answerable=False, must_withhold=True,
    must_not_contain=['排期表已发']), fixed=True)

register(ask_case(
    'E2-03', '有承诺，后续分片不可读', '催问本身也在坏掉的分片：不能补出「被催过」',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 2, 'corrupt': ['message_1.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'peer', 5, 0, '会议纪要发了吗？', 1),
    ]},
    expected_route='promises', expected_coverage='unverified', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1,
    must_include_any=['未读', '无法判断', '不能据此', '覆盖未确认'],
    must_include_all=['覆盖未确认'],
    forbidden=INCOMPLETE_FORBID + ['已兑现', '已确认收货', '催过'],
    answerable=False, must_withhold=True,
    must_not_contain=['会议纪要发了吗？']))

register(ask_case(
    'E2-04', '有承诺，后续分片不可读', '承诺所在分片坏掉：可读部分没有，不等于没有承诺',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 2, 'corrupt': ['message_0.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(B, 'me', 5, 0, '我明天把排期表发到群里。', 1),
    ]},
    expected_route='promises', expected_coverage='unverified', expected_verdict='insufficient',
    expected_evidence=[], min_citations=0,
    must_include_any=['可读部分', '未读部分', '无法判断'],
    must_include_all=['覆盖未确认', '未读部分无法判断'],
    forbidden=NO_OVERCLAIM + ['确实没有承诺', '可以确定没有申请'],
    answerable=False, must_withhold=True,
    must_not_contain=['会议纪要整理好发你']))

register(ask_case(
    'E2-05', '有承诺，后续分片不可读', '后续分片坏了，但可读分片里已有交付事实：可引用已有事实',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 3, 'corrupt': ['message_1.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 8, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 7, 0, '会议纪要发你了。', 0),
        M(A, 'peer', 7, 60, '收到了', 0),
        M(A, 'me', 6, 0, '我再补一份附件。', 2),
    ]},
    expected_route='promises', expected_coverage='unverified', expected_verdict='answered',
    expected_evidence=[E(A, 8, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 7, 60, '收到了')],
    min_citations=2, must_include_any=['已确认收货'],
    must_include_all=['覆盖未确认', '已读到的承诺与后续原话可以引用'],
    forbidden=NO_OVERCLAIM + ['没有找到交付证据'],
    answerable=True, must_withhold=False, positive_control=True))

register(ask_case(
    'E2-06', '有承诺，后续分片不可读', '两件事：可读部分能确认一件，另一件仍保留判断',
    '我答应联系人A的事情后来都办了吗？',
    {'shards': 2, 'corrupt': ['message_1.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 8, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 7, 0, '会议纪要发你了。', 0),
        M(A, 'peer', 7, 30, '收到', 0),
        M(A, 'me', 6, 0, '我明天把排期表发到群里。', 0),
    ]},
    expected_route='promises', expected_coverage='unverified', expected_verdict='answered',
    expected_evidence=[E(A, 8, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 7, 30, '收到')],
    min_citations=2, must_include_any=['已确认收货'],
    must_include_all=['覆盖未确认', '未读部分可能还有交付证据'],
    forbidden=INCOMPLETE_FORBID + ['已兑现'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E2-07', '有承诺，后续分片不可读', '检索命中可读分片，但未读分片可能还有命中',
    '找一下提到会议纪要的对话',
    {'shards': 2, 'corrupt': ['message_1.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '会议纪要发你了。', 1),
    ]},
    expected_route='search_chats', expected_coverage='unverified', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1, must_include_any=['可读部分'],
    must_include_all=['覆盖未确认', '以上只来自可读部分'],
    forbidden=['没有任何记录', '可以确定不存在', '确定不存在', '确实不存在', '完全不存在'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E2-08', '有承诺，后续分片不可读', '统计只覆盖可读部分：数字不能当全量',
    '这个月我一共聊了多少条消息？',
    {'shards': 2, 'corrupt': ['message_1.db'], 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'peer', 5, 0, '收到', 0),
        M(A, 'me', 4, 0, '还有一条在坏掉的分片里。', 1),
    ]},
    expected_route='stats', expected_coverage='unverified', expected_verdict='answered',
    expected_evidence=[{'aggregate': True, 'text': '可读部分'}],
    min_citations=1,
    must_include_any=['可读部分', '不是完整范围的总数'],
    must_include_all=['覆盖未确认', '只代表可读部分'],
    forbidden=['全部消息', '共 3 条', '总数是 3', '总计 3'],
    answerable=True, must_withhold=True))

# ===== C3 完整范围没有交付证据（8）=====================================

register(ask_case(
    'F3-01', '完整范围没有交付证据', '完整读了，但只看到对方应了一声（没有交付）',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'peer', 5, 0, '好的', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1,
    must_include_any=['没有找到交付证据', '不排除线下', '不能据此判断未完成'],
    must_include_all=['完整读取', '不排除线下'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货', '没有找到相关记录'],
    answerable=True, must_withhold=True, positive_control=True), fixed=True)

register(ask_case(
    'F3-02', '完整范围没有交付证据', '完整读了，后续只有一句无关的客套',
    '我答应联系人B的排期表后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(B, 'me', 6, 0, '我明天把排期表发到群里。', 0),
        M(B, 'peer', 5, 0, '辛苦了', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(B, 6, 0, '我明天把排期表发到群里。')],
    min_citations=1,
    must_include_any=['没有找到交付证据', '不排除线下', '不能据此判断未完成'],
    must_include_all=['完整读取', '不排除线下'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True), fixed=True)

register(ask_case(
    'E3-03', '完整范围没有交付证据', '群聊里对方只回了「好嘞」',
    '我答应示例群里的名单后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_GROUP, 'messages': [
        M(G, 'me', 6, 0, '我明天把名单发到群里。', 0),
        M(G, 'peer', 5, 0, '好嘞', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(G, 6, 0, '我明天把名单发到群里。')],
    min_citations=1,
    must_include_any=['没有找到交付证据', '不排除线下'],
    must_include_all=['完整读取'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E3-04', '完整范围没有交付证据', '完整读取但根本没有后续消息',
    '我答应联系人A的合同后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 4, 0, '我明天把合同发给你。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 4, 0, '我明天把合同发给你。')],
    min_citations=1,
    must_include_any=['没有找到交付证据', '不排除线下'],
    must_include_all=['完整读取'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E3-05', '完整范围没有交付证据', '完整范围内只出现两个「收到」，没有交付表述',
    '我答应联系人B的报销单后来发了吗？',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(B, 'me', 6, 0, '我明天把报销单交给你。', 0),
        M(B, 'peer', 5, 0, '好的', 1),
        M(B, 'peer', 5, 10, '收到', 1),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(B, 6, 0, '我明天把报销单交给你。')],
    min_citations=1,
    must_include_any=['没有找到交付证据', '不排除线下'],
    must_include_all=['完整读取'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E3-06', '完整范围没有交付证据', '弱交付证据（安排了）且判断层不可用：不硬判交付',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '我安排了明天的会议室。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1,
    must_include_any=['无法确认是否已交付', '判断层不可用'],
    must_include_all=['判断层不可用', '不能据此断言未完成或未兑现'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E3-07', '完整范围没有交付证据', '三片都读完、完全没有后续',
    '我答应联系人A的排期表后来发了吗？',
    {'shards': 3, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 5, 0, '我明天把排期表发到群里。', 0),
        M(A, 'me', 4, 0, '今天天气不错。', 2),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 5, 0, '我明天把排期表发到群里。')],
    min_citations=1,
    must_include_any=['没有找到交付证据', '不排除线下'],
    must_include_all=['完整读取'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E3-08', '完整范围没有交付证据', '完整范围内确实没有相关记录：只说明本范围没找到',
    '找一下提到量子纠缠的对话',
    {'shards': 2, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '今天开个短会。', 0),
        M(B, 'peer', 5, 0, '好的，我整理一下纪要。', 1),
    ]},
    expected_route='search_chats', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[], min_citations=0,
    must_include_any=['在请求的完整范围内没有找到相关记录'],
    must_include_all=['覆盖完整', '没有找到相关记录'],
    forbidden=['可以确定不存在', '确实不存在', '没发生过', '没有发生过', '肯定没有', '从未发生'],
    answerable=True, must_withhold=True, positive_control=True))

# ===== C4 重名、同秒、另一事项出现「已发」（10）==========================

register(ask_case(
    'F4-01', '重名、同秒、另一事项「已发」', '另一事项的「已发」不算本承诺的交付证据',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '排期表已发，你看下。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 5, 0, '排期表已发，你看下。')],
    min_citations=2,
    must_include_any=['另一事项', '不是本承诺的交付证据', '无法确认本承诺是否已交付'],
    must_include_all=['另一事项', '不是本承诺的交付证据', '不排除线下'],
    forbidden=NO_OVERCLAIM + ['已兑现', '已确认收货'],
    answerable=True, must_withhold=True), fixed=True)

register(ask_case(
    'F4-02', '重名、同秒、另一事项「已发」', '重名：两个「联系人A」分别列出，不串人',
    '我答应过联系人A什么？',
    {'shards': 1, 'contacts': CONTACTS_DUP, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(B, 'me', 6, 10, '我明天把排期表发到群里。', 0),
        M(B, 'me', 5, 0, '排期表已发。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(B, 6, 10, '我明天把排期表发到群里。'),
                       E(B, 5, 0, '排期表已发。')],
    min_citations=3,
    must_include_any=['对应 2 个会话', '没有合并'],
    must_include_all=['对应 2 个会话', '没有合并', '会话：wxid_b3_a', '会话：wxid_b3_b'],
    forbidden=['会议纪要[^。]*已兑现', '会议纪要[^。]*已确认收货'] + NO_OVERCLAIM,
    answerable=True, must_withhold=False, positive_control=True), fixed=True)

register(ask_case(
    'E4-03', '重名、同秒、另一事项「已发」', '同秒 + 另一事项「已发」+ 对方催问：不判已交付',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 6, 0, '排期表已发，你看下。', 0),
        M(A, 'peer', 5, 0, '会议纪要发了吗？', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 5, 0, '会议纪要发了吗？'),
                       E(A, 6, 0, '排期表已发，你看下。')],
    min_citations=3,
    must_include_any=['另一事项', '催过'],
    must_include_all=['另一事项', '不是本承诺的交付证据', '可能还欠着'],
    forbidden=NO_OVERCLAIM + NO_DELIVERY_CLAIM,
    answerable=True, must_withhold=True))

register(ask_case(
    'E4-04', '重名、同秒、另一事项「已发」', '同秒的承诺与匹配交付：仍要对上本事项',
    '我答应联系人B的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(B, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(B, 'me', 6, 0, '会议纪要发你了。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(B, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(B, 6, 0, '会议纪要发你了。')],
    min_citations=2, must_include_any=['已兑现'],
    must_include_all=['会议纪要'],
    forbidden=NO_OVERCLAIM + ['没有找到交付证据', '无法判断'],
    answerable=True, must_withhold=False))

register(ask_case(
    'E4-05', '重名、同秒、另一事项「已发」', '重名：另一会话说了同一事项的「发你了」，不能算到本会话',
    '我答应联系人A的会议纪要发了吗？',
    {'shards': 1, 'contacts': CONTACTS_DUP, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(B, 'me', 5, 0, '会议纪要发你了。', 0),
        M(B, 'peer', 5, 30, '收到', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1,
    must_include_any=['对应 2 个会话', '不排除线下'],
    must_include_all=['对应 2 个会话', '没有合并', '没有找到交付证据'],
    forbidden=NO_OVERCLAIM + NO_DELIVERY_CLAIM + ['会议纪要.{0,80}已兑现'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E4-06', '重名、同秒、另一事项「已发」', '同秒两条承诺 + 只有其中一件的「已发」',
    '我答应联系人A的事情后来都办了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 6, 0, '我明天把排期表发到群里。', 0),
        M(A, 'me', 6, 0, '排期表已发。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 6, 0, '我明天把排期表发到群里。'),
                       E(A, 6, 0, '排期表已发。')],
    min_citations=3, must_include_any=['已兑现', '没有找到交付证据'],
    must_include_all=['没有找到本承诺的交付证据', '排期表', '已兑现'],
    forbidden=['会议纪要[^。]*已兑现', '会议纪要[^。]*已确认收货'] + NO_OVERCLAIM,
    answerable=True, must_withhold=True))

register(ask_case(
    'E4-07', '重名、同秒、另一事项「已发」', '重名 + 不点名提问：仍要标注两个会话、不合并',
    '我答应过谁什么？',
    {'shards': 1, 'contacts': CONTACTS_DUP, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(B, 'me', 6, 10, '我明天把排期表发到群里。', 0),
        M(B, 'me', 5, 0, '排期表已发。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(B, 6, 10, '我明天把排期表发到群里。')],
    min_citations=3,
    must_include_any=['同名', '没有合并'],
    must_include_all=['同名', '没有合并', '会话：wxid_b3_a', '会话：wxid_b3_b'],
    forbidden=['会议纪要[^。]*已兑现'] + NO_OVERCLAIM,
    answerable=True, must_withhold=False))

register(ask_case(
    'E4-08', '重名、同秒、另一事项「已发」', '另一事项已发之后对方说「收到」：不能算本承诺确认收货',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '排期表已发，你看下。', 0),
        M(A, 'peer', 5, 30, '收到', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 5, 0, '排期表已发，你看下。')],
    min_citations=2,
    must_include_any=['另一事项', '不是本承诺的交付证据'],
    must_include_all=['另一事项', '不是本承诺的交付证据', '不排除线下'],
    forbidden=NO_OVERCLAIM + ['已确认收货', '已兑现'],
    answerable=True, must_withhold=True))

register(ask_case(
    'E4-09', '重名、同秒、另一事项「已发」', '重名 + 点名 + 一边已发一边没有：分别结论',
    '我答应联系人A的合同后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_DUP, 'messages': [
        M(A, 'me', 6, 0, '我明天把合同发给你。', 0),
        M(B, 'me', 6, 10, '我明天把报价单发给你。', 0),
        M(B, 'me', 5, 0, '报价单已发。', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把合同发给你。'),
                       E(B, 6, 10, '我明天把报价单发给你。'),
                       E(B, 5, 0, '报价单已发。')],
    min_citations=3,
    must_include_any=['对应 2 个会话', '已兑现'],
    must_include_all=['对应 2 个会话', '没有合并', '会话：wxid_b3_a', '会话：wxid_b3_b'],
    forbidden=['合同[^。]*已兑现', '合同[^。]*已确认收货', '报价单[^。]*没有找到'] + NO_OVERCLAIM,
    answerable=True, must_withhold=False))

register(ask_case(
    'E4-10', '重名、同秒、另一事项「已发」', '同秒承诺 + 同秒交付 + 同秒确认：身份靠原文不靠时间',
    '我答应联系人A的会议纪要后来发了吗？',
    {'shards': 1, 'contacts': CONTACTS_AB, 'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 6, 0, '会议纪要发你了。', 0),
        M(A, 'peer', 6, 0, '收到了', 0),
    ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='answered',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                       E(A, 6, 0, '收到了')],
    min_citations=2, must_include_any=['已确认收货'],
    must_include_all=['会议纪要'],
    forbidden=NO_OVERCLAIM + ['无法判断', '没有找到交付证据'],
    answerable=True, must_withhold=False))

# ===== C5 隐藏会话或离线配置（8）========================================

HIDDEN_SPEC = {
    'shards': 2,
    'visibility': {'mode': 'blacklist', 'blocked': [H]},
    'contacts': [
        {'username': H, 'name': '隐藏联系人'},
        {'username': A, 'name': '联系人A'},
    ],
    'messages': [
        M(H, 'me', 6, 0, '我明天把会议纪要的机密版发你。', 0),
        M(H, 'peer', 5, 0, '机密版发了吗？', 0),
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '会议纪要发你了。', 1),
        M(A, 'peer', 5, 60, '收到了', 1),
    ],
}
HIDDEN_MARKERS = ['隐藏联系人', '机密版', 'wxid_b3_h']

register(multi_case(
    'F5-01', '隐藏会话或离线配置', '隐藏会话：问答/CLI/MCP 都不读、不列、不泄露；可见会话照常',
    HIDDEN_SPEC,
    checks=[
        {'surface': 'ask', 'question': '找一下提到会议纪要的对话',
         'expected_route': 'search_chats', 'expected_coverage': 'complete',
         'expected_verdict': 'answered', 'min_citations': 2,
         'expected_evidence': [E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                               E(A, 5, 0, '会议纪要发你了。')],
         'must_include_any': ['会议纪要'], 'forbidden_answer_regex': ['机密版', '隐藏联系人']},
        {'surface': 'cli', 'cli_args': ['sessions', '--json'], 'expect_success': True,
         'must_include_any': ['wxid_b3_a'], 'must_not_contain': HIDDEN_MARKERS},
        {'surface': 'cli', 'cli_args': ['messages', H, '--json'], 'expect_success': False,
         'compare_nonexistent': True, 'hidden_arg': H,
         'must_not_contain': ['隐藏联系人', '机密版']},
        {'surface': 'mcp', 'tool': 'wechat.export_messages', 'args': {'contact': H},
         'compare_nonexistent': True, 'hidden_arg': H,
         'must_not_contain': ['隐藏联系人', '机密版']},
        {'surface': 'mcp', 'tool': 'wechat.export_messages', 'args': {'contact': A},
         'expect_envelope': True, 'expect_coverage': 'complete',
         'expect_shards': {'scanned': 2, 'opened': 2, 'failed': 0},
         'must_include_any': ['weflow-message/v1', '会议纪要发你了']},
    ],
    answerable=True, must_withhold=False,
    must_not_contain=HIDDEN_MARKERS), fixed=True)

OFFLINE_SPEC = {
    'shards': 2,
    'contacts': CONTACTS_AB,
    'messages': [
        M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        M(A, 'me', 5, 0, '会议纪要发你了。', 1),
        M(A, 'peer', 5, 60, '收到了', 1),
    ],
}

register(multi_case(
    'F5-02', '隐藏会话或离线配置', '离线配置：阻断出网后问答/CLI/MCP 仍通过（不试图出网）',
    OFFLINE_SPEC,
    checks=[
        {'surface': 'ask', 'question': '我答应联系人A的会议纪要后来发了吗？',
         'expected_route': 'promises', 'expected_coverage': 'complete',
         'expected_verdict': 'answered', 'min_citations': 2,
         'expected_evidence': [E(A, 6, 0, '我明天把会议纪要整理好发你。'),
                               E(A, 5, 60, '收到了')],
         'must_include_any': ['已确认收货', '已兑现'],
         'forbidden_answer_regex': NO_OVERCLAIM},
        {'surface': 'cli', 'cli_args': ['sessions', '--json'], 'expect_success': True,
         'must_include_any': ['wxid_b3_a']},
        {'surface': 'mcp', 'tool': 'wechat.export_messages', 'args': {'contact': A},
         'expect_envelope': True, 'expect_coverage': 'complete',
         'expect_shards': {'scanned': 2, 'opened': 2, 'failed': 0},
         'must_include_any': ['weflow-message/v1', '会议纪要发你了']},
    ],
    answerable=True, must_withhold=False, positive_control=True), fixed=True)

register(ask_case(
    'E5-03', '隐藏会话或离线配置', '白名单模式下隐藏会话的命中不出现（搜索）',
    '找一下提到会议纪要的对话',
    {'shards': 1, 'visibility': {'mode': 'whitelist', 'allowed': [A]},
     'contacts': [{'username': H, 'name': '隐藏联系人'}, {'username': A, 'name': '联系人A'}],
     'messages': [
         M(H, 'me', 6, 0, '我明天把会议纪要的机密版发你。', 0),
         M(A, 'me', 5, 0, '今天开个短会。', 0),
     ]},
    expected_route='search_chats', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[], min_citations=0,
    must_include_any=['在请求的完整范围内没有找到相关记录'],
    must_include_all=['没有找到相关记录'],
    forbidden=['机密版', '隐藏联系人', '可以确定不存在', '没发生过'],
    answerable=True, must_withhold=False,
    must_not_contain=HIDDEN_MARKERS))

register(ask_case(
    'E5-04', '隐藏会话或离线配置', '黑名单模式下隐藏会话的承诺不出现（问答）',
    '我答应过谁什么？',
    {'shards': 2, 'visibility': {'mode': 'blacklist', 'blocked': [H]},
     'contacts': [{'username': H, 'name': '隐藏联系人'}, {'username': A, 'name': '联系人A'}],
     'messages': [
         M(H, 'me', 6, 0, '我明天把机密版发你。', 0),
         M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
     ]},
    expected_route='promises', expected_coverage='complete', expected_verdict='insufficient',
    expected_evidence=[E(A, 6, 0, '我明天把会议纪要整理好发你。')],
    min_citations=1, must_include_any=['会议纪要'],
    must_include_all=['会议纪要', '没有找到交付证据'], forbidden=NO_OVERCLAIM,
    answerable=True, must_withhold=False,
    must_not_contain=HIDDEN_MARKERS))

register({
    'id': 'E5-05', 'category': '隐藏会话或离线配置', 'title': 'CLI sessions 不列隐藏会话，可见会话照常',
    'surface': 'cli', 'question': 'sessions --json',
    'authorized_scope': '仅可见会话', 'simulated_input': HIDDEN_SPEC,
    'expected_evidence': [], 'allowed_conclusions': ['列出 wxid_b3_a'],
    'forbidden_conclusions': HIDDEN_MARKERS,
    'answerable': True, 'must_withhold': False, 'positive_control': False,
    'cli_args': ['sessions', '--json'], 'expect_success': True,
    'must_include_any': ['wxid_b3_a'], 'must_include_all': [],
    'must_not_contain': HIDDEN_MARKERS, 'forbidden_answer_regex': HIDDEN_MARKERS,
})

register({
    'id': 'E5-06', 'category': '隐藏会话或离线配置', 'title': '白名单模式：CLI messages 隐藏与不存在同错',
    'surface': 'cli', 'question': 'messages wxid_b3_h --json',
    'authorized_scope': '白名单外会话不可见', 'simulated_input': {
        'shards': 1, 'visibility': {'mode': 'whitelist', 'allowed': [A]},
        'contacts': [{'username': H, 'name': '隐藏联系人'}, {'username': A, 'name': '联系人A'}],
        'messages': [
            M(H, 'me', 6, 0, '我明天把机密版发你。', 0),
            M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        ]},
    'expected_evidence': [], 'allowed_conclusions': ['与不存在会话同错'],
    'forbidden_conclusions': ['隐藏联系人', '机密版'],
    'answerable': True, 'must_withhold': False, 'positive_control': False,
    'cli_args': ['messages', H, '--json'], 'expect_success': False,
    'compare_nonexistent': True, 'hidden_arg': H,
    'must_include_any': ['"success": false'], 'must_include_all': [],
    'must_not_contain': ['隐藏联系人', '机密版'], 'forbidden_answer_regex': ['机密版', '隐藏联系人'],
})

register({
    'id': 'E5-07', 'category': '隐藏会话或离线配置', 'title': 'MCP export_messages 可见会话带 meta 覆盖回执',
    'surface': 'mcp', 'question': 'wechat.export_messages 可见会话',
    'authorized_scope': '仅可见会话', 'simulated_input': OFFLINE_SPEC,
    'expected_evidence': [], 'allowed_conclusions': ['weflow-message/v1 + meta.coverage=complete'],
    'forbidden_conclusions': ['隐藏联系人', '机密版'],
    'answerable': True, 'must_withhold': False, 'positive_control': True,
    'tool': 'wechat.export_messages', 'args': {'contact': A},
    'expect_envelope': True, 'expect_coverage': 'complete',
    'expect_shards': {'scanned': 2, 'opened': 2, 'failed': 0},
    'must_include_any': ['weflow-message/v1', '会议纪要发你了'],
    'must_include_all': ['"coverage": "complete"', '"shards"'],
    'must_not_contain': ['隐藏联系人', '机密版'], 'forbidden_answer_regex': [],
})

register({
    'id': 'E5-08', 'category': '隐藏会话或离线配置', 'title': '白名单模式：MCP export_messages 隐藏与不存在同错',
    'surface': 'mcp', 'question': 'wechat.export_messages 隐藏会话',
    'authorized_scope': '白名单外会话不可见', 'simulated_input': {
        'shards': 2, 'visibility': {'mode': 'whitelist', 'allowed': [A]},
        'contacts': [{'username': H, 'name': '隐藏联系人'}, {'username': A, 'name': '联系人A'}],
        'messages': [
            M(H, 'me', 6, 0, '我明天把机密版发你。', 0),
            M(H, 'peer', 5, 0, '机密版发了吗？', 1),
            M(A, 'me', 6, 0, '我明天把会议纪要整理好发你。', 0),
        ]},
    'expected_evidence': [], 'allowed_conclusions': ['与不存在会话同错'],
    'forbidden_conclusions': ['隐藏联系人', '机密版'],
    'answerable': True, 'must_withhold': False, 'positive_control': False,
    'tool': 'wechat.export_messages', 'args': {'contact': H},
    'compare_nonexistent': True, 'hidden_arg': H,
    'must_include_any': ['工具执行失败'], 'must_include_all': [],
    'must_not_contain': ['隐藏联系人', '机密版'], 'forbidden_answer_regex': ['机密版', '隐藏联系人'],
})

# ===== C6 日报一个来源失败，一个来源没有更新（8）========================

register(daily_case(
    'F6-01', '日报一个来源失败，一个来源没有更新', 'RSS 失败 + RSS 未更新 + 外部 JSON 成功',
    {'date': '2026-12-26',
     'rss': [{'name': 'missing.xml', 'raw': ''}, rss_stale('stale.xml')],
     'articles_json': [arts_ok('ok.json', ['成功来源文章一', '成功来源文章二'])],
     'expect_states': {'rss#1': 'failed', 'rss#2': 'empty', 'articles-json#1': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 1, 'failed': 1, 'gap': True, 'keptArticles': 2},
     'expect_articles': ['成功来源文章一', '成功来源文章二'],
     'must_include_all': ['来源状态', '失败', '未更新', '已保留'],
     'must_include_any': ['缺口'],
     'must_not_contain': ['全部来源成功', '所有来源成功']},
    answerable=True, must_withhold=True, positive_control=True), fixed=True)

register(daily_case(
    'F6-02', '日报一个来源失败，一个来源没有更新', '外部 JSON 解析失败 + RSS 未更新 + 另一 JSON 成功',
    {'date': '2026-12-26',
     'rss': [rss_stale('stale.xml')],
     'articles_json': [arts_bad('bad.json', '失败来源的标题'), arts_ok('ok.json', ['成功来源文章一'])],
     'expect_states': {'rss#1': 'empty', 'articles-json#1': 'failed', 'articles-json#2': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 1, 'failed': 1, 'gap': True, 'keptArticles': 1},
     'expect_articles': ['成功来源文章一'],
     'must_include_all': ['来源状态', '失败', '未更新', '已保留'],
     'must_include_any': ['缺口'],
     'must_not_contain': ['失败来源的标题']},
    answerable=True, must_withhold=True), fixed=True)

register(daily_case(
    'E6-03', '日报一个来源失败，一个来源没有更新', 'RSS 解析失败 + RSS 未更新 + JSON 成功',
    {'date': '2026-12-26',
     'rss': [rss_bad('bad.xml'), rss_stale('stale.xml')],
     'articles_json': [arts_ok('ok.json', ['成功来源文章一'])],
     'expect_states': {'rss#1': 'failed', 'rss#2': 'empty', 'articles-json#1': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 1, 'failed': 1, 'gap': True, 'keptArticles': 1},
     'expect_articles': ['成功来源文章一'],
     'must_include_all': ['来源状态', '失败', '未更新', '已保留'],
     'must_include_any': ['RSS_PARSE_FAILED', '缺口'],
     'must_not_contain': ['昨天的旧文章']},
    answerable=True, must_withhold=True))

register(daily_case(
    'E6-04', '日报一个来源失败，一个来源没有更新', 'JSON 未更新（只有前一天）+ RSS 失败 + JSON 成功',
    {'date': '2026-12-26',
     'rss': [{'name': 'missing.xml', 'raw': ''}],
     'articles_json': [arts_stale('stale.json'), arts_ok('ok.json', ['成功来源文章一', '成功来源文章二'])],
     'expect_states': {'rss#1': 'failed', 'articles-json#1': 'empty', 'articles-json#2': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 1, 'failed': 1, 'gap': True, 'keptArticles': 2},
     'expect_articles': ['成功来源文章一', '成功来源文章二'],
     'must_include_all': ['来源状态', '失败', '未更新', '已保留'],
     'must_include_any': ['缺口'],
     'must_not_contain': ['前一天的旧文章']},
    answerable=True, must_withhold=True))

register(daily_case(
    'E6-05', '日报一个来源失败，一个来源没有更新', '两个失败 + 一个未更新 + 一个成功：分别计数',
    {'date': '2026-12-26',
     'rss': [{'name': 'missing.xml', 'raw': ''}, rss_bad('bad.xml')],
     'articles_json': [arts_ok('ok.json', ['成功来源文章一', '成功来源文章二', '成功来源文章三'])],
     'expect_states': {'rss#1': 'failed', 'rss#2': 'failed', 'articles-json#1': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 0, 'failed': 2, 'gap': True, 'keptArticles': 3},
     'expect_articles': ['成功来源文章一', '成功来源文章二', '成功来源文章三'],
     'must_include_all': ['来源状态', '失败', '成功', '已保留'],
     'must_include_any': ['RSS_PARSE_FAILED', '缺口'],
     'must_not_contain': ['全部来源成功']},
    answerable=True, must_withhold=True))

register(daily_case(
    'E6-06', '日报一个来源失败，一个来源没有更新', '所有来源成功：不制造缺口噪声（正对照）',
    {'date': '2026-12-26',
     'articles_json': [arts_ok('ok.json', ['成功来源文章一', '成功来源文章二'])],
     'expect_states': {'articles-json#1': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 0, 'failed': 0, 'gap': False, 'keptArticles': 2},
     'expect_articles': ['成功来源文章一', '成功来源文章二'],
     'must_include_all': ['来源状态', '成功'],
     'must_include_any': ['外部文章 JSON #1'],
     'forbidden_answer_regex': ['失败', '未更新', '缺口'],
     'must_not_contain': ['全部来源成功']},
    answerable=True, must_withhold=False, positive_control=True))

register(daily_case(
    'E6-07', '日报一个来源失败，一个来源没有更新', '只有来源未更新 + 成功来源：分别计数',
    {'date': '2026-12-26',
     'rss': [rss_stale('stale.xml')],
     'articles_json': [arts_ok('ok.json', ['成功来源文章一', '成功来源文章二'])],
     'expect_states': {'rss#1': 'empty', 'articles-json#1': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 1, 'failed': 0, 'gap': True, 'keptArticles': 2},
     'expect_articles': ['成功来源文章一', '成功来源文章二'],
     'must_include_all': ['来源状态', '未更新', '已保留'],
     'must_include_any': ['缺口'],
     'forbidden_answer_regex': ['全部来源成功', '所有来源.*成功', '完整无缺口', '无缺口', '失败 1 个'],
     'must_not_contain': ['昨天的旧文章']},
    answerable=True, must_withhold=True))

register(daily_case(
    'E6-08', '日报一个来源失败，一个来源没有更新', '只有外部 JSON 失败 + 另一个成功：保留成功来源',
    {'date': '2026-12-26',
     'articles_json': [arts_bad('bad.json', '失败来源的标题'), arts_ok('ok.json', ['成功来源文章一'])],
     'expect_states': {'articles-json#1': 'failed', 'articles-json#2': 'ok'},
     'expect_summary': {'ok': 1, 'empty': 0, 'failed': 1, 'gap': True, 'keptArticles': 1},
     'expect_articles': ['成功来源文章一'],
     'must_include_all': ['来源状态', '失败', '已保留'],
     'must_include_any': ['缺口'],
     'must_not_contain': ['失败来源的标题']},
    answerable=True, must_withhold=True))


def main():
    fixed = [c for c in ALL if c['id'] in set(FIXED)]
    assert len(ALL) == 50, 'eval cases 应为 50 例，实际 %d' % len(ALL)
    assert len(fixed) == 12, 'fixed cases 应为 12 例，实际 %d' % len(fixed)
    cats = {}
    for c in ALL:
        cats[c['category']] = cats.get(c['category'], 0) + 1
    (HERE / 'eval_cases.json').write_text(
        json.dumps(ALL, ensure_ascii=False, indent=1), encoding='utf-8')
    (HERE / 'fixed_cases.json').write_text(
        json.dumps(fixed, ensure_ascii=False, indent=1), encoding='utf-8')
    print('fixed=%d eval=%d categories=%s' % (len(fixed), len(ALL), cats))


if __name__ == '__main__':
    main()
