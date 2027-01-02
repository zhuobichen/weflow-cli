"""WF27-16 / D-293：Python 导出（HTML/MD）原子落盘回归。

旧实现 `with open(path, 'w')` 直接覆盖目标：写到一半失败会把上一次成功导出截成半截。
现在同目录临时文件 + `os.replace`；失败时删临时文件、旧文件原样保留。
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'export' / 'export_chat_html.py'
FIXTURE_BUILDER = ROOT / 'test' / 'fixtures' / 'make_synthetic_nt.py'


def load_module():
    spec = importlib.util.spec_from_file_location('export_chat_html_atomic_test', SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _has_sqlcipher() -> bool:
    try:
        import sqlcipher3  # noqa: F401
        return True
    except Exception:
        return False


class _ExportRunMixin:
    """真跑 export_chat_html.py（合成 SQLCipher 库 + 独立 HOME），不碰真实微信数据。"""

    @classmethod
    def setUpClass(cls):
        if not _has_sqlcipher():
            raise unittest.SkipTest('sqlcipher3 unavailable; synthetic NT fixture cannot be built')
        spec = importlib.util.spec_from_file_location('make_synthetic_nt_for_export', FIXTURE_BUILDER)
        cls.builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.builder)

    def make_fixture(self, name: str, talker: str, per_shard: int = 1) -> Path:
        root = self.dir / name
        self.builder.build(str(root), talker, per_shard=per_shard, shards=1)
        return root

    def run_export(self, root: Path, talker: str, out: Path, fmt: str = 'html',
                   extra=()):
        cfg = json.loads((root / '.weflow-cli' / 'config.json').read_text(encoding='utf-8'))
        args = [sys.executable, str(SCRIPT),
                '--db', cfg['ntDbPath'], '--key', cfg['ntKey'], '--salt', cfg['ntSalt'],
                '--talker', talker, '--name', '同名人', '--out', str(out), '--format', fmt, *extra]
        env = dict(os.environ, HOME=str(root), USERPROFILE=str(root), PYTHONIOENCODING='utf-8')
        for key in ('WEFLOW_DB_PATH', 'WEFLOW_NT_KEY', 'WEFLOW_NT_SALT', 'WEFLOW_TALKER',
                    'WEFLOW_EXPORT_NAME', 'WEFLOW_EXPORT_OUTPUT', 'WEFLOW_EXPORT_DATE',
                    'WEFLOW_EXPORT_LIMIT', 'WEFLOW_OUTPUT_DIR'):
            env.pop(key, None)
        return subprocess.run(args, env=env, capture_output=True, text=True,
                              encoding='utf-8', errors='replace')


class ExportAtomicWriteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ech = load_module()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='weflow-export-atomic-py-')
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def _tmp_leftovers(self):
        return [p.name for p in self.dir.iterdir() if p.name.endswith('.tmp')]

    def test_write_text_atomic_success_replaces_and_leaves_no_tmp(self):
        target = self.dir / 'chat.html'
        target.write_text('OLD', encoding='utf-8')
        self.ech._write_text_atomic(str(target), 'NEW CONTENT')
        self.assertEqual(target.read_text(encoding='utf-8'), 'NEW CONTENT')
        self.assertEqual(self._tmp_leftovers(), [])

    def test_write_text_atomic_failure_preserves_old_and_cleans_tmp(self):
        target = self.dir / 'chat.html'
        target.write_text('PREVIOUS SUCCESS', encoding='utf-8')
        with mock.patch.object(self.ech.os, 'replace', side_effect=OSError('disk full (simulated)')):
            with self.assertRaises(OSError):
                self.ech._write_text_atomic(str(target), 'HALF WRITTEN NEW')
        self.assertEqual(target.read_text(encoding='utf-8'), 'PREVIOUS SUCCESS', '失败不能覆盖上次成功文件')
        self.assertEqual(self._tmp_leftovers(), [], '失败后不留临时文件')

    def test_write_json_atomic_media_report_failure_preserves_old(self):
        target = self.dir / 'chat_media.json'
        target.write_text('{"old": true}', encoding='utf-8')
        with mock.patch.object(self.ech.os, 'replace', side_effect=OSError('busy (simulated)')):
            with self.assertRaises(OSError):
                self.ech._write_json_atomic(str(target), {'new': True})
        self.assertEqual(target.read_text(encoding='utf-8'), '{"old": true}')
        self.assertEqual(self._tmp_leftovers(), [])

    def test_markdown_export_failure_preserves_previous_md(self):
        out = self.dir / 'out'
        out.mkdir()
        name = self.ech.sanitize_filename('合成会话')
        old_md = out / f'{name}.md'
        old_md.write_text('# 上次成功导出\n\nOLD', encoding='utf-8')
        with mock.patch.object(self.ech.os, 'replace', side_effect=OSError('busy (simulated)')):
            with self.assertRaises(Exception):
                self.ech.write_markdown(str(out), name, [])
        self.assertEqual(old_md.read_text(encoding='utf-8'), '# 上次成功导出\n\nOLD', '旧 Markdown 必须保留')
        self.assertEqual([p.name for p in out.iterdir() if p.name.endswith('.tmp')], [])

    def test_markdown_export_success_writes_readable_md(self):
        out = self.dir / 'out'
        out.mkdir()
        name = self.ech.sanitize_filename('合成会话')
        md_path, _assets, _written, _assets_name = self.ech.write_markdown(str(out), name, [])
        text = Path(md_path).read_text(encoding='utf-8')
        self.assertIn('# ' + name, text)
        self.assertEqual([p.name for p in out.iterdir() if p.name.endswith('.tmp')], [])


class EmptyDateExportGuardTests(_ExportRunMixin, unittest.TestCase):
    """空日期：附件抽取/md 不能写空 HTML 覆盖旧网页；只有显式 HTML 才写空日期页。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='weflow-export-empty-date-')
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.root = self.make_fixture('home', 'wxid_alpha_synthetic', per_shard=1)
        self.out = self.dir / 'out'
        self.out.mkdir()
        self.old = self.out / '同名人.html'
        self.old.write_text('OLD WEBPAGE CONTENT', encoding='utf-8')

    def test_assets_only_empty_date_does_not_touch_old_html(self):
        r = self.run_export(self.root, 'wxid_alpha_synthetic', self.out, fmt='md',
                            extra=['--assets-only', '--assets-dir', str(self.out / 'a_assets'), '--date', '1999-01-01'])
        self.assertNotEqual(r.returncode, 0, '空日期没有消息，应失败退出')
        self.assertEqual(self.old.read_text(encoding='utf-8'), 'OLD WEBPAGE CONTENT', '旧网页必须逐字节不变')
        self.assertEqual(sorted(p.name for p in self.out.glob('*.html')), ['同名人.html'])
        self.assertEqual(list(self.out.glob('*.md')), [], '附件抽取不该写正文')

    def test_markdown_empty_date_writes_nothing_and_fails(self):
        r = self.run_export(self.root, 'wxid_alpha_synthetic', self.out, fmt='md',
                            extra=['--assets-dir', str(self.out / 'a_assets'), '--date', '1999-01-01'])
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.old.read_text(encoding='utf-8'), 'OLD WEBPAGE CONTENT')
        self.assertEqual(list(self.out.glob('*.md')), [])

    def test_explicit_html_empty_date_writes_empty_page(self):
        fresh = self.dir / 'fresh'
        fresh.mkdir()
        r = self.run_export(self.root, 'wxid_alpha_synthetic', fresh, fmt='html', extra=['--date', '1999-01-01'])
        self.assertEqual(r.returncode, 0, r.stdout[-300:] + r.stderr[-300:])
        page = fresh / '同名人.html'
        self.assertTrue(page.is_file(), '显式 HTML 才允许生成该日期的空页')
        self.assertIn('1999-01-01', page.read_text(encoding='utf-8'))
        self.assertIn('"success": true', r.stdout)

    def test_explicit_html_empty_date_does_not_clobber_unowned_old_page(self):
        r = self.run_export(self.root, 'wxid_alpha_synthetic', self.out, fmt='html', extra=['--date', '1999-01-01'])
        self.assertEqual(r.returncode, 0, r.stdout[-300:] + r.stderr[-300:])
        self.assertEqual(self.old.read_text(encoding='utf-8'), 'OLD WEBPAGE CONTENT',
                         '目录里没有归属记录的旧页按“可能属于别人”保守处理，不覆盖')
        self.assertEqual(len(list(self.out.glob('*.html'))), 2)


