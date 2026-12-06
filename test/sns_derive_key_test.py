"""sns.db 的密钥可以从**共享口令**派生（不需要 Hook、不需要点开朋友圈）。

这条测试的价值在于把"能算"钉成事实：一旦哪天有人把 sns 的派生方案改掉（或改错了轮数/
salt 来源），这里会红，而不是等到用户点完朋友圈失败后才发现。
"""
import hashlib
import hmac
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPTS = os.path.join(ROOT, 'scripts')
sys.path.insert(0, SCRIPTS)


def make_synthetic_db(path, passphrase_hex, salt):
    """造一个满足 SQLCipher 首页 HMAC 的 4096 字节库（只要首页，校验只读首页）。"""
    key = hashlib.pbkdf2_hmac('sha512', bytes.fromhex(passphrase_hex), salt, 256000, 32)
    mac_key = hashlib.pbkdf2_hmac('sha512', key, bytes(b ^ 0x3a for b in salt), 2, 32)
    body = os.urandom(4096 - 16 - 64)
    digest = hmac.new(mac_key, body + struct.pack('<I', 1), hashlib.sha512).digest()
    with open(path, 'wb') as handle:
        handle.write(salt + body + digest)
    return key


class SnsDeriveKeyTest(unittest.TestCase):
    def test_derive_from_passphrase_hits(self):
        import sns_derive_key as mod
        salt = os.urandom(16)
        phrase = os.urandom(32).hex()
        with tempfile.TemporaryDirectory() as tmp:
            db = os.path.join(tmp, 'sns.db')
            key = make_synthetic_db(db, phrase, salt)
            # 口令注入：不依赖本机配置，避免测试与运行环境耦合
            original = mod.passphrase_hex
            mod.passphrase_hex = lambda: phrase
            try:
                got = mod.derive_for(db)
            finally:
                mod.passphrase_hex = original
        self.assertTrue(got['ok'], got)
        self.assertEqual(got['salt'], salt.hex())
        self.assertEqual(got['key'], key.hex())

    def test_wrong_passphrase_is_rejected_not_written(self):
        import sns_derive_key as mod
        salt = os.urandom(16)
        with tempfile.TemporaryDirectory() as tmp:
            db = os.path.join(tmp, 'sns.db')
            make_synthetic_db(db, os.urandom(32).hex(), salt)
            original = mod.passphrase_hex
            mod.passphrase_hex = lambda: os.urandom(32).hex()
            try:
                got = mod.derive_for(db)
            finally:
                mod.passphrase_hex = original
        self.assertFalse(got['ok'], got)
        self.assertNotIn('key', got, '口令不对时绝不能返回密钥')

    def test_no_passphrase_says_so(self):
        import sns_derive_key as mod
        with tempfile.TemporaryDirectory() as tmp:
            db = os.path.join(tmp, 'sns.db')
            make_synthetic_db(db, os.urandom(32).hex(), os.urandom(16))
            original = mod.passphrase_hex
            mod.passphrase_hex = lambda: ''
            try:
                got = mod.derive_for(db)
            finally:
                mod.passphrase_hex = original
        self.assertFalse(got['ok'])
        self.assertIn('口令', got['reason'])


if __name__ == '__main__':
    unittest.main()
