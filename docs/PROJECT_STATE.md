# Project State

> 当前态快照（只保留“现在是什么样”）。历史过程、已修 bug 的故事与旧实测日志见 git 历史、[DECISIONS.md](./DECISIONS.md) 与 [archive](./archive/)。最近更新：2026-12-31。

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
- **MCP 不是纯只读**：`capabilities.safety.mcpDefaultReadOnly=false`；2 个本地写文件工具（`export_chat`、`topic_scan`）、4 个需 `confirm:true` 的云端工具（`search_chats`、`who_owes_reply`、`search_semantic`、`draft_reply`）、9 个 `openWorldHint=true` 工具（含 `search_knowledge` 在配置 `dashscopeApiKey` 时可把查询词发给 DashScope）。`annotations` 只是提示，不替代确认门与权限检查；`save_memory`/`set_todo_status`/提权/任意文件读取不在 MCP 面。
- **MCP/助手工具面**：当前 **43 local tools**，`all 43 tool branches` 有回归覆盖；MCP 暴露 47 项（派生 35 + 手写 12）。MCP 无“问助手”入口，不消耗助手配额、不写助手记忆。
- **确认门与退出码**：有副作用的机器调用先 `--dry-run --json` 预览再 `--yes`/`confirm:true`；退出码 `0` 成功、`1` 运行失败、`2` 命令未执行、`130` 用户取消。`--json` 只增字段不删/不改语义。
- **本地 HTTP**：面板 8766、只读 API 8791、MCP HTTP 8790 只绑回环；共用 `src/core/localHttp.ts`（Host/Origin 防 DNS 重绑定、有界关闭、优雅关闭）；`daily-server` 8765 仅本机、`/proxy` 仅公众号图片域并固定公网 IP；直接启动 `fav_server.py` 可加 `--token`（默认关闭）。
- **安全与边界**：不把数据库、密钥、token、wxid、聊天正文、导出/记忆、真实路径写入代码/文档/测试/Issue/提交；不实现客户端自动化、协议绕过或隐式提权；插件只能以独立进程 MCP 方式接入，无进程内插件加载器。
- **Agent 版本**：`agentVersion` 独立于包版本（当前 1.4.0）；提示词/工具/记忆/守卫/编排行为变化必须 bump 并写 `AGENT_ITERATIONS.md` 与提交信息。
- **依赖与运行环境**：Node >= 22.13.0；Python >= 3.10（3.11 为主力 CI）；`tsx` 4.23.18 起 Node 26 开发加载无 DEP0205 警告（D-277）。Python 依赖由三份平台锁文件固定（`requirements-lock-win/linux/macos.txt`），`weflow-cli setup`、CI 与 Release 共用；CI 含 `windows-latest` 核心子集 job（D-279）。

## 5. 未发布改动摘要（相对 npm 1.39.0）

- **1.40.0 源码标签（2026-12-31，c771d24）**：D-266–D-274 —— 品牌资产与 README 重构；内置日报阅读器 V2/V3 与日报邮件；旧功能重审（D-267）；harness V4（D-270/D-271）；Agent Harness 可靠性修复 A–F（D-272，agent-v1.4.0）；命令输出与读取可靠性修复 A–D（D-273）；本地 HTTP 服务治理与助手编排收拢（WP6，D-274，含 issue #35）。
- **已并入本地 master（`03cf7e7` 起，未 push）**：D-275 本地选测/完整回归；D-276 Node 22 SQLite 按需加载、README 预览入口、CI pillow；D-277 `tsx` 4.23.18（Node 26 警告修复）与 `AI_INTERFACE` MCP 能力说明校正。
- **发布阻塞**：v1.40.0 的 Release 运行 52798180085 在 TypeScript tests 失败（Node 22 SQLite 实验性警告）；分支修复已本地/独立审核验证，待决定 1.40.0 重打 tag 或发 1.40.1。
- **WP1 文档分层归档（D-278）**：DECISIONS 按百位分卷、CHANGELOG/AGENT_EXPERIMENTS 归档、OPERATIONS 场景分卷、PROJECT_STATE 重写为当前态快照、历史路线稿移入 `docs/archive/`，并加行数上限与聚合守卫。
- **WP2 Windows CI 与三平台依赖锁定（D-279）**：CI 新增 `windows-latest` job（核心 Node/Python 子集，本地 Windows 11 实测通过后写入）；新增 `requirements-lock-linux/win/macos.txt`，`setup`、CI、Release 统一从锁文件安装；`dependency_declared_test.py` 校验三份锁覆盖总表且版本一致，`release-workflow.test.ts` 钉住 workflow 走锁文件与 windows job 存在。
- **WP3 npm 包瘦身与 WCDB 平台包拆分（D-280）**：主包去掉 `src/`、`bin/`、`mcp-server/`、`dist` 的 `.d.ts`/`.map`、非运行期 docs/大图与 `logo.png`；14 MB WCDB 原生库移到可选平台包 `weflow-cli-wcdb-win32-x64`（`os: win32`、`cpu: x64`），`getDllPath()` 自动从可选包回退解析；`release.yml` 先发平台包再发主包。平台包名为无 scope 的 `weflow-cli-wcdb-win32-x64`（原 `@weflow-cli/...` 因 npm org 不可用而改名），已单独发布 `1.40.1`；主包以 registry 版 `optionalDependencies` 引用、**不声明 npm workspaces**（workspace 链接会让非 Windows 的 `npm ci` 报 EBADPLATFORM）。`npm pack` 最终 6.39 MB / 608 文件（较改造前 16.31 MB 降 60.8%，较指南基线 16.99 MB 降 62.4%）；空 prefix 全局安装后 `--version`/`--help`/`check --json`/`capabilities --json`/MCP 47 工具握手全部通过。
- **WP4 CLI/巨石结构治理（D-281）**：`bin/weflow-cli.ts` 7,851→218 行（83 个内联命令迁入 24 个新域文件，共 57 个域文件；helper→`cliRuntime.ts`、菜单→`cliMenu.ts`）；`wcdbCore.ts` 按层拆为 binding/query/media/compat，`assistantService.ts` 拆为 context/loop/service，`scripts/_utils.py` 拆出 `scripts/common/{formatting,paths,io_atomic}.py` 并保留 re-export。顶层 `--help` 与拆分前逐字节一致；204 个命令节点的 BFS `--help` 对比 diffs:0；最终全量 Node 1877 项（1865 pass / 1 fail daemon-ipc 既有 Windows 清理 EPERM / 11 skipped）、Python 2165 pass / 4 skipped；重型 Python 脚本暂留原路径。
- **WP5 Python 桥接与冷启动（D-282）**：`pythonBridge` 无 stdin 用 `ignore`、超时同步 `taskkill /T /F`（POSIX 进程组）收整棵进程树；`semantic_search.py` 向量冷查询改只读 `mmap` 并在 Windows 替换前释放句柄，输出新增可选 `meta: {vectorUsed, reranked, degraded, degradeReason}`；新增 `cliErrorSurface.ts` 机器模式 JSON 兜底（输出不可写等启动/异步异常也整份可解析、不泄露路径）；五类 `--json` 失败场景与 mmap/meta 测试通过；常驻 worker 评估后暂不启用（冷启动 37–117 ms）。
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
