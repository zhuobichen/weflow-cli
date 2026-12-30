"""issue #35 / WP6：daily-server（fav_server.py）本地服务与 /proxy 安全加固。

不读真实微信数据、不联网：上游用本机临时 HTTP 服务器模拟，DNS 解析用桩。
覆盖：
- Host 白名单（DNS rebinding）：伪造 Host / 缺 Host / 错端口，GET/POST/OPTIONS/HEAD/静态文件都 403；
- Origin / Sec-Fetch-Site / Referer：跨站 403，本机同源与无浏览器头的本机客户端放行；
- 可选 token：缺 token 401、Header/查询串/Cookie 放行、页面 ?token= 种 HttpOnly cookie；
- /proxy：只允许公众号图片域（qpic.cn/qlogo.cn 子域）且解析结果必须是公网 IP；
  连接固定到已校验 IP（不再二次解析）；只接受 image/* 且文件头为 JPEG/PNG/GIF/WebP；
  拒绝重定向/HTML/SVG/超大响应；缓存里只留图片，坏缓存重取；响应 no-store + nosniff。
"""
import hashlib
import http.client
import json
import socket
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote, urlparse

sys.path.insert(0, str(Path.cwd() / 'scripts'))
import fav_server as fs  # noqa: E402

JPEG = b'\xff\xd8\xff\xe0' + b'0' * 64
PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 64


def raw_request(port, method, path, headers=None, body=None):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
    for key, value in (headers or {}).items():
        conn.putheader(key, value)
    if body is not None:
        conn.putheader('Content-Length', str(len(body)))
    conn.endheaders(body)
    resp = conn.getresponse()
    data = resp.read()
    status = resp.status
    resp_headers = {k.lower(): v for k, v in resp.getheaders()}
    conn.close()
    return status, resp_headers, data


def fake_getaddrinfo(mapping):
    def resolve(host, port, *args, **kwargs):
        if host not in mapping:
            raise socket.gaierror('unknown host')
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, port)) for ip in mapping[host]]
    return resolve


