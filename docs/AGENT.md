# weflow-cli Agent

> **阶段：初步。** 自建 harness 是一个完整的 harness，轻量化、专为微信适配。设计出发点是持久化独立部署。目前循环、记忆、判断这块仍在打磨，接口与行为可能调整。
>
> **定位**：内置助手适合在终端、本机面板或已配置通道中持续处理一件事——尤其是“带着我的偏好，隔天继续查同一件事”。第一次先检查身份与引擎；相同记忆桶可复用偏好和场景，独立终端进程与守护进程的配额和队列分开。只查关键词、批量导出或固定统计，直接用命令更容易复核。已经在 DSH 等宿主里工作的人，可以从那里通过 CLI JSON 或 MCP 使用相同的数据能力，**不必先装内置助手**。

这是 weflow-cli 里唯一"会自己决定调什么工具"的部分。README 是门户，本篇说明入口条件、工具的真实范围、权限与可靠性设计；设计取舍的来龙去脉见 [DECISIONS.md](./DECISIONS.md)（按编号查）。参与改进前先读 [AGENT_ITERATIONS.md](./AGENT_ITERATIONS.md)。

## 入口与适用条件

接已有宿主，可先看[五款客户端配置](MCP-CLIENTS.md)和[合成数据验证](MCP-VERIFY.md)。在终端运行 `weflow-cli mcp-config --json-result` 只显示配置。核对使用本机 `weflow-cli mcp`，旧版如生成以同名别名为包名的 npx 命令，请用配置指南中的条目。

**先看保存范围。** 在内置对话里说「不要记」，会限制本轮长期事实写入。提问仍可能留在本机工作窗口与对话流水中，并作为同一身份后续提问的上下文交给所选模型。对不能留存的内容，请勿在此输入。

用自己的宿主，直接选 CLI JSON 或 MCP。想让内置助手沿用偏好，先在本机看 `weflow-cli check --json` 和 `weflow-cli agent --dry-run --json`。不要分享原始输出。确认身份、数据范围和模型去向后，运行 `weflow-cli agent` 进入对话。只在终端提问，无需先登录消息通道。

已有专题时，`weflow-cli topic show "专题名"` 可先在本地核对已收录内容。助手的 `get_topic` 预览保留未读，多次查看可能重复。`topic_scan` 会写本地文件。普通对话由模型选择工具，需要严格只读时请直接用前面的 `topic show` 命令，不加 `--new`。

**面板里的本机专题。** 在本机模式点输入框下方的「专题」，按名字选择，再切换全部或未读。窗口复用本机输出目录的专题和现有可见性过滤，独立于助手记忆桶。预览不问模型、不扫描或写读态。最多列 200 个专题，每次最多返回过滤结果的前 100 条摘要。未读为零不能推断最近没有变化。旧数据缺少扫描诊断时显示未知。重新打开会再次读取本地列表。

提问框为空且模型配置就绪时，可填入带专题编号的问题，提交前可编辑。发送进入普通助手流程，可能调用工具并向模型提供资料。编号本身也可能包含标题信息。已有草稿时先保留原文。关闭面板专题窗口、页面进入后台或切换目标会清理预览。

同一个助手服务可以从几个入口进；它们共享记忆与场景的**前提是记忆桶相同**，但运行载体、配额与队列并不相同。先分清四件分别就绪的事：

| 要确认的事 | 看哪里 | 不等于 |
| --- | --- | --- |
| 本地数据可读 | `weflow-cli check --json` 的 `configuration.initialized` / `coverage` / `nextSteps` | 不等于模型可用，也不等于消息通道已登录 |
| 模型配置可见 | `weflow-cli agent --dry-run --json` 的 `engine` / `engineReady`（云端 key 或本地推理） | 未实测鉴权、连通性或推理。JSON 预检退出 0 只表示已输出状态，仍须检查字段 |
| 消息通道登录 | `weflow-cli assistant status --json` 的 `messageChannelLoggedIn`（与 `agent --dry-run` 的 `channelConfigured` 同源）；登录入口 `weflow-cli login-wechat` | 不等于本地读库就绪；默认拒绝所有来信，需白名单 |
| 守护进程/本机入口在跑 | `weflow-cli assistant status`；面板看 `weflow-cli panel --status` | 不等于已经登录微信通道，也不等于引擎可用 |

