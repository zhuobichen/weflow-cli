# Project State

> 当前态快照（只保留“现在是什么样”）。历史过程、已修 bug 的故事与旧实测日志见 git 历史、[DECISIONS.md](./DECISIONS.md) 与 [archive](./archive/)。最近更新：2027-01-02。

## 1. 平台支持矩阵

| 平台 | 核心读取/密钥 | 已验证范围与限制 |
| --- | --- | --- |
| **Windows** | 微信 4.x（NT）与 3.x（WCDB）均支持；`dbkey`/口令捕获/内存扫描/`dbkey --scan`/`keyProviders` 可用 | 主战场。`WECHAT_VERIFIED` 微信 **4.2.1.11**（2026-12-03，26/26 库命中并逐库只读实开读表）。9 套核心链路、MCP、面板、阅读器、年报均有真机记录 |
| **macOS** | 微信 4.2.1 可读：`dbkey --scan-macos --save` 实测 20/21 库密钥，`sessions`/`messages` 真实数据；`capture-passphrase` 对旧版可用 | 真机（Intel / Ventura 13.7.8）**无自动提取密钥路径**；4.2.1 上 `capture-passphrase` 的 lldb 断点不触发（关闭 SIP 也不行）；V2 图片密钥 `not-calibrated`；详见 [MACOS.md](./MACOS.md) |
| **Linux** | 微信 Linux 4.1.13.26（Ubuntu 24.04）读取打通；`capture-passphrase` 对 4.1.13.29 实测 20/20 库校验，`sessions`/`messages` 正常 | **已知限制：新登录不同步历史消息**（数据源不全，非解密 bug，见 [LINUX.md](./LINUX.md)）；部分 Windows 专属能力（`dbkey` 等）不可用或降级 |

## 2. 已验证微信版本

- **单一事实源**：`src/services/wechatCompat.ts` 的 `WECHAT_VERIFIED`（当前 **4.2.1.11**，`verifiedAt: 2026-12-03`），`capabilities --json` 与 `check` 均引用它。
- 4.2.1.11（2026-12-03，Windows 维护者机器）：`dbkey` 扫描 26/26 库命中 + 逐库只读实开读表成功；`sessions`/`messages` 实读真实数据。
- 其他平台验证版本：macOS 4.2.1（2026-12-05，Intel Ventura；`dbkey --scan-macos` 20/21 库密钥 + 实读）；Linux 4.1.13.26 / 4.1.13.29（2026-11-04 / 2026-12-17；捕获口令与只读实读）。
- 更低/未知版本：`check` 给出可判断的兼容判定；未知版本不承诺兼容。微信客户端行为更新会改变可读范围（见 [VERSION_METHODS.md](./VERSION_METHODS.md)）。

## 3. 当前已知未修限制（仍未修）

- **Linux 新登录不同步历史消息**：新扫码登录后本地只有新消息分片，历史缺失；属数据源不全。详见 [LINUX.md](./LINUX.md)。
- **macOS 4.2.1 无自动密钥路径**：`dbkey` 两条实现依赖 Windows；`capture-passphrase` 在 4.2.1 无法触发断点；V2 图片解密未标定。可用 `dbkey --scan-macos` 或跨机器口令，详见 [MACOS.md](./MACOS.md)。
- **4.2 公众号当日推送列表本地大幅减少**：本地库不再完整持久化推送列表；需 RSS 订阅/`feed_memory` 等路径补齐（D-140/D-143/D-144）。
- **合并转发（appmsg 19 `recorditem`）真实数据渲染未验证**：已有渲染器在空标签时返回 None；等一条真实合并转发样本。
- **朋友圈缓存图片与动态的对应**：目前按内容特征推断（`mediaFiles`/`mediaUnresolved` 如实报告），非外键级可靠关联。
- **`--json` 覆盖不完整**：部分低频命令仍只有文本输出；部分运行时错误路径未逐一实测（参数校验族已审计）。见 [AI_INTERFACE.md](./AI_INTERFACE.md)。
- **Issue #7（HTML 表情导出）与 #11（非 HTML 格式文档）**：修复已上线，仍等报告者复核；文档正文匹配只在单账号单机实测过（1,855 条文件消息，88.6% 解析）。
- **真实模型/多端验证边界**：真实模型行为评测（付费批量对照）未运行；真实微信通道 token 过期与重登已复现；多设备并发未验证。所有真实数据实测不得进入仓库。
- **发布状态**：**1.40.2 已发布**（npm `weflow-cli@1.40.2` + 平台包 `weflow-cli-wcdb-win32-x64@1.40.2` + GitHub Release `v1.40.2` + Official MCP Registry）。发布链路备注：1.40.0 的 tag 曾因 TypeScript tests 失败、从未上 npm；D-276/D-277 + WP1–WP5 以 1.40.1 重发，1.40.2 补上 `vendoredScripts` 清单与 CI 夹具两处回归。**仓库 secret `NPM_TOKEN` 目前缺失**，tag 触发的 Release 会在 npm publish 步骤失败，需在仓库 Settings 里补该 secret 才能恢复全自动发布。

