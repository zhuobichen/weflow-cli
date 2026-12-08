"""会话摘要在「压缩正文」上的解码（2026-12-08 实机根因）。

现场：150 个会话里有 12 个（全是群）摘要显示 `[内容无法显示]`，而同一个会话用
`weflow-cli messages` 读得好好的。

根因：`_summarise` 自己写了 `bytes.decode('utf-8', 'ignore')`，没有走 `_decode_content()`。
4.x 里**普通文本**的 `message_content` 也可能是 zstd 压缩的 BLOB（issue #12），
于是压缩正文被解成乱码 → `_looks_broken` 判成二进制 → `[内容无法显示]`；
而 `get_messages` 走的是 `_decode_content()`，所以那边正常。

判据要三分：zstd 压缩正文能读出来、真二进制仍然显示"无法显示"、明文原样。
"""
import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('nt_decrypt_summary', SCRIPTS / 'nt_decrypt.py')
nd = importlib.util.module_from_spec(spec)
with patch.dict(sys.modules, {'sqlcipher3': types.SimpleNamespace(dbapi2=__import__('sqlite3'))}):
    spec.loader.exec_module(nd)

zstandard = __import__('zstandard')


def row(content, source='', local_type=1, when=1_800_000_000):
    """`_summarise` 读的是 (create_time, source, message_content, local_type)"""
    return (when, source, content, local_type)


def zstd_blob(text: str) -> bytes:
    return zstandard.ZstdCompressor().compress(text.encode('utf-8'))


class SummariseCompressedTest(unittest.TestCase):
    def test_zstd_compressed_text_is_decoded(self):
        """压缩正文要读出来 —— 这是 12 个群里摘要"无法显示"的根因。"""
        text = '果果助理: Hoka 集合，凌晨 2 点结束，挑战者 8 越野鞋 519'
        _, summary = nd._summarise(row(zstd_blob(text)))
        self.assertIn('Hoka', summary)
        self.assertNotIn('[内容无法显示]', summary)

    def test_plain_text_unchanged(self):
        _, summary = nd._summarise(row('普通的一句话'))
        self.assertEqual(summary, '普通的一句话')

    def test_real_binary_still_reported_as_unreadable(self):
        """真二进制（不是 zstd、也不是 UTF-8）仍然要如实说读不出来——不许假装能读。"""
        junk = bytes([0x00, 0xff, 0xfe, 0x81, 0x82, 0x00]) * 20
        _, summary = nd._summarise(row(junk))
        self.assertEqual(summary, '[内容无法显示]')

    def test_compressed_source_is_decoded_too(self):
        """`source` 那一列也可能是压缩的；两列都要过同一个解码器。"""
        text = 'wxid_abc:群里的原话'
        _, summary = nd._summarise(row('', source=zstd_blob(text)))
        self.assertIn('群里的原话', summary)


if __name__ == '__main__':
    unittest.main()
