# examples/downstream

给"在 weflow-cli 之上再建东西"的人的最小骨架，配套 [`docs/EMBEDDING.md`](../../docs/EMBEDDING.md)。

| 文件 | 说明 |
| --- | --- |
| `read_messages.py` | 子进程调 `messages --json`，按退出码分支（0/1/2），失败读信封里的 `code` |
| `read_messages.mjs` | 同上，Node 版 |
| `consume_export.py` | **离线文件消费者**（Python 标准库，零仓库依赖）：读旧 raw / `weflow-message/v1` / JSONL，输出归一化消息、覆盖缺口与字段缺口 |
| `consume_export.mjs` | 同上，Node 内置模块版（与 Python 版输出语义一致） |
| `samples/format-read/` | 离线样本一（合成数据）：旧版 `legacy-raw.json`、新 `contract-v1.json`、`messages.jsonl` |
| `samples/coverage-gap/` | 离线样本二（合成数据）：`partial-v1.json`（分片失败/截断/失败回执/缺字段/未知类型）、`missing-fields.jsonl` |

跑法（先 `npm i -g weflow-cli` 并跑过 `weflow-cli init`）：

```bash
python examples/downstream/read_messages.py "联系人A" --limit 5
node examples/downstream/read_messages.mjs "联系人A" --limit 5
```

三个要点：**只要 `--json`**、**按退出码分支**、**失败读 `code` 而不是 `error` 文案**。
退出码语义（0 成功 / 1 运行时失败 / 2 没跑）见 [`docs/DOWNSTREAM.md`](../../docs/DOWNSTREAM.md) §4。

## 离线导出回读与旧版本兼容（WF27-24）

不想连微信/CLI，只想验证自己的消费者能否读导出文件时，用离线样本 + 两个独立消费者：

```bash
# 样本一：旧版 raw / 新 v1 信封 / JSONL（格式读取）
python examples/downstream/consume_export.py examples/downstream/samples/format-read/contract-v1.json --json
node examples/downstream/consume_export.mjs examples/downstream/samples/format-read/legacy-raw.json --json

# 样本二：覆盖缺口 + 缺字段（保留不确定性）
python examples/downstream/consume_export.py examples/downstream/samples/coverage-gap/partial-v1.json --json
node examples/downstream/consume_export.mjs examples/downstream/samples/coverage-gap/missing-fields.jsonl --json

# 仓库自带回读脚本（纯标准库，也可单独复制走）
python scripts/export/readback.py examples/downstream/samples/coverage-gap/partial-v1.json --json
```

两个消费者都**只用标准库 / Node 内置模块**，可以把它们和样本复制到仓库外任意目录再运行。
输出里的关键约定：

- `completeness` 只有 `complete` / `partial` / `unverified` 三档；旧 raw、JSONL 没有 envelope/coverage → `unverified`，
  有分片失败/截断/失败回执/`mayHaveMore: true` → `partial`。
- `gaps` 列出缺口码（如 `OLD_FORMAT_NO_ENVELOPE`、`COVERAGE_PARTIAL`、`SHARD_UNREADABLE`、`MAY_HAVE_MORE`、
  `MISSING_FIELDS`、`UNKNOWN_TYPE`、`TIME_BOUNDS_PARTIAL`），不是只有总开关。
- `fieldGaps` 与每条消息的 `missingFields`：**缺 `createTime` → `time: null` / `timeKnown: false`，缺发送者标识 → `sender: "unknown"`**
  （`senderDisplay` 只作展示，不从显示名推断身份），`parsedContent` 与 `rawContent` 都没有 → `content: null` /
  `contentKnown: false`；未知 `localType` 映射为 `other` 但保留原值且 `typeKnown: false`。
- 所有样本均为**合成数据**（`wxid_example_*` / `联系人A` 等占位）；真实导出不要提交进仓库。
  完整约定见 [`docs/DOWNSTREAM.md`](../../docs/DOWNSTREAM.md) §5 与 [`docs/DATA_CONTRACT.md`](../../docs/DATA_CONTRACT.md)；
  升级/回滚步骤见 [`docs/UPGRADING.md`](../../docs/UPGRADING.md)。
