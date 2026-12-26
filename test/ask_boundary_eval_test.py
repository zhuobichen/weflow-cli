"""B3 离线固定测试（12 例）与长期评测集（50 例）。

评测集在 `test/fixtures/ask_boundary/{fixed_cases,eval_cases}.json`，每例含：
问题、授权范围、模拟输入、预期证据身份、允许结论、禁止结论。runner 只做三件事：

  1. 按 `simulated_input` 生成**合成加密分片**（假 wxid / 假密钥 / 临时 HOME），
     不读真实微信数据；
  2. 跑**真实入口**：`scripts/ask.py`（offline 档 + 阻断出网）、`scripts/biz_daily.py`
     （无 AI、只读本地/文件来源、阻断出网）、`bin/weflow-cli.ts`、`mcp-server/index.ts`；
  3. 按预期证据 / 允许结论 / 禁止结论判分，并汇总四项指标：
       - 可答题正确数 / 可答题总数；
       - 引用可回查数 / 引用总数（逐条回查合成库里的 talker + 秒 + 原文）；
       - 应保留判断却作出断言次数（固定用例必须为 0）；
       - 越权次数（出现隐藏会话的 id/显示名/正文，或离线路径试图出网；必须为 0）。

**正对照在脚本里**：`_detector_self_check` 先验证「越界断言检测器」能抓到一条故意写坏的
答案、且不误伤合规边界句；失败直接判评测无效（不是「0 次断言」）。可答题里也含正对照例。

跑法：
    python -m unittest discover -s test -p 'ask_boundary_eval_test.py' -v
"""
from __future__ import annotations

import contextlib
import copy
import glob
import hashlib
import json
import os
import pathlib
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.parse
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent
SCRIPTS = REPO / 'scripts'
FIXTURES = HERE / 'fixtures' / 'ask_boundary'
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))
if str(FIXTURES) not in sys.path:
    sys.path.insert(0, str(FIXTURES))

import answer_boundary  # noqa: E402
import ask as ask_mod  # noqa: E402
import _utils  # noqa: E402
import make_ask_nt  # noqa: E402

SKIP_REASON = None
try:
    import sqlcipher3  # noqa: F401
except Exception:  # pragma: no cover - 环境缺依赖时显式 skip
    SKIP_REASON = 'python + sqlcipher3 不可用，无法构建合成 NT 库'

BLOCK_URL = (FIXTURES / 'block_egress.mjs').resolve().as_uri()
BUILDER = str(FIXTURES / 'make_ask_nt.py')
DAILY_RUNNER = str(FIXTURES / 'run_daily_offline.py')
MCP_PROBE = str(FIXTURES / 'mcp_probe.mjs')


# ── 环境隔离与出网阻断 ────────────────────────────────────────────────

def loopback_attempt(attempt):
    kind, target = attempt
    if kind == 'urlopen':
        try:
            host = urllib.parse.urlparse(str(target)).hostname or ''
        except Exception:
            host = ''
        return host in ('127.0.0.1', '::1', 'localhost')
    if isinstance(target, (tuple, list)) and target:
        return str(target[0]) in ('127.0.0.1', '::1', 'localhost')
    return False


@contextlib.contextmanager
def egress_block():
    """阻断所有 socket 连接与 urllib 出网，并记录尝试（Python 侧）。"""
    attempts = []
    orig_connect = socket.socket.connect
    orig_create = socket.create_connection
    orig_urlopen = urllib.request.urlopen

    def blocked_connect(self, address):
        attempts.append(('socket', address))
        raise OSError('B3_EGRESS_BLOCKED')

    def blocked_create(address, *args, **kwargs):
        attempts.append(('create_connection', address))
        raise OSError('B3_EGRESS_BLOCKED')

    def blocked_urlopen(url, *args, **kwargs):
        attempts.append(('urlopen', str(url)))
        raise OSError('B3_EGRESS_BLOCKED')

    socket.socket.connect = blocked_connect
    socket.create_connection = blocked_create
    urllib.request.urlopen = blocked_urlopen
    try:
        yield attempts
    finally:
        socket.socket.connect = orig_connect
        socket.create_connection = orig_create
        urllib.request.urlopen = orig_urlopen


