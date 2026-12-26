#!/usr/bin/env python3
"""Build a synthetic encrypted NT store for B3 answer-boundary tests.

纯合成数据（假 wxid、假密钥、临时 HOME），不碰真实微信库。刻意保留两个让旧夹具
踩过坑的形状：

  - `Msg_<md5(talker)>` 表带全套列（与 `make_synthetic_nt.py` 同形），所以 TS 的
    `messages`/`export` 路径（A1 之后会读 `getMessagesDetailed`）也能走通；
  - 每个分片用**自己的** header salt 派生密钥（`PRAGMA key = "x'<key><salt>'"`），
    装成真实的多分片；`corrupt` 里的分片**原位写坏**（文件仍在），用来模拟
    「有分片打不开」——直接删文件会改变发现到的分片数。

输入是一份 JSON spec（也用于 12/50 例评测集）：

    {
      "me": "wxid_b3_me",
      "shards": 2,
      "messages": [
        {"talker": "wxid_b3_a", "sender": "me", "ts": 1700000000,
         "text": "我明天把会议纪要发你", "shard": 0},
        {"talker": "wxid_b3_a", "sender": "peer", "ts": 1700000100,
         "text": "会议纪要发了吗？", "shard": 1}
      ],
      "contacts": [{"username": "wxid_b3_a", "name": "联系人A"}],
      "corrupt": ["message_1.db"],
      "visibility": {"mode": "blacklist", "blocked": ["wxid_b3_hidden"]}
    }

`contacts` 缺省时，每个会话的显示名就是 username（`_load_names` 拿不到名字时的旧行为）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.dirname(HERE)
if FIXTURES not in sys.path:
    sys.path.insert(0, FIXTURES)

from make_synthetic_nt import (  # noqa: E402
    MSG_COLUMNS, MSG_COLUMN_COUNT, SYNTHETIC_KEY, shard_salt, derive_shard_key,
    connect,
)

# 与 `make_synthetic_nt.py` 相同的时间基准（2023-11-14 前后，落在 ask 的 60 天窗外也无所谓：
# `load_messages` 用 `since = now - days`，所以评测用例的 ts 由调用方按当前时间生成）。
def _write_contact_db(path, contacts, extra_usernames):
    """contact.db：给 ask 提供显示名（重名/点名用例需要），表形状与真实 contact 库对齐。"""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    salt16 = shard_salt(900)
    key_hex = derive_shard_key(SYNTHETIC_KEY, salt16)
    conn = connect(path)
    conn.execute('PRAGMA key = "x\'%s%s\'"' % (key_hex, salt16.hex()))
    try:
        conn.execute('CREATE TABLE contact (id INTEGER PRIMARY KEY, username TEXT, '
                     'nick_name TEXT, remark TEXT)')
        conn.execute('CREATE TABLE chat_room (id INTEGER PRIMARY KEY, username TEXT, owner TEXT)')
        conn.execute('CREATE TABLE chatroom_member (room_id INTEGER, member_id INTEGER)')
        rows = [(1, 'wxid_b3_me', '', '')]
        seen = {'wxid_b3_me'}
        for item in contacts or []:
            username = str(item.get('username') or '').strip()
            if not username or username in seen:
                continue
            name = str(item.get('name') or '').strip()
            rows.append((len(rows) + 1, username, name, name))
            seen.add(username)
        for username in extra_usernames or []:
            username = str(username or '').strip()
            if not username or username in seen:
                continue
            rows.append((len(rows) + 1, username, '', ''))
            seen.add(username)
        conn.executemany('INSERT INTO contact (id, username, nick_name, remark) '
                         'VALUES (?, ?, ?, ?)', rows)
        conn.commit()
    finally:
        conn.close()


def _write_message_shard(path, shard_msgs, users, talkers, me, salt16):
    """一个分片：按会话建 `Msg_<md5>` 表，Name2Id 带齐所有用户名。"""
    key_hex = derive_shard_key(SYNTHETIC_KEY, salt16)
    conn = connect(path)
    conn.execute('PRAGMA key = "x\'%s%s\'"' % (key_hex, salt16.hex()))
    try:
        conn.execute('CREATE TABLE Name2Id (user_name TEXT, is_session INTEGER)')
        for index, username in enumerate(users, 1):
            # 只有真正的会话才标 is_session=1；群里的发言人不该被列成一个会话。
            is_session = 1 if (username in talkers and username != me) else 0
            conn.execute('INSERT INTO Name2Id (rowid, user_name, is_session) VALUES (?, ?, ?)',
                         (index, username, is_session))
        id_of = {username: index for index, username in enumerate(users, 1)}
        by_talker = {}
        for msg in shard_msgs:
            by_talker.setdefault(msg['talker'], []).append(msg)
        for talker, msgs in by_talker.items():
            table = 'Msg_' + hashlib.md5(talker.encode()).hexdigest()
            conn.execute('CREATE TABLE "%s" (%s)' % (table, MSG_COLUMNS))
            rows = []
            for msg in msgs:
                sender = msg.get('sender')
                if sender == 'me':
                    sender_username = me
                elif sender in (None, '', 'peer'):
                    # `peer` 就是对方（该会话的另一个参与者）——不是第三个用户
                    sender_username = talker
                else:
                    sender_username = str(sender)
                sender_id = id_of.get(sender_username, id_of.get(talker, 1))
                rows.append((
                    int(msg.get('local_id') or 0),
                    int(msg.get('server_id') or (9000 + int(msg.get('local_id') or 0))),
                    1, 0, sender_id, int(msg['ts']), 0, 0, 0, 0, 0, '',
                    str(msg['text']), b'',
                ))
            conn.executemany(
                'INSERT INTO "%s" VALUES (%s)' % (table, ','.join('?' * MSG_COLUMN_COUNT)),
                rows)
        conn.commit()
    finally:
        conn.close()


def build(spec, out):
    """按 spec 在 `out`（当作 HOME / 数据根）生成配置与分片，返回元信息。"""
    out = os.path.abspath(out)
    os.makedirs(out, exist_ok=True)
    me = str(spec.get('me') or 'wxid_b3_me')
    shard_count = max(1, int(spec.get('shards') or 1))
    messages = list(spec.get('messages') or [])
    contacts = list(spec.get('contacts') or [])

    users = [me]
    talkers = set()
    for item in messages:
        talker = str(item.get('talker') or '').strip()
        if talker:
            talkers.add(talker)
        sender = item.get('sender')
        if sender in (None, '', 'peer'):
            sender = talker
        elif sender != 'me':
            sender = str(sender)
        for username in (talker, sender):
            if username and username not in users:
                users.append(username)
    for item in contacts:
        username = str(item.get('username') or '').strip()
        if username and username not in users:
            users.append(username)

    # 每条消息落在哪个分片：显式 `shard` 优先，否则全放 shard 0。
    for index, msg in enumerate(messages):
        msg['local_id'] = int(msg.get('local_id') or (index + 1))
        msg.setdefault('shard', 0)
    by_shard = {index: [] for index in range(shard_count)}
    for msg in messages:
        shard = int(msg.get('shard') or 0)
        if shard < 0 or shard >= shard_count:
            raise ValueError('shard %r 超出 shards=%d' % (shard, shard_count))
        by_shard[shard].append(msg)

    msg_dir = os.path.join(out, 'db_storage', 'message')
    os.makedirs(msg_dir, exist_ok=True)
    shard_paths = []
    salts = []
    for index in range(shard_count):
        path = os.path.join(msg_dir, 'message_%d.db' % index)
        salt16 = shard_salt(index)
        _write_message_shard(path, by_shard[index], users, talkers, me, salt16)
        shard_paths.append(path)
        salts.append(salt16)

    corrupt = [str(name) for name in (spec.get('corrupt') or [])]
    for name in corrupt:
        target = os.path.join(msg_dir, os.path.basename(name))
        if not os.path.exists(target):
            raise ValueError('corrupt 指向不存在的分片: %s' % name)
        # 原位写坏：文件仍在、大小非零，发现分片数不变。
        with open(target, 'wb') as fh:
            fh.write(b'not-a-sqlcipher-database\x00' * 64)

    contact_db = os.path.join(out, 'db_storage', 'contact', 'contact.db')
    _write_contact_db(contact_db, contacts, users)

    config_dir = os.path.join(out, '.weflow-cli')
    os.makedirs(config_dir, exist_ok=True)
    config = {
        'version': 1,
        'dbPath': out,
        'ntDbPath': shard_paths[0],
        'decryptKey': SYNTHETIC_KEY,
        'ntKey': derive_shard_key(SYNTHETIC_KEY, salts[0]),
        'ntSalt': salts[0].hex(),
        'contactDbPath': contact_db,
        'wxid': me,
        'dataVersion': '4.x',
    }
    visibility = spec.get('visibility') or {}
    mode = str(visibility.get('mode') or 'off')
    if mode and mode != 'off':
        config['readVisibility'] = mode
        if mode == 'blacklist':
            config['blacklistEntries'] = [{'wxid': str(x)} for x in visibility.get('blocked') or []]
        elif mode == 'whitelist':
            config['whitelistEntries'] = [{'wxid': str(x)} for x in visibility.get('allowed') or []]
    with open(os.path.join(config_dir, 'config.json'), 'w', encoding='utf-8') as fh:
        json.dump(config, fh, ensure_ascii=False, indent=1)

    return {
        'root': out,
        'config': os.path.join(config_dir, 'config.json'),
        'shards': shard_paths,
        'corrupt': corrupt,
        'contacts': contacts,
        'messages': messages,
    }


def main():
    parser = argparse.ArgumentParser(description='build a B3 ask fixture from a JSON spec')
    parser.add_argument('--spec', required=True, help='JSON spec 文件路径')
    parser.add_argument('--out', required=True, help='输出目录（当作 HOME / 数据根）')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    with open(args.spec, 'r', encoding='utf-8') as fh:
        spec = json.load(fh)
    result = build(spec, args.out)
    print(json.dumps(result, ensure_ascii=False) if args.json
          else 'built %s (%d messages across %d shards)' % (
              result['root'], len(result['messages']), len(result['shards'])))


if __name__ == '__main__':
    main()
