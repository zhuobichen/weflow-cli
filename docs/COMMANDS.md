# 命令参考

**这一页是入口索引与查漏表，不是操作手册。** 参数、边界与排障步骤以 `weflow-cli <命令> --help` 为准（子命令同理）；流程与排障见 [OPERATIONS.md](../OPERATIONS.md)，安全与权限边界见 [SECURITY.md](../SECURITY.md)，安装与取钥的授权步骤见 [SETUP.md](./SETUP.md)。

> 顶层入口、注册路径与工具数会随构建变化：本文按当前 `weflow-cli --help` 与 `capabilities --json` 核对，**不把数量当作稳定契约**。机器可读优先看 `weflow-cli capabilities --json`。
>
> 机器输出：任意命令加 `--json`（或 `--format json`，或设 `WEFLOW_OUTPUT_FORMAT=json`）；`--format text` 覆盖回文本；默认仍是人类文本。下文凡写 `--json` 的地方，判据都是**只解析标准输出里的 JSON**；脚本的进度/警告若混进 stdout，属于缺陷，不应靠截取字符串迁就。

## 按目的选入口

| 你遇到的情况 | 从这里开始 | 下一步 / 边界 |
| --- | --- | --- |
| **一次查清**：“周五交最终版”谁说的？ | `weflow-cli search-messages -q "最终版" --since 30d --json` → `weflow-cli messages "示例群" -n 20 --json` | 先看 `meta.coverage` 与分页；零命中先查时间范围和 `index status`，不凭空白断言“从没说过”。 |
| **复核承诺**：我答应了什么、办了吗？ | `weflow-cli promises --days 30 --talker "联系人A" --json` 或 `weflow-cli ask "我答应过谁什么" --profile offline --json` | 看原话 + 同一事项的后续证据；“收到”不算交付；`ask` 只实现 `promises` / `search_chats` / `stats`，按 `verdict` 读；`awaiting` / `draft` 会调模型，先 `--dry-run`。 |
| **持续跟进**：书展又多了什么？ | `weflow-cli topic create "秋季书展" --keywords "书展"` → `weflow-cli topic scan "秋季书展"` → `weflow-cli topic show "秋季书展"` | 创建、扫描写本地专题文件；`show` 默认不消费，只有 `topic show "秋季书展" --new` 才标已读；MCP `get_topic` 预览不消费；先看来源警告。 |
| **阅读与时间线**：某天日报 / 某号说法变化 | `weflow-cli daily-server --date YYYY-MM-DD --open` · `weflow-cli daily --date YYYY-MM-DD --no-ai` · `weflow-cli timeline --list` | 读取已有日报与生成新日报分开；`daily --no-ai` 仍可能抓网/写盘；`timeline --ai` 才调模型。 |
| **知识图谱**：只记得一篇文章的大意 / 两个概念关系 | `weflow-cli search-index --dry-run` → `weflow-cli search "关键词" --line all` · `weflow-cli chat "问题"` | 先确认索引与数据线；嵌入、重排、生成可能出网；`search_knowledge` 本地无命中且配了 `dashscopeApiKey` 时会把查询词发给 dashscope；`trace_concepts` / `concept_bridges` 在助手与 MCP。 |
| **年报与归档**：导出、续传、年度回顾 | `weflow-cli export "联系人A" html` · `weflow-cli sync status` · `weflow-cli annual-report 2026 --hide-names --skip-ai` | `--append` 不去重；缺片不当完成；年报 HTML 含真实数据，分享前检查；`--hide-names` 只控制显示。 |
| **权限与排障**：装不上、读不到、确认边界 | `weflow-cli check --json` · `weflow-cli check --deep --json` · `weflow-cli check --report` · `weflow-cli capabilities --json` | 看 `configuration.initialized`、`dependencies`、`coverage`、`nextSteps`；检查成功 ≠ 数据可读；敏感管理操作只走 [SECURITY.md](../SECURITY.md) 与 [SETUP.md](./SETUP.md)。 |

## 结果判据（先看这三件事）

命令行“执行成功”和“问题被回答/证据充分”是不同层，别混在一起：

| 你要判断的 | 看什么 | 怎么读 |
| --- | --- | --- |
| 命令是否执行 | `success` 与退出码 | 只说明命令跑了、协议层没失败。 |
| `ask` 是否支持这类问题 | `verdict` + `answer` | `verdict=unimplemented` 且 `answer:null`：问题未实现，按 `note` / `suggest` 换 `weflow-cli search` 等现成命令。 |
| `ask` 是否有证据 | `verdict` + `verified` + `citations` | `verdict=answered` 且 `verified=true` 且带 `citations`：有可回查证据；`verdict=insufficient`：已实现，但没有足够证据，按证据缺口保留未知。 |
| 消息是否读全 | `meta.coverage`、`shards`、`warnings`、`meta.pagination.mayHaveMore` | `partial` / `unverified` 时不能凭空白下“从未”结论；`complete` 也只覆盖本次查询范围。 |
| 缺片是否算完成 | `sync` / `export` 回执 | 分片未读全时 `export` 写盘前拒绝（`EXPORT_COVERAGE_INCOMPLETE`）；`partial` 与未知分开，缺片不当完成。 |

`ask` 的 `--profile`：

- `balanced`（默认）：路由阶段可能把**用户问题**（不含聊天正文）发给已配置的判断服务；判定与组句默认本地。没有配置/调用失败时回落到规则路由。
- `offline`：路由、判定、组句都走本地/规则；**只覆盖已实现路由**，不能承诺整个会话或产品不出网。
- `cloud`：判定与组句也可能把证据块发给已配置的模型。

## 隐私、联网与写盘边界

**只读本地、不联网、不调模型（或明确本地步骤）**：`search-messages`、`messages`、`sessions`、`contacts`、`promises`、`leads`、`bonds`、`today`、`network`、`replay`、`ledger`、`extras`、`media`、`contact-schema`、`fav list`、`sns timeline/users/stats/comments/media`、`storage`（默认只读盘点）、`search --phrase`、`wiki graph`、`wiki lint`、`timeline` 不带 `--ai`、`annual-report --report-format json`、`pdf-notes --ocr local --ocr-only`、`article-notes --refresh-summaries`。其中 `replay` / `wiki graph` / `annual-report` 会写本地 HTML 或文件。

**可能调用模型（先 `--dry-run`，确认后才 `--yes`；MCP 为 `confirm:true`）**：`awaiting`、`draft`、`decide`、`timeline --ai`、`report`（`--no-ai` 关闭 AI）、`review`、`todos extract`、`evidence-review`、`chat-notes`、`user-notes`、`fav-notes`、`article-notes`、`pdf-notes`、`vault tag`、`vault rag`、`pipeline run`（`--no-ai` 可关）、`annual-report` 默认 HTML 版（`--skip-ai` 关闭 AI 总结）、`daily`（`--no-ai` 关闭本次 AI）、`ask`（`balanced` 路由/`cloud` 档）、`agent` / `assistant` / `panel`。这些命令“不替你发消息”**不等于**“不把内容发给生成模型”。

