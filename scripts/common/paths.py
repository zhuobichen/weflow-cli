"""概念目录/线路约定与输出根目录（WP4 从 scripts/_utils.py 拆出）。

`_utils.py` 继续 re-export 全部名字；`output_root` 的仓库根按 __file__ 上溯三层（scripts/common/paths.py）。
"""
from __future__ import annotations

import os

# 知识页住在哪几个目录（**Vault 相对路径**）。**分成两个是有意的**：用户明确要求
# 聊天知识库与公众号文章知识库分开（2026-09-27），所以是"一条线一个目录"而不是混在一起。
# 顺序即展示顺序：文章在前。
#
# 读的一方（`wiki_lint` / `vault_search` / `vault_rag` / 助手的 `search_knowledge`）
# 都要把**两个都读**，否则新分出去的那一半会静默地搜不到——而这个仓库已经因为
# "同一个事实写在两处"栽过好几次，所以 TS 那边有一份平行的列表，有测试钉住两者一致。
#
# 这一层是 2026-10-10 立的：用户要求两条线**各自一棵树**（不只是同根下的两个子目录），
# 而"一串 Vault 相对路径"这个形状把"共用一个根"写死了 ⇒ 改值不够、得先改形状。
# 现在两条线的根**仍然相同**（物理迁移还没做），所以下面这层只是把形状立起来；
# 迁移时只改 `root` 的值，不再动形状。**唯一源头**：`CONCEPT_DIRS` 由它派生，
# 图谱那两处曾经的硬编码也改读它。
KNOWLEDGE_LINES = (
    # (线 id, 根, 线内的概念目录)
    ('wiki', 'output/wechat-vault', 'Wiki/Concepts'),
    ('chat', 'output/wechat-vault', 'Chat/Concepts'),
)


def concept_dirs():
    """所有线的概念目录（Vault 相对路径），顺序即展示顺序：文章在前。"""
    return tuple(concepts for _line, _root, concepts in KNOWLEDGE_LINES)


CONCEPT_DIRS = concept_dirs()


def line_for_concept_dir(path):
    """给一个概念目录（任意写法）→ 线 id；认不出就返回 None（**不猜**）。

    认不出是正常情形（`wiki compile --output` 可以指到库外的任意目录），
    调用方要按"没有线"处理，而不是当成某条线。
    """
    try:
        target = os.path.normcase(os.path.abspath(str(path)))
    except Exception:
        return None
    for line_id, root, concepts in KNOWLEDGE_LINES:
        if target == os.path.normcase(os.path.abspath(os.path.join(root, concepts))):
            return line_id
    return None


# 线的展示名。**只此一份**：图谱的提示、体检的报告、助手的输出都取它，各写一句
# "文章线/聊天线"的后果是改词那天只改到一半，而没有任何东西会红。
LINE_LABELS = {'wiki': '文章线', 'chat': '聊天线'}

# 主键的分隔符。选 `:` 是因为**概念页的文件名里不可能有它**（Windows 禁止，
# `compile_wiki` 也会把它换成 `_`）—— 主键要能被原样切回 (线, 名字)，
# 这个判据就必须没有二义。改成 `-` 或 `_` 都会把 `AI-Agent` 这类名字切错，
# 而症状是"图谱里两个节点凭一个错名字连上了"，不报错。
LINE_SEP = ':'


def line_for_relative_concepts(relative):
    """给一个**库内相对**概念目录（`Wiki/Concepts`）→ 线 id；认不出返回 None（**不猜**）。

    与 `line_for_concept_dir` 的分工：那个比的是**绝对路径**（适合已经知道库根的调用方）；
    这个只比对清单里那串相对路径 —— 测试里的临时库、或 `--vault` 指到别处时库根对不上，
    但"`Chat/Concepts` 属于聊天线"这一层仍然成立。
    """
    def norm(p):
        return os.path.normcase(str(p).replace('/', os.sep).replace('\\', os.sep))
    for line_id, _root, concepts in KNOWLEDGE_LINES:
        if norm(concepts) == norm(relative):
            return line_id
    return None


def line_concepts_path(line_id):
    """线 id → 它的概念目录（**库内相对路径**，`Wiki/Concepts`）；认不出返回 None。"""
    for lid, _root, concepts in KNOWLEDGE_LINES:
        if lid == line_id:
            return concepts
    return None


