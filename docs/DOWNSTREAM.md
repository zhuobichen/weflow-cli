# 给下游的接入指南

> 这份文档写给**在 weflow-cli 之上再建东西的人**：MCP 客户端作者、把 CLI 嵌进自己产品的应用、
> 用子进程封装它的脚本、以及直接调 `scripts/*.py` 的工程。
>
> 你需要的两个答案这里都有：**怎么接**（三条路，各自适合谁）和**接完怎么不被我们改坏**
> （契约、退出码、版本策略）。

## 0. 先分清：我们不是那个 WeFlow

GitHub 上有个同名 GUI 项目 **WeFlow（`hicccc77/WeFlow`，16k★）**，和本项目**没有关系**。
本项目是 npm 包 `weflow-cli`、仓库 `zhuobichen/weflow-cli`。搜资料、写对比、做统计时请用
**npm 包名或仓库全名**锚定，别把两边的生态算到一起。

## 1. 装之前先看要求

| 项 | 要求 | 说明 |
| --- | --- | --- |
| Node.js | `>=24.0.0`（`package.json` 的 `engines` 写死；Node 22 上游 EOL 2027-04-30，经负责人指示已于 2027-01-01 提前退出支持，最后支持 Node 22 的发布是 1.40.2） | CI 主用 Node 24 全量；Node 26 为非阻塞前瞻子集 |
| Python | **>= 3.11**（3.12 为主；3.13 已测 Windows 原生依赖，Linux/macOS 待 CI 验证；3.11 为旧环境，2027-10 上游结束后退出；3.10 不再支持） | 只有 NT 读取 / 解密类命令需要；脚本**不会**替你装；CI 主用 3.12 + 3.11 旧环境 + 3.13 预览 |
| 微信客户端 | Windows 4.2.1.11（也读 4.1.15.56） | macOS 4.2.1 已实读；Linux 见 `docs/LINUX.md` |

机器上是否就绪，一条命令就能问：

```bash
weflow-cli check --json      # 机器可读；check --report 是给人看的版本
```

## 2. 三条接入路，先选一条

| 方式 | 适合谁 | 稳定面 | 代价 |
| --- | --- | --- | --- |
| **CLI + `--json`**（推荐） | 大多数下游；子进程封装、脚本、CI | 文档里写明的 JSON 字段 + 退出码 | 每次调用要起一个 node 进程（约 1 秒） |
| **MCP server** | AI 客户端（Codex / Claude Code / 自研 Agent） | MCP 工具表与参数（见 `docs/MCP.md`） | 工具是只读子集，写操作不进 MCP |
| **直接调 `scripts/*.py`** | 已经嵌进自己进程的实现（如把脚本拷进子组件） | **没有契约**，见 §6 | 我们会随版本重构脚本，你要跟 |

**默认建议走第一条**：把 `weflow-cli` 当子进程，用 `--json` 读结果、用退出码分支。
第二条适合"让 AI 自己用"；第三条只在你确实需要零进程开销时考虑，并且要接受跟版成本。

## 3. JSON 契约：认 `schema` 字段

每条命令输出里带 `schema` 的，就是有契约的：

```bash
weflow-cli capabilities --json     # weflow-capabilities/v1
weflow-cli export "联系人A" json --contract weflow-v1   # weflow-message/v1
weflow-cli check --json            # weflow-check/v1
weflow-cli sync status --json      # weflow-sync/v1
```

**没写 `--contract` 时行为不变**：还是老的消息数组/对象，老下游不用改。

契约清单的单一事实源是 `weflow-cli capabilities --json` 的 `compatibility.contracts`，
本文档 §3 的表由测试钉住与它一致（改一边不改另一边会红）。

