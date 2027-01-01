# 合成读取回读实验：两份文件，4 / 2 / 0 条

> 这是一篇**只用合成材料**的复现实验：把导出文件重新读回来，看消费者和助手能不能分清「读到 4 条」「只读到 2 条」「一条都读不到」。
>
> - 实测日期：2027-01-01（Asia/Shanghai）
> - 版本：`weflow-cli` **1.40.2**；仓库 `HEAD` **6840b07**；Node **v24.24.0**；Python **3.11.9**；Windows 11 x64
> - 数据：仓库内两份合成离线样本（`wxid_example_*` / `联系人A` 等占位，无真实微信数据）
> - 性质：仓库公开文档；**没有发布到任何外部平台**，也未做外部渠道数据或独立反馈

## 第一次来的人能看见什么

不用装微信、不用登录、不用配置密钥。仓库里有两类可以直接看的东西：

- **交互年报合成样例**：[annual-report-sample.html](./annual-report-sample.html)（2026 年度、六套版式、`demo: true`，**162 条消息**、12 个活跃日；页面标注「模拟数据」「合成演示数据（非真实统计）」，页脚可回仓库与统计口径）。请另存为 `.html` 后用浏览器打开。配套口径见 [ANNUAL_REPORT.md](../ANNUAL_REPORT.md)。
- **本实验**：两份合成离线样本 + 零依赖消费者 + 纯标准库回读脚本，下面是完整命令与实测结果。

## 一条被核验的读取路径

```text
examples/downstream/samples/{format-read,coverage-gap}/   ← 合成样本（旧 raw / v1 信封 / JSONL）
        ├─ examples/downstream/consume_export.py   （Python 标准库，零仓库依赖）
        ├─ examples/downstream/consume_export.mjs  （Node 内置模块）
        └─ scripts/export/readback.py              （纯标准库，可单独复制走）
```

三个工具互相独立，对同一份文件给出同一组结论：`completeness`（`complete` / `partial` / `unverified`）、`gaps`（缺口码）、`fieldGaps`（字段级缺口）、以及每条消息里明确标出的「未知」字段。详细约定见 [examples/downstream/README.md](../../examples/downstream/README.md) 与 [DOWNSTREAM.md](../DOWNSTREAM.md) §5。

### 先看三种结论（五个合成样本的实测）

在仓库根目录执行（`PYTHONIOENCODING=utf-8` 可让 Windows 控制台正常显示中文）：

```bash
python examples/downstream/consume_export.py examples/downstream/samples/coverage-gap/partial-v1.json --json
node examples/downstream/consume_export.mjs examples/downstream/samples/format-read/legacy-raw.json --json
python scripts/export/readback.py examples/downstream/samples/format-read/contract-v1.json --json
```

| 合成样本 | 条数 | 结论 `completeness` | 关键缺口 `gaps` | 字段缺口（Python / Node / readback 三方一致） |
| --- | --- | --- | --- | --- |
| `format-read/contract-v1.json` | 3 | **complete** | 无 | 无 |
| `format-read/legacy-raw.json` | 3 | **unverified** | `OLD_FORMAT_NO_ENVELOPE`、`COVERAGE_UNKNOWN`、`MISSING_FIELDS`、`UNKNOWN_TYPE` | 3 条共 9 处（`localType`/`messageType`/`rawContent` 各 3）；未知类型 3 条 |
| `format-read/messages.jsonl` | 2 | **unverified** | `NO_COVERAGE_METADATA` | 无 |
| `coverage-gap/partial-v1.json` | 4 | **partial** | `COVERAGE_PARTIAL`、`SHARD_READ_FAILED`、`SHARD_UNREADABLE`、`RANGE_TRUNCATED_EARLY`、`SHARDS_FAILED`、`FAILURE_REPORTED`、`MAY_HAVE_MORE`、`MISSING_FIELDS`、`UNKNOWN_TYPE`、`TIME_BOUNDS_PARTIAL` | 3 条共 5 处（`createTime`/`messageType`/`parsedContent`/`rawContent`/`senderUsername` 各 1）；缺时间 1、缺发送者标识 1、无任何内容 1、未知类型 1 |
| `coverage-gap/missing-fields.jsonl` | 3 | **unverified** | `NO_COVERAGE_METADATA`、`MISSING_FIELDS`、`UNKNOWN_TYPE`、`TIME_BOUNDS_PARTIAL` | 3 条共 9 处；缺时间 1、缺发送者标识 1、未知类型 2、无任何内容 0 |

