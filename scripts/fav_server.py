#!/usr/bin/env python3
"""
本地收藏服务器 — 浏览器点击收藏实时同步到磁盘 收藏/ 文件夹。

用法:
  python scripts/fav_server.py --date 2026-05-19
  python scripts/fav_server.py --date 2026-05-19 --port 8765

打开 http://localhost:8765 即可使用，点击 ☆ 收藏按钮实时写入磁盘。
"""

import sys, os, json, hashlib, shutil, ipaddress, socket, hmac, secrets, re
import http.client
import ssl
import threading
import tempfile
from pathlib import Path
from http.server import HTTPServer, SimpleHTTPRequestHandler
from socketserver import ThreadingMixIn
from urllib.parse import unquote, urlparse
import urllib.request
import urllib.error

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPTS_DIR)
try:
    from _utils import output_root as _output_root
    SOURCE_ROOT = os.path.join(_output_root(), 'biz-daily')
except Exception:
    SOURCE_ROOT = os.path.join(PROJECT_ROOT, 'output', 'biz-daily')
MAX_BODY_BYTES = 1 * 1024 * 1024
MAX_IMAGE_BYTES = 10 * 1024 * 1024
# 本地阅读器只代理公众号图片：`generate_html.py` 只把 `*.qpic.cn` 交给 /proxy，
# 头像等走 `*.qlogo.cn`。这两个域由腾讯控制，其他域名一律拒绝（issue #35）。
ALLOWED_IMAGE_HOST_SUFFIXES = ('.qpic.cn', '.qlogo.cn')
ALLOWED_IMAGE_MIME_TYPES = ('image/jpeg', 'image/png', 'image/gif', 'image/webp')
IMAGE_MAGIC = (
    (b'\xff\xd8\xff', 'image/jpeg'),
    (b'\x89PNG\r\n\x1a\n', 'image/png'),
    (b'GIF87a', 'image/gif'),
    (b'GIF89a', 'image/gif'),
)
COOKIE_NAME = 'weflow_daily_token'
COOKIE_MAX_AGE = 86400
TOKEN_PATTERN = re.compile(r'^[A-Za-z0-9._~-]{8,}$')


def token_equals(presented, expected):
    """常量时间比较令牌；先编码成 UTF-8 字节，避免非 ASCII 字符串让 compare_digest 抛 TypeError。"""
    if not presented or not expected:
        return False
    try:
        return hmac.compare_digest(str(presented).encode('utf-8'), str(expected).encode('utf-8'))
    except (TypeError, ValueError):
        return False


class ProxyError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def is_allowed_image_host(hostname):
    """只允许公众号图片 CDN（qpic.cn / qlogo.cn 的子域）。"""
    host = (hostname or '').rstrip('.').lower()
    if not host or '.' not in host:
        return False
    return any(host.endswith(suffix) for suffix in ALLOWED_IMAGE_HOST_SUFFIXES)


def _is_public_ip(ip):
    return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                or ip.is_multicast or ip.is_unspecified or not ip.is_global)


def resolve_public_ips(hostname, port):
    """解析域名成一组已校验的公网 IP；任何一条是私网/回环/保留地址都拒绝。

    返回的 IP 列表会直接钉进连接（见 `build_pinned_opener`），请求时不会再解析一次 DNS，
    从而消除校验与真正连接之间的 DNS rebinding TOCTOU（issue #35）。
    """
    try:
        addresses = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, OSError):
        return None
    ips = []
    for address in addresses:
        try:
            ip = ipaddress.ip_address(address[4][0])
        except ValueError:
            return None
        if not _is_public_ip(ip):
            return None
        text = str(ip)
        if text not in ips:
            ips.append(text)
    return ips or None


