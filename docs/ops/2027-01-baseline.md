# 2027 年度计划 · 1 月基线（WF27-01～03）

> 归档日期：2026-12-31（Asia/Shanghai）。对应 `weflow-cli-2027-plan` 执行包（包内基线 `76dffbf`）中由维护 Agent 负责的三项 1 月任务：WF27-01（核对公开分发与失败原因）、WF27-02（排除环境假失败）、WF27-03（接入基线与数据边界）；WF27-04 属负责人。本轮改动提交在本地 `master`（未 push、未发版）；已发布版本仍为 **1.40.2**。

## WF27-01 公开分发核对与近期失败分类

### 三处版本（2026-12-31 核对）

| 渠道 | 版本 | 核对方式 |
| --- | --- | --- |
| npm 主包 | `weflow-cli@1.40.2`（`latest`） | `registry.npmjs.org/-/package/weflow-cli/dist-tags` |
| npm 平台包 | `weflow-cli-wcdb-win32-x64@1.40.2`（`latest`） | 同上（`/-/package/weflow-cli-wcdb-win32-x64/dist-tags`） |
| GitHub Release | `v1.40.2`（Latest；`v1.40.1` 也在） | `gh release list --limit 3` |
| Official MCP Registry | `io.github.zhuobichen/weflow-cli` 最新 `1.40.2` | registry API `servers?search=io.github.zhuobichen/weflow-cli` |
| npmmirror 镜像 | `1.40.2` HTTP 200 | `registry.npmmirror.com/weflow-cli/1.40.2` |

与源码的关系：发布版本 1.40.2 对应提交 `ac90220`；本地 `master` 在其上另有 D-283–D-286 的本地提交（未 push、未发版）。**三处版本一致只说明版本号一致，不代表包含最新主线代码**（执行包原话）；是否发 1.40.3 待维护者决定。

### 近 20 次 `master` CI（`ci.yml`，截至 2026-12-31）

11 success / 9 failure。按根因分类（不是 9 个不同 bug）：

| 根因 | 次数 / 运行 | 现象 | 处置 |
| --- | --- | --- | --- |
| Node 22 `node:sqlite` 实验警告漏进 stderr | 4：`52733822929`、`52733948774`、`52798167117`、`52808001569`（`node` job `npm test` 的 A7 fav-list 空 stderr 断言） | job 日志（`163462231333`）给出实际 stderr：`ExperimentalWarning: SQLite is an experimental feature and might change at any time` | D-276（`9a6e9cf`）把 `node:sqlite` 改为实际打开库时懒加载；当前 CI `node` job 绿 |
| `npm ci` EBADPLATFORM / 只读包夹具缺 `scripts/common` | 2：`52931629024`（`dc0333b`）、`52933022262`（`464a23e`） | 前者 `python`/`release-consistency`/`macos`/`node` 的 `npm ci` 失败；后者 `release-consistency` 的 `npm ci` + `linux-write-path` 只拷 `_utils.py` 失败 | `464a23e` 平台包改 registry 版 optionalDependencies、去掉 npm workspaces；`2857ac7` 只读包夹具补拷 `scripts/common` 并补 vendored 清单；之后两次 `master`（`2857ac7`、`ac90220`）六 job 全绿 |
| Python 测试环境缺 Pillow | 1：`52338436085`（`python` job `daily_reader_cover_test` collection error） | 缺 Pillow，封面/缩略图测试跳过或 collection error | `a4ddc72` + D-279（`fab8ca4`）把 `pillow==10.4.0` 写入三份平台锁，CI 改为安装平台锁文件而非手写包名 |
| GitHub 托管 runner 未分配（基础设施） | 影响 3 次运行：`52556954991`（macos cancelled）、`52340734740`（macos）、`52338436085`（macos 同时） | `The job was not acquired by Runner of type hosted even after multiple attempts` | 与代码无关；重跑/后续运行恢复，不计入产品回归 |

> 判定方法：`gh run view <id> --json jobs` 取失败 job/step，再用 job 日志 / annotation 定位断言原文（如 `52808001569` 的 node job 日志）。`52338436085` 同时命中 Pillow 与 runner 两条。

### 上轮三个候选补丁是否已合入

