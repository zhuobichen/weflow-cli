"""单条附件读取（scripts/read_attachment.py）的合成回归。

覆盖：图片委托 read_image、语音 SILK→WAV、文件/视频走 hardlink.db、太大拒绝、
「不是附件」的明确原因、二选一参数校验、file_id 路径。全部打桩，不碰真实微信库/密钥。
"""
import base64
import contextlib
import importlib.util
import io
import json
import os
import sqlite3
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))

spec = importlib.util.spec_from_file_location('read_attachment', SCRIPTS / 'read_attachment.py')
ra = importlib.util.module_from_spec(spec)
with patch.dict(sys.modules, {'sqlcipher3': types.SimpleNamespace(dbapi2=sqlite3)}):
    spec.loader.exec_module(ra)

TALKER = 'wxid_example'
_DB_DIR = tempfile.mkdtemp()
DB_PATH = os.path.join(_DB_DIR, 'fake.db')
with open(DB_PATH, 'w', encoding='utf-8') as _fh:
    _fh.write('x')
CFG = {'ntDbPath': DB_PATH, 'ntKey': '', 'ntSalt': '', 'wxid': 'wxid_example_4c8e'}


def run_main(argv, *, rows=(), voice_map=None, subprocess_result=None,
             mi_rows=None, mi_path=None, parse_info=None, voice_decode=True):
    """跑一次 main()；返回 (退出码, JSON, 调用记录)。"""
    out = io.StringIO()
    calls = {}
    with patch.object(ra, '_utils') as fu, patch.object(ra, 'E') as fe, \
         patch.object(ra, 'WV') as fw, patch.object(ra, 'MI') as fm, \
         patch.object(sys, 'argv', ['read_attachment.py'] + argv), \
         contextlib.redirect_stdout(out):
        fu.load_config.return_value = CFG
        fu.decrypt_lock.side_effect = lambda v: v
        # fetch_messages_from_shards 现返回 (messages, report)；只解包 messages，报告由上层决定是否使用。
        fe.fetch_messages_from_shards.return_value = (list(rows), {})
        # 正文先经 Zstandard 解压（read_attachment 现在统一走 decode_message_content）；测试行是明文，原样返回。
        fe.decode_message_content.side_effect = lambda v: v
        fe.parse_file_appmsg.side_effect = lambda content: parse_info
        fe.load_resource_media_map.return_value = {}
        fe.extract_media_md5s.side_effect = lambda v: __import__('re').findall(
            r'(?<![0-9a-f])([0-9a-f]{32})(?![0-9a-f])', str(v or ''), __import__('re').I)
        fw.load_voice_map.return_value = dict(voice_map or {})

        def decode(blob, wav):
            calls['decoded'] = True
            with open(wav, 'wb') as fh:
                fh.write(b'RIFFxxxxWAVE')
            return bool(voice_decode)

        fw.decode_silk.side_effect = decode
        fm.open_db.return_value = (object(), None)
        fm.load_rows.side_effect = lambda conn, kind: list((mi_rows or {}).get(kind, []))
        fm.resolve.return_value = mi_path

        sp = sp_obj = None
        if subprocess_result is not None:
            sp = patch.object(ra, 'subprocess')
            sp_obj = sp.start()
            sp_obj.run.return_value = types.SimpleNamespace(
                stdout=json.dumps(subprocess_result), returncode=0)
        with patch.dict(sys.modules, {'pilk': types.SimpleNamespace()}):
            code = ra.main()
        if sp is not None:
            sp.stop()
    lines = [l for l in out.getvalue().splitlines() if l.strip().startswith('{')]
    return code, (json.loads(lines[-1]) if lines else None), calls


def row(local_id, local_type, content=''):
    return (local_id, 9001, local_type, 0, 1, 1758000000, 0, '', content, b'')


