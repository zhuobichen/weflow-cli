# 2027-01 内置助手交接包「现在」批次交付报告（T00 / T01 / T03 / T04 / T10）

> 交接包：`weflow-agent-handoff`（39 文件，`SHA256SUMS` 39/39 通过）；审阅基线 `9dfb306`（`v1.40.2-7-g9dfb306`，CLI 1.40.2、Agent 1.6.0）。执行日：2027-01-01/02（Asia/Shanghai）。
>
> 工作方式：独立 git worktree（`weflow-cli-handoff`，分支 `review/weflow-agent-entry`，从 `9dfb306` 新建）。**主工作树及其未提交 WIP 完全未动**（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts` 哈希保持 `085f22fe…eb9d` / `dec90b66…f2b7`）。**未推送、未发版、未对外发布、未调用付费模型、未跑真人试验、未使用真实微信数据/账号/密钥**。

## 0. 摘要与提交

- 基线：`9dfb3066886130ccade19844a0ab32540aed80a4`（`v1.40.2-7-g9dfb306`）。
- 本地提交（分支 `review/weflow-agent-entry`，均未推送）：
  1. `559dddb` **T01**：`docs(agent): 01 双语入口与保存范围说明`（3 文件，+17/−9）
  2. `df8b443` **T03**：`fix(agent-v1.6.1): 专题预览时区/空态/限额/旧读态（02 补丁）`（6 文件，+42/−15；含 2 项新测试）
  3. `88198da` **T04**：`test(topics): 锁定待办旧快照与扫描缺口`（1 文件，+85；2 项新测试）
  4. 本次文档提交 **T00/T10/报告**（本文件 + [T00 基线记录](./2027-01-02-agent-handoff-baseline.md) + [T10 内部演练记录](./2027-01-02-agent-handoff-t10-rehearsal.md)）；分支 HEAD 见 `git log -1`。
- 状态：**T00 ✅ / T01 ✅ / T03 ✅ / T04 ✅ / T10 ✅（仅内部无费演练记录；6 人正式试验仍未运行、保留待验证）**。T02、T05、T06–T09、T11、T12 未做。
- 推送与 CI（2027-01-01）：4 个提交已推送 `origin/master`（`9dfb306..ff12bce`），主工作树 fast-forward 且 WIP 未动；CI run `53149551189`（head `ff12bce`，2027-01-01T14:08:24Z→14:13:21Z，4m57s）**9/9 jobs success**（node、node26-preview、windows、python、python311-legacy、python313-preview、release-consistency、linux-write-path、macos）；Release workflow 未触发，未打 tag、未发布（发布仍 1.40.2）。

## 1. 各任务交付与验证

### T00 基线与作用域（只记录，不改产品）

- 详见 [2027-01-02-agent-handoff-baseline.md](./2027-01-02-agent-handoff-baseline.md)。
- 版本≠提交反例：npm/Release/tag `v1.40.2`=`ac90220`；源码 HEAD `9dfb306` 的 `package.json` 也是 **1.40.2**，但 Agent 为 1.6.0、领先 7 个提交（`v1.40.2-7-g9dfb306`）。判断内容必须同时看 git SHA / `agentVersion`，不能凭版本号。
- 隔离工作树：`npm ci --ignore-scripts --no-audit --no-fund` 350 包/38s；`npm run build` rc=0；`project-graph --impact`：`assistantToolTopics` 21、`assistantToolDefs` 22、`agentVersion` 2。
- 基线探针在 Windows 复跑结果与交接包 JSON **完全相等**（`before.json`、`after.json`、`refusal.json`、`rescan.json`）；Windows 复跑仅在工作副本补系统环境变量/UTF-8 读取，原包 SHA 未变。

### T01 双语入口与保存范围说明（01-entrance.patch，提交 `559dddb`）

- 改动：`README.md`、`README.en.md`、`docs/AGENT.md`（+17/−9），逐字应用交接包 01 补丁。
- 行为：仅文档，不改变运行时/权限/保存行为；首屏把入口改为「已有微信接入助手 / 想用内置助手 / 没有微信先试样例」，并如实说明：
  - 「不要记」当前只限制**长期事实写入**，提问仍可能留在本机工作窗口/流水，并作为同身份后续提问上下文交给所选模型（与 `refusal.py` 基线实测一致）。
  - `agent --dry-run --json` 只是配置预检（退出 0 不代表可提问）；输出含身份信息，勿公开粘贴。
  - `panel` 打开可能启动守护进程、关窗后仍运行；`panel`/`assistant start` 在 `--json` 模式要求 `--yes`，文本模式可直接执行（已核 `bin/commands/panel.ts`、`assistant.ts` 与 `--dry-run` 实测）。
- 验证：`docs-guards` + `doc-links` + `readme-counts` **12/12**；`check_readme_commands.py` 文档命令 **440 条 / 0 处不符**；`check_readme_commands_test.py` **2/2**；`git diff --check` 通过。
- 回退：`git revert 559dddb`（或 `git apply --reverse` 01 补丁）。

### T03 专题预览纠错与版本（02-topic-agent-v1.6.1.patch，提交 `df8b443`）

- 改动（+42/−15）：
  - `src/services/assistantToolTopics.ts`：
    - `new_only` 过滤由 `it.read === false` 扩展为 `it.read === false || it.read == null`（旧条目缺读态按未读，与 Python 一致）；
    - 文本时间改为固定 **UTC+08:00**（避免原 `toISOString()` 把 2026-01-01 00:05 显示成 2025-12-31 16:05）；`when<=0/invalid` 显示 `?`；
    - 截断时追加 ` · 仅展示 N/M 条`；
    - 空态文案：`new_only` 空 →「当前已收录的可见内容没有未读，近期是否有新增仍需核实」；非 new 空 →「在当前可见索引中，这个专题还没有内容，近期变化仍需核实」（保留原片段「这个专题还没有内容」，MCP 兼容测试通过）。
  - `src/services/assistantToolDefs.ts`：`list_topics` 描述改「当前未读数量」；`get_topic` 描述改「预览先读已有索引，未读可重复出现；不要从未读数推断近期变化；明确要求更新时才 topic_scan」；`new_only` 描述改「只看当前未读，重复预览保留未读」。
  - `src/services/agentVersion.ts`：`1.6.0` → **`1.6.1`**（`2027-01-01`，note 说明专题预览修正）；同步 `docs/AGENT_ITERATIONS.md` 与 `docs/PROJECT_STATE.md`。
  - `test/assistant-tools-branches.test.ts`：新增 2 项（空态不推断近期新增；旧读态/固定时区/限额 `仅展示 1/2 条`）。
- 验证：
  - 补丁后 `npm run build` rc=0；`capabilities --json` 的 `agentVersion.version=1.6.1`；
  - 补丁后 `probe.py` 输出与交接包 `after.json` **完全相等**（neverScanned、preview 文本、`仅展示 1/2 条`、`2026-01-01 00:05 UTC+08:00`、`repeatEqual/unchanged`、`markRead`、回环三轮均一致）；
  - 交接包 `verification/final.list` 的 97 个文件：**1042 项 / 1041 pass / 0 fail / 1 skipped**（30.7s；跳过项为「符号链接技能」— 本机无法建符号链接；Linux 记录为 1042/1042）；
  - 新增测试文件在 `final.list` 内（`assistant-tools-branches` 2 项通过）；`mcp-structured-results` 兼容断言（`这个专题还没有内容`）通过；
  - 全量 Node（最终树，Windows）：**1941 项 / 1929 pass / 1 fail / 11 skipped**；唯一 fail 是 `test/daemon-ipc.test.ts:300` 在 `_tools/tmp/handoff-temp` 的既有 Windows 临时目录清理 EPERM（该文件未被本轮修改、不在交接包 final.list；与补丁无关）；
  - 全量 Python（最终树）：**Ran 2215 tests — OK（skipped=5）**；`topic_space_test.py` 17/17；`check_readme_commands_test.py` 2/2。
- 兼容风险：
  - **文本兼容**：`get_topic`（助手与 MCP 文本）的旧空态/未扫描文案、时间格式（追加 ` UTC+08:00`）、截断时追加 ` · 仅展示 N/M 条` 变了；依赖旧精确文本的外部解析方需改用 `weflow-topic/v1` 结构化字段（`schema/total/newCount/returned/limit/items[].when` 等不变；`when` 仍为 Unix 秒）。原 `没有未读——自上次查看以来没有新增；可以 topic_scan…` 与旧时间无时区格式不再输出。
  - **旧条目行为**：缺 `read` 字段的旧条目在 `new_only` 下会被视为未读并展示（与 Python 读态一致），对依赖旧行为（缺读态不计未读）的调用方是行为变化；需要回退时 revert `df8b443` 即恢复旧逻辑与 1.6.0。
  - 未加新权限、未改结构化 schema、未改 CLI `topic show` 输出格式（`assistantToolTopics` 仅助手/MCP 预览层）。
- 回退：`git revert df8b443`（整组回退 02 及版本记录），或 `git apply --reverse --check` 02 补丁后反向应用。

### T04 锁定待办旧值与扫描缺口（提交 `88198da`）

- 改动：仅 `test/topic_space_test.py`（+85 行），新增 `TodoRescanSnapshotTests` 2 项；**无产品代码改动**。
- 把 `verification/rescan.py` 两组现状转为正式夹具：
  1. 同 id 待办 `D1/pending` → `D2/done`：两次扫描 `new=[1,0]`；磁盘旧快照仍 `D1/pending`，当前候选 `D2/done` 与快照不等（`stale`）；断言旧快照不被回写；
  2. 某来源（聊天）返回错误：返回值 `errors` 带错误、磁盘仍保留旧快照与 `lastScanAt`，但 `errors` 不落盘（`savedErrors=false`）。
- 结果：`topic_space_test.py` **17/17 OK**（原 15 + 新 2）；`git diff --check` 通过。
- 说明：这些断言钉的是**当前缺口**；T05 实现待办现值回查与来源覆盖后，应改写断言而非删除。回退：`git revert 88198da`（只回退新增测试）。

### T10 不收费内部演练（仅记录，不改产品）

- 详见 [2027-01-02-agent-handoff-t10-rehearsal.md](./2027-01-02-agent-handoff-t10-rehearsal.md)。
- 实测要点：两臂材料清单/哈希相等、observer-only/B-only 不入臂、答案标签 0 命中（阳性对照有效）；裸 `topic show` D1 8 条（448.4ms）/D2 14 条（239.4ms）、预览不改文件、不存在专题 `TOPIC_NOT_FOUND`；无模型 `MODEL_NOT_CONFIGURED`、清洁 HOME `initialized=false`、`assistant eval` 60 题 0 题含「专题」；`evaluation/test_score.py` 原包在 Windows GBK 下 1 项 `UnicodeDecodeError`（工作副本补 UTF-8 后 8/8）；Playwright/Chromium 缺失、Edge CDP 超时，原型未自动重跑。
- 步骤数（裸列表 + 人工核对）：**2 条本地命令 + 2 轮人工核对 + 1 次阅读状态元数据核对 = 5 步**；0 模型调用、0 网络。`topic show` 可见已收录条目，但**不带读者已读/收藏状态、不含草稿/未读正文**，不能单独完成 K7 等核对。
- 正式 6 人试验未运行（外部 0/6、预算未确认）；`evaluation/observations.csv` 保持空表、`unrun.json` 仍为「保留待验证」；不以内部演练代替用户结果。回退：仅保留未评估状态。

## 2. 跳过 / 未验证 / 剩余人工项

- 全量 Node 的 1 个 fail（`daemon-ipc.test.ts:300` EPERM）与 11 个 skipped 为 Windows 环境/平台限制（符号链接、POSIX mode、Flatpak 路径、daemon 临时目录清理）；Python 5 个 skipped 为环境限制（如缺可选依赖/平台）。这些不是本轮补丁引入或修复的项；交接包 Linux `final.list` 97 文件为 1042/1042。
- 未运行：真实微信库/已登录微信通道/远程桥/生产 Electron 面板；真实付费模型或本地模型对照（内置 vs DSH 两臂）；6 人跨日交叉试验；设计样稿自动化 UI 重跑（Linux 交接记录为 `ui.py` 7 状态通过，本机缺 Playwright/Chromium、Edge CDP 超时）；T02、T05–T09、T11、T12。
- 交付材料原件未改；包内 `evaluation/test_score.py` 的 Windows 编码问题建议上游补 `encoding='utf-8'`（本轮只在工作副本修）。

## 3. 回退方式

- 全部改动在本地分支 `review/weflow-agent-entry`，未推送；可按依赖倒序 `git revert`：`88198da`（T04 测试）→ `df8b443`（T03 02 补丁/版本）→ `559dddb`（T01 文档）→ 本次文档提交；未提交的独立试验可用 `git apply --reverse --check` 检查反向应用。**不要用 `reset --hard` 或清理主工作树已有文件**；主工作树保持 `9dfb306` + WIP 未动。
- 验证范围：推送前在 Windows 11 工作树跑定向、交接包 `final.list` 与全量 Node/Python；推送后 GitHub Actions CI run `53149551189` 9/9 jobs 全绿（含 ubuntu 全量 Node/Python 3.12、3.11、3.13、windows、macos、linux-write-path）。未做真实微信/真实模型/macOS 真机/6 人试验；T02/T05–T09/T11/T12 未做。

## 4. 两个待维护者评审的决策

1. **是否将明确拒绝扩展为「本轮内容不持久化且不在下一轮复用」（T02）？**
   当前事实（`refusal.py` 基线/补丁后一致）：用户说「不要记住这句话」后，标记仍进入同桶 `working` 与 `assistant_transcript`（隔离 app 目录 2 个文件），同桶下一轮请求携带该标记；`facts` 未写入，异桶请求不含。尚未强制触发长期自动摘要，不能据此外推所有路径。若批准，需在命令分支/工作窗口/流水写入前求值，覆盖 working/transcript/摘要压缩/场景 lastUsed/trace/错误日志，并加「回显标记的假模型」回归、普通轮可继续、拒绝误判/重试/异常/取消/异桶对照；未批准前公开文案只能说明「限制长期事实写入」，并保留 T01 的准确保存范围说明。

2. **内置助手是否值得继续做受限的专题核对试点（T11）？**
   现状：外部试验 0/6、实际使用人数未知、预算未确认；内部无费演练表明裸 `topic show` + 人工核对 5 步可覆盖大部分线索核对，但读者读态/草稿需额外人工核对，且无模型时内置助手不可用（`MODEL_NOT_CONFIGURED`）；现有 `assistant eval` 60 题中 0 题覆盖专题。建议：先用当前修复版（1.6.1）做「内置 vs DSH + weflow-cli」同材料、同权限、同模型对照（T11），沿用 WF27-20 口径——6 名有效参与者中至少 4 人重述更少且正确率不降、两臂正确项均 ≥6/8、严重误写与隔离事件为零，才建议申请继续专项；不足 6 人保留待验证（2–3 人重设计、0–1 人停止专项）。在此之前不创建新本机服务、不扩大工具面、不自动上新功能、不伪造留存/效果数据。
