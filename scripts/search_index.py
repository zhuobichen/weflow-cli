#!/usr/bin/env python3
"""本地补充索引（FTS5）管理：status / build / clear。

由 `weflow-cli index status|build|clear` 调用；`search-messages --index-status/--build-index`
也走同一份 msg_index。索引是本地明文缓存（默认 `~/.weflow-cli/search-index.db`，权限 0600；
`WEFLOW_INDEX_DIR` 可改目录），不要放到云盘或共享目录。
"""
from __future__ import annotations

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from _cli import emit  # noqa: E402
from _utils import load_config  # noqa: E402
import msg_index  # noqa: E402


def _human_status(st: dict) -> str:
    if not st.get('built'):
        if st.get('needsRebuild'):
            return '补充索引（FTS5）：旧版本索引（%s），需要重建（weflow-cli index build）' % (st.get('oldVersion') or '?')
        return '补充索引（FTS5）：未建立（weflow-cli index build）'
    lines = ['补充索引（FTS5）：%s 条，更新于 %s' % (
        st.get('rows'), st.get('updatedAt') or st.get('builtAt') or '')]
    if st.get('stale'):
        lines.append('  状态：已过期/不完整（weflow-cli index build 更新）')
    skipped = st.get('skippedShards') or []
    if skipped:
        lines.append('  跳过的分片：%d 个' % len(skipped))
        for item in skipped[:10]:
            lines.append('    - %s (%s)' % (item.get('name', '?'), item.get('reason', '?')))
    return '\n'.join(lines)


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    parser = argparse.ArgumentParser(description='本地补充索引（FTS5）管理')
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--status', action='store_true', help='查看索引状态/覆盖率信息')
    group.add_argument('--build', action='store_true', help='建立或增量更新索引')
    group.add_argument('--clear', action='store_true', help='删除索引文件')
    parser.add_argument('--force', action='store_true', help='与 --build 一起用：强制全量重建')
    parser.add_argument('--json', action='store_true', help='输出 JSON')
    args = parser.parse_args()
    config = load_config() or {}

    if args.clear:
        res = msg_index.clear(config)
        if args.json:
            emit({'success': True, 'action': 'index.clear', **res})
        else:
            print('已清除补充索引' if res.get('removed') else '补充索引本来就不存在')
        return 0

    if args.build:
        res = msg_index.build(config, progress=None if args.json else (lambda m: print(m, flush=True)), force=args.force)
        if not res.get('ok'):
            emit({'success': False, 'action': 'index.build', 'code': 'INDEX_BUILD_FAILED',
                  'error': res.get('error') or '建立失败', 'skippedShards': res.get('skippedShards') or []})
            return 1
        if args.json:
            emit({'success': True, 'action': 'index.build', **res})
            return 0
        if res.get('skipped'):
            print('索引已是最新：%s 条' % res.get('rows'))
        else:
            print('索引%s完成：%s 条（含文本 %s / 纯媒体 %s），更新 %s 个分片，用时 %s 秒' % (
                '重建' if res.get('mode') == 'full' else '增量更新',
                res.get('rows'), res.get('withText'), res.get('mediaOnly'),
                res.get('updatedShards'), res.get('seconds')))
        skipped = res.get('skippedShards') or []
        if skipped:
            print('  跳过的分片：%s' % ', '.join(
                '%s(%s)' % (x.get('name'), x.get('reason')) for x in skipped))
        return 0

    st = msg_index.status(config)
    if args.json:
        emit({'success': True, 'action': 'index.status', **st})
    else:
        print(_human_status(st))
    return 0


if __name__ == '__main__':
    sys.exit(main())
