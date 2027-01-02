# weflow-cli 技术架构

> 本文描述当前代码的边界和数据流。维护时先以 `bin/weflow-cli.ts`、`src/` 和 `scripts/` 为准，再更新本文。

## 定位

weflow-cli 是一个本地优先的命令行工具、MCP Server（**stdio 与回环 HTTP 两种传输**）和一个常驻的**本机助手面板**，面向用户本人有权访问的微信本地数据，提供查询、导出、公众号阅读、知识整理、概念图谱和可选 AI 助手能力。

## 分层结构

```text
MCP 客户端 / 终端用户 / 本机面板（悬浮球，只读客户端）
        |            |                     |
        v            v                     v  两条入口连的是同一个大脑
CLI 入口 bin/weflow-cli.ts     mcp-server/index.ts     助手守护进程
        |            |         127.0.0.1:8766（token + 一次性配对码）
        +------------+                     |
                     v                     |
业务服务层  src/services/  <---------------+
  chat / contact / export / evidence / favorites / sns
  daily / vault / weread / assistant / config / privacy
  assistantTools.ts ==== **助手与 MCP 共用同一张工具表**
                     |
          +----------+---------------------------+
          |                                      |
          v                                      v
Node 原生层 src/core/                    Python 工作流 scripts/
  路径发现、配置、数据库适配、消息通道        NT 数据、日报、知识卡、概念页、图谱页
                     |
                     v
本地数据与明确选择的外部服务
  微信本地数据库、缓存、日报输出、Vault、概念图谱页面
  公众号网页、微信读书、用户配置的 AI 端点、官方 Bot 通道
```
```text
回环端口（都只绑 127.0.0.1）：
  8765  日报阅读器      无 token
  8766  面板 / 助手     每个请求都要 token（含 GET /api/status）
  8790  MCP HTTP        强制 Bearer，含 DNS-rebinding 防护
```

## 代码边界

| 目录 | 职责 |
| --- | --- |
| `bin/` | Commander 命令定义与交互式菜单（187 处 `.command(`，含子命令）。共享层在 `cliHelpers.ts` / `cliShared.ts`（参数校验 + 调 Python 的统一入口）；命令按域拆到 `commands/<域>.ts`（57 个域文件：`export`、`messages`、`sessions`、`daily`、`daily_server`、`fav`、`sns`、`cache`、`insights`、`sync`、`skill`、`scene`、`check`、`panel`、`assistant`、`knowledge`、`notes` 等），各自导出 `registerXxxCommands(program)`；入口 `weflow-cli.ts` 只做实例初始化、按原顺序注册、全局 `--json`/格式归一化与解析兜底；跨域 helper 在 `cliRuntime.ts`，交互菜单在 `cliMenu.ts`（WP4，D-281，入口 218 行）。 |
| `src/core/` | 数据目录发现、数据库连接、密钥配置适配、客户端底层集成，以及本地 HTTP 服务共享治理基线（`localHttp.ts`：Host/Origin 判定、回环监听与端口占用报错、统一 JSON 头、SIGINT/SIGTERM 优雅关闭，D-274）。 WCDB 原生访问按层拆为 `wcdbBinding.ts`（字段/DLL 加载/InitProtection/连接）→ `wcdbQuery.ts`（会话/消息/统计/查询）→ `wcdbMedia.ts`（联系人/媒体流/头像/硬链接/游标）→ `wcdbCompat.ts`（云端/SNS/触发器/消息修改），`wcdbCore.ts` 仅导出继承类（WP4）。 |
| `src/services/` | 聊天、导出、证据包、日报、助手、白名单和隐私策略。助手与 MCP **共用**的工具面按职责分文件：`assistantToolDefs.ts`（43 个工具的声明表）、`assistantTools.ts`（`executeTool` 实现与可用性判断）、`assistantToolText.ts` / `assistantToolWiki.ts` / `assistantToolSkills.ts` / `assistantToolStats.ts` / `assistantToolBoundary.ts`（文本抓取、知识库概念、技能三组实现 + 统计概览与联系人口径 + 覆盖/边界回执与日报来源缺口）。 助手服务按层拆为 `assistantContext.ts`（上下文/记忆/提示词/配额）→ `assistantLoop.ts`（ReAct 循环/工具调度/路由）→ `assistantService.ts`（通道生命周期/单轮处理，re-export 公共类型）（WP4）。 |
| `src/panel/` | 本机面板的入口：回环 HTTP 服务（`127.0.0.1:8766`，每进程一个随机 token，写 `~/.weflow-cli/assistant_endpoint.json`）、Electron/Edge 启动决策、CLI 侧客户端。 |
| `scripts/` | 130 个 Python 工作流（约 2.8 万行）：NT 数据读取与解密、知识卡（文章 / 聊天 / 收藏 / 自写笔记）、概念页编译与体检、日报与报告、搜索与 RAG、图谱页面、判断层与评测。 公共件拆到 `scripts/common/`（`formatting.py` / `paths.py` / `io_atomic.py`），`_utils.py` 保留 re-export 兼容层（WP4）；4 个重型脚本实现已迁入领域子包 `scripts/{daily,search,export}/`（`generate_html` / `biz_daily` / `semantic_search` / `export_chat_html`），原路径保留薄转发壳（`runpy` 执行实现、`import` 走 `sys.modules` 别名），`nt_decrypt.py` 因 vendored 拷贝集 ≤10 文件仍留顶层（D-285，layout-v5）。`scripts/bench-startup.py` 是同机启动耗时基准（`--baseline` 可与旧 checkout 交替配对；WP4 验收 / D-284，不进 CI 门槛）。 |
| `mcp-server/` | 用**两种传输**暴露受控工具：stdio（默认）与 Streamable HTTP（`--http`，回环 `127.0.0.1:8790`，强制 Bearer token，含 DNS-rebinding 防护）。两种传输的工具表相同。 |
| `test/` | Node 和 Python 回归测试（408 个文件：232 TS / 176 Python），优先使用合成数据。 |
| `resources/` | 随主包发布的只读资源：Electron 面板应用与吉祥物素材、`wx_key` 原生 DLL、`js/graph3d`（2D/3D 图谱页面用的库，版本与许可记在同目录 `NOTICE.txt`）。WCDB 原生库已移到可选平台包 `packages/wcdb-win32-x64/`（见 layout-v3）。 |

