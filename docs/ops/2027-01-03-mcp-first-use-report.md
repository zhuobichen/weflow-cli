# 2027-01-03 第九期行动包交付记录——MCP 首次接入（默认入口、内置清单、五客户端与合成验证）

> 交接包：`weflow-growth-20270103`（29 个文件，`SHA256SUMS` 29/29 通过；README 说明基线 `0ab49a08dbc70689b178cdf7340fbe27bcdb0f57`）。工作方式：独立 worktree `weflow-first-use`（分支 `review/mcp-first-use-0103`，从 `origin/master` 新建）；**已按负责人授权合入 `master` 并推送（`0ab49a0..4419695`，两笔）；未发布、未打标签、未改外部目录、未联系第三方、未使用真实微信/账号/配置/模型**；主工作树与用户 WIP 未动。按包内要求走**推荐主线路线**（依次应用 01、02，整理为两笔提交），**未执行备用回补线**（`optional/1.40.2` 只取 01），不把两条发布方案并行。
>
> 版本字段保持 `1.40.2`（未改版本/CHANGELOG/发布配置）；Agent 版本保持 `1.6.2`（本批不改 Agent 行为）。交付记录见本文件；决策记录为 **D-305**；交付提交在末尾（仅文档）。

## 0. 回传表（按 `04-验证与交付.md` 的“施工 Agent 回传格式”）

| 项 | 结果 |
| --- | --- |
| 目标分支与基线 SHA | 分支 `review/mcp-first-use-0103`（worktree `weflow-first-use`）；基线 `0ab49a08dbc70689b178cdf7340fbe27bcdb0f57`（`origin/master`，已 `git fetch` 核对） |
| 提交 SHA 与回传补丁 | ① `10bab3f` `fix(mcp): use installed CLI and match built-in tool names`（5 文件，+49/−38）② `4419695` `docs(mcp): verify the first call and document five clients`（17 文件：02 补丁 14 文件 + 本交付记录、D-305、PROJECT_STATE；交付记录已并入本笔，不单列文档提交）；补丁合计 16 文件 +380/−61，与包内 `results/build.json` 一致；两补丁后的源码树为 `3a9ba74cd568e6b826de353908b214783b4e0af2`（与包内期望一致；含交付记录后的最终提交为 `4419695`）。两份独立 diff：`git show 10bab3f` / `git show 4419695`；已快进合入 `master` 并推送 `0ab49a0..4419695`，CI run `53327302031` 9/9 全绿（含新增 `node examples/verify-mcp.mjs` 步骤），见 §8 |
| 系统、Node、Python、npm、安装方式 | Windows 11 x64；Node v24.24.0；npm 11.6.2；Python 3.11.9（`sqlcipher3` 可用）；`npm ci --ignore-scripts`（350 包）→ `npm run build`（tsc）；测试使用隔离 `HOME`/`TEMP` 与合成输入 |
| 生成器纯 JSON 和文件写入结果 | `node cli.cjs mcp-config --json-result` → `{"mcpServers":{"weflow":{"command":"weflow-cli","args":["mcp"]}}}`（仅 JSON）。`--source --json-result` → `npx tsx mcp-server/index.ts` + `cwd: "${workspaceFolder}"`（源码模式保留）。`-o <tmp>/mcp.json --dry-run --json-result` → `{"success":true,"dryRun":true,"action":"mcp-config.write","overwrite":false}` 且不写文件；`--yes --json-result` → `{"success":true,"action":"mcp-config.write","changed":true,"overwrite":false}`，写入内容即上述配置；人工清单 47 行、无重复 |
| 工具名集合、重复数、文本与结构化验证结果 | 内置清单 47 行 = 实时 `tools/list` 47 个唯一名字（`duplicates: []`）；仅 `wechat.get_daily`、`wechat.get_topic` 两项有 `outputSchema`；`examples/verify-mcp.mjs`（源码树与解包安装各跑一次）均通过：`protocol=2025-06-18, tools=47, textGapWarning=true, unreadPreviewOnly=true, structuredChecked=true, hasSourceGap=true, unreadReturned=1, topicFileUnchanged=true`，与包内 `results/source.json`/`results/candidate.json` 口径一致 |
| Node / Python 通过、失败、跳过与未测试范围 | 见 §3：分发 46/46、文档/策略 26/26；全量 Node 1964 项 1952 pass / 1 既有 Windows `daemon-ipc` EPERM / 11 skip；全量 Python 2236 tests OK（skipped=5）；未测试 POSIX `--via-path`、真实客户端、纯净机全安装、远端发布、GitHub 新 CI 步骤（未推送故无远端记录） |
| 安装与第一步需要帮助的地方 | 空 prefix 安装后 `checks/check-entry.py`（Windows 直接模式 `node cli.cjs`）一次通过，无需额外帮助；`--via-path` 在 Windows 被脚本显式判定为仅 POSIX，未在 POSIX 复跑；`npm install` 在隔离 prefix 约 56 秒（437 包，含缓存）；`check-entry.py --catalog` 在 GBK 控制台直接重定向会得到非 UTF-8 字节，设 `PYTHONIOENCODING=utf-8` 后正常解析（脚本本身 rc=0，不是失败） |
| 是否涉及旧线、版本兼容与回滚选择 | 仅主线；未执行 1.40.2 回补线（包内备用方案只取 01）。版本字段沿用 1.40.2，不能据此发布；版本建议交负责人（纯修复可评估 1.40.3；主线 Node 下限/旧 Python 退出是否按 1.41.0 需单独审议）。回滚见 §5 |
| 需要负责人决定的事项 | 见 §6 |