## 4. 活跃硬约束

- **对微信数据库一律只读**：无 `-wal` 时 `immutable` 直读，有 `-wal` 时读临时副本；不写原库。
- **本地优先 / 出网显式**：原始数据默认留在本机；联网/云端 AI 只在显式工作流按隐私档位发送。`ask` 是离线取证轻路径；`agent`/`assistant` 走模型与工具，共享记忆/场景，配额与队列为进程内。`vault promote ideas/all` 默认不调模型，AI 需 `--with-ai`。
- **助手默认拒绝**：白名单为空时拒绝所有来信；群聊须显式群白名单 + 发送者白名单 + @（默认）；面板为回环 token + HttpOnly cookie + 一次性口令；`agent`/面板/微信共用 `AssistantService` 编排，入口差异在 `assistantOrchestration.ts`。
- **MCP 不是纯只读**：`capabilities.safety.mcpDefaultReadOnly=false`；2 个本地写文件工具（`export_chat`、`topic_scan`）、5 个需 `confirm:true` 的云端工具（`search_chats`、`who_owes_reply`、`search_semantic`、`draft_reply`，以及仅在语义兜底一步上闸的 `search_knowledge`）、9 个 `openWorldHint=true` 工具（含 `search_knowledge` 在配置 `dashscopeApiKey` 时可把查询词发给 DashScope）。`annotations` 只是提示，不替代确认门与权限检查；`save_memory`/`set_todo_status`/提权/任意文件读取不在 MCP 面。
- **MCP/助手工具面**：当前 **43 local tools**，`all 43 tool branches` 有回归覆盖；MCP 暴露 47 项（派生 35 + 手写 12）。MCP 无“问助手”入口，不消耗助手配额、不写助手记忆。
- **确认门与退出码**：有副作用的机器调用先 `--dry-run --json` 预览再 `--yes`/`confirm:true`；退出码 `0` 成功、`1` 运行失败、`2` 命令未执行、`130` 用户取消。`--json` 只增字段不删/不改语义。
- **本地 HTTP**：面板 8766、只读 API 8791、MCP HTTP 8790 只绑回环；共用 `src/core/localHttp.ts`（Host/Origin 防 DNS 重绑定、有界关闭、优雅关闭）；`daily-server` 8765 仅本机、`/proxy` 仅公众号图片域并固定公网 IP；直接启动 `fav_server.py` 可加 `--token`（默认关闭）。
- **安全与边界**：不把数据库、密钥、token、wxid、聊天正文、导出/记忆、真实路径写入代码/文档/测试/Issue/提交；不实现客户端自动化、协议绕过或隐式提权；插件只能以独立进程 MCP 方式接入，无进程内插件加载器。
- **Agent 版本**：`agentVersion` 独立于包版本（当前 1.6.1）；提示词/工具/记忆/守卫/编排行为变化必须 bump 并写 `AGENT_ITERATIONS.md` 与提交信息。
- **本机面板专题预览只读边界（D-303；第三批已推送 master，未发版）**：本机模式新增“专题”入口与 `POST /api/local/topics`；仅本机凭据 + Host/Origin + `X-Weflow-Target: local` + `application/json`，参数只接受 `{}` 或 `{id,unread}`，ID 必须与后端结果一致；只读 `topic list`/`get_topic`，不扫描、不传 `--new`、不消费未读、不调用模型/记忆桶/远程，响应只经字段白名单投影（不含 ref/why/key/路径/联系人/底层错误），并发上限 2；预览的只读保证不延伸到发送之后。Agent 版本保持 **1.6.1**；直连路线旧数据来源覆盖显示未知、待办显示“当前状态待核”。
- **依赖与运行环境**：Node **>= 24.0.0**（Node 24 LTS，维护至 2028-04-30；CI 主 job `node` 为 Node 24 全量，**Node 26 为非阻塞前瞻子集**；**Node 22 上游 EOL 2027-04-30，经负责人指示已于 2027-01-01 提前退出支持**——WF27-11 提前执行；最后验证版本 22.13.1 / 22.22.1，最后支持 Node 22 的发布是 1.40.2；安装脚本/Release/Docker 均 Node 24；push 后 CI run 53096107189 9/9 jobs 全绿（Node 24 在 ubuntu/windows/macos 全量通过））；Python **>= 3.11**（**3.12 为主用/推荐**，CI 的 `python`/`windows`/`linux-write-path`/`macos` 与 Release 主用 3.12；**3.13 已测 Windows/Linux 原生依赖，CI 为非阻塞预览（push 后 CI run 53006697231 已通过）**；3.11 为旧环境、保留 `python311-legacy`，上游 2027-10 结束维护后按 WF27-22 退出步骤退出；3.10 自 2026-10-01 结束上游维护且锁文件 `numpy==2.3.5` 要求 ≥3.11，已不支持）；`tsx` 4.23.18 起 Node 26 开发加载无 DEP0205 警告（D-277）。Python 依赖由三份平台锁文件固定（`requirements-lock-win/linux/macos.txt`），`weflow-cli setup`、CI 与 Release 共用；CI 含 `windows-latest` 核心子集 job（D-279）、Node 24 主用 / Node 26 前瞻 / Python 3.12 主用 / 3.11 旧环境 / 3.13 预览（D-286、D-296、D-300）。