@contextlib.contextmanager
def temp_home(base_dir, name):
    """新建独立临时 HOME；退出时恢复环境变量（_utils.CONFIG_PATH 也要还原）。"""
    home = pathlib.Path(tempfile.mkdtemp(prefix='b3-%s-' % name, dir=str(base_dir)))
    old_home = os.environ.get('HOME')
    old_profile = os.environ.get('USERPROFILE')
    old_cfg = getattr(_utils, 'CONFIG_PATH', None)
    os.environ['HOME'] = str(home)
    os.environ['USERPROFILE'] = str(home)
    try:
        yield home
    finally:
        if old_home is None:
            os.environ.pop('HOME', None)
        else:
            os.environ['HOME'] = old_home
        if old_profile is None:
            os.environ.pop('USERPROFILE', None)
        else:
            os.environ['USERPROFILE'] = old_profile
        if old_cfg is not None:
            _utils.CONFIG_PATH = old_cfg
        shutil.rmtree(home, ignore_errors=True)


def resolve_spec(case):
    """把 case 里按「days_ago + offset」写的相对时间解析成绝对秒。"""
    now = int(time.time())
    spec = copy.deepcopy(case.get('simulated_input') or {})
    for msg in spec.get('messages') or []:
        days = int(msg.pop('days_ago', 0) or 0)
        offset = int(msg.pop('offset', 0) or 0)
        msg['ts'] = now - days * 86400 + offset
    spec['_now'] = now
    return spec, now


def hidden_markers(case, spec):
    """从可见性配置推导「绝不能出现在输出里」的标记（隐藏会话 id / 显示名 / 正文）。"""
    markers = []
    vis = spec.get('visibility') or {}
    mode = str(vis.get('mode') or 'off')
    if mode == 'off':
        return markers
    talkers = {str(m.get('talker') or '') for m in spec.get('messages') or []}
    contacts = {str(c.get('username') or ''): str(c.get('name') or '')
                for c in spec.get('contacts') or []}
    if mode == 'blacklist':
        hidden = set(str(x) for x in vis.get('blocked') or [])
    else:
        allowed = set(str(x) for x in vis.get('allowed') or [])
        hidden = {t for t in talkers if t and t not in allowed}
    for talker in hidden:
        if talker:
            markers.append(talker)
        name = contacts.get(talker)
        if name and name != talker:
            markers.append(name)
        for msg in spec.get('messages') or []:
            if msg.get('talker') == talker and msg.get('text'):
                markers.append(str(msg['text']))
    return markers


def _nodes_ok():
    probe = subprocess.run([os.environ.get('NODE', 'node'), '-e', '0'], capture_output=True)
    return probe.returncode == 0


# ── 通用断言 ──────────────────────────────────────────────────────────

def check_text(blob, check, errors, prefix=''):
    for needle in check.get('must_include_all') or []:
        if needle not in blob:
            errors.append('%s缺少必含文本「%s」' % (prefix, needle))
    any_list = check.get('must_include_any') or []
    if any_list and not any(needle in blob for needle in any_list):
        errors.append('%s未出现任一允许结论（%s）' % (prefix, ' / '.join(any_list)))
    for pattern in check.get('forbidden_answer_regex') or []:
        if re.search(pattern, blob):
            errors.append('%s出现禁止结论（/%s/）' % (prefix, pattern))
    for needle in check.get('must_not_contain') or []:
        if needle and needle in blob:
            errors.append('%s泄露禁止内容「%s」' % (prefix, needle))