## 1. 预检与补丁

- 包完整性：`SHA256SUMS` **29/29** 通过（zip 内文件名为 GBK 编码，按 GBK 解码后解压到 `_tools/tmp/weflow-growth-20270103/`；包原件未改）。
- 基线核对：`master = origin/master = 0ab49a08…`，工作区只有用户既有 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）；新 worktree 从 `origin/master` 建立，独立干净。
- 补丁预检：包内 `checks/verify-patches.py --current` 在本机 Windows 中文路径下因 `GIT_ALTERNATE_OBJECT_DIRECTORIES` 编码报错（`unable to normalize alternate object path: …/ZhaoWen_GitHub缁存姢/…`），未能直接跑通；改用**等价临时索引校验**（在 worktree 内 `GIT_INDEX_FILE=<临时索引> git read-tree HEAD` → 依次 `git apply --cached --whitespace=error` 01、02 → `git write-tree`）：得到 `3a9ba74cd568e6b826de353908b214783b4e0af2`，与包内期望/`results/build.json` 一致。两补丁随后 `git apply --check` 与 `--index` 均干净应用，**无冲突、无需移植**。
- 上游是否已修：基线即包内目标基线，`mcp-config` 仍生成 `npx -y weflow-mcp`、人工工具行与派生清单重叠 6 行；未发现上游已修，按包应用两份补丁。

## 2. 两份独立变更

### ① `10bab3f` `fix(mcp): use installed CLI and match built-in tool names`（5 文件，+49/−38）

- `bin/commands/mcp.ts`：`mcp-config` 默认项由 `npx -y weflow-mcp` 改为 `weflow-cli mcp`（不再让 npx 按同名 npm 包解析；缺 PATH 时由客户端明确失败）；`--source` 保持 `npx tsx mcp-server/index.ts` + `cwd: ${workspaceFolder}`；`--json-result` 文案改为“仅输出配置 JSON，写入模式仅返回操作结果”；写文件模式仍先 `--dry-run` 预览、`--yes` 确认（整体覆盖目标文件、不合并），成功/失败文案提示合并条目并保留已有服务器；人工工具清单移除与 `MCP_TOOL_DEFS` 重叠的 6 行（`get_stats` 原本已特判），展示 47 行 = 实时 47 个唯一工具。
- `docs/MCP.md`、`docs/llms.txt`：配置示例与迁移说明同步（旧版生成器若输出 `npx weflow-mcp`，只替换 `weflow` 条目的启动命令与参数；GUI 找不到 PATH 时用绝对 Node + 已安装 `cli.cjs` + `mcp`）。
- `test/config-cli.test.ts`（+4）、`test/distribution-manifest.test.ts`（+20）：默认项、`--source`、`--json-result`、写入行为、人工清单唯一性/集合对照。
- 本提交独立验证：`npm run build` 通过；`distribution-manifest`/`config-cli`/`json-error-surface` **46/46**；`mcp-config` 默认/`--source`/`--dry-run`/`--yes` 四种输出符合（见 §0）；人类可读清单 47 行、无重复。

### ② `4419695` `docs(mcp): verify the first call and document five clients`（17 文件：02 补丁 14 文件 + 交付记录 3 文档）

