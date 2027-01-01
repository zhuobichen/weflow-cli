# 2027-09 WF27-23 三平台核心任务复查

> 执行日：2027-01-01（Asia/Shanghai；经负责人指示提前执行 9 月负责人项）。任务：**三平台核心任务复查**；计划口径：**核对资料范围、已有导出回读、MCP 和日报能力**；验收：**列出实测平台与日期，区分合成验证和本人本机验证；缺少真机证据的功能明确写「未验证」**。任务来源：[2027-plan-progress.md](./2027-plan-progress.md) WF27-23（负责人项，原定 2027-09）。本轮只产证据文档，不改 tracker / PROJECT_STATE / DECISIONS / README / 测试，不写 D-编号。
>
> 范围：**Windows 11 x64 本人本机**（默认真实环境只读 `check` / `capabilities` + 隔离环境合成任务）、**腾讯云 Ubuntu 24.04 远端**（合成验证，非本人日常机）、**macOS**（本轮无真机，只引用 GitHub Actions `macos` job 作为 CI 子集证据，真机全量**未验证**）。不读真实微信消息正文、会话名、账号标识、本机路径进文档；不调用付费模型、不联网发布、不改用户配置/微信数据/daemon、不 push、不 commit；用户 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）未动、未纳入本轮远端源码。

## 0. 结论

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 实测平台与日期 | ✅ | **2027-01-01**：Windows 11 Pro x64 本人本机；腾讯云 Ubuntu 24.04 远端（UTC 06:06–06:12 / Asia/Shanghai 14:06–14:12）；macOS 本轮无真机（见下） |
| 资料范围（本人本机只读核对） | ✅（只到状态层；消息实读未验证） | `node cli.cjs check --json`：rc=0、`success=true`、依赖必需 4/4 true、可选 5/5 true、`configuration.initialized=true` 且 message/moments/favorites 库均 true、`coverage` 四库（message/contact/sns/favorites）全部 `state=ready`。但 `readiness.probes.messageRead.executed=false`（`not_run`）、`tasks.messages/export=unverified`、`tasks.searchIndex=not_ready`（「检索索引版本过旧，需要重建」）；**未运行 `check --deep`**，不把「配置就绪」写成「消息库已实读」 |
| 已有导出回读 | ✅（合成样本，Windows + Linux） | `examples/downstream/samples/format-read`（旧 raw / v1 信封 / JSONL）与 `coverage-gap`（partial-v1 / missing-fields.jsonl）：`consume_export.mjs` 5 样本全部 rc=0；`consume_export.py` 2 样本与 Node 结果一致；`scripts/export/readback.py` 3 样本 rc=0。complete / partial / unverified 三档与缺口码、`fieldGaps` 均符合契约；**两平台 Node 输出逐字节一致（sha256 相同）**，readback 输出换行归一后 sha256 相同。真实微信导出回读**未验证** |
| MCP（stdio 双代） | ✅（Windows + Linux） | 自写原始 stdio 探针直连 `mcp-entry.mjs`（编译产物 `dist`）：legacy `initialize` 协商 `2025-11-25`、modern `server/discover` 列出 `2026-07-28`，两代 `tools/list` 均 **47** 个工具、首工具 `wechat.search_articles`、`serverInfo={name:"weflow-mcp",version:"1.0.0"}`；modern 带 `ttlMs=60000` / `cacheScope=public`。`test/mcp-dual-era.test.ts` 两平台均 **3/3 pass**（Windows 5.75s；Linux 6.94s）。macOS MCP **未验证** |
| 日报能力（演示阅读器） | ✅（Windows + Linux，虚构演示数据） | `python examples/daily-reader.py --port 0`：Windows 端口 50514、Linux 端口 41993；首页 HTTP **200**（64,747 B / 63,619 B），`<title>公众号日报 — 2026-10-18</title>`、含日期、含文章标题「给 AI 一本笔记，还是一座图书馆？」与简报、图片引用 0；`article.html` HTTP **200**（84,216 B / 83,411 B）；验证后终止进程（无 stderr）。真实公众号日报 / 邮件**未验证** |
| 年报（rich，合成样例） | ✅（Windows + Linux） | `annual-report 2026 --template rich --stats-json scripts/data/annual_report_sample.json --skip-ai --hide-names --yes --output …`：两平台 rc=**0**、CLI 报「文件大小: 105.8 KB」；落盘 **115,239 B（Windows）/ 113,980 B（Linux）**；`<title>weflow-cli 年度报告</title>`、含 `weflow-report-data`、`demo:true`、含 `162`、含「隐藏姓名」提示、无 `NaN`/`undefined`。真实年报、其它主题、海报/手机检查不在本轮范围 |
| macOS 真机 | ⬜ **未验证** | 本轮无 Mac 真机/虚拟机可用，未在 macOS 上运行任何命令。仅引用 CI：run `53096107189`（head `88b2bc4`）与 `53097129941`（head `6840b07`）的 `macos` job success（2027-01-01，GitHub 托管 `macos-latest`），属**不依赖微信客户端的 CI 子集**，不等于真机全量、也不替代真实 Mac 上的日报/年报/MCP/回读实测 |
| 区分「合成验证」与「本人本机验证」 | ✅ | Windows 上只有 `check --json` 与 `capabilities --json` 在默认真实环境执行（只读状态，未读消息正文）；其余 Windows 任务与全部 Linux 任务只使用合成样本/虚构日报/合成统计：导出回读只读合成样本并输出到 stdout（未访问用户配置），MCP、日报、年报在隔离 HOME/TEMP、`WEFLOW_DAEMON=0` 下运行；macOS 未验证 |

