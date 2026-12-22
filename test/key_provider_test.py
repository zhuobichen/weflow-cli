"""取钥 provider 插件层（scripts/key_provider.py，P1-5）的纯合成回归。

用临时假 provider 脚本（不碰真实微信/密钥）验证：配置解析、status 不回显 command/args、
平台/版本过滤、stdin 只传 dbPath/version/platform（不传密钥）、失败/无效输出不回显 provider 的
stderr/stdout（密钥不泄漏到错误/attempted）、链式回退与成功返回 key/salt。
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'scripts'
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location('key_provider', SCRIPTS / 'key_provider.py')
kp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(kp)

KEY = 'a' * 64
SALT = 'b' * 32
SECRET = 'SECRET-LEAK-9f3a'

PROVIDER_SRC = '''
import json, sys
req = json.loads(sys.stdin.read() or '{}')
with open(sys.argv[1], 'w', encoding='utf-8') as fh:
    json.dump(req, fh)
mode = sys.argv[2] if len(sys.argv) > 2 else 'good'
if mode == 'bad':
    print(json.dumps({'keys': {'primary': {'key': 'a' * 64, 'salt': 'b' * 32}}}))
    sys.stderr.write('SECRET-LEAK-9f3a')
    sys.exit(3)
if mode == 'invalid':
    print(json.dumps({'keys': {'primary': {'key': 'NOTHEX-SECRET-LEAK-9f3a', 'salt': 'zz'}}}))
    sys.exit(0)
if mode == 'nokey':
    print(json.dumps({'keys': {'other.db': {'key': 'c' * 64, 'salt': 'd' * 32}}}))
    sys.exit(0)
print(json.dumps({'keys': {'primary': {'key': 'a' * 64, 'salt': 'b' * 32}}}))
'''


class KeyProviderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.provider = self.dir / 'fake_provider.py'
        self.provider.write_text(PROVIDER_SRC, encoding='utf-8')
        self.req_file = self.dir / 'request.json'
        self.db = self.dir / 'message_0.db'
        self.db.write_bytes(b'x')
        self.cfg = {'keyProviders': json.dumps([{
            'id': 'fake', 'command': sys.executable, 'args': [str(self.provider), str(self.req_file), 'good'],
            'platforms': [], 'wechatVersions': [],
        }])}

    def tearDown(self):
        self.tmp.cleanup()

    def test_parse_providers_valid_and_invalid(self):
        valid, invalid = kp.parse_providers(json.dumps([
            {'id': 'a', 'command': 'cmd', 'args': [], 'platforms': ['win32'], 'wechatVersions': ['4.1']},
            {'id': '', 'command': 'cmd'},
            {'id': 'b', 'command': 123},
            {'id': 'c', 'command': 'cmd', 'args': 'not-a-list'},
            {'id': 'd', 'command': 'cmd', 'platforms': ['solaris']},
        ]))
        self.assertEqual([v['id'] for v in valid], ['a'])
        self.assertEqual(len(invalid), 4)
        self.assertEqual(kp.parse_providers('not-json')[1][0]['reason'], 'keyProviders 不是合法 JSON')
        self.assertEqual(kp.parse_providers('{}')[1][0]['reason'], 'keyProviders 必须是数组')

    def test_status_does_not_echo_command_or_args(self):
        payload = kp.provider_status(*kp.parse_providers(self.cfg['keyProviders']))
        text = json.dumps(payload, ensure_ascii=False)
        self.assertTrue(payload['providers'][0]['commandConfigured'])
        self.assertIn('commandFound', payload['providers'][0])
        self.assertNotIn(str(self.provider), text)
        self.assertNotIn('args', text)

    def test_resolve_success_and_stdin_only_has_three_fields(self):
        result = kp.resolve(self.cfg, str(self.db), version='4.1.15.56', platform='win32')
        self.assertTrue(result['success'], result)
        self.assertEqual(result['providerId'], 'fake')
        self.assertEqual(result['key'], KEY)
        self.assertEqual(result['salt'], SALT)
        self.assertEqual(result['db'], 'message_0.db')
        request = json.loads(self.req_file.read_text(encoding='utf-8'))
        self.assertEqual(set(request.keys()), {'dbPath', 'wechatVersion', 'platform'})
        self.assertEqual(request['wechatVersion'], '4.1.15.56')
        self.assertEqual(request['platform'], 'win32')

    def test_failure_does_not_echo_provider_output_or_secret(self):
        cfg = {'keyProviders': json.dumps([{
            'id': 'bad', 'command': sys.executable,
            'args': [str(self.provider), str(self.req_file), 'bad'], 'platforms': [], 'wechatVersions': [],
        }])}
        result = kp.resolve(cfg, str(self.db), platform='linux')
        self.assertFalse(result['success'])
        text = json.dumps(result, ensure_ascii=False)
        self.assertNotIn(SECRET, text)
        self.assertNotIn(KEY, text)
        self.assertEqual(result['attempted'][0]['result'], 'exit-3')

    def test_invalid_key_output_rejected_and_not_leaked(self):
        cfg = {'keyProviders': json.dumps([{
            'id': 'invalid', 'command': sys.executable,
            'args': [str(self.provider), str(self.req_file), 'invalid'], 'platforms': [], 'wechatVersions': [],
        }])}
        result = kp.resolve(cfg, str(self.db), platform='linux')
        self.assertFalse(result['success'])
        text = json.dumps(result, ensure_ascii=False)
        self.assertNotIn('NOTHEX', text)
        self.assertNotIn(SECRET, text)
        self.assertEqual(result['attempted'][0]['result'], 'no-valid-key-for-db')

    def test_chain_falls_through_and_platform_version_filter(self):
        cfg = {'keyProviders': json.dumps([
            {'id': 'wrong-platform', 'command': sys.executable,
             'args': [str(self.provider), str(self.req_file), 'good'], 'platforms': ['darwin'], 'wechatVersions': []},
            {'id': 'wrong-version', 'command': sys.executable,
             'args': [str(self.provider), str(self.req_file), 'good'], 'platforms': [], 'wechatVersions': ['3.9']},
            {'id': 'no-key', 'command': sys.executable,
             'args': [str(self.provider), str(self.req_file), 'nokey'], 'platforms': [], 'wechatVersions': []},
            {'id': 'ok', 'command': sys.executable,
             'args': [str(self.provider), str(self.req_file), 'good'], 'platforms': [], 'wechatVersions': []},
        ])}
        result = kp.resolve(cfg, str(self.db), version='4.1.15.56', platform='win32')
        self.assertTrue(result['success'], result)
        self.assertEqual(result['providerId'], 'ok')
        self.assertEqual([a['result'] for a in result['attempted'][:3]],
                         ['skipped-platform-or-version', 'skipped-platform-or-version', 'no-valid-key-for-db'])

    def test_version_unknown_skips_version_restricted_provider(self):
        cfg = {'keyProviders': json.dumps([{
            'id': 'v', 'command': sys.executable,
            'args': [str(self.provider), str(self.req_file), 'good'], 'platforms': [], 'wechatVersions': ['4.1'],
        }])}
        result = kp.resolve(cfg, str(self.db), version='', platform='linux')
        self.assertFalse(result['success'])
        self.assertEqual(result['attempted'][0]['result'], 'skipped-platform-or-version')

    def test_no_provider_and_no_db(self):
        r = kp.resolve({'keyProviders': ''}, str(self.db), platform='linux')
        self.assertFalse(r['success'])
        self.assertEqual(r['code'], 'NO_PROVIDER')
        r = kp.resolve(self.cfg, '', platform='linux')
        self.assertFalse(r['success'])
        self.assertEqual(r['code'], 'NO_DATABASE')


if __name__ == '__main__':
    unittest.main()