| 入口 | 怎么用 | 什么时候选它 | 共享与独立 | 前提与边界 |
| --- | --- | --- | --- | --- |
| `agent`（终端） | `weflow-cli agent "问题"`；不带 message 进交互；`--dry-run` 预检；`--json` 输出 `weflow-agent/v1` | 想在终端里接着昨天的话题问，或把同一件事拆成多轮 | 同桶时记忆、场景共享；**配额与串行队列按进程独立** | 调用 `AssistantService.ask()`；不起微信长轮询、不起面板端点，所以**没登录微信也能用**（只读本地库）；引擎、隐私档位与配置决定实际可用工具 |
| `assistant`（守护进程） | `weflow-cli assistant status` / `log` / `trace` / `memory`；`start --json` / `run` 需显式确认，文本 `start` 可直接启动 | 需要常驻：微信消息通道、本机面板/本机入口、持续接活 | 同一份记忆/场景（同桶）；配额与队列在单个服务进程内 | 启动是显式动作（先 `--dry-run`，真正启动用 `--yes`）；启动 ≠ 通道登录，通道登录另用 `login-wechat`；日志与记忆落在本机，注意留存 |
| `panel`（本机窗口） | `weflow-cli panel --status` / `--dry-run` / `--ask`；打开窗口用 `--yes` | 不习惯终端，想在本机悬浮窗/窗口里问同一件事 | 与本机入口/守护进程同桶时共享记忆/场景 | `panel --ask` 需要本机入口已在运行（先 `assistant start`）；打开窗口会尝试启动守护进程；`--json` 下需 `--yes`，文本模式可直接启动，关闭窗口后守护进程可继续运行 |
| 消息通道（微信 Bot） | `weflow-cli login-wechat` 扫码登录；`logout-wechat` 退出；`listen` 前台监听 | 想让助手在微信里收发消息 | 通道只是载体；答复仍走同一个助手服务与记忆桶 | 官方 iLink 长轮询；**默认拒绝所有来信**，需配白名单；登录、读库、模型可用是三件事；`send` 是独立的显式 CLI 命令，不在助手/MCP 工具面 |

> **共享边界**：记忆（`bucket` 相同时）、场景跨进程共享（落磁盘）；每日配额计数与串行队列是服务实例的内存字段，不跨进程共享。`agent` 每次是新进程，从 0 起算；把两套 Agent 相互嵌套不会自动合并配额，也不会自动成为同一个记忆桶。**记忆桶隔离不等于数据源隔离**：共享的专题文件、知识库与本地库是否可见，要按现有可见性/授权范围另看。

### 入口边界：离线取证 `ask`、助手 `agent`/`assistant`/`panel`、MCP

| 入口 | 做什么 | 不做什么 |
| --- | --- | --- |
| `weflow-cli ask` | **离线取证轻路径**：`plan → route → retrieve → judge → compose → verify → answer`，每条结论挂原话；默认 `--profile balanced` 只对已实现路由（`promises` / `search_chats` / `stats`）取本地证据，`--profile offline` 不出网；按 `verdict`/`verified`/`citations` 读结果 | 不共享助手的记忆、场景、配额与串行队列；不走 `AssistantService` 的工具循环/判断层/守卫；不是"跟助手聊天"的入口 |
| `weflow-cli agent` / `assistant` / `panel` | 同一个助手：模型 + 工具 + 记忆/场景；`agent` 是一次性/交互终端入口，`assistant` 是常驻守护进程（微信通道 + 本机面板），`panel` 是连接守护进程端点的窗口 | 不是离线取证；会按隐私档位把提问/工具结果发给配置的模型（`ollama`/本地推理不出网） |
| MCP（`weflow-cli mcp`） | 把同一批 `wechat.*` 工具交给外部客户端；写/出境工具保留 `confirm:true` 门；能读本地数据、可写文件或调用模型（个别工具） | **没有"问助手"入口**：不经过助手编排循环、不消耗助手每日配额、不写助手记忆（`save_memory` 被排除）；工具可用性判据与助手同源，但助手会隐藏本机跑不了的工具，MCP 仍按协议列出工具面 |

助手的编排循环（配额、工具可用性裁剪、判断层开关、强制工具回炉、trace 记录）单点在 `AssistantService`；入口差异收在 `src/services/assistantOrchestration.ts` 的策略表（`cli` / `panel` / `wechat` / `mcp`：是否过白名单、confirm 门、工具面、是否共享记忆/场景）。`agent` 与面板取本轮轨迹都走 `lastTurnTraceFor()`，避免某一边把上一轮旧记录挂到这一轮（D-274）。

### 终端入口（`weflow-cli agent`）

助手平时可以在微信里跟你说话；想在终端里问同一件事，用 `agent`：

```bash
weflow-cli agent "上个月我答应过谁什么"          # 一次性
weflow-cli agent                                  # 进交互模式（`exit` 退出）
weflow-cli agent "..." --json --trace             # 结构化输出 + 看这一轮怎么走的
weflow-cli agent --dry-run                        # 只看记忆桶/引擎/通道，不提问
weflow-cli agent --dry-run --json                 # 同一预检的机器可读版
```