**一句话**：Windows 11 本人本机的资料范围只读到「配置/依赖/四库 ready」层面（消息实读与导出探测为 `unverified`，检索索引 `not_ready`）；Windows 隔离环境与腾讯云 Ubuntu 24.04 的合成核心任务（导出回读、MCP 双代 47 工具、日报 HTTP 200、rich 年报）全部通过且两平台一致；macOS 无真机，明确**未验证**，仅附 CI `macos` 子集证据。

## 1. 平台、版本、日期与仓库来源

| 平台 | 实测日期（Asia/Shanghai） | 系统 / 架构 | Node / npm | Python | 仓库来源与 commit | 验证类型 |
| --- | --- | --- | --- | --- | --- | --- |
| Windows 11 x64（本人本机） | 2027-01-01（约 14:04–14:30） | Windows 11 Pro，`win32 x64`，`release=10.0.26300`（AMD Ryzen 5 9600X） | Node **v24.24.0** / npm **11.6.2** | **Python 3.11.9** | 本地工作区 HEAD **`6840b07`**（`docs(ops): 回填 WF27-11 …`）；`git status` 仅有用户 WIP 两文件修改 + 其他任务未跟踪文件，本轮未动 | **本人本机只读**（真实环境 `check`/`capabilities`）+ **合成验证**（其余：导出回读只读合成样本；MCP/日报/年报用隔离 HOME/TEMP） |
| 腾讯云 Ubuntu 24.04（Linux 远端） | 2027-01-01（UTC 06:06–06:12 = 14:06–14:12） | Ubuntu 24.04 LTS，Linux `6.8.0-71-generic` x86_64 | Node **v24.24.0**（nodejs.org `linux-x64` 安装到 `~/node24`）/ npm **11.21.3** | **Python 3.12.3** | 本地 `git archive --format=tar.gz HEAD` 产物（`6840b07`，包版本 `1.40.2`，1,149 文件，22,054,213 B）上传解压到 `~/wf2723/repo`；不含 `.git`、未提交 WIP、`node_modules`、`dist`、`output`、`_tools` | **远端合成验证**（非本人日常机、非真机本人验证） |
| macOS | 2027-01-01（无实测） | 无 Mac 真机/虚拟机 | 仅 CI `macos` job 的 `setup-node` 24 | 仅 CI `macos` job 的 `setup-python` 3.12 | CI run `53096107189` head `88b2bc4`、`53097129941` head `6840b07` | **未验证**；仅 CI 子集证据 |

- Windows 版本取自 `node -e "os.platform()/os.arch()/os.release()/os.version()/os.cpus()[0].model"`；Linux 版本取自 `/etc/os-release`、`uname -srm`、`node -v`、`npm -v`、`python3 --version`。
- 远端 Node 24：`https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz`（从 `nodejs.org` 直接下载到 `~/node24`，自报 `v24.24.0`，自带 npm `11.21.3`）；远端系统原 Node `v22.22.1`/npm `10.9.4` 未改动，所有任务显式使用 `~/node24/bin`。
- 两平台均处于同一提交 `6840b07`（包版本 `1.40.2`）；Linux 通过干净 `git archive HEAD` 获得，与 Windows 工作区的两个 WIP 无关。

## 2. Windows 11 本人本机只读核对（资料范围）

在默认真实环境（不覆盖 HOME/TEMP，不启动 daemon，不读正文）只执行两条只读命令：

| 命令 | rc | stdout | stderr | 关键字段（已脱敏摘要） |
| --- | --- | --- | --- | --- |
| `node cli.cjs check --json` | 0 | 3,968 B | 0 B | `schema=weflow-check/v1`、`success=true`；见下表 |
| `node cli.cjs capabilities --json` | 0 | 20,509 B | 0 B | `schema=weflow-capabilities/v1`、`version=1.40.2`、`agentVersion=1.6.0`、`platform.name=win32`；`read` 25 项、`workflows` 32 项、`primitives` 1 项（`decide`）；MCP 工具数 47（§4） |

`check --json` 安全摘要：

