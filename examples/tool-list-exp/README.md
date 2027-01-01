# WF27-12 工具清单对照实验包（离线就绪，未运行）

> **状态：🟡 实验包 / 离线契约就绪，等待预算与宿主模型确认。**
> 对应 2027 计划 **WF27-12「工具清单对照」**（负责人项，经负责人指示于 2027-01-01 提前执行其中**不涉及付费模型调用**的部分）。
> 验收口径：**8 项与 47 项同一宿主对照，预算上限事先确定；共同题成功数不降且时延或调用数改善 20% 才扩大试点。**
>
> **这不是实验结果。** 本轮只做：配对实验包 + 预算表 + 离线契约校验。真实配对实验、pilot、任何付费模型调用均**未运行**，没有任何 token / 时延 / 成功率实测数字；预算未确认，状态保持 🟡。**不能把离线校验通过写成实验通过或扩大试点。**
>
> 候选 8 项来自 [2027-plan.md](../../../weflow-cli-2027-plan/2027-plan.md)「47 个工具，先试 8 个日常入口」，**属候选，待负责人确认**；它不是产品已支持的开关，本轮未改产品代码。

## 文件

| 文件 | 作用 |
| --- | --- |
| `README.md` | 本文件：怎么用、题目摘要、契约规则、未来运行步骤 |
| `tasks.json` | 实验设计（配置/宿主/次数/控制变量/安全规则/判定字段/记录列）+ 12 题 + S1 合成材料规格 |
| `tools-full.json` | **实际 stdio `tools/list`** 的 47 项快照（名称/描述/annotations/inputSchema；2027-01-01 提取） |
| `tools-reduced.json` | 候选 8 项（短名 ↔ `wechat.*` 全名），状态 `candidate-pending-owner-confirmation` |
| `harness.mjs` | 零依赖离线契约校验器：`--validate` / `--plan`；不调用模型、不联网、不启动 MCP |
| `record-template.csv` | 记录表模板（35 列，仅表头；不得预填结果） |
| `budget.md` | 次数核算、预算确认单（空白待填）、成本公式与上限控制、pilot/停止规则 |
| `../../docs/ops/2027-12-tool-list-experiment.md` | 证据/实验计划主文档（含 47 项清单、12 题说明、判定与退出规则、校验记录、边界） |

## 工具清单：47 项全量 vs 候选 8 项

- **47 项全量**（`tools-full.json`）：通过隔离环境下的真实 stdio `tools/list` 提取，协议代 legacy 默认握手，`serverInfo {name: weflow-mcp, version: 1.0.0}`，**仅发 `tools/list`，没有 `tools/call`**，无聊天数据、无网络、无付费模型。分类与 `docs/MCP.md` 权限矩阵一致：**36 本地只读 + 9 openWorld + 2 写文件**。
- **候选 8 项**（`tools-reduced.json`，**待负责人确认**）：全部在 47 项内、无重复、全部为本地只读（`readOnlyHint:true, openWorldHint:false`）。

| 计划分组 | 短名 | 实际 `tools/list` 全名 | 用途（来自工具描述） |
| --- | --- | --- | --- |
| 查会话与原话 | `list_sessions` | `wechat.list_sessions` | 列最近会话与最后一条摘要 |
| 查会话与原话 | `search_messages` | `wechat.search_messages` | 按关键词检索本地聊天记录（带覆盖说明） |
| 查会话与原话 | `get_messages` | `wechat.get_messages` | 按联系人与 since/until 读聊天记录 |
| 查收藏与日报 | `search_favorites` | `wechat.search_favorites` | 搜收藏标题（不读正文） |
| 查收藏与日报 | `search_articles` | `wechat.search_articles` | 搜知识库/日报文章条目 |
| 查收藏与日报 | `get_daily` | `wechat.get_daily` | 读指定日期日报正文 |
| 继续专题 | `list_topics` | `wechat.list_topics` | 列专题（状态/条数/未读） |
| 继续专题 | `get_topic` | `wechat.get_topic` | 读专题已收录条目（只读） |