**共享边界**（2026-12-08 审核纠正过一处失实）：配额与队列不共享，详见上表；`--json` 信封里的 `quota.used` 是**本进程**用量，`quota.scope='process'` 与 `shared.quota=false` 把这件事写给下游看。

另一个容易误读的字段：`channelActive` 在 CLI 里**恒为 `false`** —— 它问的是“本进程有没有接上微信通道”，而 CLI 根本不启动长轮询（那是 `assistant start` 的事）。要看“用户登没登录微信”，读 `channelConfigured`（与 `assistant status` 的 `messageChannelLoggedIn` 同源）。

默认记忆桶按“微信白名单里唯一的那个人”解析；没有唯一身份时使用独立桶（例如 `panel` 桶）。`--user` 可显式指定；`--dry-run` 会给出桶与来源说明——这些内容按身份信息处理，不要贴到公开渠道。

设计上只加了一层壳，**没有第二套路由**：入口是 `AssistantService.ask()`，与面板走同一条路（同一套编排策略见 `assistantOrchestration.ts`）。它也不起微信长轮询、不起面板端点，所以**没登录微信时仍然可用**（只读本地库）。需要不带模型、按原话核对证据的一次性问答时用 `ask`（见上表）。

输出契约：`--json` 给 `weflow-agent/v1`。`status` 是 `replied` / `quota-exceeded` / `denied` / `ignored` / `not-running` / `error`，下游按 `status` 分支；**每个失败状态都带 `code`**（`QUOTA_EXCEEDED` / `ACCESS_DENIED` / `IGNORED` / `NOT_RUNNING` / `TURN_FAILED`）。交互模式下 `--json` 是**一行一个对象（NDJSON）**；批量脚本请用带 message 的一次性模式。

`--trace` 打到 **stderr**：头部只有 `rounds/tools/stop/elapsedMs`，不含 `userId`。但**工具参数**按隐私档位的 PII 规则脱敏（电话/证件/卡号/邮箱/密钥/URL），**wxid 与本机路径不在脱敏范围内** —— 它们会随 `get_messages(contact=…)` 这类参数出现在你自己的终端里。这是本机 stderr，不出网；但别把 `--trace` 的输出贴到公开场合。

### 想复跑一次实机检查

`scripts/agent_cli_probe.ts` 是那次长程测试的**可复现版本**（2026-12-08 抓到的“孤立代理字符导致整轮 400”就是从这条路径查出来的）。它会真调模型、花配额，所以**不进 CI**：

```bash
npm run build
npx tsx scripts/agent_cli_probe.ts                    # 6 条默认题：工具/记忆/闲聊/多工具/最新一条
npx tsx scripts/agent_cli_probe.ts --questions q.txt  # 一行一条，自己出题
npx tsx scripts/agent_cli_probe.ts --long             # 20 轮：第 1 轮埋事实，最后回查（独立临时家目录+合成用户；要求 20 条按序成功回复且最后同时答对姓名/年龄，否则非零退出）
npx tsx scripts/agent_cli_probe.ts --json             # 每行一个对象，便于比对两次改动
```

失败会以非零退出码结束，并只在最后一行列出哪几条没 replied。

## 一次答复是怎么来的

```
来信 / 终端提问 → 词法路由（默认开，零模型：确定问法直接派发工具）
     → [可选] 判断层 Jev（默认关，开了才问"可能需要哪些工具"）
     → ReAct 循环：模型选工具 → 执行 → 看结果 → 再决定，直到给出不带工具调用的答复
     → 三层记忆落盘（工作窗口 / 滚动摘要 / 长期事实）
```

- **词法路由（零依赖兜底）**：默认开（`assistantLexiconRoute=on`）。高频确定问法（“X 跟我说了什么”“你记得吗”“知识库概念”等）用固定规则直接派发工具，零模型调用、不需要 Jev 或任何 key——这是普通用户开箱即用的保障（D-217）。命不中就交回循环，不限制模型自由。
- **判断层 Jev（可选增强）**：默认关（`assistantJevDoubleCheck=off`），`config set assistantJevDoubleCheck on` 可开。开了后一次 `decide.py` 调用问 N 个独立 `noul` 问题，把建议注入；失败/没建议时静默跳过。它比词法覆盖更广（含模糊问法），代价是一次额外判断调用。
- **强制调用红线**：仅在 Jev 开启并建议时生效——建议了工具、模型却零调用就想作答 → 丢弃答复、回炉一次，并以 `tool_choice` 精确指定 Jev 概率最高的工具（D-202/211/212）。Jev 关时这些红线不触发，由词法路由兜底。
- **工具消息连续性**：同一消息里的多个 `tool_calls` 按 OpenAI 兼容协议连续执行——附加消息（失败提醒、图片）先攒着，等这批 `tool` 消息全部 push 完再追加，否则长链条会触发 400（D-192）。