| 候选补丁 | 结论 | 证据 |
| --- | --- | --- |
| Node 22 SQLite 实验警告 → 懒加载 `node:sqlite` | **已合入**（D-276，`9a6e9cf`） | `src/core/sqlcipherCore.ts` 只在打开库时 `require('node:sqlite')`；`test/help-startup.test.ts` 断言 `--help`/`capabilities` 不出现 `ExperimentalWarning: SQLite`；本轮实测 Node 22.13.1 下 `--version`/`--help`/`capabilities --json` stderr 均 0 字节、0 警告 |
| Node 26 下 tsx 4.21 的 DEP0205 让空 stderr 断言失败 | **已合入**（D-277，`6cb2789`） | `package.json` `tsx: ^4.23.18`、锁文件与实际安装均 4.23.18；本轮实测 Node 26.15.1 8 个定向测试文件 **76/76 通过**、无 DEP0205；Node 24.24.0 与 Node 22.13.1 同为 76/76 |
| Python 图像测试依赖（Pillow） | **已合入**（`a4ddc72` + D-279） | 三份 `requirements-lock-{win,linux,macos}.txt` 均含 `pillow==10.4.0` 且 CI 安装锁文件；Python 3.11 / 3.12 全量中 Pillow 相关用例不再跳过（剩余跳过项见下） |

## WF27-02 排除环境假失败

### 运行环境对照（同一工作树、同一 `node_modules`、隔离 HOME/TEMP）

| 运行时 | 定向 8 文件（`--test-concurrency=2`） | `cli.cjs --version / --help / capabilities --json` 的 stderr |
| --- | --- | --- |
| Node v22.13.1 | 76 / 76 通过 | 0 字节，无 SQLite/DEP0205 警告 |
| Node v24.24.0 | 76 / 76 通过 | 0 字节，无警告 |
| Node v26.15.1 | 76 / 76 通过 | 0 字节，无警告 |

定向 8 文件 = 执行包 `evidence/runtime-test.csv` 的同一组：`mcp-protocol`、`mcp-tool-naming`、`help-startup`、`output-fav-failure`、`read-coverage-cli`、`assistant-eval`、`assistant-eval-egress`、`agent-cli-probe-scoring`（执行包基线为 75 项；本轮 D-284 在 `help-startup` 新增 1 项编译缓存守卫后为 76 项）。Node 22/26 二进制通过 npm `node@22.13.1` / `node@26.15.1` 包临时下载到 `_tools/tmp`，未改系统安装；Node 24 为本机 `v24.24.0`。

### 本轮新增（CI / 测试）

- `.github/workflows/ci.yml` 新增三个 job：`node24`（**阻塞基线**：Node 24 + Linux 锁文件 + 全量 `npm test`）、`node26-preview`（**非阻塞前瞻**：Node 26 + 上述 8 文件子集，`continue-on-error: true`）、`python312`（**阻塞基线**：Python 3.12 + Linux 锁文件 + 全量 `unittest discover`）。原 `node`（22.13）/`python`（3.11）/`windows`/`macos`/`linux-write-path`/`release-consistency` 保持。
- `test/help-startup.test.ts` 新增「编译入口 vs 源码入口」对照：`--version` / `--help` / `capabilities --json` / 空配置 `sessions --json` 两条入口 stdout **逐字节一致**、退出码一致，且都不把 `ExperimentalWarning: SQLite` / `DEP0205` 漏进 stderr（**保留空 stderr 断言的严格性**，没有全局屏蔽警告）。
- `test/release-workflow.test.ts` 钉住三个新 job 的存在、运行时版本、阻塞/非阻塞语义、锁文件与 8 文件子集；`docs/TESTING.md` 同步 CI job 清单。
- README / README.en / `docs/llms.txt` / SETUP / KEY_AND_INIT / DOWNSTREAM / EMBEDDING / PROJECT_STATE 把 Python 3.10 标为旧环境（上游 2026-10-01 EOL），推荐 3.11；Node 标推荐 24（26 前瞻）。`engines` / 安装脚本的最低版本不变（仍 ≥22.13 / ≥3.10），旧环境仍可运行。

### Python 3.12 依赖安装与全量（Windows 验证）

