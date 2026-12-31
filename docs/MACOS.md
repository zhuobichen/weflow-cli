# macOS 上怎么用 weflow-cli

> 最后更新：2026-12-05。
>
> **两段验证记录，别混着读**：
> - **贡献者真机**（Apple Silicon / macOS 27.2 / 微信 4.1.15）：走完了"捕获口令 → 派生
>   各库密钥"的全流程，10/10 库通过首页 HMAC 校验。
> - **本项目维护者的虚拟机**（Intel x86_64 / Ventura 13.7.8 / 微信 4.2.1）：目录发现、
>   账号扫描、版本探测、依赖安装、图片解密、面板、日报阅读器逐项跑过。
>   **2026-12-05 深夜补上最后一环：`dbkey --scan-macos` 拿到 20/21 个库的密钥，
>   `sessions` 列出真实会话、`messages` 取到消息 —— macOS 的读库打通了。**
>   口令捕获那条路（`capture-passphrase`）在这台机器上仍然不通，但已不再需要它。

## 一眼结论

| 能力 | macOS 状态 | 证据 |
| --- | --- | --- |
| 环境检查 `check` / `check --report` | ✅ | 真机实跑，报告里会按平台给建议 |
| 目录发现 / 账号扫描 `init` 前两步 | ✅ | 真机认出容器里的 `xwechat_files` 与 1 个账号 |
| 版本探测 | ✅ | 从 `WeChat.app/Contents/Info.plist` 读，真机 4.2.1 |
| Python 依赖 `setup` | ✅ | 真机 9 包 + `sqlcipher3` 全装上，`import sqlcipher3` 通过 |
| 读本地库（文本/会话） | ✅ **已打通** | `dbkey --scan-macos --save` 取到 20/21 个库的密钥后，`sessions --json` 返回真实会话（群名/摘要/时间戳），`messages` 取到消息 |
| 图片解密 `media-export` | ✅ | 真机解出 6 张，产物是带 JFIF/EXIF 的 JPEG |
| 面板 `panel` | ✅ | 真机用系统浏览器打开，页面 HTTP 200 |
| 打包加密（`export --zip --password`） | ✅ | 真机实跑：明文 ZIP 2 条、带密码 AES-256（`encrypted: true, WZ_AES-256`），且不用密码读不出来（stdlib 读报 `RuntimeError`） |
| 日报阅读器 `daily-server` | ✅ | 真机起/查/停都正常，`--open` 能打开页面 |
| MCP / 守护进程 | ✅ | MCP stdio 握手、`assistant start/stop` 均正常 |
| **自动捕获口令** `capture-passphrase` | ⚠ 需临时关 SIP | 真机停在 attach 那一步，提示准确 |
| `dbkey --scan-macos`（读进程内存取密钥） | ✅ **已打通** | 同上：Ventura + 微信 4.2.1，一次扫描命中 104 处、认领 20 个库 |
| `dbkey`（Windows 那两条实现） | ❌ 不适用 | 依赖 `tasklist`/`powershell.exe`；macOS 用 `--scan-macos` |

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

> ⚠️ **必须用 detached 方式启动**：如果 QEMU 是从 agent 的 shell 里起的子进程，agent 那边
> 一结束（会话关闭、工具调用被中断），整棵进程树会被一起杀掉——2026-12-05 就因此
> 反复"虚拟机自己关了"。用 `host_exec(detach: true)` 或 Windows 的
> `Start-Process -WindowStyle Hidden` 起，它才活得比 agent 长。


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

## ✅ 读库打通：`dbkey --scan-macos`（2026-12-05 收尾，测试环境写在最后）

一条命令：

```bash
sudo -v                              # 先缓存 sudo（扫描要读别的进程内存）
weflow-cli dbkey --scan-macos --save # 找到密钥 → 写 dbKeyMap（+ ntKey/ntSalt）
weflow-cli sessions                  # 验证：能列出会话才算真的读到
```

真机输出（Ventura + 微信 4.2.1）：

```
✓ 拿到 20 个库的密钥（共 21 个库）
  已写入 dbKeyMap；接着跑 `weflow-cli sessions`

$ weflow-cli sessions --json
"username": "<群 id>",
"summary": "<发送者>:<消息摘要>",
"lastTimestamp": <时间戳>,
"displayName": "<群名称>"
```