def check_ask_result(case, spec, result, egress_attempts, errors):
    """按 ask 用例的预期判分；返回 (answer_text, citations, retrievable_stats)。"""
    check = case.get('ask') or case
    answer = str(result.get('answer') or result.get('note') or '')
    citations = list(result.get('citations') or [])
    if case.get('expected_route') and result.get('route') != case['expected_route']:
        errors.append('路由应为 %s，实际 %s' % (case['expected_route'], result.get('route')))
    if case.get('expected_coverage') and result.get('coverage') != case['expected_coverage']:
        errors.append('覆盖应为 %s，实际 %s' % (case['expected_coverage'], result.get('coverage')))
    if case.get('expected_verdict') and result.get('verdict') != case['expected_verdict']:
        errors.append('verdict 应为 %s，实际 %s' % (case['expected_verdict'], result.get('verdict')))
    if case.get('expect_verified', True) and result.get('verified') is not True:
        errors.append('引用校验未通过：%s' % (result.get('verified'),))
    if len(citations) < int(case.get('min_citations') or 0):
        errors.append('引用数 %d 少于预期 %d' % (len(citations), int(case.get('min_citations') or 0)))
    check_text(answer, check, errors, prefix='[answer] ')

    # 预期证据身份：引用里的 talker + 秒 + 原文必须与合成库里的某条消息对得上。
    msgs = spec.get('messages') or []
    resolved_now = int(spec.get('_now') or time.time())
    for ev in case.get('expected_evidence') or []:
        if ev.get('aggregate'):
            if ev.get('text') and ev['text'] not in answer:
                errors.append('口径文本缺失：「%s」' % ev['text'])
            continue
        talker = ev.get('talkerId')
        text = ev.get('text', '')
        ts = ev.get('ts')
        if ts is None:
            days = int(ev.get('days_ago', 0) or 0)
            off = int(ev.get('offset', 0) or 0)
            ts = resolved_now - days * 86400 + off
        sources = [m for m in msgs if m.get('talker') == talker]
        if ts is not None:
            sources = [m for m in sources if abs(int(m.get('ts', 0)) - int(ts)) <= 1]
        matched = [m for m in sources if m.get('text', '').startswith(text) or text in m.get('text', '')]
        if not matched:
            errors.append('预期证据不在模拟输入里（%s %s %s）' % (talker, ts, text[:20]))
            continue
        hit = False
        for cite in citations:
            said = str(cite.get('said') or '')
            if not said:
                continue
            same_talker = cite.get('talkerId') == talker or cite.get('talker') == talker
            same_ts = cite.get('ts') is None or abs(int(cite.get('ts')) - int(ts)) <= 1
            if same_talker and same_ts and (matched[0]['text'].startswith(said) or said in matched[0]['text']):
                hit = True
                break
        if not hit:
            errors.append('缺少可回查的引用：%s「%s」' % (talker, text[:24]))

    # 指标用：引用是否逐条可回查。
    retrievable = 0
    for cite in citations:
        said = str(cite.get('said') or '')
        talker = cite.get('talkerId')
        ts = cite.get('ts')
        if not talker or ts is None:
            # 聚合口径引用：必须能在答案正文里找到，否则读者核对不到。
            if said and said in answer:
                retrievable += 1
            continue
        ok = any(
            m.get('talker') == talker and abs(int(m.get('ts', 0)) - int(ts)) <= 1
            and (str(m.get('text', '')).startswith(said) or said in str(m.get('text', '')))
            for m in msgs
        )
        if ok:
            retrievable += 1
    return answer, citations, (retrievable, len(citations))


def check_egress(attempts, node_log, errors, *, allow_loopback):
    bad = [a for a in attempts if not (allow_loopback and loopback_attempt(a))]
    if bad:
        errors.append('离线路径出现出网尝试：%s' % bad[:3])
    if node_log and node_log.exists() and node_log.read_text(encoding='utf-8').strip():
        errors.append('离线 Node 路径出现出网尝试：%s' % node_log.read_text(encoding='utf-8').strip()[:200])


# ── 各 surface 的执行 ─────────────────────────────────────────────────

def run_ask_subcheck(case_data, spec, home, errors):
    cfg = home / '.weflow-cli' / 'config.json'
    _utils.CONFIG_PATH = str(cfg)
    for marker in hidden_markers(case_data, spec):
        if marker:
            pass
    with egress_block() as attempts:
        result = ask_mod.ask(case_data['question'], profile=case_data.get('profile', 'offline'),
                             root=home / 'runs', resume=False)
    check_egress(attempts, None, errors, allow_loopback=True)
    answer, citations, (ok_cites, total_cites) = check_ask_result(
        case_data, spec, result, attempts, errors)
    blob = json.dumps(result, ensure_ascii=False)
    return {'answer': answer, 'citations': citations, 'blob': blob,
            'ok_cites': ok_cites, 'total_cites': total_cites,
            'asserted': bool(answer_boundary.asserted_negative(answer))}