| 契约 | schema | 命令 |
| --- | --- | --- |
| 能力清单 | `weflow-capabilities/v1` | `capabilities --json` |
| 消息导出 | `weflow-message/v1` | `export <talker> json --contract weflow-v1` |
| 体检 | `weflow-check/v1` | `check --json` |
| 体检就绪 | `weflow-check-readiness/v1` | `check --json` → `readiness` |
| 同步状态 | `weflow-sync/v1` | `sync status --json` |
| 任务结果 | `weflow-job/v1` | `sync run --json` / `evidence --json` |
| 游标探针 | `weflow-cursor-probe/v1` | `sync cursor-probe --json` |
| 场景状态 | `weflow-scenes/v1` | `scene list --json`（读的是状态文件） |
| 助手对话（终端） | `weflow-agent/v1` | `agent "…" --json` |
| 朋友圈时间线 | `weflow-sns-timeline/v1` | `sns timeline --json` |
| 朋友圈评论/点赞 | `weflow-sns-comments/v1` | `sns comments --json` |
| 朋友圈媒体落地 | `weflow-sns-media/v1` | `sns media --tid <id> --json` |
| 媒体清单 | `weflow-media-manifest/v2` | `export <talker> html` 产出的 `.assets/manifest.json` |

## 4. 失败怎么判：退出码 + 信封

| 退出码 | 含义 | 你该做什么 |
| --- | --- | --- |
| `0` | 成功 | 读 stdout |
| `1` | **跑了但失败**：参数、配置、数据层面 | 读 stdout 的 `{"success": false, "code": "...", "error": "..."}`，按 `code` 分支 |
| `2` | **这条命令没执行**（特定命令，例如 `decide` / 评测类未配置模型） | 别重试；提示用户去配置 |

**别用退出码区分具体原因**：未初始化、缺密钥这类"前置不满足"多数命令退的是 **1**
（实测 `messages` 未初始化 → 退出 1、`code=NOT_INITIALIZED`）。所以分支策略是：

```
exit 0        → 成功
exit 2        → 这条命令根本没跑（配置模型这类），按提示去配置
exit 1 / 其它 → 失败；读信封的 code 决定重试、换参数、还是让用户去 init
```

约定（`--json` 模式下）：失败时 stdout 有一行可解析的 JSON，`error` 是给人看的，`code` 是给你
分支的（大写蛇形，如 `NOT_INITIALIZED`、`DATABASE_CONNECTION_FAILED`、`MODEL_NOT_CONFIGURED`）。

**`code` 现在是有守卫的**：CLI 里每个失败信封（`JSON.stringify({success:false,…})`）与脚本里
每个失败字面量都带 `code`，两条测试盯着（`test/downstream-contract.test.ts`、
`test/cli_envelope_test.py`）；脚本若走 `_cli.fail()` 且没传具体值，默认是 `FAILED`。
所以你可以放心按 `code` 分支；真遇到没有 `code` 的输出，那是缺陷，值得报 issue。

**参数解析层失败也是 JSON**：`--json`、`--format json` 或 `WEFLOW_OUTPUT_FORMAT=json` 下，缺必需参数、未知选项、未知命令、选项缺值、多余参数、选项冲突等 Commander 解析错误会输出一份失败信封 `{"success":false,"code":"INVALID_ARGUMENT","reason":"MISSING_ARGUMENT|UNKNOWN_OPTION|...","field":"…","error":"…","hint":"…"}` 并退出 1；不会回显原始参数值。`--help` / `--version` 始终是纯文本（退出 0），`mcp` 保持 stdio 不被注入 `--json`。

**`check --json` 的 `success` 与任务就绪分开**：顶层 `success` 仍只表示诊断本身执行成功；按任务是否可用看增量 `readiness`（`weflow-check-readiness/v1`）：`probes` 说明是否真正执行了 `--deep` 实读 / `index status` 探测，`tasks.messages` / `tasks.searchIndex` / `tasks.export` 给出 `status`（`ready | partial | unverified | not_ready`）、`ready`、`usable`、`reason`、`nextSteps`、`limitations`。未执行探测时不会判 `ready`；可选依赖缺失只进 `limitations`。