**抓网/写盘/外部服务（不一定调用生成模型）**：`daily`（抓取文章与图片、写日报；`--no-ai` 仍可能联网与写盘；`--dry-run` 只预览、不写）、`read_favorite`（可能取远端正文）、`fetch_article`、`search_public`、`weread`（微信读书服务）、`vault sync`（推送远端）、`vault sync-weread`、`fav-notes`（可能抓文章正文）、`search --fetch-missing`、`pdf-notes --ocr auto|cloud`（本机 OCR 不可用时可能走云端）、`search` / `search-index`（嵌入；`search` 默认重排）、`chat`（筛选后的上下文交给模型）。

**写本地文件**：`export`、`export-batch`、`sync`、`media-export`、`sns export`、`fav export`、`emoji export`、`avatar`、`evidence`、`evidence-review`、`chat-notes`、`user-notes`、`fav-notes`、`article-notes`、`pdf-notes`、`vault init/enrich/notes/tag/sync`、`wiki compile/graph`、`report`、`review`、`annual-report`、`chat-stats`、`daily`、`daily-server`（阅读器状态/笔记）、`topic create/scan/show --new/dismiss/status/delete`、`todos extract/done/undone/rm`、`import qchat`、`daily favorites …`。MCP 侧写本地文件的是 `wechat.export_chat` 与 `wechat.topic_scan`（`capabilities.safety.mcpSurface.writesFiles`）。

**几条容易写错的边界**：

- **`daily` 生成 ≠ `get_daily` 读取**：`daily` 抓取、按需调 AI 并写盘；`daily --no-ai` 只关 AI，仍可能联网/写盘；`daily --dry-run` 只预览、不调用 AI 或写入日报；`daily-server` 与 MCP `wechat.get_daily` 读取已有日报，不会自动生成缺失那天。
- **`search_knowledge`**（内置工具 / MCP）：先查本地概念页；本地无命中且配置 `dashscopeApiKey` 时，会把查询词发给 dashscope 做语义兜底——**MCP 下需显式 `confirm:true`**（不传只查本地并说明会发什么；本机助手路径不需要）；未配置时明确说“未检索语义索引”，不把未查/失败/0 命中压成同一句阴性结论。MCP 里它的 `readOnlyHint` 仍为 `true`，同时 `openWorldHint` 为 `true`。
- **MCP `readOnlyHint` 不代表不联网**：`search_knowledge`（条件式兜底，需 `confirm:true`）、`read_favorite`、`fetch_article`、`search_public`、`get_weread` 会访问外部；`who_owes_reply`、`search_chats`、`search_semantic`、`draft_reply`、`search_knowledge`（仅兜底一步）要求 `confirm:true`（不传时前四个只返回预览、`search_knowledge` 只查本地）；`export_chat`、`topic_scan` 标为 `readOnlyHint:false`，会写本地文件。
- **专题读态**：MCP `wechat.get_topic` 只读预览，不消费未读；CLI `topic show` 默认也不消费；只有 `topic show … --new` 明确标已读。
- **`awaiting` / `draft` / `decide` 不在“只读本地”组**：三者都可能调用已配置的模型；`draft` 默认只出候选文本，`--pick N --send --yes` 才发送。
- **`pdf-notes` 的 OCR**：`--ocr auto` 在本机引擎可用时本地、不可用时可能上云端；`--ocr local` 强制本机；`--ocr-only` 只做识别不调生成模型。

## 全量顶层入口索引

以下按任务分组覆盖当前 CLI 的全部顶层入口（含命令组）。每行第一列保留可搜索的 `weflow-cli <name>` 字面，便于搜索与核对；具体参数以 `--help` 为准。

### 接入与就绪

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli capabilities` | 自动化想知道能做什么、哪些会写盘/出网/要确认？ | `capabilities --json` 看 `safety.mcpSurface`（`writesFiles` / `callsCloudModels` / `requiresConfirm`）；不要只看工具数量。 |
| `weflow-cli setup` | 新设备怎么准备 Python 与运行依赖？ | `setup` 建立 `~/.weflow-cli/venv` 并安装依赖，可能联网；就绪看 `check --json`；排障见 [SETUP.md](./SETUP.md)。 |
| `weflow-cli init` | 当前机器是否完成初始化、数据目录与密钥授权在哪一步？ | 看 `check --json` 的 `configuration.initialized`、`coverage` 与 `nextSteps`；初始化涉及取钥与授权，按 [SETUP.md](./SETUP.md) 与 [SECURITY.md](../SECURITY.md) 执行，本文不展开参数。 |
| `weflow-cli config` | 查看或修改行为配置；哪些值不能公开？ | `config show` 只读查看；改动与密钥管理按 [SECURITY.md](../SECURITY.md) 的边界；不要把配置详情贴到公开渠道。 |
| `weflow-cli check` | 安装后能不能用、读到了什么、下一步做什么？ | `check --json` 看 `configuration.initialized`、`dependencies`、`coverage`、`nextSteps`；`check --deep --json` 额外只读扫描消息分片（每分片状态/条数/时间范围/解码异常/`shard_errors`）；`check --report` 给脱敏结论。**检查成功 ≠ 数据可读。** |

### 一次查清（聊天检索与定位）

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli sessions` | 不记得群名，先找最近会话？ | `sessions` 列出最近会话；空列表与读取失败分开；`--json` 给结构化结果；序号可用于后续命令。 |
| `weflow-cli messages` | 核对某段对话的上下文与原话？ | `messages "示例群" -n 20 --json`；看 `meta.coverage` / `shards` / 分页；最近 N 条可能漏掉更早的命中；不唯一时用 `--non-interactive` 或完整标识。 |
| `weflow-cli search-messages` | 记得关键词、不记得会话，想按时间找候选？ | `search-messages -q "最终版" --since 30d --json`；支持 `--scope`、`--talker`、`--with-text`、`--sort`；纯本地；零命中看 `coverage`；交互终端零命中按覆盖/索引/过滤条件给一条下一步（管道与 JSON 不追加）；`--index-status` 看补充索引，`--build-index` 覆盖纯媒体/文件。 |
| `weflow-cli new-messages` | 上次看完以后有什么新消息？ | `new-messages --since 1h --json`；按时间窗跨会话，带可续传 `cursor`；不是微信未读；读取失败、已知缺片或提前截断时整轮报错且不推进游标（`NEW_MESSAGES_INCOMPLETE`，恢复后按原游标重试；无分片报告的后端在 `coverage.shardReport` 标注 `unavailable`）；`--watch` 持续轮询（JSONL 不掺文案）；窗口/上限/游标边界见 `--help`。 |
| `weflow-cli contacts` | 同名联系人/群/公众号怎么选对人？ | `contacts` 查显示名；区分群、公众号与联系人；条目数不是好友数；可 `--export csv|md|json`（产物不含 wxid）。 |
| `weflow-cli extras` | 群里主要分享什么文件、小程序、红包转账？ | `extras files` / `extras money` / `extras mini`；只读本地；`--days`；不做内容语义判断。 |

