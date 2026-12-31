# 2027-05 WF27-14 读取范围与接入安全审计

> 执行日：2026-12-31（提前执行 5 月维护项）。任务：**核对读取范围和接入安全**；检查面：**回放不完整、零命中、分页与未获准传输**；验收：**严重失败为零，问题可定位至具体入口**。对应决策 [D-291](../DECISIONS.md#d-291)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：CLI、内置助手与 MCP（stdio，47 个工具）中会读取本机消息/日报/专题/知识库，或会把数据发出本机的入口。合成数据夹具（`test/fixtures/ask_boundary/make_ask_nt.py`、`test/fixtures/make_synthetic_nt.py`）与单元桩；不含真实微信数据、真实密钥或付费模型调用。

## 0. 结论

| 项 | 结果 |
| --- | --- |
| 严重失败（判据见 §1） | **0**（修复后） |
| 本次定位到的问题 | **4 个**：`wechat.search_knowledge`（未获准传输）、`wechat.export_messages`（全分片不可读时丢结构化回执）、助手/MCP `search_messages`（分页截断未交出）、MCP `wechat.search_articles`（零命中/分页/坏目录混合） |
| 4 个问题的状态 | 全部已修复并有回归；逐条见 §3 |
| 回放不完整（消息读取） | 既有 A1/A2 覆盖回执（`read-coverage` 14 项、`read-coverage-cli` 6 项）全部通过；MCP 端补齐端到端（3 项审计测试） |
| 零命中 / 分页 | 消息类、搜索类、承诺/线索、增量流与专题均有边界说明或游标；`search_messages` 与 `search_articles` 的缺口已补 |
| 未获准传输 | 4 个云端工具 + `search_knowledge` 的语义兜底（MCP）全部走 `confirm:true` 门；`capabilities`、annotations、instructions 与文档同步 |
| 真实第三方宿主 | 未逐一实跑（边界，见 §6）；MCP 侧用 v2 SDK 客户端端到端验证 |

## 1. 严重失败判据

审计把以下四类视为**严重失败**（任一项出现即不能算“严重失败为零”）：

1. **把不完整读说成完整/空结果**：分片不可读或读失败时仍报 `coverage=complete`，或失败被伪装成“没有消息/没有命中”；
2. **零命中缺边界**：读失败/覆盖未知/索引未覆盖时，只说“没有”而不说明覆盖范围与“未命中≠不存在”；
3. **分页截断不可见**：结果达到 `limit` 或只取前 N 条时，调用方无法得知“还有更多”；
4. **未获准传输**：MCP 外部进程发起的调用在未显式 `confirm:true` 时，把本机内容或查询词发到云端/网络（显式以网络读取为目的的工具除外，见 §4）。

## 2. 入口 × 四类矩阵

状态图例：`✅` 已核实并修复/保持；`🟡` 既有边界（已文档化，保留）；`—` 不适用。

| 入口（入口形态） | 回放不完整 | 零命中 | 分页 | 未获准传输 | 证据 |
| --- | --- | --- | --- | --- | --- |
| `messages`（CLI） | ✅ 分片报告 + 失败码；读失败非零 | ✅ 完整且零消息才说“确实没有”；覆盖未知有提示 | ✅ `meta.pagination {limit,offset,returned,mayHaveMore}` | — 纯本地 | `read-coverage-cli.test.ts` A1/A2（6 项） |
| `get_messages`（助手 / MCP 派生） | ✅ `readMessagesView` + `renderMessageReadNote` | ✅ 覆盖未知/不完整分别措辞 | ✅ 达上限提示“只读了前 N 条，可能还有更多”；unknown 不猜 false | — 纯本地 | `read-coverage.test.ts`、`ask-boundary.test.ts` |
| `wechat.export_messages`（MCP 手写） | ✅ `meta.coverage/shards/warnings` + 脱敏 `failure`；**本次修复**：全部落盘分片不可读时仍回结构化 failure（原为通用“工具执行失败”） | ✅ 范围零命中为 `complete` + `returned:0` | ✅ `coverage {requestedLimit,returned,mayHaveMore}`（保守：达 limit 即 true） | — 纯本地 | `test/read-range-access-audit.test.ts`（控制/分页/零命中/一个分片坏/全坏） |
| `export` 各格式 + `export-batch`（CLI） | ✅ 可读行保留 + 每项 `meta` | — | 🟡 导出按 `limit` 截断由 CLI 参数控制 | — 纯本地 | `read-coverage-cli.test.ts` A2（7 格式 + 批处理） |
| `search-messages`（CLI） | ✅ 分片覆盖与索引覆盖分开 | ✅ 零命中带 `_coverage_caveat` | ✅ `truncated`（JSON）+ TTY 提示下一步 | — 纯本地 | `test/search-cli.test.ts`、`output-search-hints.test.ts` |
| `search_messages`（助手 / MCP 派生） | ✅ `searchCoverageNote`（索引/分片分开） | ✅ 零命中必带覆盖说明 | ✅ **本次修复**：`truncated=true` 时输出“只返回前 N 条（limit=…），可能还有更多” | — 纯本地 | `assistant-tools-branches.test.ts`（含新分页断言） |
| `search_messages.py`（脚本） | ✅ `coverage.shards` | ✅ 文本/JSON 都带 caveat | ✅ `truncated: len(hits) >= limit`，上限 100 | — 纯本地 | 脚本源码 + 上述测试 |
| `search`（CLI 语义检索） | — 读索引失败显式报错 | ✅ 范围/空结果分开 | 🟡 `top_k` 1–20，输出“前 N 条” | ✅ `--dry-run` / `--yes` 确认门（`--json` 也需 `--yes`） | `test/search-cli.test.ts` |
| `search_semantic`（助手 / MCP） | ✅ 形状异常不降级成“没有” | ✅ 四态 + 范围标签 | 🟡 `top_k` 默认 8/上限 20，标题写明“前 N 条” | ✅ MCP 无 `confirm:true` 只回预览、零出境 | `assistant-tools-branches.test.ts`、`mcp-protocol.test.ts` |
| `search_chats`（助手 / MCP） | ✅ 出错走 fail，不冒充空 | ✅ 零命中附 `searchChatsCoverageNote`（非全库/全分片） | 🟡 `per_card` 1–10、最多列 6 个会话 | ✅ MCP 无 `confirm:true` 只回预览、脚本都不调 | 同上 |
| `search_knowledge`（助手 / MCP） | ✅ 读盘异常按状态区分 | ✅ 未配置 / MCP 未确认 / 执行失败 / 0 命中 / 命中（5 态） | 🟡 概念页只返回首条命中 + 邻居/来源各封顶并说明 | ✅ **本次修复**：MCP 本地无命中且配 `dashscopeApiKey` 时，未传 `confirm:true` 不发起语义兜底（零出境），只查本地并说明会发什么 | `read-range-access-audit.test.ts`（live MCP）、`assistant-tools-branches.test.ts` |
| `wechat.search_articles`（MCP 手写） | ✅ **本次修复**：坏目录/文件计数跳过并注明只覆盖可读部分 | ✅ **本次修复**：区分“还没有日报文章”与“扫了 N 篇未匹配”，后者注明不是库里没有 | ✅ **本次修复**：命中多于 `limit` 时“共匹配 N 篇，只列前 M 篇” | — 纯本地 | `read-range-access-audit.test.ts` |
| `wechat.promises` / `wechat.leads`（MCP 手写） | ✅ `coverage {coverage,shards,warnings}` | ✅ 覆盖未确认时 `note` 说明零条≠没有 | 🟡 `limit` 上限 200（脚本截取） | — 纯本地（规则判定，不调模型） | `promises_leads_coverage_test.py`（5 项）；`docs/MCP.md` |
| `wechat.get_new_messages`（MCP 手写） | ✅ 坏游标显式失败，不静默截断 | ✅ 空窗保持 cursor | ✅ 游标 `cursor{since,boundary}` 续传，limit 1–500 | — 纯本地 | `test/new-messages.test.ts` |
| `wechat.get_daily` / `wechat.get_topic`（MCP 手写/派生） | ✅ `status` 明确 `not_generated` / `not_found` / `error` | ✅ 空结果与未生成/不存在分开（D-290） | ✅ 专题：文本旧样保留，`structuredContent` 给 `returned/limit/total/newCount`；🟡 旧文本只列前 `limit` 条（D-290 保留旧文本） | — 纯本地 | `test/mcp-structured-results.test.ts` |
| `who_owes_reply` / `draft_reply`（助手 / MCP） | — | ✅ 会话不存在/空输入有明确文本 | 🟡 `days`/`limit` 有界 | ✅ MCP 无 `confirm:true` 只回预览（`--dry-run` 零出境）；面板路径不受影响 | `assistant-tools-branches.test.ts`、`mcp-protocol.test.ts` |
| `fetch_article` / `search_public` / `read_favorite` / `get_weread`（助手 / MCP） | — | 🟡 网络失败/空结果按工具原文返回 | — | 🟡 网络读取以显式 URL/关键词/账号为输入；`openWorldHint=true`；`read_favorite` 拒绝私网/回环 URL | `mcp-protocol.test.ts`、`privacy-paths.test.ts` |
| 插件工具 `plugin.*` | — | — | — | ✅ 非受信插件默认只回预览，`confirm:true` 不转发；`plugin trust` 显式信任 | `plugin.test.ts`、`docs/MCP.md` |

## 3. 发现的问题与修复（逐条定位到入口）

### 3.1 `wechat.search_knowledge`（MCP）——未获准传输：语义兜底没有确认门（已修）

- **入口**：MCP `wechat.search_knowledge` → `executeTool('search_knowledge', args, MCP_TOOL_CTX)` → `assistantTools.ts` 的 dashscope 兜底分支。
- **原行为**：MCP 调用不传 `confirm:true` 时，本地概念页没命中且配置了 `dashscopeApiKey` 就会执行 `semantic_search.py`，把**查询词**发给阿里云百炼。文档与 `openWorldHint` 写明了这一点，但没有任何权限检查——`capabilities.safety.mcpSurface.requiresConfirm` 只有 4 个工具。
- **修复**：在该兜底分支前加 `if (ctx.requiresConfirm && args.confirm !== true)`：只查本地概念页并返回 `语义索引未查询（需要确认）`，写明会发什么（查询词，最多前 60 字）、发给谁（dashscope，只发查询词、不发本地正文）、怎么才执行（`confirm: true` 或本机 `weflow-cli search`），并记 `readReceipt(..., 'denied', 'unverified', ...)`；**零出境**。本机助手路径（`requiresConfirm=false`）保持原行为。`src/services/assistantToolDefs.ts` 补 `confirm` 参数与描述；`mcp-server/instructions.ts`、`toolAnnotations.ts` 注释、`bin/commands/capabilities.ts` 的 `callsCloudModels`/`requiresConfirm` 同步（测试从源码数 `ctx.requiresConfirm`，不同步会红）。
- **回归**：`test/assistant-tools-branches.test.ts` 的 `search_knowledge` 用例新增 MCP 无 `confirm`（0 次脚本调用、文案含确认提示）、带 `confirm:true`（1 次调用）两段；`test/read-range-access-audit.test.ts` 用 live MCP + 隔离 HOME 假 key 验证无 `confirm` 时不发起、本地命中不需要 `confirm`、`tools/list` 声明了 `confirm` 参数；`test/assistant-tools.test.ts` 的 capability 一致性断言更新为 5 个。
- **边界**：`search_knowledge` 的 `openWorldHint` 仍为 `true`（条件式联网）；本机助手/面板/微信入口不设此门（用户在自身会话内的显式提问，已有的隐私档位与白名单边界不变）。

### 3.2 `wechat.export_messages`（MCP）——回放不完整：全部分片不可读时只回通用“工具执行失败”（已修）

- **入口**：MCP `wechat.export_messages` → `exportMessagesForMcp()` → `resolveMcpTalker()` → `chatService.listSessions()`。
- **原行为**：`listSessions` 在数据库连接失败时返回 `[]`，`resolveMcpTalker` 把它当成“查无此会话”并抛错；`tools/call` 的 catch 统一回 `工具执行失败，请检查输入、本地配置或运行状态`。于是**全部分片不可读**（连接失败）与联系人打错、隐藏会话三种情况同形，丢了 `meta.coverage=partial`、`warnings:["READ_FAILED","SHARD_REPORT_UNAVAILABLE"]` 与 `failure`；与 CLI `messages --json` 的 `READ_FAILED` 和 MCP 文档承诺的 “redacted `failure` on read failure” 不一致。
- **修复**：`resolveMcpTalker` 改用 `chatService.listSessionsDetailed()`；若 `failure` 在场则抛出带 `mcpReadFailure` 的错误（查无会话/隐藏会话仍抛普通错误，两者保持同形）。`exportMessagesForMcp` 捕获 `mcpReadFailure` 后返回空的 `weflow-message/v1` 信封 + `meta: buildReadMeta({failure:true})`（`coverage=partial`，`warnings` 含 `SHARD_REPORT_UNAVAILABLE`/`READ_FAILED`，`next=weflow-cli check --deep --json`）+ 脱敏 `failure {code,message,next}`（不带 `detail` 里的本机路径）。
- **回归**：`test/read-range-access-audit.test.ts` 全坏分片场景断言 `messages=[]`、`meta.coverage=partial`、`warnings` 含 `READ_FAILED`、`failure` 有 `code/message/next`；`ask-boundary.test.ts` 的隐藏/不存在同形断言保持不变（仍为“工具执行失败”且两者逐字相同）。
- **边界**：一个分片坏（仍有可读分片）→ `unverified` + 可读行；正常/分页/范围零命中 → `complete`。`mayHaveMore` 是保守启发式（`returned >= requestedLimit`）；没有 offset 参数，翻页靠 `from`/`to` 缩小时间窗（文档已写）。

### 3.3 助手/MCP `search_messages`——分页：`truncated` 被丢掉（已修）

- **入口**：`executeTool('search_messages')`（助手与 MCP 共用）→ `scripts/search_messages.py`。
- **原行为**：脚本已计算 `truncated: len(hits) >= limit`，CLI 文本/JSON 都用它给提示；工具层只取 `hits`，渲染成 `命中 N 条 · 扫描 …`，达到 `limit` 时调用方（模型/外部 Agent）会把“返回的 N 条”当成总数，不知道还有更多。
- **修复**：捕获 `searchLimit`；`result.data.truncated === true` 时追加 `（本次只返回前 N 条（limit=…）；可能还有更多命中——缩小关键词/时间窗，或把 limit 调大（助手/MCP 上限 50，CLI 可到 100））`；未达上限/旧脚本不制造提示。`src/types/pythonOutputs.ts` 的 `SearchMessagesResult` 补 `truncated?: boolean`。
- **回归**：`test/assistant-tools-branches.test.ts` 的 `search_messages` 用例新增 `truncated:true`（含“只返回前 2 条”“可能还有更多”）与 `truncated:false`（不出现该提示）两段。
- **边界**：零命中时的 `coverage` 提示原已存在（本轮复核保留）。

### 3.4 `wechat.search_articles`（MCP）——零命中/分页/坏目录混合（已修）

- **入口**：MCP `wechat.search_articles` → `searchArticles()` → `scanArticles()`。
- **原行为**：(a) 没有 `output/biz-daily/` 与“有日报但关键词没命中”都回 `未找到匹配文章`；(b) 命中多于 `limit` 时静默截断；(c) 任一日期/主题目录或文件读不了时 `readdirSync`/`readFileSync` 直接抛出，被 `tools/call` 的 catch 变成通用“工具执行失败”。
- **修复**：`scanArticles()` 返回 `{articles, skipped}`，逐层 `try/catch` 统计读不了的目录/文件；`searchArticles()` 区分：`(还没有日报文章可搜——不是关键词没命中：先运行 weflow-cli daily 生成…)`、`未找到匹配文章（已扫描 N 篇已有日报文章，…；这是"可读范围内没匹配"，不是"库里没有文章"）`、坏目录时附 `（有 N 个日报目录或文件读不了，以下只来自可读部分；零命中不能据此断言没有）`；命中多于 `limit` 时首行 `匹配 M 篇，列出 K 篇（共匹配 M 篇，这里只列前 K 篇；可调大 limit（上限 100）或缩小过滤条件）`。
- **回归**：`test/read-range-access-audit.test.ts` 的 live MCP 场景覆盖无日报、有日报未匹配、`limit=1` 截断与 `limit=20` 不截断四种情况。
- **边界**：只扫 `output/biz-daily/<date>/<topic>/*.md`（不扫 `README.md`）；没有跨目录覆盖回执（本地文件读取失败会按 `skipped` 计数提示，不做文件级覆盖证明）。

## 4. 已核实、保留的既有边界（非严重失败或已显式文档化）

- **同类同口径**：`renderMessageReadNote`（助手 `get_messages`/`wechat.get_messages`）在完整且零消息才说“确实没有”；`coverage=partial/unverified`、分页 `limited`、分页 `unknown` 都有独立措辞（`read-coverage.test.ts` / `ask-boundary.test.ts`）。
- **云端 4 工具**：`who_owes_reply`、`search_chats`、`search_semantic`、`draft_reply` 的 MCP `confirm:true` 门和预览/零出境行为未改；插件工具预览由 `pluginService` 负责。
- **显式网络读取**：`fetch_article`、`search_public`、`read_favorite`、`get_weread` 的联网由调用方显式给出的 URL/关键词/账号触发（`openWorldHint=true`），不发送其他本地内容；`read_favorite` 拒绝私网/回环 URL（D 系列既有边界）。
- **本地写工具**：`export_chat`、`topic_scan` 标 `readOnlyHint=false`，不经 `confirm` 门（写本地、不发送；由宿主按用户意图确认）。
- **CLI 云端确认**：`search`/`search-index` 等带 `--dry-run`/`--yes`；`ask --profile offline` 仅承诺已实现路由；`chat`/`vault rag`/笔记生成等命令级模型调用已列在 README 的联网边界中。
- **`search_knowledge` 本机路径**：面板/微信助手（`requiresConfirm=false`）仍按原逻辑在本地未命中时发起 dashscope 兜底；这是本机用户入口，不是 MCP 外部进程调用。

## 5. 验证与证据

| 证据 | 结果 |
| --- | --- |
| `node --import tsx --test test/read-coverage.test.ts test/read-coverage-cli.test.ts` | **14/14 通过**（A1 控制/退化/隐藏/全失败、A2 七格式+批处理、同秒跨页探针等） |
| `node --import tsx --test test/read-range-access-audit.test.ts` | **3/3 通过**（MCP `export_messages` 控制/分页/零命中/坏一片/全坏；`search_articles` 零命中与分页；`search_knowledge` MCP 确认门与本地命中） |
| `pytest test/promises_leads_coverage_test.py` | **5 项通过**（承诺/线索覆盖与零命中边界） |
| 定向 Node 回归（19 个文件：上述 3 个 + `assistant-tools`、`assistant-tools-branches`、`ask-boundary`、`mcp-protocol`、`mcp-tool-naming`、`mcp-http`、`mcp-dual-era`、`mcp-structured-results`、`output-search-hints`、`search-cli`、`search-knowledge`、`new-messages`、`privacy-paths`、`tool-registry`、`assistant-orchestration-parity`、`agent-version`、`mcp-promises-leads`） | **235/235 通过**（0 skipped） |
| 文档/发布守卫（`doc-links`、`docs-guards`、`decisions-consistency`、`architecture-counts`、`readme-counts`、`release-workflow`、`pack-contents`、`docs-tool-counts`） | **38/38 通过**；`check_readme_commands.py` 0 处不符（文档命令 434 条 + `py scripts/…` 15 条 + capabilities 48 种写法） |
| 全量 Python（`pytest test/ -q`，隔离 HOME/TEMP） | **2178 passed / 4 skipped**（112 subtests passed，152s） |
| 全量 Node（`node --import tsx --test --test-concurrency=4 "test/**/*.test.ts"`，提交 `ce9985a` 后复跑） | **1888 项：1876 pass / 1 fail / 11 skipped**；唯一 fail 为既有 `daemon-ipc` 临时目录 Windows EPERM（用户 WIP 文件 `test/daemon-ipc.test.ts`，未动）。上一轮暴露的 `tool-param-consistency` 守卫未跟随 `get_topic → readTopicTool → readTopicToolResult` 两层委托（WF27-13 遗留）已修测试解析（定向重跑 2/2 通过） |
| `npm run build` | 通过（0 TS 错误） |

复现（合成夹具，隔离 HOME；不需要真实微信库或密钥）：

```powershell
node --import tsx --test test/read-coverage.test.ts test/read-coverage-cli.test.ts test/read-range-access-audit.test.ts
python -m pytest -q test/promises_leads_coverage_test.py
```

## 6. 已知边界与未验证项

- **真实第三方宿主**：Claude Code、Codex 等对 `confirm` 门、`structuredContent` 与工具错误文本的展示未逐一实跑；MCP 侧仅用官方 v2 SDK 客户端（legacy 与 modern 两代）端到端验证。
- **真实数据与模型**：本轮全部用合成 NT 库、合成输出目录和桩脚本；未调用付费模型，未测 dashscope 真实往返（`confirm:true` 后才发；本机路径的 `search_knowledge` 既有行为未改）。
- **`wechat.export_messages` 的 `mayHaveMore`** 是保守启发式（返回数达到 `requestedLimit` 即 true，可能多报一次）；无 offset 分页，翻页请用 `from`/`to` 缩小时间窗。
- **`wechat.get_topic` 旧文本** 按 `limit` 截断而文本不附“只列前 N 条”（D-290 要求保留旧文本）；需要分页信息用 `structuredContent.returned/limit/total` 或 CLI `topic show`。`search_articles` 无文件级覆盖回执。
- **`list_sessions`/`search_semantic`/`search_articles` 等的 `limit`/`top_k` 上限** 属既有设计（返回“前 N 条”/最近窗口），不属于分页丢失；未逐一加“还有更多”提示，调用方按上限与总量判断。
- 真实 `readVisibility=whitelist/blacklist` 下的回放不完整与隐藏同形：由 `ask-boundary.test.ts` 与 `read-coverage-cli.test.ts` A1 hidden 覆盖；MCP `export_messages` 的全坏分片错误不携带 `detail` 路径，隐藏/不存在仍逐字同形（本轮未改该行为）。
