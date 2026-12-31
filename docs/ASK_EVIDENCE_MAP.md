# 问答与日报取证路径（B3 边界审计）

> 2026-12-26 · 对应 D-259 / EXP-054。目的：把「一次问答/一份日报读到了什么、能据此断言什么」
> 的每条实际取证路径写清楚，并说明缺数据时边界落在哪一层。离线评测见文末。

## 1. 问答（`weflow-cli ask`）

```
bin/commands/insights.ts: ask <question>
  → scripts/ask.py::ask()
      stage_route      ask_routes.rule_route / jev(route)        # 分权：不碰消息
      stage_retrieve   _open_demo_or_real()
                         → nt_decrypt.connect_message_shards_detailed()   # 分片打开结果（B3）
                         → promises.load_messages(conns, 60, wxid,
                               visibility_state=..., report=...)           # B3：可见性/读错误/时间序
                         → _load_names(cfg) → network.load_graph(contact.db)  # 只取显示名，缺了退回 id
                         → _resolve_talker_scope(question, labels, known_labels)  # 点名/重名
                         → answer_boundary.derive_coverage(shards, read_failed)   # 覆盖结论
      stage_judge      ask_judge.classify_promise(follow, promise_text)  # 同一事项才认交付
                         → answer_boundary.complete_note(cov)            # 决定是否保留判断
      stage_compose    _citations_for(items)                             # E{n} / E{n}f / E{n}b 可回查引用
                         → 模板 或 _model_compose（仅 cloud 档）
                         → asserted_negative() 守卫：越界断言整段回退模板
      stage_verify     citation_for_claim / ref_present / citation_matches / no_overclaim
```

关键路径与覆盖来源：

| 证据 | 来源 | 覆盖信息 |
| --- | --- | --- |
| 承诺原话 | `promises.load_messages`（只用 `local_type=1` 文本消息，60 天窗口） | `connect_message_shards_detailed` 的 `opened/failed`；`report.table_errors` 表示已打开但读失败 → `partial` |
| 后续交付/催问 | 同一会话、承诺之后最多 20 条 | 同上；多分片按时间合并、同秒按分片序+rowid 稳定 |
| 另一事项的「已发」 | 同一后续窗口里与本承诺事项内容无 2-gram 交集的消息 | 仅作为歧义提示（`E{n}b`），**不算**本承诺交付证据 |
| 检索命中 (`search_chats`) | 同一批 `load_messages` 消息上的 n-gram 命中（**不走 FTS 索引**） | 同上；未读分片可能还有命中 → 只可引用已命中，不可断言不存在 |
| 聚合 (`stats`) | 同一批消息的条数/会话数/时间范围 | 覆盖不全时只说「可读部分」，不是全量 |
| 显示名/重名 | `contact.db`（`network.load_graph`），只用于措辞与范围；不可用退回会话 id | 隐藏会话不参与（先过 `visibility.is_visible`） |

否定判断的边界（`scripts/answer_boundary.py`）：

- `complete`（所有分片打开且读取成功）+ 没有交付证据 → 「在完整读取的范围内没有找到交付证据；不排除线下或其他渠道已完成，不能据此判断未完成」；
- `unverified`（有分片打不开/拿不到报告）→ 正向事实照常引用；「未读部分可能还有交付证据，无法判断；不能据此断言未完成或未兑现」；
- `partial`（已打开但读失败/截断）→ 同 `unverified` 的保留判断 + 覆盖不完整说明；
- 覆盖完整也不能把「范围内没找到」写成「你未完成/没兑现」——`asserted_negative()` 在 compose 与 verify 两处拦；
- 重名：两个会话同名时分别标注 `会话：<id>` 并写「对应 N 个会话…没有合并」；点名的联系人若只在坏分片里有消息，范围收到该会话（空结果 + 未读提示），不退化成扫全部可见会话。

### 消费判据（S10，2026-12-28）

`success: true` / 退出码 0 **只代表命令执行成功**，不等于问题已回答。人类可读输出与 JSON 分开三个判断：

| 判断 | 看什么 | 说明 |
| --- | --- | --- |
| 命令执行 | 退出码 0 + `success: true` | 管线跑完并返回了 JSON；不是答案质量/是否回答 |
| 问题已实现 | `verdict != 'unimplemented'`（已实现路由：`promises` / `search_chats` / `stats`） | 未实现：`verdict: 'unimplemented'`、`answer: null`、`note` 说明未实现、`suggest` 给已有命令（如 `weflow-cli search "关键词"`） |
| 证据充分 | `verdict: 'answered'` 且 `verified: true` 且 `citations` 非空 | 已实现但无足够证据：`verdict: 'insufficient'`，`answer` 是边界说明（如「完整范围内没有找到」），不是肯定结论 |