### 复核承诺与持续跟进

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli promises` | 我说过要给谁做什么、后来做了没有？ | 规则判定、本地只读；给原话与同一事项后续；“没有看到交付证据”保留未知，不写成“没做”；不是送达/履约证明。MCP 对应手写工具 `wechat.promises`。 |
| `weflow-cli ask` | 需要按原话核对承诺、聊天或统计？ | **离线取证轻路径**：不共享助手记忆/配额、不走助手工具循环；当前只实现 `promises` / `search_chats` / `stats`；按 `success`、`verdict`、`answer`、`verified`、`citations` 读；未实现路由给 `note` / `suggest`；`--profile offline` 只覆盖已实现路由。要连续对话/记忆/工具用 `agent` 或 `assistant`（见 [AGENT.md](./AGENT.md)）。 |
| `weflow-cli leads` | 聊天里出现了报价/采购/合作/需求信号？ | 规则判定、本地只读；带原话与跟进状态；分数不是成交概率；不自动触达、不做用户画像。MCP 对应手写工具 `wechat.leads`。 |
| `weflow-cli awaiting` | 谁在等我回话、可能漏回了谁？ | 读取聊天正文并调用已配置的判断模型；先 `--dry-run` 看范围/字符数，确认后才 `--yes`；候选需核实；不把“收到”当已交付。 |
| `weflow-cli draft` | 帮我起草回复，但别替我发送？ | 判断 + 生成模型；先 `--dry-run`；默认只出候选文本；**只有** `--pick N --send --yes` 才真的发送；风险高时可拒绝给草稿。 |
| `weflow-cli todos` | 已记录的待办、提取与状态更新？ | `todos list` 只读；`todos extract` 会调 AI 写待办（先 `--dry-run`，确认 `--yes`）；`done` / `undone` / `rm` 是本地状态修改，显式确认；与 `promises` 的候选分开。 |
| `weflow-cli topic` | 围绕一件正在推进的事，跨来源持续跟进？ | `topic create` / `list` / `scan` / `show` / `dismiss` / `status` / `delete`；`scan` 写本地专题文件；`show` 默认不消费，`--new` 才标已读；先看来源警告；MCP `get_topic` 预览不消费、`topic_scan` 会写盘。 |

### 阅读、回顾与年报

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli daily` | 集中读某天的公众号订阅、生成日报？ | 生成会抓取、按需调 AI、写盘；`--no-ai` 只关 AI（仍可能抓网/写盘）；`--dry-run` 只预览；`--yesterday` 补昨天；本次步骤成功且产物非空才算完整，来源状态分开显示（`cleanup` 失败单独告警）；读已有日报用 `daily-server` / MCP `get_daily`。 |
| `weflow-cli daily-server` | 已有日报想重新打开阅读器？ | `daily-server --date YYYY-MM-DD --open`；只读已有日报，不重新抓取、不自动生成；启动需 `--dry-run` 预览、`--yes` 确认；`--status` 看运行状态。只绑 `127.0.0.1`；校验 `Host`（只认 `localhost:<port>` / `127.0.0.1:<port>` / `[::1]:<port>`，缺失或伪造 403，防 DNS rebinding）与浏览器来源（外来 `Origin`、`Sec-Fetch-Site` 为 cross-site/same-site、外部 `Referer` 都 403；同源与无浏览器头的本机客户端照常）；`/proxy` 只代理公众号图片域（`*.qpic.cn` / `*.qlogo.cn`），先解析并**固定**公网 IP 再连接，只接受 `image/*` 且文件头为 JPEG/PNG/GIF/WebP，拒绝重定向/HTML/SVG/超大响应；响应 `no-store` + `nosniff`。直接运行 `scripts/fav_server.py --token[=<值>]` 可开可选本机令牌（默认关闭，不影响已有书签/旧 HTML）。 |
| `weflow-cli fav-server` | 旧版收藏阅读器兼容入口？ | 新文档统一指向 `daily-server`；保留兼容，不新增宣传入口。 |
| `weflow-cli weread` | 读书笔记、书架、阅读统计？ | `weread shelf|stats|notes|search|book|review|discover|profile`；需 `wereadApiKey`，会访问微信读书服务；与公众号统计/日报分开。 |
| `weflow-cli sns` | 回看朋友圈、评论点赞或归档导出？ | `sns timeline` / `users` / `stats` / `comments` / `media` / `export`；仅本地已缓存动态；`sns export` 写 HTML/JSON/CSV/MD；`sns capture-key` 属敏感取钥，边界见 [SECURITY.md](../SECURITY.md)。 |
| `weflow-cli fav` | 记得收藏过却找不到？ | `fav list` / `fav export markdown|json|csv`；读本地 `favorite.db`；微信收藏与日报阅读器里的“收藏”互不相通；`fav set-key` 属敏感口令配置，边界见 [SETUP.md](./SETUP.md)。 |
| `weflow-cli timeline` | 同一公众号对某件事的说法有变化吗？ | `timeline --list` 看存了哪些号，`timeline --source "示例号"` 按时间核对原文与日期；同名要手动排除；`--ai` 才让模型总结，不带 `--ai` 本地只读。 |
| `weflow-cli daily-stats` | 哪些公众号发得多、哪些进入日报？ | `daily-stats --days 30`；口径是推送数与日报处理数，**不是**真实阅读时长。 |
| `weflow-cli review` | 复盘读过什么、生成学习日报？ | 会调用 AI 并写本地；先 `--dry-run` 预览，确认 `--yes`；与 `daily` 的“当天订阅”分开。 |
| `weflow-cli report` | 需要某月工作回顾？ | 默认 AI 分析；`--no-ai` 只统计；`--dry-run` 预览、`--yes` 确认；区分汇总与原话。 |
| `weflow-cli chat-stats` | 想看个人消费概况？ | 本地支付 + 转账统计并写报告；`--dry-run` / `--yes`；来源与统计范围有限，不作为对账凭证。 |
| `weflow-cli bonds` | 一段时间里谁和我联系变少了？ | 只讲互动频率与渠道单一性，避免情感推断；只读本地、不联网、不调模型。 |
| `weflow-cli today` | 往年今天在聊什么？ | `today --years 1,3,5`；历史缺失不代表当天没有聊天；只读本地。 |
| `weflow-cli network` | 我和某人有哪些共同群、谁能引荐？ | `network --groups` / `--with "联系人A"` / `--intro "联系人A"`；只用可见关系线索，不替人背书、不代替同意。 |
| `weflow-cli ledger` | 红包与转账流水复盘？ | 读 `general.db`；红包表无时间/金额列，只给先后与原始状态，不做财务结论。 |
| `weflow-cli annual-report` | 一年里聊天与阅读如何变化？ | 本地统计 + HTML；默认 HTML 在配置了 AI 时可能把统计摘要发给服务（`--skip-ai` 关闭）；`--report-format json` 纯本地、不写文件、不调 AI；`--hide-names` 只控制显示，HTML 仍可能含真实数据。 |

