# weflow-cli Agent

> **阶段：初步。** 自建 harness 是一个完整的 harness，轻量化、专为微信适配。设计出发点是持久化独立部署。目前循环、记忆、判断这块仍在打磨，接口与行为可能调整。

这是 weflow-cli 里唯一"会自己决定调什么工具"的部分。README 是门户，本篇收纳它的完整能力、工具清单、权限与可靠性设计；设计取舍的来龙去脉见 [DECISIONS.md](./DECISIONS.md)（按编号查）。

参与改进这个 Agent 时，先读 [AGENT_ITERATIONS.md](./AGENT_ITERATIONS.md)——那里记着每次迭代"试过什么没用、学到什么"，避免重复踩坑。

## 它跑在哪

Agent 是守护进程（`weflow-cli assistant start`）里的一个循环。同一个大脑、同一份三层记忆，可以从三个入口进：

| 入口 | 说明 |
|---|---|
| 微信 Bot 通道 | 官方 iLink 长轮询收发；默认拒绝所有来信，需配白名单 |
| 本机面板 | `weflow-cli panel`，悬浮球小窗，不登录微信也能用 |
| 云手机 harness | 独立浏览器 profile 的单窗口（`?agent=1`），带思考链面板；只连助手、不开会话镜像 |

三个入口共用同一份记忆与每日配额，不会各写一份。

## 一次答复是怎么来的

```
来信 → 词法路由（默认开，零模型：确定问法直接派发工具）
     → [可选] 判断层 Jev（默认关，开了才问"可能需要哪些工具"）
     → ReAct 循环：模型选工具 → 执行 → 看结果 → 再决定，直到给出不带工具调用的答复
     → 三层记忆落盘（工作窗口 / 滚动摘要 / 长期事实）
```

- **词法路由（零依赖兜底）**：默认开（`assistantLexiconRoute=on`）。高频确定问法（"X 跟我说了什么""你记得吗""知识库概念"等）用固定规则直接派发工具，零模型调用、不需要 Jev 或任何 key——这是普通用户开箱即用的保障（D-217）。命不中就交回循环，不限制模型自由。
- **判断层 Jev（可选增强）**：默认关（`assistantJevDoubleCheck=off`），`config set assistantJevDoubleCheck on` 可开。开了后一次 `decide.py` 调用问 N 个独立 `noul` 问题，把建议注入；失败/没建议时静默跳过。它比词法覆盖更广（含模糊问法），代价是一次额外判断调用。
- **强制调用红线**：仅在 Jev 开启并建议时生效——建议了工具、模型却零调用就想作答 → 丢弃答复、回炉一次，并以 `tool_choice` 精确指定 Jev 概率最高的工具（D-202/211/212）。Jev 关时这些红线不触发，由词法路由兜底。
- **工具消息连续性**：同一消息里的多个 `tool_calls` 按 OpenAI 兼容协议连续执行——附加消息（失败提醒、图片）先攒着，等这批 `tool` 消息全部 push 完再追加，否则长链条会触发 400（D-192）。

### 为什么用 Jev 做路由，而不是让 LLM 自己选工具

外部目录（JevDirectory）曾批评"Jev 在这里只是顺手用了一下，没说清它比 LLM 强在哪"。这一节把已有的实测摆出来——**不新增评测，只把埋在设计记录里的数字上浮**。

**先分清 Jev 是什么**：它是一个**只做判断、不生成文本**的决策模型（`choice / score / noul` 三种输出）。在这里它只回答两个问题——"这条消息要不要查本机数据？""要的话是九种查法里的哪一种（或都不是）？"。**它不写回复、不选参数**；生成仍由聊天模型做。所以"Jev 比 LLM 强"这个说法本身要收窄成：**在'该不该调工具、调哪个'这一步，用一个便宜、确定、可复现的判断，替代让生成模型顺手猜。**

**为什么这一步值得单独做**：让生成模型自己决定调不调工具，实测会犯三类错——该调没调、调了但挑错工具、拿不到数据就编（见 D-168 一族）。这三件都能用确定性代码兜住，不需要模型更聪明。Jev 路由是其中"挑对工具"那一环。

**已有的实测**（`scripts/assistant_route_probe.ts`，17 个代表性问题，真实判断层，2026-09-22；详见 [DECISIONS.md D-035](./DECISIONS.md)）：

