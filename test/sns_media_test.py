"""朋友圈媒体归属的纯函数契约（`scripts/sns_media.py`）。

2026-12-06 接进 CLI 时定的边界：
* 视频时长从 mp4 的 `mvhd` 读，不走 ffmpeg（本机没有）；
* 归属是**按特征 + 时间窗**挑，不是硬关联，所以必须有确定性规则、能被测试钉住；
* 媒体类型映射：`type=6` 视频、`type=2` 图片，其余归 `other`（不丢，但不当作可导出）。
"""
import os
import struct
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))


def make_mvhd(timescale=1000, duration=8000, version=0):
    """造一个只含 mvhd 的假 mp4 片段（够 `mp4_duration` 读）。

    真实布局：box size(4) 'mvhd'(4) version(1) flags(3) creation(4) modification(4)
             timescale(4) duration(4)
    ⇒ timescale 落在 'mvhd' 之后第 16 字节（`mp4_duration` 就是按这个读的）。
    """
    if version == 0:
        return b'\x00' * 4 + b'mvhd' + bytes([0]) + b'\x00' * 11 + struct.pack('>II', timescale, duration)
    return b'\x00' * 4 + b'mvhd' + bytes([1]) + b'\x00' * 19 + struct.pack('>IQ', timescale, duration)


class Mp4DurationTest(unittest.TestCase):
    def test_reads_duration_v0(self):
        import sns_media as m
        with tempfile.TemporaryDirectory() as tmp:
            p = os.path.join(tmp, 'a.mp4')
            # mvhd 的 version 在 box 头 +4；`mp4_duration` 按 find('mvhd') 定位，所以拼一点前缀
            with open(p, 'wb') as fh:
                fh.write(b'\x00\x00\x00\x20ftypisom' + make_mvhd())
            self.assertAlmostEqual(m.mp4_duration(p), 8.0, places=3)

    def test_garbage_returns_none_instead_of_guessing(self):
        import sns_media as m
        with tempfile.TemporaryDirectory() as tmp:
            p = os.path.join(tmp, 'bad.mp4')
            with open(p, 'wb') as fh:
                fh.write(b'not an mp4 at all')
            self.assertIsNone(m.mp4_duration(p))

    def test_missing_file_returns_none(self):
        import sns_media as m
        self.assertIsNone(m.mp4_duration(os.path.join(os.path.dirname(__file__), 'nope.mp4')))


class PickBestTest(unittest.TestCase):
    def test_picks_closest_mtime(self):
        import sns_media as m
        cands = [{'path': 'a', 'mtime': 100}, {'path': 'b', 'mtime': 130}, {'path': 'c', 'mtime': 400}]
        self.assertEqual(m.pick_best(cands, 120)['path'], 'b')

    def test_empty_returns_none(self):
        import sns_media as m
        self.assertIsNone(m.pick_best([], 120))


class MediaItemsTest(unittest.TestCase):
    def test_type_mapping(self):
        import sns_media as m
        parsed = {'media': [
            {'type': 6, 'width': 1280, 'height': 720, 'video_duration': 8, 'md5': 'aa'},
            {'type': 2, 'width': 1080, 'height': 1620, 'video_duration': 0, 'md5': 'bb'},
            {'type': 7, 'width': 0, 'height': 0, 'video_duration': 0, 'md5': ''},
        ]}
        items = m.media_items(parsed)
        self.assertEqual([i['kind'] for i in items], ['video', 'image', 'other'])
        self.assertEqual(items[0]['video_duration'], 8)
        self.assertEqual(items[1]['width'], 1080)

    def test_missing_media_is_empty(self):
        import sns_media as m
        self.assertEqual(m.media_items({}), [])


if __name__ == '__main__':
    unittest.main()
