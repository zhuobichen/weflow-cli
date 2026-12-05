#!/usr/bin/env python3
"""微信 4.x 的 `kvcomm` 目录发现——**按平台**，一处定义、两处用。

为什么单独一个模块
------------------
`media_export.py`（解 `.dat`）与 `export_chat_html.py`（V2 图片密钥）都要找 kvcomm，
而两边原先各自硬编码了 Windows 的 `%APPDATA%\\Tencent\\xwechat`。macOS 上那份路径根本
不存在，于是：UIN 候选 0 个 → 密钥解不开 → 报错文案却指向"客户端换了密钥推导"，
把排查引到完全错误的方向（issue #21 就是这么被误诊的）。

2026-12-05 在真机（macOS Ventura 13.7.8 + 微信 4.2.1，非模拟）实测到的三条：

1. macOS 的数据在**沙箱容器**里，不是 `~/Tencent/xwechat`：

   ```
   ~/Library/Containers/com.tencent.xinWeChat/Data/Documents/
       app_data/{net,ilink}/kvcomm/        ← UIN 候选就在这些文件名里
       xwechat_files/wxid_xxx_4c8e/        ← 账号数据目录（带 4 位十六进制后缀）
   ```

2. 真机上**只有 `net` 与 `ilink`，没有 `net_1`**。`net_1` 是 Windows 的分片命名，
   当成"必需目录"写死会让 macOS/Linux 的候选列表看起来永远缺一项。

3. 目录里除了 `key_<uin>_...statistic`，还有 `*_input.statistic` / `*_ready.statistic`；
   UIN 不写在任何配置里，只在这些文件名中。所以**路径错了等于密钥必然解不开**，
   而这不是"算法变了"。

设计约定
--------
* 纯函数，路径来自参数；默认值才读 `sys.platform` / `os.environ`，因此可测。
* 返回值**保留字面候选**（即使目录不存在），让调用方能原样报出"我找过哪些地方"；
  只要落盘的用 `only_existing=True` 或 `first_kvcomm_dir()`。
"""
from __future__ import annotations

import os
import pathlib
import sys

#: 账号级分片目录的**字面**候选。macOS 实测只有 net / ilink；net_1 是 Windows 的分片，
#: 列出来是为了不去猜测"哪一个平台用哪个"——存在性由调用方判。
SHARD_NAMES = ('net', 'net_1', 'ilink')


def app_data_roots(
    home: pathlib.Path | str | None = None,
    appdata: pathlib.Path | str | None = None,
    platform_name: str | None = None,
) -> list[pathlib.Path]:
    """放 `net/`、`ilink/` 的那些根目录（按平台，按优先级）。

    macOS 两条要都留：`com.tencent.xinWeChat` 是官方包，`com.tencent.WeChat` 是
    旧/变体包名——少列一条，那类用户就是"找不到 kvcomm"。
    """
    home_path = pathlib.Path(home) if home else pathlib.Path.home()
    platform_key = (platform_name or sys.platform).lower()

    roots: list[pathlib.Path] = []
    if platform_key.startswith('win'):
        raw_appdata = appdata if appdata is not None else os.environ.get('APPDATA', '')
        if raw_appdata:
            roots.append(pathlib.Path(raw_appdata) / 'Tencent' / 'xwechat')
        # 没有 APPDATA（服务/沙箱环境）时不臆造，退回 home 下的同名布局
        roots.append(home_path / 'AppData' / 'Roaming' / 'Tencent' / 'xwechat')
    elif platform_key == 'darwin':
        for bundle in ('com.tencent.xinWeChat', 'com.tencent.WeChat'):
            roots.append(home_path / 'Library' / 'Containers' / bundle / 'Data' / 'Documents' / 'app_data')
        roots.append(home_path / 'Library' / 'Application Support' / 'com.tencent.xinWeChat')
    else:
        roots.append(home_path / 'Tencent' / 'xwechat')
        roots.append(home_path / '.local' / 'share' / 'Tencent' / 'xwechat')

    seen: set[pathlib.Path] = set()
    unique: list[pathlib.Path] = []
    for root in roots:
        if root not in seen:
            seen.add(root)
            unique.append(root)
    return unique


def kvcomm_dirs(
    home: pathlib.Path | str | None = None,
    appdata: pathlib.Path | str | None = None,
    platform_name: str | None = None,
    only_existing: bool = False,
) -> list[pathlib.Path]:
    """候选 `kvcomm` 目录：**先给真实存在的**，再补字面候选（便于报错时说明找过哪）。

    存在的判定用 `is_dir()`，不靠平台名——用户在非常规安装上把数据搬走时，
    "按平台猜"会错过真实位置，而"扫一层子目录找 kvcomm"能自己发现。
    """
    found: list[pathlib.Path] = []
    literal: list[pathlib.Path] = []
    for root in app_data_roots(home=home, appdata=appdata, platform_name=platform_name):
        try:
            children = sorted(p for p in root.iterdir() if p.is_dir())
        except OSError:
            children = []
        for child in children:
            candidate = child / 'kvcomm'
            if candidate.is_dir() and candidate not in found:
                found.append(candidate)
        for name in SHARD_NAMES:
            candidate = root / name / 'kvcomm'
            if candidate not in literal:
                literal.append(candidate)

    ordered = found + [p for p in literal if p not in found]
    if only_existing:
        return [p for p in ordered if p.is_dir()]
    return ordered


def first_kvcomm_dir(
    home: pathlib.Path | str | None = None,
    appdata: pathlib.Path | str | None = None,
    platform_name: str | None = None,
) -> pathlib.Path | None:
    """第一个**真实存在**的 kvcomm 目录；一个都没有时返回 None（不要拿字面路径去 listdir）。"""
    existing = kvcomm_dirs(home=home, appdata=appdata, platform_name=platform_name, only_existing=True)
    return existing[0] if existing else None
