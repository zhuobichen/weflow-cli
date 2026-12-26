#!/usr/bin/env python3
"""本地常驻 daemon（P1-1）：让 MCP / CLI 在多次调用之间复用已加载的 Python 模块与媒体索引缓存。

安全与边界：
- 只监听本机：POSIX 用 Unix domain socket（`~/.weflow-cli/daemon.sock`，权限 0600）；
  Windows 用 `127.0.0.1` 的临时端口。状态文件 `~/.weflow-cli/daemon.json`（0600）记 pid/版本/
  地址/随机令牌；每个请求都要带令牌（常量时间比较）。
- 只执行白名单里的**只读脚本**（默认 `read_image.py`；`WEFLOW_DAEMON_ALLOWED_SCRIPTS` 可加
  逗号分隔的 basename，仅用于测试/诊断，不能带路径分隔符）。
- 不落明文库：进程内只缓存媒体索引（`WEFLOW_MEDIA_CACHE=1` 时由 `read_image.py` 管理，按文件
  签名 + TTL 失效；微信没运行时结果不缓存）与已导入的模块；没有数据库副本、没有密钥写入。
- 生命周期：SIGTERM/SIGINT 或 `shutdown` 方法会把状态文件/socket 清掉后退出；状态文件里的
  pid 由 Node 侧 `localDaemon.ts` 校验，避免误连/误杀旧进程。

协议（每连接一行一个 JSON 请求 → 一行一个 JSON 响应）：
  {"id": 1, "token": "...", "method": "ping"}
  → {"id": 1, "ok": true, "result": {"version": 1, "pid": ..., ...}}
方法：`ping` / `warmup` / `call`（`params: {script, args}`，返回与 pythonBridge.runPythonJson 同形的
`{ok, data?, error?, stderr?}`）/ `shutdown`。
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import re
import secrets
import socket
import sys
import time
import traceback

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

VERSION = 1
DEFAULT_ALLOWED = {'read_image.py'}
os.environ.setdefault('WEFLOW_MEDIA_CACHE', '1')
STARTED = time.time()
STOP = False


def _home() -> str:
    return os.environ.get('WEFLOW_DAEMON_HOME') or os.path.join(os.path.expanduser('~'), '.weflow-cli')


def state_path() -> str:
    return os.path.join(_home(), 'daemon.json')


def socket_path() -> str:
    return os.path.join(_home(), 'daemon.sock')


def allowed_scripts() -> set[str]:
    extra = set()
    for item in (os.environ.get('WEFLOW_DAEMON_ALLOWED_SCRIPTS') or '').split(','):
        name = item.strip()
        if name and '/' not in name and '\\' not in name and name.endswith('.py') and '..' not in name:
            extra.add(name)
    return DEFAULT_ALLOWED | extra


def _tail(text: str, limit: int = 300) -> str:
    return ' | '.join([line for line in str(text or '').strip().splitlines() if line][-3:])[:limit]


def _write_state(state: dict) -> None:
    os.makedirs(_home(), exist_ok=True)
    tmp = state_path() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(state, fh, ensure_ascii=False)
    os.replace(tmp, state_path())
    try:
        os.chmod(state_path(), 0o600)
    except OSError:
        pass


def _cleanup_files(pid: int) -> None:
    try:
        with open(state_path(), encoding='utf-8') as fh:
            if int(json.load(fh).get('pid') or 0) != pid:
                return
    except Exception:
        return
    try:
        os.remove(state_path())
    except OSError:
        pass
    if os.name != 'nt':
        try:
            os.remove(socket_path())
        except OSError:
            pass


_MODULES: dict = {}

# daemon 的预热/调用结果会进 `daemon start --json` / `check --json` / MCP 日志：
# 把错误里的本机绝对路径替换成 <path>，不把用户名/目录结构带出去。
_PATH_RE = re.compile(r"(?:[A-Za-z]:[\\/]|/)[^\s\"'`]+")


def _safe_diag(text: str, limit: int = 200) -> str:
    return _PATH_RE.sub('<path>', str(text or ''))[:limit]


def _missing_dependencies() -> list[str]:
    """daemon 真正依赖的 Python 包（缺了预热必然失败）；按固定顺序返回，便于稳定断言。"""
    missing: list[str] = []
    import importlib
    for name in ('sqlcipher3', 'zstandard'):
        try:
            importlib.import_module(name)
        except Exception:
            missing.append(name)
    return missing


def _load_module(name: str):
    if name in _MODULES:
        return _MODULES[name]
    module_name = name[:-3] if name.endswith('.py') else name
    import importlib
    out, err = io.StringIO(), io.StringIO()
    # 有的脚本在模块级 `import sqlcipher3` 失败时会直接 `sys.exit(1)`（export_chat_html.py 就是）。
    # 以前这里只 catch Exception，SystemExit 会穿透 serve 循环把 daemon 整个杀掉，
    # 客户端只看到“daemon 连接已关闭”，不知道是缺依赖。现在统一转成可诊断的 RuntimeError。
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            mod = importlib.import_module(module_name)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
        tail = _tail('\n'.join([out.getvalue(), err.getvalue()]).strip())
        raise RuntimeError('module exited during import (code %s)%s' % (code, (': ' + tail) if tail else '')) from None
    except KeyboardInterrupt:
        raise
    except BaseException as exc:
        tail = _tail('\n'.join([out.getvalue(), err.getvalue()]).strip())
        detail = _safe_diag(str(exc), 160)
        raise RuntimeError(detail + ((' | ' + tail) if tail else '')) from None
    _MODULES[name] = mod
    return mod


def call_script(script: str, args: list[str]) -> dict:
    if script not in allowed_scripts():
        return {'ok': False, 'error': 'script not allowed'}
    path = os.path.join(SCRIPT_DIR, script)
    if not os.path.isfile(path):
        return {'ok': False, 'error': 'script not found'}
    try:
        mod = _load_module(script)
    except Exception as exc:
        return {'ok': False, 'error': 'load failed: %s' % str(exc)[:160]}
    old_argv, old_out, old_err = sys.argv, sys.stdout, sys.stderr
    buf_out, buf_err = io.StringIO(), io.StringIO()
    code = 0
    try:
        sys.argv = [path] + [str(a) for a in (args or [])]
        sys.stdout, sys.stderr = buf_out, buf_err
        try:
            code = mod.main() or 0
        except SystemExit as exc:
            code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
        except Exception as exc:
            return {'ok': False, 'error': str(exc)[:300], 'stderr': _tail(buf_err.getvalue() or traceback.format_exc())}
    finally:
        sys.argv, sys.stdout, sys.stderr = old_argv, old_out, old_err
    out = buf_out.getvalue()
    err = buf_err.getvalue()
    parsed = None
    for line in reversed([x for x in out.splitlines() if x.strip()]):
        try:
            candidate = json.loads(line)
            if isinstance(candidate, dict):
                parsed = candidate
                break
        except Exception:
            continue
    stderr_tail = _tail(err)
    if code != 0:
        if parsed and isinstance(parsed.get('error'), str) and parsed['error'].strip():
            return {'ok': False, 'error': parsed['error'][:300], 'stderr': stderr_tail}
        return {'ok': False, 'error': '脚本退出码 %s' % code, 'stderr': stderr_tail}
    if parsed is None:
        return {'ok': False, 'error': '脚本没有给出可解析的 JSON', 'stderr': stderr_tail}
    if parsed.get('success') is False:
        return {'ok': False, 'error': str(parsed.get('error') or '脚本报错')[:200], 'stderr': stderr_tail}
    return {'ok': True, 'data': parsed}


def _cache_stats() -> dict:
    try:
        mod = _MODULES.get('read_image.py')
        if mod is not None and hasattr(mod, 'cache_stats'):
            return mod.cache_stats()
    except Exception:
        pass
    return {'entries': 0, 'bytes': 0}


def warmup() -> dict:
    missing = _missing_dependencies()
    info: dict = {
        'ok': True,
        'python': sys.version.split()[0],
        'modules': [],
        'missingDependencies': missing,
        'errors': [],
    }
    errors = info['errors']
    # `fatal` 只收“daemon 的读图/导出模块加载失败”这类会让预热没有意义的问题；
    # `_utils` 配置读取或 v2 key 派生失败只作诊断信息，不把预热判死（微信没在运行时
    # 派生不出 v2 key 是常态，以前也不能因此让 daemon 预热失败）。
    fatal: list[str] = []
    try:
        import _utils
        cfg = _utils.load_config() or {}
        info['config'] = bool(cfg.get('ntDbPath'))
    except Exception as exc:
        info['config'] = False
        info['configError'] = _safe_diag(str(exc), 160)
    for name in ('read_image.py', 'export_chat_html.py'):
        try:
            _load_module(name)
            info['modules'].append(name)
        except Exception as exc:
            msg = '%s: %s' % (name, _safe_diag(str(exc), 120))
            errors.append(msg)
            fatal.append(msg)
    try:
        import nt_common  # noqa: F401
        import nt_decrypt  # noqa: F401
        info['dbModules'] = True
    except Exception as exc:
        info['dbModules'] = False
        msg = 'db modules: %s' % _safe_diag(str(exc), 120)
        errors.append(msg)
        fatal.append(msg)
    try:
        cfg = getattr(sys.modules.get('_utils'), 'load_config', lambda: {})() or {}
        db = cfg.get('ntDbPath') or ''
        E = _MODULES.get('export_chat_html.py')
        if db and os.path.isfile(db) and E is not None:
            account_dir = os.path.dirname(os.path.dirname(os.path.dirname(db)))
            key = E.resolve_v2_media_key(account_dir, E.clean_account_wxid(cfg.get('wxid', '')))
            info['v2Key'] = key is not None
    except Exception as exc:
        errors.append('v2 key: %s' % _safe_diag(str(exc), 120))
    info['mediaCache'] = _cache_stats()
    # 预热不再是“只要协议通了就 ok”：模块加载失败或核心依赖缺失时明确返回 ok:false + code，
    # 让 localDaemon / `daemon start --json` / 测试都能给出“缺什么、下一步做什么”。
    # 只有 `sqlcipher3` 是 daemon 启动期真正不可缺的（read_image / export_chat_html 模块级
    # `import sqlcipher3` 失败会 sys.exit）；`zstandard` 只在解压压缩消息时才用到，
    # 缺它不应让读图 daemon 预热失败（CI 的 node job 就只装了 sqlcipher3-binary）。
    if 'sqlcipher3' in missing:
        info['ok'] = False
        info['code'] = 'PYTHON_DEPENDENCIES_MISSING'
        info['error'] = '缺少 Python 依赖：%s（运行 `weflow-cli setup`，或 `weflow-cli check --json` 查看详情）' % '、'.join(missing)
    elif fatal:
        info['ok'] = False
        info['code'] = 'DAEMON_WARMUP_FAILED'
        info['error'] = 'daemon 预热失败：%s（运行 `weflow-cli check --json` 查看详情，或 `weflow-cli setup`）' % _tail('; '.join(fatal), 200)
    return info


def dispatch(method: str, params: dict) -> dict:
    if method == 'ping':
        result = {
            'version': VERSION,
            'pid': os.getpid(),
            'startedAt': int(STARTED),
            'uptimeMs': int((time.time() - STARTED) * 1000),
            'allowedScripts': sorted(allowed_scripts()),
            'mediaCache': _cache_stats(),
        }
        fingerprint = os.environ.get('WEFLOW_DAEMON_PYTHON_FINGERPRINT') or ''
        if fingerprint:
            result['pythonFingerprint'] = fingerprint
        return {'ok': True, 'result': result}
    if method == 'warmup':
        res = warmup()
        res['mediaCache'] = _cache_stats()
        return {'ok': True, 'result': res}
    if method == 'call':
        out = call_script(str(params.get('script') or ''), list(params.get('args') or []))
        return {'ok': True, 'result': out}
    if method == 'shutdown':
        return {'ok': True, 'result': {'stopping': True}}
    return {'ok': False, 'error': 'unknown method'}


def _serve_conn(conn, token: str) -> bool:
    """返回 True 表示收到 shutdown。"""
    conn.settimeout(10)
    buf = b''
    try:
        while b'\n' not in buf and len(buf) < 1024 * 1024:
            chunk = conn.recv(65536)
            if not chunk:
                break
            buf += chunk
        line = buf.split(b'\n', 1)[0].decode('utf-8', 'replace').strip()
        if not line:
            return False
        try:
            req = json.loads(line)
        except Exception:
            conn.sendall((json.dumps({'ok': False, 'error': 'bad json'}) + '\n').encode('utf-8'))
            return False
        req_id = req.get('id')
        if not isinstance(req.get('token'), str) or not secrets.compare_digest(req['token'], token):
            conn.sendall((json.dumps({'id': req_id, 'ok': False, 'error': 'unauthorized'}) + '\n').encode('utf-8'))
            return False
        resp = dispatch(str(req.get('method') or ''), req.get('params') if isinstance(req.get('params'), dict) else {})
        resp['id'] = req_id
        conn.sendall((json.dumps(resp, ensure_ascii=False) + '\n').encode('utf-8'))
        return bool(req.get('method') == 'shutdown' and resp.get('ok'))
    except Exception:
        return False
    finally:
        try:
            conn.close()
        except Exception:
            pass


def main() -> int:
    global STOP
    import signal

    def _stop(_signum, _frame):
        global STOP
        STOP = True

    try:
        signal.signal(signal.SIGTERM, _stop)
        signal.signal(signal.SIGINT, _stop)
    except Exception:
        pass
    token = secrets.token_hex(24)
    fingerprint = os.environ.get('WEFLOW_DAEMON_PYTHON_FINGERPRINT') or ''
    state = None
    if os.name == 'nt':
        server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        server.bind(('127.0.0.1', 0))
        server.listen(8)
        host, port = server.getsockname()
        state = {'pid': os.getpid(), 'version': VERSION, 'transport': 'tcp',
                 'host': '127.0.0.1', 'port': int(port), 'token': token,
                 'startedAt': int(STARTED)}
        if fingerprint:
            state['pythonFingerprint'] = fingerprint
    else:
        srv_path = socket_path()
        os.makedirs(_home(), exist_ok=True)
        if os.path.exists(srv_path):
            probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            try:
                probe.connect(srv_path)
                probe.close()
                return 0   # 已有活着的 daemon
            except OSError:
                try:
                    os.remove(srv_path)
                except OSError:
                    pass
            finally:
                try:
                    probe.close()
                except Exception:
                    pass
        server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        server.bind(srv_path)
        try:
            os.chmod(srv_path, 0o600)
        except OSError:
            pass
        server.listen(8)
        state = {'pid': os.getpid(), 'version': VERSION, 'transport': 'unix',
                 'socket': srv_path, 'token': token, 'startedAt': int(STARTED)}
        if fingerprint:
            state['pythonFingerprint'] = fingerprint
    error = None
    try:
        server.settimeout(0.5)
        _write_state(state)
        while not STOP:
            try:
                conn, _addr = server.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            if _serve_conn(conn, token):
                STOP = True
                break
    except Exception as exc:
        error = str(exc)
    finally:
        try:
            server.close()
        except Exception:
            pass
        _cleanup_files(os.getpid())
    if error:
        if sys.stderr is not None:
            sys.stderr.write('daemon error: %s\n' % error[:300])
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
