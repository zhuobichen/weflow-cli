<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.png">
    <img src="./docs/assets/hero-light.png" width="600" alt="weflow-cli — 本地微信数据工具与 AI 接入平台">
  </picture>
  <h3>把微信里的数据，变成可检索、可阅读、可交给 AI 的本地资产。</h3>
  <p>聊天记录、收藏与朋友圈、公众号日报、知识库和年度报告，在自己的电脑上读、搜、导出；也能把这些只读能力接给 Agent。</p>
  <p><a href="#通用检索示例"><b>检索</b></a>　·　<a href="#快速安装">安装</a>　·　<a href="#完整功能导航">功能</a>　·　<a href="#ai-助手与-mcp">AI / MCP</a>　·　<a href="#年度报告">年度报告</a>　·　<a href="./docs/README.md">文档</a>　·　<a href="./README.en.md">English</a></p>
</div>

## 品牌与定位

**weflow-cli 是本地优先的微信数据工具与 AI 接入平台。** 它把散落在微信里的聊天记录、收藏、朋友圈、公众号文章和阅读痕迹，整理成可检索、可导出、可翻阅的内容；同一套只读能力通过命令行、HTTP API 与 MCP 交给自己的 Agent。默认不登录你的账号、不上传聊天内容、无内置遥测。

- **数据在自己的电脑上**：数据库一律只读打开；导出、日报、年报和索引都落在本地。可用 `readVisibility` 限制可见会话，默认关闭。
- **三种使用方式**：终端命令与 JSON、本地浏览器页面（日报阅读器、导出网页、交互年报）、MCP / 内置助手。
- **AI 是可选层**：`ask`、知识库问答、MCP 与助手按需接入自己的模型；不发工具调用外的地方就不出网，详见 [安全说明](./SECURITY.md)。
- 本项目与微信、腾讯无官方隶属关系；请只处理本人或明确获授权的数据。

### 与同类工具怎么选

| 使用方式 | weflow-cli | 适合谁 |
| --- | --- | --- |
| 浏览器阅读 | 日报、导出网页、年度报告 | 喜欢直接翻阅的人 |
| 命令行与 JSON | 可组合的查询和导出命令 | 需要定期归档或处理数据的人 |
| MCP 接入 | ✅ 47 个工具 | 希望用自己的 Agent 查询的人 |