本表与 `src/services/cliContract.ts` 同源；`weflow-cli capabilities --json` 的
`compatibility.exitCodes` 是同一份数据。

## 5. 版本与弃用

- **minor（1.x）不改已有字段语义**，只加字段。加字段前会先在文档里写"新增"，不会悄悄改类型。
- 要改/删字段，先在 CHANGELOG 标 `deprecated` 并保留**至少一个 minor**，major 才移除。
- 想稳：在 `package.json` 里按 `^1.28.0` 或用 `--contract` 契约模式；契约模式下的字段只增不改。
- 升级前看 [`UPGRADING.md`](./UPGRADING.md)，里面有"跨版本要不要改代码"的表。

### 离线读取、旧版本兼容与覆盖缺口（2027-10，WF27-24）

**两份离线样本**（合成数据，提交在 [`examples/downstream/samples/`](../examples/downstream/samples)，可在仓库外独立回放）：

| 样本 | 文件 | 验证什么 |
| --- | --- | --- |
| 格式读取 `format-read/` | `legacy-raw.json`（旧版 raw 数组）、`contract-v1.json`（当前 `weflow-message/v1` 信封 + `coverage`/`meta`）、`messages.jsonl` | 旧格式与新产物都能读；新消费者容忍旧 raw 与「对象包 `messages`」形态 |
| 覆盖缺口 `coverage-gap/` | `partial-v1.json`（`meta.coverage=partial`、`shards.failed=1`、warnings、failure、`mayHaveMore=true`、缺字段/未知类型）、`missing-fields.jsonl` | 覆盖缺口与字段缺口被如实报告，缺字段时保留不确定性 |

**两个独立消费示例**：`examples/downstream/consume_export.py`（Python 标准库）与
`examples/downstream/consume_export.mjs`（Node 内置模块），零仓库依赖、可复制到仓库外运行，输出语义一致；
仓库自带 `scripts/export/readback.py` 只做回读摘要，同样补充了 `completeness`/`gaps`/`fieldGaps`（与消费者同口径）。

**缺字段时保留不确定性**（消费者与 `readback.py` 的共同规则）：

| 情况 | 输出 | 不允许的做法 |
| --- | --- | --- |
| 缺 `createTime`（或非数字） | `time: null, timeKnown: false`，`missingFields` 含 `createTime`；整体加 `TIME_BOUNDS_PARTIAL` 缺口 | 当 0 / 当前时间 / 用相邻消息补齐 |
| 缺 `senderUsername`（仅有 `senderDisplay`） | `sender: "unknown", senderKnown: false`；`senderDisplay` 仅展示 | 从显示名/昵称推断身份 |
| `parsedContent` 与 `rawContent` 都缺 | `content: null, contentKnown: false, contentSource: "missing"` | 编造空串或把"无内容"当消息不存在 |
| 缺 `parsedContent` 但有 `rawContent` | `contentSource: "rawContent"`（不冒充 parsed） | 静默当 parsedContent 用 |
| 缺 `localType`/`messageType` 或未知 `localType` | `type: "other", typeKnown: false`；保留原 `localType` 数值 | 丢弃消息或猜成 text |
| 旧 raw / JSONL 没有 envelope/coverage | `completeness: "unverified"`，缺口 `OLD_FORMAT_NO_ENVELOPE` / `NO_COVERAGE_METADATA` | 因为读到了就声称完整 |
| `meta.coverage=partial` / warnings / `failure` / `shards.failed>0` / `mayHaveMore=true` | `completeness: "partial"`，逐项列入 `gaps`（如 `COVERAGE_PARTIAL`、`SHARD_UNREADABLE`、`FAILURE_REPORTED`、`MAY_HAVE_MORE`） | 只看 `coverage.returned` 就宣称没漏 |
| 只有 v1 `coverage` 没有 `meta` | `completeness: "unverified"`（`coverage` 只是查询元数据，不是数据库完整性证明） | 把 `mayHaveMore:false` 当作"数据库完整" |

