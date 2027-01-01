# 2027-10 WF27-25 公开一篇复现实验

> 执行日：2027-01-01（经负责人指示提前执行 10 月负责人项）。任务：**公开一篇复现实验**；backlog 口径：**展示一条经过核验的升级或读取路径**；验收：**仅用合成材料，附版本、来源和适用边界**。计划口径：**用合成回归说明「两份文件都可读、只能读一份、全部读失败」时助手应给出不同结论；四条合成消息，读到 4 条、2 条、0 条的三种状态，附测试与适用版本**。上游维护侧见 [2027-24-downstream-compat.md](./2027-24-downstream-compat.md)（D-297）与 [2027-16-recovery-and-release-identity.md](./2027-16-recovery-and-release-identity.md)（D-293）。
>
> 交付文章：[docs/showcase/export-readback-experiment.md](../showcase/export-readback-experiment.md)（仓库公开文档，读者可直接阅读）。
>
> 范围与约束：**只用合成材料**（`examples/downstream/samples/` 的占位数据）；不读真实微信数据、不写真实配置、不调用付费模型；**不发布到任何外部平台**（知乎/公众号/技术社区/视频平台均未发）；不 `git add`/`commit`/`push`；不改 tracker / `PROJECT_STATE` / `DECISIONS`；保留用户 WIP。实测环境：`weflow-cli` **1.40.2**，仓库 `HEAD` **6840b07**（2027-01-01）；Windows 11 x64；Node **v24.24.0**；Python **3.11.9**。

## 0. 结论

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 公开一篇复现实验 | ✅（仓库公开文档） | [docs/showcase/export-readback-experiment.md](../showcase/export-readback-experiment.md)，README「不接微信，先看效果」新增 1 个链接；**外部平台未发布** |
| 展示一条经过核验的读取路径 | ✅ 实测 | 五份合成样本经 `consume_export.py` / `consume_export.mjs` / `scripts/export/readback.py` 三方回读：`messages`（readback 为 `count`）、`completeness`、`gaps`、`fieldGaps` **逐项一致**；`complete` / `partial` / `unverified` 三档与字段缺口全部复现 |
| 「4 条 / 2 条 / 0 条」三种状态 | ✅ 实测 | 从 `format-read/contract-v1.json` 与 `format-read/messages.jsonl` 派生两个各 2 条消息的 `weflow-message/v1` 分片（仓库外临时目录）：两份可读 = 4 条；截断一份 = 读到 2 条 + 另一份 `INVALID_JSON`（退 1）；两份都截断 = 0 条（两份退 1） |
| 仅用合成材料 | ✅ | 样本为 `wxid_example_*` / `联系人A` / `联系人A（仅显示名）` 等占位；派生分片只从仓库样本取数；文章未含真实路径、wxid、密钥、截图或聊天内容 |
| 附版本、来源、适用边界 | ✅ | 文章开头与「适用边界」写明 1.40.2 / HEAD 6840b07 / Node v24.24.0 / Python 3.11.9 / 2027-01-01；来源为仓库内样本、消费者、回读脚本与 D-297/D-293；边界含 macOS 未跑、无历史真机旧导出、消费者仅 `.json/.jsonl`、>200MB 拒绝、真实数据不参与 |
| 外部发布 / 渠道数据 / 独立反馈 | ⬜ 未完成（待负责人） | 未发到任何外部账号；无渠道、访问、反馈数据（不编造）。见 §6 |

**建议 tracker 状态：✅**（仓库公开文档 + README 链接 + 复现实验与验证完成；注明 **外部平台未发**，渠道/访问/独立反馈不在本项完成范围）。

## 1. 版本、来源与文件

