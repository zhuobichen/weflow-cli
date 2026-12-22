# -*- coding: utf-8 -*-
"""issue #20：`search_chats` 在"没有卡片索引"的机器上必然失败，且用户只看到「退出码 1」。

两层原因，各有一条断言：

1. **索引没人建**。`route_cards.py ask` 原来要求先手动 `build`；而 `search_chats` 是升级后
   就会用到的助手工具，新装/刚升级的机器上必然 exit 1。现在缺索引就自己建（0.9 秒、只读本地库、
   不出网）。
2. **原因被丢掉**。脚本把"还没有卡片索引，先跑 …"打到 stderr，而工具层有条正确的规则
   （"不带异常字样的 stderr 不当原因"，防进度条冒充原因），于是这句话被丢掉，只剩退出码。
   现在失败走 `_cli.fail` 的结构化信封，`pythonBridge` 在退出码非 0 时也会先读信封里的 `error`。

**不出网**：全部用 `--keyword`，那条路不问 Jev（`--yes` 才出网）。
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))

import route_cards as rc  # noqa: E402


class _Cap(io.StringIO):
    """StringIO 没有 `reconfigure`，而 `main()` 开头会调它（把输出钉成 UTF-8）。"""

    def reconfigure(self, *args, **kwargs):
        return None


def run_main(argv):
    """跑一次 `main()`，返回 (退出码, stdout, stderr)。"""
    out, err = _Cap(), _Cap()
    code = 0
    old = sys.argv
    sys.argv = ['route_cards.py'] + argv
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                rc.main()
            except SystemExit as exc:      # 旧路径仍可能抛
                code = int(exc.code or 0)
    finally:
        sys.argv = old
    return code, out.getvalue(), err.getvalue()


def last_json(text):
    for line in reversed([l for l in text.splitlines() if l.strip()]):
        if line.lstrip().startswith('{'):
            return json.loads(line)
    return None


class CardsIndexTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='rc-cards-')
        self.old_path = rc.CARDS_PATH
        rc.CARDS_PATH = os.path.join(self.tmp, 'cards', 'sessions.json')
        # 这些用例只验证「缺索引自动建 / 已有索引不重建」的流程，不依赖本机微信库；
        # CI 没有真实配置，所以把建索引与本地检索替换成合成实现（hermetic）。
        self._old_build = rc.build_cards
        self._old_count = rc.count_hits
        self._synthetic_cards = {
            'built_at': '2026-01-01 00:00:00', 'source': 'synthetic',
            'sessions': 1, 'messages': 1,
            'cards': [{'id': 1, 'kind': 'private', 'label': '示例会话',
                       'messages': 1, 'span_days': 0, 'last_days_ago': 0.1}],
        }
        rc.build_cards = lambda *a, **k: self._synthetic_cards
        rc.count_hits = lambda config, terms: {t: {} for t in terms}

    def tearDown(self):
        rc.CARDS_PATH = self.old_path
        rc.build_cards = self._old_build
        rc.count_hits = self._old_count
        for root, dirs, files in os.walk(self.tmp, topdown=False):
            for name in files:
                os.unlink(os.path.join(root, name))
            for name in dirs:
                os.rmdir(os.path.join(root, name))
        os.rmdir(self.tmp)

    def test_missing_index_is_built_on_demand(self):
        self.assertFalse(os.path.exists(rc.CARDS_PATH), '一开始不该有索引')
        code, out, _err = run_main(['ask', '随便一个问题', '--keyword', '的', '--json', '--per-card', '1'])
        self.assertTrue(os.path.isfile(rc.CARDS_PATH), '缺索引时应当自己建一份')
        self.assertEqual(code, 0, '建完应当继续跑完这次查询：%s' % out[-300:])
        payload = last_json(out)
        self.assertIsNotNone(payload, 'stdout 里必须有 JSON：%r' % out[-300:])
        self.assertTrue(payload.get('success'))
        self.assertIn('ranked', payload)

    def test_an_existing_index_is_not_rebuilt(self):
        # 正对照：别每次都重建（那是白花 0.9 秒，还会把索引写热）
        os.makedirs(os.path.dirname(rc.CARDS_PATH), exist_ok=True)
        with open(rc.CARDS_PATH, 'w', encoding='utf-8') as fh:
            fh.write(json.dumps({'sessions': 0, 'messages': 0, 'cards': []}))
        before = os.stat(rc.CARDS_PATH).st_mtime_ns
        run_main(['ask', '随便一个问题', '--keyword', '的', '--json', '--per-card', '1'])
        self.assertEqual(os.stat(rc.CARDS_PATH).st_mtime_ns, before, '已有索引时不该重建')

    def test_failure_is_a_structured_envelope_not_a_bare_exit_code(self):
        # 造一个必定失败的场景：卡片建不出来（把配置指向不存在的消息库）
        old_build = rc.build_cards
        rc.build_cards = lambda *a, **k: (_ for _ in ()).throw(RuntimeError('库不可用'))
        try:
            code, out, _err = run_main(['ask', '随便一个问题', '--keyword', '的', '--json'])
        finally:
            rc.build_cards = old_build
        self.assertEqual(code, 1)
        payload = last_json(out)
        self.assertIsNotNone(payload, '失败也必须在 stdout 给结构化原因：%r' % out[-300:])
        self.assertFalse(payload.get('success'))
        self.assertIn('库不可用', payload.get('error', ''))
        self.assertEqual(payload.get('code'), 'CARDS_BUILD_FAILED')


if __name__ == '__main__':
    unittest.main()