def concept_link_target(line_id, name, other_line_names=()):
    """渲染一个概念链接该写成什么目标。

    **只在"另一条线也有这个名字"时才带路径**（`Chat/Concepts/DeepSeek|DeepSeek`）：
    两条线同名时裸 `[[DeepSeek]]` 在 Obsidian 里是二义的（官方判据：会 deterministic
    解析，但不保证命中你想要的那张），所以给目标带上路径、用 `|` 保住显示文本。
    只属于一条线的名字**一个字节都不动** —— 否则 4.9 万张页里绝大多数链接都要白重写
    一遍，而那样改出来的 diff 没人看得完。
    """
    if name in other_line_names:
        concepts = line_concepts_path(line_id)
        if concepts:
            return '%s/%s|%s' % (concepts, name, name)
    return name


def link_target_name(raw):
    """`[[…]]` 里抓到的那一串 → 概念名。**解析只此一份。**

    `[[Chat/Concepts/DeepSeek|DeepSeek]]` → `DeepSeek`。各处自己写 `split('|')` 的话，
    漏掉一处那处的边就整条丢掉，而图里少一条边不报错。

    **改动面越小越好**：只切掉 `|显示文本`，并且**只对带线路径的那些**再去掉前缀。
    其余一律原样返回 —— 这个函数的上游既有"概念名"也有"卡片名"，随手多切一刀就会
    改掉既有行为：

    - 别切 `#`：这个库里的概念名**真的带 `#`**（`#GPT6`、`Erdős#1026`）。切了它们会被
      当成别的名字，指向它们的边整条消失（2026-10-10 实测少了 4 条边，而图里少边不报错）。
    - 别切 `.md`：`## 来源` 的卡片链接就写成 `[[名字.md]]`，`wiki_lint.resolve` 靠这个
      后缀把它分流到卡片目录。切了它，那一支就再也不走了。
    """
    name = str(raw or '').strip()
    if '|' in name:
        name = name.split('|', 1)[0].strip()      # `[[目标|显示文本]]` → 目标
    norm = name.replace('\\', '/')
    for _lid, _root, concepts in KNOWLEDGE_LINES:
        prefix = concepts + '/'
        if norm.startswith(prefix):
            norm = norm[len(prefix):]
            if norm.lower().endswith('.md'):      # 带路径的写法里才去后缀（我们自己写的那种）
                norm = norm[:-3]
            break
    return norm.strip()


def is_line_qualified(raw):
    """这条链接是不是**带了线的路径前缀**（`Wiki/Concepts/…` / `Chat/Concepts/…`）。

    体检用它区分"已经消歧过的链接"和"还是裸的二义链接"。
    """
    name = str(raw or '').strip()
    if '|' in name:
        name = name.split('|', 1)[0].strip()
    norm = name.replace('\\', '/')
    for _lid, _root, concepts in KNOWLEDGE_LINES:
        if norm == concepts or norm.startswith(concepts + '/'):
            return True
    return False


def sibling_concepts_dir(concept_dir):
    """同一个库里**另一条线**的概念目录；认不出线、或它不存在 → None。

    **两级**：两条线都是 `<库>/<线>/Concepts`，库根是 `concept_dir.parent.parent`。
    写成一级的话候选恒不存在（`<库>/Chat/Wiki/Concepts`）—— 于是"另一条线没有这个名字"
    永远成立，链接不会带路径，而 Obsidian 里那条裸链接就**悄悄**变成二义的。
    2026-09-27 那段同样的两级路径就是这么栽过一次（写在已删掉的那个函数的注释里）。

    认线用**路径尾两段**而不是绝对路径（`line_for_relative_concepts`）：测试里的临时库、
    或者用户把库根换了地方，尾两段仍然是 `Chat/Concepts` ⇒ 认得出；用绝对路径的话
    只有仓库里那两个真实根才认得出，别的地方会安静地退化成"没有另一条线"。
    """
    norm = str(concept_dir).replace('\\', '/').rstrip('/')
    parts = [p for p in norm.split('/') if p]
    if len(parts) < 2:
        return None
    my_line = line_for_relative_concepts('/'.join(parts[-2:]))
    if not my_line:
        return None                       # 库外的目录：那里没有"另一条线"
    root = os.path.dirname(os.path.dirname(norm))
    for line_id, _r, concepts in KNOWLEDGE_LINES:
        if line_id == my_line:
            continue
        candidate = os.path.join(root, *concepts.split('/'))
        if os.path.isdir(candidate):
            return candidate
    return None


