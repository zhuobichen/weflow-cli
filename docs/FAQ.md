# 常见问题

从 [README](../README.md) 搬过来的——README 只留能在一屏内看完的部分，
搜索意图强的问答放这里。

## 怎么把微信聊天记录导出成 HTML / Excel？

```bash
weflow-cli export "联系人A" html      # 也支持 markdown / json / txt / excel
```

导出落在 `~/.weflow-cli/output/`，不写回微信目录；HTML 会内嵌本地缓存的图片与表情。
Markdown 导出会把图片落盘到 `<会话>_assets/`，json/txt/excel 加 `--media` 也能带图。

**匹配只做一遍**：Markdown 导出写下清单，之后 JSON/TXT/Excel 导出（或 `--media`）会自动带上
同样的图片与文档路径。文档本体（微信里的 Word/Excel/PDF/PPT 等）按原名与扩展名拷进
`<会话>_assets/files/`，正文里按原名链接过去。

增量续传看 `export --incremental` / `--resume`；`--append` 只追加、不去重，重复跑同一范围会重复行；分片未读全时写盘前拒绝（`EXPORT_COVERAGE_INCOMPLETE`）。同步覆盖用 `weflow-cli sync status` / `sync verify` 核对，缺片不当完成。

## 微信 4.x 的本地数据库能读吗？

能。4.x 用的是 SQLCipher，密钥由客户端在登录时派生：

```bash
weflow-cli init        # Windows：自动发现与提取
weflow-cli sessions    # 能列出会话就说明真的读到了
```

Linux 上多一步一次登录授权（`weflow-cli capture-passphrase`），macOS 目前请用
`weflow-cli fav set-key --passphrase <64位hex>` 再 `init`。
**数据库一律只读打开**，不会在微信的库旁留下文件。

## 公众号文章能做成带 AI 摘要的日报吗？

```bash
weflow-cli daily --date YYYY-MM-DD    # 抓取 → 分类 → 摘要 → HTML 阅读器
weflow-cli daily --no-ai              # 只要抓取与本地索引，不调模型
```

只有「AI」「学术」两类会被送去生成摘要，其余只打标签。日报结尾会写这一期花了多少。

**生成与读取分开**：`daily` 是生成（抓取文章/图片、按需调 AI、写盘），`daily --no-ai` 只关 AI，仍可能联网与写盘；`daily --dry-run` 只预览文章、不调用 AI 或写入日报。已有日报用 `weflow-cli daily-server` 或 MCP `wechat.get_daily` 读取，不会替你自动生成缺失的那一天。

可以挂在 `systemd` / 计划任务上每天自动生成并邮件推送（`--email`，收件人用 `--mail-to` 或配置项 `dailyMailTo`）。

> **前提**：公众号推送**只在微信客户端运行时**才会写进本地库。客户端没开的那几小时是**永久缺失**的，
> 事后补不回来。所以定时任务要么保证那个时间微信是登着的，要么接受某些天没有文章。

## 会不会把我的聊天记录上传？

不会**自动**上传，也没有内置遥测；本地处理是默认。但联网路径不止“上传聊天”一种，至少包括：

- 公众号抓取与正文/图片下载、微信读书、公开文章搜索；
- `search` / `search-index` 的嵌入与（默认）重排；
- 模型调用：`chat`、`vault rag`、`report`（`--no-ai` 除外）、`review`、`awaiting`、`draft`、`decide`、`timeline --ai`、`ask`（`balanced` 路由可能发问题、`cloud` 档还可能发证据块）；`ollama`/`local` 本地推理不出网；
- 笔记与知识卡（`chat-notes`、`user-notes`、`fav-notes`、`article-notes`、`pdf-notes`）**不替你发消息，但会把选取的内容发给生成模型**；`pdf-notes --ocr auto` 在本机 OCR 不可用时可能走云端 OCR；`evidence-review` 需 `--allow-cloud`；`fav-notes` 可能先抓文章正文；
- `vault tag` / `vault rag` 调模型、`vault sync` 推送远端、`vault sync-weread` 请求微信读书；
- 内置助手/MCP 的工具 `search_knowledge`：本地无命中且配置了 `dashscopeApiKey` 时，会把**查询词**发给 dashscope（MCP 下需 `confirm:true`，不传只查本地并说明；本机助手路径不需要）；未配置时明确说“未检索语义索引”；
- MCP 的 `who_owes_reply`、`search_chats`、`search_semantic`、`draft_reply` 会发给云端模型，默认只返回预览，需 `confirm:true`；`search_knowledge` 的语义兜底在 MCP 下同样需 `confirm:true`（不传只查本地）；`fetch_article`、`search_public`、`read_favorite`、`get_weread` 会访问网络。