| 字段 | 值 |
| --- | --- |
| `success` / `schema` | `true` / `weflow-check/v1` |
| `runtime` | `node.available=true, node.version=24.24.0`；`python.available=true, python.version=Python 3.11.9` |
| `dependencies.required` | `sqlcipher3=true`、`html2text=true`、`zstandard=true`、`cryptography=true`（4/4） |
| `dependencies.optional` | `scrapling=true`、`PIL=true`、`requests=true`、`fitz=true`、`pyzipper=true`（5/5） |
| `configuration` | `initialized=true`、`messageDatabase=true`、`momentsDatabase=true`、`favoritesDatabase=true`、`favoritesReady=true` |
| `coverage`（4 项） | `message: ready`、`contact: ready`、`sns: ready`、`favorites: ready`（note 均为「路径与密钥已配置」） |
| `keyProviders` | `configured=0`、`invalid=0` |
| `assistant` | `engine=deepseek`、`localInference=false`、`aiConfigured=true`、`messageChannelLoggedIn=true`、`daemonRunning=false` |
| `wechatClient` | `running=false`、`version=null`、`loadedDirs=[]`、`dataDirs=[]`、`dataDirMatchesConfig=null`、`compatibility.verifiedVersion=4.2.1.11`（`verifiedAt=2026-12-03`、`verdict=unknown`）；note：本进程进程视图被隔离，无法判断客户端是否在运行，**不代表客户端没运行** |
| `readiness.probes.messageRead` | `executed=false`、`coverage=not_run`、`opened=null`、`failed=null` |
| `readiness.probes.searchIndex` | `executed=true`、`built=false`、`stale=true`、`skippedShards=0` |
| `readiness.tasks.messages` | `status=unverified`、`ready=false`、`usable=false`；原因「依赖与配置已就绪，但尚未实读消息库；未执行探测不能判定可用」；建议 `weflow-cli check --deep --json` |
| `readiness.tasks.searchIndex` | `status=not_ready`、`ready=false`、`usable=false`；原因「检索索引版本过旧，需要重建」；建议 `weflow-cli index build --json` |
| `readiness.tasks.export` | `status=unverified`、`ready=false`、`usable=false`；原因同「尚未实读消息库」 |

**怎么读**：

- 「资料范围」在**配置、依赖与四库路径/密钥**层面是完整的：四库 `coverage=ready`，必需/可选依赖全部 `true`，初始化与三类数据库配置均 `true`。
- 但这不是「真实微信数据可读」的证明：`messageRead` 探针未执行（`not_run`），`messages`/`export` 因未实读而 `unverified`，`searchIndex` 需重建（`not_ready`）；`wechatClient.running=false`/`version=null` 是进程视图隔离所致。本轮按隐私约束**未运行 `check --deep`、未读取消息正文/会话名/账号**，因此「真实消息可读」「真实导出可用」「真实检索可用」均标**未验证**。
- `check-real.json` 原始输出含本机路径，仅保存于临时目录 `_tools/tmp/wf2723-win/check-real.json`（未入库、未摘录路径）；`capabilities` 只取版本/工具数/平台字段。

## 3. 已有导出回读（合成样本，Windows + Linux 交叉）

对象为仓库自带**合成**离线样本（占位账号 / 联系人A 等合成占位，非真实导出）：

- `examples/downstream/samples/format-read/`：`contract-v1.json`（新 `weflow-message/v1` 信封）、`legacy-raw.json`（旧 raw）、`messages.jsonl`（JSONL）。
- `examples/downstream/samples/coverage-gap/`：`partial-v1.json`（分片失败/截断/失败回执/缺字段/未知类型/`mayHaveMore`）、`missing-fields.jsonl`（缺字段/未知类型/时间边界不完整）。
- 三个只读消费者/回读器：`examples/downstream/consume_export.mjs`（Node 内置模块，零仓库依赖）、`examples/downstream/consume_export.py`（Python 标准库，零仓库依赖）、`scripts/export/readback.py`（纯标准库回读）。

| 样本 | 消费者 | `recordCount` | `completeness` | `gaps`（码:count） | 备注 |
| --- | --- | --- | --- | --- | --- |
| `format-read/contract-v1.json` | Node `consume_export.mjs` | 3 | `complete` | `[]` | 两平台 rc=0、stderr 0 |
| 同上 | Python `consume_export.py` | 3 | `complete` | `[]` | `messages`/`gaps` 等与 Node 结果逐字段相等 |
| 同上 | `scripts/export/readback.py --json` | `count=3` | `complete` | `[]` | `schema=weflow-message/v1` |
| `format-read/legacy-raw.json` | Node `consume_export.mjs` | 3 | `unverified` | `OLD_FORMAT_NO_ENVELOPE`、`COVERAGE_UNKNOWN`、`MISSING_FIELDS:9`、`UNKNOWN_TYPE:3` | `messagesWithMissingFields=3`、`missingFieldCounts={localType:3,messageType:3,rawContent:3}` |
| `format-read/messages.jsonl` | Node `consume_export.mjs` | 2 | `unverified` | `NO_COVERAGE_METADATA` | 无 envelope/coverage，未推断完整性 |
| `coverage-gap/partial-v1.json` | Node `consume_export.mjs` | 4 | `partial` | `COVERAGE_PARTIAL`、`SHARD_READ_FAILED`、`SHARD_UNREADABLE`、`RANGE_TRUNCATED_EARLY`、`SHARDS_FAILED`、`FAILURE_REPORTED`、`MAY_HAVE_MORE`、`MISSING_FIELDS:5`、`UNKNOWN_TYPE:1`、`TIME_BOUNDS_PARTIAL` | `mayHaveMore=true`；`messagesWithMissingFields=3`、缺失计数 `{createTime:1,messageType:1,parsedContent:1,rawContent:1,senderUsername:1}` |
| 同上 | Python `consume_export.py` | 4 | `partial` | 同上 10 项 | 与 Node 的 completeness/gaps/recordCount/messages 全等 |
| 同上 | `scripts/export/readback.py --json` | `count=4` | `partial` | 同上 10 项 | `coverage.returned=4`、`mayHaveMore=true` |
| `coverage-gap/missing-fields.jsonl` | Node `consume_export.mjs` | 3 | `unverified` | `NO_COVERAGE_METADATA`、`MISSING_FIELDS:9`、`UNKNOWN_TYPE:2`、`TIME_BOUNDS_PARTIAL` | 缺失计数 `{createTime:1,localType:1,messageType:3,parsedContent:1,rawContent:2,senderUsername:1}` |
| 同上 | `scripts/export/readback.py --json` | `count=3` | `unverified` | 同上 4 项 | `hasMedia=false` |