### 为什么必须换思路（这条值得记下来）

4.1.8 之后微信把库密钥**不以明文常驻内存**：明文只在"用"的一瞬间存在，常驻的是
`x'<64hex key><32hex salt>'` 与一个 **32 字节周期掩码**逐字节异或后的结果。所以
"扫明文串"`x'…'`、"扫裸 32 字节密钥"这类公开做法在 4.2.x 上必然 0 命中——本项目把五种
方案都试了一遍才确认这一点（见本文后面的实测记录）。

突破口是**掩码本身可以被反推**：

```
blob 明文 = "x'" + 64 hex(key) + 32 hex(salt) + "'"
而 salt 就是库文件第一页的前 16 字节 —— 本地可读
⇒ mask[i] 全部 32 个字节 = blob[66..97] XOR salt_hex
⇒ 再用三条一字节等式（首字节 'x'、次字节 "'"、末字节 "'"）做超便宜预筛，
   通过者整段校验成 x'[0-9a-f]{96}'，就得到 key
```

一次扫描 54 MB 命中 104 处、覆盖 20 个库；判据仍是我们那套**库首页 HMAC-SHA512**。

### 测试环境（引用结论时请连环境一起写）

| 项 | 值 |
| --- | --- |
| 主机 | QEMU 虚拟机（reims-Go），Intel **x86_64h**，macOS **13.7.8 (22H730)** |
| 微信 | **4.2.1**（`WeChat.app`，数据在 `~/Library/Containers/com.tencent.xinWeChat/...`） |
| 库 | 21 个 `.db`，覆盖 `message_*` / `contact` / `session` / `sns` / `favorite` 等 |
| 权限 | 已关 SIP（改 OpenCore `config.plist`）+ `DevToolsSecurity -enable`；扫描用 `sudo` |
| 工具链 | Xcode Command Line Tools（`cc`）、Python 3.9 + `sqlcipher3`、Node 24 |
| 结果 | 20/21 个库拿到密钥；`sessions` / `messages` 读到真实数据 |

### 已知边界

- 需要 **sudo**（`task_for_pid`）；微信带 Hardened Runtime 的机器上，要么关 SIP、
  要么 `sudo codesign --force --deep --sign - /Applications/WeChat.app` 重签。
- 1 个库没覆盖：那是客户端在扫描那一刻没打开过的库；重开一次微信再扫即可。
- 只在 **4.2.1 + Ventura(x86_64)** 上验证过；其它版本/架构请以 `verify_raw_key` 的
  首页 HMAC 结果为准（验不过就不写配置）。

## 在 QEMU 虚拟机里**关掉 SIP** 的做法（2026-12-05 实测成功）

SIP 开着时 `capture-passphrase` 挂不上微信（Hardened Runtime 拒绝读取进程内存）。
这台 VM 没有可交互的 OpenCore 菜单，`Cmd+R` / `Esc` / `bless` 都进不了恢复模式，
但**改 OpenCore 的 config.plist** 可以等效于 `csrutil disable`：

```bash
# 1) 停掉虚拟机（先正常关机；不行再结束 qemu 进程）
# 2) 备份
cp opencore.qcow2 opencore.qcow2.bak
cp OVMF_VARS.fd   OVMF_VARS.fd.bak

# 3) qcow2 → raw，直接在 raw 里改一个 base64 值（字节数不变，不用挂载 FAT）
qemu-img convert -O raw opencore.qcow2 oc.raw
#    在 oc.raw 里找 "csr-active-config</key>"，紧跟的 <data> 里是
#    AAAAAA==  （= 00 00 00 00，SIP 全开）→ 改成 dwAAAA==  （= 77 00 00 00，= csrutil disable）
#    这一步用脚本做：定位 key 后 200 字节内的 AAAAAA== 并替换
qemu-img convert -O qcow2 oc.raw opencore.qcow2

# 4) 开机
```

为什么不是改 `OVMF_VARS.fd`：我先把那里的 `csr-active-config`（当时已存在，
值 4 字节 0）改成 `77 00 00 00`，结果开机后 macOS 里仍是
`csr-active-config %00%00%00%00` —— OpenCore 在启动时按自己的 config.plist
**覆盖**了这个变量。所以必须改 bootloader 的配置，而不是 UEFI 变量存储。

生效判据（guest 里）：