class ReaderGuardTests(unittest.TestCase):
    """真起 ThreadingHTTPServer，用原始 HTTP 请求控制 Host/Origin。"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.day = Path(cls.tmp.name)
        (cls.day / 'index.html').write_text('<!doctype html><title>reader</title>', encoding='utf-8')
        (cls.day / '收藏').mkdir()
        cls._old = (fs.FavHandler.date_str, fs.FavHandler.date_dir, fs.FavHandler.auth_token)
        fs.FavHandler.date_str = '2026-01-01'
        fs.FavHandler.date_dir = str(cls.day)
        fs.FavHandler.auth_token = None
        cls.server = fs.ThreadingHTTPServer(('127.0.0.1', 0), fs.FavHandler)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        (fs.FavHandler.date_str, fs.FavHandler.date_dir, fs.FavHandler.auth_token) = cls._old
        cls.tmp.cleanup()

    def setUp(self):
        fs.FavHandler.auth_token = None
        (self.day / '.fav_state.json').unlink(missing_ok=True)
        (self.day / 'notes.json').unlink(missing_ok=True)

    def host(self):
        return f'127.0.0.1:{self.port}'

    def test_host_allowlist(self):
        for host in (self.host(), f'localhost:{self.port}', f'[::1]:{self.port}'):
            status, _, body = raw_request(self.port, 'GET', '/api/status', {'Host': host})
            self.assertEqual(status, 200, host)
            self.assertIn(b'weflow-daily-reader', body)
        # DNS rebinding：Host 是攻击者域名（即使连接打到 127.0.0.1）→ 403
        for host in ('rebind.attacker.example:%d' % self.port, 'evil.example', f'127.0.0.1:{self.port + 1}', ''):
            status, _, _ = raw_request(self.port, 'GET', '/api/status', {'Host': host})
            self.assertEqual(status, 403, repr(host))

    def test_host_guard_covers_static_head_post_options(self):
        evil = {'Host': 'rebind.attacker.example:8765'}
        date = f'2026-01-01'
        cases = [
            ('GET', '/index.html', None),
            ('HEAD', '/index.html', None),
            ('POST', '/api/fav/toggle', b'{"id":"a"}'),
            ('OPTIONS', '/api/status', None),
        ]
        for method, path, body in cases:
            status, _, _ = raw_request(self.port, method, path, evil, body)
            self.assertEqual(status, 403, f'{method} {path}')
        self.assertFalse((self.day / '.fav_state.json').exists(), '被拒的 POST 不能落盘')

    def test_origin_and_browser_context(self):
        base = {'Host': self.host()}
        # 伪造 Origin：GET/POST/OPTIONS 都 403
        status, _, _ = raw_request(self.port, 'GET', '/api/status', {**base, 'Origin': 'https://evil.example'})
        self.assertEqual(status, 403)
        status, _, _ = raw_request(
            self.port, 'POST', '/api/fav/toggle', {**base, 'Origin': 'https://evil.example'}, b'{"id":"a"}')
        self.assertEqual(status, 403)
        self.assertFalse((self.day / '.fav_state.json').exists())
        status, _, _ = raw_request(self.port, 'OPTIONS', '/api/status', {**base, 'Origin': 'https://evil.example'})
        self.assertEqual(status, 403)
        # 同源：不带 Origin 的 GET（浏览器同源 fetch 常见形态）放行
        status, _, _ = raw_request(self.port, 'GET', '/api/status',
                                   {**base, 'Sec-Fetch-Site': 'same-origin'})
        self.assertEqual(status, 200)
        status, _, _ = raw_request(self.port, 'GET', '/api/status',
                                   {**base, 'Origin': f'http://localhost:{self.port}'})
        self.assertEqual(status, 200)
        # 跨站信号（即使缺 Origin）403
        for extra in (
            {'Sec-Fetch-Site': 'cross-site'},
            {'Sec-Fetch-Site': 'same-site'},
            {'Referer': 'https://evil.example/page'},
        ):
            status, _, _ = raw_request(self.port, 'GET', '/api/status', {**base, **extra})
            self.assertEqual(status, 403, extra)
        # 外部 Referer 即使 Origin 是空的也不放行
        status, _, _ = raw_request(self.port, 'GET', '/api/status',
                                   {**base, 'Referer': f'http://localhost:{self.port}/'})
        self.assertEqual(status, 200)

    def test_token_switch_optional(self):
        # 默认关闭：无 token 也 200（保留已有书签/HTML）
        status, _, _ = raw_request(self.port, 'GET', '/api/status', {'Host': self.host()})
        self.assertEqual(status, 200)

        token = 'test-token-12345678'
        fs.FavHandler.auth_token = token
        try:
            status, _, _ = raw_request(self.port, 'GET', '/api/status', {'Host': self.host()})
            self.assertEqual(status, 401)
            status, _, _ = raw_request(self.port, 'GET', '/api/status',
                                       {'Host': self.host(), 'X-WeFlow-Token': 'wrong-token-12345'})
            self.assertEqual(status, 401)
            status, _, _ = raw_request(self.port, 'GET', '/api/status',
                                       {'Host': self.host(), 'X-WeFlow-Token': token})
            self.assertEqual(status, 200)
            status, _, _ = raw_request(self.port, 'GET', f'/api/status?token={token}', {'Host': self.host()})
            self.assertEqual(status, 200)
            status, _, _ = raw_request(self.port, 'GET', '/api/status',
                                       {'Host': self.host(), 'Cookie': f'weflow_daily_token={token}'})
            self.assertEqual(status, 200)
            # 页面 ?token= 打开：种 HttpOnly/SameSite=Strict cookie
            status, headers, _ = raw_request(self.port, 'GET', f'/?token={token}', {'Host': self.host()})
            self.assertEqual(status, 200)
            cookie = headers.get('set-cookie', '')
            self.assertIn(f'weflow_daily_token={token}', cookie)
            self.assertIn('HttpOnly', cookie)
            self.assertIn('SameSite=Strict', cookie)
            # 静态页面无 token 也不给
            status, _, _ = raw_request(self.port, 'GET', '/index.html', {'Host': self.host()})
            self.assertEqual(status, 401)
        finally:
            fs.FavHandler.auth_token = None


class ProxyGuardTests(unittest.TestCase):
    """/proxy 的域名白名单、DNS 钉 IP、类型/文件头校验与缓存。"""

    def test_image_host_allowlist(self):
        for host in ('mmbiz.qpic.cn', 'mmecoa.qpic.cn', 'mmbiz.qlogo.cn', 'wx.qlogo.cn', 'MMBIZ.QPIC.CN'):
            self.assertTrue(fs.is_allowed_image_host(host), host)
        for host in ('qpic.cn', 'evilqpic.cn', 'qpic.cn.evil.example', 'evil.example', '127.0.0.1', '', None):
            self.assertFalse(fs.is_allowed_image_host(host), repr(host))

    def test_validate_proxy_url_public_only(self):
        mapping = {
            'mmbiz.qpic.cn': ['93.184.216.34'],
            'evil.attacker.example': ['93.184.216.34'],
            'rebind.example': ['127.0.0.1'],
            'private.example': ['10.0.0.8'],
            'meta.example': ['169.254.169.254'],
            'mixed.example': ['93.184.216.34', '127.0.0.1'],
            'localhost': ['127.0.0.1'],
        }
        with patch.object(socket, 'getaddrinfo', side_effect=fake_getaddrinfo(mapping)):
            self.assertIsNotNone(fs.validate_proxy_url('https://mmbiz.qpic.cn/a.jpg?wx_fmt=png'))
            self.assertFalse(fs.is_safe_remote_url('https://evil.attacker.example/a.jpg'), '非图片域名')
            self.assertIsNone(fs.validate_proxy_url('https://rebind.example/a.jpg'), '解析到回环')
            self.assertIsNone(fs.validate_proxy_url('https://private.example/a.jpg'), '解析到内网')
            self.assertIsNone(fs.validate_proxy_url('https://meta.example/a.jpg'), '链路本地/云元数据')
            self.assertIsNone(fs.validate_proxy_url('https://mixed.example/a.jpg'), '任一地址非公网就拒')
            self.assertIsNone(fs.validate_proxy_url('http://localhost/a.jpg'), '回环')
            self.assertIsNone(fs.validate_proxy_url('https://user:pass@mmbiz.qpic.cn/a.jpg'), '带凭据')
            self.assertIsNone(fs.validate_proxy_url('file:///etc/passwd'), '非 http(s)')
            self.assertIsNone(fs.validate_proxy_url('https://mmbiz.qpic.cn:99999/a.jpg'), '端口非法')

    def test_pinned_connection_uses_resolved_ip_not_hostname(self):
        seen = []

        def fake_create_connection(address, timeout=None, source_address=None):
            seen.append(address)
            raise OSError('stop before connect')

        with patch.object(socket, 'create_connection', side_effect=fake_create_connection):
            for scheme, expected_port in (('http', 80), ('https', 443)):
                opener = fs.build_pinned_opener('mmbiz.qpic.cn', ['93.184.216.34'], expected_port)
                with self.assertRaises(Exception):
                    opener.open(f'{scheme}://mmbiz.qpic.cn/a.jpg', timeout=1)
        self.assertEqual(seen, [('93.184.216.34', 80), ('93.184.216.34', 443)],
                         '连接必须打已校验的 IP，不能把域名交给 socket.create_connection 再解析')

    def test_fetch_uses_single_resolution_and_real_pinned_http(self):
        """真实 HTTP 上游 + 真实 pinned opener：校验时解析一次，连接用 IP，Host 保留域名。"""
        class Upstream(BaseHTTPRequestHandler):
            seen_host = None
            mode = 'image'

            def do_GET(self):
                Upstream.seen_host = self.headers.get('Host')
                if Upstream.mode == 'redirect':
                    self.send_response(302)
                    self.send_header('Location', 'http://127.0.0.1:1/evil')
                    self.end_headers()
                    return
                if Upstream.mode == 'html':
                    data, ctype = b'<html><script>alert(1)</script></html>', 'image/jpeg'
                elif Upstream.mode == 'svg':
                    data, ctype = b'<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'image/svg+xml'
                elif Upstream.mode == 'html-type':
                    data, ctype = b'<html>evil</html>', 'text/html'
                else:
                    data, ctype = JPEG, 'image/jpeg'
                self.send_response(200)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args):
                pass

        upstream = ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
        up_port = upstream.server_port
        thread = threading.Thread(target=upstream.serve_forever, daemon=True)
        thread.start()
        try:
            calls = []
            def fake_resolver(host, port, *a, **k):
                calls.append((host, port))
                return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', port))]

            def validator(url):
                parsed = urlparse(url)
                # 模拟"域名已校验、解析结果为公网 IP"；这里为了连本机测试上游改钉 127.0.0.1。
                return parsed, ['127.0.0.1']

            with patch.object(socket, 'getaddrinfo', side_effect=fake_resolver):
                Upstream.mode = 'image'
                data, mime = fs.fetch_remote_image(
                    f'http://mmbiz.qpic.cn:{up_port}/a.jpg', validator=validator)
                self.assertEqual((data, mime), (JPEG, 'image/jpeg'))
                self.assertEqual(Upstream.seen_host, f'mmbiz.qpic.cn:{up_port}', 'Host 头保留原域名')
                # `socket.create_connection` 对 IP 字面量也会走一次 getaddrinfo，但参数必须是钉住的 IP，
                # 不能再出现域名（否则就是二次 DNS 解析）。
                self.assertTrue(calls, '连接阶段只应解析钉住的 IP 字面量')
                self.assertTrue(all(host == '127.0.0.1' for host, _ in calls),
                                f'连接阶段不应再解析域名: {calls}')

                for mode, status in (('html', 502), ('svg', 502), ('html-type', 502), ('redirect', 502)):
                    Upstream.mode = mode
                    with self.assertRaises(fs.ProxyError) as ctx:
                        fs.fetch_remote_image(f'http://mmbiz.qpic.cn:{up_port}/a.jpg', validator=validator)
                    self.assertEqual(ctx.exception.status, status, mode)
        finally:
            upstream.shutdown()
            upstream.server_close()

    def test_fetch_default_validator_resolves_once_and_rejects_html(self):
        """用默认校验器 + 假 opener：验证解析一次、把 IP 列表交给 opener，且内容校验生效。"""
        calls = []
        seen_pins = []

        def fake_gai(host, port, *a, **k):
            calls.append((host, port))
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('93.184.216.34', port))]

        class Resp:
            def __init__(self, data, ctype='image/jpeg', status=200, length=None):
                self._data = data
                self.status = status
                self.headers = {'Content-Type': ctype}
                if length is not None:
                    self.headers['Content-Length'] = str(length)

            def read(self, n):
                return self._data[:n]

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        class FakeOpener:
            def __init__(self, resp):
                self.resp = resp

            def open(self, req, timeout=None):
                return self.resp

        def opener_factory(hostname, pinned_ips, port):
            seen_pins.append((hostname, list(pinned_ips), port))
            return FakeOpener(Resp(JPEG))

        with patch.object(socket, 'getaddrinfo', side_effect=fake_gai):
            data, mime = fs.fetch_remote_image(
                'https://mmbiz.qpic.cn/a.jpg?wx_fmt=jpeg', opener_factory=opener_factory)
        self.assertEqual((data, mime), (JPEG, 'image/jpeg'))
        self.assertEqual(calls, [('mmbiz.qpic.cn', 443)], '校验阶段只解析一次')
        self.assertEqual(seen_pins, [('mmbiz.qpic.cn', ['93.184.216.34'], 443)], '连接固定到已校验 IP')

        # HTML 冒充 image/jpeg、text/html、SVG、超大长度都拒
        with patch.object(socket, 'getaddrinfo', side_effect=fake_gai):
            for resp, status in (
                (Resp(b'<html>evil</html>', 'image/jpeg'), 502),
                (Resp(b'<html>evil</html>', 'text/html'), 502),
                (Resp(b'<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'image/svg+xml'), 502),
                (Resp(JPEG, 'image/jpeg', length=fs.MAX_IMAGE_BYTES + 1), 413),
            ):
                with self.assertRaises(fs.ProxyError) as ctx:
                    fs.fetch_remote_image(
                        'https://mmbiz.qpic.cn/a.jpg',
                        opener_factory=lambda h, ips, p, r=resp: FakeOpener(r))
                self.assertEqual(ctx.exception.status, status)


class ProxyHandlerCacheTests(unittest.TestCase):
    """通过真实 reader 服务打 /proxy：只缓存图片、坏缓存重取、无权限 URL 400。"""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.day = Path(cls.tmp.name)
        (cls.day / 'index.html').write_text('ok', encoding='utf-8')
        cls._old = (fs.FavHandler.date_str, fs.FavHandler.date_dir, fs.FavHandler.auth_token)
        fs.FavHandler.date_str = '2026-01-01'
        fs.FavHandler.date_dir = str(cls.day)
        fs.FavHandler.auth_token = None
        cls.server = fs.ThreadingHTTPServer(('127.0.0.1', 0), fs.FavHandler)
        cls.port = cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        (fs.FavHandler.date_str, fs.FavHandler.date_dir, fs.FavHandler.auth_token) = cls._old
        cls.tmp.cleanup()

    def setUp(self):
        cache = self.day / '.img_cache'
        if cache.exists():
            for item in cache.iterdir():
                item.unlink()
        fs.FavHandler.auth_token = None

    def test_proxy_only_caches_valid_images_and_no_store(self):
        url = 'https://mmbiz.qpic.cn/a.jpg?wx_fmt=jpeg'
        cache_dir = self.day / '.img_cache'
        cache_file = cache_dir / hashlib.md5(url.encode()).hexdigest()
        host = {'Host': f'127.0.0.1:{self.port}'}
        proxy_path = '/proxy?url=' + quote(url, safe='')

        with patch.object(fs, 'fetch_remote_image', return_value=(JPEG, 'image/jpeg')) as fetch:
            status, headers, body = raw_request(
                self.port, 'GET', proxy_path, host)
            self.assertEqual(status, 200)
            self.assertEqual(body, JPEG)
            self.assertEqual(headers['content-type'], 'image/jpeg')
            self.assertEqual(headers['x-cache'], 'MISS')
            self.assertIn('no-store', headers.get('cache-control', ''))
            self.assertEqual(headers.get('x-content-type-options'), 'nosniff')
            self.assertTrue(cache_file.is_file())
            self.assertEqual(cache_file.read_bytes(), JPEG)

            # 第二次命中本地缓存，不再外呼
            status, headers, body = raw_request(
                self.port, 'GET', proxy_path, host)
            self.assertEqual(status, 200)
            self.assertEqual(body, JPEG)
            self.assertEqual(headers['x-cache'], 'HIT')
            self.assertEqual(fetch.call_count, 1)

        # 缓存被替换成 HTML：不能当图片发出去；重取后仍返回图片
        cache_file.write_bytes(b'<html>evil</html>')
        with patch.object(fs, 'fetch_remote_image', return_value=(PNG, 'image/png')) as fetch:
            status, headers, body = raw_request(
                self.port, 'GET', proxy_path, host)
            self.assertEqual(status, 200)
            self.assertEqual(body, PNG)
            self.assertEqual(headers['content-type'], 'image/png')
            self.assertEqual(headers['x-cache'], 'MISS')
            self.assertEqual(fetch.call_count, 1)

        # 上游不是图片：502，且不写缓存
        other = 'https://mmbiz.qpic.cn/b.jpg'
        other_cache = cache_dir / hashlib.md5(other.encode()).hexdigest()
        with patch.object(fs, 'fetch_remote_image', side_effect=fs.ProxyError(502, 'Upstream body is not a supported image')):
            status, _, _ = raw_request(
                self.port, 'GET', '/proxy?url=' + quote(other, safe=''), host)
            self.assertEqual(status, 502)
            self.assertFalse(other_cache.exists())

        # 非白名单域名：400（默认校验器在联网前拒绝）
        status, _, _ = raw_request(
            self.port, 'GET', '/proxy?url=' + quote('https://evil.example/a.jpg', safe=''), host)
        self.assertEqual(status, 400)


if __name__ == '__main__':
    unittest.main()
