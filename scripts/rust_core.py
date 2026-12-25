"""Optional local Rust accelerator (`weflow-core`) for the annual report.

Only the word-cloud tokenization/filtering path is delegated; the Python
implementation in ``annual_report.py`` remains the fallback and the reference
implementation. The binary reads one JSON request from stdin and never logs
chat content. Set ``WEFLOW_CORE_BIN`` to override discovery, or build the crate
with ``cargo build --release`` under ``rust/weflow-core``.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def find_core_bin():
    env = os.environ.get('WEFLOW_CORE_BIN') or os.environ.get('WEFLOW_RUST_CORE')
    candidates = []
    if env:
        candidates.append(Path(env))
    candidates.extend([
        ROOT / 'rust' / 'weflow-core' / 'target' / 'release' / 'weflow-core.exe',
        ROOT / 'rust' / 'weflow-core' / 'target' / 'release' / 'weflow-core',
        Path.home() / '.weflow-cli' / 'bin' / 'weflow-core.exe',
        Path.home() / '.weflow-cli' / 'bin' / 'weflow-core',
    ])
    which = shutil.which('weflow-core')
    if which:
        candidates.append(Path(which))
    for path in candidates:
        try:
            if path.is_file():
                return str(path)
        except OSError:
            continue
    return ''


def find_jieba_dict():
    """The Rust binary uses Python jieba's exact dict.txt for output parity.

    Uses importlib metadata to avoid paying Python jieba's import/initialization
    cost when the Rust path is actually used.
    """
    try:
        import importlib.util  # noqa: PLC0415
        spec = importlib.util.find_spec('jieba')
        origin = getattr(spec, 'origin', None) if spec else None
        if origin:
            path = Path(origin).resolve().parent / 'dict.txt'
            if path.is_file():
                return str(path)
    except Exception:
        return ''
    return ''


def available():
    return bool(find_core_bin() and find_jieba_dict())


def compute_word_cloud(texts, *, stopwords, noise, excluded, url_pattern,
                       strip_chars, top=64, timeout=120):
    """Return {'words': [{word,count}], 'engine': 'jieba-rs'} or None.

    Any failure (missing binary, bad output, timeout) returns None so callers
    fall back to the in-process Python implementation without failing a report.
    """
    binary = find_core_bin()
    dict_path = find_jieba_dict()
    if not binary or not dict_path:
        return None
    payload = {
        'texts': [str(t) for t in texts],
        'dict': dict_path,
        'url': url_pattern,
        'strip': strip_chars,
        'stopwords': sorted({str(x) for x in stopwords}),
        'noise': sorted({str(x) for x in noise}),
        'excluded': sorted({str(x) for x in excluded}),
        'top': int(top),
    }
    try:
        proc = subprocess.run(
            [binary, 'wordcloud'],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True, text=True, encoding='utf-8', errors='replace',
            timeout=timeout,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None
    try:
        data = json.loads(proc.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return None
    if not isinstance(data, dict) or not data.get('success'):
        return None
    words = data.get('words')
    if not isinstance(words, list):
        return None
    return {'words': words, 'engine': str(data.get('engine') or 'jieba-rs')}