**已验证范围（只写实测过的组合）**：旧 raw / 新 v1 / JSONL 两份样本在仓库外清洁目录由 Python 标准库与 Node 消费者一致回读；
`coverage-gap` 样本的完整度/缺口/字段缺口与 `readback.py` 一致；损坏或形状错误的文件明确报错，不破坏旧导出。
验证环境与日期见 [`ops/2027-24-downstream-compat.md`](./ops/2027-24-downstream-compat.md)；
未在 macOS 上运行消费者、未用历史 npm 版本生成真机旧导出（样本按旧 raw 契约构造）——这些组合**不写成已支持/已验证**。

## 6. 关于直接调 `scripts/*.py`

我们不承诺脚本的 CLI 参数稳定：它们是内部实现，重构时会改（例如 1.28.0 把 `sns media`
拆成了新脚本）。如果你已经这么做了：

1. **优先迁到子进程 + `--json`**（`export` / `sns timeline` / `sns media` 都有 JSON 输出）；
2. 短期只能跟进时，至少钉死 npm 版本，并在升级前读 `CHANGELOG.md`；
3. 需要某个脚本的一等接口，开 issue 说明用途 —— 我们会考虑把它升成命令，而不是让你一直贴脚本。

嵌入的具体写法（子进程封装、把脚本拷进自己仓库的代价、配置目录隔离）见 [EMBEDDING.md](./EMBEDDING.md)。

## 7. 已知下游

以下项目在代码里明确引用本项目（2026-12-07 调研，方法见 `output/review/DOWNSTREAM-20261207.md`）：

| 项目 | ★ | 对接方式 | 备注 |
| --- | --- | --- | --- |
| `sourcepro5/WeChatAgent` | 2,358 | 内置组件（`components/weflow-cli/`） | 也依赖 npm 包 |
| `863401402/she-love-me` | 1,073 | 脚本调用导出（`scripts/convert_weflow_cli.py`） | `weflow-message/v1` 的第一个消费者 |
| `zakir300408/wechat-bridge` | 1 | npm 依赖（钉 `1.21.15`） | 建议升到 `^1.28.1` |
| `TianbinLiu/WhaleStart` | 0 | **vendored 快照**（`project/components/weflow-cli/scripts/` 只有 2 个文件） | 快照停在 1.21 时代，见 [EMBEDDING](./EMBEDDING.md) 的"10 个文件" |
| `xiaomanxing91/WeChatAgent-MI` | 2 | **vendored 快照**（`resources/project/components/weflow-cli/`） | 同上 |
| `DLBorjigin/zanmenliaotian-ai-exporter` | 58 | Skill 引用 | — |
| `my12yyds/WeChatGirl` | 18 | 引用 | — |
| `Gusion1017/WXBOT` | 3 | 引用 | — |
| `yyh15157963259-bit/dsh-WeChat` | 0 | 引用 | — |

**目录/列表收录**（非代码对接）：`mcpharbor.app`、`conduid.com`、`trendshift.io`、
`gabrielmoreira/awesome-ai-rabbit-holes`、`heyjunpenn/awesome-jev`、`Li-Evan/awesome-jev`、
`VoltAgent/typesafe-jev-ecosystem`。

> 2026-12-08 复查：新增 `TianbinLiu/WhaleStart`（vendored 快照）与 `xiaomanxing91/WeChatAgent-MI`
> 两个代码级下游，以及 `Li-Evan/awesome-jev`、`VoltAgent/typesafe-jev-ecosystem` 两个目录收录。
> 值得注意的模式：**"把 `components/weflow-cli/` 整体拷进自己仓库"正在扩散**（3 个项目这么干），
> 而它们拷的是**旧快照** —— 这是当前最该处理的下游问题（见下节）。

如果你的项目建在上面但没被列出来，欢迎开 issue（只需要项目名 + 一句对接方式）。