class SameDisplayNameExportTests(_ExportRunMixin, unittest.TestCase):
    """两个不同会话用同一显示名导出到同一目录：HTML 与 Markdown 都不能互相覆盖。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='weflow-export-same-name-')
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)
        self.out = self.dir / 'out'
        self.out.mkdir()
        self.alpha = self.make_fixture('alpha', 'wxid_alpha_synthetic', per_shard=1)
        self.beta = self.make_fixture('beta', 'wxid_beta_synthetic', per_shard=2)
        self.beta_tag = hashlib.sha1(b'wxid_beta_synthetic').hexdigest()[:10]

    def rows(self, path: Path) -> int:
        return path.read_text(encoding='utf-8').count('class="msg-row"')

    def test_html_exports_do_not_overwrite_each_other(self):
        ra = self.run_export(self.alpha, 'wxid_alpha_synthetic', self.out)
        rb = self.run_export(self.beta, 'wxid_beta_synthetic', self.out)
        self.assertEqual(ra.returncode, 0, ra.stdout[-200:] + ra.stderr[-300:])
        self.assertEqual(rb.returncode, 0, rb.stdout[-200:] + rb.stderr[-300:])
        a_file = self.out / '同名人.html'
        b_pages = sorted(self.out.glob(f'同名人_{self.beta_tag}_part*.html'))
        self.assertTrue(a_file.is_file(), 'A 的网页应保留')
        self.assertEqual(len(b_pages), 2, 'B 有 2 条 → 2 页，前缀追加稳定短标识')
        self.assertEqual(self.rows(a_file), 1, 'A 的网页仍是 A 的内容（1 条）')
        self.assertEqual(sum(self.rows(p) for p in b_pages), 2, 'B 的内容各归各（2 条）')
        # 同一会话重导：仍写自己的文件，不新增前缀，也不变成第三份。
        ra2 = self.run_export(self.alpha, 'wxid_alpha_synthetic', self.out)
        self.assertEqual(ra2.returncode, 0, ra2.stdout[-200:] + ra2.stderr[-300:])
        self.assertEqual(sorted(p.name for p in self.out.glob('*.html')),
                         sorted(['同名人.html'] + [p.name for p in b_pages]))
        self.assertEqual(self.rows(a_file), 1)

    def test_markdown_exports_do_not_overwrite_each_other(self):
        ra = self.run_export(self.alpha, 'wxid_alpha_synthetic', self.out, fmt='md',
                             extra=['--assets-dir', str(self.out / 'alpha_assets')])
        rb = self.run_export(self.beta, 'wxid_beta_synthetic', self.out, fmt='md',
                             extra=['--assets-dir', str(self.out / 'beta_assets')])
        self.assertEqual(ra.returncode, 0, ra.stdout[-200:] + ra.stderr[-300:])
        self.assertEqual(rb.returncode, 0, rb.stdout[-200:] + rb.stderr[-300:])
        a_md = self.out / '同名人.md'
        b_md = self.out / f'同名人_{self.beta_tag}.md'
        self.assertTrue(a_md.is_file(), 'A 的 Markdown 应保留')
        self.assertTrue(b_md.is_file(), 'B 的 Markdown 带短标识另存')
        self.assertEqual(a_md.read_text(encoding='utf-8').count('synthetic message'), 1)
        self.assertEqual(b_md.read_text(encoding='utf-8').count('synthetic message'), 2)
        rb2 = self.run_export(self.beta, 'wxid_beta_synthetic', self.out, fmt='md',
                              extra=['--assets-dir', str(self.out / 'beta_assets')])
        self.assertEqual(rb2.returncode, 0, rb2.stdout[-200:] + rb2.stderr[-300:])
        self.assertEqual(sorted(p.name for p in self.out.glob('*.md')),
                         ['同名人.md', f'同名人_{self.beta_tag}.md'])


if __name__ == '__main__':
    unittest.main()