## 5. 1.40.x 改动摘要（1.40.2 已发布；其后 D-283–D-303 已推送 master，未打 tag / 未发下一版本）

> 发布状态：本节的 1.40.0–1.40.2 内容已随 **1.40.2** 发布；D-283（命令面可见性分层）、D-284（bench-startup + 编译缓存）、D-285（重型脚本领域子包）、D-286 与 2027-01 基线（WF27-01～03）、D-287（WF27-06/07/09）、D-288（WF27-05/08 试验）、D-289（WF27-08 MCP v2 落地）、D-290（WF27-13 结构化结果试点）、D-291（WF27-14 读取范围与接入安全审计）、D-292（WF27-15 本地 HTTP 双代）、D-293（WF27-16 恢复演练与发布身份评估）、D-294（WF27-18 本地阅读器与邮件回归）、D-295（WF27-21 偏好与账号隔离回归）、D-296（WF27-22 Python 升级与支持范围复核）、D-297（WF27-24 下游读取与旧版本兼容）、D-298（WF27-26 年报跨年回归）、D-299（WF27-28 年度发布演练）、D-300（WF27-11 退出过期运行时：Node 22 退出 / Node 24 下限）、D-301（2027 负责人/真宿主侧 13 项提前执行：真实证据优先，7 项因真人/预算/渠道/时间门控保持 🟡）以及 D-302（内置助手交接包第一批）、D-303（第三批面板专题预览，见下）是 `ac90220` 之后已推送 `master` 的提交（未打 tag / 未发版），待维护者决定下一版本号（演练建议 1.41.0）与是否发布。

