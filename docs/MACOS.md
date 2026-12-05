# macOS 上怎么用 weflow-cli

> 最后更新：2026-12-05。
>
> **两段验证记录，别混着读**：
> - **贡献者真机**（Apple Silicon / macOS 27.2 / 微信 4.1.15）：走完了"捕获口令 → 派生
>   各库密钥"的全流程，10/10 库通过首页 HMAC 校验。
> - **本项目维护者的虚拟机**（Intel x86_64 / Ventura 13.7.8 / 微信 4.2.1）：目录发现、
>   账号扫描、版本探测、依赖安装、读库栈、图片解密、面板、日报阅读器逐项跑过（详见
>   「已验证到哪一步」）。**这台机器上没有走通"自动捕获口令"**，因为那需要临时关 SIP。

## 一眼结论

| 能力 | macOS 状态 | 证据 |
| --- | --- | --- |
| 环境检查 `check` / `check --report` | ✅ | 真机实跑，报告里会按平台给建议 |
| 目录发现 / 账号扫描 `init` 前两步 | ✅ | 真机认出容器里的 `xwechat_files` 与 1 个账号 |
| 版本探测 | ✅ | 从 `WeChat.app/Contents/Info.plist` 读，真机 4.2.1 |
| Python 依赖 `setup` | ✅ | 真机 9 包 + `sqlcipher3` 全装上，`import sqlcipher3` 通过 |
| 读本地库（文本/会话） | ✅ 有密钥即可 | 假口令也能走到首页 HMAC 校验，说明读库栈是通的 |
| 图片解密 `media-export` | ✅ | 真机解出 6 张，产物是带 JFIF/EXIF 的 JPEG |
| 面板 `panel` | ✅ | 真机用系统浏览器打开，页面 HTTP 200 |
| 打包加密（`export --zip --password`） | ✅ | 真机实跑：明文 ZIP 2 条、带密码 AES-256（`encrypted: true, WZ_AES-256`），且不用密码读不出来（stdlib 读报 `RuntimeError`） |
| 日报阅读器 `daily-server` | ✅ | 真机起/查/停都正常，`--open` 能打开页面 |
| MCP / 守护进程 | ✅ | MCP stdio 握手、`assistant start/stop` 均正常 |
| **自动捕获口令** `capture-passphrase` | ⚠ 需临时关 SIP | 真机停在 attach 那一步，提示准确 |
| `dbkey`（读进程内存） | ❌ 平台没有 | 两条实现都依赖 Windows 的 `tasklist`/`powershell.exe` |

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
✅ `setup`：清单里没有 Windows 专用包（`pymem` 已按平台省略）；macOS 上会把 `cryptography`
   钉到 `<42`（最新版没有 cp39 轮子、会去编 Rust 然后失败），并把 `sqlcipher3` 单独一批装
✅ `daily-server`：真机起得来、能查状态、HTTP 200、停掉后状态回到 false；
   `--open` 也验过（Safari 打开到阅读器页面）——顺带修了"先开浏览器再起服务"的顺序 bug
✅ 交互提示按 Ctrl+C：一句话「已取消，未做任何改动。」+ 退出码 130（以前是整段 Node 堆栈）
✅ `capabilities --json` 的 `platform` 段：`darwin / manualKey: true`，逐条列出
   `dbkey`（unavailable）、`dbkey --scan`（unavailable）、`media-export`（available）、
   进程内存扫描（unavailable）、`capture-passphrase` / `setup`（available）
✅ `init`：装好 venv 后走完 0–3 步（版本 → 数据目录 → 账号 → 按平台给密钥指引）；
   给假口令时会真的打开三个库做 HMAC 校验（报"文件头 HMAC 不匹配"）——说明读库栈本身通，
   只差真口令
✅ `dbkey` 现在会直接说"这条命令在当前平台上不可用"并指向 `capture-passphrase`
   （以前没有平台门，真机上它挂住不出声，看起来像 CLI 卡死）；`dbkey --dry-run` 仍可看预览
✅ `panel`：Electron 找 `Electron.app/Contents/MacOS/Electron`、浏览器找
   `/Applications/{Google Chrome,Microsoft Edge,...}.app/Contents/MacOS/*`；两者都没有时
   **直接用系统默认浏览器打开**（macOS 的 `open`）并提示"链接里是一次性口令，60 秒内有效"。
   真机实测：Safari 打开、页面渲染出"第二大脑 仅本机入口"（HTTP 200）。
✅ 不碰本地库的路径：daily --rss-feed … --no-ai 能跑完整条管线（真机上只差"当天没有文章"）
✅ `media-export`（V2 图片解密）：**通了**。`--dry-run` 一次就标定出 UIN 与 wxid，
   实跑 6 张全部解出，产物是带 JFIF/EXIF 的 JPEG（`xxd` 头 `ffd8 ffe0`）
