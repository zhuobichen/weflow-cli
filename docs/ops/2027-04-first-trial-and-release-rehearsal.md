# 2027-01 WF27-04 第一次试用与发布演练（负责人侧试用登记）

> 执行日：2027-01-01（Asia/Shanghai，经负责人指示提前执行 1 月负责人项的试用/登记部分）。任务：**第一次试用和发布演练**；backlog 验收：**登记试用任务、观察表与版本验收状态；月末有首批复现和可见缺口，未核验项公开标注**。进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：**维护者自测 N=1**（隔离 HOME/TEMP、无真实微信、无真实配置/密钥、无付费模型）；**外部试用者 0 人（未招募）**。不发布、不打 tag、不改版本号/CHANGELOG、不 push；不改 tracker / PROJECT_STATE / DECISIONS / README 与其它测试；保留用户 WIP。命令中的 `<隔离根>` 指本次临时目录，不写真实路径；本文件不含 wxid、聊天正文、密钥或真实用户路径。

## 0. 结论

| 项目 | 结果 |
| --- | --- |
| 三处公开版本（2027-01-01 核对） | ✅ 一致：npm 主包 `latest=1.40.2`、npm 平台包 `latest=1.40.2`、GitHub Release 最新 `v1.40.2`（published 2026-12-31T09:31:09Z）、Official MCP Registry 5 个 active 版本中仅 `1.40.2` 的 `isLatest=true` |
| 已发布 `1.40.2` | 版本对象 `gitHead=ac90220`、`engines.node >=22.13.0`、608 文件 / unpacked 11,368,420 B；`agentVersion=1.4.0`（WF27-28 回滚实测）。**本轮未重新安装公开 1.40.2**，以 WF27-28 回滚证据为据 |
| 当前 HEAD / 候选 | `HEAD=6840b07`（与 `origin/master` 相同），领先 `v1.40.2`（`ac90220`）**4 个提交**；`package.json` 版本仍是 `1.40.2`，但 `engines.node >=24.0.0`、`agentVersion=1.6.0`。**不能按 1.40.2 再发布**；演练候选号 `1.41.0-rc.1` 仅用于 WF27-28 临时副本，未发布 |
| 本轮自测包（工作树 pack） | `weflow-cli-1.40.2.tgz`：**639 文件 / 6,534,371 B**，sha256 `3d81b2b1…c6a3`；`--version` 仍报 `1.40.2`，但 `capabilities` 的 `agentVersion=1.6.0`、`requires.node >=24.0.0`；**仅用于自测，不是发布候选产物**（见 §2 注） |
| 空前缀安装 | ✅ rc=0，**101 s / 433 packages**；安装到全新 `--prefix`，`--version`=1.40.2、`--help` 正常、`capabilities --json` 可解析、`check --json` 可解析、`mcp-config --dry-run --json-result` 可解析；可选平台包 `weflow-cli-wcdb-win32-x64@1.40.2` 已装入（嵌套），可选 `lz4@^0.6.5` 未满足（`UNMET OPTIONAL`，不阻塞上述命令） |
| 清洁 HOME 下 `check --json` | rc=0、`success=true`、`schema=weflow-check/v1`，但 `configuration.initialized=false`、消息/搜索索引/导出三项任务均 `not_ready`，`nextSteps=["weflow-cli init","weflow-cli sessions --json"]`。**`success=true` 只表示检查命令完成，不等于已就绪** |
| 首批试用 / 首批复现 | 维护者自测 **1** 条；**外部试用 0 人**；截至 2027-01-01 尚无外部独立复现（月末 01-31 前的“首批复现”待招募后回填） |
| 状态建议 | **🟡**：试用任务登记、观察表、版本验收状态与未核验项已建立，维护者自测 N=1 可复现；但整项按 backlog 仍差“外部首批复现 + 月末回填”，外部实到 0，不能写成试点通过 |

## 1. 三处公开版本与本地位置（2027-01-01 核对）