- 环境：uv 管理的 CPython **3.12.13**（Windows x64），新建干净 venv，只装 `requirements-lock-win.txt` + `pytest`（与 CI python job 同口径）。安装成功：`sqlcipher3-wheels 0.5.7`、`cryptography 44.0.3`、`zstandard 0.23.0`、`scrapling 0.4.11`、`numpy 2.3.5`、`pillow 10.4.0`、`pycryptodome 3.23.0`。PyPI 核对：`sqlcipher3-wheels 0.5.7` 有 cp312 `win_amd64` 轮；`sqlcipher3-binary 0.6.0` 有 cp312 `manylinux x86_64` 轮（CI `python312` 用 Linux 锁文件可行）。
- 安装注意（本机实测）：pip 在**中文路径 TEMP** 下解包 `w3lib` 元数据时报 `No such file or directory`，换 ASCII 临时目录后安装通过；这是本机路径编码环境问题，不是锁文件问题（CI 的 ubuntu 路径为 ASCII）。
- 全量（干净锁环境）：****2163 passed / 11 skipped / 0 failed**（共收集 2174 项；本机 3.11 全量收集 2181 项，差额来自可选依赖缺失时未收集的用例）**。11 项跳过均为干净锁环境未装可选依赖或环境限制：PyMuPDF 渲染 ×2、python-docx / openpyxl / xlrd、无 ffmpeg、symlink、真实微信数据等（CI 的 python job 同口径也会有这些跳过，并在日志发 warning）。
- 全量（Python 3.11.9，本机补齐可选依赖的环境）：****2177 passed / 4 skipped / 0 failed**（4 项跳过：真实微信数据、无 ffmpeg、无 xlrd、symlink）**（较迁移前 2171 pass 增量为本轮新增的 6 项 `test/skill_format_test.py`）。
- 首轮 3.12 运行曾出现唯一失败 `architecture_counts_sync_test`（新增 `skill_format_test.py` 后测试数 392→393 未同步），已用 `scripts/sync_architecture_counts.py --write` 修正并复跑通过。

### 明确边界

- Windows 上的 Node 22/24/26 与 Python 3.11/3.12 是本机实测；Linux/macOS 的 Node 24、Python 3.12（CI 新增 job）需 push 后由 GitHub Actions 首次验证（本轮未 push）。Node 26 仍为前瞻：`node26-preview` 失败只作信号，不阻塞主线；提高推荐版本要等完整三平台回归。
- `node24`/`python312` 是阻塞 job：任一失败即代表"只在旧运行时能过"或"新运行时回归"；若环境原因（runner 未分配、网络）失败需重跑判明，不当作通过。
- 未改 `engines` / 安装脚本的最低版本门槛；本轮只调整推荐版本与旧环境标注。

## WF27-03 接入基线与数据边界

### 两代握手与版本口径（归档）

- SDK：`@modelcontextprotocol/sdk` 1.30.0（锁文件实测；`package.json` 声明 `^1.29.0`）。
- 当前协议：旧的一代 `initialize` 握手，协商版本 `2025-11-25`；`server/discover` 返回 `-32601`；`tools/list` 第一页 47 个工具、无 `nextCursor`（stdio 与本地 HTTP 共用工具表）。
- `serverInfo.version` = `1.0.0`（MCP 服务实现版本），与 npm 包版本（`1.40.2`）、`agentVersion`（`1.4.0`）**分开版本化**；判断包兼容性用 `capabilities --json` 的 `version` / `agentVersion` / `compatibility`。
- 已写入 `docs/MCP.md`「协议版本、两代握手与 serverInfo 口径（2027-01 基线）」。

### 权限矩阵（归档；来源 `capabilities.safety.mcpSurface` + `tools/list` 注解）

| 类别 | 数量 | 工具 |
| --- | --- | --- |
| 写本地文件（`readOnlyHint=false`，`openWorldHint=false`） | 2 | `wechat.export_chat`、`wechat.topic_scan` |
| 发云端模型、需 `confirm:true`（`openWorldHint=true`） | 4 | `wechat.search_chats`、`wechat.who_owes_reply`、`wechat.search_semantic`、`wechat.draft_reply` |
| 其他联网读取（`openWorldHint=true`，无需 confirm） | 5 | `wechat.search_knowledge`、`wechat.fetch_article`、`wechat.search_public`、`wechat.read_favorite`、`wechat.get_weread` |
| 其余本地只读（`readOnlyHint=true`，`openWorldHint=false`） | 36 | 其余派生 + 手写工具 |

合计 **47** 个工具（2 + 4 + 5 + 36）。`test/docs-guards.test.ts` F3 把 `writesFiles` 与注解源对钉；`docs/MCP.md` 的「权限矩阵（2027-01 基线）」与 `docs/AI_INTERFACE.md` 的同一口径保持一致。

### Skill 校验（归档）

- 内置 `skills/weflow-cli/SKILL.md`：顶层 `version` + `triggers`（内置加载器读取；`test/assistant-skills.test.ts` 钉住）→ `agentskills validate`（skills-ref 0.1.1）报 `Unexpected fields in frontmatter: triggers, version`。
- 外部分发样本 `examples/skill-external/weflow-cli/SKILL.md`：触发场景写进 `description`、版本放 `metadata.version`，**Markdown 正文与内置逐字一致（4,665 字符）**，附 `examples/skill-external/LICENSE`（MIT）；该头部通过 agentskills 字段约束。
- 新增 `docs/SKILL_FORMAT.md` 说明两套头部、谁读哪份、怎么复核；新增 `test/skill_format_test.py`（6 项：外部样本通过、内置恰好被报 `triggers, version` 两个意外字段、内置 triggers/version 仍在、metadata.version 与内置同值、正文逐字一致、MIT LICENSE）。
- 不覆盖内置文件：`docs/llms.txt` 与 `docs/MCP.md` 指向外部样本；README 首页保留含 `weflow-cli` 名称的显式任务示例。

