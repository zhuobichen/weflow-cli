# 密钥、环境与初始化排障

> 由根目录 [OPERATIONS.md](../../OPERATIONS.md) 按场景分卷；本卷内容自原手册迁出（命令保持原样）。遇到问题先跑 `weflow-cli check --report`；总导航见 [OPERATIONS.md](../../OPERATIONS.md)。

## 拿不到密钥时的口令自助（Windows / macOS）

自动提取依赖客户端行为，微信换版本或 hook 失败时会取不到。这时如果你的环境里
**有那串共享口令**（64 位十六进制），可以直接用它初始化，不必等自动提取：

```bash
weflow-cli init --passphrase <64位hex>
# 或：先写进配置，再 init
weflow-cli fav set-key --passphrase <64位hex>
weflow-cli init
# 也可以走环境变量，避免留在 shell 历史里
WEFLOW_PASSPHRASE=<64位hex> weflow-cli init
```

`init --passphrase` 会跳过自动提取，直接按口令派生各库密钥并**逐库校验**；
校验不通过会明确报错，不会写入一份用不了的配置。

### 先分清是哪一步失败（错误文案对照）

取不到密钥时，报错文案直接对应下一步动作——先看是哪一句，别盲目重试：

| 报错 | 含义 | 下一步 |
| --- | --- | --- |
| `本地访问组件初始化失败` / `权限不足` | hook 没装上 | 用管理员终端重跑；仍失败则是版本兼容问题，按下面反馈 |
| `本地访问组件已就绪，但 N 秒内没等到数据库打开事件（轮询 M 次）` | hook 装上了，只是没触发 | 在微信里点开任一聊天或朋友圈；朋友圈页刷新也算一次 |
| `未找到微信进程` | 微信没运行或进程视图受限 | 先登录微信；受限终端里看不到进程时换管理员终端 |
| `超时 … 未捕获到 sns.db 的密钥` | 朋友圈那条单独失败 | 先在微信里打开朋友圈并停几秒，再重跑 `sns capture-key` |

第二行这句是 2026-11-22 加上的：以前它和第一行都只说"超时"，反馈里分不清是没装上还是没触发，
只能来回问。

Linux 上不用这一步：`weflow-cli capture-passphrase` 会自己拿到口令。

### 取不到密钥时先试内存扫描（`dbkey --scan`）

```bash
weflow-cli dbkey --scan            # 管理员终端；默认 120 秒预算
weflow-cli dbkey --scan --save     # 顺手写进配置：读库时优先用这 24 组
weflow-cli dbkey --scan --json     # 机器可读
```

它**不注入 DLL、也不需要数据库打开事件**：直接在微信进程内存里找被掩码的
`x'<密钥><盐>'` 字面量，逐个用数据库第一页的 HMAC-SHA512 校验（毫秒级），
只输出通过校验的那些。

本机实测（4.2.0.53，管理员终端）：

```
可解密 24/24 个库 ｜ 扫描 1011 MB ｜ 候选 31 个 ｜ 10.6 秒
```

**`--save` 做什么**：把这 24 组「盐 → 该库密钥」写进配置的 `dbKeyMap`（`lock:` 加密，
绑定本机）。之后读库时 `derive_database_key` **按该库自己的盐精确命中就直接用**，
不再依赖 passphrase；不命中仍走原来的 passphrase 派生——老配置行为一字不变。

等价性实测：24 个库里按盐命中的 key 与 passphrase 派生的**完全一致（24/24，0 不一致）**。

**全新机器怎么用**：`dbkey --scan --save` 会顺便在 `ntKey`/`ntSalt` 为空时，用
`message_0.db` 那一组补位（已有值不覆盖），因为 NT 读库分支要求这两个字段存在。
补位后**不需要 passphrase、也不需要 decryptKey** 就能读：

```
配置里只有 dbPath / dbKeyMap / 补位的 ntKey+ntSalt
  → weflow-cli sessions  →  148 条（实测）
```

各分片的真实密钥仍由 `dbKeyMap` 按盐提供，补位的 `ntKey` 只用于满足入口检查。