| 渠道 | 核对方式 | 结果 |
| --- | --- | --- |
| npm 主包 | `GET https://registry.npmjs.org/-/package/weflow-cli/dist-tags`；`GET .../weflow-cli/1.40.2` | `latest=1.40.2`；版本对象 `gitHead=ac90220…`、`engines.node >=22.13.0`、`fileCount=608`、`unpackedSize=11,368,420` |
| npm 平台包 | `GET https://registry.npmjs.org/-/package/weflow-cli-wcdb-win32-x64/dist-tags` | `latest=1.40.2` |
| GitHub Release | `GET https://api.github.com/repos/zhuobichen/weflow-cli/releases?per_page=3` | 最新 `v1.40.2`（published 2026-12-31T09:31:09Z，非 prerelease）；前一条 `v1.40.1`、`v1.39.0` |
| Official MCP Registry | `GET https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.zhuobichen/weflow-cli` | 5 个 active 版本 `1.38.0 / 1.38.1 / 1.39.0 / 1.40.1 / 1.40.2`；仅 `1.40.2` 的 `isLatest=true`（注意列表首条是 1.38.0，不能按首条判最新） |
| 本地 git | `git rev-parse --short HEAD`、`git show -s origin/master`、`git tag --points-at HEAD`、`git rev-list --count ac90220..HEAD` | `HEAD=6840b07`、`origin/master=6840b07`、`v1.40.2` 指向 `ac90220`、`ac90220..HEAD=4`；本任务开始时工作树仅有用户 WIP 的 2 个已修改文件（未提交、未动）；本轮只新增本系列 4 份 ops 文档，未改其它文件 |

## 2. 版本验收状态（已发布 vs 当前源码/候选 vs 自测包）

| 对象 | 版本标识 | 提交/来源 | `agentVersion` | Node 门槛 | 产物 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 已发布 npm 包（三处一致） | `1.40.2` | `ac90220`（tag `v1.40.2`） | `1.4.0`（WF27-28 回滚测得） | `>=22.13.0` | 608 文件 / unpacked 11,368,420 B | 已发布；本轮未重装，以 WF27-28 证据为据 |
| 当前源码 / 演练候选 | 演练号 `1.41.0-rc.1`（仅 WF27-28 临时副本使用，仓库版本位未改） | `HEAD`（WF27-28 时 `055e49f`；当前 `6840b07`，均为 `v1.40.2` 后未发布提交） | `1.6.0` | `>=24.0.0` | WF27-28 clean 候选：636 文件 / 6,499,620 B（unpacked 11,639,177 B），8 项版本位一致 | **未发布**；仅演练；当前 `HEAD` 又比候选多 4 个提交，发布前需重新定版本号/CHANGELOG/构建 |
| 本轮自测包（工作树 `npm pack`） | 包内仍写 `1.40.2` | 工作树 `HEAD=6840b07` 的已构建 `dist/` + 工作区文件 | `1.6.0` | `>=24.0.0` | 639 文件 / 6,534,371 B，sha256 `3d81b2b10c081830219ba2f0434b83951dace35b64b608775cb02e354d80c6a3` | 仅自测；**不是发布产物** |

**注（自测包边界）**：工作树 `dist/` 构建于 2027-01-01 13:34（当时工作区已有用户 WIP 修改，WIP 文件 mtime 为 2026-12-29），`npm pack` 会带入已构建 `dist/`，因此该 tgz 内的 `localDaemon` 编译产物可能包含未提交 WIP；它只用于验证安装/版本/帮助/能力/检查/配置生成链路。发布候选必须像 WF27-28 那样从 `git archive HEAD` 的干净树 `npm ci + build`。本轮未重建仓库 `dist/`、未改仓库版本位。

## 3. 试用任务登记

**环境**：Windows x64 + MSYS Bash；Node `v24.24.0`、npm `11.6.2`、Python `3.11.9`；日期 2027-01-01（Asia/Shanghai）。所有命令使用隔离 `HOME/USERPROFILE/TEMP/TMP/TMPDIR/WEFLOW_TMPDIR` 与隔离 npm 缓存/用户配置，`WEFLOW_DAEMON=0`；不接真实微信、不读真实配置、不带密钥、不调用付费模型。

| 试用编号 | 试用任务 | 版本 | 入口 | 状态 |
| --- | --- | --- | --- | --- |
| T-2027-01-01-01（维护者自测） | 打包 → 空前缀安装 → `--version`/`--help`/`capabilities --json`/`check --json` → `mcp-config --dry-run --json-result`；另见 WF27-07 的演示阅读器 | 自测包（`--version=1.40.2` / `agentVersion=1.6.0`） | 入口 A（接入助手）+ 入口 B（试样例） | 完成（仅 CLI 检查/配置生成与演示阅读器；真实微信未接） |
| T-EXT-01～05（外部试用者） | 由负责人招募后按同一清单执行 | 待定（只可给 `1.41.0` 正式候选或已发布 1.40.2，不能给名为 1.40.2 的未发布自测包） | A / B | **未招募**（0/5） |

