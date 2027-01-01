# 2027-01 内置助手交接包施工：T00 基线锁定与作用域

> 交接包：`weflow-agent-handoff`（`weflow-agent-handoff.zip`，39 个文件；解压后 `SHA256SUMS` **39/39** 校验通过）。审阅基线：`zhuobichen/weflow-cli@9dfb3066886130ccade19844a0ab32540aed80a4`（CLI 1.40.2、Agent 1.6.0）。
>
> 执行日期：2027-01-01/02（Asia/Shanghai）。本轮只做 `tickets.csv` 的 **「现在」批次**：T00、T01、T03、T04、T10；其余（T02、T05、T06–T09、T11、T12）不做。
>
> 隔离方式：在独立 git worktree（`weflow-cli-handoff`，分支 `review/weflow-agent-entry`）从 `9dfb306` 新建；主工作树及其未提交 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）完全未动。未推送、未发版、未对外发布、未调用付费模型、未使用真实微信数据或真实账号。

## 0. 结论

| 项 | 结果 |
| --- | --- |
| 仓库基线 | `9dfb306`（`git describe`：`v1.40.2-7-g9dfb306`，领先 `v1.40.2` 标签 `ac90220` **7 个提交**）；`package.json` 1.40.2；`agentVersion` **1.6.0**（`2026-12-31`） |
| 版本≠提交反例 | npm 主包/平台包 `latest=1.40.2`、GitHub Release `v1.40.2`、`v1.40.2` 标签指向 `ac90220`；当前源码 HEAD `9dfb306` 的 `package.json` 同样写 **1.40.2**，但内容不同（领先 7 提交、Agent 1.6.0）。**同版本号不能当作同一提交**；判断需同时看 git SHA 与 `capabilities --json` 的 `agentVersion`，不能凭版本号推断安装内容。 |
| 作用域 | 仅「现在」批次；产品代码改动仅来自 02 补丁（T03）；T01 为文档补丁；T04 为新增数据层测试；T00/T10 仅记录与演练，不改产品行为。 |
| 探针复现 | 在 Windows 11 + Node v24.24.0 + Python 3.11.9 基线工作树复跑 `probe.py` / `refusal.py` / `rescan.py`，结果与交接包 `verification/{before,refusal,rescan}.json` **逐字段相等**（4/4 组 JSON 全等；`probe.py` 亦与 `after.json` 相等）。 |
| 回退 | T00 仅记录，无代码回退；其余见 [批次交付报告](./2027-01-02-agent-handoff-batch1-report.md)。 |

## 1. 版本与提交对照（必测反例）

| 对象 | 版本号 | 提交/来源 | Agent 版本 | 备注 |
| --- | --- | --- | --- | --- |
| npm 已发布主包 / 平台包 | `1.40.2`（`latest`） | 发布标签 `v1.40.2` = `ac90220` | —（发布物） | 三处公开版本一致；与源码 HEAD 不同提交 |
| GitHub Release | `v1.40.2` | `ac90220` | — | 同上 |
| 本工作树基线 | `1.40.2` | `9dfb306`（`v1.40.2-7-g9dfb306`） | `1.6.0` | 含 2027 负责人侧 13 项等 7 个提交；未发版 |
| 本工作树补丁后（T03） | `1.40.2`（未改包版本） | 待记录于交付报告 | **`1.6.1`**（`2027-01-01`） | 仅 Agent 行为/文档变化，不改变 npm 版本 |

- 核验命令：`git rev-parse HEAD`、`git describe --tags --always`、`git rev-list --count ac90220..9dfb306`、`node -p "require('./package.json').version"`、`node cli.cjs capabilities --json`。
- 结论：交付/排障时同时记录 **git SHA + 包版本 + Agent 版本**；安装包版本相同而提交不同时，不得用版本号证明行为相同。

## 2. 基线检查（应用补丁前，独立工作树）

- 依赖与构建：`npm ci --ignore-scripts --no-audit --no-fund` → **350 packages / 38s**；`npm run build` → rc=0（tsc 通过）。
- 补丁可应用性：`git apply --check --whitespace=error` 对 01、02 两份补丁均通过；`git diff --check` 干净。
- 影响面（`node cli.cjs project-graph --impact`）：
  - `assistantToolTopics` → **21**（直接依赖：`mcp-server/index.ts`、`src/services/assistantTools.ts`；传递含 `bin/commands/{agent,assistant,evidence,mcp}.ts`、`src/panel/server.ts`、`src/services/assistantService.ts` 等）；
  - `assistantToolDefs` → **22**（直接依赖 `assistantTools.ts`）；
  - `agentVersion` → **2**（`bin/commands/capabilities.ts` → `bin/weflow-cli.ts`）。
  - 三组反向依赖有重合，**不能相加**当作受影响模块数。