**什么时候用它**：报错是"本地访问组件已就绪，但没等到数据库打开事件"时。
4.x 的连接是常驻的，点开聊天不会再 open 一次——等事件这条路在"没重启过客户端"时永远等不到。
扫描不需要这个前提。

**边界**：它给出的是**每个库自己的 enc_key + 盐**（4.x 一个库一组），不是那串统一口令；
`--scan` 目前只做诊断与导出覆盖率，不会自动改写配置里的口令。

## 1. 环境

| 依赖 | 用途 | 检查 |
| --- | --- | --- |
| Node.js 24+（Node 24 LTS；26 前瞻；Node 22 上游 EOL 2027-04-30，已提前退出支持） | CLI、MCP、构建 | `node --version` |
| Python 3.11+（推荐 3.12；3.13 已测 Windows 原生依赖；3.10 不再支持） | NT 数据、日报、阅读器 | `python --version` |
| 平台锁文件（推荐） | 标准 4.x 工作流；`weflow-cli setup` / CI / Release 共用同一份 | Windows `python -m pip install -r requirements-lock-win.txt`；Linux / macOS 换对应文件 |
| `requirements.txt` | 依赖总表（未钉版本，人工安装参考） | `python -m pip install -r requirements.txt` |
| `requirements-3x.txt` | 旧版 3.x 数据，可选 | `python -m pip install -r requirements-3x.txt` |

先运行：

```powershell
weflow-cli check
```

源码开发使用：

```powershell
npm install
npm run build
npm run dev -- check
```

## 2. 初始化与已有配置

首次使用：

```powershell
weflow-cli init
```

初始化会发现常见数据位置、识别账号目录并验证本地数据库访问。默认优先复用已验证配置；配置有效时不会重复初始化。迁移、切换账号或访问失败时显式刷新：

```powershell
weflow-cli init --refresh
```

数据目录不在常见位置时，`init` 按**可信度**递减来找 —— **先问在跑的客户端**（它的命令行上带着
`--wechat-files-path`，是唯一"来自客户端自己"的来源，其余都是按目录名猜），找到了会写明是哪种来源；
找不到再按成本递增试：

```powershell
weflow-cli init --path "D:\WeChatData"     # 你直接告诉它
weflow-cli init --search-drives            # 跨盘按目录名找
weflow-cli init --full-scan                # 名字也没命中时按结构扫
```

（客户端没在跑就没有那条线索，`init` 照旧从常见位置开始 —— 不会因此失败。）

`--path` 可以指向微信数据根目录、账号目录或其 `db_storage` 目录。全盘结构搜索可能耗时较长，且会枚举更多本地目录，只有前两种方式找不到时再使用。

测试“密钥缺失但不破坏当前配置”的首次初始化流程：

```powershell
weflow-cli init --test-missing-keys
```

确认密钥确实需要重新获取时，才使用：

```powershell
weflow-cli config forget-keys --yes
weflow-cli init --refresh
```

### `init` 结尾怎么读（以及 `NT scan failed (exit 9009)`）

`init` 结尾只有两种，**别把第二种当成成功**：

- `初始化完成! (4.x 模式)` —— 这次真的拿到了可用的密钥（内存扫描匹配上，或从 passphrase 派生成功）。
- `初始化未完成：数据库密钥没有就绪` —— 扫描没匹配上、派生也没成，`sessions`/`messages` 会读不到数据。
  这时配置里的旧密钥**没有被验证过**，所以不能当作可用。

**Windows 上的 `9009`** 是"找不到命令"。在本项目里它几乎总是同一个原因：PATH 上没有**真正的** Python
（`init` 会依次探测几个候选，能跑且能 `import sqlcipher3` 才算数），最后兜底用了裸名 `python`，
而那个名字落在微软商店的占位程序上。按顺序做：

```powershell
python --version            # 要能打出版本号；报错或弹商店页面就是没装好
pip install sqlcipher3
weflow-cli config forget-keys --yes
weflow-cli init
```

扫描失败不等于数据有问题，也不等于密钥错了 —— 它只表示**这次没有验证过**密钥。不要因为看到 9009
就去删数据目录或反复退出登录。