## 4. 维护者自测记录（命令、rc、耗时、关键结果）

```bash
BASE=<隔离根>
export HOME="$BASE/home" USERPROFILE="$BASE/home" TEMP="$BASE/temp" TMP="$BASE/temp" TMPDIR="$BASE/temp"
export NPM_CONFIG_CACHE="$BASE/npm-cache" NPM_CONFIG_USERCONFIG="$BASE/npmrc" WEFLOW_TMPDIR="$BASE/tmp" WEFLOW_DAEMON=0
```

| 步骤 | 命令要点 | rc | 耗时 | 结果 |
| --- | --- | --- | --- | --- |
| 打包 | `npm pack --pack-destination "$BASE/pack"`（仓库工作树） | 0 | 3 s | `weflow-cli-1.40.2.tgz`，639 文件，6,534,371 B，sha256 `3d81b2b1…c6a3`；包内 `version=1.40.2`、`engines.node >=24.0.0` |
| 空前缀安装 | `npm install -g --prefix "$BASE/prefix" "$BASE/pack/weflow-cli-1.40.2.tgz" --registry=https://registry.npmjs.org --prefer-online` | 0 | **101 s** | `added 433 packages`；安装前 prefix 为空；无失败环节；可选平台包 `weflow-cli-wcdb-win32-x64@1.40.2` 已装（嵌套于主包 `node_modules`）；`npm ls` 显示 `UNMET OPTIONAL DEPENDENCY lz4@^0.6.5`（可选，不影响本轮命令）；安装日志有若干 npm deprecated 警告（rimraf/fstream/inflight 等传递依赖） |
| 版本 | `node <prefix>/node_modules/weflow-cli/cli.cjs --version`；另测前缀 shim `"$BASE/prefix/weflow-cli" --version` | 0 / 0 | 273 ms | 均输出 `1.40.2`，stderr 0 字节 |
| 帮助 | `... cli.cjs --help` | 0 | 726 ms | stdout 13,788 B，stderr 0；含「按任务选入口」、维护与进阶等分组（4 处匹配） |
| 能力 | `... cli.cjs capabilities --json` | 0 | 461 ms | stdout 20,509 B；`version=1.40.2`、`agentVersion.version=1.6.0`、`compatibility.requires.node=">=24.0.0"`、`requires.python` 要求 ≥3.11（推荐 3.12） |
| 环境检查 | `... cli.cjs check --json`（清洁 HOME） | 0 | 6,517 ms | stdout 3,931 B；`success=true`、`schema=weflow-check/v1`；`configuration.initialized=false`、`messageDatabase/momentsDatabase/favoritesDatabase/favoritesReady=false`；`runtime.node=24.24.0`、`runtime.python=Python 3.11.9`；必需依赖 `sqlcipher3/html2text/zstandard/cryptography` 全 true，可选 `scrapling/PIL/requests/fitz/pyzipper` 全 true；`keyProviders={configured:0,invalid:0}`；`readiness.tasks.messages/searchIndex/export` 均 `not_ready`，原因「尚未初始化（没有可用的数据目录或密钥）」，下一步 `weflow-cli init` + `weflow-cli check --json`；顶层 `nextSteps=["weflow-cli init","weflow-cli sessions --json"]` |
| MCP 配置 | `... cli.cjs mcp-config --dry-run --json-result` | 0 | 388 ms | stdout 131 B，JSON 可解析，含 `mcpServers.weflow`：`{"command":"npx","args":["-y","weflow-mcp"]}`（与 `docs/MCP.md` 的 MCP 配置示例一致；未写任何真实客户端配置） |

**`check --json` 说明**：`wechatClient` 字段显示 `running=false`、`version=null`、`dataDirs=[]`，并附注「本进程的进程视图被隔离（连 System/lsass 都看不到）⇒ 无法判断客户端是否在运行，版本未知」。这是本次执行环境的进程视图限制，**不能据此判断试用者机器上微信客户端是否在运行**；真实微信是否可用仍属未核验项。