- **0 次路由到错误能力**；10 次具体路由命中，2 次**回退**而非乱路由；
- 单次判断约 **1.33 秒**（两个离群 2.6s / 4.2s）；
- 快路径把"判断 + 取数"并进循环第一轮，**两次往返变一次**（D-035）；
- **任何不确定都回退**，且回退与不开快路径**逐字节一致**——判断层坏了不会把对话变得更差。

**诚实的边界**（别把它读成"17/17 全对"）：那 17 题的"期望答案"是作者写的，**不是人工标注的金标准**；15/17 与期望一致，2 题回退（其中一题的期望本身可商榷）。自由文本参数的工具（如按名字搜聊天）仍不可路由——判断层只会选"标签"，不会填"值"。

**一句话**：Jev 的价值不是"比 LLM 聪明"，而是**把'调不调、调哪个'变成一个便宜、确定、可复现、坏了就安全回退的判断**。词法路由（零依赖）兜住高频问法，Jev 覆盖更广的模糊问法，两者都命不中就交回生成模型——三层都不限制模型自由。

## 终端入口（`weflow-cli agent`）

助手平时在微信里跟你说话；想在终端里问同一件事，用 `agent`：

```bash
weflow-cli agent "上个月我答应过谁什么"          # 一次性
weflow-cli agent                                  # 进交互模式（`exit` 退出）
weflow-cli agent "..." --json --trace             # 结构化输出 + 看这一轮怎么走的
weflow-cli agent --dry-run                        # 只看记忆桶/引擎/通道，不提问
```

**共享边界要说清**（2026-12-08 审核纠正过一处失实）：

| 东西 | 是否跨进程共享 | 为什么 |
| --- | --- | --- |
| 记忆（`bucket` 相同时） | ✅ 共享 | 落在磁盘文件里 |
| 场景 | ✅ 共享 | 同上 |
| 每日配额计数 | ❌ **不共享** | `dailyCount` 是服务实例的内存字段；CLI 每次是新进程，从 0 起算 |
| 串行队列 | ❌ **不共享** | 同上（只在单个进程内保证不并发交错） |

所以"反复调 CLI 不受微信侧额度约束"是真的；信封里的 `quota.used` 是**本进程**用量，
`quota.scope='process'` 与 `shared.quota=false` 把这件事写给下游看。

另一个容易误读的字段：`channelActive` 在 CLI 里**恒为 `false`** —— 它问的是"本进程有没有接上微信通道"，
而 CLI 根本不启动长轮询（那是 `assistant start` 的事）。要看"用户登没登录微信"，读 `channelConfigured`
（与 `assistant status` 的 `messageChannelLoggedIn` 同源）。

默认记忆桶按"微信白名单里唯一的那个人"解析，所以 `--dry-run` 会把它打印出来；`--user` 可显式改。

设计上只加了一层壳，**没有第二套路由**：入口是 `AssistantService.ask()`，与面板走同一条路。
它也不起微信长轮询、不起面板端点，所以**没登录微信时仍然可用**（只读本地库）。

输出契约：`--json` 给 `weflow-agent/v1`。`status` 是 `replied` / `quota-exceeded` / `denied` /
`ignored` / `not-running` / `error`，下游按 `status` 分支；**每个失败状态都带 `code`**
（`QUOTA_EXCEEDED` / `ACCESS_DENIED` / `IGNORED` / `NOT_RUNNING` / `TURN_FAILED`）。
交互模式下 `--json` 是**一行一个对象（NDJSON）**；批量脚本请用带 message 的一次性模式。

`--trace` 打到 **stderr**：头部只有 `rounds/tools/stop/elapsedMs`，不含 `userId`。
但**工具参数**按隐私档位的 PII 规则脱敏（电话/证件/卡号/邮箱/密钥/URL），
**wxid 与本机路径不在脱敏范围内** —— 它们会随 `get_messages(contact=…)` 这类参数出现在你自己的终端里
（与微信里那条「轨迹」同口径）。这是本机 stderr，不出网；但别把 `--trace` 的输出贴到公开场合。

### 想复跑一次实机检查

