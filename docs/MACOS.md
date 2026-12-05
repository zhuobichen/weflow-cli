# macOS 上怎么用 weflow-cli

> 最后更新：2026-11-19。
> **状态说明**：已在真机跑通完整流程（macOS 27.2 / Apple M4 / 微信 4.1.15，
> 10/10 库通过首页 HMAC 校验，由贡献者在自己的机器上验证）。此前实现有两处必炸的
> bug（lldb 里 import gdb、轮询把调试器崩溃当超时），现已重写为纯 lldb 原生断点命令，
> 见 `scripts/macos_capture.py` 头注释。

## macOS 版微信能导出聊天记录吗？

**理论上可以，但需要你先提供那串共享口令。** 步骤和 Linux 一样：

```bash
weflow-cli capture-passphrase   # 尝试自动捕获（见下方前提）
weflow-cli init                 # 派生各库密钥
weflow-cli sessions             # 验证：能列出会话才算真的读到
```

如果自动捕获走不通，用口令自助这条路：

```bash
weflow-cli fav set-key --passphrase <64位hex>
weflow-cli init
```

## 为什么 macOS 的自动捕获可能失败

macOS 微信 4.x 与 Linux 是同一套机制：内存里没有明文密钥，只有 PBKDF2 派生后的结果。
所以**扫内存基本扫不到**（公开实践试过 hex 扫描、salt 匹配、HMAC 暴力，全部失败）。

我们的做法是断在派生函数上：

```
CCKeyDerivationPBKDF(password, passwordLen, ...)
```

它是 CommonCrypto 的**公开符号**，lldb 按名字下断点即可，不需要找版本偏移。

但 attach 到别人的进程需要权限，macOS 的 **SIP / Hardened Runtime** 会挡住普通用户。
同类工具（chatlog）的做法是：**捕获前临时关闭 SIP，捕获后恢复**。本工具不替你改系统安全设置，
被挡住时会明确报出原因。

前提：

```bash
xcode-select --install     # 提供 lldb
# 以及：允许 attach（通常意味着临时关闭 SIP）
```

## macOS 需要 root 吗？

不需要 root。需要的是"能 attach 到微信进程"的权限，这在 macOS 上受 SIP 控制，
和 Linux 的 sudo 不是一回事。

## 库在哪、产物在哪

微信的库：

```
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/
~/Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/
```

我们的产物（与平台无关）：

```
~/.weflow-cli/output/biz-daily/<日期>/     日报
~/.weflow-cli/output/wechat-vault/         Vault
~/.weflow-cli/output/chat-notes/           会话卡片
```

## 已验证到哪一步

2026-12-05 在**真机**上跑过一轮（macOS Ventura 13.7.8 + 微信 4.2.1，全新装、全新登录）：

```
✅ CLI 本身：装 Node 24 + npm install 后 capabilities / check / assistant status 正常
✅ 数据目录发现：认得上面两种 Containers 布局，init 自动找到 xwechat_files
✅ 账号扫描：找到 xwechat_files/wxid_xxx_4c8e 并从登录目录确认 wxid
✅ 微信版本：从 /Applications/WeChat.app/Contents/Info.plist 读（真机 4.2.1），不再报"未知"
✅ kvcomm 定位：app_data/{net,ilink}/kvcomm（真机只有这两个，没有 net_1）
⚠️ 数据库密钥：本平台没有自动提取，只能 capture-passphrase（lldb + 临时关 SIP）或从 Windows 复制
   —— 真机跑过这条命令：能认出微信 4.2.1 与进程 pid，并在 attach 被拒时准确说出"要在恢复模式临时
   csrutil disable"（本工具不改系统安全设置）。所以它缺的不是代码，是你愿意关一次 SIP + 重登微信
✅ assistant 守护进程：status / start / stop 全通（pid 起来、能停掉）
✅ MCP stdio：`node mcp-entry.mjs` 正常回 initialize 响应（serverInfo name=weflow-mcp）
✅ `setup --dry-run`：清单里没有 Windows 专用包（`pymem` 已按平台省略），并提前提示
   macOS 要先 `brew install sqlcipher` 才能装 sqlcipher3
✅ 不碰本地库的路径：daily --rss-feed … --no-ai 能跑完整条管线（真机上只差"当天没有文章"）
❌ V2 图片解密：.dat 格式仍是标准 V2（头/尺寸逐字节吻合），但密钥推导在 4.2.1 上没标定
   （真机试了 15 个 UIN 候选 × 4 种 wxid 形式 × 3 种公式，都解不出图片魔数）
```

也就是说：**目录、账号、版本这三件事现在 macOS 上是通的**；能不能读库取决于你有没有密钥；
图片解密这条路 macOS 4.2.1 还没打通（`media-export` 会直接把这句话打出来，不会假装数据坏了）。

## Python 依赖（macOS 的两个坑）

macOS 自带 Python 3.9.6，pip 也旧，直接 `pip install` 会撞两次：

```bash
# 1) sqlcipher3 在 macOS 没有预编译轮子 → 先装 C 库再编
brew install sqlcipher
# 2) cryptography 最新版只有 sdist，会去编 Rust 然后失败 → 用 venv + 41.0.7（有 abi3 轮子）
python3 -m venv ~/.weflow-venv
~/.weflow-venv/bin/pip install sqlcipher3 html2text zstandard "cryptography==41.0.7"
```

装完用 `~/.weflow-venv/bin/python` 跑，或先 `source ~/.weflow-venv/bin/activate`。
`weflow-cli check` 会按你的平台给对应的命令，不用记。

**Intel Mac 上还要多一步（2026-12-05 在一台 x86_64 Ventura 虚拟机上实测）**：

- Homebrew 的官方安装脚本直接拒绝，原话是
  `Homebrew on macOS is only supported on Apple Silicon processors!`；
- GitHub 的 brew tarball 落在已废弃的 `master` 分支（`brew --version` 会要求 `brew update`），
  而 `git clone` 在这台机器的网络上会 `RPC failed ... Connection reset by peer`；
- `sqlcipher3` / `sqlcipher3-binary` 在该平台上都**没有**预编译轮子。

也就是说 Intel Mac（至少 Ventura + Python 3.9 这个组合）要自己编 libsqlcipher，再用它编
`sqlcipher3`。Apple Silicon 上 `brew install sqlcipher` 这条路是通的（其他维护者报告）。
这类机器上更省事的做法是先跑不碰本地库的功能（`daily --rss-feed`、`check`、MCP）。

如果你愿意帮忙验证，跑一次：

```bash
weflow-cli check --report
```

把输出贴到 issue 里（已脱敏）就能推进这件事。

## 相关文档

- [Linux 版问答](./LINUX.md) / [English](./LINUX.en.md)
- [操作与排障](../OPERATIONS.md)
- [安全边界](../SECURITY.md)