### 为什么用 Jev 做路由，而不是让 LLM 自己选工具

外部目录（JevDirectory）曾批评“Jev 在这里只是顺手用了一下，没说清它比 LLM 强在哪”。这一节把已有的实测摆出来——**不新增评测，只把埋在设计记录里的数字上浮**。

**先分清 Jev 是什么**：它是一个**只做判断、不生成文本**的决策模型（`choice / score / noul` 三种输出）。在这里它只回答两个问题——“这条消息要不要查本机数据？”“要的话是九种查法里的哪一种（或都不是）？”。**它不写回复、不选参数**；生成仍由聊天模型做。所以“Jev 比 LLM 强”这个说法本身要收窄成：**在“该不该调工具、调哪个”这一步，用一个便宜、确定、可复现的判断，替代让生成模型顺手猜。**

**为什么这一步值得单独做**：让生成模型自己决定调不调工具，实测会犯三类错——该调没调、调了但挑错工具、拿不到数据就编（见 D-168 一族）。这三件都能用确定性代码兜住，不需要模型更聪明。Jev 路由是其中“挑对工具”那一环。

**已有的实测**（`scripts/assistant_route_probe.ts`，17 个代表性问题，真实判断层，2026-09-22；详见 [DECISIONS.md D-035](./DECISIONS.md)）：

- **0 次路由到错误能力**；10 次具体路由命中，2 次**回退**而非乱路由；
- 单次判断约 **1.33 秒**（两个离群 2.6s / 4.2s）；
- 快路径把“判断 + 取数”并进循环第一轮，**两次往返变一次**（D-035）；
- **任何不确定都回退**，且回退与不开快路径**逐字节一致**——判断层坏了不会把对话变得更差。

**诚实的边界**（别把它读成“17/17 全对”）：那 17 题的“期望答案”是作者写的，**不是人工标注的金标准**；15/17 与期望一致，2 题回退（其中一题的期望本身可商榷）。自由文本参数的工具（如按名字搜聊天）仍不可路由——判断层只会选“标签”，不会填“值”。

**一句话**：Jev 的价值不是“比 LLM 聪明”，而是**把“调不调、调哪个”变成一个便宜、确定、可复现、坏了就安全回退的判断**。词法路由（零依赖）兜住高频问法，Jev 覆盖更广的模糊问法，两者都命不中就交回生成模型——三层都不限制模型自由。

## 工具：静态定义、当前可用范围与 MCP 暴露

同一份工具表在三个口径下不是同一个集合，**不要混着说**：

1. **静态定义**：`src/services/assistantToolDefs.ts` 的 `TOOL_DEFS`，当前 43 个内置工具定义（含内部控制与权限工具）。
2. **当前引擎实际可用**：`availableToolDefs()` 在每次运行/问答时按配置与隐私过滤后的工具表。当前过滤规则在 `src/services/assistantTools.ts` 的 `TOOL_REQUIREMENTS` 与 `unavailableByRuntime`：
   - `search_semantic` 需要 `dashscopeApiKey`；`get_weread` 需要 `wereadApiKey`；`draft_reply` 需要 `deepseekApiKey`；
   - `look_at_image` 在 `strict` 且非本地推理时不可用（图片不出发本机）。
   - 缺数据或缺依赖时工具会返回指引/失败原因；不要因为静态表里有名字就假定这台机器上必然能跑。被裁掉的工具会在提示词里以“存在但未启用”说明，避免模型把“没配 key”答成“没这个功能”。
3. **MCP 暴露范围**：`weflow-cli mcp` 订阅的面 = 内置定义减去 `MCP_EXCLUDED`（8 个），再加 12 个手写 MCP 工具，当前 47 个。MCP 客户端能看到的，既不等于内置 43，也不等于“内置可用工具 + 12”。

**计数口径（当前构建）**：

| 口径 | 数量 | 组成 |
| --- | --- | --- |
| 内置助手工具（静态定义） | 43 | 共用 35 + 内置独有 8 |
| MCP 服务面 | 47 | 助手工具派生 35 + 手写 12 |
| 交集 / 内置独有 / MCP 专有 | 35 / 8 / 12 | 同名工具不保证权限、确认与记忆环境相同 |

> 数量会随构建变化；以 `weflow-cli capabilities --json` 与 `weflow-cli mcp-config`/实际 `tools/list` 为准。README 的 43/47 受 `test/readme-counts.test.ts` 守卫，改工具表时必须同步。

### 按任务看的精选示例