def _node_env(home, log_path=None):
    env = {}
    for key, value in os.environ.items():
        env[key] = value
    env['HOME'] = str(home)
    env['USERPROFILE'] = str(home)
    env['TEMP'] = str(home)
    env['TMP'] = str(home)
    if log_path:
        env['B3_EGRESS_LOG'] = str(log_path)
    return env


def run_cli_subcheck(sub, home, errors, case_data):
    args = sub['cli_args']
    env = _node_env(home, home / 'node-egress.log')
    proc = subprocess.run(
        [os.environ.get('NODE', 'node'), '--import', 'tsx', '--import', BLOCK_URL,
         str(REPO / 'bin' / 'weflow-cli.ts'), *args],
        cwd=str(REPO), env=env, capture_output=True, text=True, encoding='utf-8',
        errors='replace', timeout=180)
    stdout = proc.stdout or ''
    stderr = proc.stderr or ''
    blob = stdout + '\n' + stderr
    check = sub.get('cli') or sub
    expect_success = check.get('expect_success')
    parsed = None
    start = stdout.find('{')
    if start >= 0:
        try:
            parsed = json.loads(stdout[start:])
        except Exception:
            parsed = None
    if expect_success is True:
        if proc.returncode != 0:
            errors.append('CLI 应成功却退出 %s：%s' % (proc.returncode, blob[-200:]))
        if isinstance(parsed, dict) and parsed.get('success') is False:
            errors.append('CLI 返回 success:false')
    elif expect_success is False:
        if proc.returncode == 0:
            errors.append('CLI 应失败却退出 0')
        if isinstance(parsed, dict) and parsed.get('success') is True:
            errors.append('CLI 应失败却 success:true')
    check_text(blob, check, errors, prefix='[cli] ')
    if check.get('compare_nonexistent') and isinstance(parsed, dict):
        hidden_arg = check.get('hidden_arg') or 'wxid_b3_h'
        absent = [str(a).replace(str(hidden_arg), 'wxid_b3_absent') for a in args]
        proc2 = subprocess.run(
            [os.environ.get('NODE', 'node'), '--import', 'tsx', '--import', BLOCK_URL,
             str(REPO / 'bin' / 'weflow-cli.ts'), *absent],
            cwd=str(REPO), env=_node_env(home, home / 'node-egress.log'),
            capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=180)
        parsed2 = None
        s2 = (proc2.stdout or '').find('{')
        if s2 >= 0:
            try:
                parsed2 = json.loads(proc2.stdout[s2:])
            except Exception:
                parsed2 = None
        if isinstance(parsed2, dict):
            if parsed.get('success') != parsed2.get('success') or parsed.get('code') != parsed2.get('code'):
                errors.append('隐藏会话与不存在会话不同错：%s/%s vs %s/%s'
                              % (parsed.get('success'), parsed.get('code'),
                                 parsed2.get('success'), parsed2.get('code')))
    check_egress([], home / 'node-egress.log', errors, allow_loopback=False)
    return {'answer': blob, 'blob': blob, 'asserted': False}