### 归档、导出与证据

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli export` | 把已确认的会话留下来？ | `export "联系人A" <json|txt|html|excel|markdown|csv|jsonl>`；`--media` / `--contract weflow-v1`；JSONL 的 `--incremental` / `--resume` / `--append` / `--retry-media`（单独补媒体只补已有行、不追加，并同步检查点摘要）；`--append` 不去重；分片未读全时写盘前拒绝；`--zip` 分页 HTML 打包本次全部分页；同名显示名的不同会话不互相覆盖（冲突时文件名追加稳定短标识）。 |
| `weflow-cli export-batch` | 多会话归档时哪几项失败了？ | `export-batch html --batch "联系人A,联系人B"`；逐项失败隔离，可 `--zip`（省略 `-o` 时从实际产物路径取目录）；`--all` 读取会话列表失败时非零退出并返回 `READ_FAILED`（不再报 0 个会话成功），真实空列表仍成功，`--max` 截断保留；先明确范围与输出目录；汇总区分成功/失败与成功项中覆盖待核数（`pendingCoverage`）。 |
| `weflow-cli sync` | 昨天同步到哪里、覆盖是否可信？ | `sync run` 记录检查点；`sync status` / `sync verify` 核对已有覆盖；`sync cursor-probe` 看稳定增量游标还差什么；`partial` 与未知分开，缺片不当完成。 |
| `weflow-cli media-export` | 备份已授权会话的本机媒体？ | 解 `.dat` 图、复制视频；按 `--since`/`--until` 或 `--talker` 限定；未缓存/缺少/成功分开计数；本地只读源、写出到输出目录。 |
| `weflow-cli emoji` | 想归档表情包？ | `emoji export` 按专辑导出；仅本地可得的范围；未缓存/无 seed 如实说明。 |
| `weflow-cli avatar` | 导出授权通讯录时的头像？ | `avatar` / `--list` / `--all`；读 `head_image.db`；头像本体在本地库；导出文件注意隐私范围。 |
| `weflow-cli evidence` | 需要保存原始线索、哈希与保全说明？ | 写本地证据包，含原始消息；**仅授权场景**，保密与法律边界见 [SECURITY.md](../SECURITY.md)；不进入演示与公开材料。 |
| `weflow-cli evidence-review` | 需要用 AI 梳理争议线索？ | 会调用 AI 处理敏感材料，需显式 `--allow-cloud` / 确认；不提供法律结论；仅授权场景，边界见 [SECURITY.md](../SECURITY.md)。 |

### 知识库、插件与 AI 助手

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli wiki` | 概念页聚合、离线图谱与知识库体检？ | `wiki compile` 聚合概念页；`wiki graph --open` 生成离线图谱；`wiki lint` 查断链/孤儿/空页/同名；本地处理。 |
| `weflow-cli vault` | 阅读与聊天材料放进 Obsidian Vault？ | `vault init` / `sync` / `enrich` / `notes` / `tag` / `search` / `rag` / `sync-weread` / `promote`；`sync` 推远端、`tag`/`rag` 调模型、`sync-weread` 请求微信读书；写/同步/AI 均先 `--dry-run`、再 `--yes`。 |
| `weflow-cli search` | 只记得意思，如何找到旧材料？ | 先 `search-index` 建索引；`--line wiki|chat|all`；嵌入与默认重排可能访问云端；`--phrase` 纯本地精确短语；`--dry-run` 预览、`--yes` 确认；`--fetch-missing` 才会抓远端正文。 |
| `weflow-cli chat` | 基于已建知识库问答？ | `chat "问题" --line all`；筛选后的上下文会交给模型；先 `--dry-run`，确认 `--yes`；交互模式不可由机器启动；与 `ask`、`agent` 分工见 [AGENT.md](./AGENT.md)。 |
| `weflow-cli chat-notes` | 把最近一段会话整理成知识卡？ | 会发给生成模型（先 `--dry-run`，确认 `--yes`）；`--transcribe-voice` 用本机识别；只写本地文件、不替你发消息。 |
| `weflow-cli user-notes` | 自己写的笔记如何长成知识卡？ | 原笔记只读；会发给生成模型（`--dry-run` / `--yes`）；原稿与派生卡片分开，`wiki compile` 再聚合。 |
| `weflow-cli fav-notes` | 把微信收藏文章整理成知识卡？ | 可能联网抓正文，再把正文发给生成模型；`--dry-run` 预览会抓几条，确认 `--yes`；默认增量、`--refresh` 重做。 |
| `weflow-cli article-notes` | 从已有阅读笔记提炼概念？ | 会发给生成模型（`--dry-run` / `--yes`）；`--refresh-summaries` 是本地步骤、不调模型；只写本地、不发送消息。 |
| `weflow-cli pdf-notes` | 把 PDF 变知识卡？ | 本机 OCR 与生成模型分开：`--ocr auto` 可能云端、`--ocr local` 强制本机、`--ocr-only` 只识别不调生成模型；`--dry-run` / `--yes`；只写本地。 |
| `weflow-cli pipeline` | 一键跑 `biz_daily → classify → wiki compile`？ | `pipeline run` 默认涉及抓取、写盘与可选 AI；先 `--dry-run`（预览与执行共用同一份计划）；`--no-ai` 可关 AI；`--with-vault` / `--with-wiki` 才写 Vault/概念页；`--json` 的 `steps` 逐项区分完成/失败/跳过/未请求，`cleanup` 失败单独带出并告警。 |
| `weflow-cli decide` | 已有应用需要一个 state + 一批问题的判断原语？ | 显式确认后才把 state 发给已配置的决策模型；`--dry-run` 只校验请求；不暴露为 MCP 工具，避免远端驱动本机外发任意文本；边界见 [SECURITY.md](../SECURITY.md)。 |
| `weflow-cli assistant` | 需要常驻守护进程、微信消息通道或本机面板？ | `assistant status` 先看运行态；`start` / `run` 需显式确认 `--yes`（先 `--dry-run`）；`assistant memory` 看/重建记忆桶；本地数据、模型、消息通道登录、守护进程是四件分别确认的事，详见 [AGENT.md](./AGENT.md)。 |
| `weflow-cli agent` | 想按自己的习惯连续追问、跨天接续？ | `agent --dry-run --json` 先看引擎、记忆桶、场景；无需先开守护进程；与面板/微信走同一套编排策略（`assistantOrchestration.ts`，配额/工具裁剪/判断层/强制工具回炉/trace 单点在 `AssistantService`）；同桶共享记忆/场景，配额与串行队列按进程独立；实际工具随配置/隐私裁剪，详见 [AGENT.md](./AGENT.md)。 |
| `weflow-cli panel` | 不习惯终端，想用本机窗口？ | `panel --status` / `--dry-run` 先看；打开窗口需 `--yes`；依赖本机入口/守护进程；与 `agent` 同桶共享记忆/场景，详见 [AGENT.md](./AGENT.md)。 |
| `weflow-cli scene` | 怎样让同一会话保持固定答题格式？ | `scene list` / `show` / `add` / `bind` 等；本机提示词预设；区分临时选择与长期绑定；与记忆桶/配额边界见 [AGENT.md](./AGENT.md)。 |
| `weflow-cli skill` | 本机技能包怎么查、怎么体检？ | `skill list` / `show` / `check`；只扫本机技能目录；与 `plugin`（外部 MCP 插件）不同。 |
| `weflow-cli plugin` | 是否已有可复用的 MCP 工具插件？ | `plugin list` / `doctor` 先看；插件进程外运行、默认每次调用需 `confirm`；`plugin trust` 是人工决定；见 [PLUGIN.md](./PLUGIN.md) 与 [SECURITY.md](../SECURITY.md)。 |
| `weflow-cli mcp` | 要启动 MCP Server（stdio 或本机 HTTP）？ | 工具表、读写/确认/外发边界见 [MCP.md](./MCP.md)；先 `mcp-config` 接入；stdio 不要暴露到网络；本机 HTTP 要 token。 |
| `weflow-cli mcp-config` | [常用客户端配置](MCP-CLIENTS.md) · 已有 DSH 等宿主怎么接？ | 先确认客户端能力；输出配置并先只列工具；写文件需 `--dry-run` 预览、`--yes` 确认；不把本机标识/路径贴到公开渠道。 |