- **1.40.0 源码标签（2026-12-31，c771d24）**：D-266–D-274 —— 品牌资产与 README 重构；内置日报阅读器 V2/V3 与日报邮件；旧功能重审（D-267）；harness V4（D-270/D-271）；Agent Harness 可靠性修复 A–F（D-272，agent-v1.4.0）；命令输出与读取可靠性修复 A–D（D-273）；本地 HTTP 服务治理与助手编排收拢（WP6，D-274，含 issue #35）。
- **已并入 master（`03cf7e7` 起，已随 2027-01-01 squash 推送）**：D-275 本地选测/完整回归；D-276 Node 22 SQLite 按需加载、README 预览入口、CI pillow；D-277 `tsx` 4.23.18（Node 26 警告修复）与 `AI_INTERFACE` MCP 能力说明校正。
- **发布阻塞**：v1.40.0 的 Release 运行 52798180085 在 TypeScript tests 失败（Node 22 SQLite 实验性警告）；分支修复已本地/独立审核验证，待决定 1.40.0 重打 tag 或发 1.40.1。
- **WP1 文档分层归档（D-278）**：DECISIONS 按百位分卷、CHANGELOG/AGENT_EXPERIMENTS 归档、OPERATIONS 场景分卷、PROJECT_STATE 重写为当前态快照、历史路线稿移入 `docs/archive/`，并加行数上限与聚合守卫。
- **WP2 Windows CI 与三平台依赖锁定（D-279）**：CI 新增 `windows-latest` job（核心 Node/Python 子集，本地 Windows 11 实测通过后写入）；新增 `requirements-lock-linux/win/macos.txt`，`setup`、CI、Release 统一从锁文件安装；`dependency_declared_test.py` 校验三份锁覆盖总表且版本一致，`release-workflow.test.ts` 钉住 workflow 走锁文件与 windows job 存在。
- **WP3 npm 包瘦身与 WCDB 平台包拆分（D-280）**：主包去掉 `src/`、`bin/`、`mcp-server/`、`dist` 的 `.d.ts`/`.map`、非运行期 docs/大图与 `logo.png`；14 MB WCDB 原生库移到可选平台包 `weflow-cli-wcdb-win32-x64`（`os: win32`、`cpu: x64`），`getDllPath()` 自动从可选包回退解析；`release.yml` 先发平台包再发主包。平台包名为无 scope 的 `weflow-cli-wcdb-win32-x64`（原 `@weflow-cli/...` 因 npm org 不可用而改名），已单独发布 `1.40.1`；主包以 registry 版 `optionalDependencies` 引用、**不声明 npm workspaces**（workspace 链接会让非 Windows 的 `npm ci` 报 EBADPLATFORM）。`npm pack` 最终 6.39 MB / 608 文件（较改造前 16.31 MB 降 60.8%，较指南基线 16.99 MB 降 62.4%）；空 prefix 全局安装后 `--version`/`--help`/`check --json`/`capabilities --json`/MCP 47 工具握手全部通过。
- **WP4 收尾·脚本子包（D-285，1.40.2 之后）**：`generate_html`/`biz_daily` → `scripts/daily/`、`semantic_search` → `scripts/search/`、`export_chat_html` → `scripts/export/`，原路径保留薄转发壳（`runpy` 执行 / `import` 返回实现模块）；`nt_decrypt.py` 因 vendored 拷贝集 ≤10 文件仍留顶层；所有扫 `scripts/` 源码的守卫改递归、`project_graph.py` 纳入领域子包（顶层 god-file 5→1），新增 `test/script_shims_test.py`；`project-graph --json` 模块 289→323、边 799→1003。
- **WP4 收尾（D-283/D-284，1.40.2 之后）**：命令面可见性分层——`--help` 首屏三组之后新增「维护与进阶」分组（14 个低频/探针/内部评测/迁移入口），`docs/COMMANDS.md` 的「导入与维护」改为「维护与进阶」并移到安全分组之后，83 个顶层命令零增删；新增 `scripts/bench-startup.py` 同机启动基准（可与旧 checkout 交替配对），`cli.cjs` 启用 Node 编译缓存抵消拆分开销：WP4 前基线（`dee01be`）vs 当前（n=25）`--help` 124.7→126.5ms（+1.4%）、`sessions --json` 124.6→124.0ms（-0.5%）、`--version` 32.2→32.1ms，Python `import _utils` 65.3→66.0ms、`promises --help` 85.1→82.7ms；空缓存首跑完整入口 249.7ms（一次性 +~120ms，之后每次 −~10ms）。
- **WP4 CLI/巨石结构治理（D-281）**：`bin/weflow-cli.ts` 7,851→218 行（83 个内联命令迁入 24 个新域文件，共 57 个域文件；helper→`cliRuntime.ts`、菜单→`cliMenu.ts`）；`wcdbCore.ts` 按层拆为 binding/query/media/compat，`assistantService.ts` 拆为 context/loop/service，`scripts/_utils.py` 拆出 `scripts/common/{formatting,paths,io_atomic}.py` 并保留 re-export。顶层 `--help` 与拆分前逐字节一致；204 个命令节点的 BFS `--help` 对比 diffs:0；最终全量 Node 1877 项（1865 pass / 1 fail daemon-ipc 既有 Windows 清理 EPERM / 11 skipped）、Python 2165 pass / 4 skipped；重型 Python 脚本暂留原路径。
- **WP5 Python 桥接与冷启动（D-282）**：`pythonBridge` 无 stdin 用 `ignore`、超时同步 `taskkill /T /F`（POSIX 进程组）收整棵进程树；`semantic_search.py` 向量冷查询改只读 `mmap` 并在 Windows 替换前释放句柄，输出新增可选 `meta: {vectorUsed, reranked, degraded, degradeReason}`；新增 `cliErrorSurface.ts` 机器模式 JSON 兜底（输出不可写等启动/异步异常也整份可解析、不泄露路径）；五类 `--json` 失败场景与 mmap/meta 测试通过；常驻 worker 评估后暂不启用（冷启动 37–117 ms）。
- **2027 年度计划（D-286–D-301，已推送 master，未发版）**：1–3 月基线/迁移/SDK v2 双代（WF27-01～03、05、06/07/09、08）与 5 月两项——结构化结果试点（WF27-13，D-290）与读取范围/接入安全审计（WF27-14，D-291：`search_knowledge` MCP 语义兜底加 `confirm:true` 门、`export_messages` 全坏分片回结构化 `failure`、`search_messages` 分页说明、`search_articles` 零命中/分页区分）、本地 HTTP 双代（WF27-15，D-292：`isLegacyRequest` 路由保留旧 JSON 响应 + `createMcpHandler` modern 腿）、恢复演练/发布身份评估（WF27-16，D-293：导出原子写失败保留旧文件、纯标准库 `scripts/export/readback.py` 回读、不推送发布演练；当前 npm 发布依赖 `NPM_TOKEN` 且该 secret 未配置，可信发布 OIDC 条件只评估未改配置）、本地阅读器/邮件回归（WF27-18，D-294：三宽度/已读文字+图形/回退保留/关图与失败占位/减少动画/原文入口，列表小图失败兜底）与偏好/账号隔离回归（WF27-21，D-295，agent-v1.6.0：用户拒绝记忆时 save_memory/自动抽取不落盘、记忆切换/清空单账号与提权/授权变更即时生效/多入口同桶与 MCP 独立桶）；Python 升级与支持范围复核（WF27-22，D-296：最低门槛 3.10→3.11、3.12 为主用/CI/Release、3.13 Windows 干净 venv 原生依赖与全量验证、3.11 退出步骤与回滚说明）；下游读取与旧版本兼容（WF27-24，D-297：两份合成离线样本 `examples/downstream/samples/{format-read,coverage-gap}`、零依赖独立消费者 `consume_export.{py,mjs}`、`readback.py` 增加 completeness/gaps/fieldGaps、缺字段标未知不猜、升级/回滚回放与恢复路径；Windows+Linux 清洁目录一致，macOS/历史 npm 版本/真实数据未验证）；年报跨年回归（WF27-26，D-298：六套版式同口径、空年、时区边界含收藏分桶 `--tz` 修复、资料缺口与旧 CSS 告警、海报 Canvas 隐私/故事遮罩、隐藏姓名真实 HTML 仍含数据警示与合成素材规则、手机静态检查；真实手机与海报人工检查留 WF27-27）；年度发布演练（WF27-28，D-299：三处公开版本 1.40.2 一致、本地 34 提交领先 `v1.40.2-34-g055e49f` 不能同号再发；临时副本候选 `1.41.0-rc.1` 干净打包 636 文件/6,499,620 B、空 prefix 安装、MCP 47 工具、离线年报、回滚 1.40.2 与平台包残留清理；`release.yml` 补 `mainOpt`/`lockRootOpt`；当前不建议直接发布——NPM_TOKEN 空/可信发布未迁移/版本+CHANGELOG 未定稿/负责人项未完成）；退出过期运行时（WF27-11，D-300，经负责人指示 2027-01-01 提前执行：Node 22 退出、engines/REQUIRES `>=24.0.0`、CI 主 job Node 24 全量并合并旧 node24 对照、Release/Docker/安装脚本全 Node 24、node26-preview 保持非阻塞；最后验证 Node 22.13.1/22.22.1，最后支持发布 1.40.2；SETUP/UPGRADING 迁移与回退；OIDC 运行时前置满足、Trusted Publisher 仍待负责人；已推送 `88b2bc4`，push 后 CI run 53096107189 9/9 jobs success；未发布）；负责人/真宿主侧 13 项（WF27-04/06/07/10/12/17/19/20/23/25/27/29/30，D-301，2027-01-01 提前执行）：WF27-06 Claude Code 2.1.358/Codex 0.180.0 手动+自动 Skill 选择；WF27-23 Windows 本机+腾讯云 Ubuntu 24.04（Node 24）复查、macOS 无真机未验证；WF27-25 仓库公开复现文章（仅合成）；WF27-27 年报合成说明/回仓库入口/390px 无头 Edge/Agent 海报目检（真机与人类签字待负责人）；WF27-29 35.08s 年报演示视频（未发布）；WF27-10/17/30 快照复盘；WF27-04/07/12/19/20 完成试用登记/观察表/两入口实测/工具对照离线契约/5 人与 6 人任务包，外部试用 0 人、预算未确认 0 次付费调用；当前 **23 ✅ / 7 🟡 / 0 ⬜**；已推送 `37a71cc` + `0476b12`，push 后 CI run `53102758505`（head `0476b12`）9/9 jobs success（首次 run `53102100442` 因 doc-links 断链失败，修复后全绿）；进度与证据见 `docs/ops/2027-plan-progress.md`、`docs/ops/2027-14-read-range-access-audit.md`、`docs/ops/2027-22-python-support-review.md`、`docs/ops/2027-24-downstream-compat.md`、`docs/ops/2027-26-annual-report-year-boundary.md`、`docs/ops/2027-28-annual-release-drill.md`、`docs/ops/2027-11-node22-exit.md`、`docs/showcase/export-readback-experiment.md`、`docs/ops/2027-06-skill-host-validation.md`、`docs/ops/2027-23-three-platform-review.md`、`docs/ops/2027-30-annual-review.md` 等（完整清单见 tracker）。
- **内置助手第三批·面板专题预览（2027-01-02 已合入 master 并推送，未发版；D-303）**：从 `f144256` 直连应用 `patches/01-topic-api` + `02-topic-panel`（13 文件 +657/−3；未应用 `optional/phase2`，不含本地第二批 T02/T05）；`resources/panel` 新增专题入口/列表/搜索/未读/草稿保护/填入提问框，`src/panel/topicPreview.ts` 只读投影，`ARCHITECTURE.md` 测试文件数 408（232 TS / 176 Python）。验证：定向 260/260、`test:focus -- panel` 249/249、全量 Node 1947（1935 pass / 1 既有 Windows `daemon-ipc` EPERM / 11 skip）、全量 Python 2215 OK（skipped=5）、Chromium 直连回放两口径（12/14 次预览请求，6 份合成专题 SHA 不变）与 `preview_ui` 均 PASS；推送后 CI：首轮 run `53253279886`（head `3fce2ee`）8/9，`node` job 因文档误引未合入批次决定号被 `decision-refs` 拦截；文档修复 `fdc48aa` 重推后 run `53254052211`（head `fdc48aa`）**9/9 全绿**。真实 Electron/平台验收（QA 22/23）与组合路线（QA 05/06）未做。详见 [第三批交付记录](./ops/2027-01-02-panel-topics-phase3-report.md)。
- **工作树 WIP（用户既有，未提交）**：`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`（`py.exe → pyw.exe` 防 Windows Terminal 弹窗）。