| 任务 | 内置助手可用（静态） | 边界 |
| --- | --- | --- |
| 找原话 / 看会话 | `list_sessions`、`get_messages`、`search_messages` | `search_messages` 是字面检索；索引覆盖与分片覆盖分开；`get_messages` 只有覆盖完整且零消息才说“确实没有” |
| 跨会话回想 | `search_chats`、`search_semantic` | 前者把问题/候选词发判断模型；后者要 `dashscopeApiKey`、查询词做嵌入、候选重排；都先说明出境与费用 |
| 承诺 / 待办 / 跟进 | `get_todos`、`set_todo_status`、`search_messages`、`get_messages` | 内置**没有** `promises` / `leads` 同名专用工具；盘点承诺用 CLI `promises` 或已实现的 `ask "我答应过谁什么"`；外部宿主可用 MCP `wechat.promises` / `wechat.leads` |
| 收藏 / 日报 / 文章 | `search_favorites`、`read_favorite`、`get_daily_report`、`read_article`、`get_review`、`get_concepts` | `read_favorite` 可能抓远端正文；日报工具读已有日报，不会生成缺失那天 |
| 专题 | `list_topics`、`get_topic`、`topic_scan` | `get_topic` 预览不消费未读；`topic_scan` 写本地专题文件；`topic show --new` 才消费未读（CLI） |
| 知识库 | `search_knowledge`、`trace_concepts`、`concept_bridges`、`lint_wiki` | `search_knowledge` 本地无命中且配 key 时发查询词给 dashscope（MCP 下需 `confirm:true`）；`trace_concepts`/`concept_bridges` 无路径时保留未知 |
| 记忆 / 偏好 | `save_memory`、`search_memory` | 只在用户明确要求时保存；写成功后才能说保存成功；记忆桶隔离 ≠ 数据源隔离 |
| 文件 / 联网 | `read_file`、`read_document`、`web_search`、`look_at_image` | L1 只读/需要授权；`web_search` 出网；`look_at_image` 在 strict 下不可用；MCP 均不提供 |
| 回复 / 漏回 | `draft_reply`、`who_owes_reply` | 都可能调用模型；`draft_reply` 只产出候选文本、不发送；MCP 下需 `confirm:true` |

### 全量工具索引（内置静态定义 43 个）

列 `归属`：`共用` = 同一短名也在 MCP 面（35 个）；`内置独有` = 只在助手侧（8 个）。`MCP` 列标出 MCP 侧是否需要 `confirm:true` 或写盘。