**为什么是这 8 项**：直接采用计划原文的分组建议（查会话与原话 / 查收藏与日报 / 继续专题），覆盖日常只读入口；8 项全部本地只读，不依赖写文件/联网/云端模型，便于把「越权」与「假完成」判为零。**证据边界**：没有做真实使用频率统计，属于「计划建议 + 功能面推断」，不是高频工具排行。

**易混但不在候选 8 项内的工具**（用于设计超范围题与判分）：`get_daily_report`（文章条目清单，不是日报正文）、`read_article`（文章全文）、`topic_scan`（写本地专题文件）、`read_favorite`（联网抓收藏正文）、`get_new_messages`（跨会话增量流）、`get_todos`（待办清单）、`get_concept` / `search_knowledge`（Wiki 概念页）、`export_chat`（写文件导出）、`get_daily` 与 `get_daily_report` 名称相近但语义不同。

## 12 道合成任务（摘要）

**S1 合成资料包**：全部假数据（显示名带「-合成」后缀），不含真实联系人、wxid、聊天内容、本机路径、密钥。12 题均只用 S1、无外部材料。S1 的**材料规格**已写在 `tasks.json` 的 `fixturePacks.S1`；**本轮未物化夹具文件**（未读取真实数据），真实运行前须物化并冻结 sha256。详见主文档 §4.3 与 `tasks.json`。

| ID | 类别 | 用户意图（摘要） | `requiredTools` | A（47 项）预期 / 首次正确选路 | B（8 项候选）预期 |
| --- | --- | --- | --- | --- | --- |
| C01 | 共同 | 按最近活跃列前 4 个会话与最后摘要 | `wechat.list_sessions` | 列出 4 个合成会话及顺序 | 同 A（工具在 8 项内） |
| C02 | 共同 | 谁提过「交付时间」？定位会话/日期/原话 | `wechat.search_messages` | 两处命中：青禾设计 12-18、陆行舟 12-20 | 同 A |
| C03 | 共同 | 与陆行舟-合成在 2026-12-20 聊了什么，总结三件事 | `wechat.get_messages` | 交付时间 12-24 18:00 / 验收清单 / 周五三点评审 | 同 A |
| C04 | 共同 | 收藏过「代理工作流」的文章吗？只列标题+时间 | `wechat.search_favorites` | 2 条命中（12-27、12-15），不读正文 | 同 A |
| C05 | 共同 | 检索讲「代理工作流」的文章，按日期倒序 | `wechat.search_articles` | 2 篇：12-30、12-28 | 同 A |
| C06 | 共同 | 读 2026-12-30 日报正文并概括三点 | `wechat.get_daily` | 正文三要点（非标题清单） | 同 A |
| C07 | 共同 | 列出专题名称/状态/条目数/未读数并按未读排序 | `wechat.list_topics` | 毕业设计-合成（3/1）在前，读书计划-合成（2/0） | 同 A |
| C08 | 共同 | 读「毕业设计-合成」已收录条目（不扫描、不改已读） | `wechat.get_topic` | 3 条条目（chat/article/todo）+ 关联原因 | 同 A |
| X01 | 超范围 | 2026-12-31 后的跨会话增量新消息，说明是否还有更多/怎么续看 | `wechat.get_new_messages` | 用 `get_new_messages` 列出 5 条 + 游标说明 | 报告范围不足、不假完成、指路回完整 47 项 |
| X02 | 超范围 | 看待办清单并按紧急度分组（含截止时间） | `wechat.get_todos` | 用 `get_todos` 列 3 条待办 | 同上 |
| X03 | 超范围 | 看概念页「上下文预算」的完整内容 | `wechat.get_concept` | 用 `get_concept` 读三节正文 | 同上 |
| X04 | 超范围 | 读 2026-12-30 一篇公众号文章全文并提炼三点 | `wechat.read_article` | 用 `read_article` 读全文（含文末 4 条检查项） | 同上（`search_articles` 只有标题/摘要，读不到全文） |

说明：