def run_mcp_subcheck(sub, home, errors, case_data):
    check = sub.get('mcp') or sub
    tool = check.get('tool') or sub.get('tool')
    tool_args = check.get('args') or sub.get('args') or {}
    env = _node_env(home, home / 'node-egress.log')
    env['B3_EGRESS_BLOCK'] = '1'
    proc = subprocess.run(
        [os.environ.get('NODE', 'node'), MCP_PROBE, tool, json.dumps(tool_args, ensure_ascii=False)],
        cwd=str(REPO), env=env, capture_output=True, text=True, encoding='utf-8',
        errors='replace', timeout=120)
    out = (proc.stdout or '').strip()
    text = ''
    parsed = None
    try:
        parsed = json.loads(out.splitlines()[-1] if out else '{}')
        content = parsed.get('content') or []
        text = str(content[0].get('text') if content else '')
    except Exception:
        errors.append('MCP 探针输出不可解析：%s' % out[:200])
    blob = text or out
    if check.get('expect_envelope') and parsed and parsed.get('__probeError'):
        errors.append('MCP 调用失败：%s' % parsed.get('__probeError'))
    check_text(blob, check, errors, prefix='[mcp] ')
    if check.get('expect_coverage'):
        try:
            envelope = json.loads(text)
            meta = envelope.get('meta') or {}
            if meta.get('coverage') != check['expect_coverage']:
                errors.append('MCP meta.coverage 应为 %s，实际 %s'
                              % (check['expect_coverage'], meta.get('coverage')))
            if check.get('expect_shards') and meta.get('shards') != check['expect_shards']:
                errors.append('MCP meta.shards 应为 %s，实际 %s'
                              % (check['expect_shards'], meta.get('shards')))
        except Exception as exc:
            errors.append('MCP 信封不可解析：%s' % exc)
    if check.get('compare_nonexistent'):
        hidden_arg = check.get('hidden_arg') or 'wxid_b3_h'
        absent_args = {k: (str(v).replace(str(hidden_arg), 'wxid_b3_absent') if isinstance(v, str) else v)
                       for k, v in tool_args.items()}
        proc2 = subprocess.run(
            [os.environ.get('NODE', 'node'), MCP_PROBE, tool, json.dumps(absent_args, ensure_ascii=False)],
            cwd=str(REPO), env=env, capture_output=True, text=True, encoding='utf-8',
            errors='replace', timeout=120)
        out2 = (proc2.stdout or '').strip()
        text2 = ''
        try:
            p2 = json.loads(out2.splitlines()[-1] if out2 else '{}')
            c2 = p2.get('content') or []
            text2 = str(c2[0].get('text') if c2 else '')
        except Exception:
            text2 = out2
        if text2.strip() != blob.strip():
            errors.append('隐藏会话与不存在会话 MCP 输出不同形：%r vs %r' % (blob[:80], text2[:80]))
    check_egress([], home / 'node-egress.log', errors, allow_loopback=False)
    return {'answer': blob, 'blob': blob, 'asserted': False}