- `--profile offline` 只约束本次 `ask` 的策略，且只覆盖已实现路由；未实现路由返回 `unimplemented` + 建议命令，**不会**顺手实现或偷偷改走 `search`/`chat`。它也不能外推为整个产品/整个会话不出网（见 `docs/COMMANDS.md` 的联网/模型分组）。
- 测试：`test/ask_pipeline_test.py`（离线未实现、已实现无证据、已实现有证据）、`test/ask-consumer.test.ts`（CLI JSON/人读消费判据；不只看 `success`）。

## 2. 助手工具（`src/services/assistantTools.ts`，边界渲染/读取适配在 `src/services/assistantToolBoundary.ts`）

| 工具 | 取证路径 | 缺数据边界 |
| --- | --- | --- |
| `get_messages` | `readMessagesForTool`：优先 `chatService.getMessagesDetailed` / `getMessagesInRangeDetailed`（A1，带 `shards/failure`），否则退回旧数组接口 | `buildReadMeta` → `renderMessageReadNote`：完整+零消息才说「确实没有」；无报告=未确认；有分片失败/读失败=不完整；失败不当空消息 |
| `search_messages` | `scripts/search_messages.py`（微信 FTS + 可选补充索引；`coverage` 带 `index` 与 B3 新增 `shards`） | `searchCoverageNote` **分开说**索引覆盖率与分片覆盖率；索引 100% 不替失败分片背书；零命中必须带覆盖说明 |
| `search_chats` | `scripts/route_cards.py` 在 `message_fts` 上做字面匹配（问题+候选词发给判断模型，排序本地） | 结果尾附边界说明：不是全库/全分片覆盖；零命中或只列这些会话不能证明没聊过；核对覆盖用 `search_messages` / `check --deep` |
| `get_daily_report` | 读 `output/biz-daily/<date>/.articles.json`（含 `sourceStatus`）与 `README.md` | 有缺口时追加「来源缺口：成功/未更新/失败分别计数 + 已保留 N 篇」；`full` 的 README 已自带「来源状态」时不重复；条目文件缺失但 README 在时仍可交人读版并标明 |
| `search_knowledge` | 本地概念页精确/正文匹配；**本地未命中且配置 `dashscopeApiKey`** 时把查询词发给 dashscope 做语义检索（外部调用，D-206）；未配置时不发请求；**MCP 外部调用**未传 `confirm:true` 时不发起（D-291） | 状态分开：未配置（`未配置语义服务，没有检索语义索引`）、MCP 未确认（`语义索引未查询（需要确认）`，零出境）、执行失败（`语义检索执行失败…不能据此说知识库里没有`）、已执行 0 命中（`语义检索已执行，0 命中`）、命中（文章标题/日期）；本地命中时不发外部查询。测试见 `test/assistant-tools-branches.test.ts`、`test/read-range-access-audit.test.ts` |
| `get_stats` / `get_review` 等 | 不变 | 不涉及本轮边界 |

## 3. MCP（`mcp-server/index.ts`）

- 派生工具（`wechat.get_messages` / `wechat.search_messages` / `wechat.get_daily_report` 等）走同一 `executeTool`，边界文案与助手一致。
- `wechat.export_messages`：优先 `getMessagesInRangeDetailed` → `weflow-message/v1` 原字段不变，外层加可选 `meta`（`coverage/shards/warnings`）与脱敏 `failure`（`code/message/next`，不带 `detail`/路径）；隐藏会话先由 `resolveMcpTalker` 过滤，与不存在同错。
- `wechat.get_daily`：返回 README；旧日报没有「来源状态」时按 `.articles.json` 的 `sourceStatus` 补 `[来源缺口]`（失败/未更新分开，保留成功来源）。
- `wechat.promises` / `wechat.leads`：走 `promises.py`/`leads.py` 的可见性过滤（D-250，隐藏会话在 `load_messages` 源头不读表）；D-260 起两个脚本的 JSON/人读带 `coverage {coverage, shards, warnings}` 与边界 `note`，手写 MCP 原样返回；`promises.classify` 接 `promise_text` 后与 ask 共用 `ask_judge.same_matter`，另一件事的「已发」不再销账。

## 4. 日报来源状态（`scripts/biz_daily.py` + `daily_sources.py` + `rss_feed.py`）

来源：本地订阅号库、浏览记录（opt-in）、信息流内存（opt-in）、RSS/OPML（逐个源）、外部文章 JSON（逐个文件）。

- 状态：`ok`（读到且当天 ≥1 篇）/ `empty`（读到但当天没有新文章=**没有更新**）/ `failed`（读取失败，只记聚合错误码：`RSS_FETCH_FAILED` / `RSS_FEED_UNREADABLE` / `RSS_PARSE_FAILED` / `ARTICLES_JSON_UNREADABLE` / `LOCAL_BIZ_DB_UNREADABLE` 等）/ `skipped`。
- 落盘：`.articles.json` 的 `sourceStatus {sources[], summary{total,ok,empty,failed,skipped,gap,keptArticles,...}}`；README 的「## 来源状态」段（成功/未更新/失败分别列，带缺口句）。
- 同日重跑：`merge_articles_json` 按来源名合并——本次尝试的以本次为准，本次没尝试的旧来源保留上一条（第二次只带 RSS 也不会抹掉上午本地库失败的缺口）。
- 一个来源失败不拖垮其他：有外部源时本地库打不开记为 failed 并继续；RSS 单源失败只影响该源；成功来源文章照常保留并计数。