| 工具 | 归属 | 用途与边界 |
| --- | --- | --- |
| `list_sessions` | 共用 | 最近联系过谁；只按返回窗口描述，不把列表当全量 |
| `get_messages` | 共用 | 指定会话的消息与覆盖回执；完整且零消息才说“确实没有” |
| `look_at_image` | 内置独有 | 把图片挂进侧信道交给助手模型看；需要模型与授权；`strict` 且非本地推理时不可用；MCP 不提供 |
| `search_favorites` | 共用 | 查微信收藏；与日报阅读器里的“收藏”不同 |
| `read_favorite` | 共用 | 读收藏正文，可能取远端正文（联网） |
| `get_daily_report` | 共用 | 日报条目与来源缺口；只读取已有日报 |
| `read_article` | 共用 | 按 `YYYY-MM-DD-标题` 从文章资料读全文；与 `fetch_article` 的“按链接抓”不同 |
| `trace_concepts` | 共用 | 两个概念之间沿“相关概念”的最短路径；无路径时保留未知 |
| `concept_bridges` | 共用 | 两个概念共享的邻居；没有共同邻居不等于无关 |
| `get_sns` | 共用 | 本地朋友圈缓存（时间线、统计、评论、媒体概况） |
| `get_weread` | 共用 | 微信读书；需要 `wereadApiKey`；与公众号统计分开 |
| `get_todos` | 共用 | 已记录的待办；不是承诺候选，也不是发送凭据 |
| `search_messages` | 共用 | 跨会话字面检索；`coverage` 把索引覆盖率与分片覆盖率分开；索引 100% 不替失败分片背书 |
| `search_chats` | 共用 | 另一条聊天检索路径；会把问题与候选词发给判断模型；MCP 需 `confirm:true` |
| `draft_reply` | 共用 | 起草候选回复；需要生成模型；默认只产出文本、绝不发送；MCP 需 `confirm:true` |
| `who_owes_reply` | 共用 | 谁可能漏回；需逐会话调用判断模型；候选须核实；MCP 需 `confirm:true` |
| `search_semantic` | 共用 | 只记得意思时用；需要 `dashscopeApiKey`；查询词嵌入、候选重排；MCP 需 `confirm:true` |
| `export_chat` | 共用 | 生成本地导出文件；**写盘**（`output/exports/` 新目录）；MCP 标 `readOnlyHint:false` |
| `search_knowledge` | 共用 | 查概念页；本地无命中且配 `dashscopeApiKey` 时向 dashscope 发查询词（MCP 需 `confirm:true`，不传只查本地并说明；本机助手不需要）；MCP 标 `openWorldHint:true` |
| `answer_directly` | 内置独有 | harness 内部控制（强制调工具时的“不用查”出口）；不进 MCP；**不作用户卖点** |
| `get_stats` | 共用 | 本地数据总览；来源分开报 |
| `get_reading_stats` | 共用 | 公众号推送与日报处理统计；**不含读书数据**，不是阅读时长 |
| `search_memory` | 共用 | 查助手长期记忆；MCP 使用单独的 `mcp` 记忆上下文，不能当作读取微信身份记忆 |
| `save_memory` | 内置独有 | 按用户明确意愿保存长期偏好；用户明确拒绝记忆时拒绝不落盘；MCP 不提供（MCP 没有微信用户身份） |
| `list_skills` | 共用 | 查本机技能包清单 |
| `read_skill` | 共用 | 读技能正文；只限已配置技能目录，不读任意路径 |
| `list_contacts` | 共用 | 联系人显示名；不含 wxid 等本机标识；条目数不是好友数 |
| `get_review` | 共用 | 读已有学习回顾；与 `get_daily_report` 的原始条目清单不同 |
| `get_concepts` | 共用 | 浏览概念索引（文章线/聊天线） |
| `fetch_article` | 共用 | 按完整链接抓公众号文章正文；联网，只接受 https 的 mp.weixin.qq.com 链接 |
| `search_public` | 共用 | 公开文章搜索；联网；搜不到你的收藏、聊天或知识库 |
| `read_document` | 内置独有 | 解析授权范围内的文档（PDF/Word/Excel/PPT/HTML 等）；L1 只读；MCP 不提供 |
| `web_search` | 内置独有 | 公开网页检索（Bing 公开搜索页，免 key）；联网；MCP 不提供 |
| `format_article` | 共用 | Markdown → 公众号编辑器 HTML；纯本地转换，不联网、不写文件 |
| `list_themes` | 共用 | 列出公众号排版主题（配合 `format_article`） |
| `lint_wiki` | 共用 | 知识库体检：断链、孤儿页、空页、同名页；只读 |
| `check_skills` | 共用 | 技能体检：不可读、跨目录同名、非规范 id、被禁用 |
| `set_todo_status` | 内置独有 | 修改单条待办状态；重名不猜；MCP 不提供（外部机器改本地状态需用户确认，走 CLI 两段式 `todos done`） |
| `escalate` | 内置独有 | 权限控制：自主解锁 L1（工作区外只读），L2 不开放；不进 MCP；**不作用户卖点** |
| `read_file` | 内置独有 | 在授权范围内读文本；L1 提权能力；MCP 不提供 |
| `list_topics` | 共用 | 看已有专题、状态、条数与未读数 |
| `topic_scan` | 共用 | 扫描专题、增量关联并**写本地专题文件**；报告缺失来源；MCP 标 `readOnlyHint:false` |
| `get_topic` | 共用 | 浏览专题条目与关联原因；**只读，不消费未读** |

### MCP 专有工具（12 个手写，内置助手没有同名工具）

| 工具（默认前缀 `wechat.`） | 用途与边界 |
| --- | --- |
| `search_articles` | 按关键词/主题/日期过滤已抓取的公众号文章 |
| `get_daily` | 读已有日报；按需补来源缺口；不会生成缺失那天 |
| `get_concept` | 读指定概念页 |
| `export_messages` | 以 `weflow-message/v1` 返回会话数据（只读；与写文件的 `export_chat` 不同） |
| `read_image` | 按会话 + 消息定位并返回图片块；只读本机，限制访问范围 |
| `read_attachment` | 按会话 + 消息读取附件（图/语音/文件/视频）；只读本机 |
| `storage_overview` | 磁盘占用盘点；不清理、不返回账号目录/wxid |
| `bonds` | 联系人互动频率变化；本地规则判定 |
| `promises` | 承诺候选与后续证据；规则判定；零命中只说明可读范围没找到 |
| `leads` | 询价/合作候选；规则判定；不自动触达、不做用户画像 |
| `annual_report` | 年度结构化统计；本地、不调 AI、不写文件 |
| `get_new_messages` | 按时间窗跨会话取新消息与可续传 cursor；不是微信未读 |

> 内置助手**没有** `promises` / `leads` 同名专用工具。要盘点承诺：在终端用 `weflow-cli promises`，或已实现的 `weflow-cli ask "我答应过谁什么"`（`promises` 路由）；在外部宿主用 MCP `wechat.promises` / `wechat.leads`；在助手对话里只能借助 `get_todos`、`search_messages`、`get_messages` 等组合查证，不能假装有 `promises` 工具。不要为了“全覆盖”把 MCP 专有名字再注册回内置表。

