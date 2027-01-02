<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.png">
    <img src="./docs/assets/hero-light.png" width="600" alt="weflow-cli">
  </picture>
  <h2>让 AI 整理微信，结果有据可查</h2>
  <p>用你常用的助手查聊天、整理收藏与朋友圈，读公众号日报、建知识库、做年度报告。<br>weflow-cli 在本机运行，提供 CLI、MCP 和 Agent Skill。</p>
  <p><a href="https://github.com/zhuobichen/weflow-cli/actions/workflows/ci.yml"><img src="https://github.com/zhuobichen/weflow-cli/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a> <a href="https://www.npmjs.com/package/weflow-cli"><img src="https://img.shields.io/npm/v/weflow-cli" alt="npm"></a> · <a href="./docs/MCP-VERIFY.md">用合成数据验证</a> · <a href="./docs/MCP-CLIENTS.md">五款客户端配置</a></p>
  <p><a href="#接入-agent"><b>接入 Agent</b></a> · <a href="#安装与检查">安装</a> · <a href="./skills/weflow-cli/SKILL.md">Skill</a> · <a href="./docs/MCP.md">MCP</a> · <a href="./docs/README.md">文档</a> · <a href="./README.en.md">English</a></p>
  <p><b>不接微信，先看效果</b>　<a href="#年度报告">年报封面</a>　·　<a href="./docs/images/daily-reader.png">日报实机截图</a>　·　<a href="https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html">交互年报 · 6 套版式</a>　·　<a href="./docs/showcase/export-readback-experiment.md">合成读取回读实验 · 4/2/0 条</a><br><sub>均为虚构数据。体验交互年报，请将链接另存为 .html 文件，再用浏览器打开。</sub></p>
</div>

## 接入 Agent

**可以先不接微信。** 日报少了一个来源，助手能看出来吗？预览专题后，未读提醒还在吗？[用合成数据跑一次](./docs/MCP-VERIFY.md)，核对两次真实工具调用。

