# 2027-01 内置助手交接包「第三批」交付记录——黄色助手窗口里的本机专题只读预览

> 交接包：`weflow-agent-phase3`（33 个文件，`SHA256SUMS` 33/33 通过，`checks/integrity.py`：`OK: 33 digests, local links and saved browser results`）。审阅基线：公开检查点 **`f144256`**（`f144256a242fdf2cdcb5032b1b8347b496d23cf6`，CLI 1.40.2、Agent 1.6.1）。执行日：2027-01-02。
>
> 工作方式：独立 git worktree（`weflow-panel-review`，分支 `review/weflow-agent-phase3`，从 `f144256` 新建）。**主工作树及其未提交 WIP 完全未动**（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts` 哈希保持 `085f22fe…eb9d` / `dec90b66…f2b7`）。**2027-01-02 决定合入 master 并推送（代码提交 `533cceb`、`9fa0d01`，交付记录 `3fce2ee`；未发版）**；未调用真实模型、未连接真实微信、未使用个人数据；交接包原件保持只读、未整体提交，本报告不写入真实绝对路径/wxid/密钥。

## 0. 摘要与提交

- 父提交：`f144256a242fdf2cdcb5032b1b8347b496d23cf6`（`master` = `origin/master`）。
- 选择的路线：**直连路线**——只应用 `patches/01-topic-api.patch` 与 `patches/02-topic-panel.patch`；`optional/phase2/01–04` **未应用**；本地 `review/weflow-agent-batch2` 分支的 T02/T05 未合入 `f144256`，本批**不含**。理由与预检见 §1。
- 提交（先在分支 `review/weflow-agent-phase3` 本地提交，2027-01-02 快进合入 `master` 并推送）：
  1. `533cceb` **patch 01**：`feat(panel): 本机专题只读预览接口`（3 文件，+151）
  2. `9fa0d01` **patch 02**：`feat(panel): 黄色窗口专题预览与草稿交接`（11 文件，+506/−3）
  3. `3fce2ee` 交付记录：`docs(ops): 第三批面板专题预览交付记录（直连路线 / D-303）`（新增本报告、更新 `docs/PROJECT_STATE.md`、追加 D-303；不改运行时代码）
  4. `fdc48aa` 文档修复与回填：`docs(ops): 修正第三批文档对未合入决定号的引用并回填合入/推送状态`（仅文档：改正本报告/D-303 对未合入批次决定号的引用，并回填推送与 CI 记录）
  5. 后续 CI 回填提交（仅文档）：把 CI run `53254052211` 的 9/9 全绿结果与首轮失败原因载入本报告/PROJECT_STATE/D-303（不改运行时代码）
- 两笔代码提交合计相对 `f144256`：**13 个跟踪文件，+657/−3**，与 `IMPLEMENT.md` 声明一致（`ARCHITECTURE.md` 测试文件数 407→**408**：232 TS / 176 Python）。
- **Agent 版本保持 1.6.1**（`IMPLEMENT.md`：本批沿用现有窗口约定，既有 Agent 版本不变；未 bump）。包版本仍 1.40.2。决策记录为 **D-303**。

## 1. 路线选择与预检

- 基线核对：`git rev-parse HEAD` = `f144256…`；`git log -1 --oneline f144256` 为第一批交付报告所在提交。
- 在 `weflow-cli`（基线工作树，未改检出）运行 `checks/preflight.py weflow-cli`，退出码 0：

  | 项 | 值 |
  | --- | --- |
  | `start` | `f144256a242fdf2cdcb5032b1b8347b496d23cf6` |
  | `initial_tree` | `fc8ace1ea459d0b237c5942d908704f02f6ef671` |
  | `patches/01-topic-api.patch` 后 | `ca417cfeaffd7e59d6ca134c693b3cc06492d06e` |
  | `patches/02-topic-panel.patch` 后 | `e3c2448bb164c6d57114f06240cc52a2e0cdf150` |
  | `match` | **true**（与包内 `results/direct-trees.json` 逐字段一致） |

- 选直连路线的依据：`IMPLEMENT.md` 的对照表——公开 `f144256` 且未做第二批常规 01–04 时"直接应用本包两份补丁"；当前 `master` 与本地未推送批次都不含 `optional/phase2`，因此**不**走组合路线，也**不**做 `--with-phase2` 预检之外的任何 `optional` 应用。
- 冲突处理：两份补丁按顺序 `git apply --check --index` 均退出 0，`git apply --index` 均干净应用，`git diff --cached --check` 无告警；**无需手工移植或解冲突**。
- 操作顺序：先应用并提交 01 → 构建 + `panel-server` 定向 → 再应用 02 → 构建 + 面板定向 → 全量与浏览器回放 → 文档。

## 2. 补丁差异

| 补丁 | 文件 | 变化 |
| --- | --- | --- |
| 01 `533cceb` | `src/panel/server.ts`（+25）、新增 `src/panel/topicPreview.ts`（+61）、`test/panel-server.test.ts`（+65，两项新测试） | 本机路由 `POST /api/local/topics`：仅本机凭据/Host/Origin + `X-Weflow-Target: local`，`application/json`，严格参数（只接受 `{}` 或 `{id,unread}`），仅调用只读 `topic list` / `get_topic` 路径；字段白名单投影（`source/title/read/when/excerpt` + 专题摘要 + `health`），丢弃模糊命中；并发上限 2；无模型、无扫描、无 `--new`、无远程转发 |
| 02 `9fa0d01` | `resources/panel/index.html`（+28）、`panel.css`（+112）、`renderer.js`（+13/−1）、新增 `resources/panel/topic-preview.js`（+229）、`src/panel/server.ts`（+1 静态白名单）、`test/panel-packaging.test.ts`（+1/−1）、新增 `test/panel-topic-preview.test.ts`（+113，4 项）、`README.md`（+2）、`README.en.md`（+2）、`docs/AGENT.md`（+4）、`ARCHITECTURE.md`（+1/−1） | 本机模式"专题"入口：列表/搜索/全部未读/空态/零未读/截断 100 提示/来源提示（直连路线旧数据"扫描覆盖未知"、待办"当前状态待核"）；草稿保护；仅空输入且模型就绪可"填入提问框"（只带编号与问题，不复制摘要、不自动提交）；关闭/切远程/切身份/失败时清理可见内容与迟到响应 |

- 合并统计（`git diff --stat f144256..9fa0d01`）：13 files changed, 657 insertions(+), 3 deletions(-)。
- 未改动：`scripts/topic_space.py`、`src/services/assistantToolTopics.ts`、MCP 工具面、`src/services/agentVersion.ts`（仍 1.6.1）、`package.json`。
- `3fce2ee` 与后续文档提交只动文档：新增本文件、更新 `docs/PROJECT_STATE.md`、追加 `docs/DECISIONS.md` 的 D-303、修正引用并回填推送/CI 记录。

## 3. 构建与测试

环境：Windows 11 x64；Node v24.24.0 / npm 11.6.2；Python 3.11.9；工作树独立 `node_modules`（`npm ci` 350 包、31 秒）。测试使用隔离的 `HOME`/`TEMP`/`TMP` 与合成夹具，不触碰真实配置与微信数据。

| 项 | 命令/范围 | 结果 |
| --- | --- | --- |
| 构建 | `npm run build`（tsc）@ 基线 / 应用 01 后 / 应用 02 后 | 均退出 0 |
| 面板定向 | `npm run test:focus -- panel` | **249 / 249 pass**（0 fail / 0 skip，6.9 秒） |
| 直连定向（对照包内 `tests.json` direct 260） | `node --import tsx --test --test-concurrency=3 test/panel-*.test.ts test/assistant-harness-entry-consistency.test.ts test/architecture-counts.test.ts` | **260 / 260 pass**（0 fail / 0 skip，7.4 秒），与包内记录一致 |
| 新增接口测试 | `test/panel-server.test.ts` | **35 / 35**（含 2 项本机专题新测试） |
| 新增面板 DOM 测试 | `test/panel-topic-preview.test.ts` | **4 / 4**（迟到响应只留末次、切远程/本机不回填、身份切换清空、失败隐藏错误原文且不触发提问） |
| 全量 Node | `npm run test:full` 的 Node 阶段（`node --import tsx --test --test-concurrency=3 "test/**/*.test.ts"`） | **1947 项：1935 pass / 1 fail / 11 skipped**（139.3 秒） |
| 全量 Python | `python -B -m unittest discover -s test -p "*_test.py"`（单独运行，原因见下） | **Ran 2215 tests — OK（skipped=5）**，106.6 秒，退出 0 |

**失败与跳过逐项说明**

- `npm run test:full` 退出码 1，仅因 Node 阶段一项失败：`test/daemon-ipc.test.ts:300` 在清理临时目录 `weflow-daemon-old-VuUi1n` 时 Windows `EPERM`（`rmSync` 删除被占用/受限的临时目录）。该测试与守护进程 IPC 相关，**第三批未改动 `src/services/localDaemon.ts`、daemon IPC 或该测试**；同一环境在前两批全量运行时也出现同一项失败，属既有 Windows 环境问题，不计为第三批回归。因 Node 阶段非零退出，`test:full` 编排脚本未继续执行 Python 阶段（输出 `node 返回 1，后续步骤未执行`），故**单独**以同一环境变量运行全量 Python；结果为 2215 tests OK、skipped=5、退出 0。包内 `tests.json` 的全量数字（1953/2194）来自"optional phase2 + 第三批"组合路线，直连路线包内只记录定向 260，不能直接对比。
- 11 项 skipped 为仓库既有条件跳过（无真实环境/可选依赖类），非第三批新增；Node 与 Python 全量均无第三批相关失败。
- 未改 `test/daemon-ipc.test.ts`，也未为让它通过而改动用户 WIP。
- **推送与 CI（2027-01-02）**：`review/weflow-agent-phase3` 快进合入 `master` 并推送 `f144256..3fce2ee`。GitHub Actions run `53253279886`（head `3fce2ee`）为 **8/9 job 通过**：windows、python、macos、linux-write-path、release-consistency、python311-legacy、python313-preview、node26-preview 全绿；`node` job 失败于 `test/decision-refs.test.ts`——`DECISIONS.md` 与本报告误引用了仅存在于未合入第二批分支的决定号（`D-nnn` 引用必须在当前 `DECISIONS.md` 中存在）。已在文档修复提交 `fdc48aa` 中改写引用并重推；CI run `53254052211`（head `fdc48aa`）**9/9 job 全绿**（node、node26-preview、windows、python、python311-legacy、python313-preview、release-consistency、linux-write-path、macos）。修复与回填均为文档改动：`decision-refs` 等文档守卫本地 25/25 通过，CI 的 `node` job 全量 `npm test` 也随复跑通过。

## 4. 本机 HTTP、浏览器与 Electron 覆盖

### 4.1 本机 HTTP / 服务端（`panel-server` 35 项）

- 认证与来源：仅本机凭据、Host/Origin、`X-Weflow-Target: local`；缺目标头/带 query/非 JSON 的请求被拒且**不触发读取**（400 `LOCAL_ONLY` / 415 等）。
- 参数与边界：额外字段、未知 ID、非规范 ID、非字符串/非布尔 `unread` 均拒绝；后端只返回模糊名称命中时 ID 不一致不给详情；错误响应不回显后端原文。
- 只读与投影：普通预览不消费未读（不传 `--new`）；响应字段白名单，不含 `ref`/`key`/`why`/目录/联系人/底层错误；并发 >2 返回 429 `BUSY`，不可用返回 503 `TOPIC_UNAVAILABLE`。
- 新增 2 项测试直接覆盖以上约束。

### 4.2 浏览器回放（真实 Chromium，直连路线）

本机没有 Python Playwright（`pip show playwright` 未安装；工作区 `pip install --target` 240 秒超时未完成），因此使用本机已有的 **Node Playwright 1.63.0** 与本机 **Chromium（Chrome for Testing 1228）**，在隔离 `HOME/TEMP` 下将包内 `checks/preview_ui.py` 与 `checks/browser.py` **逐断言等价移植**为临时脚本（放在 `_tools/tmp/phase3-browser/`，未提交、未改包内原件）。浏览器引擎与断言一致，差别仅在驱动语言（Node vs Python）；包内保存的结果文件仍为原始 Python 脚本产出，未被修改。

| 回放 | 结果 | 与包内对照 |
| --- | --- | --- |
| `preview_ui.py` → 离线 `OPEN.html` | `{"demoWidths":[1280,420,360],"keyboard":true,"reducedMotion":true,"shellCssPositions":4,"networkRequests":0,"pageErrors":0,"result":"PASS"}` | 与 `results/offline.json` **完全一致** |
| `browser.py --unconfigured` → 直连候选真实面板服务 | `{"phase2":false,"configured":false,"filesUnchanged":6,"visibility":null,"screenWidths":[1280,1150,768,420,360,320],"previewRequests":12,"unexpectedRequests":0,"pageErrors":0,"result":"PASS"}` | 与 `results/direct-no-model.json` **完全一致** |
| `browser.py --unconfigured --visibility` → 直连候选 + 可见性撤权 | `{"phase2":false,"configured":false,"filesUnchanged":6,"visibility":{"before":4,"after":3,"hiddenChatAbsent":true},"screenWidths":[1280,1150,768,420,360,320],"previewRequests":14,"unexpectedRequests":0,"pageErrors":0,"result":"PASS"}` | 与 `results/p3vis-direct.json` **完全一致** |

回放覆盖（`browser.py` 断言）：

- 原聊天页启动后**不点击"专题"不产生专题请求**；保留原有四个快捷入口与聊天界面；所有请求仅本机服务，`unexpectedRequests=0`、`pageErrors=0`；离线演示 `networkRequests=0`。
- 无模型配置时本机专题可列出/查看；提问按钮不可用；空草稿时才允许"填入提问框"，且只带专题编号与问题、不带条目摘要（断言输入框不含"排班表"等条目内容），不自动调用问答。
- 6 个专题：含 4 条混合读态（2 未读、2 已读）、零未读、空、含 HTML 字面量、101 条截断；`--unconfigured` 下旧数据/缺诊断显示"扫描覆盖未知"，待办显示"当前状态待核"（QA 07）；选择未读后剩余 2 条且 `.tp-read` 标记数为 0、返回全部后恢复；"没有未读"与"没有可见条目"分开；HTML 字面量按纯文本显示（无 `b`/`img` 注入）；101 条只渲染 100 条并提示"只展示前 100 条"；Escape 关窗清空列表。
- 草稿保护：已有"原草稿"时"填入提问框"禁用，关窗后原草稿仍在；清空后可选专题填入。
- 可见性（`--visibility`）：同一合成聊天先在 4 条中出现（阳性对照）；写入 `readVisibility` 黑名单后重新打开，列表计数 4→3、详情 3 条、标签"全部 3"，页面与本次 2 个响应均不含隐藏聊天原文（`hiddenChatAbsent:true`）。
- **6 份合成专题文件 SHA-256 前后完全一致**（`filesUnchanged: 6`）；无预览触发问答（夹具 `ask` 直接抛错）、无自动扫描、无读态变化、无远程转发。
- 6 个视口宽度（1280/1150/768/420/360/320）无横向溢出/窄屏可返回；离线演示覆盖键盘进入列表、Enter 选择、Escape 关闭、焦点返回入口、减少动效下无入场动效，以及左右贴边 × 上下锚定 4 个 CSS 停靠位置都在气泡范围内。

### 4.3 验收清单（QA.md）对照

| QA | 状态 | 证据 |
| --- | --- | --- |
| 01 原聊天页不发专题请求、保留原入口 | ✅ | Chromium 回放（`unexpectedRequests=0`） |
| 02 无模型配置可列出/查看、提问不可用 | ✅ | Chromium 回放（`--unconfigured`） |
| 03 搜索"旧书"再清空 | ✅ | Chromium 回放（6→1→6 条） |
| 04 读态混合、未读/全部切换、字节一致 | ✅ | Chromium 回放（未读 2 条、`.tp-read` 2→0、6 文件 SHA 不变） |
| 05 已完成待办仍为未读（组合路线） | ⛔ 未做 | 属 optional/phase2 组合路线；本机未应用 phase2 |
| 06 上次聊天失败仍显示未核实（组合路线） | ⛔ 未做 | 同上；直连路线显示"扫描覆盖未知"（QA 07） |
| 07 无来源诊断/快照旧 → 未知、待办待核 | ✅ | Chromium 回放（`--unconfigured` 断言"扫描覆盖未知""当前状态待核"） |
| 08 空专题与零未读分开解释 | ✅ | Chromium 回放 |
| 09 101 条截断 100，先筛选后截断 | ✅ | Chromium 回放 + `panel-server`/投影测试 |
| 10 HTML 字面量按纯文本 | ✅ | Chromium 回放（无 `b`/`img` 元素） |
| 11 已有草稿拒绝覆盖 | ✅ | Chromium 回放 |
| 12 空草稿填入提问框：带编号不带内容、不自动提问 | ✅ | Chromium 回放 + `panel-topic-preview` DOM 测试 |
| 13 顺次点两个专题、第一项迟到 | ✅ | `panel-topic-preview` 延迟模拟 |
| 14 读取中关闭、重试、切远程再回来 | ✅ | `panel-topic-preview` 延迟模拟（无回填、无远程专题请求） |
| 15 轮询返回另一记忆桶 → 清空并丢弃迟到响应 | ✅ | `panel-topic-preview` 身份切换测试 |
| 16 非本机目标/缺凭据/额外字段/错格式被拒、不读取 | ✅ | 本机 HTTP（`panel-server` 新测试） |
| 17 模糊名称命中、ID 不一致、错误不回显原文 | ✅ | 本机 HTTP（`panel-server` 新测试） + `panel-topic-preview` 失败测试 |
| 18 投影不含 ref/why/key/目录/成员等测试标记 | ✅ | 本机 HTTP（`panel-server`/`topicPreview` 测试） |
| 19 键盘/焦点/减少动效 | ✅ | 离线 Chromium（`preview_ui` 回放） |
| 20 六种宽度无横向溢出、窄屏可返回 | ✅ | Chromium 回放（6 宽度） |
| 21 四种 CSS 贴边/锚定 | ✅ CSS 模拟 | `preview_ui` 回放（4 位置）；**真实 Electron 待平台验收** |
| 22 Windows/macOS 真实悬浮球、缩放 125%/150%、托盘/拖拽/输入法 | ⛔ 未做 | 待平台验收（本机未启动真实 Electron 窗口） |
| 23 断开本机服务、重启、切换数据目录 | ⛔ 未做 | 待人工验收（本批界面不承诺未重载前的实时撤权） |
| 24 隐藏聊天后两端过滤（两条路线） | ✅ 直连 | Chromium 回放（4→3、响应不含隐藏聊天）；组合路线未跑 |

### 4.4 真实 Electron 范围

本批**未**启动真实 Electron 托盘/窗口，也未做 Windows/macOS 悬浮球、125%/150% 缩放与真实输入法/拖拽实测；窗口相关结论来自浏览器 DOM 模拟、CSS 4 位置检查与既有面板架构（D-270/D-271）测试。不把 Chromium 回放当作 Electron 平台验收。

## 5. 只读与数据边界实测结论

- **6 份合成专题文件**（含 4 条混合读态、零未读、空、HTML、101 条）在整轮浏览器回放前后 SHA-256 相同（`filesUnchanged=6`）。
- 预览链路：前端只调用本机 `POST /api/local/topics`；服务端只走 `topic list`/`get_topic` 只读读取，不调用 `topic scan`、不传 `--new`、不调用模型/记忆桶/远程；测试夹具的 `ask` 设为抛错且未被触发；`unexpectedRequests=0`、`pageErrors=0`，离线演示 `networkRequests=0`。
- 读态：选择"未读"再切回"全部"后两条仍未读；服务端测试确认普通预览不消费未读。**预览的只读保证不延伸到发送之后**（普通提问仍可能调用模型与工具）。
- 可见性：预览沿用本机输出目录与原聊天可见性规则（`readVisibility` 黑名单），隐藏聊天在列表、摘要与本次响应中均不出现；记忆桶与专题数据目录是两种范围，不把不同记忆桶当互不相通的专题权限。

## 6. 已知限制

- **直连路线边界**：无来源诊断（`scanHealth`）与待办现值回查——旧数据/缺字段时来源覆盖显示未知、待办显示"当前状态待核"；待办仅作首次收录快照。`optional/phase2`（Agent 1.6.2/1.6.3/1.7.0/1.7.1）未应用，不评估模型路由/推理请求重定向/组合回执；本地第二批分支的 T02（拒绝保存临时轮）与 T05（待办现值 + `sourceCoverage`）也不在本批。
- 未做来源跳转、单条勾选授权、实时重新扫描、跨端同步或只读 Agent。
- 浏览器回放使用 Node Playwright 等价移植（本机缺 Python Playwright）；未在本机原生运行包内 `checks/*.py` 的 Playwright 部分，但离线/浏览器两份回放的输出与包内结果逐字段一致；`preflight.py`、`integrity.py` 为原生 Python 运行。
- 未实测真实微信数据/账号、真实模型、真实 Electron 托盘与窗口、macOS/Linux、真实服务重启与连续撤权；未做真实用户试验，不宣称留存/效率/竞品结论。
- 本批不修改业务数据格式、不新增持久化、不迁移旧数据，因此无需数据回滚；旧专题与旧配置可直接读取。

## 7. 回退步骤

- 代码按逆序回退：`git revert 9fa0d01`（面板 UI 与脚本）→ `git revert 533cceb`（本机接口与投影），然后 `npm run build` 重建 `dist`（gitignore 产物，不入库）并确认服务编译产物与 `resources/panel` 同步。
- 仅回退文档：依次 `git revert` 后续文档提交与 `3fce2ee` 即可；D-303 与 PROJECT_STATE 注记随之撤回，不影响运行时。
- 本批未新增数据文件/存储迁移/配置键，回退无需清理业务数据；回退后旧面板回到原来的四个快捷入口，无专题预览脚本被加载。
- 第三批已推送在 `master` 上（`3fce2ee` 及后续文档提交）；已推送后的回退用新的 `git revert` 提交再推送，不改写已公开历史、不使用 `reset --hard`/强推。

## 8. 决定与后续

- **合入与推送：已完成**（2027-01-02 由维护者授权 Agent 决定：第三批合入 `master` 并推送；**未发版**）。`review/weflow-agent-phase3` 保留为指向同一提交的本地分支。
- **`optional/phase2`（组合路线，对应 QA 05/06）与本地第二批 T02/T05 分支：已决定暂缓**，保持本地未合入、未推送；后续推进需单独评审（phase2 涉及模型路由，第二批涉及“拒绝保存”的语义与待办现值/来源覆盖）。若之后合并第二批分支，其决策条目编号与本分支 D-303 相撞，合入时需按合入顺序重编号（或在维护者裁定下保留先合入者）。
- **发布未动**：包版本/CHANGELOG/发布流程均未改；真实 Electron/平台验收（QA 22/23）由后续平台验收完成。