## 相关文档

- 架构与数据流：[ARCHITECTURE.md](../ARCHITECTURE.md)
- 决策与理由：[DECISIONS.md](./DECISIONS.md)（历史卷 [D-001–D-100](./decisions/D-001-100.md) / [D-101–D-200](./decisions/D-101-200.md)）
- 操作与排障：[OPERATIONS.md](../OPERATIONS.md)（分卷在 [docs/ops/](./ops/)）
- 安全与报告：[SECURITY.md](../SECURITY.md)
- MCP 工具面与边界：[MCP.md](./MCP.md) · AI 接入：[AI_INTERFACE.md](./AI_INTERFACE.md) · 助手：[AGENT.md](./AGENT.md)
- 已验证方法 × 微信版本：[VERSION_METHODS.md](./VERSION_METHODS.md) · [LINUX.md](./LINUX.md) · [MACOS.md](./MACOS.md)
- 联系人库结构笔记：[CONTACT_DB_SCHEMA.md](./CONTACT_DB_SCHEMA.md) · 路线：[ROADMAP.md](./ROADMAP.md) · 发布记录：[CHANGELOG.md](../CHANGELOG.md)
- 历史归档：[docs/archive/](./archive/)（NEXT_ACTIONS、JEV/DeepSeek 施工稿、旧 CHANGELOG、Agent 实验过程）