`scripts/agent_cli_probe.ts` 是那次长程测试的**可复现版本**（2026-12-08 抓到的"孤立代理字符导致整轮 400"
就是从这条路径查出来的）。它会真调模型、花配额，所以**不进 CI**：

```bash
npm run build
npx tsx scripts/agent_cli_probe.ts                    # 6 条默认题：工具/记忆/闲聊/多工具/最新一条
npx tsx scripts/agent_cli_probe.ts --questions q.txt  # 一行一条，自己出题
npx tsx scripts/agent_cli_probe.ts --long             # 20 轮：第 1 轮埋事实，最后回查（验压缩后的记忆）
npx tsx scripts/agent_cli_probe.ts --json             # 每行一个对象，便于比对两次改动
```

失败会以非零退出码结束，并只在最后一行列出哪几条没 replied。

## 工具清单

工具按"这台机器跑得了什么"动态裁剪——缺依赖的工具不摆进工具表，避免模型去试、拿一串报错回来。

| 类别 | 工具 | 说明 |
|---|---|---|
| 微信数据 | `list_sessions` / `get_messages` / `search_chats` / `search_semantic` | 会话、聊天记录（含时间窗）、跨会话检索、语义检索 |
| 收藏与内容 | `search_favorites` / `read_favorite` / `fetch_article` / `search_public` | 收藏检索与正文、公众号文章抓取、公开文章搜索 |
| 社交与回顾 | `get_sns` / `get_weread` / `get_daily_report` / `get_review` / `get_stats` | 朋友圈、微信读书、日报、学习回顾、统计 |
| 待办与记忆 | `get_todos` / `set_todo_status` / `save_memory` / `search_memory` | 待办读取与状态翻转、长期记忆读写 |
| 知识库 | `search_knowledge` / `get_concepts` / `lint_wiki` / `list_skills` / `read_skill` | 概念页、概念索引、知识库体检、技能包 |
| 协作 | `draft_reply` / `who_owes_reply` / `list_contacts` / `check_skills` | 回复草稿（只产出文本、不发送）、谁在等回话 |
| 联网 | `web_search` | 通用网页搜索（Bing 公开搜索页，免 key） |
| 文件 | `read_file` / `read_document` | 纯文本 / 解析 PDF、Word(.doc/.docx)、Excel(.xls/.xlsx)、PPT(.pptx)、HTML；微信文件可按文件名定位 |
| 权限 | `escalate` | 自主解锁 L1（工作区外只读）；L2 不通过工具开放 |
| 内部控制 | `answer_directly` | Jev 建议下强制调工具时的"这条不用查"出口；不进 MCP（D-215） |

**MCP 子集**：MCP 的工具面从这张表派生，去掉 `save_memory`、`look_at_image`、`set_todo_status`，以及提权与文件/联网类的 `escalate`、`read_file`、`read_document`、`web_search`。它**不是纯只读**（`export_chat` 会写文件），但发送消息、发布文章、改配置、写助手记忆都没有工具可达。以 `weflow-cli capabilities --json` 的输出为准。

**缺数据时保守（B3）**：`get_messages` 走详细读附覆盖回执——覆盖完整且零消息才说「确实没有」；拿不到分片报告按「未确认」处理；有分片失败/读失败按「不完整」，并提示未读部分可能还有消息。`search_messages` 的 `coverage` 把**索引覆盖率**与**分片覆盖率**分开，索引 100% 不替失败分片背书。`get_daily_report` 在 `.articles.json` 有 `sourceStatus` 时追加「来源缺口」（成功/未更新/失败分别计数 + 已保留篇数），README 已自带来源状态时不重复。`ask` 的边界规则见 `docs/ASK_EVIDENCE_MAP.md`。

## 知识库：两套检索，相辅相成

知识库有**两层索引，职责不同、互为补充**：

| | wiki 概念页（精确匹配） | RAG 语义索引（语义检索） |
|---|---|---|
| 存什么 | 从文章/对话提炼的**概念页** ~48k，每页有定义、要点、来源链接；卡片 ~18k、Sources 原文两条线 | 聊天 + 文章的**向量 + BM25 混合索引**，按块存原文片段 |
| 怎么查 | `search_knowledge` 先按概念名/正文**精确匹配**；`get_concepts` 看概念邻居 | `search_knowledge` 在概念页没命中时**兜底**到语义索引，按意思找原文 |
| 擅长 | 概念定义、已整理的知识、"这个术语怎么讲"——**精确、可核对**（每句带出处） | "哪篇文章说过 X"、"按意思找相似内容"——**模糊、召回广** |
| 更新 | 增量编译 `article-notes → wiki`（新概念才生成，不重复烧模型） | 增量嵌入新条目（`search-index`，只嵌新 id） |