偏好双击启动的桌面应用，可以看看 [WeFlow](https://github.com/hicccc77/WeFlow) 和 [Moect](https://github.com/mofan6/Moect)。本项目与它们相互独立。已有项目集成可参考 [WeChatAgent](https://github.com/sourcepro5/WeChatAgent)、[she-love-me](https://github.com/863401402/she-love-me) 和 [wechat-bridge](https://github.com/zakir300408/wechat-bridge)。

## 通用检索示例

装好之后，最常用的三个只读动作：

```bash
weflow-cli messages "联系人A" -n 5 --json
weflow-cli search-messages -q "在船上" --since 30d
weflow-cli ask "上个月我答应过谁什么"
```

- `messages` 读取指定会话最近几条，发送方、时间与回执一起给出；`--json` 外层带 `meta.coverage`、分片统计和下一步建议。
- `search-messages` 在本地聊天全文索引里按关键词、时间与类型找原话，纯本地不出网。
- `ask` 走「路由 → 取证据 → 判定 → 组句 → 校验」，每条结论挂原话；想完全不把问题送出本机时用 `weflow-cli ask "…" --profile offline`。

> 看结果时先看覆盖范围：`meta.coverage` 为 `partial` 或 `unverified` 时，不能凭空白结果断言「从没说过」。即使是 `complete`，也只针对本次查询范围；翻页还要看 `meta.pagination.mayHaveMore`。

## 快速安装

处理自己的数据时，需要 **Node.js 22.13+、Python 3.10+** 和已登录本人微信的电脑。先看 [Windows、macOS、Linux 的实测范围](./docs/COMPATIBILITY.md)。

```bash
npm install -g weflow-cli
weflow-cli setup
weflow-cli check --json
```

`setup` 安装运行依赖。`check` 返回的 `success` 表示检查执行成功；请核对 `configuration.initialized`、`dependencies` 和 `nextSteps`，未就绪时按 [安装指南](./docs/SETUP.md) 排查。也可以使用文末的安装脚本。

## 完整功能导航

| 想做什么 | 从这里开始 |
| --- | --- |
| 聊天记录：读取、搜索、同步、导出 | [聊天与导出](#聊天与导出) · `messages` / `search-messages` / `export` |
| 微信收藏与朋友圈本地缓存 | [收藏与朋友圈](#收藏与朋友圈) · `fav` / `sns` |
| 公众号日报生成、阅读、划线笔记 | [公众号日报](#公众号日报) · `daily` / `daily-server` |
| 知识库：概念页、语义搜索、问答、Obsidian Vault | [知识库](#知识库) · `wiki` / `search` / `vault` / `ask` |
| 年度数字生活报告（六套交互版式） | [年度报告](#年度报告) · `annual-report` |
| 内置助手、终端对话与 MCP 接入 | [AI 助手与 MCP](#ai-助手与-mcp) · `agent` / `assistant` / `mcp-config` |
| 本地 HTTP API、JSON 契约、项目图谱与二次开发 | [开发集成](#开发集成) · `serve` / `project-graph` |
| 可见性、隐私边界与安全模型 | [隐私与安全](#隐私与安全) · `readVisibility` |
| 全部命令与参数 | [COMMANDS.md](./docs/COMMANDS.md) · [JSON 契约](./docs/DATA_CONTRACT.md) · [HTTP API](./docs/HTTP_API.md) |

## 聊天与导出

`sessions` 看会话；`messages` 读一个会话；`search-messages` 跨会话找原话；`export` 把一段聊天导出成可分享的网页或其他格式，`export-batch` 批量处理多个会话（失败隔离）。

```bash
weflow-cli sessions
weflow-cli messages "联系人A" -n 5 --json
weflow-cli export "联系人A" html
weflow-cli export-batch html --batch "联系人A,联系人B"
```

- `export` 支持 `html` / `json` / `md` / `txt` / `csv` / `excel` 等格式；`--media` 可同时抽出图片、文件与语音原音频（SILK→WAV），`--contract weflow-v1` 输出稳定 JSON 契约。
- 增量导出与续传：`export --incremental` / `--resume`；分片未读全时写盘前拒绝（`EXPORT_COVERAGE_INCOMPLETE`），已有文件与检查点保持不变。
- 同步检查点：`weflow-cli sync run/status/verify` 记录重叠窗口与累计覆盖；`partial` 与「未知」分开，`--json` 回执里带 `pendingCoverage` 与下一步。
- 覆盖口径与边界见 [SYNC_CONTRACT.md](./docs/SYNC_CONTRACT.md) 和 [DATA_CONTRACT.md](./docs/DATA_CONTRACT.md)。

## 收藏与朋友圈

- **微信收藏**：`fav list` 查文章/文字/图片/视频/聊天记录，`fav export` 导出 markdown / json / csv；读本地 `favorite.db`，只读、不联网。
- **朋友圈**：`sns timeline` 看本地已缓存的动态（可带评论点赞），`sns export` 导出 `index.html` / `posts.json` / `posts.csv` / `posts.md`，`--media` 把图片视频落盘；4.x WCDB / NT 连接均支持。

```bash
weflow-cli fav list -t article -k "关键词"
weflow-cli fav export markdown -o fav.md
weflow-cli sns timeline -n 10
weflow-cli sns export -o output/sns --media
```

> 这里的收藏是**微信收藏**；日报阅读器里的「收藏」只属于日报，两者互不相通。

## 公众号日报

`daily` 抓取订阅号文章并生成本地日报；`daily-server` 启动内置阅读器，可搜索、筛选未读、收藏、选中文字写笔记、故事/海报和整卷打印。内置阅读页默认不安装自定义模板，已有 `biz-daily/.template/article.html` 时仍优先使用。

![公众号日报列表实机截图。八篇示例文章分为五个主题，可以搜索来源、筛选未读和收藏。](./docs/images/daily-reader.png)

<sub>内置阅读器实机截图 · 文中公众号、文章、简报和笔记均为虚构示例。自定义阅读模板可能不同。</sub>

```bash
weflow-cli daily --date YYYY-MM-DD --no-ai
weflow-cli daily-server --date YYYY-MM-DD --open
```

`--no-ai` 关闭本次 AI 处理（抓取文章或图片仍可能联网）；已有日报可直接运行第二条命令。`--yesterday` 可补跑昨天，`--skip-images` / `--keep-images` 控制图片缓存。

![公众号日报阅读器实机截图。左边是文章和两处划线，右边是对应的原句与笔记。](./docs/images/daily-notes.png)

**不接微信，试读内置阅读器**：演示使用 8 篇虚构文章，只需 Python 3.10+ 和源码。

```bash
git clone --depth 1 https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
python examples/daily-reader.py
```

打开终端打印的本机地址；macOS 或 Linux 可将 `python` 换成 `python3`。按 Ctrl+C 结束后，演示目录和其中的笔记会被清理，浏览器可能仍保留阅读状态。试着搜 **自然观察簿** 找到那棵银杏，或切到 **文学** 读一封秋天寄来的信。

## 知识库

把公众号文章、聊天记录、收藏与自己的笔记整理成概念页，再用 `search`、`ask`、`chat` 或 Obsidian Vault 检索。`wiki compile` 聚合概念页，`wiki graph` 生成离线图谱，`wiki lint` 体检断链/孤儿/空页/同名。

```bash
weflow-cli wiki compile
weflow-cli wiki graph --open
weflow-cli wiki lint
weflow-cli search "关键词" --line all
weflow-cli ask "上个月我答应过谁什么" --profile offline
weflow-cli chat "上次聊到的方案" --line all --yes
```

- `search` 支持 `--line wiki|chat|all`，默认文章线；`chat` / `vault rag` 会把筛选后的上下文交给模型，需自行确认出境；`--profile offline` 的 `ask` 不出网。
- 笔记与知识卡：`chat-notes`、`article-notes`、`fav-notes`、`user-notes`、`pdf-notes` 只写本地，不发送；`vault` 可同步/检索 Obsidian Vault。
- 证据与评测口径见 [ASK_EVIDENCE_MAP.md](./docs/ASK_EVIDENCE_MAP.md) 和 [提示词示例](./docs/prompts.md)。

## 年度报告

把一年的消息按时间展开：哪几个月聊得最多、哪一天最热闹、回复与阅读习惯怎样变化。默认是单文件**交互年报**，内置六套插画版式（见字如面 / 对话年鉴 / 夜航电台 / 时间图谱 / 浮生小记 / 快乐切片），支持主题切换、隐私开关、故事模式、海报与整卷打印。

![年度报告「见字如面」封面。示例数据为 12 个有消息的日子和 162 条消息。](./docs/images/annual-letter.png)

```bash
weflow-cli annual-report 2026 --hide-names --skip-ai
```

- 用 `--template rich-ink`（或 `rich-letter` / `rich-press` / `rich-orbit` / `rich-atlas` / `rich-pop`）指定首屏；旧 CSS 模板仍可显式 `--template classic` 等使用。
- [下载示例 HTML](https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html) 可在浏览器翻阅；统计口径、字段与隐私说明见 [ANNUAL_REPORT.md](./docs/ANNUAL_REPORT.md)。
- **分享前请检查画面。** `--hide-names` 只控制页面显示，原始 HTML 仍可含个人信息；建议只分享核对过的截图或海报。

## AI 助手与 MCP

同一套只读能力也开放给 Agent：内置助手有 **43 个助手工具**；MCP 接口共 47 个工具（35 个由助手工具派生 + 12 个手写），两者有重叠。接入前请确认客户端会把哪些工具结果交给模型。

```bash
weflow-cli agent "帮我找上周答应过的两件事"
weflow-cli assistant start --yes
weflow-cli assistant status
weflow-cli mcp-config
```

**把这段发给 Agent（两步接入）**：把下面这段发给能在本机运行命令的 Agent（Claude Code / Codex / Cursor 等）。

```text
1. 检查本机 weflow-cli 是否已安装，缺少时运行 npm install -g weflow-cli 和 weflow-cli setup。
   运行 weflow-cli check --json，未就绪就告诉我下一步，先别读聊天。
2. 就绪后运行 weflow-cli mcp-config，按输出接入 MCP。先只列出可用工具，
   不读取聊天正文，不导出文件，不把本机标识、路径或配置发到外部。
```

[Agent 指南](./docs/AGENT.md) · [SKILL.md](./skills/weflow-cli/SKILL.md) · [LLM 索引](./docs/llms.txt) · [Registry 清单](./server.json)。内置助手与 MCP 不提供发送工具；`send` 只作为显式 CLI 命令存在。

## 开发集成

- **本地 HTTP API**：`serve` 起只读 API + SSE，必须 Bearer 令牌，只绑回环；路由与鉴权见 [HTTP_API.md](./docs/HTTP_API.md)。
- **数据契约**：`--json` / `--format json` 的字段与错误码见 [DATA_CONTRACT.md](./docs/DATA_CONTRACT.md)，机器可读命令见 [COMMANDS.md](./docs/COMMANDS.md)；`capabilities --json` 列出 AI 可调用面。
- **项目维护**：`project-graph` 扫源码 import 生成依赖图谱；`--impact` / `--deps` / `--summary` 可供 Agent 评估改动波及面。

```bash
weflow-cli serve --token "$WEFLOW_API_TOKEN"
weflow-cli project-graph --open
```

源码构建与测试：

```bash
npm install
npm run build
npm test
python -m pytest test/
```

**从源码试读**：`python examples/daily-reader.py` 不需要安装包；**品牌资产**由 `python scripts/make_brand.py` 生成（源图与旧版回退见 [docs/assets/README.md](./docs/assets/README.md)）。更多入口：[架构](./ARCHITECTURE.md) · [集成指南](./docs/DOWNSTREAM.md) · [贡献指南](./CONTRIBUTING.md) · [文档总览](./docs/README.md)。

## 隐私与安全

- 只在自己控制的设备上，处理本人账号中自己拥有或明确获授权的数据。请遵守当地法律和平台条款，留意第三方工具带来的账号风险。
- 本地优先，默认无内置遥测。公众号抓取、云端问答路由、模型和外部客户端可能传出请求、问题或相关内容；导出文件也请妥善保管。
- **可见性过滤**：`weflow-cli config set readVisibility blacklist --yes`（或 `whitelist`，默认 `off`）按会话限制 MCP 与只读链路；它保护的是读取视图，不是磁盘加密，也不覆盖群成员级与账户级统计。详见 [SECURITY.md](./SECURITY.md)。
- **隐私显示**：`--hide-names` 只影响交互年报的显示（也可在页面切换）；原始 HTML 仍可能含真实数据，未知模板/历史文件也请先检查再分享。
- MCP 与内置助手不提供发送工具；`send` / `draft --send` 等发送动作必须显式调用。

---

[文档总览](./docs/README.md) · [常见问题](./docs/FAQ.md) · [排障](./OPERATIONS.md) · [升级](./docs/UPGRADING.md) · [更新记录](./CHANGELOG.md) · [反馈问题](https://github.com/zhuobichen/weflow-cli/issues)

<details>
<summary>安装脚本、源码构建与集成开发</summary>

[macOS / Linux 安装脚本](./scripts/install.sh) 和 [Windows 安装脚本](./scripts/install.ps1) 均支持 `--dry-run` 预览。源码根目录的构建与测试命令见上方「开发集成」。

[架构](./ARCHITECTURE.md) · [集成指南](./docs/DOWNSTREAM.md) · [贡献指南](./CONTRIBUTING.md) · [品牌资产](./docs/assets/README.md)

</details>

感谢 [SQLCipher](https://github.com/sqlcipher/sqlcipher)、[PyWxDump](https://github.com/xaoyaoo/PyWXDump)、[WeChatMsg](https://github.com/LC044/WeChatMsg)、[chatlog](https://github.com/sjzar/chatlog) 和每一位贡献者。

[MIT](./LICENSE) · 本项目与微信、腾讯无官方隶属关系。
