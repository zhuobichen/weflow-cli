# 2027-12 WF27-28 年度发布演练

> 执行日：2027-01-01（Asia/Shanghai，提前执行 12 月维护项）。任务：**年度发布演练**；backlog 口径：**核对三处版本与实际安装，保留回滚**；验收：**达到版本验收条件再建议负责人发布**。对应决策 [D-299](../DECISIONS.md#d-299)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 约束：**不 push、不打 tag、不 npm publish、不创建 GitHub Release、不写 MCP Registry**；不改仓库版本号/CHANGELOG/发布配置；候选版本号只在临时副本中使用；保留用户 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）。演练产物都在工作区 `_tools/tmp/wf28-*`（不进仓库）。12 月负责人项（WF27-27 验收年报素材、WF27-29 跨年传播、WF27-30 年度复盘）未代做；发布决定属于负责人。

## 0. 结论

| 项目 | 结果 |
| --- | --- |
| 三处公开版本（2027-01-01 核对） | ✅ 一致：npm 主包 `latest=1.40.2`、平台包 `latest=1.40.2`；GitHub Release Latest `v1.40.2`（tag commit `ac90220` = `origin/master`）；MCP Registry 最新 `isLatest=true` 为 `1.40.2`（共 5 个 active 版本：1.38.0/1.38.1/1.39.0/1.40.1/1.40.2） |
| 本地版本位 | ✅ 五处全部 `1.40.2`（package.json / package-lock 顶层与 root / server.json 两处 / 平台包 package.json），主包 optionalDependencies 平台版本与 lock root 同一字段也为 `1.40.2`；但本地 `HEAD=055e49f` 为 `v1.40.2-34-g055e49f`，**领先 origin/master 34 个提交**，不能拿 1.40.2 再发 |
| 候选构建/打包（临时副本，版本号仅演练用 `1.41.0-rc.1`） | ✅ 从 `git archive HEAD` 取已提交树（不含 WIP），1146 文件、118 个表情图齐全，npm ci + build 通过；8 项版本位与身份字段一致；分发/打包/发布/平台包/agent 版本守卫 **27/27** 通过；主包 tarball **636 文件 / 6,499,620 B**（unpacked 11,639,177，sha256 `fd0b4260…905c`），平台包 **10 文件 / 4,485,258 B**（unpacked 14,271,206，sha256 `e93cd525…48c8`）；敏感文件名命中 0 |
| 实际安装 | ✅ 空 prefix 安装主包 tarball（`--prefix`，109s / 432 packages，rc=0）：`--version`=1.41.0-rc.1；`--help` 含「维护与进阶」；`capabilities` version=1.41.0-rc.1 / agentVersion=1.6.0；`check --json` success=true、依赖全部就绪；已安装 MCP 入口 legacy 47 工具、`wechat.list_topics` 可调；已安装包离线生成合成年报 105.8 KB（`privacy_default:true`、无外链）。候选平台包单独装 1s，10 文件（含 7 个 DLL），主包可解析到 wcdb_api.dll（1,344,512 B） |
| 回滚 | ✅ 同 prefix 装回已发布 `weflow-cli@1.40.2`（61s）：`--version`=1.40.2、`capabilities` version=1.40.2 / agentVersion=1.4.0、`check --json` success=true；主包解析到**嵌套的 1.40.2 平台包**且 DLL 存在；可再装回候选（61s → 1.41.0-rc.1/1.6.0）并再次回滚（60s → 1.40.2）。发现并记录一个残留：单独装过的顶层候选平台包（1.41.0-rc.1）不会随主包回滚自动消失，清理后主包仍正常 |
| 发布建议 | 🟡 **技术产物达到演练验收，但当前不建议直接 push tag/发布**：版本号与 CHANGELOG 未定稿、`NPM_TOKEN` secret 为空且可信发布未迁移、本地 34 提交未 push、负责人项 WF27-27/WF27-23 等未完成（详见 §7 发布前门槛） |
| 流水线加固 | ✅ `release.yml` 版本一致性检查补上主包 `optionalDependencies` 平台版本与 lock root 同一字段（`mainOpt`/`lockRootOpt`）；新增 `release-workflow` 守卫测试；`docs/RELEASING.md` 写入年度演练、回滚与发布门槛（含 MCP Registry 必须按 `isLatest` 取最新） |

## 1. 三处公开版本（2027-01-01 核对）

| 渠道 | 查询方式 | 结果 |
| --- | --- | --- |
| npm 主包 | `GET https://registry.npmjs.org/-/package/weflow-cli/dist-tags`；`GET .../weflow-cli/1.40.2` | `latest=1.40.2`；版本对象 `1.40.2` 可读 |
| npm 平台包 | `GET https://registry.npmjs.org/-/package/weflow-cli-wcdb-win32-x64/dist-tags`；`GET .../weflow-cli-wcdb-win32-x64/1.40.2` | `latest=1.40.2`；版本对象 `1.40.2` 可读 |
| GitHub Release | `gh release list --limit 3`；`git show -s --format='%h %ci %s' v1.40.2^{commit}` | Latest `v1.40.2`（2026-12-31T09:31:09Z），前一条 `v1.40.1`；`v1.40.2` 指向 commit `ac90220`（与 `origin/master` 相同） |
| Official MCP Registry | `GET https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.zhuobichen/weflow-cli` | 返回 5 条 active 版本：`1.38.0`、`1.38.1`、`1.39.0`、`1.40.1`、`1.40.2`。**仅 `1.40.2` 的 `_meta["io.modelcontextprotocol.registry/official"].isLatest === true`**（published/statusChanged 2026-12-31T09:31:27Z）。注意列表首条是 `1.38.0`，不能按第一条判最新；`/servers/<name>/versions` 端点返回 404（当前 API 不支持） |

> 三处版本只说明公开渠道的版本号一致，不等于包含本地主线：本地 `HEAD` 在已发布 `ac90220` 之后另有 34 个提交（`v1.40.2-34-g055e49f`）。

## 2. 本地版本位与一致性

- 已提交树（`HEAD=055e49f`）的五处版本位均为 `1.40.2`：`package.json`、`package-lock.json`（顶层 `version` 与 `packages[""].version`）、`server.json`（`version` 与 `packages[0].version`）、`packages/wcdb-win32-x64/package.json`。主包 `optionalDependencies["weflow-cli-wcdb-win32-x64"]` 与 `package-lock.json` 的 `packages[""].optionalDependencies["weflow-cli-wcdb-win32-x64"]` 也均为 `1.40.2`；`mcpName === server.json.name === io.github.zhuobichen/weflow-cli`，server package identifier=`weflow-cli`。
- `CHANGELOG.md` 顶部仍是 `## 1.40.2`，没有下一个版本的条目；`WECHAT_VERIFIED` 仍为 `4.2.1.11`（2026-12-03）。
- **本地领先发布 34 个提交**：`git rev-list --count origin/master..HEAD = 34`（`v1.40.2` 的 commit=`ac90220`=`origin/master`）。因此本地 `055e49f` 不能按 `1.40.2` 发布；下一个版本的版本号/CHANGELOG 由负责人定稿（建议 `1.41.0`，见 §7）。

## 3. 候选构建与打包（只在临时副本；仓库版本未动）

- 候选来源：`git archive HEAD` 的 **Python `tarfile`** 解包到 `_tools/tmp/wf28-cand`（不用 MSYS `tar.exe`：它把部分中文文件名解成空路径，导致资源缺失；Python 解出 1146 文件，`resources/wechat-emoji/*.png` 118 个齐全，含 `打脸.png`）。候选不含用户 WIP 文件内容（未提交改动不入包；构建基于已提交树）。
- 候选副本内 `npm ci` + `npm run build` 均 rc=0；仅在候选副本把版本位改为演练候选号 **`1.41.0-rc.1`**（**不是版本建议**）：
  - 一致性：`pkg` / `lock` / `lockRoot` / `server` / `serverPkg` / `mainOpt` / `lockRootOpt` / `wcdb` 八项均为 `1.41.0-rc.1`；身份三项一致。
  - 分发/打包/发布守卫（候选副本，`node --import tsx --test test/distribution-manifest.test.ts test/pack-contents.test.ts test/release-workflow.test.ts test/wcdb-package.test.ts test/agent-version.test.ts`）：**27/27 通过**。（候选归档初始无 `.git`，`pack-contents` 的 `git ls-files` 报错；在候选目录 `git init && git add -A` 后复跑通过——这是演练环境问题，不是候选缺陷。）
- `npm pack` 结果：

| 包 | 文件数 | 压缩体积 | 解包体积 | sha256 | 检查 |
| --- | --- | --- | --- | --- | --- |
| `weflow-cli-1.41.0-rc.1.tgz` | 636 | 6,499,620 B | 11,639,177 B | `fd0b4260be7a5626657c80e042ffe054b5dd3209b7dc7a22211d24fe3724905c` | 敏感文件名（output/models/node_modules/.env/.db/.dat/secret/credential/.pem/.key）命中 **0**；118 个表情 PNG；`examples/downstream/` 10 个文件（含 `consume_export.py/.mjs` 与两份样本）；`docs/ops/` 15 个文件（含 D-296/D-297/D-298 证据）；`CHANGELOG.md`/`server.json`/`skills/weflow-cli/SKILL.md` 均在包内 |
| `weflow-cli-wcdb-win32-x64-1.41.0-rc.1.tgz` | 10 | 4,485,258 B | 14,271,206 B | `e93cd525698ffbabbc36f0d4f95d6da2b6cec3fc24a9e8760203434db8c948c8` | LICENSE/README/package.json + 7 个 DLL（含 `WCDB.dll`、`wcdb_api.dll`） |

## 4. 空 prefix 实际安装与运行验证（Windows 11 x64，Node v24.24.0，Python 3.11.9）

- 新 prefix `_tools/tmp/wf28-prefix`：`npm install -g --prefix <P> <main.tgz> --registry=https://registry.npmjs.org --prefer-online` → rc=0，**109s / 432 packages**。候选版本未在 npm 上，optional 平台包不会被拉取（属预期；单独装平台 tarball 验证见下）。
- 已安装 CLI（`<P>/node_modules/weflow-cli/cli.cjs`，隔离 HOME/TEMP、`WEFLOW_DAEMON=0`）：
  - `--version` → `1.41.0-rc.1`
  - `--help` → rc=0，含「维护与进阶（低频 / 内部评测 / 探针 / 迁移…）」分组与 `annual-report` 等入口
  - `capabilities --json` → rc=0；`version=1.41.0-rc.1`、`agentVersion=1.6.0`，`safety` 等字段存在
  - `check --json` → rc=0；`success=true`，`runtime.node=24.24.0`、`runtime.python=Python 3.11.9`，required 依赖 `sqlcipher3/html2text/zstandard/cryptography` 全 true，`readiness.schema=weflow-check-readiness/v1`
  - **离线体验**：已安装包内 `scripts/data/annual_report_sample.json` 生成 rich 年报（`--stats-json … --template rich --skip-ai --hide-names --yes --output`）→ rc=0，输出 115,239 B（显示 105.8 KB），HTML 含 `weflow-report-data` 两处、`"privacy_default": true`，无 `http(s)://` 外链。
  - **MCP 入口**：用 `@modelcontextprotocol/client` 连已安装 `mcp-entry.mjs`（stdio，隔离输出根）→ legacy 协议、**47 工具**、首项 `wechat.search_articles`；`wechat.list_topics` 存在（readOnlyHint=true）且只读调用成功。
  - **平台包**：单独 `npm install -g --prefix <P> <platform.tgz>` → rc=0（1s），装出 10 文件（7 DLL）。用 `createRequire(<P>/node_modules/weflow-cli/dist/src/core/wcdbBinding.js).resolve('weflow-cli-wcdb-win32-x64/package.json')` 解析到平台包，`resources/wcdb/win32/x64/wcdb_api.dll` 存在（1,344,512 B）。

## 5. 回滚与恢复演练

同一 prefix 依次执行（每次隔离 npm 缓存/配置；只动演练 prefix）：

| 步骤 | 命令要点 | 耗时 / 结果 | 验证 |
| --- | --- | --- | --- |
| 1. 回滚到已发布 | `npm install -g --prefix <P> weflow-cli@1.40.2 --registry=https://registry.npmjs.org --prefer-online` | rc=0 / 61s（added 57, removed 5, changed 427） | `--version`=**1.40.2**；`capabilities` version=1.40.2、agentVersion=**1.4.0**；`check --json` success=true；主包解析到 **`<P>/node_modules/weflow-cli/node_modules/weflow-cli-wcdb-win32-x64/package.json`（1.40.2）**，DLL 存在 |
| 2. 平台包残留检查 | 顶层 `<P>/node_modules/weflow-cli-wcdb-win32-x64` | 仍是 **1.41.0-rc.1** | 这是步骤 4 单独 `npm i -g` 平台候选 tarball 留下的**顶层**包；主包实际解析自己嵌套的 1.40.2，不受影响。清理：`npm uninstall -g --prefix <P> weflow-cli-wcdb-win32-x64` → rc=0，顶层缺失、嵌套 1.40.2 保留；之后主包仍 `1.40.2` / agentVersion 1.4.0 / 解析到嵌套 1.40.2 |
| 3. 再装回候选 | `npm install -g --prefix <P> <main.tgz> --prefer-online` | rc=0 / 61s | `--version`=1.41.0-rc.1；`capabilities` version=1.41.0-rc.1、agentVersion=1.6.0 |
| 4. 再次回滚 | 同步骤 1 | rc=0 / 60s | `--version`=1.40.2（候选 tarball 保留在 `_tools/tmp/wf28-release/`，可重复装回） |

**恢复结论**：回滚只需重装上一版 npm 包（`npm i -g weflow-cli@1.40.2`），已发布版可正常运行；候选 tarball 保留即可再升级。若曾单独安装平台候选包，需清理/还原顶层平台包（或安装与主包同版本），避免顶层版本与主包嵌套版本不一致造成排查误判。本地数据/导出未被演练触碰（只用隔离 HOME/TEMP 与合成样例；导出原子写保护见 D-293）。

## 6. 流水线/文档改动（本轮落代码与守卫）

- `.github/workflows/release.yml`：版本一致性检查的 `got` 新增 `mainOpt`（主包 `optionalDependencies["weflow-cli-wcdb-win32-x64"]`）与 `lockRootOpt`（`package-lock.json` 的 `packages[""].optionalDependencies["weflow-cli-wcdb-win32-x64"]`）；八项任一不等于 tag 版本即失败。
- `test/release-workflow.test.ts`：新增守卫测试，钉住 release.yml 一致性段的 8 个字段与 `Object.values(got).some(v => v !== want)`，并断言 `docs/RELEASING.md` 写明年度演练、`isLatest`、平台包残留清理与发布身份门槛。该文件现 **12 项**。
- `docs/RELEASING.md`：新增「年度发布演练（2027-12，WF27-28）」：三处公开版本查法（MCP Registry 必须按 `isLatest` 取最新）、本地版本位、候选演练步骤、回滚与平台包残留清理、发布前门槛。
- 仓库包版本/锁/server.json/CHANGELOG **未改**（仍 1.40.2）；未新增 tag、未 push、未 publish。

## 7. 发布就绪评估（供负责人决定）

| 条件 | 状态 | 说明 |
| --- | --- | --- |
| 三处公开版本一致 | ✅ | 1.40.2 / v1.40.2 / MCP Registry isLatest 1.40.2 |
| 本地版本位一致 + 发布一致性检查 | ✅（已加固） | 8 项版本位/身份检查；release.yml 已含 mainOpt/lockRootOpt |
| 候选产物构建/打包/清洁安装/MCP/离线体验/回滚 | ✅ | 临时副本 `1.41.0-rc.1` 演练全部通过（§3–§5） |
| 下一版本号与 CHANGELOG | ⬜ 未定稿（负责人） | 本地 34 提交包含新能力（MCP SDK v2/结构化结果/HTTP 双代等）与 Python 3.10 退出；建议 minor `1.41.0`，Python 3.10 不再支持须在 release notes 明示（是否按 major 由负责人定）；`CHANGELOG.md` 需新增 `## 1.41.0` 与 `验证过的微信` 行（`WECHAT_VERIFIED` 仍 4.2.1.11，本轮未验证新微信版本） |
| npm 发布身份 | ❌ 未就绪 | `gh secret list` 为空 → `secrets.NPM_TOKEN` 未配置，release job 会报「NPM_TOKEN secret is required to publish」；或迁移 npm Trusted Publishing（OIDC：Node ≥22.14 + npm ≥11.5.1、`id-token: write`、npmjs Trusted Publisher、去 `NODE_AUTH_TOKEN`，见 D-293 / [2027-16](2027-16-recovery-and-release-identity.md)）；当前 release job Node 22.13 无 `id-token: write`，仅 mcp-registry job 有 OIDC；Node 22 退出待 WF27-11 |
| 本地提交推送 | ✅（2027-01-01 后续） | 演练时 34 提交未 push；随后按负责人指示将 36 提交 squash 为 `3d53586` 并推送 `master`（未打 tag/未发版）；push 后 CI run 53006697231 **10/10 jobs 全绿** |
| 负责人验收项 | ⬜ 未完成 | WF27-27（年报素材/手机/海报人工检查）、WF27-23（三平台真机复查）、WF27-25 等负责人任务未代做；发布前应确认这些对外材料/三平台结论与候选一致 |
| MCP Registry 发布 | ✅ 机制就绪（OIDC job） | `mcp-registry` job 在 npm 版本可见后用 OIDC 发布；本次未触发；注意 Registry 版本以 `isLatest` 为准 |
| 回滚路径 | ✅ 已演练 | 重装上一版 npm 包；候选 tarball 保留；平台包残留清理步骤见 §5 / RELEASING |

**建议**：本轮演练达到「版本验收」的技术条件（版本位一致、候选包干净、实际安装与离线体验可用、回滚可逆、守卫通过）；但**不建议现在直接推 tag 发布**——需负责人先完成版本号/CHANGELOG 定稿、配置 `NPM_TOKEN` 或迁移 Trusted Publishing、决定 push/squash 本地 34 提交，并确认 WF27-27/WF27-23 等负责人项。建议候选号为 **`1.41.0`**（演练用的 `1.41.0-rc.1` 仅为临时号，不代表版本决定）。

> **后续状态（2027-01-01）**：经负责人明确指示，D-283–D-299 的 36 个本地提交（`ac90220..feb48f1`）已 squash 为单个提交 `3d53586` 并推送到 `master`；**未打 tag、未发版**，发布仍 `1.40.2`。push 后 CI run `53006697231`（head `3d53586`，5m18s）**10/10 jobs 全绿**（node/node24/node26-preview/windows/python/python311-legacy/python313-preview/release-consistency/linux-write-path/macos）；Release workflow 未触发。本文件其余内容保留演练当时快照（演练时未 push；`v1.40.2-34-g055e49f` 为当时 HEAD）。

## 8. 未验证 / 边界

- 演练当时未执行真正的 `git push`、`git tag`、`npm publish`、`gh release create`、MCP Registry 发布，也未触发 GitHub Actions；后续（2027-01-01）按负责人指示 squash 推送 `master`（`3d53586`，未打 tag/未发版），push 触发 CI run `53006697231` 10/10 jobs 全绿，**Release workflow 未触发**（仍只在 tag push / workflow_dispatch publish=true 时运行）；`release.yml` 本身未在 GitHub 托管 runner 实跑，只经本地守卫测试与同字段演练脚本验证。
- 候选号 `1.41.0-rc.1` 仅在临时副本；仓库内版本号/CHANGELOG/server.json 未改。候选构建来自 `git archive HEAD`（已提交 055e49f），不含用户 WIP；实际发布时以负责人 push 后的提交为准。
- 候选平台包未在 npm 上，主包安装时 optional 平台包不会被拉取；平台 tarball 单独安装与主包解析已在本机验证，未验证 `npm publish` 顺序后的真实 registry 安装（机制已由 release.yml 先平台包后主包；此前 D-293 已做过 1.40.2 真实 registry 安装演练）。
- 仅 Windows 11 x64 + Node v24.24.0 + Python 3.11.9 演练；未在 macOS/Linux 做安装/回滚演练（D-293 的 Linux 安装/回滚见 2027-22 证据）；未使用真实微信数据（check 的 messageRead 探针未执行，离线年报用合成样例）。

## 9. 验证汇总

- 定向：`release-workflow.test.ts` **12/12**；候选副本分发/打包/发布/平台包/agent 版本守卫 **27/27**（见 §3）；文档/发布/分发/年报/下游守卫合集 **72/72**；`check_readme_commands.py` 0 处不符；`npm run build` 0 错误；`git diff --check` 通过。
- 全量 Node（Windows 11，Node v24.24.0）：**1926 项 = 1914 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**（较 WF27-26 的 1925 项 +1 项本文件守卫测试）。
- 全量 Python 3.11.9（Windows 11）：**2210 passed / 4 skipped / 0 failed**（138 subtests，145.41s）；本轮未改 Python 代码与 Python 测试，3.12/3.13 未重跑（上轮同为 2196 passed / 11 skipped，仅作参考，不当作本轮复验）。