### 安全、通道与受限入口

> 这些入口涉及取钥、账号通道、对外发送或权限变更。这里只给**权限边界与安全文档入口**，不提供操作步骤；仅在本人设备、明确授权与受控排障场景使用。

| 入口 | 权限边界 / 安全文档入口 |
| --- | --- |
| `weflow-cli capture-passphrase` | Linux/macOS 捕获共享口令，涉及提权与登录态；仅授权场景，边界见 [SECURITY.md](../SECURITY.md)，流程见 [SETUP.md](./SETUP.md)。 |
| `weflow-cli dbkey` | 从运行中的微信进程提取数据库密钥；仅本人设备与授权场景；不提供步骤，见 [SECURITY.md](../SECURITY.md) 与 [OPERATIONS.md](../OPERATIONS.md)。 |
| `weflow-cli scan` | 扫描本机微信数据目录中的账号；输出做脱敏摘要，仅受控排障使用。 |
| `weflow-cli login-wechat` | 微信消息通道扫码登录，获取收发权限；与本地读库是两件事；默认拒绝所有来信，需白名单；仅授权场景。 |
| `weflow-cli logout-wechat` | 退出消息通道登录并清除通道状态；状态变更，需显式确认；仅授权场景。 |
| `weflow-cli listen` | 前台监听微信消息；需人工前台确认；默认拒绝所有来信；仅授权场景。 |
| `weflow-cli whitelist` | 白名单：数据可见与收发权限；同名歧义不猜；与 `readVisibility` 不同；边界见 [SECURITY.md](../SECURITY.md)。 |
| `weflow-cli blacklist` | 黑名单：拒绝优先，优先级高于白名单；仅授权场景；边界见 [SECURITY.md](../SECURITY.md)。 |
| `weflow-cli audit` | 发送审计：记录所有 `send` 尝试；日志查询与清除分开；仅本人审计。 |
| `weflow-cli send` | 真实对外发送文本/图片/文件；必须明确授权、显式确认，带速率限制；**不进入演示、内置助手或 MCP 工具面**；边界见 [SECURITY.md](../SECURITY.md)。 |

### 维护与进阶（低频 / 内部评测 / 探针 / 迁移）

> 这些入口低频、面向维护/排障/探针/内部评测或数据迁移；首次使用与日常任务不需要它们。路径、参数与兼容性与以前完全一致，下方命令表照常列出。

| 入口 | 适用问题 | 下一步 / 边界 |
| --- | --- | --- |
| `weflow-cli project-graph` | 改代码前想查依赖影响面？ | `project-graph --impact <模块>` 看传递影响面；`--deps <模块>` / `--summary` 给直接依赖与全局结构；只读源码。 |
| `weflow-cli contact-schema` | 维护者排查联系人字段？ | 只解已验证的 `ext_buffer` 字段，未识别原样标注；本地只读；不进新手路径。 |
| `weflow-cli media` | 已知媒体标识，想定位本地缓存？ | `media --md5 <前缀>` / `--type image|file|video`；读 `hardlink.db` 直接对路径；未缓存直说；不扫目录。 |
| `weflow-cli storage` | 微信占了多少空间、哪些缓存可清？ | 默认只读盘点；`--top` 列图片缓存大户；`--clean-plan` 只预览、`--clean-execute --yes` 可逆移入隔离区；`--list` / `--restore` 管理隔离区；`--db-status` 看消息分片深度状态；不碰 `db_storage` 与 `*.db`。 |
| `weflow-cli cache` | 重复查询慢，如何判断/清理数据库缓存？ | `cache status` / `cache list` 先看；`cache enable` 需环境变量 `WEFLOW_CACHE_ENABLED=1`；清理属本地写操作，边界见 [SECURITY.md](../SECURITY.md) 与 [OPERATIONS.md](../OPERATIONS.md)。 |
| `weflow-cli index` | 图片/文件消息搜不到，或想管理补充索引？ | `index status` 看增量/过期/跳过分片；`index build` 建立或增量更新；`--force` 全量重建；索引是本地明文缓存，路径与权限见 [OPERATIONS.md](../OPERATIONS.md)。 |
| `weflow-cli search-index` | 语义索引是否就绪、要不要重建？ | `--dry-run` 预览；`--full` 全量重建；`--phrase` 只建本地精确短语索引（不调用向量服务）；嵌入会访问云端向量服务，`--yes` 确认。 |
| `weflow-cli import` | 已有 qchat-cli 等外部聊天导出，如何纳入本地知识管道？ | `import qchat` 先 `--dry-run` 看文件/会话/条数，再 `--yes` 写入 `output/imports/qq/`（按 messageId 去重）；`import list` / `import show` 读回验证。 |
| `weflow-cli replay` | 关系网络随时间怎么变化？ | 按月生成单文件 HTML（默认 `output/replay.html`）；本地离线、不调模型；独立 HTML 可能携带个人信息，分享前检查。 |
| `weflow-cli serve` | 已有本机应用要只读查询数据？ | 只读 HTTP API + SSE：必须 Bearer 令牌、只绑回环；路由与鉴权见 [HTTP_API.md](./HTTP_API.md)，权限边界见 [SECURITY.md](../SECURITY.md)。 |
| `weflow-cli daemon` | 连续读取慢时是否值得常驻加速？ | `daemon status` / `daemon start` / `daemon stop`；只执行白名单只读脚本，与 `assistant` 不是一回事；`WEFLOW_DAEMON=0` 关闭；详见 [OPERATIONS.md](../OPERATIONS.md)。 |
| `weflow-cli key-provider` | 取钥 provider 插件层，默认关闭；仅本地、显式调用；配置与边界见 [SECURITY.md](../SECURITY.md) 与 [OPERATIONS.md](../OPERATIONS.md)。 |
| `weflow-cli assistant eval` · `weflow-cli assistant rsi` | 维护者要跑内置助手评测，或找下一个该修的 harness 机制？ | 真模型、假数据，会调用已配置模型并消耗配额；`eval` 分维度打分 + 稳定性 + 基线对比，`rsi` 评测 → 失败分桶 → 指出下一个该修的机制（D-170）；不进普通用户路径，详见 [AGENT.md](./AGENT.md)。 |

## 注册路径查漏表

按当前构建的注册路径（含命令组与其子命令）整理，用于查漏与搜索。`†` 为受限入口：只作权限边界索引，操作边界见 [SECURITY.md](../SECURITY.md)。路径随构建变化；子命令参数以 `weflow-cli <路径> --help` 为准。