**两平台一致性**：

- Windows 与 Linux 上 5 份 Node 消费者输出**逐字节一致**（sha256 两平台相同）：`contract-v1` `6bac6489…0b10`、`legacy-raw` `e1bcdc25…ceac`、`messages.jsonl` `228666c9…af0f`、`partial-v1` `9af6171c…47d8`、`missing-fields.jsonl` `df45544b…9757`。
- `readback.py` 三份输出在 Windows 为 CRLF、Linux 为 LF；去掉 `\r` 后 sha256 两平台相同：`contract-v1` `5ff0eb8a…889b`、`partial-v1` `a0a25e1b…8dd6`、`missing-fields.jsonl` `569d4077…79b4`；`count/completeness/gaps/fieldGaps/bytes/name` 相同。
- Node 与 Python 两个独立消费者在重叠的两个样本（`contract-v1`、`partial-v1`）上 `completeness`、`gaps`、`recordCount`、`messages` 完全一致；缺字段保留为未知（`time:null` / `sender:"unknown"` / `content:null` / `typeKnown:false`），不从显示名或正文猜测。

**边界**：本轮回读的是仓库自带**合成**导出样本，不是真实微信导出；`readback.py` 的其它格式分支（csv/xlsx/txt/md/html）未在本轮样本上执行；macOS 回读**未验证**。

## 4. MCP（stdio 双代握手与 `tools/list`）

用两种方式核对：① 自写原始 JSON-RPC stdio 探针直连编译入口 `node mcp-entry.mjs`（加载 `dist/mcp-server/index.js`；输出根指向隔离临时目录、`WEFLOW_DAEMON=0`、`WEFLOW_WARMUP=0`）；② 跑仓库既有 `test/mcp-dual-era.test.ts`（`node --import tsx --test`，隔离 HOME/TEMP）。

| 平台 | 探针 rc | legacy（`initialize` 2025-11-25 + `tools/list`） | modern（`server/discover` + `tools/list`，`_meta` 2026-07-28） | `mcp-dual-era.test.ts` |
| --- | --- | --- | --- | --- |
| Windows 11 本机（隔离环境） | 0（stderr 0） | 协商 `protocolVersion=2025-11-25`；`serverInfo={name:"weflow-mcp",version:"1.0.0"}`；**tools=47**；首工具 `wechat.search_articles`；无 error | `supportedVersions=["2026-07-28"]`；`serverInfo` 同上；`hasToolsCap=true`；**tools=47**；首工具同；`ttlMs=60000`、`cacheScope=public`；无 error | **3/3 pass**，0 fail / 0 skip，5,748 ms |
| Ubuntu 24.04 远端（`npm ci` + `npm run build` 后） | 0（stderr 0） | 同上：`2025-11-25`、weflow-mcp 1.0.0、**47**、`wechat.search_articles` | 同上：`["2026-07-28"]`、**47**、`ttlMs=60000`、`cacheScope=public` | **3/3 pass**，0 fail / 0 skip，6,942 ms |

- 既有测试覆盖：legacy 默认客户端拿到 47 工具且 `readOnlyHint`/`openWorldHint` 注解不回退，并完成合成只读调用 `wechat.list_topics`（空输出根返回可读文本而非报错）；`versionNegotiation: auto` 与 `pin 2026-07-28` 均协商到 `modern`、工具数同样 47；裸 `server/discover` + `tools/list` 断言 `supportedVersions`、`instructions`、`serverInfo` 与缓存元数据。
- 口径说明：`serverInfo.version="1.0.0"` 是 MCP 实现版本，与包版本 `1.40.2`（`capabilities.version`）分开；两代工具数量一致（47），无静默升级/回退。
- **边界**：只跑 stdio 双代；HTTP 双代、MCP 其它测试文件未在本轮重跑；macOS 上 MCP **未验证**；只读调用用合成空输出根，未接触真实微信数据。

## 5. 日报能力（演示阅读器，虚构数据）

`examples/daily-reader.py` 用 8 篇**虚构**文章（固定日期 `2026-10-18`，本地生成 `index.html` / `article.html`，无远程图片、无模型请求）在临时目录启动演示阅读器（`--port 0` 自动选可用端口）。隔离 HOME/TEMP、`WEFLOW_DAEMON=0`；读到启动行后 `curl` 验证，再终止进程。