## 主要数据流

### 聊天查询与导出

```text
用户指定的数据根目录
  -> 分片数据库发现与配置验证
  -> 聊天/联系人查询
  -> 导出 JSON、TXT、Markdown、HTML 或 Excel
  -> HTML 按稳定消息身份匹配媒体，无法确认时保留占位符
```

4.x 数据可能包含多个 `message_*.db` 分片，以及联系人、朋友圈、收藏和媒体资源库。跨分片查询时不能把本地消息 ID 当作全局唯一值；媒体关联优先使用稳定的服务端消息身份，并结合内容指纹和资源记录。这个策略用于避免把别的消息图片串到当前聊天中。

### 公众号日报与阅读器

```text
本地公众号推送数据
  -> 按来源筛选
  -> 抓取用户选择的文章正文（需要联网）
  -> AI 摘要/分类（可关闭）
  -> output/biz-daily/YYYY-MM-DD/
  -> 127.0.0.1:8765 本地阅读器
```

来源类别优先于文章主题分类：已配置类别的公众号保留其类别，并跳过该文章的自动主题分类；未配置类别时才使用文章分类逻辑。`daily --no-ai` 或持久化配置 `dailyAiEnabled=false` 时不调用 AI，但仍可抓取、生成 HTML 和更新本地索引。

未指定日期运行 `daily` 时，会先检查昨天是否缺少 `README.md`、`.articles.json` 或 `index.html`；昨天不完整则先补齐，成功后再生成今天。显式 `--date` 和 `--dry-run` 是单日期操作。

#### 日报排期与增量邮件

```text
output/biz-daily/<日期>/.articles.json
  -> 13:00 午报处理今天
  -> 23:30 夜报处理今天尚未发送的内容
  -> 登录补跑处理昨天（包括 23:30 后到达的文章）
  -> 每次 SMTP 成功后原子更新 .mail-sent.json（仅 SHA-256 内容指纹）
```

增量状态按日期保存，仅记录规范化文章 URL 的指纹。13:00 午报、23:30 夜报和登录补跑共享该状态，发送失败和 `--dry-run` 不推进状态；增量 dry-run 会读取状态以预览实际差量。缺失或损坏状态按完整内容发送，避免静默漏报。紧凑主题的展示上限之外的文章不记为已发送，因此可以在后续运行补齐。

## 知识库与报告

```text
日报 / 收藏 / 微信读书笔记 / 聊天卡 / 你自己的笔记
  -> output/*-notes（卡片，四条来源各自产出，形状相同）
  -> Vault：**只有显式加 --with-vault / --with-wiki 才写**
       Sources/ 原始素材 + 001_Daily + 002_Literature 阅读笔记
  -> 两个概念页目录，**两条线各自的命名空间**（同名可以各有一张页；图谱主键是 `线:名字`）：
       Wiki/Concepts（文章线）、Chat/Concepts（聊天线）
  -> 本地搜索或可选 AI RAG
  -> 概念图谱页面：wiki graph（自包含 2D/3D HTML，坐标缓存 output/.graph3d-cache/）
  -> review、report、annual-report、todos 等报告
```

**默认不写 Obsidian 库**：Obsidian 自己的关系图谱是活的，库文件一变它就重建，所以"内容一更新图谱就重建"其实是库被重写了。于是 `daily` 只有拿到 `--with-vault`（拷贝当天内容）或 `--with-wiki`（再编概念页）时才动 Vault，由用户自己说什么时候重建。

Vault promotion 默认不调用 AI；只有显式使用 `--with-ai` 并提供凭据时才生成 AI 内容。

### 助手与 MCP

```text
MCP（stdio 或回环 HTTP） / 本机面板 / 官方 Bot 通道
  -> 白名单与隐私策略
  -> 受控工具调用（助手与 MCP 共用 assistantTools.ts 那张表）
  -> 本地数据查询 / 可选云端模型
  -> 脱敏后的回复或工具结果
```