**两层配合**：`search_knowledge` 一次调用里会依次用到这两层——先做 wiki 精确匹配，命中就直接给概念页定义；没命中再查 RAG 语义索引，把文章原文的结果补上（D-206）。所以一趟检索里**两层都在同一条工具调用链上**，模型拿到的是这条链最终找到的内容：概念页的精确定义，或语义兜底召回的文章。"Claude Code 是什么概念"走前者拿定义，"端侧超节点"这种只在文章标题里出现的走后者找原文。两者是**精确 + 召回**的组合，互为补充——不是两套各自独立的检索让用户去选，而是同一个工具内部两层接力。

## 三级文件权限

对齐"默认安全、一级只读、二级人工白名单"的三级定义；这里的"权限"= 开放哪些文件路径：

| 级别 | 语义 | 怎么进 |
|---|---|---|
| **L0 默认** | 包目录、`~/.weflow-cli`、微信数据根（dbPath）、会话 cwd 内读写 | 默认就在 |
| **L1** | 工作区外**只读** | 助手调 `escalate(level=1)` 自主解锁；会话级，重启归零 |
| **L2** | 工作区外写 / 执行命令 | **白名单人工配置，不实现**——助手本就没有写/执行工具 |

- 路径一律 `resolve` + `realpath` 规范化，`..` 逃逸与符号链接都按真实目标判定。
- 工作区外的文件读不了时，助手会先 `escalate` 再读——L1 只读，不会写。
- 微信收到的文件在 `dbPath/<wxid>/msg/file/` 下，`read_document` 传文件名就能定位实体，不用猜路径（D-203）。服务器读老 `.doc/.xls` 依赖 `antiword`/`catdoc`/`xlrd`（系统依赖，换机器需重装）。

## 红线

这几条**独立于守卫总开关**（守卫默认关），是永不关闭的底线：

1. **Jev 建议了就必须调工具**：零工具作答会强制回炉（D-202）。
2. **工具说"未找到"就不许编**：工具原文含明确否定信号，答复却给出 `《标题》`/数字/来源 → 顶回去（D-205）。真实事故：`read_favorite` 返回未找到，模型却编出整篇摘要，下一轮又说没有——前后冲突。
3. **提权工具不进 MCP**：外部机器调用没有"用户口头授权"语义，不能机器自主提权。
4. **不输出内部话术**："被校验拦下 / 内容不可靠 / 不作为后续依据"是记忆写入占位，不是给用户的话（D-196）。

除以上几条，其余守卫（反编造、工具失败提醒等）默认关，可用 `WEFLOW_HARNESS_GUARDS=on` 显式开启。

## 隐私

默认 `assistantPrivacy=open`：聊天正文原样可读、不打码。`balanced`（PII 打码）、`strict`（挡第三方正文）可显式切回；`ollama` 本地引擎完全不出网。仅提问与答复文本发给所配置的 LLM，工具结果里的本机数据按档位决定是否出境。详见 [PRIVACY 相关决策](./DECISIONS.md) 与 [SECURITY.md](../SECURITY.md)。

## 记忆

三层：工作窗口（最近若干轮原话）、滚动摘要、长期事实。事实带来源原话与写入时间，面板「记忆」按钮可查（只读）。模型每轮看到的记忆由 `selectFactsForInjection` 筛选——**测试时注意：反复用同一个问句会把"问句→答复"绑进记忆，污染后续测试**。每版测试前用 `fresh-test.mjs`（在 `_tools/wx-mirror/`）清桶开新会话。

## 架构图

![weflow-cli Agent architecture](./images/weflow-agent-architecture.png)

模块与文字以可维护源 [weflow-agent-architecture.html](./images/weflow-agent-architecture.html) 为准（改它后截图生成 PNG，文字 100% 准确）。
