# MCP SDK v1→v2 升级试验与 stdio 双代原型（WF27-05 / WF27-08 试验）

> **2026-12-31 后续（WF27-15 / D-292）**：本地 HTTP 双代已按本文建议的 `isLegacyRequest` 手工路由落地（legacy 旧传输 JSON 响应不变 + modern `createMcpHandler`；`mcp-server/http.ts`、`test/mcp-http-dual-era.test.ts` 5 项）。下文第 1/4 条「HTTP 双代未完成」为试验当时状态，最终状态见 `docs/MCP.md` 协议支持表与 D-292。

> 日期：2026-12-31（Asia/Shanghai）。**2027-08 更新：该试验已在 `b355c66` 合入 master（见 D-289），下文"未合并/未改锁"为试验当时状态；合并后的最终证据以 `docs/DECISIONS.md` D-289 与 `docs/ops/2027-plan-progress.md` 为准。** 原试验分支：`experiment/mcp-sdk-v2`（`a357d44`，从 `efde6b8` 切出）；工作树 `_tools/tmp/wt-mcp-v2`。

## 依赖与版本差异（v1 → v2）

| 项 | v1 现状（master） | v2 试验（分支） |
| --- | --- | --- |
| 包 | `@modelcontextprotocol/sdk` 1.30.0（`^1.29.0`） | `@modelcontextprotocol/server@^2.6.0`、`@modelcontextprotocol/client@^2.6.0`、`@modelcontextprotocol/node@^2.1.3`（实测 2.6.0 / 2.6.0 / 2.1.3）；传递 `@modelcontextprotocol/core@2.6.0`、`@opentelemetry/api ~1.9.0` |
| zod | 现状安装 4.4.3（sdk 传递） | v2 要求 `zod ^4.2.0`；试验安装解析到 4.6.7（随 v2 依赖更新，未写入锁） |
| Node | `engines >=22.13.0` | v2 要求 >=20，现有 22.13 满足 |
| 解包体积（node_modules） | sdk 6.2 MB | server 8.6 + client 8.1 + core 1.7 + node 0.18 = **18.6 MB**（三者都进 dependencies；尚未评估打包/安装体积影响） |
| 协议 | 旧 `initialize` 握手，协商 2025-11-25；`server/discover` -32601 | `serveStdio` 按首个请求判代：旧 `initialize`（2025-11-25）+ 新 `2026-07-28`（`server/discover` + 缓存元数据） |

## 官方迁移要点（v2 迁移指南 / 2026-07-28 支持文档）

- v2 把单包拆成 server / client / core + 适配器（node / express / hono / fastify）；提供 `@modelcontextprotocol/codemod` 做机械改写：`npx @modelcontextprotocol/codemod@latest v1-to-v2 .`。
- 只升包不移入口 = 只服务 2025 时代客户端；两代要换入口：stdio 用 `serveStdio(() => buildServer())`（默认 `legacy: 'serve'` 兼容旧握手），HTTP 用 `createMcpHandler(factory)`（`legacy: 'stateless'` 默认兼容旧客户端）或 `isLegacyRequest` 分流。
- 低层 `Server`：`setRequestHandler(Schema, …)` 改成方法字符串（`'tools/list'`、`'tools/call'`、`'resources/list'` 等）；共享类型从 `@modelcontextprotocol/server` 导入；`NodeStreamableHTTPServerTransport` 取代旧 `StreamableHTTPServerTransport`（旧式入口仍只服务 2025 时代）。
- 现代请求的 `_meta` envelope 声明协议版本；`server/discover` 的 `supportedVersions` 列 modern 版本；`ttlMs`/`cacheScope` 只对 2026 时代请求返回。
- v1/v2 对象不能跨同一边界混用；建议先加 v2 并列、逐模块改、最后删 v1；大改在分支进行、失败可还原。
- 参考：<https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2>、<https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28>（2026-12-31 拉取；本机 SDK 2.6.0 实测与文档一致）。

## 试验做了什么（分支 `experiment/mcp-sdk-v2`，`a357d44`）

1. 从 `efde6b8` 切 worktree；`npm ci` 后 `npm install --no-save --package-lock=false @modelcontextprotocol/server@2.6.0 @modelcontextprotocol/client@2.6.0 @modelcontextprotocol/node@2.1.3`（未改 package-lock；注意 `--no-save` 同时把已装 `@modelcontextprotocol/sdk` 解析到 1.32.3、zod 到 4.6.7，与 master 锁 1.30.0 有漂移——正式合并时须重新生成锁并核对）。
2. codemod：`--dry-run` 报 **47 changes across 20 files**，无 `@mcp-codemod-error`；正式运行后 `git diff --stat` = 21 files changed、+65/−82（含下方手工补丁）；`tsc --noEmit` **0 错误**。
3. 手工补丁（`mcp-server/index.ts`）：
   - `Server` 构造选项加 `supportedProtocolVersions: ['2026-07-28','2025-11-25','2025-06-18','2025-03-26']` 与 `cacheHints`（`tools/list`: 60s public；`prompts/list` / `resources/list` / `resources/templates/list` / `server/discover`: 300s public）；
   - stdio 入口 `await buildServer().connect(new StdioServerTransport())` → `serveStdio(() => buildServer(), { onerror })`；
   - HTTP 保留 `NodeStreamableHTTPServerTransport`（codemod 改写；仅旧时代；双代 HTTP 留 WF27-15）；
   - codemod 删掉了 `mcp-server/index.ts` 顶部注释（正式合并时恢复）；`pluginService` 客户端改为 `@modelcontextprotocol/client`（默认走 legacy 握手，插件行为不变）。
