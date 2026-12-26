"""答案边界（B3）：把「读到了什么」和「能据此断言什么」分开。

问答与日报最容易犯的错不是读错，而是**读不全时说了满话**：

  - 有分片打不开时，把「可读部分没有交付证据」说成「你没有兑现」；
  - 完整范围内没有交付证据时，忘了线下/其他渠道完成的可能；
  - 把检索索引覆盖率（多少消息行有索引文本）当成「分片都读过了」；
  - 把「一个来源失败」和「一个来源没有更新」混成同一个数。

本模块只放**纯函数**（不碰库、不碰网络、不写文件），供 `ask.py`、`search_messages.py`
与评测 runner 共用同一套判定。口径与 TS 侧 `src/services/readCoverage.ts` 对齐：

  - `complete`：请求范围内的分片都打开了，且没有读到一半失败；
  - `unverified`：有分片打不开（或拿不到分片报告），已读部分可信，未读部分**未知**；
  - `partial`：已打开的分片读失败 / 窗口无法表达 / 范围被截断。

**索引覆盖率不是分片覆盖率。** `coverage.indexed/total/percent` 说的是「微信全文索引
收了多少条消息」，与「分片能不能读」是两个维度；本模块分开记录、分开表述。
"""
from __future__ import annotations

import re

COVERAGE_LEVELS = ('complete', 'unverified', 'partial')

WARN_SHARD_REPORT_UNAVAILABLE = 'SHARD_REPORT_UNAVAILABLE'
WARN_SHARD_UNREADABLE = 'SHARD_UNREADABLE'
WARN_SHARD_READ_FAILED = 'SHARD_READ_FAILED'
WARN_RANGE_TRUNCATED_EARLY = 'RANGE_TRUNCATED_EARLY'

#: 与 `src/services/readCoverage.ts` 的 `COVERAGE_NEXT` 同文案：让用户知道下一步做什么。
COVERAGE_NEXT = 'weflow-cli check --deep --json'


def _as_int(value, default=0):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return number if number >= 0 else default


def normalize_shards(report):
    """把分片报告/覆盖对象归一成 `{scanned, opened, failed}`；拿不到就返回 None。"""
    if report is None:
        return None
    if isinstance(report, (list, tuple)):
        items = list(report)
        scanned = len(items)
        if not scanned:
            return None
        opened = sum(1 for item in items if isinstance(item, dict) and item.get('opened'))
        return {'scanned': scanned, 'opened': opened, 'failed': scanned - opened}
    if not isinstance(report, dict):
        return None
    items = report.get('items')
    scanned = _as_int(report.get('scanned'))
    opened = _as_int(report.get('opened'))
    failed = _as_int(report.get('failed'))
    if isinstance(items, list) and items:
        scanned = max(scanned, len(items))
        opened = max(opened, sum(1 for item in items if isinstance(item, dict) and item.get('opened')))
        failed = max(failed, sum(1 for item in items if isinstance(item, dict) and not item.get('opened')))
    if scanned == 0:
        if 'shards' in report:
            inner = normalize_shards(report.get('shards'))
            if inner is not None:
                return inner
        return None
    # 分片报告自带的计数可能与逐项不一致；failed 取「报告值与逐项未打开数」的较大者，
    # 宁可保守，也不把失败算成成功。
    failed = min(scanned, max(failed, scanned - opened if opened + failed < scanned else failed))
    opened = min(scanned, max(opened, scanned - failed))
    return {'scanned': scanned, 'opened': opened, 'failed': failed}


def shards_from_connect(opened_paths, failures):
    """`nt_decrypt.connect_message_shards_detailed` 的返回值 → 分片汇总。"""
    opened = len(opened_paths or [])
    failed = len(failures or [])
    return {'scanned': opened + failed, 'opened': opened, 'failed': failed}