```
$ csrutil status
System Integrity Protection status: unknown (Custom Configuration).
	Debugging Restrictions: disabled      ← 这一项是关键
	NVRAM Protections: disabled
$ pgrep -fl lldb        # capture 期间能看到 lldb -p <微信 pid>
```

⚠️ 这是"unsupported configuration"，只适合一次性取证用的隔离虚拟机；
**不要**在你日常用的 Mac 上这么做。用完把 `opencore.qcow2` 从 `.bak` 还原即可恢复 SIP。

## 4.2.1 的密钥到底在哪：内存里根本没有（2026-12-05 收尾）

用修正后的判据（WCDB 魔数 `10 00 02 02 50 40 20 20`）把能扫的都扫了，全部 0 命中：

| 扫描对象 | 数据量 | 结果 |
| --- | --- | --- |
| 主进程 WeChat 可写 region | 1.55 GB × 8 线程 | 0 |
| **全部 14 个微信进程**可写 region | 各 1.5–1.8 GB | 0 |
| 主进程**全部 region**（含只读/mmap） | 7.05 GB | 0 |
| 内存里的 64-hex ASCII 串（当口令试） | 812 个唯一候选，PBKDF2 256000 × 2 种形态 | 0 |

同时用 `lsof` 确认 **general.db 确实是打开状态**（`WeChat 3120 … 140r … general.db`，2.3 MB），
所以不是"库没开所以密钥不在内存"。

⇒ **4.2.1 在 macOS 上不把口令/密钥以明文常驻进程内存**（4.1.x 时代是常驻的，公开工具都是那套）。
剩下的唯一路径是静态逆向 WCDB 的取 key 路径（或 hook 它自己的解密函数，找到符号才行），
这已经不是"跑个脚本"的量级。

## 重要：微信 WCDB 库的首页魔数（判据修正，2026-12-05 深夜）

之前用"解密后是否 `SQLite format 3 `"当判据，**是错的**。拿 Windows 侧已知口令
（同样能读 150 个会话）对 4 个库做自检，首页解密后前 16 字节是：

```
biz_message_0.db  10 00 02 02 50 40 20 20 | 35 e5 a6 2f 00 01 2b af
media_0.db        10 00 02 02 50 40 20 20 | 1a d2 37 58 00 00 1b ca
media_1.db        10 00 02 02 50 40 20 20 | ff ef a8 95 00 00 07 b1
message_0.db      10 00 02 02 50 40 20 20 | 1d bf af 49 00 00 42 c4
```

**前 8 字节是固定魔数 `10 00 02 02 50 40 20 20`**，后面才是每库不同的内容。
（同一次自检里 SQLCipher 的页尾 HMAC 也通过，说明密钥没错，只是容器头不是 SQLite 的。）

这条修正把扫描判据从"HMAC（~10µs/候选）"降到"一次 AES 块解密 + 比 8 字节（~0.5µs）"，
快了约 30 倍——`scripts/macos_scan_key_wcdb.c` 用的就是这个判据。

实测：主进程可写内存 1.55 GB、8 线程扫完、**0 命中**（该 key 不在主进程可写区），
所以还在扫辅助进程。

## 内存扫描也否了：4.2.1 里没有 `x'<96hex>'` 这种明文密钥串（2026-12-05 深夜续）

公开实现（AIAny / wechat-dump 一系）在 4.x 上的做法是**扫进程内存**找
`x'<64 hex key><32 hex salt>'` 这种明文密钥串。我按这个判据写了
`scripts/macos_scan_keys.c`（Mach VM API + `task_for_pid`，SIP 已关所以能读），
对微信 4 个进程各扫了 53–56 GB：

```
pid 4343: regions=2374 bytes=56294897972
pid 4351: regions=3661 bytes=56963470080
pid 4371: regions=976  bytes=53299270400
hits=0
```

**0 命中**。⇒ 4.2.1 既不调 PBKDF2、也不经过 CommonCrypto 的 `CCCrypt*`、
内存里也没有那种明文密钥串。四条公开路径（PBKDF2 断点 / CCCrypt 钩子 /
`sqlite3_key` 钩子 / 明文串扫描）在这一版上**全部失效**。

