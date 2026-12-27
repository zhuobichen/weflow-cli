"""Read-side chat visibility (issue #31) for Python scripts.

Mirrors `src/services/visibilityService.ts`. Only canonical wxid / chatroom ids
are matched; names/remarks are resolved to wxid before reaching this filter.

Config (same `~/.weflow-cli/config.json` as the CLI):
  readVisibility: "off" (default) | "blacklist" | "whitelist"
  whitelistEntries / blacklistEntries: [{wxid, displayName, ...}]
Blacklist always wins. In whitelist mode an empty whitelist hides everything.
"""
from __future__ import annotations

import os


def _wxid_set(items):
    out = set()
    for item in items or []:
        if isinstance(item, dict):
            wxid = item.get('wxid')
        else:
            wxid = item
        if isinstance(wxid, str) and wxid.strip():
            out.add(wxid.strip())
    return out


def normalize_mode(value):
    v = str(value or '').strip().lower()
    if v in ('blacklist', 'block', 'deny'):
        return 'blacklist'
    if v in ('whitelist', 'allow'):
        return 'whitelist'
    return 'off'


def load_state(config=None):
    if config is None:
        from _utils import load_config
        config = load_config() or {}
    mode = normalize_mode(config.get('readVisibility'))
    if mode == 'off':
        return {'mode': mode, 'allowed': set(), 'blocked': set()}
    # Keep whitelist key-presence semantics conservative (do not union old
    # `whitelist` when `whitelistEntries` exists, which would expand read
    # permissions). For blacklist (deny list), union both views so Python stays
    # aligned with TS `visibilityService` / `WhitelistService`.
    wl = config['whitelistEntries'] if 'whitelistEntries' in config and config.get('whitelistEntries') is not None else config.get('whitelist')
    allowed = _wxid_set(wl)
    blocked = _wxid_set(config.get('blacklistEntries')) | _wxid_set(config.get('blacklist'))
    return {'mode': mode, 'allowed': allowed, 'blocked': blocked}


def is_visible(talker, state):
    if not state or state.get('mode') == 'off':
        return True
    tid = str(talker or '').strip()
    if not tid:
        return True
    if tid in state.get('blocked', set()):
        return False
    if state.get('mode') == 'whitelist':
        return tid in state.get('allowed', set())
    return True


def filter_talkers(talkers, state):
    return [t for t in talkers if is_visible(t, state)]


def env_enabled():
    """True when an invocation explicitly wants visibility filtering.

    Kept for callers that already have a state dict; the normal path is
    `load_state(config)` so CLI and MCP agree on the same config file.
    """
    return bool(os.environ.get('WEFLOW_READ_VISIBILITY'))