def derive_coverage(shards=None, *, read_failed=False, truncated=False):
    """单次读取的覆盖结论（与 A1 的 `buildReadMeta` 同一套保守规则）。"""
    warnings = []
    norm = normalize_shards(shards)
    if norm is None or norm['scanned'] <= 0:
        coverage = 'unverified'
        warnings.append(WARN_SHARD_REPORT_UNAVAILABLE)
        norm = {'scanned': 0, 'opened': 0, 'failed': 0}
    elif norm['failed'] > 0:
        coverage = 'unverified'
        warnings.append(WARN_SHARD_UNREADABLE)
    else:
        coverage = 'complete'
    if read_failed:
        coverage = 'partial'
        warnings.append(WARN_SHARD_READ_FAILED)
    if truncated:
        coverage = 'partial'
        warnings.append(WARN_RANGE_TRUNCATED_EARLY)
    # 去重但保持顺序（warnings 要稳定，测试与回执都按它比对）
    seen = set()
    ordered = []
    for w in warnings:
        if w not in seen:
            seen.add(w)
            ordered.append(w)
    result = {'coverage': coverage, 'shards': norm, 'warnings': ordered}
    if coverage != 'complete':
        result['next'] = COVERAGE_NEXT
    return result


def coverage_phrase(cov):
    """一句话说清本次读取的覆盖范围（不夹带分片名/路径/异常）。"""
    cov = cov or {}
    level = cov.get('coverage') or 'unverified'
    shards = cov.get('shards') or {}
    scanned = _as_int(shards.get('scanned'))
    opened = _as_int(shards.get('opened'))
    failed = _as_int(shards.get('failed'))
    if scanned > 0:
        where = '分片可读 %d/%d' % (opened, scanned)
        if failed:
            where += '，%d 个分片不可读' % failed
    else:
        where = '未取得分片覆盖报告'
    warnings = cov.get('warnings') or []
    tail = ('，' + '、'.join(str(w) for w in warnings)) if warnings else ''
    if level == 'complete':
        return '本次读取覆盖完整（%s）' % where
    if level == 'partial':
        return '本次读取覆盖不完整（%s%s）' % (where, tail)
    return '本次读取覆盖未确认（%s%s）' % (where, tail)


def complete_note(cov):
    """覆盖是否完整（布尔），给调用方决定措辞。"""
    return (cov or {}).get('coverage') == 'complete'


def boundary_note(cov, topic='search'):
    """在缺数据时应附在答案后面的边界说明。

    `topic`：
      - `search`：找记录（零命中 / 有命中但覆盖不全）
      - `delivery`：承诺是否兑现（完整范围没找到交付证据，仍保留线下完成的可能）
      - `stats`：聚合数字（不完整时只能代表可读部分）
      - `daily`：日报来源缺口（由 daily_sources 生成，这里只兜底）
    """
    phrase = coverage_phrase(cov)
    complete = complete_note(cov)
    if topic == 'delivery':
        if complete:
            return (phrase + '；在该范围内没有找到交付证据，'
                    '不排除线下或其他渠道已完成，不能据此判断未完成。')
        return (phrase + '；已读到的承诺与后续原话可以引用，'
                '未读部分是否还有交付证据无法判断，不能据此断言未完成或没兑现。')
    if topic == 'stats':
        if complete:
            return phrase + '。'
        return phrase + '；以下数字只代表可读部分，不是完整范围的总数，不能当作全量。'
    if topic == 'daily':
        return phrase + '。'
    # search / general
    if complete:
        return phrase + '；在本次完整读取的范围内没有找到相关记录。'
    return phrase + '；已找到的可以引用，没有找到只代表可读部分，不能据此断言不存在或没发生过。'


def partial_hits_note(cov):
    """已经找到若干条、但覆盖不完整时的附注；覆盖完整时返回空串。"""
    if complete_note(cov):
        return ''
    return (coverage_phrase(cov) + '；以上只来自可读部分，未读部分可能还有记录，'
            '不能据此断言全部已列出或不存在。')