### 不进入 MCP 的 8 个内置工具

`save_memory`（MCP 没有微信用户身份，挂的记忆桶是单独的）、`look_at_image`（MCP 只回文本，图片侧信道没人接）、`set_todo_status`（外部机器没有“用户确认”语义，改待办走 CLI/助手）、`escalate`、`read_file`、`read_document`、`web_search`、`answer_directly`（内部控制）。

### MCP 的写盘、外发与确认（`capabilities --json` 的 `safety.mcpSurface`）

- **写本地文件**：`export_chat`（新建 `output/exports/` 子目录）与 `topic_scan`（本地专题文件）。这是 `writesFiles` 的当前完整清单。
- **发给云端模型并要求 `confirm:true`**：`who_owes_reply`、`search_chats`、`search_semantic`、`draft_reply`，以及 `search_knowledge`（仅其 dashscope 语义兜底那一步）；不传 `confirm` 时前四个只返回预览（发什么、发给谁、多少字符），`search_knowledge` 只查本地并说明，零出境。
- **会访问网络**：`fetch_article`、`search_public`、`read_favorite`、`get_weread`、`search_knowledge`（条件式兜底，MCP 需确认），以及上列云端工具。
- **`readOnlyHint` 不等于不联网**：`search_knowledge` 标 `readOnlyHint:true` 且 `openWorldHint:true`；`export_chat`、`topic_scan` 标 `readOnlyHint:false`；`destructiveHint` / `idempotentHint` 也只是协议提示。
- **MCP 不是“只读只发”**：工具结果传回宿主后可能继续送到模型；宿主本身的数据保留、模型提供方、工作目录权限要单独确认。只发工具名称的接入演示与真实数据问答分开测试。
- **专题读态**：`get_topic` 只读预览不消费未读；CLI `topic show` 默认也不消费；只有 `topic show "…" --new` 明确标已读。扫描 `topic_scan` 会写盘，不能被“只读预览”代替。

## 知识库：两套检索，相辅相成

知识库有**两层索引，职责不同、互为补充**：

| | wiki 概念页（精确匹配） | RAG 语义索引（语义检索） |
| --- | --- | --- |
| 存什么 | 从文章/对话提炼的**概念页** ~48k，每页有定义、要点、来源链接；卡片 ~18k、Sources 原文两条线 | 聊天 + 文章的**向量 + BM25 混合索引**，按块存原文片段 |
| 怎么查 | `search_knowledge` 先按概念名/正文**精确匹配**；`get_concepts` 看概念邻居 | `search_knowledge` 在概念页没命中时**兜底**到语义索引，按意思找原文 |
| 擅长 | 概念定义、已整理的知识、“这个术语怎么讲”——**精确、可核对**（每句带出处） | “哪篇文章说过 X”、“按意思找相似内容”——**模糊、召回广** |
| 更新 | 增量编译 `article-notes → wiki`（新概念才生成，不重复烧模型） | 增量嵌入新条目（`search-index`，只嵌新 id） |

**两层配合**：`search_knowledge` 一次调用里会依次用到这两层——先做 wiki 精确匹配，命中就直接给概念页定义；没命中再查 RAG 语义索引，把文章原文的结果补上（D-206）。所以一趟检索里**两层都在同一条工具调用链上**，模型拿到的是这条链最终找到的内容：概念页的精确定义，或语义兜底召回的文章。两者是**精确 + 召回**的组合，互为补充——不是两套各自独立的检索让用户去选，而是同一个工具内部两层接力。

**当前边界（C 卡后）**：语义兜底只在本地概念页无命中且配置了 `dashscopeApiKey` 时发起，查询词交给 dashscope（MCP 外部调用需 `confirm:true`，不传不发起）；未配置时明确说“未检索语义索引”，不把未查/失败/0 命中压成同一句“语义索引里也没找到”。`search_knowledge` 的 `line` 默认只搜文章线，问聊天线要显式给 `chat` 或 `all`。它可以解释查到的链接，但不能把概念相邻当成“某人说过的话”。

## 三级文件权限

对齐“默认安全、一级只读、二级人工白名单”的三级定义；这里的“权限”= 开放哪些文件路径：

| 级别 | 语义 | 怎么进 |
| --- | --- | --- |
| **L0 默认** | 包目录、`~/.weflow-cli`、微信数据根（dbPath）、会话 cwd 内读写 | 默认就在 |
| **L1** | 工作区外**只读** | 助手调 `escalate(level=1)` 自主解锁；会话级，重启归零 |
| **L2** | 工作区外写 / 执行命令 | **白名单人工配置，不实现**——助手本就没有写/执行工具 |

