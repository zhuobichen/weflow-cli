"""兼容壳（WP4 / D-285）：实现已迁到 scripts/daily/generate_html.py。

- `python scripts/generate_html.py …`：原样执行实现（sys.argv 不变）。
- `import generate_html` / `from generate_html import …`：返回实现模块本身（同一模块对象），
  既有的 monkeypatch（mock.patch.object(generate_html, ...)）与调用方语义不变。
- 新代码请直接引用实现路径；本文件只做转发，不放业务逻辑。
"""
# weflow-shim: daily/generate_html.py
import importlib.util
import os
import runpy
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
_IMPL = os.path.join(_HERE, 'daily', 'generate_html.py')

if __name__ == '__main__':
    runpy.run_path(_IMPL, run_name='__main__')
else:
    _spec = importlib.util.spec_from_file_location(__name__, _IMPL)
    _mod = importlib.util.module_from_spec(_spec)
    sys.modules[__name__] = _mod
    _spec.loader.exec_module(_mod)