| 平台 | 监听端口（临时） | 首页 HTTP / 字节 | 标题与内容检查 | `article.html` HTTP / 字节 | 清理 |
| --- | --- | --- | --- | --- | --- |
| Windows 11 本机 | 50514 | **200** / 64,747 B | `<title>公众号日报 — 2026-10-18</title>`；含 `2026-10-18`、文章标题「给 AI 一本笔记，还是一座图书馆？」、简报文字；`<img>` 引用 0 | **200** / 84,216 B | 进程终止，stderr 0 字节 |
| Ubuntu 24.04 远端 | 41993 | **200** / 63,619 B | 同一标题、日期、文章标题、简报；`<img>` 引用 0 | **200** / 83,411 B | 进程终止，stderr 0 字节 |

- `article.html` 内容在换行归一（`\r\n`→`\n`）后两平台 sha256 相同：`c8d52ed8…01f`；首页两份均通过上述内容检查，但字节数不同（64,747 vs 63,619），未宣称逐字节一致。
- 演示脚本只读仓库 `scripts/generate_html.py` / `fav_server.py`，服务绑定 `127.0.0.1`，未改真实输出目录（`WEFLOW_OUTPUT_DIR` 指向临时目录）。
- **边界**：这不是真实公众号日报流水线验证——未运行 `weflow-cli daily`、未读取真实订阅号库、未生成真实日报、未发邮件/未验证邮件渲染；真实日报与邮件属其它维护项/负责人试用；macOS 日报**未验证**。

## 6. 年报（`rich` 模板，合成统计样例）

先用 `node cli.cjs annual-report --help` 确认参数；两平台均执行：

```bash
node cli.cjs annual-report 2026 --template rich \
  --stats-json scripts/data/annual_report_sample.json \
  --skip-ai --hide-names --yes --output <临时目录>/<platform>-annual.html
```

| 平台 | rc | CLI 输出 | 落盘字节 | 内容检查（HTML 文本） |
| --- | --- | --- | --- | --- |
| Windows 11 本机（隔离 HOME/TEMP） | **0** | `✓ 报告已生成`、`文件大小: 105.8 KB` | **115,239 B** | `<title>weflow-cli 年度报告</title>`；含 `weflow-report-data`；内嵌 JSON `"demo":true`；含 `162`；含「隐藏姓名」提示；无 `NaN`/`undefined` |
| Ubuntu 24.04 远端（隔离 HOME/TEMP） | **0** | `✓ 报告已生成`、`文件大小: 105.8 KB` | **113,980 B** | 同上：标题、`weflow-report-data`、`demo:true`、`162`、隐藏姓名提示；无 `NaN`/`undefined` |

- 输入 `scripts/data/annual_report_sample.json` 为合成样例（`demo:true`，162 条消息），`--stats-json` 直接渲染、不重新读库，`--skip-ai` 不调用模型；`--hide-names` 只改变显示，原始 HTML 仍嵌入合成样例数据（非真实数据）。
- **Linux 首次失败与处理（如实记录）**：首次在隔离 HOME 下运行 `node cli.cjs annual-report …` 得到 rc=**1**、日志仅「执行失败 (exit 1)」；直接运行 `python3 scripts/annual_report.py …` 得到 `{"error":"请安装: 运行 weflow-cli setup（或 pip install -r requirements-lock-linux.txt…）"}`。根因：远端 Python 依赖（`sqlcipher3` 等）安装在用户级 site-packages，隔离 HOME 后 Python 用户站点随之不可见；设置 `PYTHONPATH=<远端用户 site-packages>` 复用后 rc=0，输出与上表一致。这是隔离测试环境导致的路径问题，不是产品缺陷；本轮未新装 Python 依赖、未改系统环境。
- **边界**：只验证 `rich` 模板 + 合成统计样例的生成与落盘；真实年报、六套主题逐一切换、空年、跨时区、缺口、海报、手机检查不在本轮范围（合成回归见 [2027-26-annual-report-year-boundary.md](./2027-26-annual-report-year-boundary.md)；真机/素材验收仍属 WF27-27 负责人）；macOS 年报**未验证**。

## 7. macOS：未验证（仅 CI `macos` job 子集证据）

**本轮没有 Mac 真机，也没有 macOS 虚拟机**：Windows 11 主机与腾讯云 Ubuntu 24.04 均非 macOS，因此 macOS 上的 `check`、导出回读、MCP、日报、年报、真实微信数据操作**全部未验证**，本文件不写任何 macOS 实测结论。

只引用 GitHub Actions 只读核对结果（`gh run view` / `gh api`，2027-01-01 查询）：

| CI run | 触发 | workflow / head | 整体 | `macos` job | 说明 |
| --- | --- | --- | --- | --- | --- |
| `53096107189` | push，2027-01-01T05:43:34Z → 05:48:25Z | CI / `88b2bc4bff024e5c6d5995d1f0b9e0b5428cc2e6` | success，**9/9 jobs** | success（05:43:38Z → 05:44:46Z，GitHub 托管 runner） | `node`/`windows`/`python`/`python311-legacy`/`python313-preview`/`release-consistency`/`linux-write-path`/`macos`/`node26-preview` 全绿 |
| `53097129941` | push，2027-01-01T05:53:56Z → 05:57:47Z | CI / `6840b074ec54231f4289aade86a4d6ffadb00b4e`（`6840b07`） | success，**9/9 jobs** | success（05:53:59Z → 05:54:36Z，GitHub 托管 runner） | 同上；`macos` 与 `node`/`windows`/`python` 等全部 success |

