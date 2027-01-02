"""Regression checks for the built-in daily reader. Only fictional data is used."""
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from fav_server import FavHandler
from generate_html import get_body_preview


class ReaderTests(unittest.TestCase):
    def test_notes_round_trip_encoded_article_paths(self):
        key = '学术/一篇 + 100% & 记忆.md'
        notes = [{'id': 'sample', 'text': '在船上', 'note': '渡轮'}]
        # MagicMock 支持 `with self._notes_lock:`（真实处理器用的是 threading.Lock）
        handler = MagicMock()
        handler._read_notes.return_value = {key: notes}
        for article, expected in [(key, notes), ('学术/另一本.md', [])]:
            with self.subTest(article=article):
                handler.path = '/api/notes?article=' + quote(article, safe='')
                FavHandler._handle_notes_get(handler)
                handler._send_json.assert_called_with(expected)

    def test_card_omits_markdown_headings(self):
        text = '---\ntitle: 示例\n---\n# 书名\n## 正文\n在船上\n### 地点\n渡轮'
        self.assertEqual(get_body_preview(text), '在船上 渡轮')