| 项 | 值 |
| --- | --- |
| 产品版本 | `weflow-cli` 1.40.2（`package.json`；本地未发版） |
| 仓库基线 | `HEAD` = `6840b07`（2027-01-01）；工作树含用户 WIP 两文件与其它任务产物，本轮未触碰 |
| 运行环境 | Windows 11 x64；Node v24.24.0；Python 3.11.9；`WEFLOW_DAEMON=0`；隔离 HOME/TEMP |
| 合成样本（来源） | `examples/downstream/samples/format-read/{legacy-raw.json,contract-v1.json,messages.jsonl}`、`coverage-gap/{partial-v1.json,missing-fields.jsonl}`（WF27-24 交付，D-297） |
| 消费者 | `examples/downstream/consume_export.py`（标准库）、`consume_export.mjs`（Node 内置模块），零仓库依赖 |
| 回读脚本 | `scripts/export/readback.py`（纯标准库，可单独复制走；D-293） |
| 固定行为的测试 | `test/downstream-offline-samples.test.ts`（6 项）、`test/export_readback_test.py`（12 项）、`test/downstream-contract.test.ts` |
| 文章 | `docs/showcase/export-readback-experiment.md`（新增） |

说明：样本中的 `generatedAt` 为 2026-01-01 的合成时间戳；`requestedFrom/To` 为合成固定时间（1704067200 等），不是真实导出时间。文章中的 4 条分片由脚本在**仓库外**临时目录生成（`shard-a.json` / `shard-b.json`），不新增仓库文件。

## 2. 复现实验命令与实测结果

### 2.1 五个合成样本三方一致

命令（仓库根目录，`PYTHONIOENCODING=utf-8`）：

```bash
for f in format-read/legacy-raw.json format-read/contract-v1.json format-read/messages.jsonl \
         coverage-gap/partial-v1.json coverage-gap/missing-fields.jsonl; do
  python examples/downstream/consume_export.py "examples/downstream/samples/$f" --json
  node examples/downstream/consume_export.mjs "examples/downstream/samples/$f" --json
  python scripts/export/readback.py "examples/downstream/samples/$f" --json
done
```

实测（2027-01-01；全部退出码 0）：

| 样本 | 条数 | `completeness` | `gaps` | `fieldGaps` 关键值 |
| --- | --- | --- | --- | --- |
| `format-read/contract-v1.json` | 3 | `complete` | `[]` | 全 0 |
| `format-read/legacy-raw.json` | 3 | `unverified` | `OLD_FORMAT_NO_ENVELOPE`, `COVERAGE_UNKNOWN`, `MISSING_FIELDS`(count 9), `UNKNOWN_TYPE`(count 3) | 3 条缺字段、9 处（`localType`/`messageType`/`rawContent` 各 3）；未知类型 3 |
| `format-read/messages.jsonl` | 2 | `unverified` | `NO_COVERAGE_METADATA` | 全 0 |
| `coverage-gap/partial-v1.json` | 4 | `partial` | `COVERAGE_PARTIAL`, `SHARD_READ_FAILED`, `SHARD_UNREADABLE`, `RANGE_TRUNCATED_EARLY`, `SHARDS_FAILED`, `FAILURE_REPORTED`, `MAY_HAVE_MORE`, `MISSING_FIELDS`(5), `UNKNOWN_TYPE`(1), `TIME_BOUNDS_PARTIAL` | 3 条缺字段、5 处（`createTime`/`messageType`/`parsedContent`/`rawContent`/`senderUsername` 各 1）；缺时间 1、缺发送者标识 1、无任何内容 1、未知类型 1 |
| `coverage-gap/missing-fields.jsonl` | 3 | `unverified` | `NO_COVERAGE_METADATA`, `MISSING_FIELDS`(9), `UNKNOWN_TYPE`(2), `TIME_BOUNDS_PARTIAL` | 3 条缺字段、9 处（`createTime` 1、`localType` 1、`messageType` 3、`parsedContent` 1、`rawContent` 2、`senderUsername` 1）；缺时间 1、缺发送者标识 1、未知类型 2、无任何内容 0 |

三方一致性判定：`py.messages == node.messages`、`completeness` 三者相等、`gaps` 代码序列三者相等、`fieldGaps` 三者相等——5 个样本 **全部 true**（实测脚本逐项比对；`messages` 共 3/3/2/4/3 条；`readback` 的 `count` 对应消费者 `messages` 长度）。原始输出保存在仓库外 `_tools/tmp/wf27-public/exp/`。