`macos` job 的步骤（两次 run 的每一步均 success）：`actions/checkout` → `actions/setup-node`（Node 24）→ `actions/setup-python`（Python 3.12）→ `pip install -r requirements-lock-macos.txt` → `npm ci --no-audit --no-fund` → `npm run build` → `CLI help on darwin`（`node dist/bin/weflow-cli.js --help`）→ `macOS path discovery`（伪造 `Library/Containers/com.tencent.xinWeChat/...` 布局，断言 `dbPathService.getDefaultPath()` 落在 `Library/Containers` 且 `resolveDataRoot` 可解析）→ `capture script static tests`（`python -m unittest discover -s test -p 'macos_capture_test.py' -v`）→ `lldb present`。

**CI 子集的边界**（同 `.github/workflows/ci.yml` 注释与 [2027-22-python-support-review.md](./2027-22-python-support-review.md) 口径）：

- `macos` job 只验**不依赖微信客户端/真实数据库**的路径：构建、CLI help、默认路径发现、捕获脚本静态测试、lldb；**没有**跑全量 `npm test`、全量 Python 测试、真实微信库读取、真实 `check --deep`、导出回读、MCP、日报、年报。
- 它在 GitHub 托管 `macos-latest`（arm64）上运行，不是用户 Mac 真机；仓库既有 [MACOS.md](../MACOS.md) 记录的贡献者真机/维护者虚拟机验证（最后更新 2026-12-05）是历史人工证据，**不是本轮 2027-01-01 的实测**，不能算作 WF27-23 本轮 macOS 实测。
- 结论：macOS 真机核心任务复查仍为**未验证**；若发布前要求 Mac 真机全量证据，需负责人安排真机补测。

## 8. 失败、缺口与未验证边界

1. **macOS 真机全量：未验证**（无 Mac；仅 CI `macos` job 子集，见 §7）。
2. **Windows 真实资料可读性：未验证**。`check --json` 虽 `success=true`、四库 `coverage=ready`，但 `messageRead` 探针 `not_run`、`messages`/`export` 任务 `unverified`、`searchIndex` `not_ready`；本轮未运行 `check --deep`，未读真实消息正文/会话名/账号，也未用真实微信库跑导出。`wechatClient.running=false`/`version=null` 是进程视图隔离，不代表客户端未运行。
3. **真实导出回读：未验证**。§3 全部为仓库自带合成样本；未对真实微信导出文件执行消费者/回读（按隐私约束未把真实数据写入仓库或临时日志）。
4. **Linux 是远端合成验证，不是本人日常机/真机全量**：腾讯云 Ubuntu 24.04，`npm ci` 使用 `--registry=https://registry.npmjs.org`、缓存 `~/npm-cache`、`ELECTRON_SKIP_BINARY_DOWNLOAD=1`（跳过 Electron 二进制下载）；`npm ci` rc=0、349 包、32s、`node_modules` 383 MB；`npm run build` rc=0（`tsc`，约 8.9s，`dist` 776 文件）。未把 `requirements-lock-linux.txt` 安装到干净 venv，而是复用远端已有用户级 Python 包（经 `PYTHONPATH`，见 §6）；未跑 Linux 全量 `npm test` / 全量 Python 测试，只跑了 `test/mcp-dual-era.test.ts`（3/3）与本文件列出的核心任务。
5. **Windows 未跑全量测试**：仅 `test/mcp-dual-era.test.ts`（3/3）与核心任务；未运行 `npm run build`（本地使用现有 `node_modules`/`dist` 与 `tsx`）。
6. **日报**：演示阅读器为虚构 8 篇文章（2026-10-18）的静态 HTTP 演示，不是真实 `weflow-cli daily` 流水线；真实公众号库、摘要/日报生成、邮件发送/渲染未验证。
7. **年报**：仅 `rich` 模板 + 合成 `--stats-json`；首次 Linux 隔离 HOME 下因用户级 `sqlcipher3` 不可见而 rc=1（`PYTHONPATH` 后 rc=0），已如实记录；不把合成渲染写成真实年报/手机/海报验证。
8. **隐私与副作用**：真实 `check --json` 原始输出（含本机路径）仅保存在 `_tools/tmp/wf2723-win/check-real.json`，未入文档/仓库；未打印真实账号标识、会话名、聊天内容、密钥；未调用付费 LLM；未联网发布；未改用户配置/微信数据/daemon；未 `git add/commit/push`；用户 WIP 两文件未动。远端测试后已删除 `~/wf2723`（源码、`node_modules`、`dist`、运行输出）与 `~/npm-cache`，保留 `~/node24`（Node v24.24.0，209 MB）供后续复用；无残留后台进程。

## 9. 复现命令

### 9.1 通用与 Windows 11 隔离环境

以下用 MSYS Bash；`REPO` 为仓库根，`BASE` 为临时根（仅写 `wf2723-*`），`BW` 为同一临时根的 Windows 路径形式（如 `X:\path\to\tmp`，可用 `cygpath -w "$BASE"` 求得）。Windows 隔离环境必须显式设置 `HOME/USERPROFILE/TEMP/TMP/TMPDIR/WEFLOW_TMPDIR` 与 `WEFLOW_DAEMON=0`（本机默认临时目录不可写；测试与探针用 `mkdtemp` 需要可写 TEMP/TMP）。