### macOS：真机上踩过的这几条

每一条都是 2026-12-05 在真机（Intel / Ventura 13.7.8 / 微信 4.2.1）上**实际撞到**并处理过的，
现象照抄、处理照做即可。

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `check` 说"还没有初始化"/"没有任何密钥"，但微信明明登录着 | macOS 上**没有自动提取密钥的路径**（不像 Windows 能读进程内存） | 三选一：`capture-passphrase`（要临时关 SIP）、从 Windows 机器复制 `decryptKey` 后 `config set decryptKey <64位>`、或先只看外部源（`daily --rss-feed`） |
| `dbkey` 跑下去**没有任何输出也不退出** | 两条实现都依赖 Windows 的 `tasklist`/`powershell.exe`；以前没有平台门，于是卡在"子进程起不来 + 交互确认等 stdin" | 已修：直接说"这条命令在当前平台上不可用"并指向 `capture-passphrase`；`--dry-run` 仍可看预览 |
| `setup` 打印"已存在，跳过（--recreate 可重建）"，随后每一步都 `spawn …/venv/bin/python ENOENT` | venv 目录在、解释器不在（上一次安装被打断，或同时跑了两个 `setup`） | 已修：会明确报 `VENV_INCOMPLETE`。手动处理：`weflow-cli setup --recreate` |
| `pip install cryptography` 卡很久后报 `Failed to build installable wheels …`，最后"什么都没装上" | 最新版 `cryptography` 在 macOS/CPython 3.9 上没有轮子，会去编 Rust（CLT 里没有 Rust）；而 **pip 一旦有包失败就整批回滚** | 用 `weflow-cli setup`（它把 `cryptography` 钉到 `<42`，并把 `sqlcipher3` 单独一批装）；手工装见 `docs/MACOS.md` |
| `capture-passphrase` 报 attach 被拒 | 微信带 Hardened Runtime，SIP 挡着读取它的内存 | 恢复模式里 `csrutil disable` → 重启 → **退出微信再重新登录一次**（口令在登录时才算）→ 跑命令 → `csrutil enable` 恢复 |
| `panel` 打印"没找到 Electron，也没找到 Edge/Chrome"，只给一个地址 | 机器上没有任何 Chromium 系浏览器（macOS 上不看 `Program Files`） | 已修：会**用系统默认浏览器打开**；地址里是一次性口令，**60 秒内有效**，过期后打开是 401（不是 bug），重跑 `panel` 拿新的 |
| `daily-server --open` 打开的页面是"无法连接到服务器" | 以前"先开浏览器、再起服务"，浏览器拿到的端口还没监听 | 已修：先 spawn、有界轮询 `/api/status` 就绪后再打开（最多约 5 秒） |
| 在交互确认（`(y/N)`）上按 Ctrl+C，屏幕吐出一整段 `ExitPromptError … at @inquirer/core/…` 堆栈 | `inquirer` 把 Ctrl+C 变成 rejected promise，多数命令没接 | 已修：一句话「已取消，未做任何改动。」+ 退出码 130 |
| `check` 显示 `Python: … (/usr/bin/python3)`，但依赖装在别处 | 解释器选择会缓存到 `~/.weflow-cli/python-cmd.json`，venv 建好后仍指着旧的 | `rm ~/.weflow-cli/python-cmd.json`，再 `weflow-cli check`（会重新探测） |
| 找不到数据目录 | macOS 的微信数据在沙箱容器里，不在 `~/Documents` | 正常会自动发现 `~/Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files`；异常时用 `init --path <目录>` 指过去 |

> 标"已修"的几条都是本次维护在真机上修完并复验过的；`check --report` 会把当前判定与下一步
> 直接写在结论里，遇到问题先跑它。

### 重装 / 升级微信客户端（Windows）

**先说结论：升级前先备份 `db_storage`，升级后先用 `check` 确认版本再读数据。** 2026-11-16 在本机实测，升级流程本身比想象中容易失败，下面每一条都是当天踩出来的。

**① 安装器报 `Error writing temporary file` → `%TEMP%` 不可写**