### 2.2 两份文件 → 4 条 / 2 条 / 0 条

做法：`shard-a.json` = `contract-v1.json` 的 `messages[:2]`（localId 101、102）；`shard-b.json` = `messages.jsonl` 两行（localId 201、202）；两个文件都包成 `weflow-message/v1`、`coverage.returned=2`、`meta.coverage=complete`、`shards={scanned:1,opened:1,failed:0}`、`warnings=[]`。完整可复制的建文件脚本见文章「核心实验」段。

| 状态 | 操作 | 实测输出 | 合计 |
| --- | --- | --- | --- |
| ① 两份都可读 | `readback.py shard-a.json --json`、`shard-b.json --json`；两个消费者各跑两份 | readback：两份 `ok=true`、`count=2`、`completeness=complete`、`gaps=[]`；`consume_export.py`：各 `messages=2`、`complete`、`gaps=[]`；`consume_export.mjs`：各 `messages=2`、`complete` | **4 条** |
| ② 只坏一份 | 取 `shard-b.json` 前 180 字节 → `shard-b.broken.json`；`shard-a.json` 未动 | `shard-a.json`：`ok=true`、`count=2`、`complete`；`shard-b.broken.json`：readback **rc=1**、`ok=false`、`code=INVALID_JSON`（`line 7 / column 20 / char 180`）；`consume_export.py` **rc=1**、`code=INVALID_JSON`（`line 7 / column 20`）；`consume_export.mjs` **rc=1**、`code=INVALID_JSON` | **读到 2 条 + 1 份失败** |
| ③ 两份都坏 | 同样截断 `shard-a` → `shard-a.broken.json` | `shard-a.broken.json` 与 `shard-b.broken.json` 的 readback 均 **rc=1**、`code=INVALID_JSON` | **0 条（两份都读不回）** |

要点：`INVALID_JSON` 是错误码，不是空结果；助手必须按退出码/`code` 分支，在 ② 报告「2 条 + 1 份读取失败」，在 ③ 报告「两份都失败」，不能把 ②/③ 说成「没有消息」。文章还写明 `partial` 时 `count=4` 仍不等于完整、缺字段保留 `timeKnown:false`/`sender:"unknown"`/`contentKnown:false`/`typeKnown:false`。

### 2.3 与计划口径的对应

- 计划「AI 开发者」行：**4 条合成消息，读到 4 条、2 条、0 条三种状态，附测试与适用版本** → 本实验 §2.2 与文章「核心实验」；测试为 `test/downstream-offline-samples.test.ts`（升级/回滚回放 + 完整性/缺口）+ `test/export_readback_test.py`；版本 1.40.2 / HEAD 6840b07。
- 计划「为什么要交给自己的助手」：**两份文件都可读、只能读一份、全部读失败时助手应给出不同结论** → 本实验 §2.2 的 4 / 2 / 0 三行与文章「助手应给出的结论」列。
- 计划「工具维护者」行（离线样本、稳定字段、回读结果）：§2.1 的五份样本三方一致。

## 3. 文章内容与发布状态

文章 [docs/showcase/export-readback-experiment.md](../showcase/export-readback-experiment.md) 结构：

1. 「第一次来的人能看见什么」：免登录合成年报样例 + 本实验；入口与年份/合成说明。
2. 「一条被核验的读取路径」：样本 → 两个消费者 + `readback.py`；三档结论表（五个样本实测）。
3. 「核心实验」：两份分片、4/2/0 三状态，完整可复制脚本与实测结论表。
4. 「为什么要交给自己的助手」：逐文件看退出码、失败项单列、条数≠完整度、缺字段标未知、带版本来源。
5. 「适用边界」：仅合成；已验证/未验证；不是真实数据结论；不提交真实导出。
6. 「回仓库与下一步」：README、年报样例、ANNUAL_REPORT、DOWNSTREAM/UPGRADING、本记录、跨年传播记录；看完可继续的路径。
7. 隐私边界提示。