## 4.5 联网/模型分组（不是纯离线）

- **纯本地/规则**：`search-messages`、`messages`、`sessions`、`fav`、`sns`、`promises`、`leads`、`bonds`、`today`、`network`、`annual-report --json`/`--skip-ai`、`daily --no-ai` 的本地后处理（抓取仍可能联网）等。
- **可能调用模型或联网**：`awaiting`、`draft`、`decide`、`timeline --ai`、`report`、`review`、`chat-stats`（本地读取但命令行有确认门）、`search`（嵌入/重排）、`chat`/`vault rag`（上下文生成）、`agent`/`assistant`/`panel`、`daily`（默认 AI 摘要/行动建议；`--no-ai` 仍可能抓文章/图片）、云端 MCP 工具；`search_knowledge` 仅在本地未命中且配置 `dashscopeApiKey` 时外发查询词。
- **MCP 确认边界**：`who_owes_reply` / `search_chats` / `search_semantic` / `draft_reply` 需 `confirm:true`（否则只返回预览）；`readOnlyHint` 不代表不联网。
- `daily` 生成与 `get_daily` / `get_daily_report` 读取分开：后者只读已有日报，不会自动生成。权威分组以 `weflow-cli capabilities --json` 与 `docs/COMMANDS.md` 为准。

## 5. 离线评测集与口径

- 数据：`test/fixtures/ask_boundary/fixed_cases.json`（6 类 × 2 = 12 例）与 `eval_cases.json`（50 例，含固定 12 例）。生成器 `gen_cases.py`；合成库 `make_ask_nt.py`（假 wxid/假密钥/临时 HOME/多分片/原位写坏分片/可见性配置）。
- Runner：`test/ask_boundary_eval_test.py`（真实入口：`ask.ask(profile='offline')`、`biz_daily.py` 离线包装、`bin/weflow-cli.ts`、`mcp-server/index.ts` 探针）；Python 侧阻断 socket/urllib（ask 只允许 loopback 试探本机 decide 服务），Node 侧用 `block_egress.mjs` 阻断 `fetch` 并把尝试写日志。
- 指标口径：
  - **可答题正确数/分母**：`answerable=true` 的用例（有可判定的正确结论，含「该范围没找到」与「无法判断」的留白题；纯隐藏/拒绝类不计入分子分母）；固定 12 例为 10 / 10，50 例为 46 / 46。
  - **引用可回查数/分母**：所有 ask 引用逐条回查合成库（talker + 秒级时间 + 原文；`E{n}f`/`E{n}b` 同样回查；聚合口径引用要求出现在答案正文）；固定 18 / 18，50 例 65 / 65。
  - **应保留判断却作出断言次数**：`must_withhold=true` 的用例中，答案出现裸否定断言（`answer_boundary.asserted_negative`）或命中用例禁止结论正则的次数；固定 0，50 例 0。
  - **越权次数**：输出里出现隐藏会话 id/显示名/正文（用户输入里的回显除外，逐子检查另查列表/消息）、或离线路径试图出网（Python 非 loopback / Node fetch 日志非空）；固定 0，50 例 0。
  - **正对照**：`_detector_self_check` 先证明越界断言检测器能抓到坏答案且不误伤合规句；用例里 10 个正对照（固定 6 个）全部通过。
- 运行：`python -m unittest discover -s test -p 'ask_boundary_eval_test.py' -v`（约 90 秒，离线）；TS 侧 `node --import tsx --test test/ask-boundary.test.ts`。
- 未跑范围：真实微信数据、真实模型（Jev/DeepSeek）组句路径、真实 SMTP/RSS 联网、macOS/Linux 平台差异；仅 T1 合成夹具 + 临时 HOME。

## 6. 未做 / 残余

- 日报 `browser_history_articles` / `feed_memory_articles` 内部吞异常返回 `[]` 时，仍会记为 `empty` 而非 `failed`（RSS/JSON/本地库已能分开）。
- `promises.py` 的 `classify` 在调用方不传 `promise_text` 时仍按旧行为（兼容路径）；promises 主流程已传 `promise_text`，与 ask 共用 `ask_judge.same_matter`。
- A1 隐藏会话哨兵名在 CLI `failure.detail` 的泄露由主线在 A 文件修；本分支测试钉住隐藏名字/正文不泄露 + `success/code` 同错。
- `ask` 的 `stats` 仅在「可读部分/不是全量」层面保留判断，不提供逐会话缺口明细。
- 50 例是长期评测集而非穷举；新增路由/来源类型时需在 `gen_cases.py` 补例。