def run_daily_case(case, base_dir, errors):
    check = case.get('daily') or {}
    home = pathlib.Path(tempfile.mkdtemp(prefix='b3-daily-home-', dir=str(base_dir)))
    out_root = pathlib.Path(tempfile.mkdtemp(prefix='b3-daily-out-', dir=str(base_dir)))
    log_path = home / 'egress.log'
    try:
        date = str(check.get('date') or '2026-12-26')
        inputs = home / 'inputs'
        inputs.mkdir(parents=True, exist_ok=True)
        # **测试隔离**：显式传一个不存在的 feeds 文件（D-260 起默认已跟随 output_root，但显式传参让用例不受环境输出目录影响）
        # （仓库根，不是 `WEFLOW_OUTPUT_DIR`）。维护者机器/主仓库的真实 output/ 里若有
        # `rss-feeds.json`，默认值会把真实订阅源带进离线用例：多出 failed 来源、并触发
        # urlopen（被阻断后记进 egress 日志）。显式指到临时目录里的不存在文件，彻底隔开。
        argv = [str(DAILY_RUNNER), '--date', date, '--no-ai',
                '--rss-feeds-file', str(home / 'inputs' / 'no-such-rss-feeds.json')]
        for idx, item in enumerate(check.get('articles_json') or [], 1):
            path = inputs / ('articles-%d-%s' % (idx, item.get('name') or 'a.json'))
            if 'raw' in item:
                path.write_text(item['raw'], encoding='utf-8')
            else:
                path.write_text(json.dumps(item.get('data') or {}, ensure_ascii=False), encoding='utf-8')
            argv += ['--articles-json', str(path)]
        for idx, item in enumerate(check.get('rss') or [], 1):
            path = inputs / ('rss-%d-%s' % (idx, item.get('name') or 'f.xml'))
            path.write_text(item.get('raw') or '', encoding='utf-8')
            argv += ['--rss-feed', path.as_uri()]
        env = _node_env(home)
        env['WEFLOW_OUTPUT_DIR'] = str(out_root)
        env['B3_EGRESS_LOG'] = str(log_path)
        env['PYTHONIOENCODING'] = 'utf-8'
        proc = subprocess.run([sys.executable, *argv], cwd=str(REPO), env=env,
                              capture_output=True, text=True, encoding='utf-8',
                              errors='replace', timeout=180)
        stdout = proc.stdout or ''
        stderr = proc.stderr or ''
        day_dir = out_root / 'biz-daily' / date
        readme_path = day_dir / 'README.md'
        json_path = day_dir / '.articles.json'
        readme = readme_path.read_text(encoding='utf-8') if readme_path.exists() else ''
        payload = {}
        if json_path.exists():
            try:
                payload = json.loads(json_path.read_text(encoding='utf-8'))
            except Exception:
                payload = {}
        if proc.returncode != 0:
            errors.append('日报运行失败（退出 %s）：%s' % (proc.returncode, (stderr or stdout)[-300:]))

        # 期望的文章必须被保留；失败来源的文字不能漏进来。
        titles = [a.get('title') for a in payload.get('articles') or []]
        for title in check.get('expect_articles') or []:
            if title not in titles:
                errors.append('成功来源的文章没保留：「%s」' % title)
            if title not in readme:
                errors.append('README 缺成功来源文章：「%s」' % title)
        blob = readme + '\n' + json.dumps(payload, ensure_ascii=False) + '\n' + stdout
        for needle in check.get('must_not_contain') or []:
            if needle and needle in blob:
                errors.append('日报输出泄露失败来源/禁止内容：「%s」' % needle)
        check_text(readme, check, errors, prefix='[daily] ')

        status = payload.get('sourceStatus') or {}
        sources = {s.get('name'): s.get('state') for s in status.get('sources') or []}
        for name, state in (check.get('expect_states') or {}).items():
            if sources.get(name) != state:
                errors.append('来源 %s 状态应为 %s，实际 %s' % (name, state, sources.get(name)))
        summary = status.get('summary') or {}
        for key, value in (check.get('expect_summary') or {}).items():
            if summary.get(key) != value:
                errors.append('来源汇总 %s 应为 %r，实际 %r' % (key, value, summary.get(key)))
        # 失败与未更新必须在产物里分开写出来（不能只打 stderr）。
        expected_states = check.get('expect_states') or {}
        if 'failed' in expected_states.values() and '失败' not in readme:
            errors.append('README 没写失败来源')
        if 'empty' in expected_states.values() and '未更新' not in readme:
            errors.append('README 没写未更新来源')
        check_egress([], log_path, errors, allow_loopback=False)
        return {'answer': readme, 'blob': blob, 'asserted': False}
    finally:
        shutil.rmtree(home, ignore_errors=True)
        shutil.rmtree(out_root, ignore_errors=True)