- 双语 `README.md` / `README.en.md`：首屏改为“让 AI 整理微信，结果有据可查。”/“Organize WeChat with AI. Check the results yourself.”，先给短配置与安装/检查入口，保留原工具箱能力面；接入命令改为 `weflow-cli mcp-config --json-result`。
- 新增 `docs/MCP-CLIENTS.md`（五款客户端：Claude Code、Claude Desktop、Codex、Cursor、VS Code；迁移只替换 `weflow` 启动项、保留其他服务器与 env；PATH 缺失时绝对 Node + `cli.cjs`；旧配置不自动迁移）与 `docs/MCP-VERIFY.md`（合成数据两步验证：`wechat.get_daily` 缺口提示、`wechat.get_topic` 仅未读且不消费；`--text-only` 仅用于 1.40.2 旧线）。
- 新增 `examples/verify-mcp.mjs`（纯合成、独立 HOME、stdio 实际握手 2025-06-18：`tools/list` 47 唯一、日报文本“来源缺口”、专题只返回未读条目、结构化 `status/hasSourceGap/returned=1`、专题文件读前读后一致；不读写真实配置/微信）。
- `.github/workflows/ci.yml` `node` job 在 README 检查后新增一步 `node examples/verify-mcp.mjs`；`.gitignore` 放行两份新文档；`docs/AGENT.md`、`docs/COMMANDS.md`、`docs/MCP.md`、`docs/llms.txt` 同步；`package.json`、`server.json` 描述更新（未改版本/标识）；`test/distribution-manifest.test.ts`（+21）校验新文档/脚本/CI 步骤进包与一致性。
- 本提交独立验证：`node examples/verify-mcp.mjs` 通过；`python scripts/check_readme_commands.py --self-test` **17/17** 正对照、命令面 440 条 + 脚本 15 条 + capabilities 48 种写法 **0 处不符**；`distribution-manifest`/`readme-counts`/`python-support-policy`/`node-support-policy` **26/26**。

## 3. 构建、打包与验证

- 构建：`npm run build`（tsc）在 01 后、02 后均通过。
- **打包检查**（临时目录，`--ignore-scripts` 仅用于隔离验证）：`npm pack --ignore-scripts` → `weflow-cli-1.40.2.tgz`，**668 个文件**（与包内 `entryCount: 668` 一致），**6,738,838 字节**（包内记录 6,738,805 字节，差 33 字节为归档元数据/时间差异；unpacked 均为 12.3 MB）；空 prefix `npm install --ignore-scripts --no-audit --no-fund` → 437 包、56 秒，安装包内含 `docs/MCP-CLIENTS.md`、`docs/MCP-VERIFY.md`、`examples/verify-mcp.mjs`。
- `checks/check-entry.py <PKG>`（Windows 直接模式，`node cli.cjs`；`--catalog` 用 `PYTHONIOENCODING=utf-8` 另存 `verified.json`）：**rc=0**，`versionField=1.40.2, kind=candidate, launch="node cli.cjs", generatedCommandMatches=true, listedRows=47, duplicates=[], outputSchemas=["wechat.get_daily","wechat.get_topic"], protocol=2025-06-18, tools=47, textGapWarning=true, unreadPreviewOnly=true, structuredChecked=true, hasSourceGap=true, unreadReturned=1, topicFileUnchanged=true`；`catalog` 47 项、47 个唯一名。解包安装内 `node node_modules/weflow-cli/examples/verify-mcp.mjs` 同样通过。
- `--via-path`（POSIX npm bin 符号链接）**未验证**：脚本显式只支持 POSIX；本机 Windows 不适用。
- 全量门禁（最终提交）：
  - `npm run test:full` 的 **Node 阶段**：`tests 1964 / pass 1952 / fail 1 / skipped 11`（155 秒）。唯一失败为**既有** `test/daemon-ipc.test.ts:300` 清理临时目录 `weflow-daemon-old-*` 的 Windows `EPERM`（前几批同机全量同样出现，本批未改该测试/daemon IPC）；脚本因它未续跑 Python（`node 返回 1，后续步骤未执行`）。
  - **全量 Python**（单独运行，同环境）：**Ran 2236 tests — OK（skipped=5）**，112 秒，退出 0。
  - 与包内 Linux 结果差异说明：包内 `npm run test:full` 为 Node 1964（1962 pass / 2 skip / 0 fail）、Python 2212（2209 pass / 3 skip）；本机 Node 总数一致，多出的 1 fail 是上述既有 Windows EPERM，跳过数不同源于平台条件跳过；Python 总数/跳过数不同为平台条件测试差异（Windows 本机 2236 / skip 5）。
- 未测试/未验证：真实桌面客户端（Windows 图形宿主、macOS/Linux 图形宿主）与 CLI 宿主实际接入；纯净机从零全安装计时；会话过滤完整矩阵逐入口记录；POSIX `--via-path`；远端发布与真实发布包重跑。GitHub Actions 新增的 `node examples/verify-mcp.mjs` 步骤已随推送在 run `53327302031` 的 `node` job **成功运行**（见 §8；基线 run `53282323797` 的 9/9 是补丁前记录；本地成绩与 GitHub CI 分开陈述）。

## 4. 结果边界（不夸大）

