#!/usr/bin/env python3
"""
知识库体检 — 概念页的死链、孤儿与空页。**全本地：不联网、不调用任何模型。**

用法:
  python scripts/wiki_lint.py              # 人看的报告
  python scripts/wiki_lint.py --json       # 机器读的

查四样（前两样就是 D-049 里记着"没做"的那两件事）：
- **死链**：页面里的 `[[X]]` 指向一个不存在的页面。概念页之间互链，以及 `## 来源` 那节
  指回卡片——卡片被删或改名，链接就断了，而**看页面本身看不出来**。
- **孤儿**：没有任何页面链接到它。多半意味着它聚出来的概念名跟别处对不上
  （同一个东西写成两个名字），是"该合并"的信号。
- **空页**：没有定义也没有要点（正文几乎为空）。模型那次返回不完整时会留下这种。
- **同名**：两页标题相同（文件名不同）——会把同一个概念劈成两份。

为什么值得有：生成那一步（`wiki compile`）**不会**告诉你这些。它按概念名写文件，
写完就算成功；而"写进去的东西连不连得起来"是另一件事。
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _cli import emit  # 方向 4：统一信封（排版与 ensure_ascii 保持原样）
from _utils import (CONCEPT_DIRS, KNOWLEDGE_LINES, is_line_qualified, line_for_concept_dir,  # noqa: E402
                    line_label, link_target_name, normalize_concept_name, parse_frontmatter)

# 这里原来还有一份 `DEFAULT_PAGES_DIR = 'output/wechat-vault/Wiki/Concepts'`：**没人用**，
# 而它是文章线概念目录的第二份拷贝 —— 谁哪天顺手用了它，聊天线就会静默地不被体检
# （"体检通过"于是成了假话）。默认值现在只有一个来源：`--dir` 不传就是清单里的全部线。
# 文章线的根（材料目录 `002_Literature`/`Sources/WeChat` 都在它下面）。取自清单的**第一条线**，
# 不再自己写一遍字符串 —— 两条线各自一个根之后，这里会跟着清单变。
VAULT_ROOT = KNOWLEDGE_LINES[0][1]
# 体检要看的**全部**概念页目录：由清单拼出（每条线 = 根 + 线内概念目录）。
VAULT_CONCEPT_DIRS = tuple(str(Path(root) / concepts) for _line, root, concepts in KNOWLEDGE_LINES)
# 链接可能指向的「材料」层（与卡片目录一起参与可解析性判断）
MATERIAL_DIRS = tuple(str(Path(VAULT_ROOT) / d) for d in
                      ('002_Literature', '001_Daily', 'Sources/Chat', 'Sources/WeChat'))
# 卡片在哪（`## 来源` 那节的 `[[<相对路径>.md]]` 要从这些目录里找）。
# **用通配而不是写死目录名**：今天是文章线与对话线，明天再加一条来源（收藏线就是这么加的），
# 写死的话体检会**静默漏算**那条线的入链——而漏算的表现是"每张新页都是孤儿"。
CARD_DIRS = tuple(str(path) for path in sorted(Path('output').glob('*-notes'))) or (
    'output/article-notes', 'output/chat-notes')
# 少于这个字数就算空页（概念页有定义+要点，正常几百字）
MIN_BODY_CHARS = 80

_LINK = re.compile(r'\[\[([^\]]+)\]\]')


def compile_frontmatter_topic(frontmatter: dict) -> str:
    """页面的 `topics`（生成时写进去的）取第一个——体检只关心它退不退化。"""
    raw = frontmatter.get('topics') or frontmatter.get('topic') or ''
    if isinstance(raw, (list, tuple)):
        raw = raw[0] if raw else ''
    return str(raw).strip().strip('[]').strip()


def extract_links(body: str) -> list:
    """页面里所有 `[[…]]` 的名字。

    **故意不过滤**（不像生成那侧会滤掉路径与主题词）：体检查的是"链接连不连得起来"，
    滤掉就等于把断掉的链接藏起来——那正好是它要找的东西。
    """
    return [name.strip() for name in _LINK.findall(body or '') if name.strip()]


def links_by_section(body: str) -> list:
    """每条链接连同它所在的 `## 小节` —— 因为**两种死链的意义完全不同**。

    `## 相关概念` 里的链接是模型提出的"这个概念还该跟谁连"，而只有被引用最多的那些
    才真的建了页。所以那一节里的"还没有页"是**扩张候选**，不是坏掉的东西；
    而 `## 来源` 里的 `[[<卡片>.md]]` 断了就是**真断了**（卡片被删或改名）。
    一视同仁地报"40 条死链"，看的人只会以为这里烂掉了。

    名字一律经 `link_target_name` **归一化**（去掉 `|显示文本`、去掉线的路径前缀）：
    跨线同名的链接写的是 `[[Chat/Concepts/DeepSeek|DeepSeek]]`，不归一化的话这些链接
    会被当成"带路径的卡片链接"报成断链——而它们其实解析得好好的。
    """
    section, out = '', []
    for line in (body or '').split('\n'):
        if line.strip().startswith('## '):
            section = line.strip()[3:].strip()
            continue
        for raw in _LINK.findall(line):
            name = link_target_name(raw)
            if name:
                out.append((section, name))
    return out


def raw_links_by_section(body: str) -> list:
    """和 `links_by_section` 一样，但**保留原始写法**：`(小节, 原文, 归一化后的名字)`。

    体检要判"这条链接消歧了没有"，而那是**原文**才有的信息（归一化之后两种写法一模一样）。
    """
    section, out = '', []
    for line in (body or '').split('\n'):
        if line.strip().startswith('## '):
            section = line.strip()[3:].strip()
            continue
        for raw in _LINK.findall(line):
            raw = raw.strip()
            if raw:
                out.append((section, raw, link_target_name(raw)))
    return out


def collect_card_stems(card_dirs) -> set:
    """卡片文件名（不带 `.md`）。`## 来源` 那节的链接就是这些名字。"""
    stems = set()
    for directory in card_dirs:
        root = Path(directory)
        if root.exists():
            stems |= {p.stem for p in root.rglob('*.md')}
    return stems


def collect_cards(card_dirs) -> list:
    """卡片里的链接——它们才是概念页**真正的**入链（每张卡都链着它提炼出的概念）。"""
    links = []
    for directory in card_dirs:
        root = Path(directory)
        if not root.exists():
            continue
        for path in root.rglob('*.md'):
            try:
                _, body = parse_frontmatter(path.read_text(encoding='utf-8'))
            except Exception:
                continue
            links.extend(extract_links(body))
    return links


def resolve(name: str, page_stems: set, card_dirs, card_stems=None) -> bool:
    """这个链接指向的东西存在吗。

    - 带路径或以 `.md` 结尾的 → 是**来源卡片**，去卡片目录里找；
    - 否则 → ⚠️ **既可能是概念，也可能是卡片**。

    这里原来写的是"裸名字就是概念"，而 `## 来源` 那节的链接**就是裸的卡片名**
    （`compile_wiki --fix-source-links` 把 `.md` 去掉了，与全库其余链接统一）。
    于是那条判据把 7,872 条**在 Obsidian 里解析得好好的**链接全报成了断链。

    `card_stems` 为空时退回旧行为，好让调用方不必一次性全改。
    """
    if name.endswith('.md') or '/' in name:
        target = name if name.endswith('.md') else name + '.md'
        return any((Path(d) / target).exists() for d in card_dirs)
    if name in page_stems:
        return True
    return name in (card_stems or set())


RELATED_SECTIONS = ('相关概念', '相关主题', '相关')


def inspect(pages: list, exists, card_links=()) -> dict:
    """纯函数：给定页面、"链接是否存在"的判据、以及卡片里的入链，报出问题。

    - `broken`：**真断了的**链接——指向不存在的卡片（卡片删了/改名了）；
    - `aspirational`：`## 相关概念` 那节里指向"还没建页"的概念——**扩张候选，不是错误**；
    - `orphans`：连卡片都没提到过它的页面（卡片链接也算入链，否则每张页都会被误报成孤儿）；
    - `empty`：没有定义也没有要点；
    - `duplicateTitles`：**同一条线内**撞了名字的页（跨线同名不算，另见下一条）；
    - `crossLineSameName`：两条线都有这个名字（**设计使然，不是错误**）—— 合并视图里
      就是靠它看两条线在哪重叠；
    - `ambiguousLinks`：**指向**"两条线都有"那个名字、又**没带路径**的链接 —— 在 Obsidian
      里点它会命中哪一张是不确定的。这一项**能修**（`wiki compile --qualify-links`），
      所以它和上一条不同：上一条不用改，这一条要改；
    - `nearDuplicates`：`{'sameNode': [...], 'contained': [...]}` 两档，可信度差一个量级
      —— 见 `near_duplicate_titles`。
    """
    stems = {page['stem'] for page in pages}
    inbound = {stem: 0 for stem in stems}
    # 哪条线有哪些名字：下面判"跨线同名""二义链接"都要用，所以先算一次。
    lines_of = {}
    for page in pages:
        lines_of.setdefault(page['stem'], set()).add(page.get('dir', ''))
    ambiguous_names = {name for name, where in lines_of.items() if len(where) > 1}
    # **别名要归位到它那一页，否则那张页永远被报成孤儿。** 文件名是概念名的一个有损变换
    # （`:` `/ ? * " < > |` 换成 `_`，再截到 60 字符），而指向它的链接用的是**原名**：
    # `resolvable_names` 早就把别名算进"存在"了（所以断链是 0），但**入链计数**这里原来只认页码
    # —— 名字对不上，卡片那条链接既不计入链也不报断链，那一页于是在图里是孤岛。
    # （2026-10-01 实测：`[[Qwen3.5:9B]]` → `Qwen3.5_9B.md`，49,953 页里有 28 张。）
    alias_to_stem = {str(alias): page['stem']
                     for page in pages
                     for alias in (page.get('aliases') or [])
                     if str(alias) not in stems}

    def stem_of(name: str) -> str:
        return alias_to_stem.get(name, name)

    for name in card_links:                       # 卡片 → 概念，这是主要入链
        if not (name.endswith('.md') or '/' in name) and stem_of(name) in inbound:
            inbound[stem_of(name)] += 1
    broken, aspirational, empty, ambiguous_links = [], [], [], []
    for page in pages:
        # 走**保留原文**的那一份：判"消歧了没有"只有原文里有信息（归一化之后两种写法一样）
        for section, raw, name in raw_links_by_section(page['body']):
            if name in ambiguous_names and not is_line_qualified(raw):
                ambiguous_links.append({'page': page['stem'], 'dir': page.get('dir', ''),
                                        'target': name})
            if exists(name):
                if not (name.endswith('.md') or '/' in name) and stem_of(name) in inbound:
                    inbound[stem_of(name)] += 1
                continue
            entry = {'page': page['stem'], 'target': name, 'section': section}
            if any(section.startswith(prefix) for prefix in RELATED_SECTIONS):
                aspirational.append(entry)
            else:
                broken.append(entry)
        if len(page['body'].strip()) < MIN_BODY_CHARS:
            empty.append({'page': page['stem'], 'chars': len(page['body'].strip())})
    orphans = sorted(stem for stem, count in inbound.items() if count == 0)
    titles = {}
    for page in pages:
        # **同名要按线分组判**。两条线各有一张同名页是设计使然（用户 2026-10-10 要求两个
        # 概念命名空间分开），它不是"同名页"这一项要找的东西；真该报的是**同一条线里**
        # 撞了名字 —— 那会让 `[[名字]]` 在那一棵目录里就没有确定目标。
        titles.setdefault(page.get('dir', ''), {}).setdefault(
            page['title'] or page['stem'], []).append(page['stem'])
    duplicates = {}
    for _where, by_title in sorted(titles.items()):
        for title, stems in by_title.items():
            if len(stems) > 1:
                duplicates.setdefault(title, []).extend(stems)
    # **跨线同名另立一节**：它不是错误，是"这两条线在哪些概念上有重叠"——合并视图里
    # 唯一想看的那个数（2026-10-10 实测 36 个）。混进 `duplicateTitles` 的话，
    # 读的人会去"修"一个设计如此的东西。
    cross_line = sorted(ambiguous_names)
    return {'pages': len(pages), 'broken': broken, 'aspirational': aspirational,
            'orphans': orphans, 'empty': empty, 'duplicateTitles': duplicates,
            'crossLineSameName': cross_line,
            'ambiguousLinks': ambiguous_links,
            'degenerateFields': degenerate_fields(pages),
            'nearDuplicates': near_duplicate_titles(pages),
            'freshness': freshness(pages)}


# 概念页来源日期落后多少天算「停止更新」。
# 日报是每天跑的，wiki 是按需编译的——两者节奏本来就不同，所以阈值给宽一点。
STALE_AFTER_DAYS = 30


def freshness(pages: list, today=None) -> dict:
    """这套 wiki 的内容有多新：最新来源日期、落后天数、是否已停更。

    为什么要它：lint 原来只查死链/孤儿/空页/重复，而「知识库停止更新」是**另一种**
    失效——页面全都合法，但讲的全是上个月的事。2026-11-09 实测：来源停在
    2026-09-28，之后 6 周一条没进，而当时没有任何一项会报出来。用 11 月的自然问句
    去测召回只有 1/30 命中，看起来像内容质量差，实际是没编译。

    日期从 `sources` 的卡片名里取（`2026-09-28-标题`）。取不到日期的来源跳过——
    老格式没有日期前缀，把它们算成「最旧」会把结论带偏。
    """
    import datetime as _dt
    import re as _re
    dates = []
    for page in pages:
        for src in (page.get('sources') or []):
            m = _re.match(r'(\d{4}-\d{2}-\d{2})', str(src))
            if m:
                dates.append(m.group(1))
    if not dates:
        return {'latest': None, 'daysBehind': None,
                'staleAfterDays': STALE_AFTER_DAYS, 'stale': None,
                'datedSources': 0}
    latest = max(dates)
    base = today or _dt.date.today()
    try:
        behind = (base - _dt.date.fromisoformat(latest)).days
    except ValueError:
        return {'latest': latest, 'daysBehind': None,
                'staleAfterDays': STALE_AFTER_DAYS, 'stale': None,
                'datedSources': len(dates)}
    return {'latest': latest, 'daysBehind': behind,
            'staleAfterDays': STALE_AFTER_DAYS, 'stale': behind > STALE_AFTER_DAYS,
            'datedSources': len(dates)}


# 一个字段有 ≥ 这么多页、且某一个值占了 ≥ 这个比例，就当成"退化了"（等于没携带信息）
DEGENERATE_MIN_PAGES = 5
DEGENERATE_RATIO = 0.8


DUP_MIN_NAME = 8           # 规范化后短于这个长度的名字不参与判重
DUP_COVER_RATIO = 0.6      # 「一个包含另一个」时，短的那个至少要占长的这个比例
DUP_HUB_LIMIT = 5          # 短名字已经被这么多别的名字包含 → 它是枢纽，不是重复


def near_duplicate_titles(pages: list) -> dict:
    """同一件事被写成两个概念名的候选。**只报告，不自动去重。**

    返回两档，因为这两档的**可信度差一个量级**，混在一起报就是把判断推给读的人：

    - `sameNode`：**规范化之后同名**，也就是只差空格/连字符/大小写/英文复数尾
      （`GLM 5.1` vs `GLM-5.1`、`AI 编程` vs `AI编程`）。抽 24 组人工看过，24 组都是同一
      个节点。判据就是 `_utils.normalize_concept_name` —— 与 `compile_wiki
      --merge-duplicates` **同一份实现**，所以这份名单是那个工具真会合并的那些。
    - `contained`：一个名字是另一个**加了限定**（`Agent Harness` ⊂ `Agent Harness研讨会`）。
      人工抽样的精度大约一半：另有相当一部分是"主概念 vs 它的子话题"
      （`国家自然科学基金` / `国家自然科学基金申请书`），**不该合并**。清单给人看，别自动执行。

    ## 判据换过一次，旧的那条是被量掉的

    2026-09-28 之前用的是"最长公共子串 ≥5 字且占较短标题 ≥40%"。它在 5,062 张页、长中文
    新闻标题时是合理的，到 22,374 张页时**报出 424,697 组**：`AI Agent开发框架` 与
    `生物信息学LLM Agent综述` 共享 "Agent" 就算一对。抽 20 组复核，判据本身条条成立 ——
    也就是说问题在门槛，不在实现，而这个门槛已经分辨不出任何东西了。

    同一批抽样还否掉了另外两个方向，记在这里免得有人重走：

    - **继续用"长公共子串"**：`Claude Code 上下文窗口` 与 `Claude Code 联网能力` 共享
      "Claude Code" 六个字，可它们是同一个产品的**不同概念**。共享产品名不等于同一件事，
      这一类占了误报的大头，靠调比例参数分不开。
    - **"一个包含另一个"不加限制**：`DeepSeek` 被 `DeepSeek 融资`、`DeepSeek-V4 涨价`……
      一个个裹进去。这是**枢纽**（实测 `agent` 被 731 个名字包含、`模型` 643 个），不是重复。
      所以加了 `DUP_HUB_LIMIT`：短名字已经被 ≥5 个别名包含时，它当枢纽看待，不成对。
    """
    # **按目录分开比。** 两个概念目录是**两个知识库**（D-051），同一个名字两边各有一张页是
    # 设计使然、不是重复；`compile_wiki --merge-duplicates` 也是按目录跑的，永远动不了跨线的
    # 组。2026-09-28 实测：合并跑完后还剩 2 组（`AI 工具`、`GLORIA`）全是跨线的 —— 而报告
    # 写着"这些就是合并会合并的"，是句假话。跨线同名另有 `crossLineSameName` 那一节在报。
    named = sorted({(p.get('dir', ''), p['title'] or p['stem']) for p in pages})
    same, contained = [], []
    for where in sorted({w for w, _ in named}):
        by_norm = {}
        for w, name in named:
            if w != where:
                continue
            key = normalize_concept_name(name)
            if key:
                by_norm.setdefault(key, []).append(name)

        # **按 8-gram 分桶，而不是两两比。** 两档判据都要求"共享一个 ≥8 字的子串"（同名是
        # 全等，包含是共享短的那一个），所以只在共享 8-gram 的页之间比，**结果与全量两两比
        # 逐组相同**，只是不再做那 2.5 亿次注定失败的比较。分桶宽度必须 ≤ 判据的最小长度，
        # 改判据时这条要跟着改 —— `test/wiki_lint_test.py` 用随机数据对拍钉着它。
        index = {}
        for key in by_norm:
            if len(key) < DUP_MIN_NAME:
                continue
            for gram in {key[i:i + DUP_MIN_NAME] for i in range(len(key) - DUP_MIN_NAME + 1)}:
                index.setdefault(gram, []).append(key)

        # **枢纽计数**：某名字被多少个**同目录**的别的名字包含。用 8-gram 桶算，不是 O(n²)——
        # `k` 被 `other` 包含时 `k` 的前 8 个字必然是 `other` 的一个 8-gram，只看那个桶就够。
        hubs = {}
        for key in by_norm:
            if len(key) < DUP_MIN_NAME:
                continue
            head = key[:DUP_MIN_NAME]
            hubs[key] = sum(1 for other in index.get(head, [])
                            if other != key and key in other)

        # 第一档按**组**报，不按对：一个规范形可能有三四种写法
        # （`Academic Research Skills` / `AcademicResearchSkills` / `academic-research-skills`），
        # 报成两两配对会让人看不出它们是同一个节点。
        same += [sorted(set(raws)) for _, raws in sorted(by_norm.items())
                 if len(set(raws)) > 1]

        seen = set()
        for bucket in index.values():
            for i, left in enumerate(bucket):
                for right in bucket[i + 1:]:
                    pair = (left, right) if left <= right else (right, left)
                    if pair in seen:
                        continue      # 一对可能共享多个 8-gram，会落进多个桶
                    seen.add(pair)
                    short, long_ = pair
                    if len(short) < DUP_MIN_NAME or len(short) < DUP_COVER_RATIO * len(long_):
                        continue
                    if short not in long_ or hubs.get(short, 0) >= DUP_HUB_LIMIT:
                        continue
                    contained.append([by_norm[short][0], by_norm[long_][0]])
    same.sort()                 # 按名字排，不按规范形 —— 报告是给人看的
    contained.sort()
    return {'sameNode': same, 'contained': contained}


def degenerate_fields(pages: list) -> dict:
    """**退化字段**：取值几乎只有一种。

    实测：39 张概念页的 `topics` **全是「学术」**——上游那个主题分类器把最近这批语料
    全扔进一个桶（另一处独立测量：标题像新闻的 224 篇里 40 篇也被标成「学术」）。
    一个字段整列同一个值，看起来像"有元数据"，实际什么也没说；而**它会被照着信**。
    这条检查的作用不是修分类器（那是日报那条线的事），而是让这种退化**在页面上看得见**。
    """
    if len(pages) < DEGENERATE_MIN_PAGES:
        return {}
    out = {}
    # 只查**概念页上真有、而且"看起来像元数据"**的字段。别去查 `source`——概念页用的是复数
    # `sources`，查一个不存在的字段只会报出一句"(全空)"，那是拿噪音换注意力。
    for field in ('topic',):
        values = [str(page.get(field) or '').strip() for page in pages]
        values = [value for value in values if value]
        if not values:
            continue
        counts = {}
        for value in values:
            counts[value] = counts.get(value, 0) + 1
        top, count = max(counts.items(), key=lambda item: item[1])
        if count / len(pages) >= DEGENERATE_RATIO:
            out[field] = {'值': top, '页数': count, '总页数': len(pages)}
    return out


def resolvable_names(pages: list) -> set:
    """体检认为"指向它就算解析成功"的所有名字：页的 stem **加上别名**。

    `--merge-duplicates` 把 `GPT-5.6` 并进 `GPT 5.6` 时，就是靠 aliases 让旧链接不断的
    （实测库里 98 条），Obsidian 认它。体检要是不认，会把这些名字报成"还没建页、
    建议再跑 compile 提高 --limit" —— 而它们已经有页了，那是**误导**。
    """
    names = set()
    for page in pages:
        names.add(page['stem'])
        names |= set(page.get('aliases') or [])
    return names


def collect(pages_dir: str, card_dirs) -> list:
    pages = []
    for path in sorted(Path(pages_dir).glob('*.md')):
        if path.name == '00-Overview.md':      # 索引页不是概念，它引用的东西另算
            continue
        frontmatter, body = parse_frontmatter(path.read_text(encoding='utf-8'))
        raw_aliases = frontmatter.get('aliases') or []
        if isinstance(raw_aliases, str):
            raw_aliases = [x for x in raw_aliases.strip('[]').split(',')]
        pages.append({'stem': path.stem,
                      # 判重按目录分开比（两个目录是两个知识库），所以要记住这张页住哪儿
                      'dir': str(pages_dir),
                      'topic': compile_frontmatter_topic(frontmatter),
                      # `parse_frontmatter` 已经把外层引号拆掉了，**这里不能再剥一次**：
                      # `strip('"')` 会连名字**自己末尾**的引号一起吃掉，`AI 长出"手脚"` 变成
                      # `AI 长出"手脚` —— 然后它与卡片里那条链接差一个字符，永远匹配不上，
                      # 那页就被报成孤儿（2026-10-01 实测，49,953 页里 1 张）。
                      'title': str(frontmatter.get('title') or ''),
                      # **别名也算"指向这一页的名字"**：`--merge-duplicates` 把
                      # `GPT-5.6` 并进 `GPT 5.6` 时就是靠 aliases 让旧链接不断的，
                      # Obsidian 认它。体检不认的话，会把这些名字报成"还没建页、
                      # 建议再跑 compile" —— 而它们已经有页了。
                      'aliases': [str(a).strip() for a in raw_aliases],
                      'links': extract_links(body),
                      # 时效检查要看来源日期（`2026-09-28-标题` 这种卡片名）。
                      'sources': [str(x) for x in (frontmatter.get('sources') or [])],
                      'body': body})
    return pages


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    parser = argparse.ArgumentParser(description='知识库体检（本地，不联网、不调用模型）')
    # **默认体检全部概念页目录**（文章一个、聊天一个，见 `_utils.CONCEPT_DIRS`）。
    # 这条一旦只读一个，分出去的那一半就会"体检通过"——因为它根本没被看。
    parser.add_argument('--dir', action='append', default=[],
                        help='概念页目录（可重复；默认 %s）'
                             % '、'.join(VAULT_CONCEPT_DIRS))
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()

    dirs = args.dir or VAULT_CONCEPT_DIRS
    existing = [d for d in dirs if Path(d).exists()]
    if not existing:
        message = ('没有概念页（%s 都不存在）——先跑 article-notes / chat-notes，'
                   '再跑 wiki compile' % '、'.join(dirs))
        print(json.dumps({'success': False, 'code': 'WIKI_LINT_FAILED', 'error': message}, ensure_ascii=False)
              if args.json else message)
        return 1

    pages = [page for d in existing for page in collect(d, CARD_DIRS)]
    card_links = collect_cards(CARD_DIRS)
    # **链接可能指向材料，而不是卡片。** `## 来源` 指的是「这一页是从哪来的」：
    # 文章线指向 `002_Literature` 里的阅读笔记，聊天线指向 `Sources/Chat` 里的卡。
    # 只查卡片目录会把这类全报成断链——实测 1,950 条，而它们在 Obsidian 里都是好的
    # （两边文件名本来就不同：卡片保留完整标题，阅读笔记截到 50 字）。
    card_stems = collect_card_stems(tuple(CARD_DIRS) + MATERIAL_DIRS)
    resolvable = resolvable_names(pages)   # 只算一次（见下面那条注释）
    report = inspect(pages,

                     # **注意别把它写回 lambda 里**：闭包体是**调用时**求值的，
                     # 写在里面等于每条链接都重建一次全部页名的集合 —— 实测文章线
                     # （3,623 页）因此要 9 分 29 秒，聊天线（1,527 页）只要 3.2 秒。
                     # 提出来算一次之后是同一条线的秒级。
                     lambda name: resolve(name, resolvable, CARD_DIRS, card_stems),
                     card_links)
    report['success'] = True
    report['pagesDir'] = existing
    report['cardLinks'] = len(card_links)
    # **这一趟体检的是哪条线**：读的人（助手的 `wiki_health`）要按线分栏报，而它原来是从
    # 路径里找 `Chat` 这个词猜的 —— 两条线各自一个根之后聊天线很可能不再叫 `Chat`，
    # 于是它会**把聊天线报成文章线**，且不报错。所以由这一侧给出（认不出线就给 null）。
    lines = [line_for_concept_dir(d) for d in existing]
    report['line'] = lines[0] if len(set(lines)) == 1 else None
    report['lineLabel'] = line_label(report['line'])

    if args.json:
        emit(report, indent=2)
        return 0

    print('概念页 %d 张（卡片侧入链 %d 条）' % (report['pages'], report['cardLinks']))
    # 时效放最前面：它决定后面所有数字还有多少意义（一套停更两个月的 wiki，
    # 死链为 0 也不值得高兴）。
    _fr = report.get('freshness') or {}
    if _fr.get('latest'):
        _flag = '**已停更**' if _fr.get('stale') else '正常'
        print('内容时效：最新来源 %s，落后 %s 天（阈值 %s 天）— %s'
              % (_fr['latest'], _fr.get('daysBehind'), _fr.get('staleAfterDays'), _flag))
        if _fr.get('stale'):
            print('  → 之后的新文章没进 wiki：跑一次 wiki compile 补上，'
                  '否则用它测召回只会得到"内容不好"的错觉')
    elif _fr.get('datedSources') == 0:
        print('内容时效：来源里没有日期前缀，无法判断（老格式卡片）')
    if report['broken']:
        print('\n**断链 %d 条**（指向不存在的卡片——卡片删了或改名了）：' % len(report['broken']))
        for item in report['broken'][:10]:
            print('  %s → %s' % (item['page'], item['target']))
        print('  改名字就统一，删掉了就把那行去掉')
    if report['orphans']:
        print('\n孤儿页 %d 张（连卡片都没提到过它）：' % len(report['orphans']))
        for name in report['orphans'][:10]:
            print('  %s' % name)
        print('  多半意味着它已经不被任何来源支持了')
    if report['empty']:
        print('\n空页 %d 张（没有定义或要点）：' % len(report['empty']))
        for item in report['empty'][:10]:
            print('  %s（%d 字）' % (item['page'], item['chars']))
        print('  重新跑一次 wiki compile 通常就好了（那次模型返回不完整）')
    if report['duplicateTitles']:
        print('\n同名页 %d 组（**同一条线内**撞了名字）：' % len(report['duplicateTitles']))
        for title, stems in list(report['duplicateTitles'].items())[:5]:
            print('  %s ← %s' % (title, '、'.join(stems)))
    if report.get('crossLineSameName'):
        # 不当成问题报：两条线各留一张同名页是设计（用户要求两个命名空间分开）。
        # 列出来是因为"哪些概念两条线都有"本身有信息量，而它**只能从这里看到**。
        print('\n两条线都有的概念 %d 个（**设计如此，不用改**）：%s'
              % (len(report['crossLineSameName']), '、'.join(report['crossLineSameName'][:12])))
        print('  在 Obsidian 里这些名字的裸链接是**二义的**（官方：可能命中的不是你想要的'
              '那一张）。要精确指着某一条线就用带路径的链接 `[[Wiki/Concepts/名字]]`')
    if report.get('ambiguousLinks'):
        rows = report['ambiguousLinks']
        pages_hit = len({r['page'] for r in rows})
        print('\n**二义的链接 %d 条**（指向"两条线都有"的名字、又没带路径；%d 张页）：'
              % (len(rows), pages_hit))
        for item in rows[:5]:
            print('  %s → [[%s]]' % (item['page'], item['target']))
        print('  修：`weflow-cli wiki compile --qualify-links`（本地重写、不调模型；'
              '先加 `--dry-run` 看条数）')
    if report['aspirational']:
        names = sorted({item['target'] for item in report['aspirational']})
        print('\n还没建页的相关概念 %d 个（**扩张候选，不是错误**）：%s'
              % (len(names), '、'.join(names[:12])))
        print('  想要它们就再跑 wiki compile（提高 --limit），或把它们当下一步的线索')
    near = report.get('nearDuplicates') or {}
    if near.get('sameNode'):
        # 这一档是**可以直接执行的**：判据与 `compile_wiki --merge-duplicates` 是同一份实现，
        # 所以名单上的每一组都是那个工具真会合并的。
        print('\n同一个节点的不同写法 %d 组（规范化后同名，`wiki compile --merge-duplicates` '
              '会合并的就是这些）：' % len(near['sameNode']))
        for group in near['sameNode'][:5]:
            print('  %s' % ' ／ '.join(n[:30] for n in group))
        print('  想合并就跑 `wiki compile --merge-duplicates`（先 `--dry-run` 看名单）')
    if near.get('contained'):
        print('\n一个名字是另一个加了限定 %d 组（**线索，不是结论**）：' % len(near['contained']))
        for pair in near['contained'][:5]:
            print('  %s ／ %s' % (pair[0][:30], pair[1][:30]))
        print('  人工抽样大约一半是真重复，另一半是"主概念 vs 它的子话题"'
              '（`国家自然科学基金` / `国家自然科学基金申请书`）——那些不该合并，删哪张由人定')
    if report.get('degenerateFields'):
        print('\n退化字段（整列几乎同一个值，等于没携带信息）：')
        for field, info in report['degenerateFields'].items():
            print('  %s: %s（%s/%s 页）' % (field, info['值'], info['页数'], info.get('总页数', report['pages'])))
        print('  多半是上游分类器把整批语料扔进了一个桶——不改分类器的话，别信这个字段')
    if not any((report['broken'], report['orphans'], report['empty'], report['duplicateTitles'],
                report.get('ambiguousLinks'))):
        print('\n没有需要修的问题（断链/孤儿/空页/同名/二义链接）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