MCP 客户端本身是可信调用方，配置前必须审查其权限和工作目录。**MCP 的工具面由助手的工具表派生**（40 个助手工具减去 `MCP_EXCLUDED` 的 8 个：`save_memory`、`look_at_image`、`set_todo_status`，以及提权/出网类的 `escalate`、`read_file`、`read_document`、`web_search`、`answer_directly`；另加 4 个手写 `wechat.*` 工具，服务面共 36），所以它**不是纯只读**：写入类调用要显式 `confirm`，读取类里有几个会出网（抓正文、公开文章搜索、语义检索、起草）。**发送消息、发布文章、改配置这三件事在两侧都没有工具**——`weflow-cli capabilities --json` 的 `safety.mcpDefaultReadOnly` 是这条边界的机器可读版本。助手默认拒绝所有来信；`send` 仅用于已建立的官方 Bot 通道会话，不等于操控个人微信账号，也不能向普通个人联系人或群聊发消息。

### 插件与外部工具

```text
~/.weflow-cli/plugins.json（注册表：id / enabled / trusted）
  -> MCP 服务启动时读取已启用的插件
  -> 每个插件拉起一个**独立子进程**（白名单环境，不继承 process.env）
  -> 子进程提供的工具以 plugin.<id>.<tool> 并入工具表
  -> 调用前判确认门：未 trusted 的插件必须带 confirm，confirm 不转发
  -> 失败 / 握手超时只让该插件自己的工具消失
```

插件有两种：`mcp-server`（提供工具，工具以 `plugin.<id>.<tool>` 并入 MCP 工具表）与 `knowledge-source`
（采集材料，写卡片）：

```text
plugin run <id>
  -> 宿主建好 out_dir，把作业 JSON 从 stdin 交给插件子进程
  -> 插件只往 out_dir 写 .md 卡片
  -> scripts/plugin_card_lint.py 用 compile_wiki 自己的解析函数读一遍
  -> 报告"消费端读出 N 张"与被跳过的原因
```

卡片是给 `compile_wiki.scan_articles` 读的，不是给人读的：正文里没有 `[[wikilink]]` 的卡片会被**静默跳过**，
所以校验交给消费端本身，不在 TypeScript 里再写一份规则。`plugin run` **不**接着建概念页——那仍是一条线一条线
单独跑的命令。

插件是**普通进程**，不需要依赖本仓库的代码；宿主只按协议（工具）或 stdin 作业（采集）说话。这里没有进程内加载器：
插件拿不到数据库路径、配置或文件系统句柄，能拿到什么完全由宿主交给它（D-137、D-138）。清单里的 `permissions`
只用于展示，不是沙箱——插件仍以用户身份作为普通进程运行。

### 本机面板与助手守护进程

```text
weflow-cli assistant start
  -> 分离进程 weflow-cli assistant run --yes
       -> AssistantService.start()
            -> 可选：微信 Bot 通道长轮询（没有 token 就退化成纯本地）
            -> startPanelServer()  绑 127.0.0.1:8766，随机 token
                 写 ~/.weflow-cli/assistant_endpoint.json
weflow-cli panel
  -> 读 endpoint 文件（没起守护进程就先起）
  -> 起 Electron（resources/panel/，**不带任何参数，凭证不进 argv**）
     或 Edge/Chrome --app + 一次性配对码换 HttpOnly cookie
  -> 窗口里的 renderer.js 走同一个端口；窗口本身**只读不写**
```

面板与微信内问的是**同一个大脑**：同一份记忆、同一条每日配额。所以它是客户端而不是第二个后端——两个入口不会各写一份记忆。配对码只用来换 cookie，token 由服务端生成、写在只有本机用户可读的 endpoint 文件里。

## 支持与限制

- 当前重点验证 Windows 微信 4.x（已实测 4.2.1.11）；Linux 可使用相应 NT 数据路径；macOS 有 `dbkey --scan-macos` 取密钥路径（4.2.1 真机实测 20/21 个库），`capture-passphrase` 在该 build 断点不触发，详见 docs/MACOS.md 与 PROJECT_STATE 的 macOS 节。
- 数据库格式、微信版本、官方通道和账号策略可能变化；本地运行不保证兼容性、账号安全或法律结果。
- 图片和表情导出会尽力使用本地缓存、媒体资源记录和消息提供的 URL。没有可靠身份或原始资源时不会猜测其他图片，而是显示占位信息。
- 三个本地 HTTP 入口都只绑回环地址，默认不是局域网服务：阅读器 8765（无 token）、面板 8766（每请求 token）、MCP HTTP 8790（Bearer）。要从别的机器连，走 SSH 隧道或自己的反向代理。
- 云端 AI、文章抓取、微信读书和发布草稿都可能产生网络请求；本地推理可避免对应的正文出网，但仍应审查客户端和模型配置。

## 维护规则

功能、平台、限制或验证状态变化时更新 `docs/PROJECT_STATE.md`；影响安全、数据流或兼容性的取舍写入 `docs/DECISIONS.md`；用户可见变化才写入 `CHANGELOG.md`。
