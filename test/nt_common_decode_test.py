"""`decode_content` 的解压上限（2026-12-08 审核建议）。

背景：`decode_content` 被 10 个脚本共用，里面 `ZstdDecompressor().decompress(data)`
**没有 max_output_size**。zstd 帧头会声明 content size，`decompress` 按它分配内存 ——
消息正文来自别人（经微信服务器），一条损坏/恶意的 BLOB 可以声明巨大尺寸把进程撑爆。
这里是"一处加固、10 个脚本受益"的那个点。

判据三分：
1. 正常压缩正文照旧能解；
2. 超过上限的不许被整体展开（要回退，而不是把 5 MB 变成内存里的一份 5 MB 字符串）；
3. 非 zstd 的 bytes 行为不变。
"""
import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'

spec = importlib.util.spec_from_file_location('nt_common_decode', SCRIPTS / 'nt_common.py')
nc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nc)

zstandard = __import__('zstandard')


class DecodeContentBoundTest(unittest.TestCase):
    def test_normal_compressed_text_still_decodes(self):
        blob = zstandard.ZstdCompressor().compress('群里的原话一条'.encode('utf-8'))
        self.assertEqual(nc.decode_content(blob), '群里的原话一条')

    def test_plain_str_untouched(self):
        self.assertEqual(nc.decode_content('普通文本'), '普通文本')

    def test_oversized_frame_is_not_expanded(self):
        """5 MB 的正文压缩后很小，解压时不许无上限展开。"""
        big = ('A' * (5 * 1024 * 1024)).encode('utf-8')
        blob = zstandard.ZstdCompressor().compress(big)
        self.assertLess(len(blob), 100_000, '前提：压缩后体积很小（否则测不到解压上限）')
        out = nc.decode_content(blob)
        self.assertLess(len(out), nc.MAX_DECODED_BYTES,
                        '超过上限应回退，而不是把整段展开进内存')

    def test_limit_is_declared_and_nonzero(self):
        self.assertGreater(nc.MAX_DECODED_BYTES, 0)
        # 上限必须远大于真实消息正文（实测最长约 1.2 万字），否则会误伤
        self.assertGreaterEqual(nc.MAX_DECODED_BYTES, 1_000_000)


if __name__ == '__main__':
    unittest.main()