剩下没试的只有一条：**二进制形态的 32 字节候选 + AES 首页校验**（C 实现里
每个候选做一次 AES-256-CBC 解密，看首个块是不是 `SQLite format 3 `；按 16 字节对齐
约 7.5 亿候选，C 里 20 分钟量级）。这一步是纯算法活，不再依赖符号/时机。

## 4.2.1 上的进一步证据：**登录时根本不调 PBKDF2**（2026-12-05 深夜）

把窗口拉到 900 秒、微信处于**真正退登**状态、点「登录」并由手机确认之后：

```
 微信 4.2.1  pids=[3120, 3528]
 请在微信里**退出登录 → 重新登录**（口令只在登录时派生一次），等待最多 900 秒…
 3581 lldb -p 3120 -b …/capture.lldb     ← 断点已解析（Breakpoint 1: libcommonCrypto.dylib`CCKeyDerivationPBKDF）
 3584 lldb -p 3528 -b …/capture.lldb
（登录完成、数据目录 97M，断点 hit count 仍是 0，候选为空）
```

同时核对了 WeChat 自带的所有 framework/dylib：

```bash
for f in /Applications/WeChat.app/Contents/Frameworks/*.dylib /Applications/WeChat.app/Contents/MacOS/WeChat; do
  nm -gU "$f" | grep -E "sqlite3_key|CCKeyDerivationPBKDF|CCCrypt"      # 全部 0 命中
done
```

⇒ 微信自己**不导出**这些符号，加密只经由系统库；而系统库上的三个入口
（`CCKeyDerivationPBKDF` / `CCCrypt` / `CCCryptorCreate`，外加 `libsqlite3.dylib` 的
`sqlite3_key`）在 4.2.1 的登录与日常使用中**都不被调用**。

**判断**：4.2.1 很可能把口令/每库密钥**缓存进了 `kvcomm`**（用设备绑定的密钥加密），
登录时直接解密复用，所以公开工具（针对 4.1.x，那时确实每次登录都派生）在这里失效。
下一步要么逆向 `kvcomm` 的存储格式，要么对进程内存做"32 字节候选 × 首页 HMAC 校验"的
定向扫描（社区在 4.1.13 上试过全量扫描失败，但 4.2.1 的缓存形态可能不同）。

## 这台 VM 里的实测极限：lldb 挂上了，但断点不触发（2026-12-05 收尾记录）

关掉 SIP + 开 `DevToolsSecurity` 之后，`capture-passphrase` 确实能起 `lldb -p <pid>` 并
持续挂着（不再是"attach 被拒"）。但**断点一直没命中**：

```
 微信 4.2.1  pids=[474, 655]
 请在微信里**退出登录 → 重新登录**（口令只在登录时派生一次），等待最多 3600 秒…
=== lldb ===
773 lldb -p 474 -b -s …/capture.lldb
774 lldb -p 655 -b -s …/capture.lldb
（等满窗口，`config` 里 favPassphrase / ntKey 仍是 0）
```

试过的触发方式，全都没有命中 `CCKeyDerivationPBKDF`：

| 触发 | 结果 |
| --- | --- |
| 微信里点开几个会话、翻消息 | 无命中（说明打开/读取库不走这次 PBKDF2） |
| 退出微信再重开（会话被记住，直接"正在进入"） | 无命中——**口令没被重新派生**，说明它就地复用了 `kvcomm` 里已有的密钥材料 |
| 真正退出登录 → 点「登录」→ 手机确认 | 登录成功，但仍然无命中（`cap5`/`capF` 两轮都是） |

也就是说：**这套 VM + 微信 4.2.1 组合上，抓口令这条路目前走不通**，不是权限问题
（权限已经打开了），而是断点位置/派生时机对不上。贡献者在 macOS 27.2 + 微信 4.1.15 上
是 10/10 库通过的，所以这更像是**4.2.1 版本变化**或**该 build 的 CommonCrypto 调用路径不同**。

结论：macOS 上「读本地库」这一步，当前只能靠**在有 SIP 可控的真机上**做，
或用贡献者验证过的版本组合。这台 VM 保留为"其它功能（图片导出、面板、日报）的真机环境"。

## 这台虚拟机里进不了恢复模式（试过的失败办法，别重复试）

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
python3 -m pip install -r requirements-lock-macos.txt   # 推荐：与 setup 共用的平台锁文件（sqlcipher3==0.6.5 + cryptography==41.0.7）
```

或按原来的手工方式：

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
