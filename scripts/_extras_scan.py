"""`extras` 系列共用的分片扫描（2026-12-09）。

为什么单独抽一层：`extras money` 与 `extras mini` 都要"打开消息分片 → 建会话名反查 →
按 AppMsg 子类型筛 → 解出正文 → 取出会话/发送者/时间"。这段逻辑写两遍就是两套行为
（本仓已经因为"同一个字段两条路径各解一遍"吃过亏：摘要与消息正文的解码分叉）。

这里只提供**扫描与解析基础设施**，不做任何业务聚合——金额、小程序、之后的类型各管各的。
"""
from __future__ import annotations

import hashlib
import os
import sys
import time as _time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import nt_decrypt as nd  # noqa: E402
from _utils import decrypt_lock, load_config  # noqa: E402


def own_wxid_base(own: str) -> str:
    """`wxid_xxx_4c8e` 这种带账号后缀的，比较时要用去掉后缀的主体（同 chat_stats 的做法）。"""
    value = str(own or '')
    if not value:
        return ''
    parts = value.rsplit('_', 1)
    if len(parts) == 2 and len(parts[1]) == 4 and parts[1].isalnum():
        return parts[0]
    return value


class ExtrasScan:
    """打开一次分片，按 AppMsg 子类型取行。

    用法：
        scan = ExtrasScan([2000, 2001], days=90)
        if scan.error: ...
        for row in scan.rows():
            ...
        scan.meta   # tablesScanned / tablesFailed / rows
    """

    def __init__(self, subtypes, days=None):
        self.wanted = {int(s) for s in subtypes}
        self.days = days
        self.meta = {'tablesScanned': 0, 'tablesFailed': 0, 'rows': 0}
        self.error = ''
        self.conns = None
        self.name_map = {}
        self.own = ''
        self._open()

    def _open(self) -> None:
        config = load_config()
        db = config.get('ntDbPath', '')
        if not db:
            self.error = 'no-db'
            return
        conns = nd.connect_message_shards(
            db, decrypt_lock(config.get('ntKey', '')), config.get('ntSalt', ''),
            decrypt_lock(config.get('favPassphrase') or config.get('decryptKey') or ''))
        if not conns:
            self.error = 'no-conn'
            return
        self.conns = conns
        self.own = own_wxid_base(config.get('wxid', ''))
        contact_db = nd.find_contact_db_path(db)
        if contact_db:
            self.name_map = nd.load_contact_names(
                contact_db, decrypt_lock(config.get('contactKey', '')), config.get('contactSalt', ''))

    # ---- 内部：Name2Id 反查 ----

    @staticmethod
    def _session_names(conn) -> dict:
        out = {}
        cur = conn.cursor()
        try:
            cur.execute('SELECT user_name FROM Name2Id')
            for (name,) in cur.fetchall():
                if name:
                    out[hashlib.md5(str(name).encode()).hexdigest()] = str(name)
        except Exception:
            pass
        return out

    @staticmethod
    def _senders(conn) -> dict:
        out = {}
        cur = conn.cursor()
        try:
            cur.execute('SELECT rowid, user_name FROM Name2Id')
            for rid, name in cur.fetchall():
                out[int(rid)] = str(name or '')
        except Exception:
            pass
        return out

    def display_name(self, talker: str) -> str:
        return self.name_map.get(talker) or talker or '未知会话'

    def rows(self):
        """产出 `{time, kind, payload, talker, talkerName, is_self}`。

        `talker` 是会话 id（群 `…@chatroom` / 人 wxid）；要展示用 `talkerName`。
        """
        if not self.conns:
            return
        since = int(_time.time()) - self.days * 86400 if self.days else None
        wanted_sql = ','.join(str(s) for s in sorted(self.wanted))
        for conn in self.conns:
            names = self._session_names(conn)
            senders = self._senders(conn)
            cur = conn.cursor()
            for table in nd.msg_tables(conn):
                digest = table[4:] if table.startswith('Msg_') else table
                talker = names.get(digest, '')
                self.meta['tablesScanned'] += 1
                try:
                    cur.execute(f'SELECT create_time, message_content, local_type, real_sender_id '
                                f'FROM "{table}" WHERE (local_type >> 32) IN ({wanted_sql})')
                    fetched = cur.fetchall()
                except Exception:
                    self.meta['tablesFailed'] += 1
                    continue
                for create_time, content, local_type, sender_id in fetched:
                    when = int(create_time or 0)
                    if since and when < since:
                        continue
                    kind = int(local_type or 0) >> 32
                    if kind not in self.wanted:
                        continue
                    sender = senders.get(int(sender_id or 0), '')
                    self.meta['rows'] += 1
                    yield {
                        'time': when,
                        'kind': kind,
                        'payload': nd._decode_content(content),
                        'talker': talker,
                        'talkerName': self.display_name(talker),
                        'is_self': bool(self.own and sender == self.own),
                    }
