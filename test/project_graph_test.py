"""project_graph.py 模块依赖图谱的回归测试（全合成目录树，不扫真实项目）。

判据：import 解析正确（TS 相对路径 .js→.ts、Python 只认本地模块）、分组正确、
统计（入度/出度/god-file）正确、图 JSON 的边索引与节点对齐。
"""
import importlib.util
import os
import pathlib
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
SCRIPTS = HERE.parent / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('project_graph', SCRIPTS / 'project_graph.py')
pg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pg)


def _put(root: pathlib.Path, rel: str, text: str):
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding='utf-8')


class GroupTest(unittest.TestCase):
    def test_groups(self):
        self.assertEqual(pg.group_of('src/services/chatService.ts'), 'src/services')
        self.assertEqual(pg.group_of('src/core/wcdbCore.ts'), 'src/core')
        self.assertEqual(pg.group_of('bin/commands/storage.ts'), 'bin/commands')
        self.assertEqual(pg.group_of('bin/weflow-cli.ts'), 'bin')
        self.assertEqual(pg.group_of('scripts/money.py'), 'scripts')
        self.assertEqual(pg.group_of('mcp-server/index.ts'), 'mcp-server')


class ResolveTsTest(unittest.TestCase):
    def test_resolves_js_to_ts(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            _put(root, 'src/services/a.ts', '')
            _put(root, 'src/utils/b.ts', '')
            self.assertEqual(pg.resolve_ts('src/services/a.ts', './x.js', str(root)), None)
            self.assertEqual(pg.resolve_ts('src/services/a.ts', '../utils/b.js', str(root)), 'src/utils/b.ts')
            _put(root, 'src/services/c.ts', '')
            self.assertEqual(pg.resolve_ts('src/services/a.ts', './c.js', str(root)), 'src/services/c.ts')

    def test_index_import(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            _put(root, 'src/utils/pkg/index.ts', '')
            self.assertEqual(pg.resolve_ts('src/a.ts', './utils/pkg/index.js', str(root)), 'src/utils/pkg/index.ts')


class CollectTest(unittest.TestCase):
    def _tree(self, root: pathlib.Path):
        _put(root, 'src/services/a.ts', "import { x } from '../utils/b.js'\nimport { y } from './c.js'\n")
        _put(root, 'src/services/c.ts', "import { x } from '../utils/b.js'\n")
        _put(root, 'src/utils/b.ts', "export const x = 1\n")
        _put(root, 'scripts/m.py', "from _u import f\nimport os\nimport _u\n")
        _put(root, 'scripts/_u.py', "def f(): pass\n")

    def test_ts_and_py_edges(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._tree(root)
            nodes, edges = pg.collect(str(root))
            self.assertIn('src/services/a.ts', nodes)
            self.assertIn('scripts/m.py', nodes)
            self.assertIn(('src/services/a.ts', 'src/utils/b.ts'), edges)
            self.assertIn(('src/services/a.ts', 'src/services/c.ts'), edges)
            self.assertIn(('src/services/c.ts', 'src/utils/b.ts'), edges)
            # Python 本地模块认得，stdlib（os）不认
            self.assertIn(('scripts/m.py', 'scripts/_u.py'), edges)
            self.assertFalse(any(t == 'os' for _, t in edges))
            # 自环不计
            self.assertFalse(any(a == b for a, b in edges))

    def test_domain_subpackage_impl_takes_over_the_shim(self):
        """WP4（D-285）：scripts/<domain>/ 的实现接管同名顶层模块；薄转发壳不进依赖图。"""
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            _put(root, 'scripts/daily/biz_daily.py', "from _utils import x\n")
            _put(root, 'scripts/biz_daily.py', "# 薄转发壳（不参与依赖图）\n")
            _put(root, 'scripts/other.py', "import biz_daily\n")
            nodes, edges = pg.collect(str(root))
            self.assertIn('scripts/daily/biz_daily.py', nodes)
            self.assertNotIn('scripts/biz_daily.py', nodes, '薄转发壳不该作为独立节点')
            self.assertIn(('scripts/other.py', 'scripts/daily/biz_daily.py'), edges)

    def test_stats_indegree(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._tree(root)
            nodes, edges = pg.collect(str(root))
            stats = pg.build_stats(nodes, edges)
            top = {x['name']: x['in'] for x in stats['topDepended']}
            self.assertEqual(top['src/utils/b.ts'], 2)   # a 和 c 都依赖 b
            self.assertEqual(stats['modules'], 5)
            self.assertEqual(stats['edges'], 4)

    def test_side_effect_and_type_import(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            _put(root, 'src/a.ts', "import './side.js'\nimport type { T } from './b.js'\nexport { z } from './c.js'\n")
            _put(root, 'src/side.ts', '')
            _put(root, 'src/b.ts', '')
            _put(root, 'src/c.ts', '')
            nodes, edges = pg.collect(str(root))
            self.assertIn(('src/a.ts', 'src/side.ts'), edges)   # 裸 side-effect import
            self.assertIn(('src/a.ts', 'src/b.ts'), edges)      # import type
            self.assertIn(('src/a.ts', 'src/c.ts'), edges)      # re-export

    def test_graph_json_edge_indices_align(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._tree(root)
            nodes, edges = pg.collect(str(root))
            data = pg.graph_json(nodes, edges)
            ids = [n['id'] for n in data['nodes']]
            for e in data['edges']:
                self.assertTrue(0 <= e['s'] < len(ids))
                self.assertTrue(0 <= e['t'] < len(ids))
            # 每条边的两端确实对应原始依赖
            pairs = {(ids[e['s']], ids[e['t']]) for e in data['edges']}
            self.assertEqual(pairs, set(edges))


class QueryTest(unittest.TestCase):
    """Agent 查询入口：定位模块、直接依赖、传递影响面。"""

    def _chain(self, root: pathlib.Path):
        # a → b → c（a 依赖 b，b 依赖 c）
        _put(root, 'src/a.ts', "import { x } from './b.js'\n")
        _put(root, 'src/b.ts', "import { x } from './c.js'\n")
        _put(root, 'src/c.ts', "export const x = 1\n")

    def test_find_modules_exact_base_substring(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._chain(root)
            nodes, _ = pg.collect(str(root))
            self.assertEqual(pg.find_modules(nodes, 'src/b.ts'), ['src/b.ts'])
            self.assertEqual(pg.find_modules(nodes, 'b.ts'), ['src/b.ts'])
            self.assertEqual(pg.find_modules(nodes, 'b'), ['src/b.ts'])
            self.assertEqual(pg.find_modules(nodes, 'nope'), [])

    def test_module_deps(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._chain(root)
            nodes, edges = pg.collect(str(root))
            deps = pg.module_deps(nodes, edges, 'src/b.ts')
            self.assertEqual(deps['dependsOn'], ['src/c.ts'])
            self.assertEqual(deps['dependedBy'], ['src/a.ts'])

    def test_transitive_impact_closure(self):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            self._chain(root)
            nodes, edges = pg.collect(str(root))
            imp = pg.transitive_impact(nodes, edges, 'src/c.ts')
            # 改 c：b 直接依赖、a 间接依赖，都受影响
            self.assertEqual(imp['directDependents'], ['src/b.ts'])
            self.assertEqual(imp['transitiveDependents'], ['src/a.ts', 'src/b.ts'])
            self.assertEqual(imp['impactCount'], 2)
            # 改 a：没人依赖它，影响面 0
            self.assertEqual(pg.transitive_impact(nodes, edges, 'src/a.ts')['impactCount'], 0)

    def test_impact_no_self_loop_infinite(self):
        # 环依赖不死循环：a→b→a
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            _put(root, 'src/a.ts', "import { x } from './b.js'\n")
            _put(root, 'src/b.ts', "import { x } from './a.js'\n")
            nodes, edges = pg.collect(str(root))
            imp = pg.transitive_impact(nodes, edges, 'src/a.ts')
            self.assertEqual(imp['transitiveDependents'], ['src/b.ts'])  # 不含自身


if __name__ == '__main__':
    unittest.main()