现象是一个标题为 `NSIS Error` 的弹窗，正文只有一句 `Error writing temporary file. Make sure your temp folder is valid.`。安装器进程会立刻消失，看起来像"没反应"。

处理：把 `TEMP`/`TMP` 指到一个确实可写的目录（用户级即可）：

```powershell
[Environment]::SetEnvironmentVariable('TEMP','D:\wcinst\tmp','User')
[Environment]::SetEnvironmentVariable('TMP','D:\wcinst\tmp','User')
```

注意 `Start-Process -Environment` 只影响该进程，NSIS 内部还会去读用户/系统变量——所以要改**用户级**环境变量，或从已带正确环境变量的 shell 里启动。

**② 安装器报 `无法打开要写入的文件: "…\install.7z"`**

看到这条**不要选「忽略」**：忽略等于跳过主资源包，结果是安装不完整、微信起不来（与本文件上面那条"安装出错"是同一个结局）。选「中止」。

若确认目标目录权限正常（`Administrators` 有 `FullControl`、且外部写测试能通过），那问题在安装器自身，直接走 ③。

**③ 绕开安装器，直接解包（本机可用的方法）**

NSIS 安装包本质是一个 7z 自解压包，可以用 7-Zip 直接展开后拷到安装目录：

```powershell
# 需要 7-Zip（没有就下载单文件版 https://www.7-zip.org/a/7zr.exe）
& 'D:\wcinst\7z\7zr.exe' x WeChatWin_4.2.0.exe -oD:\wcinst\extract -y
# 解出的 Weixin.exe 与 4.2.0.xx 子目录一起复制到安装位置
Copy-Item 'D:\wcinst\extract\*' D:\WeiXin -Recurse -Force
Copy-Item 'D:\wcinst\extract\4.2.0.52\*' D:\WeiXin -Recurse -Force
(Get-Item 'D:\WeiXin\Weixin.exe').VersionInfo.FileVersion   # 核对版本
```

**④ 版本号怎么看：外壳 ≠ 内容**

官网那个 `WeChatWin_4.2.0.exe`，文件属性里的版本是 **`4.2.0.1000`**，但包内 `4.2.0.52\Weixin.dll`、解出来的 `Weixin.exe` 都是 **`4.2.0.52`**。**判断装到了哪个版本，看 `Weixin.exe` 的文件版本，不要看安装包。**

同理，`4.2.0` 之后那段是**构建号整数**，不是小数：`4.2.0.1000` 比 `4.2.0.52` 新，`4.2.0.13` 比 `4.2.0.52` 旧。

**⑤ 安装器会先卸载旧版**

实测：安装器在写入新文件之前就把旧版本移除了。中途失败会留下"程序没了、但数据目录还在"的状态。**数据目录（默认 `xwechat_files`）不受影响**，但要有心理准备，别在这个时候慌。

**⑥ 升级前备份、升级后验证**

```powershell
# 升级前：把 db_storage 整份复制到别处（本机实测 541 MB / 24 个库）
Copy-Item '<数据目录>\db_storage' 'D:\backup\wxdb-YYYYMMDD' -Recurse
# 升级后：先看版本判定，再读数据
weflow-cli check --report
weflow-cli sessions --json
```

有了升级前的备份，才对得起"升级后读不出来"这类问题的排查——能区分是**库被重建**、**只换了密钥**，还是**读法有问题**。没有备份时这三种情况的现象几乎一样。

**⑦ 实测基准：4.2.0.52 下读取正常**

2026-11-16 在本机从 4.2.0.13 换到 **4.2.0.52**（用 ③ 的方式安装，未重新 `init`），随后：

```text
weflow-cli sessions --json   → success=true，30 个会话
```

也就是说：**4.2.0.52 本身不会让读取失效**。遇到"升级后读不出来"，先别归因到版本，按这个顺序查：

1. 密钥是否还有效（升级可能重建库或换 salt）→ `check --report` 的密钥/判定段
2. 磁盘是否写满（曾导致客户端新建分片、随后全部会话读不出）
3. 数据目录是不是换了一个（新旧客户端目录不同）→ `check --report` 的目录对照