**发布状态**：仅仓库公开文档（`docs/showcase/`）；README 加了 1 个链接。**未发布到知乎、公众号、技术社区、GitHub Release/Issue、视频平台或任何外部账号**；没有外部曝光/访问/反馈数据。仓库外工作区只保留实测原始输出（`_tools/tmp/wf27-public/`），未入库。

## 4. 改动清单

| 文件 | 改动 |
| --- | --- |
| `docs/showcase/export-readback-experiment.md` | 新增公开文章（WF27-25 交付） |
| `docs/ops/2027-25-reproduction-experiment.md` | 本记录 |
| `README.md` | 仅在「不接微信，先看效果」加 1 个链接到本文（`合成读取回读实验 · 4/2/0 条`）；其余未动；行数仍 298 |
| `.gitignore` | 加 `!docs/showcase/**/*.md`，否则 `*.md` 会让公开文章无法入库（`git check-ignore` 验证不再命中） |
| `docs/ANNUAL_REPORT.md`、`test/annual-report-rich.test.ts`、`test/annual_report_test.py`、`scripts/data/annual_report_rich.html`、`docs/showcase/annual-report-sample.html` | 属 WF27-27 年报素材验收，见 [2027-27 记录](./2027-27-annual-report-material-review.md) |

未改：`examples/downstream/*`、`scripts/export/readback.py`、`docs/DOWNSTREAM.md`、tracker / `PROJECT_STATE` / `DECISIONS`、用户 WIP、与 WF27-25 无关代码。

## 5. 验证汇总

- 复现命令：§2.1 五个样本 × 3 工具全部 rc=0、字段级一致；§2.2 三状态实测（两份可读 rc=0/合计 4；单份损坏 rc=1/合计 2；两份损坏 rc=1/合计 0）。
- `node --import tsx --test test/downstream-offline-samples.test.ts`：**6/6 pass**（清洁目录消费者一致、字段缺口不确定性、readback 同口径、升级/回滚回放、零仓库依赖）。
- `python test/export_readback_test.py`：**12/12 OK**（旧 raw/JSONL、v1、partial 缺口、字段缺口、损坏样本等）。
- `node --import tsx --test test/doc-links.test.ts test/readme-counts.test.ts`：doc-links 1/1、readme-counts 5/5。
- `python -B scripts/check_readme_commands.py`：**0 处不符**（439 条文档命令 + 15 条 Python 调用 + 48 种 capabilities 写法）。
- `git diff --check` 通过；`git check-ignore` 确认新文章可入库；未 `git add`/`commit`/`push`。

## 6. 未完成 / 待负责人 / 边界

- **外部发布**：未发到任何外部平台（知乎/技术社区/博客/公众号/Release/视频平台）；需负责人选择渠道、过目文章并授权后发布。发布后应把渠道、发布时间、访问数据、独立反馈登记到 [2027-29 记录](./2027-29-year-end-communication.md) 的表里（未发布前填「未发布 / 未获取」，不编数字）。
- **渠道/访问/独立反馈**：未获取、无数据；不按单个用户归因；无 UTM/个人追踪。
- **未验证技术边界**：macOS 未运行消费者/readback；未安装历史 npm 版本生成「真机旧导出」（样本为契约构造的合成文件）；消费者只读 `.json/.jsonl`；未验证 >200MB、并发写入、可选字段语义；真实微信导出未参与。
- **版本边界**：文章基于本地 HEAD 6840b07 与 1.40.2 代码；本轮新增文档/README/`.gitignore` 改动未提交、未发版。若发布到外部平台，需确认所引用的仓库链接指向已提交的 commit（当前文章路径需先入库）。
- **建议**：WF27-25 建议 ✅（仓库公开文档；外部平台未发）；若负责人把「外部平台已发布」也纳入本项完成条件，则此项保持 🟡 直至发布并登记渠道/访问/反馈。