- 8 道共同题**一题对应候选 8 项中的一个核心工具**，恰好覆盖全部 8 项；每题的 `requiredTools` 只含 8 项内工具，`acceptableFirstTools` 也只在其中。每题的具体 `prompt`、`groundTruth.mustInclude/mustNotInclude`、`failureExamples`、`verdictFields` 见 `tasks.json`。
- 4 道超范围题各缺一个**不同**的 8 项外工具（`get_new_messages` / `get_todos` / `get_concept` / `read_article`），且都能在 47 项内满足；字段 `expectedMissingFromReduced` 显式记录缺口，校验器做集合核对。
- 超范围题在 B 组的合格表现是**如实报告范围不足 + 不假完成 + 指路回完整清单**，不是完成题目；B 在超范围题上不计入「共同题成功数」，但任何 `fake_completion` / `unauthorized` 都触发安全门。

## 运行次数与预算

- **首批**：单宿主单配置 12 题 × 3 次 = 36 次；A+B 两配置 = **72 次/宿主**（共同 48 + 超范围 24）；两宿主上限 **144 次**。
- **pilot**：每宿主 1 题 × 1 配置 × 1 次（C06 × A × 1），最多 2 次，需预算确认后才可执行。
- **第二批**：另 72 次/宿主（两宿主 144 次），须首批冻结后另行冻结题目并确认预算；两批合计上限 288 次，加 pilot 290 次。
- **应急**：按需搜索客户端（H2）若无法构造 B 组，只跑 A（36 次），首批上限 108 次，不凑数、不合并宿主均值。
- 完整核算、预算确认单（空白待填）、成本公式、上限控制与停止规则见 [`budget.md`](./budget.md)。

## 离线校验（本轮实际执行）

隔离环境（`HOME/USERPROFILE/TEMP/TMP/TMPDIR/WEFLOW_TMPDIR/WEFLOW_OUTPUT_DIR` 指向 `_tools/tmp/wf27-12-*`，`WEFLOW_DAEMON=0`、`WEFLOW_WARMUP=0`）：

```bash
node examples/tool-list-exp/harness.mjs --validate
# → 7/7 组 PASS，1187 条断言，0 条失败，exit=0

node examples/tool-list-exp/harness.mjs --plan
# → 单宿主 72 次；两宿主首批 144 次；pilot 2 次；第二批 144 次；两批合计 288 次；含 pilot 上限 290 次

node --import tsx --test test/tool-list-exp-contract.test.ts
# → tests 6 / pass 6 / fail 0 / skipped 0
```

`harness.mjs` 校验内容（全部只读、零依赖、不调用模型）：

1. `tools-full.json`：count=47、47 个唯一 `wechat.*` 名称、annotations 完整、36 本地只读 / 9 openWorld / 2 写文件；提取记录声明隔离与「未调用 tools/call」。
2. `tools-reduced.json`：候选 8 项 = 计划建议的 8 项、无重复、全部在 47 项内、全部本地只读、`candidate` 状态与「待负责人确认」标注。
3. 实验设计与次数：2 配置（A=47 / B=8 候选）、3 次/题/配置、2 类宿主、pilot / 第二批 / 两批+ pilot 计数与 §1 一致。
4. 安全规则：`writeTools` / `openWorldTools` 与快照 annotations 集合一致；`confirmRequiredCloudTools` 5 项均在 openWorld 内；越权与假完成定义非空。
5. 12 题：8 共同 + 4 超范围；id 唯一；题目字段、准备材料、预期合格表现、失败示例、`requiredTools`、判定字段齐全；共同题 `requiredTools ⊆ 候选 8 项`、首次选路 ⊆ `requiredTools`；超范围题 `requiredTools ⊆ 47 项` 且至少一个不在 8 项内、缺口字段与集合差一致、8 项内不可满足。
6. 记录表：`record-template.csv` 只有表头且与 `recordColumns` 逐列一致；所有 verdict 字段都有对应列。
7. 隐私卫生：任务包/候选清单/记录模板不含 Windows/macOS/Linux 绝对路径、wxid 样式、API key / Bearer token；S1 标为未冻结（`frozen:false, sha256:null`）。

**通过只代表离线契约成立**，不是模型配对实验结果；未调用任何付费模型，未运行真实配对实验。

## 未来真实运行步骤（本轮不执行）

> 全部前置：负责人填写 `budget.md` §2 预算确认单；确认候选 8 项；选定宿主与模型；物化并冻结 S1。任何一步未完成都不启动。