| 顶层 | 注册路径 |
| --- | --- |
| `capabilities` | `weflow-cli capabilities` |
| `setup` | `weflow-cli setup` |
| `init` | `weflow-cli init` |
| `config` | `weflow-cli config` · `weflow-cli config show` · `weflow-cli config set` · `weflow-cli config set-env` · `weflow-cli config clear` · `weflow-cli config forget-keys` |
| `sessions` | `weflow-cli sessions` |
| `cache` | `weflow-cli cache` · `weflow-cli cache status` · `weflow-cli cache enable` · `weflow-cli cache disable` · `weflow-cli cache clear` · `weflow-cli cache list` · `weflow-cli cache prune` |
| `ledger` | `weflow-cli ledger` |
| `avatar` | `weflow-cli avatar` |
| `sync` | `weflow-cli sync` · `weflow-cli sync run` · `weflow-cli sync status` · `weflow-cli sync verify` · `weflow-cli sync cursor-probe` |
| `contact-schema` | `weflow-cli contact-schema` |
| `contacts` | `weflow-cli contacts` |
| `extras` | `weflow-cli extras` · `weflow-cli extras money` · `weflow-cli extras mini` · `weflow-cli extras files` |
| `storage` | `weflow-cli storage` |
| `project-graph` | `weflow-cli project-graph` |
| `messages` | `weflow-cli messages` |
| `new-messages` | `weflow-cli new-messages` |
| `topic` | `weflow-cli topic` · `weflow-cli topic create` · `weflow-cli topic list` · `weflow-cli topic scan` · `weflow-cli topic show` · `weflow-cli topic dismiss` · `weflow-cli topic status` · `weflow-cli topic delete` |
| `agent` | `weflow-cli agent` |
| `emoji` | `weflow-cli emoji` · `weflow-cli emoji export` |
| `export` | `weflow-cli export` |
| `export-batch` | `weflow-cli export-batch` |
| `evidence` | `weflow-cli evidence` † |
| `evidence-review` | `weflow-cli evidence-review` † |
| `dbkey` | `weflow-cli dbkey` † |
| `scan` | `weflow-cli scan` † |
| `logout-wechat` | `weflow-cli logout-wechat` † |
| `login-wechat` | `weflow-cli login-wechat` † |
| `whitelist` | `weflow-cli whitelist` · `weflow-cli whitelist add` · `weflow-cli whitelist rm` · `weflow-cli whitelist clear` · `weflow-cli whitelist list` † |
| `blacklist` | `weflow-cli blacklist` · `weflow-cli blacklist add` · `weflow-cli blacklist rm` · `weflow-cli blacklist clear` · `weflow-cli blacklist list` † |
| `audit` | `weflow-cli audit` · `weflow-cli audit list` · `weflow-cli audit stats` · `weflow-cli audit clear` † |
| `media-export` | `weflow-cli media-export` |
| `sns` | `weflow-cli sns` · `weflow-cli sns timeline` · `weflow-cli sns users` · `weflow-cli sns stats` · `weflow-cli sns comments` · `weflow-cli sns media` · `weflow-cli sns capture-key` † · `weflow-cli sns export` |
| `fav` | `weflow-cli fav` · `weflow-cli fav list` · `weflow-cli fav export` · `weflow-cli fav set-key` † |
| `listen` | `weflow-cli listen` † |
| `serve` | `weflow-cli serve` † |
| `index` | `weflow-cli index` · `weflow-cli index status` · `weflow-cli index build` · `weflow-cli index clear` |
| `daemon` | `weflow-cli daemon` · `weflow-cli daemon start` · `weflow-cli daemon stop` · `weflow-cli daemon status` |
| `key-provider` | `weflow-cli key-provider` · `weflow-cli key-provider status` · `weflow-cli key-provider resolve` † |
| `send` | `weflow-cli send` † |
| `report` | `weflow-cli report` |
| `vault` | `weflow-cli vault` · `weflow-cli vault init` · `weflow-cli vault sync` · `weflow-cli vault enrich` · `weflow-cli vault notes` · `weflow-cli vault tag` · `weflow-cli vault search` · `weflow-cli vault rag` · `weflow-cli vault sync-weread` · `weflow-cli vault promote` · `weflow-cli vault promote ideas` · `weflow-cli vault promote all` |
| `wiki` | `weflow-cli wiki` · `weflow-cli wiki compile` · `weflow-cli wiki graph` · `weflow-cli wiki lint` |
| `pipeline` | `weflow-cli pipeline` · `weflow-cli pipeline run` |
| `chat-stats` | `weflow-cli chat-stats` |
| `review` | `weflow-cli review` |
| `fav-server` | `weflow-cli fav-server` |
| `weread` | `weflow-cli weread` · `weflow-cli weread shelf` · `weflow-cli weread stats` · `weflow-cli weread notes` · `weflow-cli weread search` · `weflow-cli weread book` · `weflow-cli weread review` · `weflow-cli weread discover` · `weflow-cli weread profile` |
| `search` | `weflow-cli search` |
| `search-index` | `weflow-cli search-index` |
| `chat` | `weflow-cli chat` |
| `annual-report` | `weflow-cli annual-report` |
| `decide` | `weflow-cli decide` |
| `awaiting` | `weflow-cli awaiting` |
| `draft` | `weflow-cli draft` |
| `chat-notes` | `weflow-cli chat-notes` |
| `user-notes` | `weflow-cli user-notes` |
| `fav-notes` | `weflow-cli fav-notes` |
| `article-notes` | `weflow-cli article-notes` |
| `pdf-notes` | `weflow-cli pdf-notes` |
| `todos` | `weflow-cli todos` · `weflow-cli todos extract` · `weflow-cli todos list` · `weflow-cli todos done` · `weflow-cli todos undone` · `weflow-cli todos rm` · `weflow-cli todos remind` |
| `daily` | `weflow-cli daily` · `weflow-cli daily favorites` · `weflow-cli daily favorites sync` · `weflow-cli daily favorites add` · `weflow-cli daily favorites remove` |
| `skill` | `weflow-cli skill` · `weflow-cli skill list` · `weflow-cli skill show` · `weflow-cli skill check` |
| `plugin` | `weflow-cli plugin` · `weflow-cli plugin list` · `weflow-cli plugin add` · `weflow-cli plugin remove` · `weflow-cli plugin enable` · `weflow-cli plugin disable` · `weflow-cli plugin trust` · `weflow-cli plugin untrust` · `weflow-cli plugin doctor` · `weflow-cli plugin run` |
| `scene` | `weflow-cli scene` · `weflow-cli scene list` · `weflow-cli scene show` · `weflow-cli scene add` · `weflow-cli scene remove` · `weflow-cli scene enable` · `weflow-cli scene disable` · `weflow-cli scene bind` · `weflow-cli scene unbind` |
| `assistant` | `weflow-cli assistant` · `weflow-cli assistant start` · `weflow-cli assistant stop` · `weflow-cli assistant status` · `weflow-cli assistant memory` · `weflow-cli assistant log` · `weflow-cli assistant trace` · `weflow-cli assistant eval` · `weflow-cli assistant rsi` · `weflow-cli assistant run` |
| `panel` | `weflow-cli panel` |
| `search-messages` | `weflow-cli search-messages` |
| `daily-stats` | `weflow-cli daily-stats` |
| `bonds` | `weflow-cli bonds` |
| `today` | `weflow-cli today` |
| `network` | `weflow-cli network` |
| `promises` | `weflow-cli promises` |
| `ask` | `weflow-cli ask` |
| `leads` | `weflow-cli leads` |
| `media` | `weflow-cli media` |
| `replay` | `weflow-cli replay` |
| `timeline` | `weflow-cli timeline` |
| `daily-server` | `weflow-cli daily-server` |
| `mcp` | `weflow-cli mcp` |
| `mcp-config` | `weflow-cli mcp-config` |
| `check` | `weflow-cli check` |
| `import` | `weflow-cli import` · `weflow-cli import qchat` · `weflow-cli import list` · `weflow-cli import show` |
| `capture-passphrase` | `weflow-cli capture-passphrase` † |