### 2.1 `probe.py` 基线（引用 `verification/before.json`，本工作树复跑全等）

在临时 HOME + 127.0.0.1 回环假模型、隔离 `WEFLOW_OUTPUT_DIR`、合成专题上运行：

| 检查 | 结果 |
| --- | --- |
| `agent --dry-run --json` | exit **0**，`schema=weflow-agent/v1`，`engine=none`，`engineReady=false`，`configured=false`；`shared={memory:true,scenes:true,quota:false,queue:false}` |
| `agent --dry-run`（文本） | exit **2**（机器/文本预检退出码不同；JSON 退出 0 不代表可以提问） |
| `agent <问题> --json`（无模型） | exit **2**，`code=MODEL_NOT_CONFIGURED` |
| `panel --dry-run --json` | `shell=none`，`willStartDaemon=true`，`keepsRunningAfterClose=true` |
| `assistant eval --list --json` | **60** 题：routing 29 / honesty 14 / multi 7 / memory 3 / privacy 3 / answer 2 / robustness 2；**含「专题」的题 0** |
| 未扫描专题预览（`get_topic`） | 旧文案：「没有未读——自上次查看以来没有新增；可以 topic_scan 看看有没有新内容进来」 |
| 2 条 unread 专题、`limit=1` 预览 | 返回 `returned=1/limit=1,total=2,newCount=2`；重复预览相等、文件不变；文本只显示 `2025-12-31 16:05`（无时区、无截断说明） |
| `topic show --new` | exit 0；两条标记已读；再次预览 `nextCount=0`（预览不消费、`--new` 才消费） |
| 回环三轮（同桶/同桶/异桶） | `[exit, success, 请求数, 下一轮请求含独有标记]` = `[0,true,1,true]`、`[0,true,1,true]`、`[0,true,1,false]`（阳性对照首轮携带） |

### 2.2 `refusal.py` 基线（引用 `verification/refusal.json`，本工作树复跑全等）

首轮明确「不要记住这句话」：标记 XQ7319 在隔离 app 目录的 **2 个文件**中出现（`working=true`、`assistant_transcript` 含标记；`facts=false`）；同桶下一轮请求包含该标记（`true`），异桶不包含（`false`）。这证明当前“不要记”仅限制**长期事实写入**，工作窗口/流水仍保留并会在同桶后续轮复用；本轮未强制触发长期自动摘要，不能据此断言所有路径。T02 未做，文档只能按此事实说明。

### 2.3 `rescan.py` 基线（引用 `verification/rescan.json`，本工作树复跑全等）

同一 id 待办 D1/pending → D2/done：两次扫描 `added=[1,0]`；当前候选是 `D2/done`，专题存储仍是 `D1/pending`（`stale=true`）；第三次强制聊天源返回 `fixture-unavailable`：返回值有 `errors`、磁盘仍有 `lastScanAt`，但 `savedErrors=false`。T04 将这两组现状锁定为正式夹具；T05 未实现现值回查/来源覆盖。

## 3. Windows 运行说明（工作副本，不改包原件）

原包 `verification/*.py` 按 Linux/UTF-8 编写；在中文 Windows 上直接跑会因环境变量/默认编码失败（与产品行为无关）：

- 传给子进程的 env 缺少 `SystemRoot`/`ComSpec`/`PATHEXT`/`TEMP` 等 → `node.exe` 初始化 CSPRNG 断言退出（rc=134）；工作副本仅补这些 Windows 系统变量。
- `refusal.py` / `rescan.py` 的 `Path.read_text()` 默认 GBK 读 UTF-8 → `UnicodeDecodeError`；工作副本仅补 `encoding='utf-8'`。
- 原包目录保持只读校验状态（`SHA256SUMS` 39/39 通过）；所有探针输出写在工作区 `_tools/tmp/handoff-*`（未入库）。这些差异只影响复跑辅助脚本，不改变被测 CLI/Agent 行为；四组结果与交接包 Linux 结果全等即为交叉验证。

## 4. 边界与回退

- 基线探针使用**合成数据与回环假模型**，未验证真实模型记忆/遵从、真实微信库、已登录微信通道、远程桥、生产 Electron、真实 DSH 对照或留存。
- 作用域外未做：T02（拒绝保存语义）、T05（待办现值回查/来源覆盖）、T06–T09（本机只读服务/面板/受限核对）、T11（6 人试验）、T12（保留或收缩专项）；探针结果不构成这些事项的通过证据。
- T00 回退：仅保留本核查记录，无产品改动需要回退。