```bash
REPO="<仓库根>"                         # 例：$(pwd)
BASE="<临时根，仅写 wf2723-*>"          # 例：<仓库根>/../_tools/tmp
BW='<BASE 的 Windows 路径形式>'          # 例：X:\path\to\tmp
W="$BASE/wf2723-win"
M="$BASE/wf2723-iso-home"; T="$BASE/wf2723-iso-tmp"; C="$BASE/wf2723-npm-cache"
mkdir -p "$W" "$M" "$T" "$C"
cd "$REPO"

# 1) 本人本机只读（默认真实环境；不要设隔离 HOME）
node cli.cjs check --json > "$W/check-real.json"
node cli.cjs capabilities --json > "$W/capabilities-real.json"

# 2) 隔离环境（后续 Windows 合成任务共用）
export HOME="$M" USERPROFILE="$BW\\wf2723-iso-home" \
  TEMP="$BW\\wf2723-iso-tmp" TMP="$BW\\wf2723-iso-tmp" \
  TMPDIR="$T" WEFLOW_TMPDIR="$BW\\wf2723-iso-tmp" \
  WEFLOW_DAEMON=0 NPM_CONFIG_CACHE="$BW\\wf2723-npm-cache"

# 3) MCP 双代测试（3 项）
node --import tsx --test test/mcp-dual-era.test.ts

# 4) 原始 stdio 探针（两代各 47 工具；脚本见 9.3，或直接复用 test 断言）
node "$W/mcp-probe.mjs" mcp-entry.mjs

# 5) 导出回读
S=examples/downstream/samples
node examples/downstream/consume_export.mjs $S/format-read/contract-v1.json --json
node examples/downstream/consume_export.mjs $S/format-read/legacy-raw.json --json
node examples/downstream/consume_export.mjs $S/format-read/messages.jsonl --json
node examples/downstream/consume_export.mjs $S/coverage-gap/partial-v1.json --json
node examples/downstream/consume_export.mjs $S/coverage-gap/missing-fields.jsonl --json
python examples/downstream/consume_export.py $S/format-read/contract-v1.json --json
python examples/downstream/consume_export.py $S/coverage-gap/partial-v1.json --json
python scripts/export/readback.py $S/format-read/contract-v1.json --json
python scripts/export/readback.py $S/coverage-gap/partial-v1.json --json
python scripts/export/readback.py $S/coverage-gap/missing-fields.jsonl --json

# 6) 日报演示（后台起进程，curl 后 kill）
python examples/daily-reader.py --port 0 > "$W/daily-reader.out" 2> "$W/daily-reader.err" &
PID=$!
URL=$(grep -o 'http://127\.0\.0\.1:[0-9]*/' "$W/daily-reader.out" | head -1)
curl -sS -o "$W/daily-index.html" -w '%{http_code} %{size_download}\n' "$URL"
curl -sS -o "$W/daily-article.html" -w '%{http_code} %{size_download}\n' "${URL}article.html"
kill $PID; wait $PID 2>/dev/null

# 7) rich 年报（合成样例）
node cli.cjs annual-report 2026 --template rich \
  --stats-json scripts/data/annual_report_sample.json \
  --skip-ai --hide-names --yes --output "$W/win-annual.html"
```

### 9.2 腾讯云 Ubuntu 24.04 远端（合成）

```bash
# 本地：干净 HEAD 打包（不包含 WIP / node_modules / .git / output / _tools）
cd "$REPO"
git archive --format=tar.gz -o "$BASE/wf2723-src.tar.gz" HEAD
# 上传到远端（remote_upload 本次返回了工具输出 schema 报错，但文件实际到达；以远端 ls 为准）
# 远端：安装 Node 24 到 ~/node24（若尚未安装）
mkdir -p ~/node24 ~/wf2723 ~/npm-cache
curl -fsSL https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-x64.tar.xz -o ~/wf2723-node24.tar.xz
tar -xJf ~/wf2723-node24.tar.xz -C ~/node24 --strip-components=1 && rm -f ~/wf2723-node24.tar.xz
~/node24/bin/node -v   # v24.24.0；~/node24/bin/npm -v  # 11.21.3

# 远端：解包、安装、构建
mkdir -p ~/wf2723/repo && tar -xzf ~/wf2723/wf2723-src.tar.gz -C ~/wf2723/repo
cd ~/wf2723/repo
export PATH="$HOME/node24/bin:$PATH"
export ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm_config_cache="$HOME/npm-cache" npm_config_registry="https://registry.npmjs.org"
npm ci --no-audit --no-fund     # 349 packages, 32s, rc=0
npm run build                  # tsc, rc=0, dist 776 文件

# 远端：隔离环境 + 核心任务（daily-reader / 导出回读 / MCP / 年报）
REAL_HOME=$HOME; ROOT=$REAL_HOME/wf2723
R=$ROOT/run; H=$ROOT/iso-home; T=$ROOT/tmp
mkdir -p "$R" "$H" "$T"
USER_SITE=$(python3 -c 'import site; print(site.getusersitepackages())')   # 必须在覆盖 HOME 前算出
export HOME="$H" TMPDIR="$T" WEFLOW_TMPDIR="$T" WEFLOW_DAEMON=0
# 日报演示
python3 examples/daily-reader.py --port 0 > "$R/daily-reader.out" 2> "$R/daily-reader.err" &
PID=$!; sleep 1
URL=$(grep -o 'http://127\.0\.0\.1:[0-9]*/' "$R/daily-reader.out" | head -1)
curl -sS -o "$R/daily-index.html" -w '%{http_code} %{size_download}\n' "$URL"
curl -sS -o "$R/daily-article.html" -w '%{http_code} %{size_download}\n' "${URL}article.html"
kill $PID; wait $PID 2>/dev/null
# 导出回读：与 9.1 第 5 步相同（node 用 ~/node24/bin/node；python3 用系统 3.12.3）
# MCP：探针（脚本先写到 $ROOT/mcp-probe.mjs，要点见 9.3）与既有测试
node "$ROOT/mcp-probe.mjs" mcp-entry.mjs
node --import tsx --test test/mcp-dual-era.test.ts
# rich 年报：隔离 HOME 会隐藏用户级 site-packages（sqlcipher3 等），需复用 PYTHONPATH
PYTHONPATH="$USER_SITE" node cli.cjs annual-report 2026 --template rich \
  --stats-json scripts/data/annual_report_sample.json \
  --skip-ai --hide-names --yes --output "$R/linux-annual.html"

# 清理（本轮实际执行）
cd / && rm -rf "$ROOT" "$REAL_HOME/npm-cache"   # 保留 ~/node24；确认无残留进程
```