能运行本机命令的助手可直接用 **CLI + JSON** 和 [Skill](./skills/weflow-cli/SKILL.md)。要用 MCP，请先在客户端所在机器[安装 CLI](#安装与检查)。使用 `mcpServers` 的客户端可合并下面这项。

```json
{"mcpServers":{"weflow":{"command":"weflow-cli","args":["mcp"]}}}
```

用 `weflow-cli mcp-config --json-result` 核对。旧版若生成不同启动命令，以上方为准。Codex、Claude Code、Cursor、Claude Desktop 和 VS Code 见[分客户端配置](./docs/MCP-CLIENTS.md)。先只列工具，按需授权读取。

- **想用内置助手**，可在终端或本机面板接着查同一件事。同一身份下可沿用偏好与场景。先在本机运行 `weflow-cli agent --dry-run --json` 检查配置，再看[如何开始](./docs/AGENT.md#入口与适用条件)。预检不提问，输出含身份信息，请勿公开粘贴。
- **没有微信、先试样例**：只需 Python 3.11+（推荐 3.12）与源码，按「不接微信，试读内置阅读器」跑 `python examples/daily-reader.py`（8 篇虚构文章 + 演示日报）。

[Agent 指南](./docs/AGENT.md) · [提示词](./docs/prompts.md) · [内置助手](#ai-助手与-mcp)

<details>
<summary>把这段发给 Agent（两步接入）</summary>

适用于能在本机运行命令的 Codex、Claude Code、Cursor 等助手。若助手会自动上传终端输出，先在本机手动检查，只分享脱敏结论。

```text
帮我接入 zhuobichen/weflow-cli，先只做环境检查。
1. 检查 weflow-cli --version。未安装时先说明依赖和安装步骤，等我确认。
2. 已安装就运行 weflow-cli check --json，分别说明消息、搜索索引、导出是否就绪。
   没做过实读的项目写“尚未验证”。告诉我下一步，然后停下。
不要读取聊天正文、导出文件、修改配置或把本机路径、账号和密钥发给模型。
```

</details>

**本地优先，默认无内置遥测。** 微信数据库只读打开。导出、索引和专题会写入本机。连接云端助手前先确认它会把哪些内容发给模型。[隐私与安全](#隐私与安全) · [安全说明](./SECURITY.md)

## 安装与检查

推荐在本人登录微信的电脑上使用 Node.js 24 LTS 和 Python 3.12。[查看各平台实测范围](./docs/COMPATIBILITY.md)

<details>
<summary>支持的运行环境与旧版说明</summary>

使用本人已登录微信的电脑，准备 **Node.js 24+（Node 24 LTS；26 为 CI 前瞻）和 Python 3.11+（推荐 3.12；3.13 已测 Windows 原生依赖）**（Node 22 上游维护结束日 2027-04-30，经负责人指示已于 2027-01-01 提前退出支持，1.40.2 是最后支持 Node 22 的发布线；Python 3.10 自 2026-10-01 已结束上游维护，且锁文件依赖 `numpy==2.3.5` 要求 Python ≥3.11，不再支持；3.11 是旧环境，上游 2027-10 结束维护后退出）。先看 [Windows、macOS、Linux 的实测范围](./docs/COMPATIBILITY.md)。

</details>

```bash
npm install -g weflow-cli
weflow-cli setup --dry-run --json
```

先在本机看依赖计划，确认后再安装自管 Python 环境。

```bash
weflow-cli setup
weflow-cli check --json
```

`setup` 会安装依赖，可能联网。`check` 的 `success` 只表示诊断已执行。请看 `readiness.tasks` 中对应任务的状态，以及 `configuration.initialized`、`dependencies` 和 `nextSteps`。未就绪时按[安装指南](./docs/SETUP.md)操作。只想看看成品，可以用[虚构日报试读](#公众号日报)或[年报样例](#年度报告)。

<a name="与同类工具怎么选"></a>

## 选择使用方式

[聊天与导出](#聊天与导出) · [收藏与朋友圈](#收藏与朋友圈) · [公众号日报](#公众号日报) · [知识库](#知识库) · [专题跟进](#持续跟进) · [年度报告](#年度报告)

| 入口 | 能力 | 适合的情况 |
| --- | --- | --- |
| CLI + JSON | 用命令查询、分析、导出 | 现有 Agent 能运行本机命令，或你习惯用终端和脚本 |
| MCP | ✅ 47 个工具 | 客户端通过工具调用访问本机数据 |
| Agent Skill | 选路、参数、权限和结果判读 | 帮助手决定先查什么、何时停下 |
| 本地阅读器 | 日报、导出网页和交互年报 | 想在浏览器里阅读、核对或归档 |
| 内置助手 | 终端对话、偏好与记忆 | 希望隔天继续处理同一件事 |

偏好双击启动的桌面应用，可以看看 [WeFlow](https://github.com/hicccc77/WeFlow) 和 [Moect](https://github.com/mofan6/Moect)。本项目与它们相互独立。已有项目集成可参考 [WeChatAgent](https://github.com/sourcepro5/WeChatAgent)、[she-love-me](https://github.com/863401402/she-love-me) 和 [wechat-bridge](https://github.com/zakir300408/wechat-bridge)。更多问答见 [FAQ](./docs/FAQ.md)。

## 聊天与导出

`contacts` 查联系人，`sessions` 列出会话。用 `messages` 读一个会话，`search-messages` 跨会话找原话，`new-messages` 查看一段时间里的新增消息。`export` 可把一段聊天存为网页或表格，`export-batch` 可批量处理多个会话。

```bash
weflow-cli contacts -k "联系人A" -n 5 --json
weflow-cli sessions
weflow-cli messages "联系人A" -n 5 --json
weflow-cli export "联系人A" html
weflow-cli export-batch html --batch "联系人A,联系人B"
```

- `export` 支持 `html` / `json` / `md` / `txt` / `csv` / `excel` 等格式；`--media` 可同时抽出图片、文件与语音原音频（SILK→WAV），`--contract weflow-v1` 输出稳定 JSON 契约。
- 增量导出与续传：`export --incremental` / `--resume`；分片未读全时写盘前拒绝（`EXPORT_COVERAGE_INCOMPLETE`），已有文件与检查点保持不变。`--append` 只往 JSONL 末尾追加，**不去重**；重复跑同一范围会重复行。
- 同步检查点：`weflow-cli sync run/status/verify` 记录重叠窗口与累计覆盖；`partial` 与「未知」分开，`--json` 回执里带 `pendingCoverage` 与下一步。核对已有覆盖先用 `sync status` / `sync verify`，缺片不当完成。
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

把订阅号文章按主题排成一份日报。打开本机阅读器，先筛出未读，再看正文、回查原文或选中文字做笔记。已经有日报时，直接运行下面的第二条命令。

![公众号日报列表实机截图（1640px 宽屏）。八篇示例文章分为五个主题，双列卡片带本地缩略图；可搜索、按全部/未读/已读筛选，并收藏或标记已读。](./docs/images/daily-reader.png)

<sub>内置阅读器实机截图 · 文中公众号、文章、简报和笔记均为虚构示例。自定义阅读模板可能不同。</sub>

**生成和读取是两件事**：`daily` 生成会抓取、按需调用 AI 并写盘，`daily --no-ai` 只关 AI（抓取文章或图片仍可能联网，生成仍会写盘），`daily --dry-run` 只预览文章、不调用 AI 或写入日报；`daily-server` 与 MCP `wechat.get_daily` 只读取已有日报，没有那天的日报时不会替你自动生成。

```bash
weflow-cli daily --date YYYY-MM-DD --no-ai
weflow-cli daily-server --date YYYY-MM-DD --open
```

![公众号日报文章页实机截图（1640px 宽屏三栏）：左侧文章目录与阅读进度，中间正文与按【核心观点】分段的 AI 摘要，右侧出处、时间、原文与标签。](./docs/images/daily-article.png)

**不接微信，试读内置阅读器**：演示使用 8 篇虚构文章，只需 Python 3.11+（推荐 3.12；旧环境 3.10 已不支持）和源码。

```bash
git clone --depth 1 https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
python examples/daily-reader.py
```

打开终端打印的本机地址；macOS 或 Linux 可将 `python` 换成 `python3`。按 Ctrl+C 结束后，演示目录和其中的笔记会被清理，浏览器可能仍保留阅读状态。试着搜 **自然观察簿** 找到那棵银杏，或切到 **文学** 读一封秋天寄来的信。

<details>
<summary>阅读器布局、已读状态、图片和日报邮件</summary>

`daily` 抓取订阅号文章并生成本地日报；`daily-server` 打开内置阅读器：宽屏（≥1190px）双列卡片、列表可带本地缩略图（取自正文首图），悬停上浮、插图轻放大；文章页宽屏（≥1250px）三栏——左侧目录与阅读进度、中间正文（最宽 820px）、右侧出处/时间/原文/标签，窄屏或打开笔记时让出侧栏，手机单栏；AI 摘要按【核心观点】等分段；标题与固定来源块只在符合生成格式时去重。搜索、全部/未读/已读筛选、收藏、选中文字写笔记、夜读与读态同步：打开文章即计为已读，可单手「标为未读」或撤销（约 5.5 秒内），整期操作在「更多」里确认。阅读状态由本地服务单进程保护读改写（新页面按 `ids` + `read` 批量提交、每次至多 24 个、重复提交幂等；旧页面的单 `id` 切换仍兼容），状态区显示「本地模式」——这是单机读态管理，不承诺跨设备实时同步。内置阅读页默认不安装自定义模板，已有 `biz-daily/.template/article.html` 时仍优先使用。

已有日报可直接运行第二条命令。`--yesterday` 可补跑昨天，`--skip-images` / `--keep-images` 控制原图下载与保留：列表缩略图在生成时从本地正文首图挑选（短边 ≥144px、比例 0.55–2.5、≤1600 万像素）压成 ≤18 KiB JPEG 内嵌进 `index.html`，原图在收尾清理后列表仍能显示，同日重建会从旧 `index.html` 复用；已清理原图又没有旧小图的历史日报不会凭空补回（纯文字卡片）；`--skip-images` 且无缓存时也是纯文字，`--keep-images` 保留原图便于离线。文章页在 localhost 优先用本地映射，失败回退 `/proxy`，再失败显示占位。

日报邮件同步改为暖米色单栏、内联样式、无远程图片/脚本/追踪像素；采集量提醒放在文章之前，重点主题保留导读/分组/摘要，其他主题紧凑并补足未列篇数（不改变收录、指纹、增量与发信逻辑）。

</details>

## 知识库

把公众号文章、聊天记录、收藏与自己的笔记整理成概念页，再用 `search`、`chat` 或 Obsidian Vault 检索。`wiki compile` 聚合概念页，`wiki graph` 生成离线图谱，`wiki lint` 体检断链/孤儿/空页/同名。

```bash
weflow-cli wiki compile
weflow-cli wiki graph --open
weflow-cli wiki lint
weflow-cli search "关键词" --line all --phrase
weflow-cli chat "上次聊到的方案" --line all --dry-run
```

- `search` 默认只搜文章线，支持 `--line wiki|chat|all`；语义检索需先建索引，向量嵌入与（默认）重排可能访问云端。`--phrase` 做纯本地精确短语检索；`--dry-run` 只预览；`--yes` 是执行确认。
- `chat` / `vault rag` 会把筛选后的上下文交给模型，先 `--dry-run` 看范围，确认后才 `--yes`；`ask --profile offline` 只覆盖已实现路由，不是全产品离线承诺。
- 笔记与知识卡：`chat-notes`、`article-notes`、`fav-notes`、`user-notes`、`pdf-notes` 不替你发送消息，但会把选取的正文或笔记发给生成模型（先 `--dry-run`，确认后才 `--yes`）。`pdf-notes` 的本机 OCR 与生成分开：`--ocr auto` 在本机引擎不可用时可能走云端，`--ocr local` 强制本机，`--ocr-only` 只做识别不调生成模型；`article-notes --refresh-summaries` 是本地步骤。`vault` 可同步/检索 Obsidian Vault：`vault sync` 推送远端、`vault tag` / `vault rag` 调模型、`vault sync-weread` 请求微信读书，均以 `--dry-run` 预览、`--yes` 显式确认。
- 内置助手与 MCP 的 `search_knowledge` 先查本地概念页；本地无命中且配置了 `dashscopeApiKey` 时，会把查询词发给 dashscope 做语义兜底——**MCP 调用需显式 `confirm:true`**（不传只查本地并说明会发什么），本机助手路径不需要；未配置时明确说“未检索语义索引”，不把未查说成没有。
- 证据与评测口径见 [ASK_EVIDENCE_MAP.md](./docs/ASK_EVIDENCE_MAP.md) 和 [提示词示例](./docs/prompts.md)。

## 年度报告

把一年的消息按时间展开：哪几个月聊得最多、哪一天最热闹、回复与阅读习惯怎样变化。默认是单文件**交互年报**，内置六套插画版式（见字如面 / 对话年鉴 / 夜航电台 / 时间图谱 / 浮生小记 / 快乐切片），支持主题切换、隐私开关、故事模式、海报与整卷打印。

![年度报告「见字如面」封面。示例数据为 12 个有消息的日子和 162 条消息。](./docs/images/annual-letter.png)

```bash
weflow-cli annual-report 2026 --hide-names --skip-ai
```

- 交互终端会先确认；脚本或 JSON 场景用 `--dry-run` 预览、`--yes` 确认。默认 HTML 版在有配置时可能把统计摘要发给 AI 服务；`--skip-ai` 跳过 AI 总结，只做本地统计与 HTML；`--report-format json` 是纯本地结构化统计，不写文件、不调 AI。
- 用 `--template rich-ink`（或 `rich-letter` / `rich-press` / `rich-orbit` / `rich-atlas` / `rich-pop`）指定首屏；旧 CSS 模板仍可显式 `--template classic` 等使用。
- [示例 HTML](https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html) 请右键另存为 .html 文件，再用浏览器打开；统计口径、字段与隐私说明见 [ANNUAL_REPORT.md](./docs/ANNUAL_REPORT.md)。
- **分享前请检查画面。** `--hide-names` 只控制页面显示，原始 HTML 仍可含个人信息；建议只分享核对过的截图或海报。

## 常见用法

### 一次查清

先按关键词搜索本地全文索引，再打开会话核对原话。下方命令中的关键词和会话名可按需替换。

```bash
weflow-cli search-messages -q "最终版" --since 30d --json
```

从命中里核对时间、说话人和会话。若会话确为“示例群”，再读最近一段；最近 20 条可能还没覆盖那条消息。

```bash
weflow-cli messages "示例群" -n 20 --json
```

看结果先看覆盖：`meta.coverage` 为 `partial` 或 `unverified` 时，不能凭空白结果断言“从没说过”；即使是 `complete`，也只针对本次查询范围，翻页还要看 `meta.pagination.mayHaveMore`。没有命中时先查时间范围和索引（`weflow-cli index status --json`）。刚开完会、想先看刚才错过什么，可用 `weflow-cli new-messages --since 1h --json` 按时间窗看增量，它不是微信未读。

读结果先看回执：联系人读取失败是 `CONTACTS_FAILED`；`new-messages` 读取失败或游标边界超限会整轮报错且不推进游标（`NEW_MESSAGES_FAILED` / `BOUNDARY_OVERFLOW`）；HTTP 读取失败是 `READ_FAILED` / `SEARCH_FAILED`，都不会写成空列表或“没有新消息”。导出只认本次主文件与本次 ZIP，批量汇总的 `pendingCoverage` 是成功项中覆盖待核的数量；`daily` 只把本次步骤成功且文件非空的产物当完整，`pipeline run --json` 的 `steps` 逐项区分完成、失败、跳过与未请求，清理失败通过 `cleanup` 单独带出并告警。邮件步骤的 `mail.ok` 只说明进程正常结束，不等于已投递。

### 复核承诺

**我答应了什么，后来办了吗？** 先看候选与原话，再查同一事项的后续；只看到“收到”不等于交付。

```bash
weflow-cli promises --days 30 --talker "联系人A" --json
```

也可以用 `ask` 走已实现的取证路径：

```bash
weflow-cli ask "我答应过谁什么" --profile offline --json
```

`ask` 当前只实现 `promises` / `search_chats` / `stats` 三条路由，不回答所有问题。看结果时分开三件事：

- `success` 与退出码只表示命令执行；
- `verdict=unimplemented` 且 `answer:null`：这条问题尚未实现，按 `note` / `suggest` 去 `weflow-cli search` 等现成命令（例如知识库问题会建议 `search`）；
- `verdict=answered` 且 `verified=true` 并有 `citations`：有可回查的证据；`verdict=insufficient`：路由已实现，但证据不足，按证据缺口保留未知。

`--profile offline` 只让这次 `ask` 的已实现路由留在本机，不承诺整个会话或产品不出网。`awaiting`（谁在等我回话）会读取聊天正文并调用已配置的判断模型；`draft` 会调用判断与生成模型。两者都先 `--dry-run` 看范围，确认后才 `--yes`；`draft` 默认只出候选文本，只有 `--pick N --send --yes` 才真的发送。已登记的待办看 `todos`，询价/合作信号看 `leads`；它们和“我承诺了什么”的候选不是同一张表。

### 持续跟进

`topic` 按关键词归集资料。首次创建专题后，可重复执行扫描和查看命令。创建、扫描都会更新本地文件，请先检查各来源的扫描结果和警告。

```bash
weflow-cli topic create "专题名称" --keywords "关键词"
weflow-cli topic scan "专题名称"
weflow-cli topic show "专题名称"
```

`topic show` 默认只是浏览，不消费未读；只有准备把未读项标为已读时才加 `--new`：

```bash
weflow-cli topic show "专题名称" --new
```

支持 MCP 的助手可用 `wechat.get_topic` 的 `new_only=true` 预览未读，它保留未读状态；`wechat.topic_scan` 会写本地专题文件，需要显式调用。专题只按关键词归集线索并保留引用，不替你总结决策；知识库存的是概念，记忆存的是偏好，三者不能相互充当原始证据。

## AI 助手与 MCP

接入已有助手时可以直接选 CLI 或 MCP。内置助手有 **43 个助手工具**；MCP 接口共 47 个工具（35 个由助手工具派生 + 12 个手写），两者有重叠：共用 35 个，内置独有 8 个（含权限与内部控制），MCP 专有 12 个。接入前请确认客户端会把哪些工具结果交给模型。

**内置助手适合“带着偏好、隔天继续查同一件事”**：同一记忆桶在 `agent`（终端入口）、`panel`（harness 的本机模式）与已配置守护进程之间可复用记忆与场景；`agent` 每次是新进程，配额与串行队列不跨进程共享。只查一条记录、一次导出或固定统计，直接用命令更容易复核；已经有 DSH 等宿主时不必再装内置助手，从上面的 CLI JSON 或 MCP 接入即可。本地数据就绪、模型可用、消息通道登录和守护进程运行是四件分别确认的事，详见 [Agent 指南](./docs/AGENT.md)。

先用 `weflow-cli panel --dry-run --json` 检查启动影响，确认后运行 `weflow-cli panel --yes` 打开 **weflow-cli harness**。默认查询本机。选「远程」需要另行启动兼容的本机桥接服务，发送时只转发这次提问。两边的草稿和对话分别保留在当前窗口。

在本机模式点输入框下方的「专题」，可以先核对已收录的资料，按未读筛选。预览不调用模型、不重新扫描，也不会标成已读。要继续问，可把带专题编号的问题填进空白输入框，编辑后再发送。

```bash
weflow-cli agent --dry-run --json
weflow-cli agent
weflow-cli assistant status
weflow-cli mcp-config --json-result
```

需要常驻时先运行 `weflow-cli assistant start --dry-run --json`。打开面板可能启动守护进程，关闭窗口后进程仍可运行。请先核对消息通道、白名单和模型配置。打开面板和启动守护进程在 `--json` 模式下要求 `--yes`，普通文本模式可能直接执行。`--yes` 只确认当前动作。

**MCP 的权限与联网边界**：47 个工具里，会写本地文件的是 `wechat.export_chat` 与 `wechat.topic_scan`；会把内容发给云端模型并要求 `confirm:true` 的是 `who_owes_reply`、`search_chats`、`search_semantic`、`draft_reply`（不传 `confirm` 只返回预览）；`search_knowledge` 在本地无命中且配置 `dashscopeApiKey` 时会向 dashscope 发查询词，**MCP 下同样需 `confirm:true`**（不传只查本地）；`fetch_article`、`search_public`、`read_favorite`、`get_weread` 会访问网络。`readOnlyHint` 只是 MCP 协议提示，不代表不联网。`wechat.get_topic` 预览不消费未读，CLI `topic show --new` 才消费；`wechat.promises` / `wechat.leads` 是 MCP 手写工具，内置助手没有同名专用工具，查承诺可用 CLI `promises` 或已实现的 `ask`。

[Agent 指南](./docs/AGENT.md) · [SKILL.md](./skills/weflow-cli/SKILL.md) · [LLM 索引](./docs/llms.txt) · [Registry 清单](./server.json)。内置助手与 MCP 不提供发送工具；`send` 只作为显式 CLI 命令存在，`draft` 也只有显式 `--pick N --send --yes` 才会发送。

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
- 本地优先，默认无内置遥测。**可能联网的不止模型**：公众号抓取与正文/图片下载、微信读书、公开文章搜索、`search`/`search-index` 的嵌入与重排、`chat`/`vault rag`/`ask`（非 offline）/`report`/`review`/`awaiting`/`draft`/`decide`/`timeline --ai`/笔记生成等的模型调用，以及配置了 `dashscopeApiKey` 时 `search_knowledge` 的语义兜底（MCP 下需 `confirm:true`），都可能把请求、问题或相关内容发出本机。`daily --no-ai` 仍可能抓网与写盘；`ask --profile offline` 只覆盖已实现路由；`--dry-run`、`--skip-ai`、`--no-ai` 等开关只影响对应命令。导出文件也请妥善保管。
- **可见性过滤**：`weflow-cli config set readVisibility blacklist --yes`（或 `whitelist`，默认 `off`）按会话限制 MCP 与只读链路；它保护的是读取视图，不是磁盘加密，也不覆盖群成员级与账户级统计。详见 [SECURITY.md](./SECURITY.md)。
- **隐私显示**：`--hide-names` 只影响交互年报的显示（也可在页面切换）；原始 HTML 仍可能含真实数据，未知模板/历史文件也请先检查再分享。
- **确认边界**：模型、抓取、远端推送、写盘与发送各有自己的确认：CLI 的模型/外部动作通常先 `--dry-run`、再 `--yes`；MCP 的四个云端工具要求 `confirm:true`（默认只返回预览）；`draft` 默认只出候选文本，只有 `--pick N --send --yes` 才真的发送。MCP 与内置助手不提供发送工具；`send` / `draft --send` 等发送动作必须显式调用。
- **MCP 提示不是安全边界**：`readOnlyHint` 不代表不联网，`openWorldHint` 与 `confirm` 也各管一件事；以 [docs/MCP.md](./docs/MCP.md) 与 `capabilities --json` 的 `safety.mcpSurface` 为准。
- **不要把配置、身份和聊天原文贴到公开渠道**：wxid、token、密钥、本机路径、日志和聊天全文都按敏感信息处理；对外报问题时用 `weflow-cli check --report` 的脱敏结论。

---

[文档总览](./docs/README.md) · [常见问题](./docs/FAQ.md) · [排障](./OPERATIONS.md) · [升级](./docs/UPGRADING.md) · [更新记录](./CHANGELOG.md) · [反馈问题](https://github.com/zhuobichen/weflow-cli/issues)

<details>
<summary>安装脚本、源码构建与集成开发</summary>

[macOS / Linux 安装脚本](./scripts/install.sh) 和 [Windows 安装脚本](./scripts/install.ps1) 均支持 `--dry-run` 预览。源码根目录的构建与测试命令见上方「开发集成」。

[架构](./ARCHITECTURE.md) · [集成指南](./docs/DOWNSTREAM.md) · [贡献指南](./CONTRIBUTING.md) · [品牌资产](./docs/assets/README.md)

</details>

感谢 [SQLCipher](https://github.com/sqlcipher/sqlcipher)、[PyWxDump](https://github.com/xaoyaoo/PyWxDump)、[WeChatMsg](https://github.com/LC044/WeChatMsg)、[chatlog](https://github.com/sjzar/chatlog) 和每一位贡献者。

[MIT](./LICENSE) · 本项目与微信、腾讯无官方隶属关系。