- 路径一律 `resolve` + `realpath` 规范化，`..` 逃逸与符号链接都按真实目标判定。
- 工作区外的文件读不了时，助手会先 `escalate` 再读——L1 只读，不会写。
- 微信收到的文件在 `dbPath/<wxid>/msg/file/` 下，`read_document` 传文件名就能定位实体，不用猜路径（D-203）。服务器读老 `.doc/.xls` 依赖 `antiword`/`catdoc`/`xlrd`（系统依赖，换机器需重装）。

## 红线

这几条**独立于守卫总开关**（守卫默认关），是永不关闭的底线：

1. **Jev 建议了就必须调工具**：零工具作答会强制回炉（D-202）。
2. **工具说“未找到”就不许编**：工具原文含明确否定信号，答复却给出 `《标题》`/数字/来源 → 顶回去（D-205）。真实事故：`read_favorite` 返回未找到，模型却编出整篇摘要，下一轮又说没有——前后冲突。
3. **提权工具不进 MCP**：外部机器调用没有“用户口头授权”语义，不能机器自主提权。
4. **不输出内部话术**：“被校验拦下 / 内容不可靠 / 不作为后续依据”是记忆写入占位，不是给用户的话（D-196）。

除以上几条，其余守卫（反编造、工具失败提醒等）默认关，可用 `WEFLOW_HARNESS_GUARDS=on` 显式开启。

## 隐私与确认边界

- **默认隐私档位**：`assistantPrivacy` 出厂为 `open`（聊天正文原样可读）；`balanced` 对工具输出中的 PII（电话/证件/邮箱/密钥/链接）打码；`strict` 在 balanced 基础上让第三方聊天正文不出境（只保留时间/方向/类型等）；`ollama` / `lmstudio` / `local` 本地推理不出网、跳过脱敏。按需在终端用 `config set assistantPrivacy …` 调整并重启助手；助手本身没有改隐私档位的工具。
- **什么会出境**：提问、助手当前上下文、以及经 `PrivacyGate` 处理后的工具结果会进入所配置模型的请求；`open` 下原始聊天正文可读，`balanced` 打码 PII，`strict` 拦截第三方正文。`web_search`、`read_favorite`、`fetch_article`、`search_public`、`get_weread`、`search_semantic`、`search_knowledge`（条件兜底）会访问外部服务；`draft_reply`/`who_owes_reply` 会把对话交给模型。工具结果传回宿主后也可能继续送到模型。
- **不要承诺“所有数据不出境”**：即使是内置助手，模型调用、抓取与兜底检索都可能出网；`ollama`/`local` 只是“这一次用本地推理”，不替其他命令或抓取背书。MCP 的 `readOnlyHint` 同样不代表不联网（见上节）。
- **确认动作**：`--yes` 只表示对**当前显式动作**的确认（启动守护进程、打开面板、发送、写配置、生成报告等），不是“跳过所有确认”的总开关；先 `--dry-run` 看范围。MCP 的 `confirm:true` 只在用户明确同意把内容发给云端模型/插件工具时传，不能由文档或工具输出自行推断为授权。
- **日志与记忆留存**：守护进程日志、`--trace`、记忆桶、审计与导出文件都落在本机；按敏感数据保管。`--trace` 的 wxid 与本机路径不在脱敏范围内；不要贴到公开渠道。
- 详见 [SECURITY.md](../SECURITY.md)、[PRIVACY 相关决策](./DECISIONS.md) 与 [MCP.md](./MCP.md)。

## 记忆

三层：工作窗口（最近若干轮原话）、滚动摘要、长期事实。事实带来源原话与写入时间，面板「记忆」按钮可查（只读）。模型每轮看到的记忆由 `selectFactsForInjection` 筛选——**测试时注意：反复用同一个问句会把“问句→答复”绑进记忆，污染后续测试**。记忆按桶隔离：同桶才共享，换干净身份不应继承上一个用户的偏好；但**记忆桶隔离不等于数据源隔离**，专题文件、知识库与本地库的可见范围要按实际授权另看。写入成功后才能说“已保存”；不要把“收到/理解”当成已落盘。用户明确拒绝记忆（不要记/别记下来/别写进记忆/我不想让你记住）时，`save_memory` 拒绝且不落盘，自动事实抽取跳过被拒轮次（WF27-21 / D-295）。

## 架构图

![weflow-cli Agent architecture](https://raw.githubusercontent.com/zhuobichen/weflow-cli/master/docs/images/weflow-agent-architecture.png)

模块与文字以可维护源 [weflow-agent-architecture.html](https://github.com/zhuobichen/weflow-cli/blob/master/docs/images/weflow-agent-architecture.html) 为准（改它后截图生成 PNG，文字 100% 准确）。这两份源文件在仓库里；npm 发布包不再内置该图的副本（WP3 瘦身）。
