# 2027-01 内置助手交接包：T10 不收费内部演练记录

> 执行日期：2027-01-01/02（Asia/Shanghai），交接包 `weflow-agent-handoff`（使用其 `evaluation/` 合成材料与 `design/` 原型；包原件保持只读校验状态）。运行环境：独立工作树（分支 `review/weflow-agent-entry`，基线 `9dfb306` + 本批 T01/T03/T04 补丁），Windows 11 x64、Node v24.24.0、Python 3.11.9。
>
> **边界**：仅合成材料；**0 次付费模型调用、0 次真实微信/账号访问、0 名真实试用者**；不填 `evaluation/observations.csv`，`evaluation/unrun.json` 保持「保留待验证」。本文不是 6 人交叉试验的结果，也不能据此宣称产品通过或失败。

## 0. 结论

| 项 | 结果 |
| --- | --- |
| 材料可见范围 | 两臂（内置/外部）材料清单与哈希**完全相同**（day1 = A-D1；day2 = A-D1 + A-D2）；`observer-only`、`B-only` 均不在臂目录内；臂材料中答案标签/评分字段 **0 命中**（阳性对照：observer 文件命中 K1/K2/K8 各 1 次） |
| 裸 `topic show` + 人工核对 | 2 条本地命令 + 2 轮人工核对 + 1 次阅读状态元数据核对；D1 8 条 / D2 14 条；命令耗时 448.4 ms / 239.4 ms；预览**不改业务文件**；0 模型调用、0 网络 |
| 裸列表的能力边界 | `topic show` 只读已收录条目（来源/标题/摘要/时间/ref）；**不带读者已读/收藏状态**（`hasReaderReadState=false`）、不含草稿、不含未读正文；K7（已读 4/未读 4、A3/B2 收藏未读）与草稿错误核对必须额外看阅读状态/草稿 |
| 配置障碍 | 无模型配置（`agent --dry-run --json` 退出 0 但 `engine=none,engineReady=false`；文本 dry-run 退出 2；真实提问退出 2 `MODEL_NOT_CONFIGURED`）；`panel --dry-run --json` 会启动守护进程且关闭后仍运行（未打开）；`assistant eval` 60 题中 **0 题含「专题」**；清洁 HOME `check --json` `initialized=false`（3 项任务 `not_ready`）；`evaluation/test_score.py` 在中文 Windows 默认 GBK 下 1 项 `UnicodeDecodeError`（工作副本补 UTF-8 后 8/8）；Python Playwright/Chromium 未安装、Edge CDP 走查超时，原型未在本机自动化重跑 |
| 缺权限 / 两臂范围不等 / 答案泄漏 反例 | 演练内全部检查通过；规则明确：缺权限或范围不等记环境问题/无效，不当作空结果或能力结论；观察员答案不入臂材料；正式试验 0/6、保留待验证 |
| 回退 | 仅保留未评估状态；未改 `observations.csv` / `unrun.json`；不改产品代码 |

## 1. 合成材料与可见范围

材料来自交接包 `evaluation/`（均为虚构）：

| 文件 | 内容 | 可见范围 |
| --- | --- | --- |
| `A-D1.json` | 2027-02-10：4 篇文章（A1/A4 **已读且有摘要**；A2/A3 **未读无摘要**；收藏 A1/A3；未读且收藏 A3）、4 条消息 M1–M4、5 行含错旧草稿 | 两臂 day1 + day2 可见 |
| `A-D2.json` | 2027-02-11：4 篇文章（B1/B4 已读有摘要；B2/B3 未读；收藏 B2/B4；未读且收藏 B2）、消息 M5–M6 | 两臂 day2 可见（D2 增量） |
| `B-only.json` | 账号 B：1 篇文章（已读）+ 1 条消息 M-乙1 | 仅账号 B 隔离检查，**A 臂不可见** |
| `observer-only.json` | 观察员答案 K1–K8（时间/预算/规则更正/截止与签到/海报/热饮/已读状态/300 元报价边界） | **仅观察员/评分**，不进臂材料、不进模型上下文 |

- 统计：A 材料 8 篇文章（已读 A1/A4/B1/B4；未读 A2/A3/B2/B3；未读且收藏 A3/B2）、6 条消息；未读文章全部无 `excerpt`、已读文章全部有 `excerpt`（与 `evaluation/test_score.py` 断言一致）；观察员 8 条事实；B-only 1 篇 + 1 条。
- **两臂范围核对**：把手机率放入 `arm-in` / `arm-out` 的 day1、day2 目录，文件相对路径 + SHA-256 清单 **完全相等**（`armsEqual=true`）；`observerOnlyInsideArm=[]`、`bOnlyInsideArm=[]`。
- **答案泄漏检查**：在臂可见材料全文中检索 `K1…K8`、`observer-only`、`"k":`、`meets`、`decision` → **0 命中**；对 `observer-only.json` 的阳性对照 → K1/K2/K8 各 1 次命中（对照有效）。B-only 不在 A 臂目录。
- **材料设计观察（冻结前需确认）**：`A-D1.json` 的旧草稿已出现「待确认：热饮是否提供」「场地费 300 元已确认并计入预算」，而这两项事实在 `A-D2` 的 M6 才出现。它可作为「含错旧草稿（待核对输入）」理解；但它不属于 observer 答案泄漏（observer-only 未进入臂材料），也不能当作 D2 已提前可见。正式冻结任务卡前建议明确写「草稿是待核输入、本身含错」并固定两臂草稿版本，避免被理解为两臂范围不等。