`daily --no-ai` 仍可能抓网/写盘；`ask --profile offline` 只覆盖已实现路由（`promises` / `search_chats` / `stats`）；`--dry-run`、`--skip-ai`、`--no-ai` 只影响各自命令。MCP 的 `readOnlyHint` 只是协议提示，不代表不联网。数据库本身从不作为整体上传。

## 需要 root / 管理员权限吗？

读库、查询、导出、日报都不需要。只有 Linux 上「捕获口令」那一步会请求一次 `sudo`
（attach 到微信进程），可以用 `--no-sudo` 禁掉。

## 不知道从哪开始？

```bash
weflow-cli check           # 环境体检：依赖、目录、能读几个库
weflow-cli check --report  # 脱敏结论，可直接贴给别人看
```

`check` 返回 `success` 只表示检查命令执行成功；请看 `configuration.initialized`、`dependencies`、`coverage` 和 `nextSteps`。先试一条只读查询：`weflow-cli search-messages -q "最终版" --since 30d --json`；想先试阅读器而不接微信，见 README 的 [公众号日报](../README.md#公众号日报)。

## 我已经有 DSH，为什么还要装你们的 Agent？

可以沿用 DSH。你需要的是微信数据入口：能调命令就用 CLI `--json`，客户端支持 MCP 就用 `weflow-cli mcp-config` 接入。只有想直接在终端和本机面板跨日接续、并明确愿意保留自己的记忆/场景时，再试内置助手；两者不需要互相嵌套，也不承诺内置更聪明、更快或更安全。

## 哪个命令回答问题？`ask` 能回答所有问题吗？

不能。按问题类型选入口：

| 问题 | 先试 | 边界 |
| --- | --- | --- |
| 记得关键词，找原话/上下文 | `search-messages` → `messages` | 纯本地；零命中看覆盖范围与索引 |
| 我答应过谁什么、办了吗 | `promises`；或 `ask "我答应过谁什么" --profile offline` | `ask` 只实现 `promises` / `search_chats` / `stats`；`success` 只表示命令执行 |
| 知识库/概念/文章 | `search`（先 `search-index`）；概念查询在助手/MCP 的 `search_knowledge` | 嵌入/重排/生成可能出网；`search_knowledge` 无命中且配 key 时发查询词给 dashscope（MCP 需 `confirm:true`） |
| 基于知识库多轮问答 | `chat`（或 `vault rag`） | 筛选后的上下文会发给模型；先 `--dry-run`，`--yes` 确认 |
| 多轮调工具、偏好记忆 | `agent` / `panel` / `assistant` | 需模型与记忆；同桶共享记忆/场景，配额与队列按进程独立 |

`ask` 的结果判据：`success`/退出码只说明命令执行；`verdict=unimplemented` + `answer:null` 表示问题未实现，按 `note`/`suggest` 去 `weflow-cli search` 等现成命令；`verdict=answered` + `verified=true` + `citations` 表示有可回查证据；`verdict=insufficient` 表示已实现但证据不足。`--profile offline` 只让本次 `ask` 的已实现路由留在本机。详见 [ASK_EVIDENCE_MAP.md](ASK_EVIDENCE_MAP.md)。

## 为什么昨天未读的今天还在？

这是设计如此：**预览不消费**。MCP 的 `wechat.get_topic`（包括 `new_only=true`）只读，不清未读；CLI `topic show "…"` 默认也只是浏览；`topic scan` 只做增量归集，不标已读。只有明确执行 `weflow-cli topic show "…" --new` 才会把本次返回的未读项标为已读。想让助手“先看看、别动已读”，就用预览；想“看过了，清掉”，再用 `--new`。

## 为什么工具表比我看到的长？

因为存在三个不同口径：

- **静态定义**：内置助手有 43 个工具定义（含权限与内部控制）；其中 `escalate`、`answer_directly` 是权限/内部控制，不作用户卖点。
- **当前引擎实际可用**：会按配置与隐私裁剪（如 `search_semantic` 需 `dashscopeApiKey`，`get_weread` 需 `wereadApiKey`，`draft_reply` 需 `deepseekApiKey`，`look_at_image` 在 `strict` 且非本地推理时不可用）。
- **MCP 暴露范围**：47 个 = 35 个助手工具派生 + 12 个手写；共用 35、内置独有 8、MCP 专有 12。MCP 使用单独的 `mcp` 记忆上下文，`search_memory` 不等同于读取你的微信身份记忆。

另外，`promises` / `leads` 是 MCP 手写工具，内置助手没有同名专用工具（用 CLI `promises` 或已实现的 `ask`）；MCP 会写本地文件的是 `export_chat` 和 `topic_scan`，需要 `confirm:true` 的是 `who_owes_reply`、`search_chats`、`search_semantic`、`draft_reply`。以 `weflow-cli capabilities --json` 与 [AGENT.md](AGENT.md) 为准。

## 它和 Moect / WeFlow 有什么区别？

| | weflow-cli | Moect | WeFlow |
| --- | --- | --- | --- |
| 形态 | 命令行 + MCP | 桌面 GUI | 桌面 GUI |
| 公众号日报 / 知识库 / MCP | ✅ | ❌ | ❌ |

想要双击就能用的图形界面，选它们；想让聊天记录变成能被脚本和 AI 调用的数据，选这里。
详见 README 的[对比表](../README.md#与同类工具怎么选)。

## 装不上 / 读不到数据时先跑什么？

1. `weflow-cli check --json`：看 `runtime` / `dependencies` / `coverage`（每库 `ready | missing_key | stale_key | incomplete_header | no_databases`）与 `wechatClient.compatibility.verdict`，以及 `configuration.initialized`、`nextSteps`。
   需要按消息分片看可读性/条数/时间范围/解码异常时，加 `--deep`（`databaseStatus`，含 `shard_errors`）；也可以 `weflow-cli storage --db-status --json` 在磁盘盘点里附带同一份结果。只读，可能较慢。
2. 要把问题贴给 AI / Issue：用 `weflow-cli check --report`（已脱敏：不含路径、wxid、密钥）。
3. 对照 [docs/COMPATIBILITY.md](COMPATIBILITY.md) 看你的平台 × 微信版本是否有已验证记录；新版本可能改库结构，`newer-than-verified` 是警告不是承诺。
4. 消息库缺密钥且你配置了 `keyProviders`（默认关闭）：按 `check --json` 的 note 运行 `weflow-cli key-provider resolve --yes`（会先打印再确认；密钥不回显）；否则按 macOS/Linux/Windows 各自的取钥入口（见 [docs/SETUP.md](SETUP.md)）。
5. 本地 HTTP API / daemon 相关问题：`weflow-cli serve --dry-run --token <≥24字符>`、`weflow-cli daemon status --json`；MCP 配置问题用 `weflow-cli mcp-config`。
6. 给 Agent 的提示词示例见 [docs/prompts.md](prompts.md)。

> 敏感操作（`send`、`dbkey`、`capture-passphrase`、`login-wechat`、`logout-wechat`、`listen`、`whitelist`、`blacklist`、`audit`、`evidence`、`evidence-review`、`serve` 等）只按 [SECURITY.md](../SECURITY.md) 与 [SETUP.md](SETUP.md) 的授权边界处理；不要为了排障把配置、身份、token、密钥或聊天原文贴到公开渠道。

## 年度报告怎么生成、能不能直接分享？

推荐先 `--dry-run` 看范围，确认后再 `weflow-cli annual-report 2026 --report-format html --template rich --skip-ai --yes --output output/annual-report-2026.html`（`--skip-ai` 跳过可选 AI 摘要；`--template rich` 带 6 套主题、隐私开关、故事/海报）。`--report-format json` 是纯本地结构化统计，不写文件、不调 AI。年度报告默认显示真实姓名（`--hide-names` 只控制显示，**不脱敏 HTML 内容**）；**报告 HTML 含本地数据**，分享前请使用海报/截图并自行检查，不要把富交互报告当作匿名副本。字段口径、统计校验（`integrity`）、语音/文件/收藏/朋友圈扩展状态见 [docs/ANNUAL_REPORT.md](ANNUAL_REPORT.md)。
