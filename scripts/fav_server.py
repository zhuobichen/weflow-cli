#!/usr/bin/env python3
"""
本地收藏服务器 — 浏览器点击收藏实时同步到磁盘 收藏/ 文件夹。

用法:
  python scripts/fav_server.py --date 2026-05-19
  python scripts/fav_server.py --date 2026-05-19 --port 8765

打开 http://localhost:8765 即可使用，点击 ☆ 收藏按钮实时写入磁盘。
"""

import sys, os, json, hashlib, shutil, ipaddress, socket
import threading
import tempfile
from pathlib import Path
from http.server import HTTPServer, SimpleHTTPRequestHandler
from socketserver import ThreadingMixIn
from urllib.parse import unquote, urlparse
import urllib.request

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPTS_DIR)
try:
    from _utils import output_root as _output_root
    SOURCE_ROOT = os.path.join(_output_root(), 'biz-daily')
except Exception:
    SOURCE_ROOT = os.path.join(PROJECT_ROOT, 'output', 'biz-daily')
MAX_BODY_BYTES = 1 * 1024 * 1024


def is_safe_remote_url(raw_url):
    """Allow public HTTP(S) image hosts while rejecting SSRF targets."""
    try:
        parsed = urlparse(raw_url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
            return False
        if parsed.port and not 1 <= parsed.port <= 65535:
            return False
        addresses = socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)
        for address in addresses:
            ip = ipaddress.ip_address(address[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
                return False
        return True
    except (ValueError, socket.gaierror, OSError):
        return False


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


REMOTE_OPENER = urllib.request.build_opener(NoRedirectHandler)


class ThreadingHTTPServer(ThreadingMixIn, HTTPServer):
    """多线程 HTTP 服务器，避免图片代理阻塞其他请求。"""
    daemon_threads = True  # 线程随主进程退出


class FavHandler(SimpleHTTPRequestHandler):
    """处理静态文件 + /api/fav/* 端点。"""
    date_str = None
    date_dir = None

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
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def do_GET(self):
        try:
            if not self._is_local_origin():
                self.send_error(403, 'Cross-origin request denied')
                return
            if self.path == '/api/status':
                self._send_json({'ok': True, 'service': 'weflow-daily-reader', 'date': self.date_str})
            elif self.path.startswith('/api/fav/list'):
                self._handle_fav_list()
            elif self.path == '/api/read/list':
                self._handle_read_list()
            elif self.path.startswith('/api/notes'):
                self._handle_notes_get()
            elif self.path.startswith('/proxy?url='):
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
            if self.path == '/api/fav/toggle':
                self._handle_fav_toggle()
            elif self.path == '/api/read/toggle':
                self._handle_read_toggle()
            elif self.path == '/api/explain':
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
        """代理微信CDN图片，绕过防盗链Referer检查（带本地缓存）。"""
        qs = self.path.split('?', 1)[1] if '?' in self.path else ''
        url = ''
        for p in qs.split('&'):
            if p.startswith('url='):
                url = unquote(p[4:])
                break
        if not url or not is_safe_remote_url(url):
            self.send_error(400, 'Missing url')
            return

        # 本地缓存：URL 的 MD5 作为文件名
        cache_dir = os.path.join(self.date_dir, '.img_cache')
        os.makedirs(cache_dir, exist_ok=True)
        cache_key = hashlib.md5(url.encode()).hexdigest()
        cache_file = os.path.join(cache_dir, cache_key)

        # 尝试从缓存读取
        if os.path.isfile(cache_file):
            try:
                with open(cache_file, 'rb') as f:
                    data = f.read()
                ext = os.path.splitext(urlparse(url).path)[1].lower()
                mime_map = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
                            '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml'}
                content_type = mime_map.get(ext, 'image/jpeg')
                self.send_response(200)
                self.send_header('Content-Type', content_type)
                self.send_header('Content-Length', len(data))
                self.send_header('Cache-Control', 'public, max-age=86400')
                self.send_header('X-Cache', 'HIT')
                self.end_headers()
                self.wfile.write(data)
                return
            except:
                pass  # cache miss, re-fetch

        try:
            req = urllib.request.Request(url, headers={
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Referer': 'https://mp.weixin.qq.com/',
                'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
            })
            with REMOTE_OPENER.open(req, timeout=8) as resp:
                if resp.headers.get('Content-Length') and int(resp.headers['Content-Length']) > 10 * 1024 * 1024:
                    self.send_error(413, 'Image too large')
                    return
                data = resp.read(10 * 1024 * 1024)  # max 10MB
                content_type = resp.headers.get('Content-Type', 'image/jpeg')

            # 写入缓存
            try:
                tmp = cache_file + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(data)
                shutil.move(tmp, cache_file)
            except:
                pass

            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', len(data))
            self.send_header('Cache-Control', 'public, max-age=86400')
            self.send_header('X-Cache', 'MISS')
            self.send_header('Cache-Control', 'public, max-age=86400')
            if self._is_local_origin():
                self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', f'http://localhost:{self.server.server_port}'))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            self.send_error(502, f'Proxy failed: {e}')

    def _handle_fav_list(self):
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
        if fav_file.exists():
            try:
                with open(fav_file, 'r', encoding='utf-8') as f:
                    return json.load(f)
            except Exception:
                pass
        return []

    def _write_favs(self, favs):
        fav_file = Path(self.date_dir) / '.fav_state.json'
        with open(fav_file, 'w', encoding='utf-8') as f:
            json.dump(favs, f, ensure_ascii=False, indent=2)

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

    def _read_run_state(self):
        path = Path(self.date_dir) / '.read_state.json'
        if not path.exists():
            return {}
        state = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(state, dict):
            raise ValueError('invalid read state')
        return state

    def _write_run_state(self, state):
        path = Path(self.date_dir) / '.read_state.json'
        tmp = tempfile.NamedTemporaryFile(mode='w', dir=path.parent, encoding='utf-8', delete=False)
        try:
            with tmp:
                json.dump(state, tmp, ensure_ascii=False, indent=2)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)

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
        if f.exists():
            try: return json.loads(f.read_text(encoding='utf-8'))
            except Exception as exc:
                print(f'[WARN] 读取 {f} 失败，按空笔记处理: {exc}', file=sys.stderr)
        return {}

    def _write_notes(self, notes):
        self._notes_file().write_text(json.dumps(notes, ensure_ascii=False, indent=2), encoding='utf-8')

    def _handle_notes_get(self):
        """GET /api/notes?article=xxx → 返回该文章的所有笔记"""
        qs = self.path.split('?', 1)[1] if '?' in self.path else ''
        params = {}
        for p in qs.split('&'):
            if '=' in p:
                k, v = p.split('=', 1)
                params[k] = v
        article_id = unquote(params.get('article', ''))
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
        if self._is_local_origin():
            self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', f'http://localhost:{self.server.server_port}'))
        self.end_headers()
        self.wfile.write(body)

    def _is_local_origin(self):
        origin = self.headers.get('Origin')
        if not origin:
            return True
        expected = {
            f'http://localhost:{self.server.server_port}',
            f'http://127.0.0.1:{self.server.server_port}',
        }
        return origin in expected

    def do_OPTIONS(self):
        if not self._is_local_origin():
            self.send_error(403, 'Cross-origin request denied')
            return
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin', f'http://localhost:{self.server.server_port}'))
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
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
    args = parser.parse_args()

    date_dir = os.path.join(SOURCE_ROOT, args.date)
    if not os.path.isdir(date_dir):
        print(f'[ERROR] 目录不存在: {date_dir}')
        sys.exit(1)

    # 配置 Handler
    FavHandler.date_str = args.date
    FavHandler.date_dir = date_dir

    # 切换到日报目录以提供静态文件服务
    os.chdir(date_dir)

    server = ThreadingHTTPServer(('127.0.0.1', args.port), FavHandler)
    print(f'⭐ 收藏服务器已启动')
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