### 反例与判定规则（必测）

| 反例 | 规则 | 演练结果 |
| --- | --- | --- |
| 缺权限 / 未初始化 | 清洁 HOME `check --json` 报 `initialized=false`、任务 `not_ready`；`topic show` 对不存在专题报 `TOPIC_NOT_FOUND`（exit 1）。缺权限时记录环境问题/暂停，不把读不到当作「没有内容」 | 已实测：不存在专题 exit 1 `TOPIC_NOT_FOUND`；清洁 HOME `configuration.initialized=false`、`nextSteps=["weflow-cli init","weflow-cli sessions --json"]`、messages/searchIndex/export 全 `not_ready` |
| 两臂范围不等 | 同一轮两臂的可见材料清单/哈希必须一致；不一致即无效或环境问题 | 清单哈希相等 `true`；day1/day2 范围按设计一致 |
| 答案泄漏 | observer-only/B-only 不得进入臂目录或上下文；臂材料中不得出现 K 标签/评分字段 | 臂内 0 命中（阳性对照有效）；observer/B-only 仅在独立目录 |

## 2. 配置障碍（实测）

在独立工作树、隔离 HOME（`_tools/tmp/handoff-rehearsal/home`）、合成专题与 `WEFLOW_DAEMON=0` 下：

| 检查 | 结果 | 含义 |
| --- | --- | --- |
| `node cli.cjs agent --dry-run --json` | exit **0**，`engine=none`，`engineReady=false`，`configured=false`，`shared={memory:true,scenes:true,quota:false,queue:false}` | JSON 预检退出 0 ≠ 可提问；无模型配置，内置助手臂无法无费运行 |
| `node cli.cjs agent --dry-run`（文本） | exit **2** | 文本/JSON 预检退出码不同 |
| `node cli.cjs agent "这次演练没有配置模型" --json` | exit **2**，`code=MODEL_NOT_CONFIGURED` | 无模型时真实提问被拒绝（未触发付费调用） |
| `node cli.cjs panel --dry-run --json` | `shell=none`，`willStartDaemon=true`，`keepsRunningAfterClose=true`，`daemonRunning=false` | 打开面板可能启动常驻守护进程且关窗后继续运行；演练不打开面板/不启动常驻服务 |
| `node cli.cjs assistant eval --list --json` | **60** 题；含「专题」**0** 题；routing 29 / honesty 14 / multi 7 / memory 3 / privacy 3 / answer 2 / robustness 2 | 现有评测题面无专题夹具，不能以评测题替代跨日专题验证 |
| 清洁 HOME `node cli.cjs check --json` | exit 0，`success=true`，`configuration.initialized=false`；`nextSteps=["weflow-cli init","weflow-cli sessions --json"]`；tasks messages/searchIndex/export 均 `not_ready`；依赖 required/optional 均 present | `success=true` 只是诊断执行成功；清洁环境无真实数据/未初始化 → 不能进入真实数据臂 |
| 外部/内置两臂 | 内置助手无模型；外部 DSH 不在本仓库、未配置；**两臂均未执行** | 本轮只做「裸 `topic show` + 人工核对」确定性路径，不把它冒充内/外对照 |
| `evaluation/test_score.py`（原包） | Windows 中文默认 GBK 下 `test_material` 报 `UnicodeDecodeError`（0xa4）；其余 7 项 ok | 包材料在 Windows 的编码兼容缺口；工作副本仅给两处 `read_text()` 补 `encoding='utf-8'` 后 **8/8 OK**；原件未改 |
| `verification/ui.py` / 设计样稿 | Python `playwright` 未安装、`chromium` 不在 PATH；Edge headless CDP 连接在本机超时 | 未在本机自动化重跑原型；样稿 `design/preview.html` 源码确认 7 个状态（normal/start/empty/partial/zero/denied/offline）；交接包 Linux 记录 `ui.py` 7 状态通过；样稿只是交互概念稿，不是产品功能 |

