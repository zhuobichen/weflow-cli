<div align="center">

  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.svg">
      <img src="./docs/assets/hero.svg" width="620" alt="weflow-cli">
    </picture>
  </p>

  <p><b>简体中文</b> · <a href="./README.en.md">English</a></p>

  <p>
    <a href="https://www.npmjs.com/package/weflow-cli"><img src="https://img.shields.io/npm/v/weflow-cli?style=flat-square" alt="npm"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22.13%2B-339933?style=flat-square" alt="Node.js"></a>
    <a href="#平台与验证状态"><img src="https://img.shields.io/badge/WeChat-4.x%20tested-07C160?style=flat-square&logo=wechat&logoColor=white" alt="WeChat"></a>
    <a href="./SECURITY.md"><img src="https://img.shields.io/badge/local--first-zero%20telemetry-8A2BE2?style=flat-square" alt="local-first"></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-f4b400?style=flat-square" alt="License"></a>
  </p>

</div>


**把微信变成你的本地第二大脑。** 聊天记录、公众号、收藏、知识库四件事，全部在本机完成——不登录你的账号，也不上传聊天内容。

**[30 秒看懂](#30-秒看懂)** · **[三分钟上手](#三分钟上手)** · **[能力一览](#能力一览)** · **[文档](#文档)** · **[更新记录](./CHANGELOG.md)** · **[反馈问题](https://github.com/zhuobichen/weflow-cli/issues)** · **[与同类怎么选](#与同类工具怎么选)**

## 把这段发给 Agent（两步接入）

把下面这段发给能在本机运行命令的 Agent（Claude Code / Codex / Cursor 等）：

```text
请按 https://github.com/zhuobichen/weflow-cli 安装并验证 weflow-cli：
npm i -g weflow-cli
weflow-cli setup
weflow-cli check --json
weflow-cli mcp-config
先只读验证：用 mcp-config 的配置连上 MCP，问我「我有几个会话」。
不要读无关聊天内容，不要采集或导出密钥，也不要把 wxid / 路径写进公开内容。
```

Agent Skill 入口：[skills/weflow-cli/SKILL.md](./skills/weflow-cli/SKILL.md)；给 LLM 的速查索引：[docs/llms.txt](./docs/llms.txt)；MCP Registry 清单：[server.json](./server.json)。

---

## 30 秒看懂

微信只让你在客户端里翻。weflow-cli 把这些数据交回你手里，并且**回答微信自己答不上来的问题**。

装好后，最常用的三件事：

```powershell
weflow-cli export "联系人A" html              # 把一段聊天导出成可分享的网页
weflow-cli search-messages -q "关键词" --since 30d   # 全库找一句话在哪说的
weflow-cli ask "上个月我答应过谁什么"          # 用自然语言问，每条结论挂原话
```

它不做图形界面，把力气花在**让聊天记录变成能被脚本和 AI 调用的数据**：43 个助手工具；MCP 接口共 47 个工具（35 个由助手工具派生 + 12 个手写），接进 Claude Code 等 AI 编辑器。

## 效果一览

**一次问答，结论挂得住原话**（`ask` 的判定与组句都在本机，只有问题本身出网选路由）：

```text
$ weflow-cli ask "上个月我答应过谁什么"

答应过 2 件事，都还没做：
  1. 给「联系人A」发那份报表
     原话 · 2026-11-08 你说：「周五前把报表发你」
  2. 帮「示例群」问场地
     原话 · 2026-11-15 你说：「我去问问场地的事」

看不清的会直说「看不清」，没实现的路由直接说没实现，不凑答案。
```

**微信收藏检索**（读本地 `favorite.db`，支持类型过滤与关键词搜索）：

```text
$ weflow-cli fav list -n 3

收藏列表 (共 1042 条, 显示 3 条):
[2026/8/21 19:42:42] [文章] "豆包型人格"爆火，可千万别学
    来源: 中国研究生
```

它只做一件事：**把已经查得到的东西，整理成你能核对的一段话**。数据怎么流动见 [架构](./ARCHITECTURE.md)。

## 三分钟上手

> 也可以运行仓库里的 `scripts/install.sh`（macOS/Linux）或 `scripts/install.ps1`（Windows）：检查 Node ≥22.13 / Python ≥3.10，从官方 npm 源安装并运行 `setup` / `check`（支持 `--dry-run` 只看要执行的命令）。

需要 Node.js 22.13+、Python 3.10+，以及一台已登录微信的电脑。

```powershell
npm install -g weflow-cli
weflow-cli setup        # 建自管 venv 并装 Python 依赖
weflow-cli init         # 关掉微信后运行，按提示重新登录
weflow-cli check        # 体检：依赖、目录、能读几个库
```

`check` 能列出会话就说明真的读到了。想先看一眼再动手：

```powershell
weflow-cli check --report     # 脱敏结论，可直接贴给别人看
weflow-cli sessions
```

安装细节与常见拦截（PowerShell 执行策略、数据目录不在默认位置、Linux 多一步登录授权）见 **[操作与排障手册](./OPERATIONS.md)**；跨电脑部署见 **[部署指南](./docs/SETUP.md)**。

### 三步：先明确就绪，再做最小读取，最后核对回执

**第 1 步 · 明确就绪状态**（`check --json` 只做体检，不读聊天正文；`success` 只表示体检跑完，是否就绪看 `configuration.initialized`、`dependencies` 与 `nextSteps`）：

```powershell
weflow-cli check --json
```

**第 2 步 · 经授权的最小读取**（只读你点名的会话、只取 5 条；不导出、不改任何东西）：

```powershell
weflow-cli messages "联系人A" -n 5 --json
```

**第 3 步 · 核对回执**：`--json` 的外层回执带 `meta`。`meta.coverage` 只有 `complete` 才能当「全部读到了」；`unverified` / `partial` 表示有分片没打开或没读完——已读消息照常返回，但不能据此说「没有更多」。

完整回执（3 个分片都打开、都读完）：

```json
{
  "success": true,
  "talker": "联系人A",
  "messages": [{ "createTime": 1700000000, "content": "…" }],
  "meta": {
    "coverage": "complete",
    "shards": { "scanned": 3, "opened": 3, "failed": 0 },
    "warnings": [],
    "pagination": { "limit": 5, "offset": 0, "returned": 1, "mayHaveMore": false }
  }
}
```

缺片回执（1 个分片打不开；可读的部分仍然返回）：

```json
{
  "success": true,
  "talker": "联系人A",
  "messages": [{ "createTime": 1700000000, "content": "…" }],
  "meta": {
    "coverage": "unverified",
    "shards": { "scanned": 3, "opened": 2, "failed": 1 },
    "warnings": ["SHARD_UNREADABLE"],
    "next": "weflow-cli check --deep --json",
    "pagination": { "limit": 5, "offset": 0, "returned": 1, "mayHaveMore": false }
  }
}
```

`meta.warnings` 是类别码：`SHARD_UNREADABLE`（有分片打不开 → `unverified`）、`SHARD_READ_FAILED`（已打开但中途读失败 → `partial`）、`READ_FAILED`（读取中途失败 → `partial`）、`RANGE_TRUNCATED_EARLY`（时间窗提前截断 → `partial`）、`SHARD_COLUMNS_MISSING`（行读回来了但少字段，仅警告）、`SHARD_REPORT_UNAVAILABLE`（后端无分片报告 → `unverified`）；不含分片名、路径或聊天内容。`meta.next` 给出下一步。普通导出（JSON / JSONL / HTML 等）带同一份 `meta`；`--incremental` / `--resume` 的 JSONL 导出遇到未确认的覆盖会在写盘前拒绝：`success: false`、`code: "EXPORT_COVERAGE_INCOMPLETE"`（读失败是 `READ_FAILED`），不写目标文件也不推进检查点，恢复后重跑即可。旧版写出的检查点可能已越过缺口：保留旧文件，在**新目录**按原时间范围重新导出，不要直接对旧文件追加历史。同步的待补历史见 [docs/SYNC_CONTRACT.md](./docs/SYNC_CONTRACT.md)。

**问答与日报也守同一条边界**：`weflow-cli ask` 的每个结论挂原话，并区分「没找到证据」与「没做」——分片读不全（`unverified`/`partial`）时只可引用已读事实、不能断言不存在或未完成；完整范围内没有交付证据只说明「该范围没找到」，不排除线下完成；另一事项的「已发」不算本承诺的交付证据，重名会话分别标注会话 ID、不合并。日报的「来源状态」把**失败**与**未更新**分开计数并保留成功来源；`search_messages` 的覆盖说明把**索引覆盖率**与**分片覆盖率**分开（索引 100% 不替失败分片背书）；`search_chats` 字面检索也明确不是全库/全分片覆盖；`get_messages` 零结果在覆盖未确认时不会说「确实没有」。取证路径与评测口径见 [docs/ASK_EVIDENCE_MAP.md](./docs/ASK_EVIDENCE_MAP.md)。

## 能力一览

按你想做的事分组，挑自己的目的跳读：

**导出与检索**

| 你想做的事 | 命令 |
| --- | --- |
| 导出聊天记录（HTML / Markdown / JSON / JSONL / TXT / Excel / CSV） | `weflow-cli export "联系人" html`（大导出用 `jsonl` + `--incremental`/`--resume`） |
| 查某人某段时间说了什么 | `weflow-cli messages "联系人" -n 20` |
| 找一句话在哪说的（可限时间/群聊） | `weflow-cli search-messages -q "关键词" --since 30d` |
| 补全搜索（本地 FTS5 索引：纯媒体/文件） | `weflow-cli index build` · `index status` · `index clear`（按分片增量；索引在 `~/.weflow-cli/search-index.db`，0600） |
| 本地 daemon（加速连续读图） | `weflow-cli daemon start` · `daemon status` · `daemon stop`（常驻 Python 进程复用模块/媒体索引缓存；MCP 启动默认后台预热；`WEFLOW_DAEMON=0` 关闭） |
| 年度报告（模板 + 结构化统计） | `weflow-cli annual-report 2026 --report-format html --template rich`（单文件章节叙事版式：封面/年度肖像/节奏/搭档/回复/表达/阅读/更多/分享；默认模板为 `rich`，六套插画版式切换（可用 `--template rich-ink` 从「浮生小记」开始）、隐私开关、故事/海报；旧主题仍支持 `classic\|minimal\|dark` 与 `warm-editorial` 等 9 套 CSS 主题（显式指定）；可加 `--since/--until/--chat/--tz`、`--stats-json`、`--hide-names`、`--no-word-cloud`、`--no-ad-filter`；默认显示姓名、自动本地词云（可选 Rust 加速：构建 `rust/weflow-core`，否则 Python 回退）、自动跳过广告群（`excluded_chats` 列明）、SNS 读本机缓存时间线；`--json` 输出收发/逐日/回复分布/完整性等统计、纯本地不调用 AI；详见 [docs/ANNUAL_REPORT.md](docs/ANNUAL_REPORT.md)） |
| 取钥 provider 插件层（默认关闭） | `weflow-cli key-provider status` · `key-provider resolve --yes`（`keyProviders` 配置本地命令；密钥加密写入配置、不回显） |
| 微信收藏导出（markdown / json / **csv**） | `weflow-cli fav export csv -o fav.csv` |
| 微信收藏检索 | `weflow-cli fav list -t article -k 关键词` |
| 联系人导出（csv/md/json；**不导出 wxid**） | `weflow-cli contacts --export csv --out ./output` |
| 文件分享汇总（最多的后缀、谁在发；聊天记录卡片单列） | `weflow-cli extras files` · `--days 90 --json` |
| 小程序分享汇总（谁在发、哪些最多；占位文案不当作名字） | `weflow-cli extras mini` · `--days 90 --json` |
| 转账与红包汇总（收了多少、给了谁；红包金额不在消息体里，单列） | `weflow-cli extras money` · `--days 90 --json` |
| 朋友圈归档导出（index.html / posts.json / posts.csv / posts.md；`--media` 把图片视频**落盘**） | `weflow-cli sns export -o output/sns --media` |
| 本地朋友圈动态 / 评论点赞 / 图片视频落地 | `weflow-cli sns timeline --with-comments` · `sns comments` · `sns media --tid <id> --out <目录>` |

**关系洞察**（只读本地库，不联网、不调模型）

| 你想做的事 | 命令 |
| --- | --- |
| 谁在等我回话 | `weflow-cli awaiting --dry-run` |
| 我答应过谁什么，后来做了没有 | `weflow-cli promises --days 180` |
| 和谁的关系在变淡 | `weflow-cli bonds` |
| 那几年的今天我们在聊什么 | `weflow-cli today --years 1,3,5` |
| 我和他共同在哪些群、谁能引荐 | `weflow-cli network --with "联系人A"` · `--intro "联系人A"` |
| 某个号的观点怎么变的 | `weflow-cli timeline --source "某号"` |

**专题空间**（把聊天 / 公众号 / 收藏 / 待办按「一件正在推进的事」汇集；本地运行，只存关联与证据引用）

| 你想做的事 | 命令 |
| --- | --- |
| 建一个专题（比赛 / 论文 / 求职） | `weflow-cli topic create "数学建模竞赛" --keywords 数学建模,校赛 --talkers 队友A,建模群` |
| 汇集一次（增量，看过的和 dismiss 过的不会再收） | `weflow-cli topic scan` · `topic scan "数学建模竞赛"` |
| 看这件事进行到哪了 | `weflow-cli topic show "数学建模竞赛"` |
| 只看自上次查看以来的新增 | `weflow-cli topic show "数学建模竞赛" --new` |
| 把归错类的移出去（以后不再收） | `weflow-cli topic dismiss "数学建模竞赛" 3`（序号或 key） |
| 暂停 / 恢复 / 归档 / 删除 | `weflow-cli topic status "数学建模竞赛" paused` · `active` · `archived` · `topic delete "数学建模竞赛" --yes` |

**公众号与知识库**

| 你想做的事 | 命令 |
| --- | --- |
| 公众号日报 + AI 摘要分类（可邮件推送） | `weflow-cli daily --date YYYY-MM-DD` |
| 本地日报阅读器 | `weflow-cli daily-server` |
| 知识库语义检索 / RAG 问答 | `weflow-cli search "问题"` · `weflow-cli chat "问题"` |
| 概念图谱（3D / 2D，双击即开） | `weflow-cli wiki graph --open` · `--flat` |

**给 AI 用**

| 你想做的事 | 命令 |
| --- | --- |
| 用自然语言问，每条结论挂原话 | `weflow-cli ask "上个月我答应过谁什么"` |
| 在终端里跟助手对话（记忆与微信共享，同桶时） | `weflow-cli agent "…"` · `agent --json --trace` |
| 接进 Claude Code 等 MCP 客户端 | `weflow-cli mcp-config` |

`ask` 是这些命令的问答外壳：路由 → 取证据 → 判定 → 组句 → 校验。**判不了就写「看不清」**，没实现的路由直接说没实现，不凑答案。默认档位只有你的问题会出网（用于选路由），判定与组句都在本机；`--profile offline` 连问题也不出去。

**接 MCP（Claude Code / Cursor / Claude Desktop 通用）**

`weflow-cli mcp-config` 输出的就是可直接粘贴的配置（也可以 `--output .mcp.json --yes` 写入文件）：

```json
{
  "mcpServers": {
    "weflow": {
      "command": "npx",
      "args": ["-y", "weflow-mcp"]
    }
  }
}
```

**验证**：重启客户端后问一句「我有几个会话」——应返回本机真实的会话数（工具列表里能看到 `wechat.list_sessions` 等）。完整工具清单与权限边界见 [docs/MCP.md](./docs/MCP.md)。`npx -y weflow-mcp` 与 `npx -y weflow-cli mcp` 等价；别把 command 写成 `npx -y weflow-cli`（无参数启动的是交互菜单，不是 MCP 服务）。

> 严格客户端（要求工具名只含字母、数字、下划线，如 Gemini / Antigravity）：配置里加 `"env": { "WEFLOW_MCP_TOOL_SEP": "_" }`，同一批工具会暴露成 `wechat_list_sessions` 这样的下划线形式（默认仍是 `wechat.list_sessions`）。
>
> 也可以用启动参数 `--tool-prefix <前缀> --tool-sep <.|_>`；服务还提供 Resources（`weflow://daily/latest`、`weflow://daily/YYYY-MM-DD`、`weflow://vault/overview`）、Prompts（`daily_brief` / `chat_brief` / `concept_lesson` / `who_owes_reply`）与工具 annotations（只读/联网提示），详见 [docs/MCP.md](./docs/MCP.md)。

> **脚本/Agent 输出**：任何命令都可以加 `--format json`（等价于给该命令加 `--json`，例如 `weflow-cli sessions --format json`），也可以设环境变量 `WEFLOW_OUTPUT_FORMAT=json`；`--format text` 覆盖回人类文本。默认仍是人类可读文本（不改变既有脚本行为）；`yaml` 暂未支持。

> **为什么用 Jev 做路由**：助手用一个只做判断、不生成文本的决策模型（Jev）决定"该不该查本机数据、查哪一种"，而不是让生成模型顺手猜。实测 17 问 **0 次路由到错误工具**、单次判断约 1.3s、任何不确定都安全回退（回退与不开时逐字节一致）。数字与边界见 [docs/AGENT.md「为什么用 Jev 做路由」](./docs/AGENT.md)。

## 与同类工具怎么选

| | weflow-cli | [Moect](https://github.com/mofan6/Moect) | [WeFlow](https://weflow.top) |
| --- | --- | --- | --- |
| 形态 | 命令行 + MCP | 桌面 GUI | 桌面 GUI |
| 聊天记录导出 | ✅ HTML/MD/JSON/TXT/Excel/**CSV** | ✅ 七种格式 | ✅ 多种格式 |
| 转账/红包 · 小程序 · 文件汇总 | ✅ `extras money/mini/files` | ❌ | ❌ |
| 公众号日报（抓取＋AI 摘要＋邮件） | ✅ | ❌ | ❌ |
| 个人知识库 / 语义检索 / 概念图谱 | ✅ | ❌ | ❌ |
| MCP / 给 AI 编辑器的工具接口 | ✅ 47 个工具 | ❌ | ❌ |
| 自然语言问答（结果挂证据） | ✅ | ❌ | ❌ |
| Windows | ✅ | ✅ | ✅ |
| Linux | ✅ 已验证 | ❌ | ⚠️ 官方包仅 Windows；有社区构建 |
| macOS | ✅ 已验证 | ❌ | ⚠️ 官方包仅 Windows；站点称多平台 |
| 图形界面 | ❌ | ✅ | ✅ |
| 许可证 | MIT | GPL-3.0 | 未标注 |

> 平台一栏按对方 README / 安装包核对（2026-12-13），**以官方为准**：Moect 确证仅 **Windows x64**（安装包仅 `.exe`/`.zip`）。WeFlow 情况复杂——对比表链接的官方仓库（hicccc77/WeFlow）安装包仅 Windows x64，但 weflow.top 站点宣称多平台、社区分支有 macOS/Linux 构建，故不下硬结论。**weflow-cli 是三平台都官方实测可用的一方**（见下「平台与验证状态」）。

**一条线分清**：想要**双击就能用的图形界面**，选 Moect / WeFlow；想让聊天记录**变成能被脚本和 AI 调用的数据**，选 weflow-cli。我们不做 GUI，把力气花在了导出格式的可用性、公众号日报、知识库和 MCP 工具接口上。

> 注：本项目的名字是 **weflow-cli**，与上表的 WeFlow 是不同的项目，无隶属关系。

## 谁在用（Used by）

weflow-cli 的 CLI / JSON 输出被别的项目当作**微信数据层**来集成——不是"被文章提了一句"，是别人把产品建在它上面。以下均为代码级核实（2026-12 普查）：

| 项目 | 对接方式 |
| --- | --- |
| [WeChatAgent](https://github.com/sourcepro5/WeChatAgent)（2.3k+ ★） | 把 weflow-cli 作为**内置组件**打包（`components/weflow-cli/`） |
| [she-love-me · 她不一样](https://github.com/863401402/she-love-me)（1k+ ★） | 微信聊天恋爱分析 Agent Skill，`scripts/convert_weflow_cli.py` **调 weflow-cli 导出**，并以其为 Windows 首选导出入口 |
| [wechat-bridge](https://github.com/zakir300408/wechat-bridge) | **npm 依赖**钉死 `weflow-cli` 版本，MCP 链接 + 网关 |

> 这类集成的价值高于评测：评测是意见，集成是依赖。如果你的项目也在用 weflow-cli，欢迎提 issue 让我们加进来。

## 平台与验证状态

| 平台 | 已验证的微信版本 | 验证到哪一步 |
| --- | --- | --- |
| Windows 10/11 x64 | **4.1.15.56**（4.2.1.11 亦实测取密钥＋读库） | 读库、导出、日报、收藏、朋友圈、MCP 全部实跑 |
| Linux（Ubuntu 24.04） | **4.1.13.26**、**4.1.13.29** | `capture-passphrase` → 4.1.13.26 实测 21 个库中 20 个通过、4.1.13.29 实测 20/20 通过；会话/消息/日报实跑在 4.1.13.26 上，4.1.13.29 上另实测了会话/消息 |
| macOS（Ventura 13.7.8） | **4.2.1** | 数据目录/账号/版本探测、V2 图片解密、**读库**（`dbkey --scan-macos --save` 拿到 20/21 个库的密钥，`sessions`/`messages` 读到真实数据）都已实跑 |

**没有验证过的**：其他 Linux 发行版（Debian/Fedora/Arch 未实测）、Windows ARM。这些环境不保证可用——先跑 `weflow-cli check`，它会报出卡在哪一步。

macOS 详见 [docs/MACOS.md](./docs/MACOS.md)，Linux 详见 [docs/LINUX.md](./docs/LINUX.md) 与 [English](./docs/LINUX.en.md)。

## 边界与隐私

- **本地优先**：默认在本机处理数据，不内置遥测。只有你显式启用的功能会联网——公众号抓取、微信读书同步、你配置的云端 AI、可选的 Bot 通道。**数据库本身从不作为整体上传。**
- **只读打开**：数据库一律只读，不会在微信的库旁留下文件。读库、查询、导出、日报都不需要管理员权限；只有 Linux 上「捕获口令」那一步会请求一次 `sudo`，可用 `--no-sudo` 禁掉。
- **读取侧可见性**：可选 `readVisibility: off|blacklist|whitelist`（默认 `off`）；开启后 MCP/只读查询按现有 `whitelist`/`blacklist` 的规范 wxid 在源头过滤会话（黑名单优先；`whitelist` 模式空白名单隐藏全部）。发送权限语义不变。详见 `docs/DECISIONS.md` D-250。
- **发送与 Bot 会话**：只有 CLI 的 `send` / `draft --pick --send` 能发；MCP/助手工具没有发送工具。发送走 `login-wechat` 的 ClawBot/iLink 通道，目标须在白名单且不在黑名单（空白名单 = 全部拒绝）；Bot 会话用 iLink 会话 ID（`xxx@im.wechat`），需对方先发消息取得 `context_token`（24 小时窗口、每 token 约 10 条限制）。详见 D-008/D-251。
- **合法使用**：仅限**你自己拥有并登录的微信账号**、在你自己控制的设备上、处理你本人拥有或明确获授权访问的数据。未经他人明确同意，不得用它监控配偶、员工或任何第三方，也不得部署到他人设备或远程静默运行。请同时留意微信服务条款、账号风控与当地法律——第三方工具可能触发账号限制。本项目不构成法律意见。

完整的安全边界（密钥加密、独立密钥缓存、可选明文缓存之间的差别）见 **[SECURITY.md](./SECURITY.md)**。

## 文档

完整导航（按"我想做 X → 看哪篇"组织，含全部 42 篇）见 **[docs/README.md](./docs/README.md)**。下面是最常用的入口。

**用户指南**（从这里开始）

| 想知道什么 | 去哪看 |
| --- | --- |
| 不知道从哪开始 / 常见问题 | [docs/FAQ.md](./docs/FAQ.md) |
| 全部命令清单 | [docs/COMMANDS.md](./docs/COMMANDS.md) |
| 安装、排障、日常操作 | [OPERATIONS.md](./OPERATIONS.md) |
| 跨电脑部署 | [docs/SETUP.md](./docs/SETUP.md) |
| 朋友圈归档与媒体 | [docs/SNS_GUIDE.md](./docs/SNS_GUIDE.md) |
| AI 助手（记忆、工具、面板、场景、技能） | [docs/AGENT.md](./docs/AGENT.md) |
| MCP 集成（47 个工具、权限边界） | [docs/MCP.md](./docs/MCP.md) |
| 本地 HTTP API（只读 + SSE，令牌/回环/白名单） | [docs/HTTP_API.md](./docs/HTTP_API.md) |
| 平台 × 微信版本 × 已验证能力 | [docs/COMPATIBILITY.md](./docs/COMPATIBILITY.md) |
| 给 Agent 的提示词示例（日报/查找/清理/年报/证据包） | [docs/prompts.md](./docs/prompts.md) |
| macOS / Linux 平台说明 | [docs/MACOS.md](./docs/MACOS.md) · [docs/LINUX.md](./docs/LINUX.md) |
| **在下游项目里接入**（契约 / 退出码 / 三种接法） | [docs/DOWNSTREAM.md](./docs/DOWNSTREAM.md) |
| 升级（跨版本会不会改坏我） | [docs/UPGRADING.md](./docs/UPGRADING.md) |

**深入 / 维护者参考**

| 想知道什么 | 去哪看 |
| --- | --- |
| 架构与模块边界 | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| 项目当前能力与限制 | [docs/PROJECT_STATE.md](./docs/PROJECT_STATE.md) |
| 设计取舍（为什么这么做） | [docs/DECISIONS.md](./docs/DECISIONS.md) |
| 安全与隐私 | [SECURITY.md](./SECURITY.md) |
| 怎么给它加功能 | [docs/EXTENDING.md](./docs/EXTENDING.md) |
| 测试与环境纪律 | [docs/TESTING.md](./docs/TESTING.md) |

AI 成本：日报只有「AI」「学术」两类会送模型生成摘要，其余只打标签；每期日报结尾会写明这一期花了多少（token 数与决策模型费用）。

## 从源码运行

```powershell
git clone https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
npm install
npm run build
npm run dev -- check
```

跑测试：`npm test`（TypeScript）与 `python -m pytest test/`（Python）。贡献前请读 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 致谢

感谢以下开源项目与社区的工作：[sqlcipher](https://github.com/sqlcipher/sqlcipher)、[pywxdump](https://github.com/xaoyaoo/PyWXDump)、[WeChatMsg](https://github.com/LC044/WeChatMsg)、[chatlog](https://github.com/sjzar/chatlog)，以及所有提交过 Issue 与 PR 的人。

> *今人不见古时月，今月曾经照古人*
>
> 夫天地者，万物之逆旅也；光阴者，百代之过客也。

## 许可证

[MIT](./LICENSE)。本项目与微信、腾讯及相关项目不存在官方隶属关系。