## 5. 观察表（模板；自测行 + 外部未招募行）

| 试用编号 | 版本 | 日期 | 环境 | 任务 | 独立完成（是/否/未完成） | 中断点 | 后续回访（第 22–28 天） | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T-2027-01-01-01（维护者自测） | 自测包：`--version=1.40.2` / `agentVersion=1.6.0`（演练候选 `1.41.0-rc.1` 未发布） | 2027-01-01 | Windows x64 / Node 24.24.0 / Python 3.11.9 / 隔离 HOME+TEMP / 无真实微信 | 入口 A：pack → 空前缀安装 → version/help/capabilities/check → mcp-config；入口 B：演示阅读器启停与 HTTP 200（见 WF27-07） | 是（仅上述 CLI/演示链路；真实微信接入未验证） | 无（自测步骤未中断；`check` 按预期报未初始化） | 内部复测窗口 2027-01-23～01-29（自测不计外部回访） | 维护者自测 N=1，非外部样本 |
| T-EXT-01 | —（未招募） | — | — | — | 未完成 | — | — | 未招募 |
| T-EXT-02 | —（未招募） | — | — | — | 未完成 | — | — | 未招募 |
| T-EXT-03 | —（未招募） | — | — | — | 未完成 | — | — | 未招募 |
| T-EXT-04 | —（未招募） | — | — | — | 未完成 | — | — | 未招募 |
| T-EXT-05 | —（未招募） | — | — | — | 未完成 | — | — | 未招募 |

填表约定：`独立完成` 只填「是/否/未完成」，不填推测；`中断点` 记录卡在哪一步（用步骤号，不写聊天内容/路径/wxid）；`后续回访` 按实际首次使用日期 + 22～28 天填写；外部试用开始时记录真实版本号（候选或已发布），不得把名为 `1.40.2` 的未发布自测包交给外部试用者。

## 6. 首批复现与可见缺口

### 6.1 首批复现现状

- 维护者自测 **N=1**：pack → 安装 → 五项 CLI 验证 → 演示阅读器启停，全链路可复现（命令与数字见 §4；演示阅读器数据见 [2027-07-first-screen-and-followup.md](./2027-07-first-screen-and-followup.md)）。
- **外部独立复现 0 条**；外部试用 0 人。因此“月末有首批复现”目前只有内部 N=1，不能写成外部复现或留存证据。建议负责人在 2027-01-31 前至少完成 1 名外部试用者按 §3 清单复现并回填 §5，再决定 WF27-04 是否转 ✅。

### 6.2 可见缺口（本轮实测发现）

1. **版本号混用风险（最高）**：当前 `HEAD=6840b07` 的 `package.json` 仍是 `1.40.2`，但包含 4 个未发布提交、`engines.node >=24.0.0`、`agentVersion 1.6.0`，与已发布 `1.40.2`（`engines >=22.13.0`、`agentVersion 1.4.0`、608 文件）不是同一内容。自测 tgz 文件名也仍是 `weflow-cli-1.40.2.tgz`。发布前必须把版本号升到下一版（建议 `1.41.0`，以负责人定稿为准）并更新 CHANGELOG；试用分发必须明确是候选还是已发布版，不能把自测包当 `1.40.2` 给外部用户。
2. **`check --json` 的 `success=true` 易被误读为“已就绪”**：清洁 HOME 下 rc=0、success=true，但三项任务全 `not_ready`、`configuration.initialized=false`。试用说明与回访应要求看 `readiness.tasks.*.status/ready` 与 `nextSteps`，不能只看 `success`。
3. **Node 24 门槛与 Python 依赖**：自测包 `engines.node >=24.0.0`，能力输出 `requires.node >=24.0.0`、Python ≥3.11；本轮在 Node 24.24.0 / Python 3.11.9 通过，但未验证 Node 22（自测包已不支持）或未装 Python 依赖的机器上的失败提示。真实用户机器若为旧 Node/Python，是潜在的安装/运行失败点，需在外部试用中登记。
4. **可选依赖 `lz4` 未满足**：`npm ls` 显示 `UNMET OPTIONAL DEPENDENCY lz4@^0.6.5`；平台包 `weflow-cli-wcdb-win32-x64@1.40.2` 已装（嵌套）但本轮未实际调用 DLL/真实微信数据。`lz4` 是否影响某些导出/读取路径未验证，属未核验项。
5. **无真实微信/密钥时 `check` 只能验证“未初始化”分支**：`init`、真实消息读取、搜索索引、导出、对话/日报生成、MCP 客户端真实握手均未跑。清洁 HOME 下 `check` 如实报缺项，不应被当作产品可用性通过。
6. **进程视图受限**：本次 `wechatClient` 无法判断真实客户端是否运行；真实客户端联动需在外部试用者的正常桌面会话验证。
7. **`mcp-config` 输出与 README 文案的落差**：dry-run 输出为 `npx -y weflow-mcp`（`docs/MCP.md` 说明这是预期默认，已装全局时也可直接用 `weflow-mcp`），而 README 首屏写“核对启动命令为 `weflow-cli mcp`”。两者指向同一服务但字面不一致，建议 README/试用手册同步说明，避免试用者按字面找不到命令而误报失败。
8. **安装耗时是单样本**：101 s / 433 packages（另一份 WF27-28 记录为 109 s / 432 packages），受网络/cache/机器影响；未测 Linux/macOS 安装耗时与失败分布。
9. **自测包非发布产物**：工作树 `dist/` 可能含用户 WIP 编译产物（见 §2 注）；发布候选须走 WF27-28 的干净构建流程，本轮未重新打包发布候选。

