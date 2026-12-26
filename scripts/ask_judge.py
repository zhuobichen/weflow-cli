"""承诺判定（ask 的判断层）：规则给证据，Jev 做闸门，判不了就弃权。

设计对应三件事：

1. **核心隔离**（hexagonal）：判据（哪些话算交付、哪些算催）留在本文件；
   模型只是 `judge` 适配器，换掉它不改编据。没配 Jev 时全链路照常工作。
2. **弃权是一等公民**：三种出口 `delivered / chased / unknown`，外加
   `insufficient`——证据在中间地带时明确说"判不了"，而不是挑一个最像的。
3. **只在拿不准时花钱**：规则强命中直接返回，不调模型。Jev 的计费单位是 state，
   一次调用约 $0.00001，但没必要为确定的事付费。

与 v1（当前 `scripts/promises.py` 的 `classify`）的差别只有一处：
v1 把"字面命中"当成"语义命中"（`什么时候` 当催、`安排了` 当交付），v2 对这些弱
模式再过一道判断闸门。
"""
from __future__ import annotations

import re
import sys
import pathlib

SCRIPTS = pathlib.Path(__file__).resolve().parents[3] / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

# 强证据：这些话本身就说明"我已经交付了"
STRONG_DELIVER = ('发了', '发你了', '发您了', '已发', '寄了', '已上传', '传了',
                  '做好了', '弄好了', '整理好了', '搞定了', '回复了', '处理好了',
                  '重发一遍', '已经发到', '发到群里')
# 弱证据：字面像交付，但可能不是在说这件事（订会议室、安排日程）
WEAK_DELIVER = ('安排了', '联系了', '确认了')

# 强催：明确在要东西
STRONG_CHASE = ('发了吗', '寄了吗', '好了吗', '弄好了吗', '还没', '催一下',
                '怎么还没', '在等', '客户在等')
# 弱催：`什么时候` 是约时间，不是催交付
WEAK_CHASE = ('什么时候',)

ACK = ('收到', '好的', '好滴', '谢谢', '多谢', 'ok', 'OK', '嗯嗯', '好嘞')

#: 取「事项内容」前要剥掉的词：时间词、交付动作、口头语、代词、语气词。
#: 目的只是让「另一件事的已发」与「本承诺」对不上——不追求分词准确。
#: 按长度倒序剥离，避免先删掉「发」再留下「到群里」这种半截短语。
_CONTENT_STOP = tuple(sorted({
    '我明天要', '我下周要', '发到群里', '发给你', '发您了', '发你了', '你看下', '今天之内',
    '整理好', '发到', '做好', '弄好', '搞定', '一下', '明天', '后天', '下周', '下周一',
    '晚点', '稍后', '回头', '等会儿', '等会', '下午', '晚上', '这周', '已经', '然后',
    '群里', '给你', '给你了', '发你', '看你', '我这边', '这边', '可以', '已经',
    # 动作/交付词：两边都剥，剩下的才是「事项内容」
    '整理', '安排', '联系', '确认', '回复', '处理', '上传', '交付', '兑现', '完成',
    '我', '你', '您', '把', '给', '到', '发', '寄', '做', '弄', '传', '送', '交',
    '已', '了', '的', '吧', '呢', '啊', '吗', '哦', '嗯', '这', '那', '个', '件',
    '事', '好', '完', '掉', '过', '着', '得', '地', '就', '都', '也', '能', '请',
    '是', '和', '与', '及', '再', '还',
}, key=len, reverse=True))


def _strip_terms(text, terms):
    out = str(text or '')
    for term in terms:
        if term:
            out = out.replace(term, ' ')
    return out


def _content_grams(text, terms=()):
    """事项内容里的 2 字片段（用于判断两条消息是否在说同一件事）。"""
    cleaned = _strip_terms(text, terms)
    grams = []
    for chunk in re.split(r'[^\u4e00-\u9fa5A-Za-z0-9]+', cleaned):
        if len(chunk) < 2:
            continue
        for i in range(len(chunk) - 1):
            gram = chunk[i:i + 2]
            if gram not in grams:
                grams.append(gram)
    return grams


def _promise_grams(promise_text):
    return _content_grams(promise_text, _CONTENT_STOP)


def _deliver_grams(deliver_text):
    return _content_grams(deliver_text, _CONTENT_STOP)


def same_matter(promise_text, deliver_text):
    """这句「已发/已弄好」是在说本承诺那件事吗？

    判据刻意保守：**两边都能取出事项内容、且一个 2 字片段都不重合 → 判为另一件事**。
    取不出内容（例如承诺是「我回头整理一下发你」、交付是「已发」）时不否定，
    因为那种句子本来就没有可区分的事项。只靠「已发」两个字就跨事项认领，
    正是「重名/同秒/另一件事出现已发」里最容易串事的路径。
    """
    if not promise_text:
        return True
    pg = _promise_grams(promise_text)
    dg = _deliver_grams(deliver_text)
    if not pg or not dg:
        return True
    return bool(set(pg) & set(dg))


def _match_any(text, pats):
    return any(p in text for p in pats)


def _is_ack(text):
    return text.strip().startswith(ACK)


def _split_message(message):
    """`(is_me, text)` 或 `(is_me, text, ts)` → `(is_me, text, ts)`。"""
    is_me = bool(message[0]) if message else False
    text = message[1] if len(message) > 1 else ''
    ts = message[2] if len(message) > 2 else None
    return is_me, text, ts