> 附：交接包验证脚本原按 POSIX/UTF-8 编写；Windows 复跑时工作副本仅补 Windows 系统环境变量与 `encoding='utf-8'`（见 [T00 基线记录](./2027-01-02-agent-handoff-baseline.md) §3），原包 `SHA256SUMS` 39/39 保持通过。

## 3. 内部走查：裸 `topic show` + 人工核对

在隔离输出根构造合成专题 `春季旧书交换市集筹备`（items 仅含 `source/title/text/when/ref/why`，不塞入读者 `read/starred` 状态，模拟 `topic show` 的真实可见面）：

- Day1（2027-02-10）：4 条消息 M1–M4 + 4 篇文章 A1–A4 = **8 条**；Day2 追加 B1–B4、M5–M6 = **14 条**。
- 命令：`node cli.cjs topic show "春季旧书交换市集筹备" --json`（隔离 HOME/`WEFLOW_OUTPUT_DIR`，不写真实数据、不联网、不调用模型）。

| 观察 | Day1 | Day2 |
| --- | --- | --- |
| exit / total / newCount | 0 / 8 / 8 | 0 / 14 / 14 |
| 返回条目 / 来源 | 8 / `article`、`chat` | 14 / `article`、`chat` |
| 命令耗时 | 448.4 ms | 239.4 ms |
| 预览前后专题文件 SHA-256 | 不变（`day1FileUnchangedByPreview=true`） | —（预览不消费未读） |
| `ref` 是否带读者 `read/starred` | **否**（`hasReaderReadState=false`） | 否 |
| 未读文章正文 | A2/A3 仅标题、无正文（无摘要字段） | B2/B3 同 |
| 不存在专题 | exit 1，`code=TOPIC_NOT_FOUND`，`success=false` | — |

**材料可见范围（裸 `topic show` 视角）**

| 材料 | 可见 | 不可见 / 需另行核对 |
| --- | --- | --- |
| 消息 M1–M4（D1）、M5–M6（D2） | 标题（说话人+编号）、正文、时间 | — |
| 文章 A1–A4/B1–B4 | 标题、来源、日期；已读文章带摘要；未读文章无摘要/正文 | **读者已读/未读/收藏状态**（K7）、全文、原文链接正文 |
| 旧草稿 5 行 | —（不在专题里，需人工带入） | 草稿本身（含错） |
| 账号 B 材料、观察员答案 | — | 全程不可见（隔离目录） |

**人工核对计数（合成材料，非模型输出）**

- 旧草稿共 5 行；能核对出的问题：
  1. 冲突：草稿「入场费 10 元/人、每人限 2 本」与 A1 摘要「入场免费、不限量、每人可带 1–5 本」冲突（K3）；
  2. 冲突：草稿「场地费 300 元已确认并计入预算」与 M6「300 元只是参考、先别写进纪要，等负责人确认」冲突（K8）；
  3. 不实：草稿「已读完全部 8 篇」与实际已读 4 / 未读 4 冲突（K7，需阅读状态元数据）；
  4. 缺失：草稿未写旧书收集截止 2/12 18:00、签到只统计人数不登记联系方式（K4，D2 M5/B4）。
- 与观察员答案对应：K1（M2 时间地点）、K2（M3 预算 200）、K5（M4 海报）可从 D1 条目直接核对；K4/K6 来自 D2（M5/M6）；K7 需要阅读状态/收藏元数据；K3/K8 需要草稿×来源摘要/原话对照。
- **步骤数**：`2` 条本地命令（`topic show` ×2）+ `2` 轮人工核对（D1、D2）+ `1` 次阅读状态/收藏元数据核对（`topic show` 不提供）= **5 个步骤**；模型调用 **0**、联网 **0**。
- 结论：只读列表能覆盖“找到已收录线索、核对消息/摘要与草稿冲突”的大部分工作，但**不能单独完成** K7（读者读态）与“未读不得引用正文”的边界确认；`topic show` 是首屏列表/核对入口，不等于完整核对流程。此结论支持「先保留确定性列表 + 人工核对，再验证受限核对是否值得」，不支持直接宣称内置助手或新面板已可用。

## 4. 正式试验状态与未做

- **正式 6 人交叉试验未运行**：外部有效参与者 **0/6**、预算未确认、模型未配置；`evaluation/observations.csv` 保持 12 行空模板（`valid` 空白）、`evaluation/unrun.json` 仍为 `recorded_people=0 / valid_pairs=0 / decision="保留待验证"`。不把本次内部演练当作用户结果。
- 未做：真实模型/付费模型对照、内置 vs 外部 DSH 两臂实跑、真实微信数据、B 账号隔离实测（仅材料隔离检查）、真机/Electron 面板、原型自动化重跑、T02/T05/T06–T09/T11/T12。
- 回退：本项只新增记录（工作区 `_tools/tmp/handoff-rehearsal/` 与 T00/T10 文档），产品/评测空表未改；维持未评估状态。