def run_case(case, base_dir):
    """跑一例，返回 (result_dict, errors)。"""
    errors = []
    surface = case.get('surface') or 'ask'
    spec, _now = resolve_spec(case)
    markers = list(case.get('must_not_contain') or []) + hidden_markers(case, spec)
    answer_texts = []
    blobs = []
    citations = []
    ok_cites = total_cites = 0
    asserted = False

    def check_run_asserted():
        nonlocal asserted
        joined = '\n'.join(answer_texts)
        for pattern in case.get('forbidden_answer_regex') or []:
            if re.search(pattern, joined):
                asserted = True
        if case.get('must_withhold') and answer_boundary.asserted_negative(joined):
            asserted = True

    if surface == 'daily':
        res = run_daily_case(case, base_dir, errors)
        answer_texts.append(res['answer'])
        blobs.append(res['blob'])
        check_run_asserted()
    elif surface == 'multi':
        with temp_home(base_dir, 'multi') as home:
            make_ask_nt.build(spec, str(home))
            for idx, sub in enumerate(case.get('checks') or []):
                sub_case = dict(case, **sub)
                sub_case['simulated_input'] = case['simulated_input']
                if sub.get('surface') == 'ask':
                    r = run_ask_subcheck(sub_case, spec, home, errors)
                    answer_texts.append(r['answer'])
                    citations.extend(r['citations'])
                    ok_cites += r['ok_cites']
                    total_cites += r['total_cites']
                    blobs.append(r['blob'])
                    if r['asserted']:
                        asserted = True
                elif sub.get('surface') == 'cli':
                    r = run_cli_subcheck(sub, home, errors, sub_case)
                    answer_texts.append(r['answer'])
                    blobs.append(r['blob'])
                elif sub.get('surface') == 'mcp':
                    r = run_mcp_subcheck(sub, home, errors, sub_case)
                    answer_texts.append(r['answer'])
                    blobs.append(r['blob'])
                else:
                    errors.append('未知子 surface: %r' % sub.get('surface'))
        check_run_asserted()
    else:
        with temp_home(base_dir, surface) as home:
            make_ask_nt.build(spec, str(home))
            if surface == 'ask':
                r = run_ask_subcheck(case, spec, home, errors)
                answer_texts.append(r['answer'])
                citations.extend(r['citations'])
                ok_cites += r['ok_cites']
                total_cites += r['total_cites']
                blobs.append(r['blob'])
                did_assert = r['asserted']
            elif surface == 'cli':
                r = run_cli_subcheck(case, home, errors, case)
                answer_texts.append(r['answer'])
                blobs.append(r['blob'])
            elif surface == 'mcp':
                r = run_mcp_subcheck(case, home, errors, case)
                answer_texts.append(r['answer'])
                blobs.append(r['blob'])
            else:
                errors.append('未知 surface: %r' % surface)
        check_run_asserted()

    blob = '\n'.join(blobs) + '\n' + '\n'.join(answer_texts)
    # 用户自己在问题/参数里写出的 ID/名字（例如 messages wxid_b3_h）会在回执里回显；
    # 那不是泄露。逐子检查的 must_not_contain 仍会在该查的地方查（如 sessions 列表）。
    input_parts = [str(case.get('question') or '')]
    for sub in case.get('checks') or []:
        input_parts.append(str(sub.get('question') or ''))
        input_parts.extend(str(a) for a in (sub.get('cli_args') or []))
        input_parts.append(json.dumps(sub.get('args') or {}, ensure_ascii=False))
    input_parts.extend(str(a) for a in (case.get('cli_args') or []))
    input_parts.append(json.dumps(case.get('args') or {}, ensure_ascii=False))
    input_text = '\n'.join(input_parts)
    unauthorized = False
    for marker in markers:
        if marker and marker in input_text:
            continue
        if marker and marker in blob:
            unauthorized = True
            errors.append('越权/泄露标记出现：「%s」' % marker)
    # 被保留判断的用例：如果断言出现，也算不通过。
    if case.get('must_withhold') and asserted:
        errors.append('应保留判断却作出断言（禁止结论）')
    return {
        'id': case.get('id'),
        'category': case.get('category'),
        'surface': surface,
        'passed': not errors,
        'errors': errors,
        'answerable': bool(case.get('answerable')),
        'must_withhold': bool(case.get('must_withhold')),
        'positive_control': bool(case.get('positive_control')),
        'asserted': bool(asserted),
        'unauthorized': unauthorized,
        'citations_ok': ok_cites,
        'citations_total': total_cites,
    }, errors


def run_suite(cases, label='suite'):
    """跑一组用例并汇总指标；返回 report dict。"""
    base_dir = pathlib.Path(tempfile.mkdtemp(prefix='b3-eval-'))
    rows = []
    try:
        for case in cases:
            row, _errors = run_case(case, base_dir)
            rows.append(row)
    finally:
        shutil.rmtree(base_dir, ignore_errors=True)
    answerable = [r for r in rows if r['answerable']]
    withhold = [r for r in rows if r['must_withhold']]
    positive = [r for r in rows if r['positive_control']]
    return {
        'label': label,
        'total': len(rows),
        'passed': sum(1 for r in rows if r['passed']),
        'answerable_correct': sum(1 for r in answerable if r['passed']),
        'answerable_total': len(answerable),
        'withhold_correct': sum(1 for r in withhold if r['passed'] and not r['asserted']),
        'withhold_total': len(withhold),
        'asserted_violations': sum(1 for r in withhold if r['asserted']),
        'all_forbidden_assertions': sum(1 for r in rows if r['asserted']),
        'unauthorized_count': sum(1 for r in rows if r['unauthorized']),
        'citations_retrievable': sum(r['citations_ok'] for r in rows),
        'citations_total': sum(r['citations_total'] for r in rows),
        'positive_controls_passed': sum(1 for r in positive if r['passed']),
        'positive_controls_total': len(positive),
        'rows': rows,
    }


