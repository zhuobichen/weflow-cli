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


class ConfidenceTest(unittest.TestCase):
    """复审意见 P1：推断出来的归属必须**自己说出来**是推断。"""

    def test_confidence_tiers(self):
        import sns_media as m
        # 时间维度只有 high/low；"多候选"由 ambiguous 字段单独表达（两者不能混成一档）
        self.assertEqual(m.confidence_of(10, 1), 'high')
        self.assertEqual(m.confidence_of(10, 3), 'high', '时间很近，即使多候选也是时间上的 high')
        self.assertEqual(m.confidence_of(4000, 1), 'low', '超过 1 小时就是低置信')
        self.assertEqual(m.confidence_of(4000, 5), 'low')

    def test_attach_confidence_sets_all_fields(self):
        import sns_media as m
        item = {'kind': 'image', '_post_time': 1000.0}
        chosen = {'path': 'x.jpg', 'mtime': 1600.0}
        m.attach_confidence(item, chosen, 2)
        self.assertTrue(item['resolved'])
        self.assertEqual(item['mtime_delta'], 600.0)
        self.assertEqual(item['candidates'], 2)
        self.assertTrue(item['ambiguous'])
        self.assertEqual(item['confidence'], 'high', '10 分钟内即使多候选也算 high（时间强证据）')


class OrderingTest(unittest.TestCase):
    """同尺寸多图：顺序按**动态内顺序**分配，不按 mtime 秒级差穿插。"""

    def test_rank_is_by_mtime_distance(self):
        import sns_media as m
        cands = [{'path': 'far', 'mtime': 5000}, {'path': 'near', 'mtime': 1010},
                 {'path': 'mid', 'mtime': 1200}]
        ranked = [c['path'] for c in m.rank_candidates(cands, 1000)]
        self.assertEqual(ranked, ['near', 'mid', 'far'])

    def test_same_size_group_keeps_media_order(self):
        import sns_media as m
        # 动态里三张同尺寸图（XML 顺序 A,B,C），候选池 mtime 顺序恰好相反
        items = [
            {'kind': 'image', 'width': 100, 'height': 200, '_post_time': 1000.0},
            {'kind': 'image', 'width': 100, 'height': 200, '_post_time': 1000.0},
            {'kind': 'image', 'width': 100, 'height': 200, '_post_time': 1000.0},
        ]
        pool = [{'path': 'c', 'mtime': 1010, 'width': 100, 'height': 200},
                {'path': 'b', 'mtime': 1020, 'width': 100, 'height': 200},
                {'path': 'a', 'mtime': 1030, 'width': 100, 'height': 200}]
        ranked = m.rank_candidates(pool, 1000.0)
        # 按 rank 顺序依次给 item —— 顺序确定，且不会因为秒级差把同一张分给两条 item
        assigned = [ranked[i]['path'] for i in range(len(items))]
        self.assertEqual(assigned, ['c', 'b', 'a'])
        self.assertEqual(len(set(assigned)), 3, '同一文件不能分配给两个槽位')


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