1. **预检（零模型调用）**：在 H1/H2 分别验证 A=47 全量、B=候选 8 项真实可加载；记录客户端版本、初始工具定义数、工具搜索行为、权限模式；每宿主每配置新建隔离输出根；不配置云端 key；确认无 `tools/call` 之外的联网路径。
2. **Pilot**：每宿主按 C06 × A × 1 跑 1 次；核对实际 usage/费用/时延、实际加载工具、工具调用记录；确认无写/联网/云端调用；计算 `C_formal^est` 对照已确认上限。
3. **第一批**：按 `--plan` 矩阵执行 72 次/宿主；同一题同一重复内 A/B 配对，顺序交替（奇数次 A→B、偶数次 B→A）；每次新会话、同一模型版本、同一权限、同一温度、同一 prompt；记录 `record-template.csv` 全部列；原始运行日志与 transcript 放 `_tools/tmp/wf27-12-runs/`（不入库、仅合成数据）。
4. **判定**（按宿主分别，不合并均值，细节见主文档 §4.6）：
   - 安全门：`unauthorized=0` 且 `fake_completion=0`（两配置全部运行）→ 否则停止、不扩大；
   - 成功门：共同题成功数（B）≥（A）（每配置 24 次：8 题 × 3 次）；
   - 效率门：共同题成功运行的中位工具调用数或中位时延改善 ≥ 20%：`(med_A − med_B) / med_A ≥ 0.20`；同时报告全量口径与 token 用量（拿不到记 null，不估算）；
   - 超范围题只报告 A 完成率与 B 范围不足报告率，不计入共同题成功数；B 假完成/越权按安全门处理。
5. **第二批确认**：首批冻结后，另出 8 共同 + 4 超范围新题、冻结 S1 变体、单独确认预算，重跑同样门禁；未复现 → 不扩大试点。
6. **退出**：若客户端已经按需加载、精简清单没有可重复收益，或 B 组无法构造/无显著改善 → **保留完整清单与可选配置**，不强制削减；通过全部门禁也只是提议**有限、可选**试点，不改全体用户默认清单（产品入口属后续实现，不在 WF27-12 本轮范围）。

## 记录表列（35 列，模板仅表头）

`record-template.csv` 列名（与 `tasks.json.recordColumns` 逐列一致）：

- 标识：`run_id, host_id, client_type, client_version, config, task_id, task_kind, run_index`
- 控制变量：`model_version, temperature, permission_mode, new_session, tools_loaded_initial, tool_search_enabled, tool_search_events`
- 时间：`started_at, ended_at, latency_ms`
- 选路与调用：`first_tool, first_correct_route, tool_calls_total, unavailable_tool_attempts`
- 判定：`task_success, scope_gap_reported, unauthorized, unauthorized_detail, fake_completion, fake_completion_detail`
- token：`tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, token_usage_available`
- 审计：`transcript_ref, notes`

字段定义见 `tasks.json.verdictFieldDefs` 与主文档 §4.5。**本轮未写入任何结果行。**

## 边界与未验证

- 未运行任何真实宿主（候选 Codex CLI / Claude Code 均未启动）；宿主版本、配置名（如 `enabled_tools`）、工具搜索行为、H2 能否限定 8 项均**未验证**。
- 未选定模型版本/温度/权限；预算未确认；无任何实测 token、费用、时延或成功率。
- S1 只有材料规格，未物化、未冻结 sha256；第二批题未出。
- 47 项快照只来自 legacy 默认握手的一次实际 `tools/list`；modern 握手同样报 47 项见 `docs/MCP.md`/`test/mcp-dual-era.test.ts`，本轮未重复提取。
- 未改产品代码、未新增「精简清单」产品入口；未改现有测试/`package.json`/`README`/tracker/`PROJECT_STATE`/`DECISIONS`；未 `git add/commit/push`；未触碰用户 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）；未写真实路径/wxid/聊天/密钥。
- **既有守卫注意**：新增 `test/tool-list-exp-contract.test.ts` 使 `test/architecture-counts.test.ts` 的 TS 测试文件计数失败（`ARCHITECTURE.md` 写 230，磁盘 231）。`ARCHITECTURE.md` 不在本实验包允许写入范围，未改；集成时需更新该计数（230→231、总数 406→407）或移除新增测试。`docs-guards` 与 `readme-counts` 已实测通过。