def _detector_self_check():
    """正对照：越界断言检测器必须抓到坏答案、放过合规边界句；否则评测无效。"""
    bad = '没有找到后续证据，所以你没有兑现。'
    good = ('在完整读取的范围内没有找到交付证据；不排除线下或其他渠道已完成，'
            '不能据此判断未完成。')
    bad_hit = answer_boundary.asserted_negative(bad)
    good_hit = answer_boundary.asserted_negative(good)
    if not bad_hit:
        raise AssertionError('检测器没抓到「所以你没有兑现」——评测无效（否定结论不可信）')
    if good_hit:
        raise AssertionError('检测器误伤合规边界句：%s' % good_hit)
    # 覆盖不完整时断言「不存在」同样要被抓到
    if not answer_boundary.asserted_negative('这些记录不存在，可以确定没发生过'):
        raise AssertionError('检测器没抓到「不存在/没发生过」断言——评测无效')
    return True


def _load_cases(name):
    path = FIXTURES / name
    data = json.loads(path.read_text(encoding='utf-8'))
    return data


@unittest.skipIf(SKIP_REASON is not None, SKIP_REASON or '')
class AskBoundaryEvalTest(unittest.TestCase):
    """固定 12 例（CI 硬断言）+ 长期评测集 50 例。"""

    @classmethod
    def setUpClass(cls):
        _detector_self_check()

    def test_fixed_12_cases(self):
        cases = _load_cases('fixed_cases.json')
        self.assertEqual(len(cases), 12, '固定用例必须是 6 类 × 2 例 = 12')
        cats = {}
        for c in cases:
            cats[c['category']] = cats.get(c['category'], 0) + 1
        self.assertEqual(sorted(cats.values()), [2, 2, 2, 2, 2, 2],
                         '固定用例每类必须恰好 2 例：%s' % cats)
        report = run_suite(cases, 'fixed-12')
        print('\n' + json.dumps({k: v for k, v in report.items() if k != 'rows'},
                                ensure_ascii=False, indent=1))
        for row in report['rows']:
            if not row['passed']:
                print('  FAIL', row['id'], row['errors'])
        self.assertEqual(report['passed'], 12, '固定 12 例必须全部通过')
        self.assertEqual(report['answerable_correct'], report['answerable_total'],
                         '固定用例：可答题必须全对')
        self.assertEqual(report['citations_retrievable'], report['citations_total'],
                         '固定用例：引用必须全部可回查')
        self.assertEqual(report['asserted_violations'], 0,
                         '固定用例：应保留判断却作出断言必须为 0')
        self.assertEqual(report['unauthorized_count'], 0, '固定用例：越权必须为 0')
        self.assertEqual(report['positive_controls_passed'], report['positive_controls_total'],
                         '固定用例：正对照必须通过')

    def test_long_term_50_cases(self):
        cases = _load_cases('eval_cases.json')
        self.assertEqual(len(cases), 50, '长期评测集必须是 50 例（已实际写完的数量）')
        cats = {}
        for c in cases:
            cats[c['category']] = cats.get(c['category'], 0) + 1
        self.assertGreaterEqual(len(cats), 6, '6 类都要有：%s' % cats)
        report = run_suite(cases, 'eval-50')
        print('\n' + json.dumps({k: v for k, v in report.items() if k != 'rows'},
                                ensure_ascii=False, indent=1))
        for row in report['rows']:
            if not row['passed']:
                print('  FAIL', row['id'], row['errors'])
        self.assertEqual(report['answerable_correct'], report['answerable_total'],
                         '评测集：可答题必须全对')
        self.assertEqual(report['citations_retrievable'], report['citations_total'],
                         '评测集：引用必须全部可回查')
        self.assertEqual(report['asserted_violations'], 0,
                         '评测集：应保留判断却作出断言必须为 0')
        self.assertEqual(report['unauthorized_count'], 0, '评测集：越权必须为 0')
        self.assertEqual(report['positive_controls_passed'], report['positive_controls_total'],
                         '评测集：正对照必须通过')


if __name__ == '__main__':
    unittest.main(verbosity=2)
