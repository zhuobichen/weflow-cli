# 2027-08 WF27-21 偏好与账号隔离回归

> 执行日：2026-12-31（提前执行 8 月维护项）。任务：**偏好与账号隔离回归**；验收面：**回放记忆切换、授权变更和多入口一致性**；判据：**无跨账号内容，拒绝后不落盘**。对应决策 [D-295](../DECISIONS.md#d-295)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：合成数据 + 隔离 HOME 临时目录；假消息通道 + 假 LLM；不联网、不调用付费模型、不写真实配置/记忆/微信数据。8 月另一项「跨日专题与内外部助手交叉验证」（WF27-20，6 名志愿者对比）是负责人任务，未代做。

## 0. 结论

| 验收项 | 回归结果 | 说明 |
| --- | --- | --- |
| 记忆切换 | ✅ | 两个账号的 facts / working 窗口 / 检索互不可见；切换账号时 system prompt 只注入当前账号事实；「清空记忆」只清当前账号（含会话提权），另一账号不受影响；面板桶解析随白名单/显式配置切换并如实说明是否共用 |
| 授权变更 | ✅ | 运行中移除白名单后**立即拒绝**（不回复、不调模型、不扣配额、不写记忆/事实、留 `DENY_DIRECT_NOT_WHITELISTED` 审计）；加入后立即放行；群白名单与 @ 门槛同样可运行中切换；改回后重新拒绝 |
| 多入口一致性 | ✅ | 同一记忆桶下，CLI 入口（`prepareCliEntry` 桶解析）、面板 `/api/ask` 与 `/api/memory`、微信入口看到同一份账号记忆；面板桶由服务端决定（`?bucket=` 无效）；MCP 的独立 `mcp` 桶读不到微信账号桶，且 MCP 工具面不暴露 `save_memory` |
| 无跨账号内容 | ✅ | 账号 A/B 各自事实、窗口、检索、提示注入、面板 `/api/memory`、MCP `mcp` 桶均未出现对方内容；被拒轮次不写入任何账号记忆 |
| 拒绝后不落盘 | ✅ 本轮修复 1 处缺口 | 用户明确说「不要记 / 别记下来 / 别写进记忆 / 我不想让你记住」时，`save_memory` 直接拒绝（内存/磁盘均不写）；自动事实抽取跳过被拒轮次且对账证据同步排除。此前模型换通路（工具或自动抽取）仍可能把用户拒绝的内容落盘 |

本轮代码改动：`src/services/assistantMemory.ts` 新增 `memoryWriteRefused()`（拒绝识别）并让 `extractFactsIfNeeded` 跳过被拒用户轮 / 对账证据过滤被拒原文；`src/services/assistantToolReceipts.ts` 的 `saveMemoryTool` 在 `ctx.userText` 命中拒绝时写 `refused` 回执并返回「用户已明确表示不要记下来，未保存」；`agentVersion` bump 到 **1.6.0**。其余为回归测试与文档。

## 1. 发现与修复：「拒绝后不落盘」的记忆通路

### 1.1 原行为（缺口）

- `saveMemoryTool` 只校验内容非空、去重与落盘失败，**不看用户这一轮说了什么**：用户说「不要把我住院的事记下来」后，模型若仍调用 `save_memory`，事实会立即 `addFact` 落盘。
- 自动事实抽取 `extractFactsIfNeeded` 把最近 `FACT_EXTRACT_EVERY` 轮（含被拒轮次）送给模型，`userSaidIt` 对账证据也包含全部用户轮——模型即使不调工具，后续抽取仍可把「用户拒绝过的内容」写成事实。
- `docs/AGENT.md` 写明「只在用户明确要求时保存」，但代码只对**肯定式**「记住：…」做了确定性落盘，对**否定式拒绝**没有对应闸门。

### 1.2 修复

- **`memoryWriteRefused(text)`**（`assistantMemory.ts`）：识别常见拒绝句式——`不要/别/不用/不必/无需/不准/不许/禁止` + 可选「再/把/帮我/替我」+ 可选「把/将」+ ≤16 字 + `记`（排除「记错/记混/记得」）或 `保存/存进/存入/写进/写入`；以及「我不想/不希望/不愿意/不要你/不希望你 … 记住/记下来/记下/记录/保存」。
  - **不误判肯定式**：先洗掉「别忘记 / 不要忘记 / 别忘了 / 不要忘了 / 别忘」（它们是要求记住）；「不要记错我的名字 / 别记混了」不算拒绝。
- **`saveMemoryTool`**：`ctx.userText` 非空且命中拒绝 → `writeReceipt(..., 'refused')`，返回 `(用户已明确表示不要记下来，未保存)`，**不调用 `addFact`**（内存与磁盘均不动，已有记忆保持原样）。
- **`extractFactsIfNeeded`**：
  - 送给抽取模型的 `recent` 过滤掉 `role==='user' && memoryWriteRefused(content)` 的轮次（最近 N 条内的拒绝轮不会进 prompt）；
  - 对账证据 `userText` 保持原口径（整个工作窗口的用户轮，修复过程中一次回归提醒：只看最近 N 条会让更早轮次的事实被误丢），但**排除被拒绝的用户轮**——模型即便输出被拒内容，`userSaidIt` 也不会通过；
  - `sourceQuote` 取自过滤后的 `recent` 最后一条用户轮，避免溯源指向被拒原话。
- 肯定式路径「记住：…」与普通 `save_memory` 不受影响（阳性对照见测试）。

## 2. 记忆切换与账号隔离

| 场景 | 断言 | 测试 |
| --- | --- | --- |
| 两账号事实/窗口/检索隔离 | A 搜不到 B 的事实（关键词检索），B 搜不到 A；`workingWindow` 互不包含；新实例从磁盘读回仍隔离 | `assistant-isolation-regression.test.ts`「两个账号的记忆桶互不可见…」 |
| 清空一个账号 | `reset(A)` 后 A 的 facts/working 为空且已落盘，B 的 facts/working 仍在；重新加载后 B 仍保留 | 同上 |
| 服务级切换 | 同一 `AssistantService` 先后处理 `wxid_a` / `wxid_b`：A 的 system prompt 含「美式咖啡」不含「拿铁」，B 反之；两账号同轮数各 1 次 | 「服务级记忆切换…」 |
| 清空记忆只动当前账号 | `handleMessage(A, '清空记忆')` 清掉 A 事实/窗口与 `privileges`（会话提权），B 的事实与提权 level=1 保留；`memorySnapshot` A 空 / B 仍有 | 同上 |
| 面板桶切换 | 白名单唯一 A→桶 A，改为 B→桶 B；显式 `configured` 优先且 `shared=false` 如实说明分开记忆 | 「两个账号的记忆桶互不可见…」 |
| 已实现既有保护 | 跨进程按用户三方合并、短写锁、重置/删除冲突、落盘失败不冒承诺、归档不进上下文等（`assistant-memory-merge` / `-multiprocess` / `-persist` / `-archive` / `-savefail`）保持通过 | 定向回归 355/355 |

说明：**记忆桶隔离 ≠ 数据源隔离**（见 AGENT.md）——记忆按 userId 分桶，但消息/专题/知识库的可见范围仍由 `readVisibility` 等授权另行约束；本轮验证的是记忆与偏好不跨账号串，不等于把整个数据层变成多租户沙箱。场景（`assistant_scenes.json`）是用户手写的全局提示词预设，`bindings` / `lastUsed` 按 userId 分开（`assistant-scenes.test.ts` 覆盖场景增删改/绑定/关键词/停用，非跨账号聊天内容）。

## 3. 授权变更（运行时生效）

| 变更 | 断言 | 测试 |
| --- | --- | --- |
| 直接白名单移除 | 启动 `assistantWhitelist=wxid_a`，处理一条后运行中改为 `wxid_b`：来自 `wxid_a` 的下一句**不回复、不调模型、不扣配额、不增加工作窗口/事实**（即便消息里写「记住：A 的新秘密」也不落盘），审计出现 `DENY_DIRECT_NOT_WHITELISTED` | 「授权变更：白名单移除后立刻拒…」 |
| 直接白名单加入 | 同一运行中实例，`wxid_b` 立即被回复并计入配额；其 system prompt 不含 `wxid_a` 的记忆 | 同上 |
| 群白名单 / @ 门槛 | 群在名单、发送者在名单但 `assistantGroupRequireMention=true` 且未 @ → `DENY_GROUP_MENTION_REQUIRED`；运行中改为 `false` → 同一消息立即放行；再撤掉群白名单 → `DENY_GROUP_NOT_WHITELISTED` | 「授权变更：群白名单与 @ 门槛运行中切换…」 |
| 被拒轮次不落盘 | 被拒消息不进入 `memory.workingWindow`/`facts`，不写 transcript（走 `runTurn` 拒绝分支，在 `handleMessage` 之前返回） | 同上 |
| 既有初始态覆盖 | 白名单为空 / 非白名单 / 非文本忽略 / 配额用尽 / 群三道门槛等（`assistant-loop.test.ts`）保持通过 | 定向回归 355/355 |

授权判据在 `AssistantContext.accessDecision()` 中**每条消息重新读 `configService`**（`assistantWhitelist` / `assistantGroupWhitelist` / `assistantGroupRequireMention`），因此运行中改配置即时生效；本机入口（CLI/面板）按入口策略 `applyWhitelist=false` 不套微信白名单（各自的门是 token/本机），与 `assistantOrchestration.ts` 策略表一致。

## 4. 多入口一致性

| 入口 | 验证 | 测试 |
| --- | --- | --- |
| CLI（`prepareCliEntry`） | 唯一白名单 → 桶解析为 `wxid_a`；`ask(桶, '我有什么偏好？')` 的 system prompt 含该账号事实、不含另一账号事实 | 「多入口一致性…」 |
| 面板（HTTP `/api/ask`、`/api/memory`） | 用同一 `AssistantService` 启动真实回环面板：`/api/memory?bucket=wxid_b` 仍返回 `bucket=wxid_a`（服务端决定桶，query 无效），facts 只含当前账号；`/api/ask` 返回 `memoryBucket=wxid_a`，模型提示含当前账号事实、不含 B 的「拿铁」 | 同上；既有 `panel-server.test.ts`（401/405/桶不可指定）、`panel-memory.test.ts`（记忆当文本渲染）保持通过 |
| 微信入口 | 同一服务、同一记忆文件：`wxid_a` 的显式「记住：…」落盘后，面板/CLI 同桶可见；`wxid_b` 的提示不含 A 的事实 | 「服务级记忆切换…」「授权变更：白名单移除…」 |
| MCP | `MCP_TOOL_DEFS` 不含 `save_memory`；`mcp` 桶 `search_memory` 查不到 `wxid_a` 桶的事实，`wxid_a` 也查不到 `mcp` 桶事实；`entrySharedFor('mcp')` 为 memory/scenes 均 false，助手三入口为 true | 「多入口一致性…」；既有 `assistant-orchestration-parity.test.ts`（同一问句走 CLI/面板/微信答复、配额、trace 一致；工具面同源；MCP confirm 门） |
| 入口策略表 | `entrySharedFor` cli/panel/wechat `{memory:true, scenes:true, quota:false, queue:false}`；mcp 全 false | 同上 |

## 5. 拒绝后不落盘（汇总）

- **记忆**（本轮修复）：用户拒绝记忆 → `save_memory` 回执 `refused`、不写内存/磁盘；自动抽取跳过被拒轮且对账排除（`assistant_isolation` 两条测试）。
- **待办**（既有，`assistant-harness-write-receipts.test.ts`）：两条同名候选先拒绝（`refused`，零写入）；同轮模型自行挑 id 仍拒绝；用户明确确认后才只改目标；重复执行 `unchanged`。
- **授权拒绝**（本轮回归）：白名单/群门槛拒绝发生在进入模型与记忆更新之前：不回复、不调模型、不扣配额、不写记忆、留审计。
- **落盘失败不冒承诺**（既有）：`save_memory` 与「记住：…」落盘失败回执 `unknown`、不告诉模型已写入长期记忆；`MEMORY_SAVE_FAILED` 审计只记错误码不记消息（`assistant-memory-savefail` / `assistant-harness-write-receipts`）。

## 6. 验证与边界

- 新增 `test/assistant-isolation-regression.test.ts`：**7 项全部通过**（合成数据、隔离 HOME 临时目录；真实回环面板 + 假消息通道 + 假 LLM）。
- 定向回归：新测试 + memory 系列 7 文件 + `assistant-service` / `assistant-tools` / `assistant-tools-branches` / `assistant-harness-write-receipts` / `assistant-orchestration-parity` / `assistant-loop` / `panel-server` / `panel-userid` / `panel-memory` / `mcp-protocol` / `mcp-dual-era` / `mcp-tool-naming` / `assistant-tools-surface` / `tool-registry` / `tool-param-consistency` 等 **355/355 通过**。
- 文档/发布守卫 38/38；`check_readme_commands` 0 处不符；`npm run build` 0 错误；`agent-version`/`assistant-skills` 等定向 283 项（282 pass / 1 skipped）通过；全量 Node **1906 项：1894 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**；全量 Python **2200 passed / 4 skipped（129 subtests，147s）**。
- **边界与未验证**：微信通道用假通道驱动（未登录真实微信、未用真实多账号数据）；LLM 为桩（未调用付费模型）；「多入口」覆盖 CLI/面板/微信/MCP 的记忆与权限语义，跨日/跨设备真人交叉试用是负责人 WF27-20（6 名志愿者），未代做；场景定义为全局配置（绑定/上次使用按 userId，非跨账号聊天内容）；记忆桶隔离不等于数据源隔离（`readVisibility` 等仍独立生效）；未验证 macOS/Linux 或多 OS 用户隔离；未改已发布历史、未 push/发版、未动用户 WIP（`localDaemon.ts`、`daemon-ipc.test.ts`）。