## 常用命令与参数

### 环境与配置

| 目标 | 命令 |
| --- | --- |
| 检查环境与配置 | `weflow-cli check` · `check --deep --json`（额外只读扫描消息分片：每片状态/条数/时间范围/解码异常/`shard_errors`）· `check --report`（脱敏结论）· `weflow-cli config show` |
| 一条命令装 Python 依赖 | `weflow-cli setup`（建自管的 `~/.weflow-cli/venv`） |
| 初始化与授权 | 入口是 `weflow-cli init`；参数、授权与失败边界按 [SETUP.md](./SETUP.md) / [SECURITY.md](../SECURITY.md)，不在本页展开 |
| 版本与能力清单 | `weflow-cli capabilities --json` |
| 本地 HTTP API | `weflow-cli serve`（只读 `/api/v1`，必须 Bearer 令牌、只绑回环；路由与鉴权见 [HTTP_API.md](./HTTP_API.md)） |
| 机器输出格式 | 任意命令加 `--format json`（等价于 `--json`）或设 `WEFLOW_OUTPUT_FORMAT=json`；`--format text` 覆盖回文本；默认仍是人类文本，`yaml` 暂未支持 |

### 聊天记录

| 目标 | 命令 |
| --- | --- |
| 浏览 | `weflow-cli sessions` · `messages <联系人>` · `contacts` |
| 新消息 | `weflow-cli new-messages --since 1h --json`（跨会话；带 cursor；`--watch` 轮询；`--talker` 限定会话；`--json` 下 watch 输出 JSONL） |
| 取钥 provider（默认关闭） | `weflow-cli key-provider status` · `key-provider resolve --dry-run --yes`（显式运行 provider 链并加密写入配置；边界见 [SECURITY.md](../SECURITY.md) 与 [NT_DATABASES.md](./NT_DATABASES.md)） |
| 本地 daemon | `weflow-cli daemon start` · `daemon status` · `daemon stop`（常驻进程复用模块/媒体索引缓存；只执行白名单只读脚本；状态文件 `~/.weflow-cli/daemon.json` 0600；`WEFLOW_DAEMON=0` 关闭；MCP 启动默认后台预热） |
| 补充索引（FTS5） | `weflow-cli index status` · `index build [--force]` · `index clear`（覆盖微信 FTS 漏掉的纯媒体/文件消息；按分片 mtime/size/WAL 增量并清理消失分片；索引在 `~/.weflow-cli/search-index.db`，权限 0600，`WEFLOW_INDEX_DIR` 可改目录） |
| 导出 | `weflow-cli export <联系人> <json\|txt\|html\|excel\|markdown\|csv\|jsonl>` · `--media` 一并落盘图片/文档/语音原音频（SILK→WAV）到 `<会话>_assets` · **jsonl** 支持 `--incremental`（检查点）、`--resume`（续传，校验 sha256/from/to）、`--append`（只追加、**不去重**）、`--retry-media`（用媒体清单补已有行） |
| 联系人导出 | `weflow-cli contacts --export csv\|md\|json --out <目录>`（产物不含 wxid） |
| 同步检查点 | `weflow-cli sync run <联系人> --since <日期>` · `sync status` · `sync verify` · `sync cursor-probe`（离稳定增量游标还差什么） |
| 媒体精确定位 | `weflow-cli media --md5 <前缀>` · `--type image\|file\|video`（读 `hardlink.db`，md5 直接对到本地路径，不扫目录） |
| 媒体缓存解密导出 | `weflow-cli media-export [--since YYYY-MM] [--until YYYY-MM]`（解 `msg/attach` 的 .dat 图、复制视频）· `--talker <会话>` 只导一个会话的残留图片（聊天已删、缓存还在时找回；此模式只导图） |
| 磁盘占用盘点 | `weflow-cli storage`（按类别统计微信数据目录占用，只读不写不联网；默认只 stat，`--top` 反查名字时只读开库）· `--top N` 列图片缓存最大的 N 个会话 · `--save <快照>` 存盘点 · `--diff <旧快照>` 看增量 · `--db-status` 额外输出消息分片深度状态（`databaseStatus`） |
| 缓存清理（可逆） | `weflow-cli storage --clean-plan`（只预览：`cache/` 下超过 `--older-than` 天的文件，默认 30 天）· `--clean-execute --yes`（移入 `~/.weflow-cli/quarantine/<id>/`，可还原）· `--include-attach` 才纳入 `msg/attach` 的 `_t.dat` · `--list` 列隔离区 · `--restore <id\|latest>` 还原 · 永不碰 `db_storage`/`*.db` |
| 联系人头像 | `weflow-cli avatar <联系人>` · `avatar --list` · `avatar --all`（读 `head_image.db`，头像本体在库里，清理缓存不丢） |
| 建补充索引（覆盖纯媒体/文件） | `weflow-cli search-messages --build-index` · `--index-status`；需要稳定的结构化输出时用 `weflow-cli index build --json` / `weflow-cli search-messages --index-status --json` |
| 关键词检索 | `weflow-cli search-messages -q "关键词" [--since 30d] [--scope chatroom] [--talker "群名"] [--with-text] [--with-media] [--expand-forward]`（纯本地，不出网） |

### 规则判定与回顾（只读本地，不联网、不调模型）

| 目标 | 命令 |
| --- | --- |
| 关系温度 | `weflow-cli bonds`（谁在冷却、谁在变热、谁只有微信这一条线） |
| 我说过要给谁做什么 | `weflow-cli promises --days 180`（带回原话与后续证据，规则判定） |
| 聊天里的生意线索 | `weflow-cli leads --days 60 --min-score 4`（报价/采购/合作/需求信号，带原话与「我回过没有」；分数不是成交概率） |
| 那年今日 | `weflow-cli today --years 1,3,5` |
| 人脉图谱 | `weflow-cli network --groups` · `--with <名字>`（共同群）· `--intro <名字>`（谁能引荐） |
| 某号观点演变 | `weflow-cli timeline --list` · `--source <公众号名>`（`--ai` 才调模型；不带 `--ai` 本地只读） |
| 关系网络时间重放 | `weflow-cli replay`（按月展开，可播放的单文件 HTML；看哪条边断了，不只是图变大） |
| 红包与转账流水 | `weflow-cli ledger --days 365`（读 `general.db`；红包表无时间/金额列，只给先后与原始状态，不翻译语义） |
| 内容类型汇总 | `weflow-cli extras money`（转账/红包：收付几笔、给了谁）· `extras mini`（小程序分享）· `extras files`（文件/聊天记录卡片）；均 `--days N --json`，只读本地 |

### 会调用模型或访问外部服务的命令

