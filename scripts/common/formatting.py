"""公共文本/知识卡片格式化函数（WP4 从 scripts/_utils.py 拆出）。

`_utils.py` 仍 re-export 这些名字，现有 `from _utils import ...` 与 `import _utils` 调用不变。
"""
from __future__ import annotations

import re

NORM_STRIP_RE = re.compile(r'[\s\-_·、，.。:：/\\（）()\[\]【】"\’]+')


def normalize_concept_name(name: str) -> str:
    """判「这两个名字是不是同一个概念」用的规范形。

    去空格、连字符、下划线、标点，转小写，再去掉英文复数尾 —— 实测这样能把
    `GPT 5.6`/`GPT-5.6`/`GPT5.6`、`AI 工具`/`AI工具`、`AI skill`/`AI skills` 收到一起。

    **它也会把 `news`/`new` 收到一起**，所以它只用来**提议**合并；真正的裁决是
    "留来源最多的那张页"，而且删之前还有 `--dry-run` 可以看名单。

    住在这里（而不是 `compile_wiki`）是因为**两个读者必须用同一个口径**：`compile_wiki
    --merge-duplicates` 拿它决定合并谁，`wiki_lint` 拿它报告"还有哪些是同一个节点的两种写法"。
    两边各写一份的话，体检报出来的名单就会有一半是合并工具不会动的 —— 2026-09-28 之前正是
    如此：lint 用的是另一套（把所有非字母数字都去掉），于是 `DeepSeek++` 在它眼里等于
    `DeepSeek`，而合并工具并不这么认为。
    """
    stripped = NORM_STRIP_RE.sub('', name.casefold().strip())
    return re.sub(r'(?<=[a-z])s$', '', stripped)


def format_wikilinks(concepts: list[tuple[str, str]]) -> str:
    lines = ['## 相关概念', '']
    for name, desc in concepts:
        if desc:
            lines.append(f'- [[{name}]] — {desc}')
        else:
            lines.append(f'- [[{name}]]')
    return '\n'.join(lines) + '\n'


# ---------------------------------------------------------------- 知识卡片的公共件
#
# `chat_notes.py`（对话线）与 `article_notes.py`（文章线）产出的是**同一种卡片**：
# 带 frontmatter + `## AI 摘要` + `[[概念]] — 说明` 的 markdown，都喂给 `compile_wiki`。
# 所以这几样放在这里，一份实现两边用——两处各写一份，早晚有一处会漏。

SEPARATOR = '—'   # 与 `compile_wiki` 认的破折号一致（那条描述要能被它读回描述）

# 文件名里不许出现的字符（Windows 一套 + 控制字符）
_ILLEGAL_IN_NAME = set('\\/:*?"<>|') | {chr(code) for code in range(0, 32)}


def plain(text) -> str:
    """自由文本里的 `[[…]]` 一律拆掉。

    纪律是「wikilink 只由我们的代码渲染，不由模型写」：`compile_wiki.scan_articles` 收正文里
    **所有** wikilink，它不会问这是谁写的——模型在摘要里随手一个 `[[X]]`，就会凭空长出一个概念。
    """
    out, index = [], 0
    source = str(text or '')
    while True:
        start = source.find('[[', index)
        if start < 0:
            out.append(source[index:])
            break
        end = source.find(']]', start)
        if end < 0:
            out.append(source[index:])
            break
        out.append(source[index:start])
        out.append(source[start + 2:end])
        index = end + 2
    return ''.join(out).replace('[[', '').replace(']]', '')


def note_path(out_root, name: str, fallback: str = '未命名'):
    """一张卡一个文件。名字要过文件名安全：会话/文章名里有 `/` 会写到别的目录去。"""
    from pathlib import Path as _Path
    cleaned = ''.join('_' if ch in _ILLEGAL_IN_NAME else ch for ch in str(name))
    cleaned = ' '.join(cleaned.split())[:80].strip().strip('.')
    return _Path(out_root) / ('%s.md' % (cleaned or fallback))


# ---------------------------------------------------------------- 微信正文里的界面残留

# 微信文章正文会带**阅读器自己的界面文字**（"在小说阅读器读本章"那一串），以及文末的
# 原创标记与公众号名重复。实测：库里 1633 篇笔记，**1484 篇（91%）**的摘要里混着它
# （先按"整份文件里出现某条短语"数是 330，那是数漏了——短语有好几种写法，按摘要层数才对）。
# 这份清理在真库上跑过：1484 篇 → 清理后 **0 篇**仍带残留。
#
# `classify_daily.py` 里本来有一份 `AD_PATTERNS`，但它只用在日报那条路上，
# **写笔记那条路（`create_reading_notes.py`）一次都没清洗**——而且对着真串比对，
# 那份表还漏了一条：真串是「在**公众号**小说中沉浸阅读」，表里写的是
# 「在小说阅读器**中**沉浸阅读」。所以这里一次列全，各处共用。
_AD_PHRASES = (
    '在小说阅读器读本章',
    '在小说阅读器中沉浸阅读',
    '在公众号小说中沉浸阅读',
    '去阅读',
    'Scan to Follow',
    '轻触阅读原文',
    '预览时标签不可点',
    '继续滑动看下一个',
)