### 9.3 MCP 探针要点

探针以 `spawn(process.execPath, ['mcp-entry.mjs'], {env: {...process.env, WEFLOW_DAEMON:'0', WEFLOW_WARMUP:'0', WEFLOW_OUTPUT_DIR: <临时目录>}})` 启动编译入口，逐行读取 stdout JSON：

- legacy：发 `initialize`（`protocolVersion:"2025-11-25"`, `capabilities:{}`, `clientInfo`）→ 等响应 → 发 `notifications/initialized` → 发 `tools/list`（`id:2`）→ 统计 `result.tools.length` 与首个工具名。
- modern：发 `server/discover`（带 `_meta`：`io.modelcontextprotocol/protocolVersion:"2026-07-28"`、`clientInfo`、`clientCapabilities:{}`）→ 读 `supportedVersions`/`serverInfo` → 发 `tools/list`（同一 `_meta`）→ 统计工具数、`ttlMs`、`cacheScope`。
- 每个 `waitFor(id)` 自带 20s 超时并 settle；结束时 `child.kill()` 并等待 exit（带 3s 兜底），退出码按两代是否各 47 判定。完整脚本保存于临时目录 `_tools/tmp/wf2723-win/mcp-probe.mjs`（两平台同一份）。

### 9.4 macOS CI 证据查询（只读）

```bash
gh run view 53096107189 --json headSha,conclusion,createdAt,updatedAt,workflowName,event,jobs
gh run view 53097129941 --json headSha,conclusion,createdAt,updatedAt,workflowName,event,jobs
gh api repos/zhuobichen/weflow-cli/actions/runs/53097129941/jobs \
  -q '.jobs[]|select(.name=="macos")|{name,conclusion,steps:[.steps[]|{name,conclusion}]}'
```

## 10. 建议 tracker 状态与集成摘要

- **建议 tracker WF27-23 状态：✅**。理由：三平台与日期已列清（Windows 11 本人本机 2027-01-01；Ubuntu 24.04 远端合成 2027-01-01；macOS 无真机），明确区分「本人本机只读 / 合成验证 / CI 子集」，缺少真机证据的 macOS 与真实微信数据读取均明确写「未验证」；Linux 核心任务全部完成（`npm ci`、`npm run build`、导出回读、MCP 双代、日报 HTTP 200、rich 年报），无降级项。
- **保留说明**：若发布门槛要求「Mac 真机全量实测」（计划原文括号「负责人真机实测平台与日期」），该项仍未满足，应在发布前由负责人安排真机补测；本文件不把 CI `macos` job 写成真机实测，也不把 Windows 只读 `check` 写成真实消息库已实读。
- **建议写入 tracker / PROJECT_STATE 的一句话摘要**：

  > WF27-23 三平台核心任务复查（2027-01-01 提前执行；证据 `docs/ops/2027-23-three-platform-review.md`）：Windows 11 本机只读 `check` `success=true`、四库 `coverage=ready`（`messages`/`export` readiness=`unverified`、`searchIndex=not_ready`，未跑 `--deep`，消息实读未验证）；Windows 隔离环境 + 腾讯云 Ubuntu 24.04（Node v24.24.0，`npm ci` 349 包 32s、`npm run build` rc=0）完成合成导出回读（5 样本，Node 输出两平台逐字节一致）、MCP stdio 双代各 47 工具（`mcp-dual-era` 3/3）、日报演示 HTTP 200、rich 年报合成样例 115,239/113,980 B；macOS 无真机 → **未验证**，仅 CI run `53096107189`/`53097129941` 的 `macos` job success（CI 子集，不替代真机全量）。