def classify_promise(messages, promise_text=None, judge=None, accept=0.65, reject=0.35):
    """带「本承诺」上下文的判定：返回 dict（state/evidence/verdict/path/other_evidence）。

    messages: [(is_me, text)] 或 [(is_me, text, ts)] —— 只包含**同一会话里**本承诺之后的消息。
    promise_text: 承诺原话。给了就要求交付证据与它说同一件事；不给则维持旧行为
                  （任何强交付词都算，供 `classify_v2` 的旧调用方使用）。
    state: delivered / chased / unknown（acked 也算已交付，只是证据是对方的确认）
    path: rule-strong / rule-weak+judge / rule-weak-rejected / rule-weak-no-judge /
          rule-weak-mid / rule-other-matter-delivery / no-evidence
    other_evidence: 后续里出现、但说的是**另一件事**的交付原话；只用于说明歧义，
                    绝不作为本承诺的交付证据。
    evidence_ts: 证据原话所在的秒级时间（回查用）；消息没带时间时为 None。
    """
    rows = [_split_message(m) for m in messages]
    strong_match = None
    weak_match = None
    other_evidence = None
    other_ts = None
    for i, (is_me, text, _ts) in enumerate(rows):
        if not is_me:
            continue
        strong = _match_any(text, STRONG_DELIVER)
        weak = (not strong) and _match_any(text, WEAK_DELIVER)
        if not strong and not weak:
            continue
        if same_matter(promise_text, text):
            if strong and strong_match is None:
                strong_match = i
            elif weak and weak_match is None:
                weak_match = i
        else:
            if other_evidence is None and strong:
                other_evidence = text
                other_ts = rows[i][2]

    def _result(state, evidence, verdict, path, evidence_ts=None, include_other=True):
        return {'state': state, 'evidence': evidence, 'verdict': verdict,
                'path': path,
                'other_evidence': other_evidence if include_other else None,
                'other_ts': other_ts if include_other else None,
                'evidence_ts': evidence_ts}

    if strong_match is not None:
        text = rows[strong_match][1]
        evidence_ts = rows[strong_match][2]
        # 已发之后对方说收到 ⇒ 确认收到；否则就是"我声称已发"
        later = [(text2, ts2) for is_me2, text2, ts2 in rows[strong_match + 1:]
                 if not is_me2 and _is_ack(text2)]
        if later:
            return _result('acked', later[0][0], 'answered', 'rule-strong', later[0][1],
                           include_other=False)
        return _result('delivered', text, 'answered', 'rule-strong', evidence_ts,
                       include_other=False)

    if weak_match is not None:
        text = rows[weak_match][1]
        evidence_ts = rows[weak_match][2]
        # 弱交付证据：问一句"这能算已交付吗"
        score = _ask(judge, '这句话能证明"我已经把东西交给了对方"吗？', text)
        if score is None:
            return _result('unknown', None, 'insufficient', 'rule-weak-no-judge')
        if score >= accept:
            return _result('delivered', text, 'answered', 'rule-weak+judge', evidence_ts,
                           include_other=False)
        if score <= reject:
            return _result('unknown', None, 'answered', 'rule-weak-rejected')
        return _result('unknown', None, 'insufficient', 'rule-weak-mid')

    chase = None
    chase_ts = None
    for is_me, text, ts in rows:
        if is_me:
            continue
        if _match_any(text, STRONG_CHASE):
            return _result('chased', text, 'answered', 'rule-strong', ts)
        if _match_any(text, WEAK_CHASE) and chase is None:
            chase = text
            chase_ts = ts

    if chase is not None:
        score = _ask(judge, '这句话是在催我交付某个东西吗？', chase)
        if score is None:
            return _result('unknown', None, 'insufficient', 'rule-weak-no-judge')
        if score >= accept:
            return _result('chased', chase, 'answered', 'rule-weak+judge', chase_ts)
        if score <= reject:
            return _result('unknown', None, 'answered', 'rule-weak-rejected')
        return _result('unknown', None, 'insufficient', 'rule-weak-mid')

    path = 'rule-other-matter-delivery' if other_evidence else 'no-evidence'
    return _result('unknown', None, 'answered', path)


def classify_v2(messages, judge=None, accept=0.65, reject=0.35):
    """返回 (state, evidence_text, verdict, path)。

    messages: [(is_me, text)]
    state:    delivered / chased / unknown
    verdict:  answered / insufficient
    path:     rule-strong / rule-weak+judge / rule-weak-rejected / no-evidence

    旧签名保留给既有调用方；需要区分「另一件事的已发」时用 `classify_promise`。
    """
    result = classify_promise(messages, promise_text=None, judge=judge,
                              accept=accept, reject=reject)
    return result['state'], result['evidence'], result['verdict'], result['path']


def _ask(judge, instruction, text):
    """问一次判断模型，返回 [0,1] 的置信度；没有 judge 或出错时返回 None。"""
    if judge is None:
        return None
    try:
        return judge(instruction, text)
    except Exception:
        return None


def make_jev_judge():
    """造一个 judge 适配器：只做判断的 Jev。没配 key 时返回 None（全链路降级）。"""
    try:
        import jev_client as jc
        client = jc.create_client()
    except Exception:
        return None

    def judge(instruction, text):
        answers, _usage = client.decide(
            state=text,
            questions={'q': {
                'type': 'noul',
                'instructions': instruction,
                'criteria': {'true': '是', 'false': '不是'},
            }},
        )
        return float(answers['q']['noul'])

    return judge


if __name__ == '__main__':
    demo = [(False, '明天什么时候开会？'), (True, '我安排了明天的会议室')]
    print('无 judge:', classify_v2(demo))
    j = make_jev_judge()
    print('有 judge:', classify_v2(demo, judge=j) if j else '（本机未配置 Jev）')