_UNDERSCORE_RUN = None      # 惰性编译，避免在 import 期做什么重活
_JS_LINK = None


def strip_wx_ads(text: str) -> str:
    """去掉微信正文里那几样界面残留。

    处理顺序有讲究：先删短语，再删下划线长串，最后收拾"原创 + 公众号名重复 N 遍"。
    只动**已知的**几样——这是给摘要与提示词做清洁，不是改写正文；
    拿不准的一律留着（宁可留一点噪音，也不要把用户的话删掉）。
    """
    import re as _re
    global _UNDERSCORE_RUN
    if _UNDERSCORE_RUN is None:
        _UNDERSCORE_RUN = _re.compile(r'_{4,}')
    out = str(text or '')
    for phrase in _AD_PHRASES:
        out = out.replace(phrase, ' ')
    out = _UNDERSCORE_RUN.sub(' ', out)
    global _JS_LINK
    if _JS_LINK is None:
        _JS_LINK = _re.compile(r'\[.*?\]\(javascript:void\(0\);?\)')
    out = _JS_LINK.sub(' ', out)
    # 「原创 开源星探 开源星探 开源星探」：公众号名在文末被重复粘了几遍，压成一个
    out = _re.sub(r'原创\s+(\S{2,12})(?:\s+\1\b){1,}\s*', ' ', out)
    out = _re.sub(r'原创\s+[一-龥A-Za-z0-9]{2,12}\s*$', '', out)
    out = _re.sub(r'\b(\S{2,12})(?:\s+\1\b)+', r'\1', out)
    out = _re.sub(r'[ \t]{2,}', ' ', out)
    out = _re.sub(r'\n{3,}', '\n\n', out)
    # 短语被删掉之后可能留下孤零零的空白或行首标点
    out = _re.sub(r'[ \t]+([，。、；：！？])', r'\1', out)
    return out.strip()


_FENCED_BLOCK = None


def strip_wx_ads_document(text: str) -> str:
    """整篇原文用的清洗：**frontmatter 与围栏代码块一个字不动**，其余同 `strip_wx_ads`。

    删短语的规则**完全复用** `strip_wx_ads`，不另写一套 —— 两处各写一份，迟早会对
    "什么算残留"给出不同答案（本仓库因为这类分叉吃过亏）。

    两处防护各有实测理由：

    - **frontmatter**：`去阅读` 是**短词**，完全可能出现在标题里（"如何去阅读一本书"）。
      标题被改就等于改文件名对齐关系 —— 笔记靠 `日期-标题` 找原文，改了就对不上了。
      实测当前 35,060 篇里 0 篇的 frontmatter 含短语，所以这一条是**防未来**，不是修现在。
    - **围栏代码块**：`strip_wx_ads` 末尾那几条空白规整（`[ \\t]{2,}` → ' '、`\\n{3,}` → `\\n\\n`）
      对摘要是无损的，对**原文**却会吃掉代码缩进 —— 实测 20 篇带围栏、其中 10 篇围栏内容会变
      （HTML/JS 示例）。原文是素材，缩进就是内容。
    """
    if text.startswith('---'):
        end = text.find('\n---', 3)
        front, body = (text[:end + 4], text[end + 4:]) if end != -1 else ('', text)
    else:
        front, body = '', text
    # `strip_wx_ads` 末尾带 `.strip()`，会把正文首尾空白吃掉。frontmatter 与正文之间那两行
    # 空行是正文的一部分，所以这里把首尾空白单独摘出来、洗完再放回去。
    lead = body[:len(body) - len(body.lstrip())]
    tail = body[len(body.rstrip()):]
    core = body.strip()
    global _FENCED_BLOCK
    if _FENCED_BLOCK is None:
        import re as _re
        _FENCED_BLOCK = _re.compile(r'^```.*?^```', _re.S | _re.M)
    # 占位符用 chr(0) 拼，不写字面反斜杠：本仓有"JSON 层吃掉转义"的前科，能避开就避开。
    mark = chr(0) + 'FENCE' + chr(0)
    blocks = []

    def stash(match):
        blocks.append(match.group(0))
        return mark + str(len(blocks) - 1) + mark

    cleaned = strip_wx_ads(_FENCED_BLOCK.sub(stash, core))
    for index, block in enumerate(blocks):
        cleaned = cleaned.replace(mark + str(index) + mark, block)
    return front + lead + cleaned + tail