def concept_names(concept_dir):
    """那个目录里的概念名（文件名去掉 `.md`）。读不出来就返回空集（不猜）。"""
    try:
        return {f[:-3] for f in os.listdir(str(concept_dir)) if f.endswith('.md')}
    except OSError:
        return set()


class LinkNamer:
    """把概念名渲染成链接目标 —— **跨线同名时才带路径**，其余原样。

    为什么要一个对象而不是每处写一句：**渲染点有三处**（模型建页、零模型建页、索引表），
    各写一份的话漏一处就会在库里留下一批裸的二义链接，而它只在有人跑 `wiki lint` 时
    才看得见。判断"要不要带路径"只需要另一条线的**文件名集合**，所以构造一次就够。
    """

    def __init__(self, line_id, other_names=()):
        self.line_id = line_id or ''
        self.other_names = set(other_names)

    @classmethod
    def for_out_dir(cls, out_dir):
        """按输出目录定线，并顺手把另一条线的名字读出来（一次 listdir）。

        认线用**路径尾两段**（`Chat/Concepts`），所以测试里的临时库、或库根换了地方都认得出。
        认不出线（`--output` 指到库外的任意目录）时 **`line_id` 为空 → 一律渲染成裸名字**：
        那是"库外目录"的既有行为，而不是按猜出来的线写一堆带路径的链接。
        """
        parts = [p for p in str(out_dir).replace('\\', '/').rstrip('/').split('/') if p]
        line_id = line_for_relative_concepts('/'.join(parts[-2:])) if len(parts) >= 2 else None
        if not line_id:
            return cls('', ())
        sibling = sibling_concepts_dir(out_dir)
        return cls(line_id, concept_names(sibling) if sibling else ())

    def __call__(self, name):
        if not self.line_id:
            return name
        return concept_link_target(self.line_id, name, self.other_names)


def concept_key(line_id, name):
    """线 id + 概念名 → 跨线唯一的主键。

    **为什么需要**：两条线各有一张同名页是设计使然（用户 2026-10-10 要求两个概念
    命名空间分开），而图谱的主键原来就是文件 stem ⇒ 两棵目录里的 `DeepSeek` 是
    **同一个键**。2026-10-10 实测：合并图里 49,956 个节点里有 36 组撞键，前端
    `new Map(NODES.map(n => [n.id, n]))` 会静默只留一个 —— 节点数看着对，少掉的那个
    却点不到。同名的两页靠这个键分开。
    """
    return '%s%s%s' % (line_id, LINE_SEP, name)


def split_concept_key(key):
    """主键 → (线 id, 名字)；**认不出线就返回 `(None, 原样)`，不猜**。

    兼容没有线前缀的旧主键（认不出线的情形），调用方按"没有线"处理。
    """
    line_id, sep, name = str(key).partition(LINE_SEP)
    if not sep or line_id not in LINE_LABELS:
        return None, str(key)
    return line_id, name


def line_label(line_id):
    """线 id → 展示名；认不出返回 None（调用方自己决定"无线"怎么写）。"""
    return LINE_LABELS.get(line_id)


def output_root():
    """可写的输出根目录（`output/`）。

    为什么需要它：全局安装时（Linux 的 /usr/lib/node_modules、macOS 的
    /usr/local/lib）包目录属于 root，往里面写 `output/` 会直接 PermissionError。
    Windows 上全局包在用户目录下，所以这个问题只在类 Unix 系统上暴露。

    顺序：
      1. `WEFLOW_OUTPUT_DIR`（显式指定，测试与定制都用它）；
      2. 仓库/包根下的 `output/`——**可写时保持原位置**，老用户路径不变；
      3. 都不可写就退回 `~/.weflow-cli/output`。
    """
    import pathlib as _pathlib
    env = os.environ.get('WEFLOW_OUTPUT_DIR')
    if env:
        target = _pathlib.Path(env).expanduser()
        target.mkdir(parents=True, exist_ok=True)
        return str(target)
    repo = _pathlib.Path(__file__).resolve().parent.parent.parent / 'output'
    try:
        repo.mkdir(parents=True, exist_ok=True)
        probe = repo / '.write_probe'
        probe.write_text('', encoding='utf-8')
        probe.unlink()
        return str(repo)
    except OSError:
        fallback = _pathlib.Path.home() / '.weflow-cli' / 'output'
        fallback.mkdir(parents=True, exist_ok=True)
        return str(fallback)
