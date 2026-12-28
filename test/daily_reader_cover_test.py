"""V3 列表小图：只读本地缓存图、映射校验、清理原图后从旧 index.html 复用（不联网、合成数据）。

来源：weflow-reader-v3 checks/image_check.py 的非浏览器部分；浏览器回退路径由远端 image_check 覆盖。
"""
import hashlib
import json
import shutil
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path

sys.path.insert(0, str(Path.cwd() / 'scripts'))
import generate_html as reader  # noqa: E402

try:
    from PIL import Image  # noqa: E402
except ImportError:  # 最小 Python 环境可能没装 Pillow；缩略图逻辑会静默退化为纯文字
    Image = None  # type: ignore[assignment]

DATE = '2026-10-18'
RAW = 'https://mmbiz.qpic.cn/sample/0?wx_fmt=jpeg&x=2'
REL = 'images/' + hashlib.md5(RAW.encode()).hexdigest()[:12] + '.jpg'


def jpeg(width: int, height: int) -> bytes:
    buf = BytesIO()
    Image.new('RGB', (width, height), (120, 90, 60)).save(buf, 'JPEG', quality=80)
    return buf.getvalue()


def make_day(root: Path, *, width=200, height=150, mapping=None, image=True):
    day = root / 'biz-daily' / DATE
    (day / 'AI').mkdir(parents=True)
    rel = REL
    if image:
        (day / 'images').mkdir()
        (day / rel).write_bytes(jpeg(width, height))
    if mapping is not None:
        (day / '.image_map.json').write_text(json.dumps(mapping), encoding='utf-8')
    (day / 'AI' / 'a.md').write_text(
        '---\ntitle: "江上样刊"\nsource: "试读"\ntags: ["阅读"]\n---\n\n'
        '# 江上样刊\n\n## AI 摘要\n\n【核心观点】有图。\n\n## 正文\n\n'
        f'![示意]({RAW})\n\n这是一段足够长的示例文本，确保像真实日报正文一样被收录进样刊。\n',
        encoding='utf-8')
    return day, rel


@unittest.skipUnless(Image is not None, '需要 Pillow 才能验证内嵌缩略图（CI python job 已安装；缺失时产品退化为纯文字）')
class CoverTest(unittest.TestCase):
    def test_local_cover_is_embedded(self):
        with tempfile.TemporaryDirectory() as tmp:
            day, rel = make_day(Path(tmp), mapping={RAW: REL})
            topics = reader.collect_articles(str(day))
            art = topics['AI'][0]
            self.assertEqual(art['cover_key'], rel)
            self.assertTrue(art['cover'].startswith('data:image/jpeg;base64,/9j/'))
            page = reader.generate_html(DATE, topics, False, '')
            self.assertIn('data:image/jpeg;base64,', page)
            self.assertIn('<img class="card-cover"', page)

    def test_cleanup_then_rebuild_reuses_prior_cover(self):
        with tempfile.TemporaryDirectory() as tmp:
            day, rel = make_day(Path(tmp), mapping={RAW: REL})
            first = reader.collect_articles(str(day))['AI'][0]['cover']
            (day / 'index.html').write_text(reader.generate_html(DATE, reader.collect_articles(str(day)), False, ''), encoding='utf-8')
            shutil.rmtree(day / 'images')  # 收尾清理原图；旧 index.html 仍在
            second = reader.collect_articles(str(day))['AI'][0]
            self.assertEqual(second['cover_key'], rel)
            self.assertEqual(second['cover'], first)

    def test_small_or_missing_image_shows_text_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            day, rel = make_day(Path(tmp), width=100, height=80, mapping={RAW: REL})
            self.assertEqual(reader.collect_articles(str(day))['AI'][0]['cover'], '')

    def test_mapping_must_be_clean(self):
        with tempfile.TemporaryDirectory() as tmp:
            day, rel = make_day(Path(tmp), mapping={RAW: REL, 'bogus': '../bad.png'})
            self.assertEqual(reader._day_image_map(day), {RAW: rel})
            (day / '.image_map.json').write_text('{broken', encoding='utf-8')
            self.assertEqual(reader._day_image_map(day), {})


if __name__ == '__main__':
    unittest.main()