这是实际运行结果：Python 消费者、Node 消费者、`readback.py` 对 5 个样本的 `messages`（readback 为 `count`）、`completeness`、`gaps`、`fieldGaps` **逐项一致**。

注意 `partial-v1.json` 读到了 4 条，但结论仍是 **partial**：它模拟「3 个分片里 1 个读失败 + 提前截断 + 可能还有更多」，所以「读到的条数」不等于「数据完整」。

### 核心实验：两份文件都能读 / 只能读一份 / 全部读失败

计划里对 AI 开发者的口径是「4 条合成消息，读到 4 条、2 条、0 条的三种状态」。下面用仓库自带的两份合成样本派生两个各含 2 条消息的 `weflow-message/v1` 文件（全部在仓库外的临时目录生成，不新增仓库文件）：

```bash
# 在仓库根目录执行；把 shard 写到仓库外任意临时目录
REPO="$(pwd)"
WORK="${TMPDIR:-/tmp}/wf27-readback"; mkdir -p "$WORK"; cd "$WORK"
python - "$REPO" "$PWD" <<'PY'
import json, sys
from pathlib import Path
repo, work = Path(sys.argv[1]), Path(sys.argv[2])
fmt = repo / 'examples/downstream/samples/format-read'
base = json.loads((fmt / 'contract-v1.json').read_text(encoding='utf-8'))
lines = [json.loads(x) for x in (fmt / 'messages.jsonl').read_text(encoding='utf-8').splitlines() if x.strip()]

def make(messages, name):
    env = {k: base[k] for k in ('schema', 'source', 'generatedAt')}
    env['coverage'] = {'requestedFrom': 1704067200, 'requestedTo': 1704067260, 'requestedLimit': 0,
                       'returned': len(messages), 'mayHaveMore': False,
                       'oldestCreateTime': 1704067200, 'newestCreateTime': 1704067260}
    env['meta'] = {'coverage': 'complete', 'shards': {'scanned': 1, 'opened': 1, 'failed': 0},
                   'warnings': [], 'pagination': {'limit': 0, 'offset': 0, 'returned': len(messages), 'mayHaveMore': False}}
    env['messages'] = messages
    (work / name).write_text(json.dumps(env, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

make(base['messages'][:2], 'shard-a.json')   # localId 101、102（来自 contract-v1.json）
make(lines, 'shard-b.json')                  # localId 201、202（来自 messages.jsonl）
PY
```

现在两份文件都是 `complete` 的 v1 信封，各 2 条。按三种情况运行：

```bash
# ① 两份都可读：4 条
python "$REPO/scripts/export/readback.py" shard-a.json --json
python "$REPO/scripts/export/readback.py" shard-b.json --json

# ② 只有一份可读：把 shard-b 截断成 180 字节（模拟写到一半/损坏），旧的 shard-a 不受影响
python -c "from pathlib import Path; Path('shard-b.broken.json').write_bytes(Path('shard-b.json').read_bytes()[:180])"
python "$REPO/scripts/export/readback.py" shard-a.json --json
python "$REPO/scripts/export/readback.py" shard-b.broken.json --json      # 退出码 1
python "$REPO/examples/downstream/consume_export.py" shard-b.broken.json --json
node "$REPO/examples/downstream/consume_export.mjs" shard-b.broken.json --json

# ③ 两份都损坏：0 条（把 shard-a 也截断）
python -c "from pathlib import Path; Path('shard-a.broken.json').write_bytes(Path('shard-a.json').read_bytes()[:180])"
python "$REPO/scripts/export/readback.py" shard-a.broken.json --json      # 退出码 1
python "$REPO/scripts/export/readback.py" shard-b.broken.json --json      # 退出码 1
```

实测结果（2027-01-01，本机）：

