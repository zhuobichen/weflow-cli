"""WF27-16 / D-293：Python 导出（HTML/MD）原子落盘回归。

旧实现 `with open(path, 'w')` 直接覆盖目标：写到一半失败会把上一次成功导出截成半截。
现在同目录临时文件 + `os.replace`；失败时删临时文件、旧文件原样保留。
"""
from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'export' / 'export_chat_html.py'


def load_module():
    spec = importlib.util.spec_from_file_location('export_chat_html_atomic_test', SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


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


if __name__ == '__main__':
    unittest.main()