4. 回归（实验工作树，Node v24.24.0，隔离 HOME/TEMP）：`test/mcp-protocol`、`mcp-tool-naming`、`mcp-http`、`assistant-tools` **32/32 通过**。

## 双代行为实测（Node v24.24.0，隔离 HOME/TEMP）

| 入口 | 结果 |
| --- | --- |
| 旧客户端（v2 `Client` 默认 `legacy`，等价 2025 握手） | `era=legacy`；`tools/list` **47** 个、首个 `wechat.search_articles`；`wechat.list_topics` 调用返回预期「还没有专题」文本 |
| 自动协商客户端（`versionNegotiation.mode='auto'`） | `era=modern`；47 工具、调用成功 |
| 固定新协议（`pin:'2026-07-28'`） | `era=modern`；47 工具、调用成功 |
| 原始 `server/discover`（带 `_meta` envelope：protocolVersion / clientInfo / clientCapabilities） | `result.supportedVersions=["2026-07-28"]`；capabilities `tools/resources/prompts`；带 instructions；`_meta["io.modelcontextprotocol/serverInfo"]={name:'weflow-mcp', version:'1.0.0'}` |
| 原始 `tools/list`（modern envelope） | 47 工具；`resultType:"complete"`、`ttlMs:60000`、`cacheScope:"public"`、`serverInfo {weflow-mcp, 1.0.0}` |
| 原始 `server/discover`（**不带** `_meta` 声明） | 被 `serveStdio` 判为 legacy 开场 → `-32601`（符合 SDK "无 claim 即 legacy" 规则；真实协商客户端会带 envelope） |

## 工具清单 / 命名 / 权限是否回退

- 47 个工具（派生 35 + 手写 12）、`wechat.*` 默认前缀、`WEFLOW_MCP_TOOL_SEP` 下划线映射：`mcp-tool-naming` 与 `mcp-protocol` 通过。
- `annotations` 语义与计数（2 写文件 / 4 云端需确认 / 9 openWorld）未变（仅 import 路径变化）；工具处理函数仍走原 `executeTool` / `PLUGIN_TOOL_PREFIX` / `wechat.` 分支，权限与确认门未改。
- 旧客户端仍可连接、列工具、调用只读工具。

## 风险 / 未完成（WF27-08 收尾清单）

1. **HTTP 双代**：当前 HTTP 仍只服务 2025 时代（`NodeStreamableHTTPServerTransport`）；需按官方指南改 `createMcpHandler(factory)`（`legacy:'stateless'`）+ 保留 `localHttp.checkLocalRequest` / Bearer / 回环限制，或用 `isLegacyRequest` 分流 → WF27-15（6 月）。
2. **锁与依赖**：master `package-lock.json` 仍锁 v1 1.30.0；合并前需重生成锁，核对 zod 4.6.7 / @opentelemetry/api / 解包体积（18.6 MB）与 `pack-contents`（新依赖是 dependencies，会装到用户侧）。
3. **全量回归**：只跑了 4 个 MCP 相关测试文件；合并前需全量 Node、`npm run build`、`npm pack --dry-run`、CI Node 22/24/26 与 Python 全套。
4. **支持表与文档**：`docs/MCP.md` 需更新「当前只走 2025-11-25」→「两代（2026-07-28 + 旧握手）」；`server/discover` 的 `supportedVersions` 只列 modern（SDK 行为），是否同时列 2025-11-25 需确认；`serverInfo.version` 仍 1.0.0。
5. **插件客户端**：`pluginService` 用 v2 client 默认 legacy；可选 `versionNegotiation: { mode: 'auto' }`，需单独验证。
6. **回退**：实验全在分支 `experiment/mcp-sdk-v2`（`a357d44`）与 `_tools/tmp/wt-mcp-v2`；master 未动。回退 = 删分支/工作树；正式合并若失败，`git revert` 单个合并提交即可回到 v1 锁。
7. **产品决定**：是否下线 `@modelcontextprotocol/sdk` 1.x、何时发版、迁移版本号（向后兼容可 1.2.0，客户端可见行为变化则 2.0.0）待负责人决定；本轮不发布。

## 建议的 WF27-08 顺序（下一轮）

1. 实验分支跑全量 Node 测试 + `npm run build` + 打包检查，记录通过/失败数；
2. 决策 HTTP：保持现有 HTTP 旧代回归；如时间允许改 `createMcpHandler` + `isLegacyRequest`；
3. 新增双代回归测试（旧 `initialize` / 新 `server/discover` + 缓存字段 / 旧客户端工具表与权限不回退 / 合成只读任务）；
4. 更新 `docs/MCP.md` 支持表、`docs/DECISIONS.md`、`docs/PROJECT_STATE.md`、`package-lock.json`；
5. 由维护者决定是否合并 master / push / 发版。