### 更新不一致文档

- `docs/ROADMAP.md`：删除「只读 MCP / MCP 默认只读」三处旧表述，指向 `docs/MCP.md` 权限矩阵，并标注 2027 年度计划以执行包为准。
- `docs/FUNCTIONAL-IMPROVEMENT-SPEC.md`：顶部加归档说明（2026-09-19 历史提案；MCP 已非默认只读），两处旧表述同步。
- `docs/DATA_CONTRACT.md`：澄清「只读」修饰的是 `wechat.export_messages` 这个工具，不是整个 MCP 面。
- `README.md` / `README.en.md` / `docs/SETUP.md` / `docs/ops/KEY_AND_INIT.md` / `docs/DOWNSTREAM.md` / `docs/EMBEDDING.md` / `docs/llms.txt` / `docs/PROJECT_STATE.md`：Python 3.10 标为旧环境、Node 24 推荐 / 26 前瞻；CI 清单与 `docs/TESTING.md` 同步。
- 历史卷（`docs/archive/`、`docs/decisions/` 与 `docs/ops/**` 旧记录）保留原文，不改写历史。

## 与 2027 执行包基线的差异说明

执行包的数据采集于 `76dffbf`（当时 npm/Release/Registry 为 1.39.0、tsx 4.21.0、CI 仅 Node 22 + Python 3.11）；本轮实测均基于当前工作树（`0eba2dd` + 本轮改动）与 Node 22.13.1 / 24.24.0 / 26.15.1、Python 3.11.9 / 3.12.13。执行包原件保留在 `weflow-cli-2027-plan/`（工作区根目录副本；`SHA256SUMS.txt` 23/23 核对通过）。本文件不复制执行包里的增长/试用目标（由负责人 WF27-04 与月度复盘跟踪）。

## 发布预演（1 月第 4 周 / WF27-04 维护侧）

> WF27-04 的负责人部分（首批试用、观察表与人员招募）由维护者本人进行；这里只记录维护 Agent 可执行的本地发布预演（**不发版**）。

- **对象**：本地 `master`（`ddf0471`，含 D-283–D-286；包版本仍 1.40.2，未改版本号、未打 tag、未触发 npm publish / GitHub Release）。
- **打包**：`npm run build` 通过；`npm pack` → `weflow-cli-1.40.2.tgz` **6,409,175 B / 617 文件**（解包 11,414,987 B），较已发布 1.40.2（6,389,050 B / 608 文件）多 9 个文件：`examples/skill-external/`（2）、`docs/SKILL_FORMAT.md`、`docs/ops/2027-01-baseline.md`、`scripts/bench-startup.py` 与 `scripts/{daily,search,export}/` 4 个实现。
- **全新前缀安装**：`npm install -g --prefix <空目录> weflow-cli-1.40.2.tgz --registry=https://registry.npmjs.org --prefer-online` → rc=0，**47.5 s / 484 packages**（1 次样本；含从 registry 取平台包 1.40.2 与 npm 网络/缓存影响，仅作参考）。空安装失败环节：无。
- **安装后验证（全部通过）**：`--version`=1.40.2；`--help` 含「维护与进阶」分组；`capabilities --json` 解析出 `version=1.40.2` / `agentVersion=1.4.0` / `vendoredScripts=10`；`check --json` 整份可解析（`success=true`、`weflow-check/v1`）；MCP stdio 握手 `weflow-mcp`、`serverInfo.version=1.0.0`、**47 个工具**；`WcdbCore.getDllPath()` 命中可选平台包 DLL；`docs/SKILL_FORMAT.md`、`docs/ops/2027-01-baseline.md`、`examples/skill-external/weflow-cli/SKILL.md` 在安装目录中可达。
- **回退与已知限制**：回退到已发布版本 = `npm i -g weflow-cli@1.40.2`（本轮未改版本号，重装即回到 1.40.2 已发布包；注意尚未 push 的 D-283–D-286 不在该发布包里）；未验证 Linux/macOS 的安装耗时与失败环节；首批试用、真实安装耗时分布与失败案例登记仍属 WF27-04 负责人项，待进行。
