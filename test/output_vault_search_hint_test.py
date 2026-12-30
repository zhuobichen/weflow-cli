"""D3：`vault search` 默认文章线零命中时，只在聊天线确有可搜材料时提示切换。

判据：
- 只有人读文本 + `--line wiki`（默认） + 0 条 + 当前 `--type` 在聊天线确实找得到
  材料，才输出一条 `下一步`，只使用真实参数 `--line chat` / `--line all`；
- 文章线有命中、已经指定 chat/all、`--json`、聊天线没有材料（目录不存在/空/只有
  README）、`--type article`（聊天线没有文章）都不提示；
- JSON 形状不变，不新增字段。
"""
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('vault_search_line_hint', SCRIPTS / 'vault_search.py')
vs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(vs)


class _Capture(io.StringIO):
    def reconfigure(self, **kwargs):
        return None


class VaultSearchLineHintTests(unittest.TestCase):
    def build(self, tmp, *, chat=True, chat_readme_only=False):
        base = Path(tmp)
        vault = base / 'vault'
        biz = base / 'biz'
        wiki_concept = vault / 'Wiki' / 'Concepts' / '文章概念.md'
        wiki_concept.parent.mkdir(parents=True)
        wiki_concept.write_text('# 文章概念\n\n甲甲甲\n', encoding='utf-8')
        user_note = vault / '002_Literature' / '读书笔记.md'
        user_note.parent.mkdir(parents=True)
        user_note.write_text('# 读书笔记\n\n丁丁丁\n', encoding='utf-8')
        day = biz / datetime.now().strftime('%Y-%m-%d') / 'AI'
        day.mkdir(parents=True)
        (day / '某号-某篇.md').write_text(
            '---\ntitle: "某篇"\n---\n\n戊戊戊\n', encoding='utf-8')
        if chat:
            chat_concept = vault / 'Chat' / 'Concepts' / '聊天概念.md'
            chat_concept.parent.mkdir(parents=True)
            chat_concept.write_text('# 聊天概念\n\n乙乙乙\n', encoding='utf-8')
            card = vault / 'Sources' / 'Chat' / '会话-某群.md'
            card.parent.mkdir(parents=True)
            card.write_text('---\ntitle: "会话-某群"\n---\n丙丙丙\n', encoding='utf-8')
        if chat_readme_only:
            card_dir = vault / 'Sources' / 'Chat'
            card_dir.mkdir(parents=True, exist_ok=True)
            (card_dir / 'README.md').write_text('# 说明\n\n丙丙丙\n', encoding='utf-8')
        return str(vault), str(biz)

    def run_search(self, tmp, *extra, chat=True, chat_readme_only=False, tty_env='1'):
        vault, biz = self.build(tmp, chat=chat, chat_readme_only=chat_readme_only)
        argv = ['vault_search.py', '--vault', vault, '--biz-daily', biz, '--days', '3650']
        argv += list(extra)
        out, err = _Capture(), _Capture()
        env = {} if tty_env is None else {'WEFLOW_INTERNAL_HINT_TTY': tty_env}
        with redirect_stdout(out), redirect_stderr(err), patch.object(sys, 'argv', argv), \
                patch.dict(os.environ, env):
            if tty_env is None:
                os.environ.pop('WEFLOW_INTERNAL_HINT_TTY', None)
            vs.main()
        return out.getvalue().replace('\r\n', '\n'), err.getvalue()

    # ── 该提示的场景 ─────────────────────────────────────────
    def test_default_wiki_zero_with_chat_material_suggests_switching_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词')
        self.assertIn('找到 0 条', out)
        self.assertIn('文章线', out)
        self.assertIn('下一步', out)
        self.assertIn('--line chat', out)
        self.assertIn('--line all', out)

    def test_type_concept_zero_suggests_only_when_chat_concepts_exist(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--type', 'concept')
        self.assertIn('下一步', out)
        self.assertIn('--line chat', out)
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--type', 'concept', chat=False)
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)

    def test_type_note_zero_suggests_only_when_chat_cards_exist(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--type', 'note')
        self.assertIn('下一步', out)
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--type', 'note', chat=False)
        # 文章线笔记（读书笔记）存在，但聊天线没有聊天卡：切线不会有结果，不许提示
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)

    # ── 不该提示的场景（反例） ───────────────────────────────
    def test_positive_control_chat_line_query_really_finds_chat_material(self):
        """正向对照：`--line chat` 确实能搜到乙乙乙，证明"聊天线有材料"不是空判据。"""
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '乙乙乙', '--line', 'chat')
        self.assertIn('找到 1 条', out)
        self.assertIn('聊天概念', out)
        self.assertNotIn('下一步', out)

    def test_wiki_match_never_adds_line_hint(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '甲甲甲')
        self.assertIn('找到 1 条', out)
        self.assertIn('文章概念', out)
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)
        self.assertNotIn('--line all', out)

    def test_zero_on_chat_or_all_never_adds_line_hint(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '甲甲甲', '--line', 'chat')
        self.assertIn('找到 0 条', out)
        self.assertNotIn('下一步', out)
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--line', 'all')
        self.assertIn('找到 0 条', out)
        self.assertNotIn('下一步', out)

    def test_no_chat_material_means_no_hint(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', chat=False)
        self.assertIn('找到 0 条', out)
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)
        self.assertNotIn('--line all', out)
        self.assertNotIn('聊天线有', out)

    def test_chat_dir_with_only_readme_is_not_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', chat=False, chat_readme_only=True)
        self.assertIn('找到 0 条', out)
        self.assertNotIn('下一步', out)

    def test_piped_or_redirected_text_does_not_get_navigation(self):
        """CLI 桥标记非终端（WEFLOW_INTERNAL_HINT_TTY=0）时不追加导航；TTY 才给。"""
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', tty_env='0')
        self.assertIn('找到 0 条', out)
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', tty_env=None)
        self.assertIn('下一步', out, '没有接线时默认保留提示，不让旧调用方静默丢功能')

    def test_article_type_never_suggests_chat_line(self):
        """聊天线没有日报文章；--type article 时切 --line 也不会多出结果。"""
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--type', 'article')
        self.assertIn('找到 0 条', out)
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)

    # ── JSON 兼容 ────────────────────────────────────────────
    def test_json_output_stays_parseable_and_has_no_hint_or_new_fields(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, _err = self.run_search(tmp, '绝对不存在的词', '--json')
        payload = json.loads(out)
        self.assertEqual(set(payload), {'line', 'lineLabel', 'type', 'results'})
        self.assertEqual(payload['line'], 'wiki')
        self.assertEqual(payload['results'], [])
        self.assertNotIn('下一步', out)
        self.assertNotIn('--line chat', out)

    # ── 纯函数直测 ───────────────────────────────────────────
    def test_line_hint_helper_returns_empty_for_non_qualifying_inputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            vault, biz = self.build(tmp)
            self.assertEqual(
                vs.line_hint(vault, biz, 'all', 3650, 'wiki', 1),
                '', '有命中不给提示')
            self.assertEqual(
                vs.line_hint(vault, biz, 'all', 3650, 'wiki', 0, json_output=True),
                '', 'JSON 输出不给提示')
            self.assertEqual(
                vs.line_hint(vault, biz, 'all', 3650, 'wiki', 0, tty=False),
                '', '非终端文本不给提示')
            self.assertEqual(
                vs.line_hint(vault, biz, 'article', 3650, 'wiki', 0),
                '', '--type article 时聊天线没有文章')
            self.assertIn('--line chat',
                          vs.line_hint(vault, biz, 'all', 3650, 'wiki', 0))


if __name__ == '__main__':
    unittest.main()
