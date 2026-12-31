# 2027-10 WF27-24 下游读取与旧版本兼容

> 执行日：2027-01-01（提前执行 10 月维护项）。任务：**下游读取与旧版本兼容**；backlog 口径：**两个离线样本，分别验证格式读取和覆盖缺口**；验收：**独立消费者能回读，缺字段时保留不确定性**。计划 10 月口径：**回放旧版导出、升级及回滚样例；交付两份下游消费示例；清洁环境可读取旧格式和新产物；升级失败时有明确恢复路径；没有验证的组合不写“支持”**。对应决策 [D-297](../DECISIONS.md#d-297)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：全部为合成数据（`wxid_example_*` / `联系人A` 等占位）；在仓库外临时目录运行 Python 标准库与 Node 内置模块；不联网、不读真实微信数据、不调用付费模型、不写真实配置、不改发布配置与已发布历史。10 月另一项「公开一篇复现实验」（WF27-25）是负责人任务，未代做。

## 0. 结论

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 两个离线样本，分别验证格式读取和覆盖缺口 | ✅ | 样本一 [`examples/downstream/samples/format-read/`](../../examples/downstream/samples/format-read)：`legacy-raw.json`（旧 raw 数组）、`contract-v1.json`（新 v1 信封 + coverage/meta）、`messages.jsonl`；样本二 [`examples/downstream/samples/coverage-gap/`](../../examples/downstream/samples/coverage-gap)：`partial-v1.json`（partial 分片/截断/失败回执/mayHaveMore/缺字段/未知类型）、`missing-fields.jsonl` |
| 交付两份下游消费示例 | ✅ | [`consume_export.py`](../../examples/downstream/consume_export.py)（Python 标准库）与 [`consume_export.mjs`](../../examples/downstream/consume_export.mjs)（Node 内置模块），零仓库依赖；`readback.py` 仍可单独复制使用；原有 `read_messages.py/.mjs`（子进程调 CLI）保留 |
| 独立消费者能回读 | ✅ | 消费者与样本复制到仓库外清洁目录；Windows 11（Python 3.11.9 / Node v24.24.0）与 Linux Ubuntu 24.04（Python 3.12.3 / Node v22.22.1）各跑 5 个样本文件，Python 与 Node 输出逐字段一致，`readback.py` 的 `completeness`/`fieldGaps` 也一致；损坏/截断/形状错误文件退 1 并给 `code` |
| 缺字段时保留不确定性 | ✅ | 缺 `createTime` → `time: null, timeKnown:false` + `TIME_BOUNDS_PARTIAL`；缺 `senderUsername` → `sender:"unknown"`（`senderDisplay` 仅展示，不推断身份）；`parsedContent`/`rawContent` 都缺 → `content:null, contentKnown:false`；仅 `rawContent` → `contentSource:"rawContent"`；缺/未知类型 → `type:"other", typeKnown:false` 且保留 `localType`；缺字段逐条进 `missingFields`、汇总进 `fieldGaps`，不补默认值 |
| 清洁环境可读取旧格式和新产物 | ✅ | 旧 raw 与旧 JSONL（无 envelope/coverage、缺 `messageType`/`rawContent` 等新字段）可读但标 `unverified`；新 v1（完整 coverage/meta）标 `complete`；新 JSONL 标 `unverified`；旧版「对象包 `messages`」形态也能读 |
| 升级失败时有明确恢复路径 | ✅ | 写坏/截断的新文件：两个消费者退 1 且 `code=INVALID_JSON`，`readback.py` 同样失败；旧导出字节不变且回滚后仍可读（见 §4 与 [UPGRADING.md](../UPGRADING.md)「旧版导出、升级与回滚回放」）；D-293 的导出原子写保证失败写入不覆盖上次成功文件 |
| 验证范围诚实标注 | ✅ | 已验证组合只写 Windows + Linux 的合成样本回读；macOS 未运行消费者、未安装历史 npm 版本生成真机旧导出、未用真实微信导出——均标未验证（§5） |

## 1. 两份离线样本

### 1.1 样本一：格式读取 `examples/downstream/samples/format-read/`

| 文件 | 形态 | 验证点 | 预期（消费者/回读） |
| --- | --- | --- | --- |
| `legacy-raw.json` | 旧版 raw：顶层数组，3 条；只有 `localId`/`isSend`/`createTime`/`senderUsername`/`parsedContent`，无 `localType`/`messageType`/`rawContent` | 升级后仍能读旧导出；缺新字段不崩、不猜 | `format=raw-json`、`schema=weflow-export/raw`、`recordCount=3`、`completeness=unverified`；缺口 `OLD_FORMAT_NO_ENVELOPE`、`COVERAGE_UNKNOWN`、`MISSING_FIELDS`、`UNKNOWN_TYPE`；每条 `type="other", typeKnown=false`，`missingFields=[localType,messageType,rawContent]`；时间/发送者/内容仍可用 |
| `contract-v1.json` | 当前 `weflow-message/v1` 信封：`schema`/`source`/`generatedAt`/`coverage`/`meta`（complete，2 分片全开、warnings 空、pagination=false）/ 3 条全字段消息 | 新产物格式、字段语义、完整度判定 | `format=weflow-message/v1`、`completeness=complete`、`gaps=[]`、`fieldGaps` 全 0；`coverage.returned=3`、`mayHaveMore=false`；`messages[2]` 为 `link`（`typeSource=messageType`） |
| `messages.jsonl` | 新 JSONL：2 行，含一条 `media`/`mediaKind=image`；每行形状同 raw 元素 | 新 JSONL 可读；无 envelope/coverage 不冒称完整 | `format=jsonl`、`schema=weflow-export-jsonl/v1`、`recordCount=2`、`completeness=unverified`、缺口 `NO_COVERAGE_METADATA` |

### 1.2 样本二：覆盖缺口 `examples/downstream/samples/coverage-gap/`

**`partial-v1.json`**（`weflow-message/v1`，4 条）模拟「分片读不全 + 部分字段缺失」：

- `coverage`: `requestedFrom=1704067200, requestedTo=1704153600, requestedLimit=100, returned=4, mayHaveMore=true, oldestCreateTime=1704067200, newestCreateTime=1704067300`
- `meta`: `coverage="partial"`、`shards={scanned:3, opened:2, failed:1}`、warnings `["SHARD_READ_FAILED","SHARD_UNREADABLE","RANGE_TRUNCATED_EARLY"]`、`next="weflow-cli check --deep --json"`、`pagination.mayHaveMore=true`
- 顶层 `failure`: `{code:"query-failed", message:"有一个分片读取失败，结果可能不完整", next:"weflow-cli check --deep --json"}`
- 消息设计：
  1. `localId=201` 正常文本；
  2. `localId=202` **只有 `senderDisplay`**（无 `senderUsername`）→ 身份 `unknown`，显示名仅展示；
  3. `localId=203` **缺 `createTime`**、**缺 `messageType`**、`localType=9999`（未知）→ 时间未知、类型 `other` 但 `typeKnown=false`、保留 `localType=9999`；
  4. `localId=204` **`parsedContent` 与 `rawContent` 都缺** → 内容未知（`null`），不编造空串。
- 预期：`completeness=partial`；缺口 `COVERAGE_PARTIAL`、`SHARD_READ_FAILED`、`SHARD_UNREADABLE`、`RANGE_TRUNCATED_EARLY`、`SHARDS_FAILED`、`FAILURE_REPORTED`、`MAY_HAVE_MORE`、`MISSING_FIELDS`、`UNKNOWN_TYPE`、`TIME_BOUNDS_PARTIAL`；`fieldGaps`：`messagesWithMissingFields=3`、`totalMissingFieldOccurrences=5`、`missingFieldCounts={createTime:1,messageType:1,parsedContent:1,rawContent:1,senderUsername:1}`、`messagesWithoutCreateTime=1`、`messagesWithoutSenderIdentity=1`、`messagesWithoutAnyContent=1`、`messagesWithUnknownType=1`。

**`missing-fields.jsonl`**（3 行）模拟 JSONL 侧字段缺口：

- 第 1 行：旧 JSONL 字段（缺 `localType`/`messageType`/`rawContent`）；
- 第 2 行：`localType=7777` 未知类型（缺 `messageType`/`rawContent`）；
- 第 3 行：缺 `createTime`、缺 `senderUsername`（仅有 `senderDisplay`）、缺 `parsedContent`、缺 `messageType`，但 `localType=1` → 类型可由 `localType` 判为 `text`（`typeSource=localType`），内容来自 `rawContent`（`contentSource=rawContent`，`contentKnown=true`）。
- 预期：`completeness=unverified`；缺口 `NO_COVERAGE_METADATA`、`MISSING_FIELDS`、`UNKNOWN_TYPE`、`TIME_BOUNDS_PARTIAL`；`missingFieldCounts={createTime:1,localType:1,messageType:3,parsedContent:1,rawContent:2,senderUsername:1}`；`messagesWithoutAnyContent=0`、`messagesWithUnknownType=2`、`messagesWithoutCreateTime=1`、`messagesWithoutSenderIdentity=1`。

## 2. 独立消费者与回读脚本语义

两个消费者 `examples/downstream/consume_export.{py,mjs}` 的核心规则（实现独立、输出一致）：

1. **格式识别**：`.json` 顶层数组 → `raw-json`；`schema="weflow-message/v1"` 对象 → 该信封；对象含 `messages` 数组但无 schema → 按旧 raw 容忍；`.jsonl` → 逐行解析；其余扩展名 → `UNSUPPORTED_FORMAT`。
2. **归一化消息字段**：`index`、`localId`、`isSend`、`time`/`timeKnown`、`sender`/`senderKnown`/`senderDisplay`、`type`/`typeKnown`/`typeSource`（`messageType` 优先，其次 `localType` 映射，最后 `other`）、`localType`、`content`/`contentSource`（`parsedContent` 优先，其次 `rawContent`，最后 `missing`）/`contentKnown`、`missingFields`（排序去重）。
3. **完整度 `completeness`**：
   - `partial`：`meta.coverage=partial`、严重 warning（`READ_FAILED`/`RANGE_TRUNCATED_EARLY`/`SHARD_READ_FAILED`/`SHARD_UNREADABLE`）、`meta.shards.failed>0`、存在 `failure` 回执、或 `mayHaveMore=true`（含 `requestedLimit>0 && returned>=requestedLimit` 的保守判定）；
   - `unverified`：没有 `meta`（包括旧 raw、JSONL；v1 只有 coverage 没有 meta）；
   - `complete`：仅当 `meta.coverage=complete` 且以上缺口都不存在。`coverage.mayHaveMore=false` 单独不算完整证明（`DATA_CONTRACT.md`：coverage 是查询元数据，不是数据库完整证明）。
4. **缺口码**：格式/覆盖（`OLD_FORMAT_NO_ENVELOPE`、`COVERAGE_UNKNOWN`、`NO_COVERAGE_METADATA`、`COVERAGE_MISSING`、`COVERAGE_META_MISSING`、`COVERAGE_PARTIAL`、`COVERAGE_UNVERIFIED`、`SHARDS_FAILED`、`FAILURE_REPORTED`、`MAY_HAVE_MORE`、各 warning 原名）、字段（`MISSING_FIELDS` 带出现次数、`UNKNOWN_TYPE` 带条数、`TIME_BOUNDS_PARTIAL`）。
5. **错误码**（退 1，JSON 输出）：`NOT_FOUND`、`NOT_A_FILE`、`EMPTY_FILE`、`TOO_LARGE`、`READ_FAILED`、`INVALID_JSON`、`INVALID_JSONL`（带行号）、`INVALID_MESSAGE`、`INVALID_ENVELOPE`、`EMPTY_EXPORT`、`UNSUPPORTED_SHAPE`、`UNSUPPORTED_FORMAT`。
6. **`scripts/export/readback.py`**：保持原有格式/字段/错误语义不变（既有 `coverage` 精确断言仍通过），新增 `completeness`、`gaps`、`fieldGaps`、`failure`（v1）与 raw/JSONL/CSV 的 `completeness`/`gaps`，与独立消费者同口径；纯标准库、可单独复制。

## 3. 清洁环境回读记录

运行方式：把 `consume_export.py`、`consume_export.mjs`、`readback.py` 与 `samples/` 复制到仓库外临时目录（Windows `%TEMP%/weflow-downstream-clean-*`；Linux `/tmp/wf24-linux/clean`），`cwd` 设为该目录，不在仓库内 import 任何模块。

| 环境 | 消费者 | 结果 |
| --- | --- | --- |
| Windows 11 x64 / Python 3.11.9 + Node v24.24.0 | `consume_export.py` × 5 文件、`consume_export.mjs` × 5 文件 | 5 个样本全部 rc=0；Python/Node 输出逐字段一致；`readback.py` 的 completeness/gaps/fieldGaps 与消费者一致；`node --test test/downstream-offline-samples.test.ts` 6/6 通过 |
| Linux Ubuntu 24.04 / Python 3.12.3 + Node v22.22.1 | 同上（临时目录 `/tmp/wf24-linux/clean`，随后清理） | 5 个样本全部一致（`py==node==readback`）；完整性分别为 `unverified`（旧 raw）、`complete`（v1）、`unverified`（JSONL）、`partial`（partial-v1）、`unverified`（missing-fields.jsonl） |

## 4. 升级与回滚回放

回放场景（`test/downstream-offline-samples.test.ts` 的「升级与回滚回放」用例，仓库外清洁目录）：

1. **升级前存量（旧导出）**：`export.json` = `legacy-raw.json`（旧 raw 数组）→ 新消费者读成功（`raw-json`，3 条，`completeness=unverified`），`readback.py` 读成功（count=3）。
2. **升级后新产物**：`contract-v1.json` → 新消费者读成功（`v1`，3 条，`completeness=complete`，`gaps=[]`）。
3. **升级失败**：写入截断的 `upgrade-failed.json`（`{"schema":"weflow-message/v1","messages":[`）→ 两个消费者均退 1 且 `code=INVALID_JSON`，`readback.py` 退 1 且 `code=INVALID_JSON`；**旧 `export.json` 字节与升级前完全一致**（`assert.deepEqual(readFileSync(oldFile), oldHash)`），回滚/恢复后消费者与 `readback.py` 仍读到 3 条。形状错误也明确拒绝：缺 `messages` 数组 → `INVALID_ENVELOPE`；未知对象 → `UNSUPPORTED_SHAPE`。
4. **兼容形态**：旧版「对象包 `messages`」JSON（无 schema）→ 消费者按 raw-json 读成功（1 条），缺口含 `OLD_FORMAT_NO_ENVELOPE`。
5. **恢复路径（写入 [UPGRADING.md](../UPGRADING.md)）**：导出原子替换保证失败写入不破坏旧文件（D-293）；新版本有问题时 `npm i -g weflow-cli@<上一版本>` 回滚，旧导出保留并用 `readback.py` 验证；只认 raw 数组的旧消费者先保留 raw 导出（`export <会话> json` 不带 `--contract`），再按 `schema` 适配 v1；损坏/截断文件明确拒绝后重试，旧文件可读前不删除。

> 说明：本轮**没有安装历史 npm 版本**去生成「真机旧导出」；旧版样本是按 `DATA_CONTRACT.md` 的旧 raw 形态与旧 JSONL 形态构造的合成文件。回滚演练验证的是「失败写入不破坏旧导出 + 旧格式在新消费者/回读脚本下仍可读 + 恢复步骤可执行」，不是历史版本二进制兼容性的真机验证。

## 5. 未验证 / 边界（明确标注）

- **macOS**：未在 macOS 上运行两个消费者或 `readback.py`（仅 Windows 11 与 Ubuntu 24.04 实测）；不写成 macOS 已验证。
- **历史版本真机导出**：未安装旧 npm 版本生成真实旧导出；样本为合成数据、按契约构造。未验证真实微信导出在旧版本到当前版本之间的逐字节兼容（只验证契约形态与字段语义）。
- **消费者格式范围**：两个消费者只读 `.json` 与 `.jsonl`（raw / v1 / JSONL）；CSV、XLSX、TXT/MD/HTML 由 `readback.py` 做结构与条数回读（D-293），不在两个独立消费者内重复实现。
- **真实数据**：未读取真实微信数据库/真实导出，未提交任何真实聊天内容；全部为占位数据。
- **未覆盖的契约边界**：未对 `media`/`transcript`/`voiceTranscript` 等可选字段做语义归一（保留在导出文件内，消费者只做消息级归一化）；未验证超大文件（>200MB 拒绝）与并发写入中的文件；`meta.pagination.mayHaveMore` 已纳入判定，但其他未来新增的分页字段不在本轮范围。
- **负责人项**：WF27-25（公开一篇复现实验，仅合成材料）未代做；本文件不把它写成已完成。

## 6. 验证汇总

- 新增 `test/downstream-offline-samples.test.ts` **6/6**（样本与合成数据、format-read 双消费者一致、coverage-gap 缺字段不确定性、`readback.py` 同口径、升级/回滚回放、零仓库依赖）；`export_readback_test.py` 扩展至 **12/12**（新增 partial 缺口/字段缺口、旧 raw/JSONL 不冒称完整）。
- 文档/发布守卫（8 守卫文件 + `python-support-policy` + `downstream-contract` + `downstream-offline-samples` + `export-readback-drill`）**60/60**；`check_readme_commands.py` 0 处不符；`npm run build` 0 错误；`git diff --check` 通过。
- 全量 Node（Windows 11，Node v24.24.0）：**1919 项 = 1907 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**（较 WF27-22 的 1913 项 +6 项本文件测试）。
- 全量 Python（Windows 11）：3.11.9 **2202 passed / 4 skipped / 0 failed**；3.12.13 **2188 passed / 11 skipped / 0 failed**；3.13.14 **2188 passed / 11 skipped / 0 failed**（均 129 subtests；较上轮 +2 为 `export_readback_test.py` 新增项）。
- 期间发现既有 `test/output-runtime.test.ts` 的 `--yesterday` 期望在每月 1 号拼出非法 `2027-01-00`（实现侧正确返回 2026-12-31），已在单独提交 `5d1f11a` 修复，避免与 WF27-24 主改动混合。
