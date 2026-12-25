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

import io
import json
import os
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


def _load_module(name: str):
    if name in _MODULES:
        return _MODULES[name]
    module_name = name[:-3] if name.endswith('.py') else name
    import importlib
    mod = importlib.import_module(module_name)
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
    info: dict = {'ok': True, 'python': sys.version.split()[0], 'modules': []}
    try:
        import _utils
        cfg = _utils.load_config() or {}
        info['config'] = bool(cfg.get('ntDbPath'))
    except Exception as exc:
        info['config'] = False
        info['configError'] = str(exc)[:160]
    for name in ('read_image.py', 'export_chat_html.py'):
        try:
            _load_module(name)
            info['modules'].append(name)
        except Exception as exc:
            info.setdefault('errors', []).append('%s: %s' % (name, str(exc)[:120]))
    try:
        import nt_common  # noqa: F401
        import nt_decrypt  # noqa: F401
        info['dbModules'] = True
    except Exception as exc:
        info['dbModules'] = False
        info.setdefault('errors', []).append('db modules: %s' % str(exc)[:120])
    try:
        cfg = getattr(sys.modules.get('_utils'), 'load_config', lambda: {})() or {}
        db = cfg.get('ntDbPath') or ''
        if db and os.path.isfile(db):
            mod = _MODULES.get('read_image.py')
            account_dir = os.path.dirname(os.path.dirname(os.path.dirname(db)))
            own_wxid = getattr(mod, 'E', None)
            import export_chat_html as E
            key = E.resolve_v2_media_key(account_dir, E.clean_account_wxid(cfg.get('wxid', '')))
            info['v2Key'] = key is not None
    except Exception as exc:
        info.setdefault('errors', []).append('v2 key: %s' % str(exc)[:120])
    info['mediaCache'] = _cache_stats()
    return info


def dispatch(method: str, params: dict) -> dict:
    if method == 'ping':
        return {'ok': True, 'result': {
            'version': VERSION,
            'pid': os.getpid(),
            'startedAt': int(STARTED),
            'uptimeMs': int((time.time() - STARTED) * 1000),
            'allowedScripts': sorted(allowed_scripts()),
            'mediaCache': _cache_stats(),
        }}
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
    state = None
    if os.name == 'nt':
        server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        server.bind(('127.0.0.1', 0))
        server.listen(8)
        host, port = server.getsockname()
        state = {'pid': os.getpid(), 'version': VERSION, 'transport': 'tcp',
                 'host': '127.0.0.1', 'port': int(port), 'token': token,
                 'startedAt': int(STARTED)}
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
