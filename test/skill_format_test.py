"""Skill 头部格式守卫（2027-01，WF27-03）：内置技能与外部分发样本并存，正文必须逐字一致。

背景（2027 年度执行包，2026-12-31 基线 76dffbf）：内置加载器读 frontmatter 的顶层 `triggers` 与
`version`（`test/assistant-skills.test.ts` 钉住）；而 agentskills 0.1.1 的 `agentskills validate`
不认识这两个顶层扩展字段，原文件会报 `Unexpected fields in frontmatter: triggers, version`。
处理方式：内置 `skills/weflow-cli/SKILL.md` 不动；另发一份外部分发样本
`examples/skill-external/weflow-cli/SKILL.md`，把触发场景写进 description、版本放进
`metadata.version`，**Markdown 正文逐字不变**。本文件守住：
  1. 外部样本满足 agentskills 的字段约束（离线最小校验器，带正/反对照）；
  2. 内置文件恰好被报 `triggers, version` 两个意外字段（证明校验器是活的，不是空转）；
  3. 内置的 triggers / version 仍读得到（防止有人为了让外部校验通过而删掉内置头部）；
  4. 两份正文逐字一致，metadata.version == 内置 version，样本附 MIT LICENSE。
"""
from __future__ import annotations

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
INTERNAL = ROOT / 'skills' / 'weflow-cli' / 'SKILL.md'
EXTERNAL = ROOT / 'examples' / 'skill-external' / 'weflow-cli' / 'SKILL.md'

# agentskills 规范允许的顶层 frontmatter 字段（0.1.1 校验器按此拒绝未知顶层字段）
ALLOWED_TOP = {'name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'}
NAME_RE = re.compile(r'^[a-z0-9]+(-[a-z0-9]+)*$')


def split_skill(text: str):
    """→ (frontmatter 原文, 正文)。要求以 --- 围栏开头。"""
    assert text.startswith('---\n'), 'SKILL.md 必须以 --- frontmatter 开头'
    end = text.find('\n---\n', 4)
    assert end > 0, 'SKILL.md 缺少结束的 --- 围栏'
    return text[4:end], text[end + 5:]


def parse_frontmatter(raw: str) -> dict:
    """最小 YAML 子集：顶层 key: value / 缩进列表 / 缩进映射。只够解析这两种 SKILL.md。"""
    out: dict = {}
    lines = raw.split('\n')
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith('#'):
            i += 1
            continue
        assert not line.startswith(' '), '顶层出现意外缩进：%r' % line
        key, sep, value = line.partition(':')
        assert sep, 'frontmatter 行不是 key: value：%r' % line
        key = key.strip()
        value = value.strip()
        if value:
            out[key] = value.strip('"\'')
            i += 1
            continue
        block = []
        i += 1
        while i < len(lines) and (lines[i].startswith(' ') or not lines[i].strip()):
            block.append(lines[i])
            i += 1
        items = [b.strip()[2:].strip().strip('"\'') for b in block if b.strip().startswith('- ')]
        if items:
            out[key] = items
        else:
            mapping = {}
            for b in block:
                if not b.strip():
                    continue
                k, _, v = b.strip().partition(':')
                mapping[k.strip()] = v.strip().strip('"\'')
            out[key] = mapping
    return out


def validate_external(frontmatter: dict) -> list:
    """按 agentskills 0.1.1 的字段约束做离线最小校验；返回问题列表（空 = 通过）。"""
    problems = []
    extra = sorted(k for k in frontmatter if k not in ALLOWED_TOP)
    if extra:
        problems.append('Unexpected fields in frontmatter: ' + ', '.join(extra))
    name = frontmatter.get('name')
    if not isinstance(name, str) or not NAME_RE.match(name) or len(name) > 64:
        problems.append('name 必须是 1-64 位小写字母/数字/连字符（且与目录名一致）')
    desc = frontmatter.get('description')
    if not isinstance(desc, str) or not desc.strip() or len(desc) > 1024:
        problems.append('description 必须是 1-1024 字符的非空字符串')
    meta = frontmatter.get('metadata')
    if meta is not None:
        if not isinstance(meta, dict) or not all(isinstance(v, str) for v in meta.values()):
            problems.append('metadata 必须是字符串到字符串的映射')
    return problems


class SkillFormatTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.internal_text = INTERNAL.read_text(encoding='utf-8')
        cls.external_text = EXTERNAL.read_text(encoding='utf-8')
        cls.in_raw, cls.in_body = split_skill(cls.internal_text)
        cls.ex_raw, cls.ex_body = split_skill(cls.external_text)
        cls.in_fm = parse_frontmatter(cls.in_raw)
        cls.ex_fm = parse_frontmatter(cls.ex_raw)

    def test_external_sample_passes_agentskills_rules(self):
        self.assertEqual(validate_external(self.ex_fm), [],
                         '外部分发样本应通过 agentskills 字段约束（skills-ref 0.1.1 实测通过）')
        self.assertEqual(self.ex_fm['name'], 'weflow-cli')
        self.assertEqual(self.ex_fm['name'], EXTERNAL.parent.name, 'name 应与目录名一致')

    def test_internal_is_reported_only_for_the_two_extension_fields(self):
        # 反/正对照：验证器必须恰好报出 triggers、version —— 既证明它活着，也锁住"内置文件为何不通过"
        self.assertEqual(validate_external(self.in_fm),
                         ['Unexpected fields in frontmatter: triggers, version'])
        # 且它确实是"扩展字段"而不是格式坏：去掉后应通过
        stripped = {k: v for k, v in self.in_fm.items() if k not in ('triggers', 'version')}
        self.assertEqual(validate_external(stripped), [])

    def test_internal_triggers_and_version_are_still_loaded(self):
        # 内置头部不能被覆盖/删改：内置加载器读 triggers 与 version（assistant-skills.test.ts 同一事实）
        self.assertEqual(self.in_fm.get('triggers'),
                         ['weflow-cli', '微信聊天记录', '公众号日报', '微信知识库', 'wechat export'])
        self.assertEqual(self.in_fm.get('version'), '1.1.0')

    def test_external_header_carries_triggers_and_version_in_allowed_places(self):
        self.assertNotIn('triggers', self.ex_fm, '外部头部不许出现顶层 triggers')
        self.assertNotIn('version', self.ex_fm, '外部头部不许出现顶层 version')
        self.assertEqual(self.ex_fm.get('metadata', {}).get('version'), self.in_fm.get('version'),
                         'metadata.version 应与内置 version 同值')
        desc = self.ex_fm.get('description', '')
        for keyword in ('微信', 'WeChat', '日报'):
            self.assertIn(keyword, desc, '外部 description 应包含触发场景关键词：%s' % keyword)

    def test_bodies_are_byte_identical(self):
        self.assertEqual(self.ex_body, self.in_body, '内外两份 SKILL.md 的 Markdown 正文必须逐字一致')
        self.assertGreater(len(self.in_body), 2000)
        self.assertIn('## 选路（先选对入口）', self.in_body)

    def test_external_sample_ships_mit_license(self):
        lic = EXTERNAL.parents[1] / 'LICENSE'
        self.assertTrue(lic.is_file(), '外部样本应附 MIT LICENSE（原版权声明保留）')
        text = lic.read_text(encoding='utf-8')
        self.assertIn('MIT', text)
        self.assertIn('Copyright', text)


class SkillFilesTrackedTests(unittest.TestCase):
    def test_new_docs_and_sample_are_not_gitignored(self):
        # 2026-12-31 踩过：.gitignore 的 `*.md` 把 docs/SKILL_FORMAT.md 与
        # examples/skill-external/weflow-cli/SKILL.md 挡在 git 之外（本地文件在、CI 检出没有，
        # doc-links 与 skill_format_test 都会红）。在 git 仓库里要求两份文件未被忽略且已跟踪。
        import subprocess
        root = ROOT
        if not (root / '.git').exists() and not (root / '.git').is_file() and not subprocess.run(
                ['git', '-C', str(root), 'rev-parse', '--git-dir'], capture_output=True).returncode == 0:
            self.skipTest('不在 git 仓库内')
        for rel in ('docs/SKILL_FORMAT.md', 'examples/skill-external/weflow-cli/SKILL.md'):
            ignored = subprocess.run(['git', '-C', str(root), 'check-ignore', '-q', rel])
            self.assertNotEqual(ignored.returncode, 0, f'{rel} 被 .gitignore 忽略了（CI 检出会没有这个文件）')
            tracked = subprocess.run(['git', '-C', str(root), 'ls-files', '--error-unmatch', rel], capture_output=True)
            self.assertEqual(tracked.returncode, 0, f'{rel} 没有被 git 跟踪（git add 漏了）')


if __name__ == '__main__':
    unittest.main()