| 命令 | 出境/联网内容 | 确认方式 |
| --- | --- | --- |
| `weflow-cli awaiting` | 聊天正文发给已配置的判断模型 | 先 `--dry-run`，`--yes` 确认；候选须核实 |
| `weflow-cli draft` | 对话发给判断 + 生成模型；`--send` 时真实发送 | `--dry-run` 预览；默认只出文本；发送需 `--pick N --send --yes` |
| `weflow-cli decide` | `state` 发给已配置的决策模型 | `--dry-run` 校验；`--yes` 确认 |
| `weflow-cli timeline --ai` | 文章标题/摘要发给模型做观点总结 | 不带 `--ai` 不调模型；需 API key |
| `weflow-cli report` | 默认 AI 分析；`--no-ai` 只统计 | `--dry-run` / `--yes` |
| `weflow-cli review` | AI 学习日报 | `--dry-run` / `--yes` |
| `weflow-cli daily` | 抓取文章/图片（联网）、按需 AI、写日报；`--no-ai` 仍可能联网/写盘 | `--dry-run` 只预览；生成会写盘 |
| `weflow-cli search` | 嵌入与默认重排访问云端；`--fetch-missing` 抓正文 | `--dry-run` 预览；`--yes` 确认；`--phrase` 本地 |
| `weflow-cli chat` | 筛选后的上下文交给模型 | `--dry-run` / `--yes`；交互模式不可由机器启动 |
| `weflow-cli chat-notes` / `user-notes` / `fav-notes` / `article-notes` / `pdf-notes` | 选取的正文/笔记发给生成模型；`fav-notes` 可能抓正文；`pdf-notes --ocr auto` 可能云端 OCR | `--dry-run` 零出境；`--yes` 确认；本地步骤见各自 `--help` |
| `weflow-cli evidence-review` | 敏感聊天材料交给 AI；`--allow-cloud` 才允许云端 | `--dry-run` / `--yes`；仅授权场景 |
| `weflow-cli vault tag` / `vault rag` / `vault sync-weread` / `vault sync` | 分别调模型、调模型、请求微信读书、推送远端 Git | `--dry-run` / `--yes` |
| `weflow-cli pipeline run` | 抓取 + 写盘 + 可选 AI；`--no-ai` 关 AI | `--dry-run` / `--yes` |
| `weflow-cli annual-report` | 默认 HTML 在配置 AI 时可能发统计摘要；`--skip-ai` 关；`--report-format json` 纯本地 | 交互确认或 `--dry-run` / `--yes` |
| `weflow-cli ask` | `balanced` 路由可能发问题；`cloud` 档还可能发证据块；`offline` 本地 | 无 `--yes`；按 `verdict` 读结果 |
| `weflow-cli agent` / `assistant` / `panel` | 提问与工具结果按隐私档位发给配置的模型；`ollama`/`local` 本地推理不出网 | 引擎/隐私/日志见 [AGENT.md](./AGENT.md)；`--yes` 仅用于启动等显式动作 |

### 专题空间

| 目标 | 命令 |
| --- | --- |
| 建一个专题 | `weflow-cli topic create "数学建模竞赛" --keywords 数学建模,校赛 --talkers 队友A,建模群` |
| 看所有专题 | `weflow-cli topic list` |
| 汇集一次（增量；看过的、dismiss 过的不再收） | `weflow-cli topic scan` · `topic scan "数学建模竞赛"` |
| 看专题内容 / 只看自上次查看以来的新增 | `weflow-cli topic show "数学建模竞赛"`（默认不消费）· `topic show "数学建模竞赛" --new`（看完标已读） |
| 纠正错误归类 | `weflow-cli topic dismiss "数学建模竞赛" 3`（序号或 key） |
| 暂停 / 恢复 / 归档 / 删除 | `weflow-cli topic status "数学建模竞赛" paused` · `topic delete "数学建模竞赛" --yes` |

### 公众号与阅读

| 目标 | 命令 |
| --- | --- |
| 日报与阅读器 | `weflow-cli daily` · `daily-server` · `review` |
| 只看不调 AI | `weflow-cli daily --no-ai`（仍可能抓网/写盘） |
| 日报预览 | `weflow-cli daily --dry-run`（仅预览文章，不调用 AI 或写入日报） |
| 朋友圈缓存 | `weflow-cli sns timeline` · `sns users` · `sns stats` · `sns comments` |
| 朋友圈归档导出 | `weflow-cli sns export -o <目录>`（index.html / posts.json / posts.csv / posts.md）· `--media` 把图片视频落盘（特征匹配，未定位的如实计数） |
| 微信读书 | `weflow-cli weread shelf` · `notes` · `search` · `stats`（key 从 https://weread.qq.com/r/weread-skills 拿） |
| 微信收藏 | `weflow-cli fav list` · `fav export markdown\|json\|csv` · `fav set-key`（敏感口令，边界见 [SETUP.md](./SETUP.md)） |

### 知识库与 AI

| 目标 | 命令 |
| --- | --- |
| 知识库 | `weflow-cli vault` · `wiki` · `search <query>` · `chat`（语义检索需先 `config set dashscopeApiKey`；`search --phrase <词> --line all` 连语音转写一起搜） |
| 概念图谱 | `weflow-cli wiki graph --open`（3D）· `--flat`（2D）· `--min-degree N` · `--line wiki\|chat` |
| 项目模块依赖图谱 | `weflow-cli project-graph --open`（扫 src/bin/scripts 的 import，生成交互 HTML；只读源码）· **Agent 维护用** `--impact <模块>`（改前查传递影响面）· `--deps <模块>`（直接依赖/被依赖）· `--summary`（结构概览）· `--json` |
| 第二大脑助手 | `weflow-cli assistant status` · `log` · `trace` · `memory`（启停与通道边界见 [AGENT.md](./AGENT.md)；`start`/`run` 需显式确认 `--yes`） |
| 终端里跟助手对话 | `weflow-cli agent "…"`（一次性）· `agent`（交互）· `--json --trace` · `--dry-run`（与微信共享记忆/场景，配额按进程独立；不需登录微信） |
| 本机面板 | `weflow-cli panel`（悬浮窗；`--status` 只看状态，`--ask "…"` 在命令行里问；打开窗口需 `--yes`） |
| AI 编辑器集成 | `weflow-cli mcp-config` |
| 启动 MCP Server（等价 `weflow-mcp`） | `weflow-cli mcp`（`--http --token=<随机串>` 走本机 HTTP） |
| 助手评测 | `weflow-cli assistant eval --repeats N --json` |

### QQ 聊天导入

```powershell
weflow-cli import qchat <qchat导出>
weflow-cli import list
weflow-cli import show <会话>
```

之后 `chat-notes --source qq` 产知识卡、`search-index --include-imports` 进搜索。导入会写 `output/imports/qq/`，先 `--dry-run` 看范围，确认 `--yes`。

### 敏感操作的权限边界

`send`、`dbkey`、`capture-passphrase`、`login-wechat`、`logout-wechat`、`listen`、`key-provider`、`whitelist`、`blacklist`、`audit`、`evidence`、`evidence-review`、`init`、`serve`、`sns capture-key`、`fav set-key`、`vault sync` 等操作各自带有授权、确认或权限边界。本页只保留入口与边界；操作步骤、授权要求、日志与失败处理见 [SECURITY.md](../SECURITY.md)、[SETUP.md](./SETUP.md) 与 [OPERATIONS.md](../OPERATIONS.md)。不要把微信账号标识、密钥、token、配置路径或聊天原文贴到公开渠道；对外报障用 `weflow-cli check --report`。

## 看某个命令的参数

```powershell
weflow-cli export --help
weflow-cli daily --help
weflow-cli topic --help
```

`weflow-cli --help` 首屏也给按任务选入口的短示例，`Commands:` 段仍列全部顶层入口；子命令路径用 `weflow-cli <命令> --help` 或 `weflow-cli help <命令>`。
