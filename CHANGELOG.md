---
# Changelog

The npm package is published separately from GitHub. It may lag behind the `master` branch until a release is published.

**The GitHub Releases page is cut by hand and can therefore lag npm by several versions.** That decoupling is
deliberate (`docs/RELEASING.md`: "GitHub Release 与本清单解耦：源码、编译包、npm 三者版本差异要对用户可见"), and it comes
with a requirement: the difference has to stay **visible**. So if a version you expect is missing from the Releases
page, check the two sources rather than assuming it was withdrawn:

```
npm view weflow-cli version     # 权威的最新已发布版本
gh release list                 # GitHub 上手工建过哪些
```

Everything published to npm has a section in this file. **No version numbers are written into this paragraph on
purpose** - a hand-written "latest is X" is exactly the claim that goes stale here; those two commands never do.

All notable user-facing changes are recorded here. This project follows [Semantic Versioning](https://semver.org/).

> 1.29.0 及更早版本见 [docs/archive/CHANGELOG-1.0-1.29.md](docs/archive/CHANGELOG-1.0-1.29.md)。

## 1.41.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`，沿用 1.40.0 基线；本版未新增客户端版本读取验证——新增的是运行时支持范围、导出/同步/专题/MCP 接入与面板首次启动体验）。

- **运行时支持范围（D-296 / D-300）** Node.js 最低支持升到 **24.0.0**（Node 22 上游 EOL 2027-04-30，经负责人指示已于 2027-01-01 提前退出；最后支持 Node 22 的发布为 1.40.2；Node 26 仅 CI 前瞻、非阻塞）；Python 最低 3.11、3.12 为主用/CI/Release 基线、3.13 原生依赖与全量验证（3.10 退出；3.11 保留旧环境 job 对照）。升级与回退见 `docs/UPGRADING.md` 与 `docs/SETUP.md`。
- **MCP 首次接入（D-305）** `weflow-cli mcp-config` 默认配置改为 `{"command":"weflow-cli","args":["mcp"]}`，不再生成 `npx -y weflow-mcp`（同名 npm 包另有其主，npx 未命中本机 bin 时可能按别的包解析）；`--source` 仍生成源码模式；`--json-result` 只输出配置 JSON/写入结果；写文件仍先 `--dry-run` 再 `--yes`（整体覆盖、不合并，提示保留其他服务器与 env）。旧版配置只需替换 `weflow` 条目的启动字段。内置工具清单去重为 47 行，与实时 `tools/list` 的 47 个唯一工具一致；新增 [五客户端配置](docs/MCP-CLIENTS.md)（Claude Code / Claude Desktop / Codex / Cursor / VS Code）与 [合成验证说明](docs/MCP-VERIFY.md)。README 中英首屏改为“让 AI 整理微信，结果有据可查。”并同步接入区；`package.json`/`server.json` 描述更新；CI `node` job 新增 `node examples/verify-mcp.mjs`（47 个唯一工具、日报缺口提示、未读预览不消费、结构化结果、专题文件不变）。
- **MCP 协议与结构化结果（D-289–D-292）** MCP SDK v1→v2，stdio 双代（2026-07-28 与 2025-11-25）；`wechat.get_daily` / `wechat.get_topic` 声明 `outputSchema` 并返回 `structuredContent`（`get_daily` 另给 `hasSourceGap`；文本与旧客户端兼容）；本地 HTTP 双代（legacy 旧传输 JSON 响应不变 + modern MCP handler）；`search_knowledge` 的 MCP 语义兜底加 `confirm:true` 门（不传只查本地并说明），`export_messages` 全坏分片返回结构化 `failure`，`search_messages`/`search_articles` 分页与零命中说明补全。
- **面板：本机专题只读预览（D-303）** 本机模式新增“专题”入口：列表/搜索/全部未读/空与零未读/截断提示/来源与待核提示、草稿保护、仅空草稿时“填入提问框”（只带编号与问题、不复制摘要、不自动提交）。只读接口 `POST /api/local/topics` 仅本机凭据与同源、`X-Weflow-Target: local`、严格参数、字段白名单投影、并发上限 2；不调用模型、不扫描、不消费未读；旧数据缺来源诊断时显示“扫描覆盖未知”、待办显示“当前状态待核”。预览的只读保证不延伸到发送之后。
- **可靠性审核修复（D-304，Agent 1.6.2）** 失败不再毁掉上次成果：空日期仅显式 HTML 才写空日期页（`--media`/`md` 不覆盖旧网页）；日报笔记/收藏状态文件损坏时原样保留并报错、锁内读改写+原子替换、并发保存不丢更新。导出可用：分页 HTML ZIP 纳入本次全部分页与媒体报告（`ExportResult.files`）；JSONL 单独 `--retry-media` 只补已有行、不追加不新建，有检查点先校验 sha 再同步文件摘要；同名显示名的不同会话导出用输出目录隐藏的 `.weflow-export-owners.json`（仅存前缀→会话短标识哈希，不入 ZIP）在冲突时追加 `<显示名>_<短标识>`，旧无归属文件保守不覆盖；空日期/`md --date`、`export-batch --all` 读取失败 `READ_FAILED` 非零退出（真实空列表仍成功、`--max` 保留）、批量 ZIP 省略 `-o` 从产物目录打包。缺片与读取覆盖：`new-messages`/MCP 已知缺片、提前截断或分片报告不完整时整轮 `NEW_MESSAGES_INCOMPLETE`（服务层 `READ_INCOMPLETE`）不交付、不推进游标并提示重试（无分片报告后端仍交付但标 `coverage.shardReport:"unavailable"`）；`sync verify` 新增 `read-ok`、`recorded-shards-readable`（检查点里曾读到的分片消失/读不出/行数变少 → `success:false` + `coverage:"unverified"`，恢复后通过）；`messages`/`export` 外层 `meta` 覆盖提示与 `sync` 的 `pendingCoverage` 继续生效；`sync`/`verify` 以及证据清单/导入清单改用循环求时间极值（15 万条消息不再因展开参数栈溢出）。专题工具：`show --new` 序号与 `dismiss` 对齐，文章按稳定链接去重并兼容旧标题 key，待办创建时间兼容 `created_at`；`30m` 相对时间可用；`md --date` 单条与批量生效。
- **导出、回读与下游兼容（D-293 / D-297）** 导出落盘原子写（失败/被占用不覆盖上次成功文件）；新增纯标准库 `scripts/export/readback.py` 回读 json/jsonl/csv/xlsx/txt/md/html，并附两份离线样本（格式读取 / 覆盖缺口）与零依赖独立消费者；缺字段保持未知不猜；升级/回滚回放说明。
- **数据与阅读器回归（D-294 / D-295 / D-298）** 年报跨年回归：六套版式同口径、空年、时区边界（修收藏分桶时区）、资料缺口与旧 CSS 告警、海报 Canvas 隐私与合成素材规则；本地阅读器/邮件：三种宽度、已读不依赖颜色、打印回退保留、关图与失败占位、减少动画、原文入口；偏好与账号隔离：用户拒绝记忆时 `save_memory`/自动抽取不落盘、记忆切换/清空/授权变更即时生效、多入口同桶一致。
- **CLI 与 Python 结构治理（D-283–D-285 等）** 命令面可见性分层（14 个低频/探针/维护入口归入 `--help` 的“维护与进阶”，83 个顶层命令零增删）；新增启动基准与 CLI 编译缓存；`generate_html`/`biz_daily`/`semantic_search`/`export_chat_html` 等重型脚本迁入领域子包，原路径保留薄转发壳；MCP 与 SDK/依赖锁同步；年报/导出/读取可靠性修复详见 D-283–D-298。

## 1.40.2

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`，沿用 1.40.0 基线；本版只修发布面与嵌入契约，未新增客户端验证）。

- **修复 `capabilities --json` 的 vendoredScripts 清单（D-281 回归）** 1.40.1 发布的包里该字段仍只列 6 个文件，而 `_utils.py` 的纯函数簇在 1.40.1 已拆到 `scripts/common/`——下游照这份清单拷贝会在 `from common.formatting import …` 处 ImportError。现补齐为 10 个文件（含 `scripts/common/{__init__,formatting,paths,io_atomic}.py`），`vendored_scripts_test.py` 的闭包检查也学会识别子包并要求带上包文件；`docs/EMBEDDING.md` 同步说明"子目录要原样保留"。
- **CI：只读包目录夹具补拷 `scripts/common/`** `linux-write-path` job 会把 `scripts/_utils.py` 单独拷进只读包目录再跑 `import _utils`，WP4 拆分后缺 `scripts/common/` 会 ModuleNotFoundError；夹具已同步（1.40.1 的 npm 产物本身不受影响，是 CI 侧回归）。

## 1.40.1

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`，沿用 1.40.0 基线；本版是工程质量与发布面改进，未新增客户端版本验证）。
> 本版同时承载 1.40.0 的全部内容——1.40.0 的 tag 虽有但 Release 在 TypeScript tests 失败、从未发布到 npm，registry 上的上一版仍是 1.39.0。

- **工程完善 WP1–WP2（D-278/D-279）** 文档分层：`DECISIONS` 按百位分卷（主文件留核心原则索引 + D-201 起活跃卷）、`CHANGELOG` 根目录只留 1.30.0+、`AGENT_EXPERIMENTS` 只留结论与进行中、`OPERATIONS` 根页缩为导航并按场景分卷到 `docs/ops/`、`PROJECT_STATE` 重写为当前态快照、历史路线稿移入 `docs/archive/`，并加行数上限与聚合守卫；决策/文档/macOS 守卫与命令面扫描跟随新目录。CI 新增 `windows-latest` 核心子集 job 与三份平台依赖锁文件（Win `sqlcipher3-wheels` / Linux `sqlcipher3-binary` / macOS `sqlcipher3` + `cryptography 41.0.7`），`setup`、CI、Release 统一从锁文件安装，`requirements.txt` 保留为总表；依赖声明测试与 workflow 守卫同步。运行时行为零改动。
- **npm 发布包瘦身与 WCDB 可选平台包（WP3，D-280）** 主包不再打包 `src/`、`bin/`、`mcp-server/` 源码、`dist` 的 `.d.ts`/`.map`、维护者长文与未引用素材；README 引用的图片与运行期资源（`scripts/`、`resources/{js,key,panel,wechat-emoji}`、`skills/`、`docs/llms.txt`）保留。14 MB Windows x64 WCDB 原生库移到可选平台包 `weflow-cli-wcdb-win32-x64`（`os: win32`、`cpu: x64`，由主包 `optionalDependencies` 携带，`release.yml` 先发平台包再发主包）；`getDllPath()` 自动从可选包解析并保留旧布局/`WCDB_DLL_PATH` 回退；非 Windows 安装不再下载该原生库。`npm pack` 实测 6.37 MB / 571 文件（改造前 16.31 MB / 1246 文件，-60.9%）；空目录全局安装后 CLI `--help`、`check --json`、`capabilities --json` 与 MCP 47 工具握手通过。
- **CLI 与核心模块结构治理（WP4，D-281）** `bin/weflow-cli.ts` 从 7,851 行降至 218 行：83 个内联命令按域迁入 `bin/commands/`（共 57 个域文件），跨域 helper 到 `cliRuntime.ts`，交互菜单到 `cliMenu.ts`；命令树、参数与 `--help` 输出与拆分前逐字节一致。`src/core/wcdbCore.ts` 按层拆为 `wcdbBinding/wcdbQuery/wcdbMedia/wcdbCompat`，`src/services/assistantService.ts` 拆为 `assistantContext/assistantLoop/assistantService`，对外导入路径（`WcdbCore`、`AssistantService`、`toApiMessages` 等）保持不变。`scripts/_utils.py` 的纯格式化/概念路径/frontmatter 公共件拆到 `scripts/common/`，`_utils.py` 保留 re-export 兼容层（未破坏现有脚本与测试的 monkeypatch 语义）。
- **Python 桥接与语义检索冷启动优化（WP5，D-282）** 统一桥接加固：无 stdin 输入时子进程 stdin 直接忽略、超时同步 `taskkill /T /F`（POSIX 进程组）清理整棵子进程树；语义检索向量冷查询改用只读 `mmap` 并在返回/增量替换前关闭句柄（41 MB / 万级向量合成测试：整份读入 17.3 ms → mmap 6.5 ms，Top-10 排序一致），返回新增可选 `meta: {vectorUsed, reranked, degraded, degradeReason}`（既有字段与排序不变）；机器模式（`--json`）新增进程级错误兜底：输出目录不可写等启动/异步异常也输出整份 `OUTPUT_UNWRITABLE`/`INTERNAL_ERROR` JSON 且不回显绝对路径，人类模式不变；补充未初始化/库不可读/外部服务不可用/输出不可写/交互不可用五类 `--json` 失败回归。

## 1.40.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版包含内置日报阅读器 V2/V3 与日报邮件、品牌与 README 重构、旧功能重审、harness V4、Agent Harness/命令输出可靠性修复、本地 HTTP 服务治理与助手编排收拢（WP6，含 issue #35）等改动；主要使用合成数据、独立审核探针与既有真实环境验证记录，未增加新的客户端版本验证，沿用上一版基线。

- **本地 HTTP 服务治理与助手编排收拢（WP6，D-274，issue #35）** 修复 `daily-server`（`scripts/fav_server.py`）本地服务缺 `Host`/`Origin` 校验与 `/proxy` DNS rebinding SSRF：所有方法（含静态文件、`HEAD`、`OPTIONS`）校验 `Host` 只允许 `localhost:<port>` / `127.0.0.1:<port>` / `[::1]:<port>`，缺 `Host` 或伪造 `Host` 返回 403；外来 `Origin`、跨站 `Sec-Fetch-Site`、外部 `Referer` 同样 403，浏览器同源 GET 与无浏览器头的本机客户端照常可用；`/proxy` 只允许公众号图片域（`*.qpic.cn` / `*.qlogo.cn`），解析一次并**固定**已校验公网 IP 再连接（不再二次 DNS 解析），不跟随重定向，只接受 `image/*` 且文件头为 JPEG/PNG/GIF/WebP，拒绝 HTML/SVG/超大响应；只缓存校验过的图片，响应 `Cache-Control: no-store` + `X-Content-Type-Options: nosniff`。`scripts/fav_server.py --token` 提供**默认关闭**的可选本机令牌（比较前先 UTF-8 编码，非 ASCII 输入不抛异常；Header/Cookie/查询串，页面 `?token=` 种 HttpOnly/SameSite=Strict Cookie），不改变 `daily-server` 默认启动方式、端口 8765 与已有书签/旧 HTML 的直接打开。三套 Node 回环服务（助手面板、只读 HTTP API、MCP HTTP）接入共享 `src/core/localHttp.ts`：统一 Host/Origin 判定（面板补上 Host 校验，新增 `HOST_DENIED`）、回环监听与端口占用可读报错、统一 JSON 响应头与健康载荷、有界关闭（`closeHttpServer` 主动关闭空闲/活动连接 + 超时兜底，SSE/keep-alive/半开请求不挂死退出）与 SIGINT/SIGTERM 优雅关闭（重复信号可按调用方 `onRepeat` 强制退出；MCP 关闭时一并关闭 HTTP 传输）；各服务既有信任模型（面板 token/HttpOnly Cookie/一次性口令、API Bearer、MCP Bearer+SDK 防护）不削弱，端口 8766/8791/8790 与路由不变，只读 API `/api/v1/health` 仅增补 `ok:true`。助手编排收拢：`AssistantService` 的 `start()` 与 `prepareCliEntry()` 共用同一段运行态准备（记忆/场景加载问题报告与记忆桶解析）；新增 `assistantOrchestration.ts` 策略表固定 `cli`/`panel`/`wechat`/`mcp` 的入口差异（白名单、confirm 门、工具面、共享范围），助手循环的工具面由策略表提供；`agent` 与面板统一用 `lastTurnTraceFor()` 取本轮轨迹（不挂旧记录；`runTurn` 入口即清空本轮状态，额度耗尽/拒绝/忽略/未运行轮不再复用上一轮轨迹）；`agent`/`panel`/`wechat` 对同一问句的答复、配额扣减、错误语义（`TURN_FAILED` 安全提示）与 trace 一致；`ask` 保持离线取证轻路径并在 `--help` 与 `docs/AGENT.md` 明确与 `agent`/`assistant`/MCP 的边界（MCP 无“问助手”入口、不消耗助手配额）。未新增用户功能/CLI 选项，未改 Agent 行为（不 bump agent 版本）；未使用真实微信数据、未调用付费模型、未推送/发布。
- **命令输出与读取可靠性修复（A–D，D-273）** `setup --json` 不再把进度/ANSI 混进 stdout，失败仍是非零退出且整段可解析；`export` / `export-batch` 只把本次写入的主文件与本次 ZIP 当结果（ZIP 失败不拿旧 ZIP 冒充），回执带媒体摘要，批量汇总单列「成功但覆盖待核」的项；`pipeline run` 的 `--dry-run` 预览与实际执行共用同一份计划，`--json` 逐项给出步骤完成/失败/跳过/未请求，`cleanup` 失败单独带出并告警（不改变 `daily` 顶层 `success` 只表达文件是否完整的语义）；`daily` 用本次运行步骤与产物判断是否完整（旧 HTML 不再冒充本次成功），并分开展示来源的 ok / 未更新 / 失败 / 跳过；邮件步骤异常退出或启动失败不再算成功；`fav`、SNS 明确读取失败非零退出并保留原错误。读取失败不再伪装成空结果：`contacts` 读取失败给出 `CONTACTS_FAILED`，`new-messages` 任一读取失败即整轮报错且不推进游标，同秒边界不再静默截断（超上限报 `BOUNDARY_OVERFLOW`），空窗仍保持游标；本地 HTTP API 的 `/sessions`、`/messages` 读取失败返回 `502 READ_FAILED`，`/search` 空载荷或 `success:false` 返回 `502 SEARCH_FAILED`，SSE 轮询失败发 `EVENT_POLL_FAILED` 且不前进游标、不暴露 wxid/路径/堆栈。新增人读「下一步」：`search-messages` 零命中按覆盖/索引/过滤给提示，`vault search` 在聊天线确有材料时提示切换资料线（仅交互终端，管道与 `--json` 不追加），`--watch` 流不掺文案；`sync run` 的标题、符号与尾注一致。`pipeline.py` 写步骤结果供 CLI 读取；`ask`、`promises`、`leads` 的边界说明保持，不把零条当没有，也不催着联系对方。未新增公开命令/选项/协议版本，未改 Agent Harness；未使用真实微信数据、未真实发信、未调用付费模型，未推送/发布。
- **Agent Harness 可靠性修复（A–F，D-272，agent-v1.4.0）** 「昨天/前天/上周/上个月」等自然日期按本地日历精确取数（跨年/闰年/夏令时/月末），`get_messages` 到条数上限或拿不到分页信息时明确「可能还有/无法确认读完」，不再把一页说成全部。工具结果按调用留内部回执：收藏读取失败不再说成「未找到」，仅摘要与正文分开，控制类调用（`answer_directly`）或跳过的调用不再充当查询证据；按同一对象核对证据——有依据的局部结论不因另一项未命中或覆盖警告里的「不存在」被误拦，甲未命中不能把乙的标题或数字安给甲，另一对象的全文不能给仅摘要对象背书；补问抛错或耗尽时不再放回已被判定无依据的原答复。待办同名多条时先澄清，模型不能在用户未确认时自行挑一个 id；写入回执按实际结果区分已改/未改/拒绝/不明；`save_memory` 与「记住」落盘失败时不承诺重启后还在；评测的禁止写入判据改读回执，旧轨迹/缺回执报观测缺失。CLI `agent`、本机面板与已授权消息通道对同一轮结果一致：模型故障/空回复返回错误（`TURN_FAILED`/非零退出）与安全提示，耗尽时保留已核实的脱敏部分；额度提示不再被面板当成成功答复；拒绝/内置/额度不再附上一轮旧轨迹；通道对错误也发安全提示（拒绝/忽略仍不回复）。`清空记忆` 同时清该用户的追问指针与会话权限；常驻实例回合前刷新磁盘记忆，保存时在短写锁内按用户合并，不再用旧快照覆盖别处新写的偏好、不复活已清空的数据。预派发与模型批次的工具提醒统一在整批 tool 消息后追加；`scripts/agent_cli_probe.ts --long` 改用独立临时家目录与合成用户，要求 20 条按序成功回复且最后同时答对姓名与年龄（未实际运行付费长程）。未使用真实微信数据、未调用付费模型、未推送/发布。

- **品牌资产** 新蓝发吉祥物 + 终端气泡 + `weflow-cli` 字标：README 使用独立浅/暗两版透明头图（`<picture>` 自动切换，600px 展示）；根 `logo.png` 换成 1024×1024 透明方形构图（仅吉祥物/发夹/气泡/青色光标/星光，无字标）；新增极简终端气泡 SVG 小图标；新增 `scripts/make_brand.py` 生成脚本；旧版 SVG 头图/字标与旧 logo 保留在 `docs/assets/` 作回退；当前为静态资产（不带动画）。
- **README 定位与结构** 中英同步改为「本地微信数据工具与 AI 接入平台」；按 品牌与定位 → 通用检索示例 → 快速安装 → 完整功能导航 → 聊天与导出 → 收藏与朋友圈 → 公众号日报 → 知识库 → 年度报告 → AI 助手与 MCP → 开发集成 → 隐私与安全 组织；日报与年报实机截图放回对应章节。
- **内置日报阅读器** 无自定义模板时修复文章页笔记初始化、保存前选区保留、`/api/notes` 路径解码，正文单栏/笔记栏独立、390px 无横向溢出、首页主题持久化；新增虚构文章演示 `examples/daily-reader.py` 与阅读器截图。
- **阅读器 V3：宽屏双列/三栏与列表缩略图（D-269）** 列表在 ≥1190px 双列，可从本地正文首图生成内嵌 JPEG 小图（≤18 KiB；原图清理后仍显示、同日重建复用；无图/历史已清理日纯文字）；悬停上浮、插图轻放大、按钮回弹。文章页 ≥1250px 三栏（目录+进度 / 正文 ≤820px / 出处·时间·原文·标签），窄屏与笔记打开让出侧栏，手机单栏；AI 摘要按【核心观点】等分段；标题/固定来源块仅按生成格式去重；图片优先本地映射、回退 `/proxy`、再占位。默认仍下载原图、收尾清理；`--keep-images` 保留原图离线读、`--skip-images` 无缓存列表纯文字（帮助文案同步，行为不变）。README 中英与截图更新（`daily-reader.png`/`daily-article.png`）；未发布。
- **日报阅读器 v2「江上晨读」与日报邮件改版（D-268）** 阅读器改为米纸/暖黑、暖棕字标与内联山水，正文外宽 764px、19/18px 字号、浅底侧线引用、宋体标题、笔记入口固定顶栏；新增「全部 / 未读 / 已读」带计数筛选、打开即已读/标为未读、约 5.5 秒撤销、整期操作确认与空态；批量读态请求（≤24/次、幂等）保留旧单 `id` 切换，单进程锁+原子替换、损坏文件保留报错、断连可重试；状态区显示「本地模式」（单机读态，不承诺跨设备同步）。旧 HTML 不自动更新，自定义 `biz-daily/.template/article.html` 仍优先。日报邮件改暖米色单栏内联样式、无远程图片/字体/脚本/追踪像素，采集量提醒前置，重点主题分组、其他主题紧凑补未列篇数，纯文本补原文地址；不改编排范围/指纹/增量/重试/发件逻辑。README 中英与两张实机截图同步；未发布。
- **旧功能重审（A–F，D-267，agent-v1.3.1）** 交互菜单 21 项不再空操作：选择转公开 argv 执行（sessions 直接/菜单各 1 次），会话名与正文经 `--` 传递，取消退出 130；单人提取待办无等价范围时明确拒绝且不扫全库；不补 `--yes`，无自身确认门的助手/阅读器/日报/初始化先确认。MCP 写文件清单由注解派生，含 `export_chat` 与 `topic_scan`。`ask` 明确消费判据：`success`/退出码只代表命令执行，`verdict=unimplemented`+`answer:null` 表示未实现（给 `note/suggest`），`answered+verified+citations` 才算有证据，`insufficient` 表示无足够证据；`search_knowledge` 把未配置（没查）/执行失败/0 命中/命中分开说，不再把没查过写成「语义索引里也没找到」（`agent-v1.3.1`）。README 中英改为按任务入口（安装→一次查清→复核承诺→持续跟进→深度功能），`docs/COMMANDS.md` 增加结果判据/隐私分组/全量入口索引，`docs/AGENT.md` 工具表补漏并区分静态/动态/MCP；`--help` 增加选路示例；新增文档/契约守卫与合成演示转录（未上传/未发布）。
- **读取可见性补漏与名单管理**（issue #31，D-250）补齐富导出、单图/单附件、待办/聊天月报、未映射会话与 `chat_notes` 导入的 `readVisibility` 过滤；`whitelist/blacklist add` 的名称解析与 `readVisibility` 解耦，修复黑白名单冲突、双视图分歧、`rm` 判定、重复/空白条目与 Bot 会话 ID，黑名单双视图取并集（PR #33/#34）。

## 1.39.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版为交互年报与年报统计覆盖修复，主要使用合成数据验证，未增加新的客户端版本验证，沿用上一版基线。

- **年度报告** 新增六套可直接指定的交互版式。使用 `--template rich` 打开「见字如面」，也可在报告中切换到「对话年鉴」「夜航电台」「时间图谱」「浮生小记」「快乐切片」。故事卡、海报和打印版同步更新。修复整卷打印时文章图表重名导致一张图表空白的问题。

- **年报默认模板** 改为 `rich`（六套交互版式，首屏「见字如面」）；旧 `classic`/`minimal`/`dark`/`warm-editorial` 等九套 CSS 模板仍可显式 `--template <name>` 指定，不删代码。依赖“省略 `--template` 即 classic”的脚本请显式传 `--template classic`。

- **年报统计** 修复账号年报按分片只统计前 200 个会话的问题。若部分分片未能打开，汇总可读消息后仍保留未读取提示。已有的统计 JSON 不会自动补齐，需重新统计。会话表查询失败与空正文/解码为空分别计入 `unreadable_tables` / `empty_content_messages`，非 0 时交互年报封面告警；`integrity.ok` 仍只代表已统计合计自洽。

## 1.38.1

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版为 1.38.0 的复查修复；不涉及新的微信版本验证，沿用上一版基线。

- **历史缺口的重放清除规则修正**：`sync --full` 现在能覆盖有日期的旧缺口（此前 `--since` 后的缺口用 `--full` 重放读齐 6 条仍显示未补齐）；同时全历史缺口不会因为第二次 `--full` 提前清空——即使窗口覆盖、剩余分片都干净，原先失败的分片若消失/改名/仍不可读，缺口继续保留（`shard-missing`）。有日期的重放不能替代全历史。四种组合（full/since × 恢复/消失）的 run、两种 `status` 与重复 `verify`（不改状态）都有回归。（D-261）
- **全部读取失败不再推进同步成功时间**：读取层返回明确 failure（全部分片不可读/连接或查询失败）时，`sync run` 在计算覆盖、推进 `lastSuccessfulRun`、写检查点之前失败，返回 `code: SYNC_READ_FAILED` + 非零退出，保留原成功时间、进度与待补缺口，只记一条 failed 任务记录；`messages` 仍为 `READ_FAILED`。`unverified`（可读部分可用/后端无分片报告）不因此被当作失败。（D-261）
- **健康跨页不再误报截断**：NT 把时间下界推入 SQL 后，501/1001 行的末页短页曾带上 `RANGE_TRUNCATED_EARLY`，导致 `messages --start` 误报 partial、按日期增量导出被拒、续传新增 500/501 条时卡死。现在后面的短页用一次受限的下一行探针确认：探针为空→真正耗尽；探到更旧行→仍标 `short-page`/截断（保留导出保护）；探针失败→保留 failure。同秒跨页、499/500/501/1000/1001 行与续传 499/500/501 均有回归。（D-261）
- **失败路径的 `--json` 可被直接解析**：非 Windows 上 WCDB 原生服务缺失的平台提示改走 stderr，`messages` / `sync` 全部不可读时的 stdout 现在恰好是一份 JSON；失败路径测试改为直接 `JSON.parse` 整份 stdout（不再从第一个 `{` 截取）。（D-261）

## 1.38.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版新增 Windows 4.2 订阅号信息流的内存读取与本地留存（M-05）；不涉及新的微信版本验证，沿用上一版基线。

- **读取覆盖回执**：`messages` 与 `export` 的外层 JSON 新增可选 `meta`（`coverage: complete|unverified|partial`、聚合 `shards`、类别 `warnings`、`next`、`pagination`），与消息来自同一次读取，不含分片名/路径/异常/会话身份。分片不可读时不再静默少返回：`messages` 保留可读消息并标 `unverified`/`partial`；`--limit/--offset` 只作分页信息，不报损坏；被可见性隐藏的会话与不存在会话同形返回。（D-256）
- **增量导出不再跨缺口**：`export --incremental/--resume/--retry-media` 在分片失败或覆盖未确认时写盘前拒绝，返回 `success:false` + `code:EXPORT_COVERAGE_INCOMPLETE`；首次失败不留文件/检查点，已有文件续传失败时正文与检查点字节不变。普通 JSON/JSONL/HTML/CSV/TXT/Excel 等仍保留可读部分并带 `meta`；中途页失败也返回 `READ_FAILED`+`partial`（不报 success+complete）；无分片报告的后端维持原增量行为（`meta` 为 unverified）；旧版检查点建议在新目录按原时间范围重建，不删旧文件。（D-256）
- **同步待补历史**：`sync` 状态新增 `pendingCoverage`；默认续跑（300s 重叠）不会把旧缺口清成 `complete`，`status` 的 `coverage` 改为累计值并给出 `lastRunCoverage`/`pendingCoverage`，`verify` 对 pending 失败；只有 `--since` 不晚于缺口起点（全历史需 `--full`）的完整重读才清除；失败分片若在重放前消失/改名，缺口不清（`shard-missing`）；旧 v1 检查点按 `legacy-checkpoint` 待核对，不强制全量重建。（D-256）
- **消息分片深度诊断**：`weflow-cli check --deep --json` / `weflow-cli storage --db-status --json` 增加 `databaseStatus`（`weflow-message-status/v1`）：每个 `message_*.db` 的可读性/表数/消息数/时间范围、zstd `decodeErrors` 与 `shard_errors`；只读、只返回分片 basename，不含路径/密钥/正文。默认检查不变，深扫为显式选项。
- **关键词回退扫描提速**：`semantic_search.keyword_search` 只读文章前 5000 字符、跳过 README、多个关键词共享一次 `lower()`，本机热调用约 6.3s→5.2–5.5s；筛选/计分/排序语义不变。（D-255）
- **补充 FTS 索引批量写入**：`msg_index` 全量/增量重建改为 500 行一批写 `messages` + `messages_fts`（显式 id 对齐 FTS rowid），本机全量重建从约 11–14s 降到约 5.5–5.8s；表结构、查询与增量语义不变。（D-254）
- **年度报告文章统计加速**：新增 `biz-daily` frontmatter 元数据缓存（`output/.cache/article-meta-v1.json`，只存元数据不存正文），年度报告的 `collect_article_stats` 热调用从约 4.5s 降到约 1.5s（本机实测），冷构建从约 41s 降到约 5.6s（只读 frontmatter 前 4KB，长 frontmatter 回退全文）；文件改动/删除自动失效，`WEFLOW_ARTICLE_CACHE=0` 可关闭，缓存损坏/不可写自动回退。统计口径不变。（D-253）
- **会话列表少一次重复 spawn**：`sessions`/`messages <昵称>` 复用连接探针已取回的会话列表（一次性、本地 keyword/可见性过滤），`sessions` CLI 的 Python 启动次数 2→1，`messages <昵称>` 3→2；输出不变。（D-252）
- **Bot 会话 `send` 修复**：`whitelist add` / `send` / `blacklist add` 现接受 iLink 会话 ID（`xxx@im.wechat`）。此前 `send` 只按本地 wxid 解析目标，而 Bot 通道的 `context_token` 按 `from_user_id` 存取，导致已建立的 Bot 会话“找不到目标/缺少 context_token”；现在 `send <id>` 与 `listen` 白名单可正确匹配。`assistantWhitelist` 仍独立；`draft --send` 仍只面向本地会话；仍需 `login-wechat` 且对方先发过消息（24h 窗口 / 每 token 约 10 条）。（D-251）
- **读取侧会话可见性（issue #31）**：新增 `readVisibility: off|blacklist|whitelist`（默认 `off`；复用现有 `whitelist`/`blacklist` 条目的规范 wxid，黑名单优先，白名单为空则隐藏全部）。开启后 MCP 与只读查询层的会话/联系人/消息/搜索/增量/导出/媒体/年度报告/关系/欠账/线索/存储榜/附件都会源头过滤，隐藏会话的单会话查询与不存在返回同一错误；`read_image`/`read_attachment` 与 `look_at_image` 也检查可见性。同时覆盖 semantic_search/rag_chat、topic_space（含存量专题条目/可见 dismiss 序号）、chat_notes、chat_stats（含转账/公众号/支付）、search --phrase 与语音清单（旧语音/旧语义索引缺规范 talker 的记录开启时 fail closed，需重转写/`search-index --full --yes` 重建）；发送权限语义不变，不按别名/子串匹配；群成员级过滤、账户级统计、非 chat 专题来源与历史派生知识库未做（见 D-250）。
- **可选 Rust 词云加速**：`rust/weflow-core`（`cargo build --release` 后自动启用，`WEFLOW_CORE_BIN` 可指定；未构建/失败回退 Python）只重写年度报告的词云分词/过滤，本地实测词云段约 8.95×、年度 JSON 3 对中位 7.04s→5.78s、`word_cloud` 集合/计数一致（并列词顺序可能不同）；详见 `docs/RUST_CORE.md`。不改变 DB/FTS/导出/取钥路径。
- **年度报告升级**：年度报告现在会给出收发/未知发送方、逐日/逐月、季度、星期日均、四档回复分布、消息类型占比和完整性校验（`integrity`）；支持 `--since/--until/--tz/--chat/--top/--stats-json`、`--hide-names`、`--no-word-cloud` 与 `--no-ad-filter`；HTML 默认显示姓名（`--hide-names` 隐藏）、默认本地自动生成词云（jieba 分词/停用词/URL/联系人名过滤）、默认自动跳过广告群（命中广告词+促销占比，或促销占比≥75%，列在 `excluded_chats`，不计入统计/词云/表情）；表情宇宙只统计真正的文本聊天消息并显示内置微信表情原图（缺图回退 Unicode），不再混入 `[图片]`/小程序名称等污染、无外部 CDN。新增 `--template rich` 单文件**章节叙事**版式（封面/年度肖像/节奏/搭档/回复/表达/阅读/更多/分享；6 套设计工作台主题切换、隐私开关、故事模式、365 天日历热力、12 个月搭档卡墙、7×24 热力、扩展卡片、Canvas 海报 9:16/3:4；打印 / 存 PDF 输出全部正文的单张长页卷轴（按内容高度动态 @page；回退 A4 连续流），而非只打印当前章节）；语音/文件/收藏/朋友圈摘要按本机可读记录展示；朋友圈改用 snsDbPath/snsKey/snsSalt 读本机缓存时间线（含好友，显示本人条数），缺失才标不可用。详见 `docs/ANNUAL_REPORT.md`。
- **年度报告主题**：新增 6 套设计工作台主题（`warm-editorial`、`swiss-mono`、`linear-bento`、`precision-data`、`song-block`、`tanaka`），与 `classic`/`minimal`/`dark` 共存，`--template` 选择。
- **分发准备（需发布后才生效）**：`package.json` 增 `mcpName`（Official MCP Registry 归属标记）；新增 `glama.json`、`Dockerfile`/`.dockerignore`；`release.yml` 增 `mcp-registry` job（tag push 或 dispatch publish=true 时在 npm 可见后用 GitHub OIDC 发布 Registry，cosign 校验 `mcp-publisher v1.8.42`）；发布顺序见 `docs/DISTRIBUTION.md`。发布状态以 npm 与 GitHub Release 为准。
- **Windows daemon 无黑框启动（PR #32）**：Windows 下 `ensureDaemon()` 在 `python.exe` 同目录存在 `pythonw.exe` 时优先用 GUI 子系统的 `pythonw.exe` 启动 `daemon_server.py`（避免 detached 启动弹出控制台窗口）；`daemon_server.py` 在 `sys.stderr is None` 时不再写错误日志。其他平台/裸命令名/无 pythonw 时行为不变。
- **日报图片开关**：新增 `weflow-cli daily --skip-images`、`scripts/pipeline.py --skip-images`、`scripts/biz_daily.py --skip-images` 与配置键 `dailySkipImages`（默认 false；CLI > 配置）；跳过正文 qpic 图片下载（更快、更省盘），Markdown/主页/邮件仍用远程图片 URL，`article.html` 走远程代理。
- **Windows 信息流读取补强（M-05）**：新增 `scripts/feed_memory.py`——只读主进程内存读取信息流（方法见 `docs/VERSION_METHODS.md` M-05），支持历史页同次群发多篇展开、按 URL 去重，`--date/--since/--name/--json/--out`；默认并入本地留存 `~/.weflow-cli/feed-memory.json`（0600 明文，只存标题/公众号/时间/URL/摘要，不含正文；`--no-store`/`--watch`；`WEFLOW_FEED_MEMORY_STORE` 可改路径）。`biz_daily --feed-memory` 改用新脚本（旧脚本保留兼容提示）；仍在 4.2.1.11 实测多次 **102–115 篇、约 73–76 个号**（同日本地库只有 18 条服务号通知）。只读、不注入、不联网、不操作界面；覆盖是同步/滚动到内存/留存里的子集，**不等于服务端当天全量**（全量仍靠 RSS/OPML/articles-json）。
- **启动更快 + 帮助首屏重排（B2）**：单独 `weflow-cli --version` / `-V` 只读 `package.json`（不再加载整个 CLI，与开发入口一致）；`--help`、空配置 `sessions --json` 延迟加载 inquirer 与 `plugin` 的 MCP SDK 链。本机同条件实测 p50：`--version` 398.2→36.0 ms、`--help` 398.0→146.7 ms、`sessions --json` 405.3→141.3 ms（`node -e 0` 基线约 35 ms；n=30 排除预热，不在 CI 设绝对耗时门槛）。`--help` 首屏现在按「首次连接 / 查询与导出 / 知识与问答」给入口，完整命令表与子命令路径不变；中英文 README 新增「就绪 → 最小读取 → 完整/缺片回执」三步示例（`meta.coverage`/`warnings`、`EXPORT_COVERAGE_INCOMPLETE`）。（D-257）

- **问答与日报在缺数据时说清边界（B3）**：`weflow-cli ask` 改用分片级覆盖，分片读不全时只可引用已读原话、不能断言「未完成/没发生」；完整范围无交付证据时写明「该范围没找到、不排除线下完成」；另一事项的「已发」不算本承诺交付，重名会话分别标注会话 ID、不合并；引用带 `talkerId+秒+原文` 身份与承诺/后续/另一事项三类引用。助手 `get_messages` 与 MCP `wechat.export_messages` 附覆盖回执（`meta.coverage/shards/warnings`；MCP 信封外层可选 `meta`，失败带脱敏 `failure`），`search_messages` 把索引覆盖率与分片覆盖率分开说；`search_chats` 字面检索也附「不是全库/全分片覆盖、零命中不能证明没聊过」的边界说明。日报逐来源记状态（`ok/empty/failed/skipped`，写 `.articles.json` 的 `sourceStatus` 与 README「来源状态」）：**一个来源失败**与**一个来源没有更新**分开计数、保留成功来源并报告缺口；有外部源时本地库打不开不再整体退出。固定 12 例 + 长期 50 例离线评测集（合成库、阻断出网；本机实测 12/12、50/50，引用可回查 65/65，越界断言 0、越权 0）。取证路径与口径见 `docs/ASK_EVIDENCE_MAP.md`。（D-259，agent-v1.3.0）
- **B 组收尾（D-260）**：`promises`/`leads` 的 JSON 输出新增 `coverage` 与边界 `note`（覆盖不完整或完整范围零条时明确「规则清单未命中，不能证明没有」），隐藏会话在源头不读表；`promises` 的交付判定改用与 ask 同一套「同一事项」判据（另一件事的「已发」不再销账）；`biz_daily --rss-feeds-file` 默认改为跟随输出根（自定义 `WEFLOW_OUTPUT_DIR` 不再误读仓库 `output/rss-feeds.json`）；浏览记录/信息流读取失败现在计入来源 `failed` 而非 `empty`。A 组验收补全：`messages` 范围/分页/limit/零命中/隐藏同形、全部导出格式与批量 `meta`、同步显式更晚 `--since`/limit/同秒跨片/dry-run 的回归用例。
## 1.37.1

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版为 1.37.0 的发布后跟随修复（Linux CI/测试跨平台、HTML 无 BeautifulSoup 降级、docs/CACHE.md 入库与链接），不涉及新的微信版本验证，沿用上一版基线。

- **跨平台 CI/测试修复（Linux 也绿）**：Linux runner 上暴露的一批既有平台假设已修正——`assistant-privilege` 用写死的 `D:\...` 路径（改为 tmpdir 工作区外路径）、`panel-launch` Electron 二进制名写死 `electron.exe`（按平台取 `electron.exe`/`electron`）、`setup-cli` 断言非 Windows substitutions=0（实际会说明省略 Windows 专用 pymem）、`dbkey_scan` 在非 Windows 跳过（依赖 `ctypes.WinDLL`）、`pay_bill` 在缺可选依赖 openpyxl 时跳过、`route_cards` 卡片测试改用合成 `build_cards`/`count_hits`（不再依赖本机微信库）。
- **HTML 读取降级修正**：`scripts/read_document.py` 的 `read_html` 在无 BeautifulSoup（ImportError）时，先整块移除 `<script>/<style>/<noscript>` 再剥标签，避免脚本正文被当成文档正文。
- **文档与发布链**：把被 `docs/README.md` 链接但未入库的 `docs/CACHE.md` 纳入版本库（`.gitignore` 白名单 `!docs/CACHE.md`），并修正其中指向不存在文件的链接（改为 COMMANDS.md/PROJECT_STATE.md）；`release.yml` 在 tag push 时若 npm 版本已存在则跳过 `npm publish`、仍创建 GitHub Release；`actions/*@v7` 的核实说明与 `ci.yml` major 对齐测试入库。

## 1.37.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版为生态调研改进（MCP 协议/附件/新消息、导出续传、可逆清理、HTTP API+SSE、daemon 预热、FTS5 增量索引、key provider、年度报告、安装/发布链）与文档/提示词，不涉及新的微信版本验证，沿用上一版基线。

- **P2-1：安装器 + 发布流水线。** 新增 `scripts/install.sh`（macOS/Linux）与 `scripts/install.ps1`（Windows）：检查 Node ≥22.13 / Python ≥3.10，只从 `https://registry.npmjs.org` 执行 `npm install -g weflow-cli`，再跑 `weflow-cli setup --json` 与 `check --json`，打印 `mcp-config` 与 Skill 入口；支持 `--dry-run`；失败给平台修复建议。新增 `.github/workflows/release.yml`：`v*` tag 或手动 `workflow_dispatch` 触发，校验 package/lock/server.json 版本一致、README 命令面、TS/Python 测试与 `npm pack --dry-run`，`NPM_TOKEN` 存在才 `npm publish` 并 `gh release create`（dispatch 默认只校验/打包）；发布步骤先查 registry，版本已存在则跳过 `npm publish` 只建 Release（网络错误重试后仍不明确时拒绝盲目发布），`release-workflow` 测试钉住该行为与 actions major 对齐 `ci.yml`。`docs/RELEASING.md` 同步。
- **P2-3/P2-4：兼容/风险文档 + Skill 化排障 + Agent 提示词。** `docs/COMPATIBILITY.md` 增加风险矩阵（取钥/provider、明文缓存、云端 AI、本地服务、写操作、版本变化）并链接 `SECURITY.md`/`FAQ.md`；`docs/FAQ.md` 增加「装不上/读不到数据先跑什么」排障顺序；`skills/weflow-cli/SKILL.md` 升 1.1.0 并加排障段；新增 `docs/prompts.md`（Agent 提示词示例）；README×2 加提示词示例与安装脚本入口。

- **P2-2：年度报告产品化 + MCP。** `annual_report.py` 新增 `--format json|html`（JSON = 纯本地结构化统计，不写文件、不调用 AI）与 `--template classic|minimal|dark`（`scripts/data/annual_templates/` 主题样式）；改为扫描全部分片并报告 `skipped_shards`；统计字段新增 `active_days`、`longest_streak_days`、`night_owl_ratio`、`peak_day`/`peak_hour`/`peak_weekday`/`peak_month`、`monthly`、`heatmap`、`by_type`、`top_emojis`、`reply_latency`（自己的 sender id 找不到时为 null）、`top_chats`、`top_group_chats`；CLI `annual-report` 加 `--template`/`--report-format html|json`；**`--json` 的输出契约变更**：从旧的 `{success,action,year}` 摘要改为转发脚本的完整结构化统计 JSON（`schema:'weflow-annual-report/v1'`）；MCP 新增手写只读工具 `wechat.annual_report` 与提示词 `annual_report`（MCP 工具 47 = 35 派生 + 12 手写）。

- **P1-5：取钥 provider 插件层 + 逐库覆盖（check coverage）。** 新配置键 `keyProviders`（默认空=关闭；字符串 JSON 数组，`config set keyProviders` 可写）；新 `scripts/key_provider.py` + `src/services/keyProviderService.ts`：显式链式调用用户配置的本地命令（stdin 只传 dbPath/version/platform，不传密钥；stdout `{keys:{...}}` 校验 64 位 key/hex salt；失败/无效输出不回显 provider 输出，避免密钥进日志），`KeyService.autoExtractKey` 内置取钥失败时兜底。新命令 `weflow-cli key-provider status|resolve [--dry-run] --yes [--json]`（成功密钥加密写入 `ntKey`/`ntSalt`、输出不含密钥）。`weflow-cli check --json` 增 `coverage`（每库 `ready|missing_key|stale_key|incomplete_header|no_databases` + note）与 `keyProviders {configured,invalid}`，`--report` 渲染逐库覆盖；消息库缺密钥且配置了 provider 时 `check --fix` 先打印再确认执行 `key-provider resolve --yes`。新 `docs/COMPATIBILITY.md`（平台 × 微信版本 × 已验证能力，来源 `WECHAT_VERIFIED` 与 CHANGELOG 验证行）；`docs/NT_DATABASES.md` 记录 provider 协议。

- **P1-1：本地 daemon + MCP 预热。** 新命令 `weflow-cli daemon start|stop|status [--json]`（`scripts/daemon_server.py` + `src/services/localDaemon.ts`）：常驻 Python 进程（POSIX Unix socket / Windows 回环端口，状态文件 0600 含随机令牌）；只执行白名单只读脚本（默认 `read_image.py`）；`read_image` 在 daemon 内按会话媒体文件签名 + TTL 缓存 `scan_account_media`（微信没运行时/派生不出 v2 key 不缓存，不落明文库）；`pythonBridge.runPythonJson` 对 `read_image.py` 优先走 daemon，失败/超时/不可用/有 stdin/env 覆盖一律回退 spawn；MCP 启动后台预热（`WEFLOW_DAEMON=0` 全程关闭）。

- **P1-3：补充索引升级为 FTS5 + 增量。** `scripts/msg_index.py` 从「普通表 + LIKE 全量重建」改为 SQLite FTS5（自定义 CJK token：中文 bigram 短语 + 单字 unigram、ASCII 词前缀；`--sort relevance` 合并时用 bm25 作次级排序），按分片 mtime/size/WAL 签名增量更新；打不开的分片记入 `skippedShards` 并保留旧行，从未索引过的分片缺失时 `stale=true`。新命令 `weflow-cli index status|build|clear [--json]`（`scripts/search_index.py`）；`coverage.index` 报告 `mode/built/stale/rows/updatedAt/skippedShards` 并出现在搜索结果与 MCP `search_messages` 的覆盖率文案里。增量 build 会清理已消失分片的孤儿行（`prunedShards`）；ASCII 词按词前缀匹配（不再 mid-word 子串，不可 token 化回退 LIKE）；旧索引（v1）会自动要求重建。索引仍为本地明文缓存（`~/.weflow-cli/search-index.db`，权限 0600）。

- **P1-6：全局机器输出契约。** 任意命令可用 `--format json`（归一化为命令已有的 `--json`，如 `weflow-cli sessions --format json`）或 `WEFLOW_OUTPUT_FORMAT=json`；`--format text` 覆盖回人类文本；默认仍是文本（不改既有脚本行为）；`--format yaml` 明确返回 `INVALID_FORMAT`（暂未支持）。实现为 `bin/cliHelpers.ts::normalizeOutputFormatArgs`（纯函数，`test/output-format.test.ts`）。

- **P1-2：本地只读 HTTP API + SSE。** 新命令 `weflow-cli serve`（默认 `127.0.0.1:8791`；`--port`、`--host`、`--token` 或 `WEFLOW_API_TOKEN`、`--interval`、`--dry-run`、`--json`）：`/api/v1/health`、`/api/v1/sessions`、`/api/v1/messages`（`weflow-message/v1` 信封）、`/api/v1/search`（微信 FTS + 补充索引）、`/api/v1/events`（SSE 新消息，内部 cursor 续传；支持 `?token=` 便于 EventSource）。与 MCP HTTP 同一套边界（≥24 字符令牌、只绑回环、Host/Origin 白名单、只读 GET）；JSON 输出递归脱敏 wxid/群 id；SSE 空窗不推进 cursor（晚到消息不漏）。`docs/HTTP_API.md` 记录契约。

- **P1-4：增量新消息流。** CLI 新增 `new-messages`（`--since 30m/1h/24h/7d/YYYY-MM-DD`、`--talker`、`--limit`、`--sessions`、`--watch`/`--interval`；`--json` 输出带可续传 `cursor{since,boundary}`；watch 模式下 `--json` 每行一条 JSON）；MCP 新增手写只读工具 `wechat.get_new_messages`（支持 `cursor` 原样续传）；输出只给显示名（wxid 形态脱敏为 `[redacted]`）；群消息正文剥掉 sender wxid/群前缀并脱敏内嵌 wxid；空窗保持 cursor 不变（不推到 now，晚到消息不漏）；`limit` 命中时 cursor 只推进到已交付的最后一条。

- **P0 剩余功能（生态调研 P0-3～P0-6）。** MCP 新增 `wechat.read_attachment`（按会话+消息编号或 file_id 读取单条附件：
  图片 image 块、语音 SILK→WAV audio 块、文件/视频嵌入资源 blob ≤8 MiB）；新增 `wechat.storage_overview`、
  `wechat.bonds`、`wechat.promises`、`wechat.leads` 四个只读工具（MCP 共 45 个工具：35 派生 + 10 手写）；
  `storage` 新增 `--clean-plan` / `--clean-execute --yes` / `--list` / `--restore`（隔离区可还原，默认只预览，
  默认只清 `cache/`，`--include-attach` 才纳入 `msg/attach` 的 `_t.dat`）；`export` 新增 `jsonl` 格式与
  `--incremental` / `--resume` / `--append` / `--retry-media`（检查点 + sha256 校验 + 媒体补齐）。工具表/文档计数同步。

- **MCP 协议深度与 Agent 入口（生态调研 P0-1 / P0-2）。** 工具带 MCP `annotations`（只读/联网/写文件提示），
  服务暴露 Resources（`weflow://vault/overview`、`weflow://daily/latest`、`weflow://daily/YYYY-MM-DD`）与 Prompts
  （`daily_brief` / `chat_brief` / `concept_lesson` / `who_owes_reply`），`initialize` 带服务说明；严格客户端除
  `WEFLOW_MCP_TOOL_SEP=_` 外还可用 `--tool-prefix` / `--tool-sep`。新增 `weflow-cli mcp` 入口、
  `server.json`（Official MCP Registry 清单）、`docs/llms.txt`、`skills/weflow-cli/SKILL.md`，README 首屏加
  「把这段发给 Agent」接入段。工具数不变（仍 40 个）。

## 1.36.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版新增 MCP 单图按需读取（`wechat.read_image`）与 MCP 工具名下划线模式、删除死代码；不涉及新的微信版本验证，沿用上一版基线。

- **MCP 新增 `wechat.read_image`：按会话 + 消息 `local_id` 或磁盘文件名里的 `file_id`（32 位十六进制）取一张聊天图片（issue #29 第 2 点）。** 直接以 MCP
  `image` 内容块返回（base64 + mimeType），不用再为看一张图去导出整段会话的 `--media --full-images`；
  解码/定位复用 `scripts/read_image.py`（`read_image.py` 也新增了 `--file-id`，与 `--local-id` 二选一），只读本机、不出网；
  `file_id` 接受裸 32 位 hex，也接受带 `.dat` / `_t.dat` 后缀或路径的写法（归一后只看文件名）；
  按 file_id 查时只解码匹配的那一个文件，并区分「本机没有这个 file_id」与「找到了文件但解不开」；
  可选 `verify: true`（仅 file_id，默认关）先核对 file_id 被本会话的图片消息引用（消息正文 md5 / message_resource.db）；
  取不到时说明原因（本机没有副本 / 找到了但解不开 / 微信没在运行）。工具名同样受 `WEFLOW_MCP_TOOL_SEP=_` 下划线模式映射（`wechat_read_image`）。
- **MCP 工具名可选下划线形式（issue #29）。** 一些严格客户端（Gemini / Antigravity）要求工具名满足
  `^[a-zA-Z0-9_-]+$`，`wechat.*` 的点号会让整组被禁用。给客户端配置加
  `"env": { "WEFLOW_MCP_TOOL_SEP": "_" }`（或 `WEFLOW_MCP_TOOL_STYLE=underscore`）即可把同一批工具
  暴露成 `wechat_*`，默认仍是 `wechat.*`；插件工具名不受影响。
- **删除死代码 `wechat_image.load_file_ids`（issue #28）。** 它导入不存在的 `nt_keys` 模块、从未被任何
  地方调用（实际的图片定位走 `export_chat_html.load_resource_media_map` + 扫盘），已删除并修正模块注释；
  测试里 `nt_keys` 的「可选依赖」白名单条目一并移除。

## 1.35.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版新增专题空间（本地、不调模型）并修 `capture-passphrase` 的 sudo 重试；Linux 4.1.13.29 真机登录实测通过（20/20 库）。

- **专题空间：按「一件正在推进的事」汇集信息（`weflow-cli topic`）。** 不再按数据来源分别去查：建一个专题（名称 + 关键词，
  可限定会话），`topic scan` 从聊天全文索引、公众号日报、微信收藏、待办里把相关内容关联进来，只存来源引用（`ref`）与
  命中原因（`why`），不复制原始数据、不联网、不调模型；增量去重（`dismiss` 过的不再加回），`topic show --new`
  只列自上次查看以来的新增。助手新增 `list_topics` / `topic_scan` / `get_topic` 三个工具（agent-v1.1.0）。
- **修 `capture-passphrase` 在 `sudo` 需要密码时直接报「没有记录到任何命中（登录可能没触发）」。**
  自动 `sudo` 重试用的是 `sudo -n`（只靠已缓存的凭据）；没有缓存时 sudo 立即退出，等待循环跟着结束，
  用户根本没机会输入密码或去登录，看到的却是「登录可能没触发」。现在：交互终端下会提示输入一次
  sudo 密码再等登录；非交互终端直接说明需要先 `sudo -v`；调试器提前退出时打印 `gdb`/`sudo` 的
  原始原因（如 `ptrace: Operation not permitted`、`sudo: a password is required`），不再误报（issue #25）。

## 1.34.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。另 Linux 微信 **4.1.13.29** 真机登录实测（`capture-passphrase` 捕获成功、20/20 个库过首页 HMAC、sessions/messages 实读）；**4.1.13.26** 上会话/消息/日报实跑。

- **`storage` 加快照差分（`--save` / `--diff`，取长补短 wxkit）。** `--save <path>` 把本次盘点存成快照；
  `--diff <旧快照>` 输出总量/分类/会话三个维度的增量（新增类别也算增量、按绝对值降序），回答"和上次比
  微信多占了多少、主要多了哪些"。只读，不写微信数据目录。
- **`search_messages` 的零命中现在带覆盖率与「未命中不能证明这件事没有发生」的说明。** 底层早就算好了
  微信全文索引的 `coverage`（全库消息行里的索引覆盖比例；默认只覆盖带文本的消息，建过本地补充索引后会把
  纯媒体/文件也纳入），但助手工具组装返回文本时曾把它整个丢掉：零命中只回一句「没有命中」，读的人容易当成
  「没发生过」。现在零命中与命中两条路径都附上这段说明，拿不到覆盖数据时显示「覆盖未知」。
- **日报缺模型响应时不再报成 `TypeError: expected string…`。** 并发预算超时/响应丢失/空响应三种情况，
  现在都带原因进入失败计数，熔断日志里的「首个错误」指向真实原因（如「摘要没在并发总预算内返回」）。
- **Linux 微信 4.1.13.29 支持 `capture-passphrase`（issue #25）。** 此前只收录了 4.1.13.26 的断点偏移，
  4.1.13.29 会直接报「还没有验证过断点偏移」。现已加上 4.1.13.29 的调用点（官方 x86_64 deb，
  Build ID `893653ac…`，与 issue 报的一致），并**真机登录实测通过**：20/20 个库通过首页 HMAC 校验。

## 1.33.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版修 issue #24 三处并新增语音原音频导出，Windows 真机实测。

- **`export --media` 现在带语音原音频（SILK→WAV）。** 语音是 SILK v3，浏览器/ffmpeg 都播不了，此前导出只有
  `[语音]` 或转写文字。现在 `--media`（md/json/txt/excel）把语音解码成 16kHz 单声道 WAV 落盘到
  `<会话>_assets/voice_<id>_<hash>.wav`（pilk，与转写 pass 同款解码器），md 写成指向该 wav 的链接（文字"语音原音频"）、
  json 带 `mediaKind:'voice'`；manifest 增 `voice{written,decoded,unavailable}` 计数，解不出的如实计 unavailable。
  真机实测 20 条语音全部解出（WAV 浏览器原生可播）。
- **修 `dbkey --scan` 在 `PYTHONUTF8=1` 下报 `'NoneType'…splitlines`（issue #24）。** 取 Weixin pid 原来靠
  `subprocess(text=True)` 的 locale 解码；`PYTHONUTF8=1` 把它改成 UTF-8，而中文 Windows 的 tasklist
  表头是 GBK，解码失败使取 pid 链路出错。改为读 bytes 后按控制台 OEM 码页 `errors='replace'` 解码并兜底 None。
- **`dbkey --scan --save` 现在顺带补 `ntDbPath`/`wxid`/`contactDbPath`（issue #24）。** 原来只在
  `dbPath && wxid` 都已设、且 dbPath 语义是数据根时才 join 出 message_0.db；只设 dbPath 没设 wxid
  （或 dbPath 已含账号/db_storage）时推不出，`sessions` 回退旧布局 MSG0.db 报"连接失败"。现在优先用
  扫描解析出的真实 db_storage/message_0.db 路径补位（只填空值，不覆盖已有配置）。
- **修 `check` 的"只有 1/20 库可读——密钥可能不对"误导（issue #24）。** `key-status` 原来拿单对
  ntKey/ntSalt 试所有库，只有种子库 salt 匹配→1/20，即使 dbKeyMap 已扫全。改成和真实读库路一致：
  按每库自己的 salt 查 dbKeyMap（derive_database_key），dbKeyMap 扫全时如实报 20/20。

## 1.32.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版把模块依赖图谱做成 Agent 维护工具，只读源码、不涉微信数据读取。

- **`project-graph` 加 Agent 维护查询入口：`--impact` / `--deps` / `--summary`。** 图谱不只是给人看的
  交互 HTML，更是给 Agent 维护项目用的机器可读工具：改一个模块前 `--impact <模块>` 查传递影响面
  （哪些模块直接/间接依赖它，按目录分组），`--deps <模块>` 查直接依赖与被依赖，`--summary` 给结构概览
  （核心枢纽与 god-file）。模块按完整路径/文件名/子串匹配，歧义返回 `MODULE_AMBIGUOUS` 候选清单不猜。
  AGENTS.md / EXTENDING.md 已写明「维护前先查影响面」。新增 4 条查询测试（含环依赖不死循环）。

## 1.31.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版新增项目模块依赖图谱，只读源码、不涉微信数据读取。

- **新增 `weflow-cli project-graph`：项目模块依赖图谱（只读源码，便于管理项目）。** 与 `wiki graph`
  （知识库概念图）不同：这张图画的是**本项目代码模块的 import 依赖**——扫 src/bin/scripts，
  生成自包含可交互 HTML（双击即开、离线）：分组着色、节点按行数大小、核心枢纽与 god-file 排行、
  点击高亮邻居、搜索定位、缩放平移。只解析 import 与行数，不执行项目代码、不联网。
  本机实测 241 模块 / 613 依赖；枢纽 _utils.py(69)、configService.ts(32)。`--json` 给图数据。

## 1.30.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版新增磁盘占用盘点，Windows 真机实测；
> 默认只 stat 文件、不打开数据库，`--top` 反查会话名时只读开库（不写）。

- **新增 `weflow-cli storage`：微信数据目录磁盘占用盘点（只读）。** 补一个真实能力缺口——同类工具有
  「盘点磁盘占用」，本仓没有。用户常问「微信占了多少空间」「删了聊天为什么还占地方」：媒体缓存
  删会话不删文件（issue #19），大头在 msg/attach、video、file。默认纯文件系统统计（只 stat 文件、
  不读内容、不打开数据库、不联网），按类别统计（消息库/图片/视频/文件/朋友圈…）；`--top N` 列图片缓存
  最大的 N 个会话（反查会话名时**只读**打开消息/联系人库，不写），`--json` 给 `weflow-storage/v1`。
  本机实测 11.0 GB，msg 占 10.2 GB。