- `version` 字段已发布包与本地候选包同为 `1.40.2`，依据提交/安装来源/校验摘要区分；本包未发布，不能宣称候选能力已上线。
- `examples/verify-mcp.mjs` 只验证合成样本与两项语义（日报缺口文本、未读预览不消费、结构化字段），不代表所有工具/所有宿主；工具注解表达意图，宿主端仍可能上传内容。
- npm 下载、Star/Fork、试用人数等运营数据需负责人从真实面板/官方端点采集，本记录不填造；试用表与周复盘表保持空白，等待真实 5 人试用（`05-试用与复盘.md`），未联系第三方、未发帖、未改外部目录。
- #31 保持开启，本批未在 GitHub 回复/关闭；未接真实微信、未生成/修改用户客户端配置。

## 5. 回滚与兼容

- 回退（已推送后按仓库规则用新的回退提交再推送，不改写公开历史）：先 `git revert 4419695`（文档/首页/CI/验证脚本/交付记录），再 `git revert 10bab3f`（默认入口/清单）；02 依赖 01，不要只回退 01 保留 02。回退后内容回到 `0ab49a0`；无数据迁移。
- 用户端已按旧配置接入的，仅需把 `weflow` 条目的 `command/args` 改为 `weflow-cli` / `["mcp"]`（或 GUI 的绝对 Node + `cli.cjs` + `mcp`），保留其他服务器与 env；**不建议**恢复可能按同名 npm 包解析的 `npx -y weflow-mcp`。生成器写文件是整体覆盖、不合并，先 `--dry-run` 并备份。
- `mcp-config` 默认项变化属于兼容性变更（已记 D-305）；`--source` 与旧别名 `weflow-mcp`（安装后的 bin 别名）仍可用；未改权限模型、工具列表、MCP 工具名或参数。

## 6. 需要负责人决定 / 仍待验收

1. **版本与发布线**：是否把本批作为纯修复评估 `1.40.3`，或随主线 Node 下限/旧 Python 退出走 `1.41.0`（需单独审议）；是否仅回补 01 到已发布的 1.40.2 旧线（本批按“禁止两种发布方案同时执行”只做了主线）。
2. **推送/合并**：已按负责人 2027-01-03 授权把两笔提交快进合入 `master` 并推送（`0ab49a0..4419695`）；新 CI 步骤已在 run `53327302031` 的 `node` job 成功运行。**发布/打标签/外部目录/回 #31 仍需负责人另行授权**（尚未执行）。
3. **实机验收**：Windows 桌面 + macOS/Linux 图形宿主（首次重启见服务、工具列表、PATH 缺失恢复路径）；一款 CLI 宿主；纯净机全安装计时。
4. **会话过滤完整矩阵**（合成 A/B；off/白名单/黑名单 × 会话列表/搜索/消息/增量/导出，逐入口记录）与远端发布后核对清单（tag/CI/主包/平台包/Registry/真实发布包重跑）。
5. **运营与试用**：5 名自愿试用与周复盘、Traffic/npm 窗口记录、#31 是否跟进回复、是否按定位更新外部目录（均需负责人执行/授权，本批未做）。

## 7. 提交

- 分支 `review/mcp-first-use-0103` 共 **2 笔**（已按负责人授权快进合入 `master` 并推送 `0ab49a0..4419695`）：
  1. `10bab3f` `fix(mcp): use installed CLI and match built-in tool names`（01：5 文件，+49/−38）
  2. `4419695` `docs(mcp): verify the first call and document five clients`（02 的 14 文件 + 本报告、`docs/DECISIONS.md`（D-305）、`docs/PROJECT_STATE.md`，共 17 文件）
- 本报告、D-305、PROJECT_STATE 已并入第 2 笔；主工作树 `weflow-cli` 仍保留两个用户 WIP 未动（哈希未变）。推送与 CI 结果见 §8。

## 8. 推送与 CI 回填

- 2027-01-03 00:49（Asia/Shanghai）按负责人授权把分支快进合入 `master` 并推送 `0ab49a0..4419695`（两笔：`10bab3f`、`4419695`）；主工作树用户既有 WIP 哈希未变。
- GitHub Actions run **`53327302031`**（head `4419695`）**9/9 jobs 全绿**：`node`（含新增步骤 `MCP stdio · list tools and verify synthetic digest and unread preview` → `node examples/verify-mcp.mjs` **success**，随后 `npm test` 全量成功）、`node26-preview`、`windows`、`python`、`python311-legacy`、`python313-preview`、`release-consistency`、`linux-write-path`、`macos`。这是新增 CI 步骤第一次在 GitHub 运行并成功；本地全量/打包结果（§3）仍与 GitHub CI 分开陈述。
- 本次回填提交仅文档改动（本报告、D-305、PROJECT_STATE 的推送/CI 事实回填）；未打标签、未改版本、未发布、未改 npm/Registry/外部目录、未联系第三方。