def validate_proxy_url(raw_url):
    """校验代理目标，返回 `(parsed, pinned_ips)`；不安全或不合法返回 None。"""
    try:
        parsed = urlparse(raw_url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
            return None
        if parsed.port and not 1 <= parsed.port <= 65535:
            return None
        if not is_allowed_image_host(parsed.hostname):
            return None
        port = parsed.port or (443 if parsed.scheme == 'https' else 80)
        ips = resolve_public_ips(parsed.hostname, port)
        if not ips:
            return None
        return parsed, ips
    except (ValueError, UnicodeError):
        return None


def is_safe_remote_url(raw_url):
    """保留旧名给调用方/测试：目标是否在图片白名单且解析到的都是公网地址。"""
    return validate_proxy_url(raw_url) is not None


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def build_pinned_opener(hostname, pinned_ips, port):
    """构造只连 `pinned_ips` 的 opener：Host 头与 TLS SNI 仍用原域名。

    这是修 DNS rebinding TOCTOU 的关键：校验时解析一次得到 `pinned_ips`，之后连接
    只对这个 IP 列表调用 `socket.create_connection`，不会再让 `http.client` 解析域名。
    """
    class PinnedHTTPConnection(http.client.HTTPConnection):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            # `HTTPConnection.__init__` 会把 `socket.create_connection` 赋给**实例属性**
            # `self._create_connection`，所以只覆盖类方法不够——必须在这里换掉实例属性。
            self._create_connection = self._pinned_create_connection

        def _pinned_create_connection(self, address, timeout=None, source_address=None):
            last_error = None
            for ip in pinned_ips:
                try:
                    return socket.create_connection((ip, address[1]), timeout, source_address)
                except OSError as exc:
                    last_error = exc
            raise last_error or OSError('no pinned address')

    class PinnedHTTPSConnection(http.client.HTTPSConnection):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._create_connection = self._pinned_create_connection

        def _pinned_create_connection(self, address, timeout=None, source_address=None):
            last_error = None
            for ip in pinned_ips:
                try:
                    return socket.create_connection((ip, address[1]), timeout, source_address)
                except OSError as exc:
                    last_error = exc
            raise last_error or OSError('no pinned address')

    class PinnedHTTPHandler(urllib.request.HTTPHandler):
        def http_open(self, req):
            return self.do_open(PinnedHTTPConnection, req)

    class PinnedHTTPSHandler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(PinnedHTTPSConnection, req, context=self._context)

    context = ssl.create_default_context()
    return urllib.request.build_opener(
        # 显式禁用环境代理：代理会把连接从已钉住的 IP 转走，也绕开直连语义。
        urllib.request.ProxyHandler({}), NoRedirectHandler,
        PinnedHTTPHandler(), PinnedHTTPSHandler(context=context),
    )


def sniff_image_type(data):
    """按文件头认图片（不信任上游 Content-Type）：只认 JPEG/PNG/GIF/WebP，SVG/HTML 不认。"""
    for magic, mime in IMAGE_MAGIC:
        if data.startswith(magic):
            return mime
    if len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    return None


def fetch_remote_image(raw_url, opener_factory=build_pinned_opener, validator=validate_proxy_url, timeout=8):
    """取回一张白名单图片，返回 `(data, mime)`；任何不合规都抛 `ProxyError`。

    顺序：校验（解析一次并钉住 IP）→ 连接固定 IP（不跟随 3xx）→ 只认 image/* 且不是 SVG
    → 文件头必须是支持的图片 → 限量 10MB。输出 Content-Type 用**文件头嗅探的结果**，
    不原样透传上游 Header。
    """
    validated = validator(raw_url)
    if not validated:
        raise ProxyError(400, 'URL not allowed')
    parsed, pinned_ips = validated
    port = parsed.port or (443 if parsed.scheme == 'https' else 80)
    opener = opener_factory(parsed.hostname, pinned_ips, port)
    req = urllib.request.Request(raw_url, headers={
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Referer': 'https://mp.weixin.qq.com/',
        'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
    })
    try:
        with opener.open(req, timeout=timeout) as resp:
            if getattr(resp, 'status', 200) != 200:
                raise ProxyError(502, 'Upstream status not 200')
            declared_type = (resp.headers.get('Content-Type') or '').split(';', 1)[0].strip().lower()
            if not declared_type.startswith('image/') or 'svg' in declared_type:
                raise ProxyError(502, 'Upstream content is not an image')
            length_header = resp.headers.get('Content-Length')
            if length_header:
                try:
                    if int(length_header) > MAX_IMAGE_BYTES:
                        raise ProxyError(413, 'Image too large')
                except ValueError:
                    pass
            data = resp.read(MAX_IMAGE_BYTES + 1)
    except urllib.error.HTTPError as exc:
        # 重定向被 NoRedirectHandler 拦下也走这里；3xx 一律视为失败，不跟随。
        raise ProxyError(502, 'Upstream HTTP %d' % exc.code) from exc
    except ProxyError:
        raise
    except Exception as exc:
        raise ProxyError(502, 'Image fetch failed') from exc
    if len(data) > MAX_IMAGE_BYTES:
        raise ProxyError(413, 'Image too large')
    sniffed = sniff_image_type(data)
    if not sniffed or sniffed not in ALLOWED_IMAGE_MIME_TYPES:
        raise ProxyError(502, 'Upstream body is not a supported image')
    return data, sniffed


class ThreadingHTTPServer(ThreadingMixIn, HTTPServer):
    """多线程 HTTP 服务器，避免图片代理阻塞其他请求。"""
    daemon_threads = True  # 线程随主进程退出


class FavHandler(SimpleHTTPRequestHandler):
    """处理静态文件 + /api/fav/* 端点。"""
    date_str = None
    date_dir = None
    # 可选本机 token（默认 None = 关闭；issue #35 的 token 开关，不破坏已有书签/HTML）
    auth_token = None

    # 确保文本文件以 UTF-8 编码发送，避免浏览器乱码
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
        '.md': 'text/markdown; charset=utf-8',
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.txt': 'text/plain; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        self.send_header('X-Content-Type-Options', 'nosniff')
        if getattr(self, '_set_token_cookie', False):
            self._set_token_cookie = False
            token = self._token()
            if token:
                self.send_header(
                    'Set-Cookie',
                    f'{COOKIE_NAME}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={COOKIE_MAX_AGE}')
        super().end_headers()

    def parse_request(self):
        """所有方法（GET/POST/OPTIONS/HEAD/静态文件）先过同一道本地请求边界。

        - Host 必须是 `localhost:<port>` / `127.0.0.1:<port>` / `[::1]:<port>`：
          浏览器经 DNS rebinding 访问时 Host 仍是攻击者域名，在这里就被 403。
        - Origin 缺失不再"无条件放行"：若有 Origin 必须命中本机；浏览器跨站信号
          （`Sec-Fetch-Site` 非 same-origin/none，或外部 `Referer`）同样 403。
          非浏览器的本机客户端（curl/脚本）既无 Origin 也无这些头，照常可用。
        - 可选 token 开启时，`/api/*`、`/proxy` 与页面都要求 token（Header / Cookie / 查询串）。
        """
        if not super().parse_request():
            return False
        if not self._is_local_host():
            self.send_error(403, 'Invalid Host header')
            return False
        if not self._is_local_origin() or not self._is_same_site_fetch():
            self.send_error(403, 'Cross-origin request denied')
            return False
        if not self._token_ok():
            self.send_error(401, 'Unauthorized')
            return False
        if self._token() and self._has_valid_query_token() and self.path.split('?', 1)[0] not in ('/proxy',) \
                and not self.path.startswith('/api/'):
            # 页面用一次性 URL `?token=` 打开：种 HttpOnly cookie，后续页面内 fetch 自动带上。
            self._set_token_cookie = True
        return True

    def do_GET(self):
        try:
            if not self._is_local_origin():
                self.send_error(403, 'Cross-origin request denied')
                return
            route = self.path.split('?', 1)[0]
            if route == '/api/status':
                self._send_json({'ok': True, 'service': 'weflow-daily-reader', 'date': self.date_str})
            elif self.path.startswith('/api/fav/list'):
                self._handle_fav_list()
            elif route == '/api/read/list':
                self._handle_read_list()
            elif self.path.startswith('/api/notes'):
                self._handle_notes_get()
            elif self.path.split('?', 1)[0] == '/proxy':
                self._handle_proxy()
            else:
                super().do_GET()
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass
        except Exception:
            try: self.send_error(500)
            except: pass

    def do_POST(self):
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            if content_length < 0 or content_length > MAX_BODY_BYTES:
                self.send_error(413, 'Request body too large')
                return
            if not self._is_local_origin():
                self.send_error(403, 'Cross-origin request denied')
                return
            route = self.path.split('?', 1)[0]
            if route == '/api/fav/toggle':
                self._handle_fav_toggle()
            elif route == '/api/read/toggle':
                self._handle_read_toggle()
            elif route == '/api/explain':
                self._handle_explain()
            elif self.path.startswith('/api/notes'):
                self._handle_notes_post()
            else:
                self.send_error(404)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass
        except Exception:
            try: self.send_error(500)
            except: pass

    def handle_one_request(self):
        """Override to catch any unhandled exceptions at the lowest level."""
        try:
            super().handle_one_request()
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass
        except Exception:
            pass

    def _handle_proxy(self):
        """代理公众号图片（固定 DNS IP、域名白名单、只回图片、带本地缓存）。"""
        qs = self.path.split('?', 1)[1] if '?' in self.path else ''
        url = ''
        for p in qs.split('&'):
            if p.startswith('url='):
                url = unquote(p[4:])
                break
        if not url:
            self.send_error(400, 'Missing url')
            return

        cache_dir = os.path.join(self.date_dir, '.img_cache')
        try:
            os.makedirs(cache_dir, exist_ok=True)
        except OSError:
            self.send_error(500, 'Cache unavailable')
            return
        cache_key = hashlib.md5(url.encode()).hexdigest()
        cache_file = os.path.join(cache_dir, cache_key)

        data = None
        content_type = None
        cache_hit = False
        # 缓存命中也要重新嗅探文件头：缓存目录里只该有校验过的图片，坏文件不拿来当图片发。
        if os.path.isfile(cache_file):
            try:
                with open(cache_file, 'rb') as f:
                    cached = f.read(MAX_IMAGE_BYTES + 1)
                sniffed = sniff_image_type(cached)
                if sniffed and len(cached) <= MAX_IMAGE_BYTES:
                    data, content_type, cache_hit = cached, sniffed, True
                else:
                    try:
                        os.remove(cache_file)
                    except OSError:
                        pass
            except OSError:
                pass

        if data is None:
            try:
                data, content_type = fetch_remote_image(url)
            except ProxyError as exc:
                self.send_error(exc.status, exc.message)
                return
            except Exception:
                self.send_error(502, 'Proxy failed')
                return
            try:
                tmp = cache_file + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(data)
                os.replace(tmp, cache_file)
            except OSError:
                pass

        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Cache', 'HIT' if cache_hit else 'MISS')
        origin = self.headers.get('Origin')
        if origin and self._is_local_origin():
            self.send_header('Access-Control-Allow-Origin', origin)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _handle_fav_list(self):
        with self._fav_lock:
            favs = self._read_favs()
        self._send_json(favs)

    def _handle_fav_toggle(self):
        content_len = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_len)
        try:
            data = json.loads(body.decode('utf-8'))
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_error(400, 'Invalid JSON')
            return
        article_id = data.get('id', '')
        if not article_id:
            self.send_error(400, 'Missing id')
            return

        # 读-改-写必须在同一把锁内：两个标签页同时收藏时，先后读到同一旧值会把对方
        # 刚写的条目覆盖掉。文件损坏则抛出（由 do_POST 回 500），原文件原样保留。
        with self._fav_lock:
            favs = self._read_favs()
            if article_id in favs:
                favs.remove(article_id)
                action = 'removed'
            else:
                favs.append(article_id)
                action = 'added'

            self._write_favs(favs)
            self._sync_folder(favs)
        self._send_json({'ok': True, 'action': action, 'id': article_id, 'count': len(favs)})

    def _read_favs(self):
        fav_file = Path(self.date_dir) / '.fav_state.json'
        if not fav_file.exists():
            return []
        # 坏文件不能当空列表：保存时会把旧收藏全部抹掉。原样保留并让调用方失败。
        data = json.loads(fav_file.read_text(encoding='utf-8'))
        if not isinstance(data, list):
            raise ValueError('invalid fav state')
        return [str(x) for x in data]

    def _write_favs(self, favs):
        self._atomic_write_json(Path(self.date_dir) / '.fav_state.json', favs)

    def _sync_folder(self, favs):
        """实时同步 收藏/ 文件夹 — 添加/移除文章文件。"""
        fav_dir = Path(self.date_dir) / '收藏'
        fav_dir.mkdir(parents=True, exist_ok=True)

        desired_names = set()
        for rel_path in favs:
            src = (Path(self.date_dir) / str(rel_path)).resolve()
            date_root = Path(self.date_dir).resolve()
            try:
                src.relative_to(date_root)
            except ValueError:
                continue
            if src.is_file():
                desired_names.add(src.name)
                link = fav_dir / src.name
                if not link.exists():
                    try:
                        link.symlink_to(os.path.relpath(src, fav_dir))
                    except OSError:
                        import shutil
                        shutil.copy2(src, link)

        # 移除不在收藏列表中的文件
        for item in fav_dir.iterdir():
            if item.name not in desired_names:
                if item.is_symlink() or item.is_file():
                    item.unlink()

    # 原页面使用 id 翻转。新版明确提交目标状态，重复请求不会把已读翻回未读。
    _read_lock = threading.Lock()
    # 笔记与收藏也要锁：读-改-写不是原子的，并发保存会丢更新（且旧实现直接 open('w')）。
    _notes_lock = threading.Lock()
    _fav_lock = threading.Lock()

    def _read_run_state(self):
        path = Path(self.date_dir) / '.read_state.json'
        if not path.exists():
            return {}
        state = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(state, dict):
            raise ValueError('invalid read state')
        return state

    def _atomic_write_json(self, path, payload):
        """同目录临时文件 + os.replace：写到一半失败不会把旧状态文件截成半截。"""
        tmp = tempfile.NamedTemporaryFile(mode='w', dir=path.parent, encoding='utf-8', delete=False)
        try:
            with tmp:
                json.dump(payload, tmp, ensure_ascii=False, indent=2)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)

    def _write_run_state(self, state):
        self._atomic_write_json(Path(self.date_dir) / '.read_state.json', state)

    def _handle_read_list(self):
        with self._read_lock:
            state = self._read_run_state()
        self._send_json(state)

    def _handle_read_toggle(self):
        try:
            data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))))
        except (TypeError, ValueError):
            self.send_error(400)
            return
        if not isinstance(data, dict):
            self.send_error(400)
            return
        legacy = 'ids' not in data
        ids = [data.get('id')] if legacy else data['ids']
        if (not isinstance(ids, list) or not 1 <= len(ids) <= 24
                or not all(isinstance(i, str) and i for i in ids)
                or (not legacy and type(data.get('read')) is not bool)):
            self.send_error(400)
            return
        with self._read_lock:
            state = self._read_run_state()
            read = ids[0] not in state if legacy else data['read']
            for aid in ids:
                if read:
                    state[aid] = True
                else:
                    state.pop(aid, None)
            self._write_run_state(state)
        reply = {'ok': True, 'action': 'read' if read else 'unread'}
        if legacy:
            reply['id'] = ids[0]
        self._send_json(reply)

    def _handle_explain(self):
        content_len = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_len)
        try:
            data = json.loads(body.decode('utf-8'))
        except (json.JSONDecodeError, UnicodeDecodeError):
            self.send_error(400, 'Invalid JSON')
            return
        text = data.get('text', '').strip()
        context = data.get('context', '').strip()
        if not text:
            self.send_error(400, 'Missing text')
            return

        # 读 DeepSeek API key
        api_key = os.environ.get('ANTHROPIC_AUTH_TOKEN', '') or os.environ.get('DEEPSEEK_API_KEY', '')

        prompt = f'''你是一个阅读助手。用户正在读一篇文章，有问题要问你。

文章全文（供参考）：
{context[:8000]}

用户提问："{text}"

回答规则：
1. 优先用文章内容回答；如果问题与文章相关但文章信息不足，先用文章已有的部分，再用你的知识补充
2. 如果问题与文章完全无关，直接用自己的知识回答，不要拒绝
3. 用大白话解释，假设用户是非技术背景，避免术语堆砌
4. 简短直接，不要啰嗦'''

        payload = json.dumps({
            'model': 'deepseek-chat',
            'messages': [
                {'role': 'system', 'content': '你是一个简洁准确的知识助手，用中文回答。'},
                {'role': 'user', 'content': prompt}
            ],
            'max_tokens': 1000,
            'temperature': 0.3
        }).encode('utf-8')

        try:
            req = urllib.request.Request('https://api.deepseek.com/v1/chat/completions', data=payload)
            req.add_header('Content-Type', 'application/json; charset=utf-8')
            req.add_header('Authorization', f'Bearer {api_key}')
            resp = urllib.request.urlopen(req, timeout=15)
            result = json.loads(resp.read().decode('utf-8'))
            explanation = result['choices'][0]['message']['content']
            self._send_json({'ok': True, 'text': text, 'explanation': explanation})
        except Exception as e:
            self._send_json({'ok': False, 'error': f'AI 调用失败: {str(e)}'})

    # ---- 笔记功能 ----
    def _notes_file(self):
        return Path(self.date_dir) / 'notes.json'

    def _read_notes(self):
        f = self._notes_file()
        if not f.exists():
            return {}
        # 坏文件不能按空笔记处理：下次保存会把旧笔记全部抹掉。原样保留并让调用方失败。
        data = json.loads(f.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            raise ValueError('invalid notes state')
        return data

    def _write_notes(self, notes):
        self._atomic_write_json(self._notes_file(), notes)

    def _handle_notes_get(self):
        """GET /api/notes?article=xxx → 返回该文章的所有笔记"""
        qs = self.path.split('?', 1)[1] if '?' in self.path else ''
        params = {}
        for p in qs.split('&'):
            if '=' in p:
                k, v = p.split('=', 1)
                params[k] = v
        article_id = unquote(params.get('article', ''))
        with self._notes_lock:
            notes = self._read_notes()
        if article_id:
            self._send_json(notes.get(article_id, []))
        else:
            self._send_json(notes)

    def _handle_notes_post(self):
        """POST /api/notes → 添加笔记, DELETE /api/notes → 删除笔记"""
        content_len = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_len)
        try:
            data = json.loads(body.decode('utf-8'))
        except:
            self.send_error(400); return

        if self.path == '/api/notes/delete':
            article_id = data.get('article', '')
            highlight_id = data.get('id', '')
            if not article_id or not highlight_id:
                self.send_error(400); return
            with self._notes_lock:
                notes = self._read_notes()
                if article_id in notes:
                    notes[article_id] = [h for h in notes[article_id] if h.get('id') != highlight_id]
                    if not notes[article_id]:
                        del notes[article_id]
                    self._write_notes(notes)
            self._send_json({'ok': True})
        else:
            # POST /api/notes → add note
            article_id = data.get('article', '')
            text = data.get('text', '').strip()
            note = data.get('note', '').strip()
            if not article_id or not text:
                self.send_error(400); return
            import uuid, time
            hid = uuid.uuid4().hex[:8]
            # 锁内完成读取、修改、原子替换：并发保存不会丢更新；坏文件抛错、不落盘。
            with self._notes_lock:
                notes = self._read_notes()
                if article_id not in notes:
                    notes[article_id] = []
                notes[article_id].append({
                    'id': hid,
                    'text': text,
                    'note': note,
                    'created': time.strftime('%Y-%m-%d %H:%M', time.localtime())
                })
                self._write_notes(notes)
            self._send_json({'ok': True, 'id': hid})

    def _send_json(self, data):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', len(body))
        origin = self.headers.get('Origin')
        if origin and self._is_local_origin():
            self.send_header('Access-Control-Allow-Origin', origin)
        self.end_headers()
        self.wfile.write(body)

    def _token(self):
        return getattr(type(self), 'auth_token', None)

    def _expected_port(self):
        try:
            return int(self.server.server_port)
        except Exception:
            return None

    def _local_origins(self):
        port = self._expected_port()
        if port is None:
            return set()
        return {f'http://localhost:{port}', f'http://127.0.0.1:{port}', f'http://[::1]:{port}'}

    def _is_local_host(self):
        """Host 头必须点名本机回环与真实端口（DNS rebinding 防御的核心）。"""
        host = (self.headers.get('Host') or '').strip().lower()
        port = self._expected_port()
        if port is None:
            return False
        return host in {f'localhost:{port}', f'127.0.0.1:{port}', f'[::1]:{port}'}

    def _is_local_origin(self):
        origin = self.headers.get('Origin')
        if not origin:
            return True
        return origin in self._local_origins()

    def _is_same_site_fetch(self):
        """浏览器跨站信号：Sec-Fetch-Site 只允许 same-origin / none；Referer 必须来自本机。

        同源 GET 通常不带 Origin，所以只靠 Origin 等于"缺 Origin 就放行"；这里补上浏览器
        实际会带的上下文信号，外部 Referer 或 cross-site/same-site 一律拒。
        """
        site = (self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        if site and site not in ('same-origin', 'none'):
            return False
        referer = self.headers.get('Referer')
        if referer:
            try:
                rp = urlparse(referer)
                origin = f'{rp.scheme}://{rp.netloc}'.lower()
            except ValueError:
                return False
            if origin not in self._local_origins():
                return False
        return True

    def _has_valid_query_token(self):
        token = self._token()
        if not token:
            return False
        qs = self.path.split('?', 1)[1] if '?' in self.path else ''
        for part in qs.split('&'):
            if part.startswith('token='):
                value = unquote(part[6:])
                if token_equals(value, token):
                    return True
        return False

    def _token_ok(self):
        """可选本机 token：默认关闭（None）。开启后接受 Header / Cookie / 查询串之一。"""
        token = self._token()
        if not token:
            return True
        header = self.headers.get('X-WeFlow-Token') or ''
        if token_equals(header, token):
            return True
        cookie = self.headers.get('Cookie') or ''
        for part in cookie.split(';'):
            name, _, value = part.strip().partition('=')
            if name == COOKIE_NAME and token_equals(value, token):
                return True
        return self._has_valid_query_token()

    def do_OPTIONS(self):
        if not self._is_local_origin():
            self.send_error(403, 'Cross-origin request denied')
            return
        self.send_response(200)
        origin = self.headers.get('Origin')
        if origin:
            self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-WeFlow-Token')
        self.end_headers()

    def log_message(self, format, *args):
        # 简洁日志
        if '/api/' in str(args[0]):
            print(f'  {args[0]}')


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    import argparse
    parser = argparse.ArgumentParser(description='本地收藏服务器')
    parser.add_argument('--date', required=True, help='日期 YYYY-MM-DD')
    parser.add_argument('--port', type=int, default=8765, help='端口 (默认 8765)')
    parser.add_argument('--token', nargs='?', const='__auto__', default=None,
                        help='可选本机令牌：给值则要求请求携带（Header X-WeFlow-Token / ?token= / Cookie）；'
                             '不带值则随机生成并打印一次性打开地址。默认关闭以兼容已有书签。')
    args = parser.parse_args()

    date_dir = os.path.join(SOURCE_ROOT, args.date)
    if not os.path.isdir(date_dir):
        print(f'[ERROR] 目录不存在: {date_dir}')
        sys.exit(1)

    token = args.token
    if token == '__auto__':
        token = secrets.token_urlsafe(24)
    elif token is not None and not TOKEN_PATTERN.match(token):
        print('[ERROR] --token 需要至少 8 位的字母/数字/._~- 字符')
        sys.exit(2)

    # 配置 Handler
    FavHandler.date_str = args.date
    FavHandler.date_dir = date_dir
    FavHandler.auth_token = token

    # 切换到日报目录以提供静态文件服务
    os.chdir(date_dir)

    server = ThreadingHTTPServer(('127.0.0.1', args.port), FavHandler)
    print(f'⭐ 收藏服务器已启动')
    if token:
        print(f'   打开: http://localhost:{args.port}/?token={token}')
        print('   （已开启本机令牌；该地址会种 HttpOnly cookie，页面内请求自动携带）')
    else:
        print(f'   打开: http://localhost:{args.port}')
    print(f'   日期: {args.date}')
    print(f'   收藏文件夹: {date_dir}/收藏/')
    print(f'   Ctrl+C 停止')
    print()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止')
        server.server_close()


if __name__ == '__main__':
    main()