```

也就是说：目录、账号、版本、图片解密这四件事在 macOS 上都是通的；**能不能读库只取决于你有没有密钥**。

> 曾经这里写着"V2 图片解密 macOS 4.2.1 还没打通"，那是**错的**：错在我用来试的独立探针——
> 它先 AES 解 16 字节再异或，而正确顺序是**先按 `xor_size` 异或整块、再 AES**。
> 仓库里的 `decrypt_v2` 一直是对的，脚本一次就成功了。

## 真机环境怎么重开（VM 崩溃/关机后）

这台 macOS 是 QEMU 里的虚拟机（数据目录在仓库外的 `_wf-macos`），崩溃后重开的步骤是固定的：

1. 先确认 `subst W:` 还在（数据目录挂在 `W:` 上）：
   ```powershell
   subst            # 没有就先建：subst W: "D:\...\_wf-macos"
   ```
2. 起虚拟机（后台跑，脚本自己打印 pid）：
   ```powershell
   python tmp_test/launch_qemu.py     # 监听 127.0.0.1:4455 的 QMP
   ```
3. 等 QMP 端口开（约 1 分钟）→ 再等约 2–3 分钟让 guest 到桌面。
   登录界面出现后：点密码框 → 输入密码 → 回车。
   账户与密码见本机笔记（不在仓库里）。
4. 登录后桌面上会恢复上次的 Safari / 终端 / 微信窗口；**微信登录状态是保留的**。

输入用 `tmp_test/qmp.py`（`shot` / `click x y` / `text` / `key` / `keys`）。
两条实测教训：**窗口可能是层叠的**，点之前先截图确认前台是终端；否则命令会被打给微信/浏览器。

## 已验证「不碰本地库」也能跑的命令

除了 `check` / `init` / `setup` / `panel` / `daily-server`，这些不含数据库读取的命令也在真机上跑过：

- `wiki --help` / `vault --help`：子命令表渲染正常
- `wiki lint`：空知识库时输出「概念页 0 张 … ✓ 没有需要修的问题」，退出码 0
- `capabilities --json`：`platform` 段按平台给出可用性（见 README 的 macOS 行）

## 这台虚拟机里**关不掉** SIP（2026-12-05 实测，别重复试）

想在 macOS 上真读库，就必须让 `capture-passphrase` attach 到微信——而它被 SIP/Hardened Runtime
挡着。这台 QEMU 虚拟机里把这件事**试到底了，结论是做不到**：

| 尝试 | 结果 |
| --- | --- |
| `Cmd+R` 按住开机（OpenCore 热键进恢复模式） | 无效：重启几次都直接进登录界面（该 OpenCore 配置没开 `PollAppleHotKeys`） |
| 开机狂按 `Esc` 想进 OpenCore 启动菜单 | 无效，同样直接进系统 |
| `diskutil mount disk1s3` + `bless --mount /Volumes/Recovery --setBoot --nextonly` | 失败：`Could not load /Volumes/Recovery/usr/standalone/i386/apfs.efi`——这个 VM 走 OpenCore 的 APFS 驱动，恢复分区里没有 Intel bless 需要的那份 `apfs.efi` |
| `csrutil status` | `enabled`；在系统里改不了（必须进恢复模式） |

所以：**这台 VM 上"读库"这一步无法自动完成**。三条可行路径（都需要人参与）：

1. **在能进恢复模式的机器上关 SIP**（真机最直接：重启按住 `Cmd+R` → 终端 → `csrutil disable` → 重启），
   然后 `weflow-cli capture-passphrase` + 在微信里退登重登一次；
2. **Windows 上已经抓到过密钥**的话，直接把那串 `decryptKey` 填进来 —— 但注意
   **口令是按安装/登录派生的，跨机器不通用**：本机实测把 Windows 侧的 64 位口令填进这台 Mac，
   派生结果是"文件头 HMAC 不匹配"，读不出库；
3. 放弃读库，只走不依赖本地库的路径（`daily --rss-feed`、`export --articles-json` 等）。

顺带记录一个**真机抓到的 bug**（已修）：文档与提示里长期写着
`weflow-cli capture-passphrase --write-config`，而 `--write-config` 是内部 python 脚本的参数，
CLI 从来没有这个选项——照文档敲会得到 `error: unknown option '--write-config'`。
现在提示统一成 `weflow-cli capture-passphrase`，CLI 也把旧拼写接住（兼容位、不改变行为）。

## Python 依赖


**依赖装法（2026-12-05 真机纠正过一次）**

最省事的是直接用自带的 `weflow-cli setup`：它建 `~/.weflow-cli/venv`、先把 venv 里的 pip
升到最新、再装 requirements，之后所有 Python 工作流优先用它。真机上跑完的结果：

```
✓ create-venv            ✓ upgrade-pip
✓ pip-install (9 个包)    ✓ pip-install-sqlcipher3
✓ verify-sqlcipher3 - import sqlcipher3 通过
✓ runtime-prefers-venv
```

`check` 复核：`sqlcipher3 / html2text / zstandard / cryptography` 全部 ✓。

手工装的话只有一处平台差异：**macOS 上 `cryptography` 要钉在 42 以下**。

```bash
python3 -m venv ~/.weflow-venv
~/.weflow-venv/bin/pip install sqlcipher3 html2text zstandard "cryptography<42"
```

（最新版 `cryptography` 没有 cp39 的 macOS 轮子，会去编 Rust——而 Command Line Tools 里没有
Rust，编译必失败。**而 pip 一旦有包失败就整批一个都不装**，于是表现为"什么都没装上"。）

> 早前这份文档写过"macOS 要先 `brew install sqlcipher`"——那是**错的**：真机上
> `pip install sqlcipher3` 能装上（0.6.5 自带 `_sqlite3.cpython-39-darwin.so`）。
> 当时"装不上"的真凶是同一批里的 `cryptography` 拖垮了整批安装。

如果你愿意帮忙验证，跑一次：

```bash
weflow-cli check --report
```

把输出贴到 issue 里（已脱敏）就能推进这件事。

## 相关文档

- [Linux 版问答](./LINUX.md) / [English](./LINUX.en.md)
- [操作与排障](../OPERATIONS.md)
- [安全边界](../SECURITY.md)