class ReadAttachmentTests(unittest.TestCase):
    def test_image_delegates_to_read_image(self):
        code, data, _ = run_main(['--talker', TALKER, '--local-id', '44'],
                                 rows=[row(44, 3, '<img/>')],
                                 subprocess_result={'success': True, 'b64': 'QUJD', 'mime': 'image/jpeg'})
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertEqual(data['b64'], 'QUJD')
        self.assertEqual(data['kind'], 'image')
        self.assertEqual(data['name'], 'image_44')

    def test_voice_decodes_silk_to_wav(self):
        code, data, calls = run_main(['--talker', TALKER, '--local-id', '7'],
                                     rows=[row(7, 34, '<voicemsg/>')],
                                     voice_map={7: b'SILK'})
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertEqual(data['kind'], 'voice')
        self.assertEqual(data['mime'], 'audio/wav')
        self.assertEqual(base64.b64decode(data['b64']), b'RIFFxxxxWAVE')
        self.assertTrue(calls.get('decoded'))

    def test_voice_missing_or_not_decodable_is_a_reason_not_success_with_bytes(self):
        code, data, _ = run_main(['--talker', TALKER, '--local-id', '7'],
                                 rows=[row(7, 34, '<voicemsg/>')], voice_map={})
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertIn('没有这条语音', data['reason'])
        self.assertNotIn('b64', data)
        code, data, _ = run_main(['--talker', TALKER, '--local-id', '7'],
                                 rows=[row(7, 34, '<voicemsg/>')], voice_map={7: b'SILK'},
                                 voice_decode=False)
        self.assertEqual(code, 0)
        self.assertIn('语音解码失败', data['reason'])

    def test_file_from_hardlink_reads_bytes_and_mime(self):
        fid = 'a' * 32
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'report.pdf')
            with open(path, 'wb') as fh:
                fh.write(b'%PDF-1.4 test')
            code, data, _ = run_main(
                ['--talker', TALKER, '--local-id', '9'],
                rows=[row(9, 49, '<msg><appmsg/></msg>')],
                parse_info={'title': '报告.pdf', 'ext': 'pdf', 'md5': fid, 'bytes': 13},
                mi_rows={'file': [{'md5': fid, 'file': 'report.pdf', 'dir1': 'd', 'dir2': '', 'kind': 'file'}]},
                mi_path=path)
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertEqual(data['kind'], 'file')
        self.assertEqual(data['name'], '报告.pdf')
        self.assertEqual(data['mime'], 'application/pdf')
        self.assertEqual(base64.b64decode(data['b64']), b'%PDF-1.4 test')

    def test_video_from_hardlink_is_mp4(self):
        fid = 'b' * 32
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'v.mp4')
            with open(path, 'wb') as fh:
                fh.write(b'0000ftypisom')
            code, data, _ = run_main(
                ['--talker', TALKER, '--local-id', '10'],
                rows=[row(10, 43, '<videomsg md5="%s"/>' % fid)],
                mi_rows={'video': [{'md5': fid, 'file': 'v.mp4', 'dir1': 'd', 'dir2': '', 'kind': 'video'}]},
                mi_path=path)
        self.assertEqual(code, 0)
        self.assertEqual(data['kind'], 'video')
        self.assertEqual(data['mime'], 'video/mp4')

    def test_file_too_large_is_an_error_not_a_giant_blob(self):
        fid = 'c' * 32
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'big.bin')
            with open(path, 'wb') as fh:
                fh.write(b'x' * 100)
            with patch.object(ra, 'MAX_ATTACHMENT_BYTES', 10):
                code, data, _ = run_main(
                    ['--talker', TALKER, '--local-id', '11'],
                    rows=[row(11, 49, '<appmsg/>')],
                    parse_info={'title': 'big.bin', 'ext': 'bin', 'md5': fid, 'bytes': 100},
                    mi_rows={'file': [{'md5': fid, 'file': 'big.bin', 'dir1': 'd', 'dir2': '', 'kind': 'file'}]},
                    mi_path=path)
        self.assertEqual(code, 1)
        self.assertFalse(data['success'])
        self.assertIn('超过', data['error'])
        self.assertNotIn('b64', data)

    def test_non_attachment_message_is_a_reason(self):
        code, data, _ = run_main(['--talker', TALKER, '--local-id', '12'], rows=[row(12, 1, 'hello')])
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertIn('不是可读取的附件', data['reason'])

    def test_missing_message_and_choice_validation(self):
        code, data, _ = run_main(['--talker', TALKER, '--local-id', '77'], rows=[])
        self.assertEqual(code, 0)
        self.assertIn('没有编号 #77', data['reason'])
        code, data, _ = run_main(['--talker', TALKER])
        self.assertEqual(code, 1)
        self.assertIn('二选一', data['error'])
        code, data, _ = run_main(['--talker', TALKER, '--local-id', '1', '--file-id', 'a' * 32])
        self.assertEqual(code, 1)
        self.assertIn('二选一', data['error'])

    def test_file_id_falls_back_to_read_image(self):
        code, data, _ = run_main(['--talker', TALKER, '--file-id', 'd' * 32],
                                 mi_rows={'file': [], 'video': []},
                                 subprocess_result={'success': True, 'b64': 'QUJD', 'mime': 'image/png'})
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertEqual(data['b64'], 'QUJD')
        self.assertEqual(data['kind'], 'image')

    def test_file_id_file_match_skips_image_fallback(self):
        fid = 'e' * 32
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'note.txt')
            with open(path, 'wb') as fh:
                fh.write(b'hello')
            code, data, _ = run_main(
                ['--talker', TALKER, '--file-id', fid],
                rows=[row(9, 49, '<appmsg md5="%s"/>' % fid)],
                mi_rows={'file': [{'md5': fid, 'file': 'note.txt', 'dir1': 'd', 'dir2': '', 'kind': 'file'}],
                         'video': []},
                mi_path=path,
                subprocess_result={'success': True, 'b64': 'WRONG', 'mime': 'image/png'})
        self.assertEqual(code, 0)
        self.assertEqual(data['kind'], 'file')
        self.assertEqual(base64.b64decode(data['b64']), b'hello')
        self.assertEqual(data['mime'], 'text/plain')

    def test_file_id_file_from_other_conversation_is_rejected(self):
        fid = 'f' * 32
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'other.txt')
            with open(path, 'wb') as fh:
                fh.write(b'other conversation')
            code, data, _ = run_main(
                ['--talker', TALKER, '--file-id', fid],
                rows=[row(1, 49, '<appmsg/>')],   # 本会话消息不引用 fid
                mi_rows={'file': [{'md5': fid, 'file': 'other.txt', 'dir1': 'd', 'dir2': '', 'kind': 'file'}],
                         'video': []},
                mi_path=path,
                subprocess_result={'success': True, 'b64': 'WRONG', 'mime': 'image/png'})
        self.assertEqual(code, 0)
        self.assertTrue(data['success'])
        self.assertIn('没有引用这个 file_id', data['reason'])
        self.assertNotIn('b64', data)


if __name__ == '__main__':
    unittest.main()