## 7. 未核验项（公开标注）

| 项 | 状态 | 原因 / 边界 | 如何关闭 |
| --- | --- | --- | --- |
| 真实微信 `init`、消息/收藏/朋友圈读取、搜索索引、导出 | 未核验 | 本轮隔离环境无真实微信数据与密钥，未做 `init`；`check` 只验证未初始化分支 | 外部试用者按 README 在真实环境 `init` + `check` + 只读查询，回填观察表 |
| 真实 Windows 微信客户端版本 4.2.1.11 与平台 DLL 加载 | 未核验 | 平台包已装但未打开真实库；进程视图受限 | 在带真实客户端的环境记录 `check --json` 的客户端/版本字段与首个只读命令结果 |
| 真实 AI 助手/LLM 调用、MCP 客户端端到端握手 | 未核验 | 无密钥、无付费调用；只测到 `mcp-config` 生成与 `capabilities` | 负责人确认预算/密钥后按 WF27-20 协议或单独 MCP 客户端验证 |
| 其他平台（Linux/macOS）安装与运行 | 未核验 | 仅在 Windows x64 实测 | 外部试用者或 CI/发布前补测 |
| 外部首批试用、月末独立复现、第 22–28 天回访 | 未开始（0 人） | 外部志愿者未招募 | 负责人招募后按 §5 观察表回填，2027-01-23～01-29 回访 |
| 长期留存/继续使用 | 不可推断 | 无外部样本、无时长数据 | 回访后另记 |
| 真实日报/邮件客户端渲染 | 未核验 | 本轮只用合成演示日报与静态回归，见 WF27-19 | WF27-19 试用中人工核对，或另开真实客户端检查 |

## 8. 边界与未做

- 未修改 tracker、`PROJECT_STATE`、`DECISIONS`、`README`、其它测试与任何源码；未 `git add/commit/push`；未打 tag、未 npm publish、未创建 GitHub Release、未写 MCP Registry；未对外发布。
- 未动用户 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）；未在仓库内构建/覆盖 `dist/`。
- 未调用任何付费 LLM/外部模型；未读取真实微信数据、真实配置、密钥；临时产物全部在隔离临时目录，未写入本文件。
- 未把维护者自测计入外部试用；外部人数如实为 **0**；首批外部复现未发生，未把“可复现”写成“已复现”。

## 9. 关联文档

- 发布前状态与回滚：[2027-28-annual-release-drill.md](./2027-28-annual-release-drill.md)
- 基线、公开分发核对与发布预演：[2027-01-baseline.md](./2027-01-baseline.md)
- 两个入口与回访：[2027-07-first-screen-and-followup.md](./2027-07-first-screen-and-followup.md)
- 日报试用与公开案例（WF27-19）：[2027-19-daily-trial-and-public-case.md](./2027-19-daily-trial-and-public-case.md)
- 跨日专题与交叉验证（WF27-20）：[2027-20-topic-cross-validation.md](./2027-20-topic-cross-validation.md)
