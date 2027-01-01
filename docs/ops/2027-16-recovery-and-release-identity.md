> **后续更新（2027-01-01，WF27-11）**：release job 已升到 Node 24（自带 npm 11.x），Node ≥22.14 + npm ≥11.5.1 的 OIDC 运行时前置已满足；剩余为负责人配置 npmjs Trusted Publisher 并调整 `release.yml` 的 `id-token: write`/去 `NODE_AUTH_TOKEN`（见 D-300 / [2027-11-node22-exit.md](./2027-11-node22-exit.md)）。本文件保留 2026-12-31 评估快照。

# 2027-06 WF27-16 恢复演练与发布身份评估

> 执行日：2026-12-31（提前执行 6 月维护项）。任务：**回读旧导出、验证失败写入、核验可信发布环境条件**；验收：**旧数据不损坏，未获授权不变更仓库和分发配置**；6 月计划口径：**合成结果能在仓库外重新读取；失败不覆盖上次成功文件；发布链路有不推送的演练记录**。对应决策 [D-293](../DECISIONS.md#d-293)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：合成数据（`test/fixtures/ask_boundary/make_ask_nt.py`，假 wxid / 假密钥 / 临时 HOME）+ 仓库外临时目录；未使用真实微信数据、真实密钥，未调用付费模型；**未改动** `.github/workflows/*`、`package.json`、`server.json`、`packages/*`、`npm` 配置或 Git 远端/tag；未执行 `git push` / `npm publish` / `gh release create` / workflow dispatch。

## 0. 结论

| 验收项 | 结果 |
| --- | --- |
| 合成结果能在仓库外重新读取 | ✅ 合成 4 条消息经 CLI 导出 `json(weflow-v1)` / `json(raw)` / `jsonl` / `csv` / `txt` / `md` / `html` 共 7 种产物，复制到**仓库外**临时目录后由纯标准库回读脚本全部读回（`test/export-readback-drill.test.ts`）；旧形态样本（raw JSON、无 `media` 字段 JSONL）同样可读；损坏样本明确报错 |
| 失败不覆盖上次成功文件 | ✅ 定位并修复：导出主文件此前直接覆盖写（JSON/TXT/CSV/HTML-basic/Excel）或单次 rename（JSONL）；现全部改为「同目录临时文件 → 原子换入、失败保留旧文件」；JSONL 检查点失败时主文件回滚。`test/export-atomic.test.ts` 3 项、`test/atomic-write.test.ts` 新增 2 项、`test/export_atomic_write_test.py` 5 项覆盖 |
| 发布链路有不推送的演练记录 | ✅ 见 §3：版本一致性 6 处、registry 元数据预检、打包 624 文件 / 6,450,682 B（sha256 `ec2d626d…`）、干净前缀安装 433 包 51s、安装后 `--version`/`--help`/`capabilities`/`check`/回读脚本 6 项检查全部通过；`origin/master` 仍 `ac90220`、tag 仍 `v1.40.2`（86 个） |
| 未获授权不变更仓库和分发配置 | ✅ 仅新增/修改本仓库源码、测试与文档；未触碰 CI/发布 workflow、包清单、npm 配置与远端；发布身份评估只给条件与差距（§4），不自行迁移 |

## 1. 失败写入保护（导出原子写）

### 1.1 原行为与风险

| 入口 | 原写入方式 | 失败后果 |
| --- | --- | --- |
| `export json`（raw / `weflow-message/v1`） | `writeFileSync(目标路径)` 直接覆盖 | 写入失败/写到一半会把上一次成功 JSON 截断或清空 |
| `export txt` / `csv` / `html`（TS 简版回退） | `writeFileSync(目标路径)` 直接覆盖 | 同上；HTML 简版此前未捕写失败，直接抛底层异常 |
| `export excel` | `workbook.xlsx.writeFile(目标路径)` 直接覆盖 | 失败留下坏 xlsx，旧文件丢失 |
| `export md` / `html`（Python 渲染） | `with open(path, 'w')` 直接覆盖（正文、空日期页、媒体报告） | 渲染/写出中断时旧 HTML/MD/媒体报告被截断 |
| `export jsonl` 主文件/检查点 | 写 `.tmp` 后单次 `renameSync`，无清理/回滚 | 改名失败时残留 `.tmp` 且抛错；增量时若主文件已更新而检查点写失败，留下"主文件已变、检查点旧 sha"的半更新组合 |

### 1.2 修复

- `src/utils/atomicWrite.ts`：
  - `writeFileAtomic(target, data, { fallbackOnBusy: false })`：先写同目录 `.tmp` 再换入；目标正忙重试 5 次后**抛错并清理 `.tmp`**，不再退回直接覆盖（默认 `fallbackOnBusy: true` 只保留给记忆/配置等"保住数据优先"的调用方，行为不变）。
  - 新增 `replaceFileAtomic(tmpPath, target)`：给已经写好临时文件的二进制产物（Excel）做重试换入；失败清理临时文件并抛错，旧目标不动。
- `src/services/exportService.ts`：JSON（raw/v1）、TXT、CSV、HTML-basic、Excel（写 `.tmp.xlsx` 后 `replaceFileAtomic`）、JSONL 主文件与检查点全部改用上述原子写；`exportHtmlBasic` 捕获写失败返回 `{success:false, error:'HTML 导出失败'}`（不抛底层异常）；JSONL 增量/续传在检查点写失败时**回滚主文件**（原本不存在则删除），保持「主文件 + 检查点」这对产物与上次成功状态一致。
- `scripts/export/export_chat_html.py`：新增 `_write_text_atomic` / `_write_json_atomic`（同目录 `mkstemp` → 写完 `os.replace`；失败删临时文件），用于 Markdown 正文、空日期 HTML、分页 HTML 与 `_media.json` 媒体报告。

### 1.3 回归证据

| 测试 | 覆盖 |
| --- | --- |
| `test/export-atomic.test.ts`（3 项） | 用「把 `<目标>.tmp` 占成目录」让本次写临时文件必然失败（跨平台）：`json` v1/raw、`txt`、`csv`、`html-basic` 返回失败且旧文件**逐字节不变**；`excel` 旧字节不变且成功后不留 `.tmp`；`jsonl` 主文件失败保留旧 `.jsonl`，**检查点写失败时主文件回滚**到上次成功内容 |
| `test/atomic-write.test.ts`（+2 项） | `writeFileAtomic(fallbackOnBusy:false)` 失败抛错且保留旧目标；`replaceFileAtomic` 成功换入并清理临时文件、临时文件缺失时抛错且不动目标 |
| `test/export_atomic_write_test.py`（5 项） | Python `_write_text_atomic` / `_write_json_atomic` 成功替换且无 `.tmp` 残留；模拟 `os.replace` 失败（`OSError`）时旧 HTML/MD/媒体报告保留、临时文件清理；`write_markdown` 失败不覆盖旧 `.md` |
| 既有导出测试（`export-service`、`export-jsonl`、`output-export-receipt` 等） | 29 项通过；`export_markdown_test` / `export_html_search_test` / `export_chat_media_test` 等 Python 导出测试 51 项通过（无回退） |

## 2. 导出回读（旧格式 + 当前格式）

### 2.1 新增 `scripts/export/readback.py`

- **只用标准库、不 import 仓库模块**（可单独复制到仓库外运行；测试以仓库外临时目录为 `cwd` 启动子进程验证）。
- 命令：`python scripts/export/readback.py <导出文件> [--json]`；退出码 0 = 可回读，1 = 失败（错误码 + 原因；JSONL 坏行带 `line`）。
- 支持与判据：

| 格式 | 判据 | `count` 口径 |
| --- | --- | --- |
| `.json` raw 数组（旧版） | 顶层数组、元素为对象、非空 | 精确条数；`schema: weflow-export/raw`；时间范围从 `createTime` 取（非数字不猜） |
| `.json` `weflow-message/v1`（当前 `--contract weflow-v1`） | `schema == weflow-message/v1` + `messages` 数组；带回 `coverage.requestedLimit/returned/mayHaveMore` 与可选 `meta.coverage/warnings/failure` 摘要 | 精确条数 |
| `.jsonl`（旧/新） | 逐行合法 JSON 对象、非空；空行忽略；坏行报行号 | 精确条数；`hasMedia` 看是否出现 `media/mediaKind/mediaName`（旧行没有也能读） |
| `.csv` | UTF-8（可带 BOM）、表头必须 `time,sender,type,content`、每行 ≥4 列 | 精确数据行数 |
| `.xlsx` | 合法 zip + `[Content_Types].xml` + `xl/worksheets/sheet1.xml`，数 `<row>` 减表头 | 精确条数（仅行数/结构，不校验单元格值） |
| `.txt` / `.md` / `.html` | 文本可解码、非空；HTML 需 `<html>`/`<!doctype html>` 与 `</html>` 收尾；md/html 给近似条数 | `count` 为 `null`（不把近似值冒称精确数）；`.txt` 给行数与 `[YYYY` 标记近似数 |

### 2.2 端到端恢复演练（`test/export-readback-drill.test.ts`）

合成 4 条消息（2 个分片、含逗号/引号）→ CLI `export` 7 种产物 → **复制主文件到仓库外另一个临时目录**（断言该目录不在仓库根下）→ 以复制目录为 `cwd` 用安装/仓库中的 `readback.py --json` 回读：

| 产物 | schema / 判据 | 回读结果 |
| --- | --- | --- |
| `json`（`--contract weflow-v1`） | `weflow-message/v1` | `ok=true`，4 条，`coverage.returned=4`、`mayHaveMore=false`，时间 1700000010..1700000040 |
| `json`（raw） | `weflow-export/raw` | `ok=true`，4 条，时间范围同上 |
| `jsonl` | `weflow-export-jsonl/v1` | `ok=true`，4 条，时间范围同上 |
| `csv` | `weflow-export/csv` | `ok=true`，4 行，`hasBom=true` |
| `txt` | `weflow-export/txt` | `ok=true`，`count=null`，`approxCount=4` |
| `md` | `weflow-export/md` | `ok=true`，`count=null`，`approxCount=4` |
| `html` | `weflow-export/html` | `ok=true`，结构完整、`title` 可读，`count=null` |
| 旧形态 raw JSON（模拟旧版本 2 条） | 顶层数组、无 envelope/coverage | `ok=true`，2 条，时间 1600000000..1600000060 |
| 旧形态 JSONL（无 `media` 字段 2 行） | 逐行对象 | `ok=true`，2 条，`hasMedia=false` |
| 损坏 JSON（截断的信封） | — | 退出码 1，`ok=false`，`code=INVALID_JSON`（不会"读成功"） |

`test/export_readback_test.py` 另覆盖 10 项（15 subtests）：旧 raw 数组、当前 v1 信封（含 coverage/meta/partial/failure 摘要）、旧/新 JSONL、CSV BOM + 引号内换行、xlsx 行数、txt/html/md 结构回读、人读输出、空文件/空数组/坏信封/未知 schema/坏行带行号/错表头/截断 HTML/坏 xlsx/缺文件/不支持扩展名等失败码。

## 3. 发布链路不推送演练记录

> 全程本地：**未 push、未打 tag、未 npm publish、未 gh release create、未触发 workflow**。演练对象是本地 `master`（含尚未发布的 D-286–D-293），包版本仍 `1.40.2`；打出的 tarball 是本地构建物，不代表 registry 上已发布的 1.40.2。下表是演练当时工作树的记录；其后仅修订本文档数字与提交号（文档变更，不改运行时/脚本/测试内容）。

| 步骤 | 命令（只读/本地） | 结果 |
| --- | --- | --- |
| 版本一致性（与 `release.yml` 同一段判据） | 读 `package.json` / `package-lock.json`（顶层+root）/ `server.json`（顶层+packages[0]）/ `packages/wcdb-win32-x64/package.json`，期望 `1.40.2` | ✅ 六处全为 `1.40.2` |
| Registry 元数据预检（与 `mcp-registry` 前置同一段） | `mcpName === server.name === io.github.zhuobichen/weflow-cli`；version/registryType/identifier 一致 | ✅ `registry metadata ok: io.github.zhuobichen/weflow-cli 1.40.2` |
| 构建 | `npm run build` | ✅ 0 TS 错误 |
| 打包预检 | `npm pack --dry-run --json` | ✅ **624 文件 / 6,450,682 B**（解包 11,533,302 B）；含 `scripts/export/readback.py`、`docs/ops/2027-14-read-range-access-audit.md` 等，不含 `test/` 与 `mcp-server/`（既定包白名单） |
| 实际打包（输出到仓库外临时目录） | `npm pack --pack-destination <外部临时目录>` | ✅ `weflow-cli-1.40.2.tgz` **6,450,682 B**，sha256 `ec2d626de1b908c749fc5aef2a5973249cf20cb5aead3d40d95b1ab93f6a5cd1` |
| 干净前缀安装（不写仓库） | `npm install -g --prefix <空目录> <tgz> --registry=https://registry.npmjs.org --prefer-online --no-audit --no-fund` | ✅ rc=0，**433 packages，51 s**（1 次样本；经 registry 取依赖与可选平台包；缓存重定向到仓库外） |
| 安装后验证（隔离 HOME） | `<prefix>/node_modules/weflow-cli/cli.cjs` + 外部临时 `HOME/TEMP`，`WEFLOW_DAEMON=0 WEFLOW_WARMUP=0` | ✅ `--version`=`1.40.2`；`--help` 含「维护与进阶」（1 处）；`capabilities --json` 可解析 `version=1.40.2` / `agentVersion=1.5.0` / `mcpSurface.writesFiles=2` 项；`check --json` 整份可解析（键含 `assistant/configuration/coverage/dependencies/keyProviders/nextSteps/readiness/runtime`） |
| 安装包内回读脚本 | `python <prefix>/node_modules/weflow-cli/scripts/export/readback.py <旧 raw 样本> --json`（在仓库外） | ✅ `ok=true`，`schema=weflow-export/raw`，`count=2`（脚本随包分发且脱离仓库可运行） |
| 未变更远端/标签确认 | `git rev-parse origin/master`；`git tag --list \| wc -l`；`git status --short` | ✅ `origin/master=ac90220`（未推送）；tag 仍 86 个、最新 `v1.40.2`（未打新 tag）；工作树只有本轮源码/测试/文档改动 + 用户原有 WIP 两文件 |

## 4. 发布身份评估（只给条件与差距，不改配置）

### 4.1 现状（读仓库配置 + 只读查询）

| 环节 | 当前实现 | 证据 / 备注 |
| --- | --- | --- |
| npm 主包 `weflow-cli` | `release.yml` 用 `NODE_AUTH_TOKEN: secrets.NPM_TOKEN` 调 `npm publish --access public`；`node-version: '22.13'`；release job 无 `id-token: write`；无 `--provenance` | `.github/workflows/release.yml`；顶层 `permissions: contents: write` |
| npm 平台包 `weflow-cli-wcdb-win32-x64` | 同 token（`secrets.NPM_TOKEN`）先发平台包、再发主包；已存在同版本则跳过 | 同上 |
| 触发方式 | tag push `v*` 自动发布；`workflow_dispatch` 的 `publish` 默认 `false`（只校验/打包） | 同上 |
| 仓库 secret | `gh secret list`（只读，不打印值）rc=0、**未列出任何 secret**（当前无 `NPM_TOKEN`） | 与 `docs/ops/2027-01-baseline.md` 记录一致；若后续出现权限限制需复核 |
| GitHub Release | `gh release create "$TAG"`（`GITHUB_TOKEN`，`contents: write`）；仅 tag push 或 `publish=true` 时执行 | 同上 |
| MCP Registry | `mcp-registry` job：`permissions: {contents: read, id-token: write}`，`mcp-publisher v1.8.42`（+ cosign 校验），`login github-oidc` + `publish`；等 npm 版本可见 | 已是 OIDC；`mcpName`/`server.json` 一致 |
| 包元数据 | `repository.url = git+https://github.com/zhuobichen/weflow-cli.git`；`engines.node >= 22.13.0`；本地 npm CLI 11.6.2（release runner 的 Node 22.13 自带 npm 10.x） | `package.json` |

### 4.2 可信发布环境条件对照

依据 npm 官方文档 [Trusted publishing for npm packages](https://docs.npmjs.org/trusted-publishers)（OIDC 可信发布要求 **npm CLI ≥ 11.5.1、Node ≥ 22.14.0**；GitHub Actions 需 `id-token: write`；发布身份由 npmjs.com 上配置的 Trusted Publisher（GitHub owner/repo/workflow 文件名/可选 environment）声明；可信发布自动生成 provenance；发布后建议设为「要求 2FA 并禁止 token」）：

| 条件 | 当前状态 | 差距 / 说明 |
| --- | --- | --- |
| npmjs.com 上配置 Trusted Publisher（主包 + 平台包各一份；owner/repo/workflow=`release.yml`/可选 environment/allowed actions） | 未配置（仓库内无法看到 npm 包设置） | 需维护者在 npmjs.com 两个包设置里配置；**本轮不改** |
| 发布 job `permissions: id-token: write` | ❌ 无（只有 `mcp-registry` job 有） | 需给 npm 发布步骤所在 job 加 `id-token: write`（并可按最小权限拆分 job）；`mcp-registry` 已有 |
| GitHub-hosted runner | ✅ `runs-on: ubuntu-latest` | 保持 |
| 无长期 token（发布时不用 `NODE_AUTH_TOKEN`） | ❌ 当前依赖 `secrets.NPM_TOKEN`；且该 secret 现为空 | 配置可信发布后移除发布步骤的 `NODE_AUTH_TOKEN`；当前 token 路径因无 secret 也会在门禁失败 |
| Node/npm 版本满足 OIDC 要求（Node ≥22.14、npm ≥11.5.1） | ❌ release job 用 Node `22.13`（自带 npm 10.x） | 需在发布前升级 Node（如 24）或安装 npm ≥11.5.1；属 WF27-11（4 月退出 Node 22）范围，**本轮不改** |
| 自动 provenance / `repository.url` 匹配 | `repository.url` 与仓库一致 ✅；provenance 未启用（无 OIDC） | 可信发布后默认自动生成 provenance；如需过渡可 `--provenance`（同样需要 `id-token: write`） |
| 环境/标签保护（可选 environment、受保护 tag、分支保护） | 仓库文件未声明 `environment:`；远端保护规则本地不可见 | 需在 GitHub 设置里核验；**未验证** |
| 发布后收紧：要求 2FA 并禁止 token、吊销旧 token | 未执行（本轮不改） | 首次可信发布成功后再做；`gh secret list` 显示当前无 token secret |
| MCP Registry 身份 | ✅ OIDC + 固定版本发布器 + cosign 校验 | 保持不变 |

### 4.3 建议迁移顺序（待维护者决定，本轮不执行）

1. 在 npmjs.com 为 `weflow-cli` 与 `weflow-cli-wcdb-win32-x64` 分别登记 Trusted Publisher（owner `zhuobichen`、repo `weflow-cli`、workflow `release.yml`、按需选 environment 与允许动作）。
2. 在 `release.yml` 的发布 job 增加 `id-token: write`（与 `contents: write` 拆到最小 job），把 Node 升到 ≥22.14 或先安装 npm ≥11.5.1；去掉发布步骤的 `NODE_AUTH_TOKEN`/`NPM_TOKEN`。
3. 用一个预发布版本（如 `next` 标签）验证 OIDC 发布与 provenance 成功，再切正式版；失败时保留旧 token 路径回退，不删旧 workflow。
4. 首次成功后把两个包设为「要求 2FA 并禁止 token」，吊销旧 token 并删除 secret，启用 environment/tag 保护。
5. 若决定不迁移：维持 `NPM_TOKEN` 门，但需先在仓库 secrets 配置该 token（当前缺失，token 路径会失败），并定期轮换。

## 5. 已知边界与未验证项

- **真实旧版本产物**：旧格式样本是按已发布契约构造的合成夹具（raw JSON 数组、无 `media` 字段 JSONL），不是从真实 1.40.2 用户目录复制出的私有数据；未用真实聊天记录演练。
- **发布身份**：未在 GitHub Actions 实跑 trusted publishing（本机无法且未获授权改 npm/GitHub 设置）；`gh secret list` 与远端保护规则只读核验的权限边界见 §4；`npm` 本地 `whoami` 未作为身份凭据记录（且受本机缓存路径限制未采用）。
- **安装演练环境**：Windows + Node 24 本机、1 次样本（49 s / 433 packages，含网络取包）；未验证 macOS/Linux 干净前缀安装、未验证 registry 真实发布后的安装（仍为 1.40.2 已发布包）。
- **回读覆盖**：`.xlsx` 只校验 zip/工作表行数（不核对单元格值）；`.txt`/`.md`/`.html` 为结构与近似条数（精确数以 JSON/JSONL/CSV/导出回执为准）；`readback.py` 只处理本地单文件，不做加密 xlsx、旧 3.x 备份或 QQ 导入格式。
- **测试范围**：本轮改动为导出写盘与回读脚本。验证：定向 Node 197/197（含 5 个导出/原子写/演练文件与新导出守卫）、文档/发布守卫 38/38、`check_readme_commands` 自检 17/17 + 正式 0 处不符；全量 Node **1899 项：1887 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**；全量 Python **2193 passed / 4 skipped（127 subtests，144s）**；`npm run build` 0 错误。
