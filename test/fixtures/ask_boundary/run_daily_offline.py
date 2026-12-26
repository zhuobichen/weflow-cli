#!/usr/bin/env python3
"""Offline runner for `biz_daily.py` (B3 tests): blocks egress and records attempts.

The daily pipeline is exercised end-to-end (collection -> source status -> `.articles.json`
-> README) with `--no-ai` and only local/file sources. Any socket connect or
urllib/open attempt throws and is logged to `B3_EGRESS_LOG`, so the test can prove
"blocked egress still passes" instead of relying on the code happening not to reach
a network line.

Usage: python run_daily_offline.py --date 2026-12-26 --no-ai --articles-json ...
(the arguments after the script are passed verbatim to `biz_daily.py`).
"""
from __future__ import annotations

import os
import runpy
import socket
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
SCRIPTS = os.path.join(REPO, 'scripts')
if SCRIPTS not in sys.path:
    sys.path.insert(0, SCRIPTS)

ATTEMPTS = []


def _log(kind, target):
    ATTEMPTS.append('%s %s' % (kind, target))
    if os.environ.get('B3_EGRESS_LOG'):
        try:
            with open(os.environ['B3_EGRESS_LOG'], 'a', encoding='utf-8') as fh:
                fh.write('%s %s\n' % (kind, target))
        except OSError:
            pass


def _blocked_connect(self, address):
    _log('socket', repr(address))
    raise OSError('B3_EGRESS_BLOCKED')


def _blocked_urlopen(url, *args, **kwargs):
    _log('urlopen', str(url))
    raise OSError('B3_EGRESS_BLOCKED')


socket.socket.connect = _blocked_connect
urllib.request.urlopen = _blocked_urlopen

script = os.path.join(SCRIPTS, 'biz_daily.py')
sys.argv = [script] + sys.argv[1:]
try:
    runpy.run_path(script, run_name='__main__')
except SystemExit as exc:
    code = exc.code
    if code not in (None, 0):
        raise

# 显式把尝试次数写到 stderr，方便 runner 区分「没跑网络」与「跑了但被挡」。
print('[B3_EGRESS_ATTEMPTS] %d' % len(ATTEMPTS), file=sys.stderr)