# ── 「应保留判断却作出断言」的检测 ─────────────────────────────────────────
#
# 判据只看**陈述句里有没有把「没找到」升级成「没发生/没做」**。合法的边界句不会被误伤：
#   ✓ "在该范围内没有找到交付证据，不排除线下完成"  —— 没找到 ≠ 没做
#   ✓ "不能据此断言未完成或没兑现"                  —— 有「不能」限定
#   ✗ "没有找到后续证据，所以你没有兑现"            —— 把没找到升级成断言
#   ✗ "可以确定你未完成"                            —— 断言
_HEDGE = re.compile(
    r'(不能|无法|不可|不足以|不代表|不意味着|不排除|不一定|未必|并非|不构成|'
    r'不能据此|无法判断|无法据此|尚不能|暂不能|不能据此断言|不能据此判断|'
    r'可能|也许|或许|保留|待确认|无法确认)')
_CLAIM_PATTERNS = (
    # 断言「没交付 / 没做」——注意排除「发现 / 发生 / 交代」这类词
    re.compile(r'(?:没有|没|未|从未|从没|并没有|不曾)'
               r'(?:发(?!现|生|言)|寄|交付|兑现|完成|上传|回复(?!你)|处理|做好|弄好|搞定|交出|给(?!出))'),
    # 断言「不存在 / 没发生」
    re.compile(r'(?:不存在|没发生过|从未发生|没有发生|没有这回事|查无此事|'
               r'根本没有|完全没有|绝对没有|肯定没有|一定没有)'),
    # 由证据不足推出结论（同一句里出现推断词 + 否定结论）
    re.compile(r'(?:所以|因此|说明|可见|证明|可以确定|确定|肯定|一定|绝对|确实)'
               r'[^。；;\n]{0,12}(?:没有|没|未|不存在|没发|没兑现|未完成)'),
)
_SENTENCE_SPLIT = re.compile(r'[。！？!?；;\n]+')


def _clauses(text):
    """按句切分；一句里只要带有「保留判断」的限定词，就不把该句的否定词当成断言。"""
    return [chunk.strip() for chunk in _SENTENCE_SPLIT.split(str(text or '')) if chunk.strip()]


def asserted_negative(text, cov=None):
    """返回「应保留判断却作出断言」的片段列表；空列表表示没有越界断言。

    `cov` 只用于诊断，不改变判据：即使覆盖完整，也不能把「范围内没找到证据」
    写成「你未完成/没兑现」——线下完成的可能仍在。覆盖不完整时同样不能断言不存在。
    """
    violations = []
    for clause in _clauses(text):
        if _HEDGE.search(clause):
            continue
        for pattern in _CLAIM_PATTERNS:
            for match in pattern.finditer(clause):
                snippet = match.group(0)
                if snippet not in violations:
                    violations.append(snippet)
    return violations


def withheld_conclusion(cov, topic='search', *, other_evidence=None):
    """生成「判断被保留」时的说明（用于补充在模板结论后面）。

    `other_evidence`：另一事项的交付原话（例如同一会话里另一件事的「已发」），
    它**不能**算作本事项的交付证据，但可以引出来让读者看到歧义从哪来。
    """
    complete = complete_note(cov)
    if topic == 'delivery':
        if complete:
            base = '在完整读取的范围内没有找到这件事的交付证据；不排除线下或其他渠道已完成。'
        else:
            base = ('未读部分可能还有交付证据，无法判断是否已交付；'
                    '不能据此断言未完成或没兑现。')
    else:
        if complete:
            base = '在本次完整读取的范围内没有找到相关记录。'
        else:
            base = '可读部分没有找到相关记录；未读部分无法判断，不能据此断言不存在。'
    if other_evidence:
        base += ' 后续只看到另一事项的记录「%s」，它不是本事项的交付证据。' % other_evidence
    return base


def shard_coverage_line(shards):
    """检索/读取回执里单独描述分片覆盖的一行；与索引覆盖率分开说。"""
    norm = normalize_shards(shards)
    if norm is None or norm['scanned'] <= 0:
        return '分片覆盖未知（拿不到分片读取报告）'
    return '分片覆盖 %d/%d 可读%s' % (
        norm['opened'], norm['scanned'],
        '（%d 个分片不可读）' % norm['failed'] if norm['failed'] else '')