| 情况 | `readback.py` 结果 | 消费者结果 | 助手应给出的结论 |
| --- | --- | --- | --- |
| ① 两份都可读 | 两份均 `ok=true`、`count=2`、`completeness=complete`、`gaps=[]` | Python/Node 各 `messages` 2 条、`complete` | **读到 4 条**，且两份都标 `complete` |
| ② 只坏了一份 | `shard-a.json`：`ok=true`、`count=2`、`complete`；`shard-b.broken.json`：**退出码 1**、`ok=false`、`code=INVALID_JSON`（readback 报 `line 7 / column 20`；Python 消费者同样给 `line/column`；Node 消费者给 `INVALID_JSON`） | 消费者同样退出码 1、`code=INVALID_JSON` | **读到 2 条；另一份读失败**（不能说成 4 条，也不能说成 0 条） |
| ③ 两份都损坏 | 两份都退出码 1、`code=INVALID_JSON` | 同左 | **两份都读不回来，无法给出任何消息**（不能把读取失败说成「没有消息」） |

这就是「为什么要交给自己的助手」的答案：同一个问题「这两份导出里有什么」，如果只看有没有输出、不按退出码和 `code` 分支，很容易把「坏掉的第二份」当成「0 条」，或者把「部分可读」当成「全部可读」。正确的助手会：

1. **逐文件看退出码**：`0` 才算读到；非 `0` 读 `code`（如 `INVALID_JSON`），不拿 `error` 文案做分支。
2. **把结果相加并说明失败项**：4 → 2（一份失败）→ 0（两份都失败），失败原因单独列出。
3. **区分条数与完整度**：`count=4` 仍可能是 `partial`；`complete` 只证明本次查询的元数据自洽，不是数据库完整证明。
4. **缺字段就标未知**：缺 `createTime` → `time: null, timeKnown: false`；缺发送者标识 → `sender: "unknown"`（`senderDisplay` 只作展示）；`parsedContent`/`rawContent` 都缺 → `content: null, contentKnown: false`；未知类型 → `type: "other", typeKnown: false`，不补默认值。
5. **把版本和来源一起报出来**，让人能复核。

## 适用边界（请先读）

- **仅合成数据**。五个样本和上面派生的两个分片都是占位内容（`wxid_example_*`、`联系人A`、`联系人A（仅显示名）` 等），不含任何真实微信聊天、真实路径、wxid、密钥或截图。真实导出不要提交进仓库，也不要贴到公开处。
- **已验证的范围**：Windows 11 + Python 3.11.9 + Node v24.24.0 上，上述三次工具对五个样本一致、`complete/partial/unverified` 三档如表中所示、截断文件退出码 1 且 `code=INVALID_JSON`。仓库测试 `test/downstream-offline-samples.test.ts`（6 项）与 `test/export_readback_test.py` 固定了这些行为。
- **未验证 / 不承诺**：macOS 未运行；没有安装历史 npm 版本去生成「真机旧导出」（样本是按数据契约构造的合成文件）；仅验证 `.json` / `.jsonl` 的消费者路径，CSV/XLSX/TXT/MD/HTML 由 `readback.py` 做结构回读（不在两个消费者内）；未对 `media`/`transcript` 等可选字段做语义归一；超过 200MB 的文件会被 `readback.py` 拒绝；不保证未来新增字段的兼容性。
- **不是真实数据结论**：本实验证明的是「读取路径在合成样本上能区分完整/部分/不可验证、能保留不确定性」，不能外推为「你的真实微信导出一定完整」。

## 回仓库与下一步

- 仓库主页：[weflow-cli README](../../README.md)（「不接微信，先看效果」有本实验入口）
- 年报合成样例：[annual-report-sample.html](./annual-report-sample.html)（2026 年度，`demo: true`，162 条消息 / 12 个活跃日）与 [ANNUAL_REPORT.md](../ANNUAL_REPORT.md)
- 下游契约与升级回滚：[DOWNSTREAM.md](../DOWNSTREAM.md)、[UPGRADING.md](../UPGRADING.md)、[examples/downstream/README.md](../../examples/downstream/README.md)
- 实验记录与更多边界：[2027-25 复现实验记录](../ops/2027-25-reproduction-experiment.md)；跨年资产记录：[2027-29 跨年传播记录](../ops/2027-29-year-end-communication.md)
- 看完之后可以继续：用 `consume_export.py` 读你自己的导出（只在本机）、按 [ANNUAL_REPORT.md](../ANNUAL_REPORT.md) 生成自己的交互年报，或回到资料查证 / 公众号阅读 / 导出归档。

**隐私边界**：不要提交真实年报、密钥、账号、聊天截图或数据库；隐藏姓名只改变显示，个人 HTML 仍可能含底层数据；对外只发合成演示或人工核对过的图片/海报。
