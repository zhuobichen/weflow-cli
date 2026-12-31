"""WP5：语义检索的降级元信息（meta）与只读 mmap 句柄释放。

- meta 是**纯增量可选字段**：{vectorUsed, reranked, degraded, degradeReason}；
  既有的 vector / rerank / results 字段与排序保持不变。
- search() 用 np.load(..., mmap_mode='r')；返回结果不持有视图，返回后句柄释放，
  Windows 下立刻 os.replace 覆盖 vectors.npy 必须成功。
- 增量更新的 load_vectors_for_update() 读完即关句柄，替换前不占有旧文件。
"""
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('ss_meta', SCRIPTS / 'search' / 'semantic_search.py')
ss = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ss)

META = [{'type': 'article', 'title': 'a1'}, {'type': 'article', 'title': 'a2'}]
VECTORS = [[1.0, 0.0], [0.8, 0.6]]


class DegradeMetaTests(unittest.TestCase):
    def setUp(self):
        self._v = dict(ss.VECTOR_STATE)
        self._r = dict(ss.RERANK_STATE)

    def tearDown(self):
        ss.VECTOR_STATE.clear(); ss.VECTOR_STATE.update(self._v)
        ss.RERANK_STATE.clear(); ss.RERANK_STATE.update(self._r)

    def _set(self, vector_used, fallback, rerank):
        ss.VECTOR_STATE.update(used=vector_used, fallback=fallback, counts=None)
        ss.RERANK_STATE.clear(); ss.RERANK_STATE.update(rerank)

    def test_vector_and_rerank_both_effective(self):
        self._set(True, None, {'provider': 'typesafe', 'degraded': False, 'error': None, 'scored': 5})
        meta = ss.build_degrade_meta()
        self.assertEqual(set(meta), {'vectorUsed', 'reranked', 'degraded', 'degradeReason'})
        self.assertIs(meta['vectorUsed'], True)
        self.assertIs(meta['reranked'], True)
        self.assertIs(meta['degraded'], False)
        self.assertIsNone(meta['degradeReason'])

    def test_vector_fallback_and_rerank_degraded_are_reported(self):
        self._set(False, 'RuntimeError: 上游挂了',
                  {'provider': 'llm', 'degraded': True, 'error': 'no-chat-key', 'scored': 0})
        meta = ss.build_degrade_meta()
        self.assertIs(meta['vectorUsed'], False)
        self.assertIs(meta['reranked'], False)
        self.assertIs(meta['degraded'], True)
        self.assertIn('RuntimeError', meta['degradeReason'])
        self.assertIn('rerank:no-chat-key', meta['degradeReason'])

    def test_rerank_disabled_is_not_a_degradation(self):
        self._set(True, None, {'provider': None, 'degraded': False, 'error': None, 'scored': 0})
        meta = ss.build_degrade_meta()
        self.assertIs(meta['vectorUsed'], True)
        self.assertIs(meta['reranked'], False)
        self.assertIs(meta['degraded'], False)
        self.assertIsNone(meta['degradeReason'])

    def test_missing_fallback_reason_still_marks_degraded(self):
        self._set(False, None, {'provider': None, 'degraded': False, 'error': None, 'scored': 0})
        meta = ss.build_degrade_meta()
        self.assertIs(meta['degraded'], True)
        self.assertTrue(meta['degradeReason'])


class SearchMmapTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        np = ss.require_numpy()
        self.index = Path(self.tmp.name) / 'idx'
        self.index.mkdir(parents=True, exist_ok=True)
        self.vectors = self.index / 'vectors.npy'
        self.meta = self.index / 'meta.json'
        np.save(str(self.vectors), np.array(VECTORS, dtype=np.float32))
        self.meta.write_text(json.dumps(META, ensure_ascii=False), encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def test_search_releases_mmap_handle_so_vectors_file_can_be_replaced(self):
        np = ss.require_numpy()
        with patch.object(ss, 'VECTORS_FILE', self.vectors), \
             patch.object(ss, 'META_FILE', self.meta), \
             patch.object(ss, 'load_config', return_value={}), \
             patch.object(ss, 'get_embeddings', lambda texts, key: [[1.0, 0.0]]), \
             patch.object(ss, 'keyword_search', lambda *a, **k: []):
            rows = ss.search('任意查询', 'fake-key', top_k=10, rerank_results=False)
        self.assertTrue(rows, '应先给出向量命中')
        self.assertTrue(ss.VECTOR_STATE['used'])
        # Windows 上若还持有旧 vectors.npy 的映射句柄，os.replace 会 PermissionError
        new_path = self.index / 'vectors.new.npy'
        np.save(str(new_path), np.array([[0.0, 1.0], [0.0, 1.0]], dtype=np.float32))
        os.replace(new_path, self.vectors)
        self.assertTrue(self.vectors.exists())

    def test_load_vectors_for_update_closes_handle_before_replace(self):
        np = ss.require_numpy()
        arr = ss.load_vectors_for_update(self.vectors)
        self.assertEqual(arr.shape, (2, 2))
        self.assertEqual(arr.dtype, np.float32)
        new_path = self.index / 'vectors.new2.npy'
        np.save(str(new_path), np.array([[0.0, 1.0], [0.0, 1.0]], dtype=np.float32))
        os.replace(new_path, self.vectors)
        self.assertTrue(self.vectors.exists())


class MainEnvelopeTests(unittest.TestCase):
    def setUp(self):
        self._v = dict(ss.VECTOR_STATE)
        self._r = dict(ss.RERANK_STATE)

    def tearDown(self):
        ss.VECTOR_STATE.clear(); ss.VECTOR_STATE.update(self._v)
        ss.RERANK_STATE.clear(); ss.RERANK_STATE.update(self._r)

    def test_main_search_envelope_adds_meta_and_keeps_existing_fields(self):
        captured = {}
        state = {'used': True, 'fallback': None, 'counts': {'wiki': 0, 'chat': 0, 'all': 0}}

        def fake_search(*args, **kwargs):
            ss.VECTOR_STATE.update(state)
            ss.RERANK_STATE.clear()
            ss.RERANK_STATE.update({'provider': 'typesafe', 'degraded': False, 'error': None, 'scored': 1})
            return [{'title': 'a1', 'score': 0.9}]

        with patch.object(sys, 'argv', ['semantic_search.py', 'search', 'q', '--no-rerank']), \
             patch.object(ss, 'load_config', return_value={}), \
             patch.object(ss, 'get_dashscope_key', return_value=''), \
             patch.object(ss, 'search', side_effect=fake_search), \
             patch.object(ss, 'line_counts', return_value={'wiki': 0, 'chat': 0, 'all': 0}), \
             patch.object(ss, 'json_output', side_effect=lambda data: captured.update(data)):
            ss.main()
        for key in ('success', 'line', 'hybrid', 'vector', 'rerank', 'results', 'indexCounts', 'meta'):
            self.assertIn(key, captured, '既有/新增字段缺失: %s' % key)
        self.assertEqual(captured['results'][0]['title'], 'a1')
        self.assertEqual(captured['meta'], {
            'vectorUsed': True, 'reranked': True, 'degraded': False, 'degradeReason': None,
        })


if __name__ == '__main__':
    unittest.main()
