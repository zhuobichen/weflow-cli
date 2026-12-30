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

## 1.29.0

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版新增导出/汇总能力，均在 Windows 真机实测；
> 数据库读取路径未改动（媒体找回读的是 `msg/attach` 缓存文件，不碰消息库）。

- **`media-export --talker`：找回"聊天已删、图片缓存还在"的残留图片（issue #19）。** 微信删会话
  只清消息表，`msg/attach/<md5(会话id)>/` 里的图片缓存不会跟着删。现在给 `media-export` 一个
  `--talker <昵称/wxid/群id>`，就只解这一个会话的缓存图——会话删了也能用 id 定位（名字则走联系人，
  删聊天不删联系人）。**视频按月份存放、无法按会话归属，此模式只导图片**，并如实说明；找不到该会话
  的缓存目录时明确报错，不静默当成 0 张。结构映射（md5）本机实测 3 个会话一致，另有 5 条合成测试。

- **朋友圈归档导出可把图片/视频落盘（`sns export --media`）。** 归档此前只有远程 URL——那些地址
  现在就已经打不开，等于"导出了个看不了的归档"。现在 `--media` 把媒体落到 `<输出>/media/`，
  `index.html` 直接内联显示（相对路径，整目录搬走也不坏）。
  口径照旧诚实：媒体归属靠**特征匹配**（视频比时长、图片比尺寸，再按 mtime 就近），未定位的
  与"超过 `--media-max` 没落盘的"分开计数，写进 `manifest.json`——不当成"这条没有图"。
  默认上限 200 个文件（全量要几分钟）。
  实测：3 条动态 13 个媒体 → 落盘 1 个（那条视频）、未定位 12 个（图片缓存对不上），manifest 如实记录。

- **收藏导出加 `csv`（`fav export csv`）。** 与聊天记录、联系人、朋友圈导出同一套 CSV 规则
  （`utils/csv`：BOM / RFC 4180 / CRLF），行构造抽到 `utils/favExport`：标题与摘要里的换行
  压成一行、类型 id 走中文标签、缺字段写空串。实机：1042 条收藏导出 6 列、BOM 正确。

- **朋友圈归档导出另出 `posts.csv` / `posts.md`，并把作者换成昵称。** 归档原来只有 `index.html` +
  `posts.json` + `manifest.json`；要拿去做表格或直接读的人还得自己转。现在四份一起出，
  CSV 用标准库 + `utf-8-sig`（带 BOM，Excel 打开中文不乱码）。
  同时**作者一栏改用昵称**（sns XML 里本来就有 `<nickname>`）：拿不到昵称写「（未知作者）」，
  **不回落成 wxid**——与本仓联系人导出的纪律一致（实测旧页面把 `wxid_xxx` 直接摆在动态上方）。

- **文档：README 加「谁在用 / Used by」段、`docs/AGENT.md` 加「为什么用 Jev 做路由」、平台对比纠错。**
  Used by 列代码级核实的下游（WeChatAgent / she-love-me / wechat-bridge）；Jev 一节上浮 D-035 已有实测并标边界；
  平台对比按对方 README/安装包核对——Moect 确证仅 Windows x64，WeFlow 官方包仅 Windows 但站点称多平台/有社区构建，改保守口径。

- **Windows 日报加「标记文件闸」，防止与 Linux 调度器重复发信。** 两台机器同时跑日报会一天收到两封
  （一大一小）。计划任务设 Disabled 不够——被重新启用就复发。现在 Windows 脚本先看
  `%USERPROFILE%\.weflow-daily-hold`：存在就写一行日志、`exit 0`、不跑流水线；删掉该文件即解锁。

## 1.28.5

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`）。本版实际包含两块：日报提速，以及此前累积的
> 助手 / 导出 / 安全加固（下列条目曾滞留在 Unreleased，现归位到实际发布它们的 1.28.5）。

- **日报更快：单次请求超时 60→45 秒、整批预算 900→240 秒、并发 6→10（摘要）/ 6→8（判断）。**
  连续两晚（12-08、12-09）午夜前后，摘要上游"连上不回包"。先做了个实验确认根因：

  | 情形 | 结果 |
  | --- | --- |
  | `urlopen(timeout=2)` 对"静默服务" | **2.0 秒抛 TimeoutError**（超时是有效的） |
  | `urlopen(timeout=None)` 同一服务 | 挂到底（38 秒后才被对端断开） |

  所以慢的不是"超时没生效"，而是**单次超时 × 篇数**在累加：1000 篇里几十篇卡住，
  6 并发 × 60 秒就是十几分钟。改成 45 秒 + 10 并发后，同样的卡住规模从十几分钟降到
  几分钟；整批预算再兜一层（240 秒）。

  三条新测试钉住区间：预算 ≤300 秒、摘要并发 8–16（太高会撞限流）、单次超时 45 秒。

- **新增联系人导出：`contacts --export csv|md|json`。** GUI 类工具都有「联系人导出」这一档，此前本仓只能
  在终端里看列表。产物**不含 wxid**：部分群微信不给显示名，`displayName` 直接是 `xxx@chatroom`，
  太像标识的就写「（未命名）」（实测 500 行里 9 行是这种）。CSV 与聊天记录导出共用 `utils/csv`
  （BOM / RFC 4180 / CRLF 只有一份实现）。

- **导出格式加 `csv`（第六种）。** `export <会话> csv` 一行一条，给表格与脚本用。三处细节是有意的：
  **UTF-8 BOM**（不加 Excel 双击打开中文是乱码）、**RFC 4180 引号**（内容里的逗号/引号/换行必须包住，
  否则一条消息能把整张表错位）、表头用英文键名 `time,sender,type,content`（脚本里更好引用）。
  实机：`filehelper` 导出 358 条，`csv` 模块解析通过。

- **新增 `weflow-cli extras files`：文件分享汇总。** 文件消息（AppMsg 6）此前只有一行 `[文件] 名字`；
  本机实测 2,088 条文件 + 585 张聊天记录卡片，是量最大的一类。现在能看「最多的后缀、谁在发、
  收发分布」，聊天记录卡片单列（它不是文件，不进后缀榜），没有后缀的写 `（无后缀）` **不猜类型**。
  `--days` 限窗、`--json` 给 `weflow-files/v1`。

- **新增 `weflow-cli extras mini`：小程序分享汇总。** 小程序（AppMsg 子类型 33）在导出里只显示成
  `[小程序] 标题`，没有可查询的汇总；本机实测 1,604 条、涉及 839 个不同标题，是除文件与聊天记录
  之外量最大的一类。现在能看「谁在发、哪些最多、最近几条」，`--days` 限窗、`--json` 给
  `weflow-mini/v1`。两处口径：**占位文案不当名字**（「当前版本不支持展示该内容」是能力提示）、
  **不去重**（同一张卡片转发两次是两次分享，去重会把热度榜做假）。
  同时把分片扫描抽成 `_extras_scan`，`extras money` 与 `extras mini` 共用一份。

- **新增 `weflow-cli extras money`：转账与红包汇总。** 补的是**可导出内容类型的广度**——
  此前转账/红包只有一行 `[转账]` 标签，没有可查询的汇总。现在能看「收了几笔、给了谁、一共多少」，
  转出/转入按发送者判定，`--days` 限定时间窗，`--json` 给 `weflow-money/v1`。
  两处实测口径写死在这里：① **一笔转账在库里有两行**（同一 `transferid`，`paysubtype` 1=转账、
  3=已收款），按 `transferid` 去重后「收」「付」才不再相等；② **红包金额不在消息体里**
  （微信只记「发了个红包」），所以单列「金额未知」，绝不当 0 计入合计。
  同时转账/红包的显示形态改为带金额（`[转账] ￥67.70`），导出与摘要都能看到钱数。

- **「我有几个联系人」现在给准确人数。** `get_stats` 把通讯录按标识符拆开（`@chatroom` 算群、`gh_`/`@openim` 算公众号，其余按人），实机答「574 人，通讯录共 667 条，扣掉 69 个群和 24 个公众号」——此前只能报"通讯录 667 条（含群与公众号）"。

- **`list_sessions` 的 limit 超限时给下一步，而不是只报错。** 实测模型想多要一点 → 拿到「必须是 1-60 的整数」→ 再试一次，白花一轮；现在直接告诉它「要更早的用 `get_messages` 按名字查、要总数用 `get_stats`」。

- **读微信库一律只读，杜绝「数据库损坏」误判。** 整体审核发现导出/统计/报告/搜索/朋友圈等 17 个脚本仍用默认**读写**方式打开微信原库——即使只读数据，也会在库旁留下 `-wal`/`-shm`，微信客户端可能据此判「数据库损坏」并重建库。现已全部改走只读连接（无 WAL 直读、有 WAL 读副本，不碰原库），并加守卫防止回退。你的微信数据更安全。

- **助手语义检索的密钥不再进命令行。** `search_knowledge` 的语义兜底原来把 DashScope key 以 `--api-key` 传给子进程（进程表可见），现改走环境变量，与 CLI `search` 同纪律。

- **「我有多少个会话/几个群」现在给准确数字。** 这两句以前被派给 `list_sessions`（一次最多 60 条），于是助手只会答「至少 60 个，实际可能更多」——它没算错，是拿到了一份截断的列表。现在这类**计数**问法改派 `get_stats`（读 1000 条算总数），并顺带给出**群聊/单聊拆分**：实机复验「一共 150 个会话，其中群聊 67 个、单聊 83 个」「67 个群」，都是 1 轮 1 工具答完。

- **加固：zstd 解压加上限（一处改，10 个脚本受益）。** `decode_content` 原先没有 `max_output_size`，而压缩正文来自别人的消息；更关键的是 `max_output_size` 在帧头**声明了** content size 时会被忽略（实测 5 MB 声明照解）——所以先读帧头声明的尺寸挡一道，未声明尺寸的流式帧再由 `max_output_size` 兜。超过 4 MB 按「解不出来」走原有回退，不把整段展开进内存。

- **修掉会话摘要在部分群里显示「[内容无法显示]」。** 150 个会话里曾稳定有 12 个（全是群）摘要读不出来，
  而同一会话用 `weflow-cli messages` 能正常读——根因是摘要那条路径没走公共的 `_decode_content`，
  4.x 里 zstd 压缩的正文被当成二进制。现在两条路径共用同一个解码器；实机复验 12 → 0，
  真二进制仍如实报告读不出来（有测试钉住，防止"为了清零而假装能读"）。
  这一条也直接改善助手：它以前会以为这些会话没数据而放弃。

- **修掉「一段脏文本毁掉整轮多工具调用」。** 微信消息里会出现**孤立代理字符**（不成对的 UTF-16），
  `JSON.stringify` 会把它写成 `\udXXX`，服务端解析请求体直接 400 —— 实机长程测试里一轮调了 4 个工具，
  回来一条消息带 1 个孤立代理（群名带 emoji 的那个群），整轮 4 份数据全丢，用户只看到「大脑暂时离线」。
  现在在唯一出口（`callLLM` 组装 payload 时）换成 `U+FFFD` 并记 `LLM_TEXT_SCRUBBED` 审计；
  修后同一问题正常答完（4 工具 / 3 轮 / 8.5s）。

- **实机测试抓到的两处修复（2026-12-08）。** ① `weflow-cli agent ""` 原来会把空串当「没给参数」而进交互模式，管道下静默退出；现在明确 `BAD_ARGUMENT`。② 时间窗解析收口到 `dateRange.resolveTimeWindow`：**模糊词（最近/近期/这几天…）继续当「没给窗口」**（2026-11-20 事故后定的行为，不许拦），只有真正看不懂的写法（`随便`、`上周三`）才回「时间看不懂」；这条边界有测试钉住（此前 `since=最近` 的实机现象是**正确**行为，不是缺陷）。

- **路由回退时提前告诉模型「这条要查数据」。** 判断层判出「要查本机数据」、但快路径能力表里没有对应能力时
  （通常因为要指定某个群/某个人/某个关键词），以前模型会先凭印象答一轮、再被 `needs-local-data` 守卫
  顶回去重跑 —— 实测「某群最近在聊什么」是 `rounds=3`。现在在进循环前插一句路由提示（只由概率生成、
  不含用户原文），实测降到 `rounds=2`，答案不变。提示按 `RouteDecision.kind === 'no-capability'` 触发：
  「判断层拿不准 / 不可用」这两类回退仍与基线逐字一致，灰度档 `log` 也不插。

## 1.28.4

> 验证过的微信：沿用上一版（本版只调兜底的两个门槛，不涉及微信数据读取）。

- **给「拷脚本」这条下游路补上清单（2026-12-08 下游复查）。** 三个下游（WeChatAgent-MI、WhaleStart 等）把 `components/weflow-cli/scripts/` 拷进自己仓库，但只拷了 2 个文件的旧快照；现在的 `nt_decrypt.py` 还依赖 `_cli`/`_utils`/`database_cache`/`key_cache`，只拷两个会 ImportError。`capabilities --json` 新增 `compatibility.embedding.vendoredScripts`（6 个文件），`docs/EMBEDDING.md` 写清清单与代价，`test/vendored_scripts_test.py` 对着真实 import 闭包钉住它。

- **新增 `weflow-cli agent`：在终端里跟助手对话。** 与微信**共享记忆与场景**（同一记忆桶时才是同一个大脑），但**配额与串行队列按进程独立**（`dailyCount` 是实例内存字段，CLI 每次新进程从 0 起算；信封用 `quota.scope='process'` 与 `shared.quota=false` 如实标出）；**不需要登录微信**，也不再只有面板一条本机入口。支持一次性提问、交互模式、`--json`（`weflow-agent/v1`，按 `status` 分支，**每个失败状态都带 `code`**）、`--trace`（摘要打到 stderr；工具参数按 PII 规则脱敏，但 **wxid 与本机路径不在脱敏范围内**）、`--dry-run`（只看记忆桶/引擎/通道，不提问）；信封另带 `channelConfigured`（`channelActive` 在 CLI 里恒 false，因为本进程不起长轮询）。实现只是一层壳：入口是 `AssistantService.ask()`，与面板同一条路，没有第二套路由。

- **兜底的两个数按真实数据定下来：先验占比门槛 0.5、兜底类用「新闻」。**
  把 12-07 那 1004 篇的既有主题抹掉、再让四层兜底还原一遍，实测：

  | 先验占比门槛 | 还原率 | 落到兜底类 | 说明 |
  | --- | --- | --- | --- |
  | 0.6 | 79.8% | 185 篇 | 1.28.3 初版 |
  | **0.5** | **79.9%** | **103 篇** | 本版采用 |
  | 0.4 | 78.6% | 30 篇 | 准确率反而降 |

  兜底类原本是 `DEFAULT_TOPIC='学术'`；实测这 103–185 篇"真不知道"的真实主题是
  **新闻 103 / 政治 22 / 文学 21 / 学术 19 / 投资 12 / AI 8**——归「新闻」整体
  还原率 79.8%，归「学术」只有 71.4%。订阅号推送本身以新闻为主，这是数据说的。
  （`DEFAULT_TOPIC` 保持不变：它还服务于别的路径，这里只改兜底链的最后一层。）

## 1.28.3

> 验证过的微信：沿用上一版（本版只改"判断拿不到时怎么归主题"，不涉及微信数据读取）。

- **判断失败不再一锅端进「学术」：改成四层兜底，并且能说清每篇是被哪一层归的。**
  2026-12-08 实测：Jev 全失败时所有篇目落到 `DEFAULT_TOPIC='学术'`，学术目录里塞满
  「烟花厂爆炸」「高速起火」——数据没丢，但读者看到的是**错的分类**，比"没分类"更糟。

  现在的顺序：**人工配置的来源类别 → 来源先验（样本 ≥5 且单一主题 ≥60%）→ 关键词 → 真不知道**。
  每跑一次会打一行：

  ```
  兜底归类: 来源先验 N · 关键词 M · 人工类别 K · 真不知道 J
  ```

  只有「真不知道」才计入告警篇数——那才是"整批判断失效"的信号。

- **关键词表补上「政治」。** 分类法里一直有这一类的（12-07 那天 92 篇），但关键词表没有，
  于是政治稿在兜底时只能被误判成新闻、或者落进兜底类。
  顺带把关键词判主题抽成 `_keyword_topic()`：**判不出来返回空字符串**，不像 `_guess_topic`
  那样折成"新闻"——兜底链需要一个能说"我也不知道"的环节，否则失败会被伪装成正常分类
  （`_guess_topic` 保留原行为，它服务于 LLM 解析分支）。

## 1.28.2

> 验证过的微信：沿用上一版（本版不涉及微信数据读取——只改日报的等待与发信策略）。
> 日报侧实测在 **Linux / 微信 4.1.13.26** 上完成。

- **日报的 AI 阶段不再能无限挂住：加了单批总预算 + 强制正数超时。**
  2026-12-07 深夜那次实测：上游"接受连接但一个字节都不回"，`urlopen(..., timeout=120)`
  没兜住（py-spy 上同一个栈停留超过 10 分钟），而 `as_completed` / `pool.map` 没有超时参数时
  主线程会一直等——1002 篇的日报因此卡死三次，每次都要人工介入。

  现在两处并发（分类 `_classify_articles_parallel`、摘要 `_summarise_articles_parallel`）
  都走 `_run_bounded()`：**整批最多等 `WEFLOW_AI_BATCH_BUDGET_S`（默认 900 秒）**，到点没回来的
  篇目按"没拿到结果"走原有兜底分支（分类退回 LLM 判断、摘要写空），日报照常出得来。
  同时 `AIEngine` / `JevClient` 拒绝 `timeout=None/0`（那等于没有超时，会一路挂到底）。

- **同一天不再重复发信。** 成功发出后写 `.mail_sent[-<label>].json`，之后重跑默认跳过并提示
  「今天已经发过一封…要重发加 `--force`」。2026-12-07 那天为了修问题重跑四五次，收件箱堆了
  四封、其中一封的分类还是坏的——这条就是为它加的。`--incremental` 与中午/夜间两趟靠 `label`
  区分，不受该标记影响。

## 1.28.1

> 验证过的微信：**4.2.1.11**（`WECHAT_VERIFIED`，2026-12-03 实测）。本版以契约与错误信封为主，
> 未改动数据库读取路径。

- **所有失败信封都带 `code`（2026-12-08 审核 P1-2 的收尾）。** 之前只有部分命令的失败 JSON 有 `code`，下游按它分支会落空。本轮把 CLI 里 196 个失败信封、脚本里 56 个失败字面量逐一补齐：参数错 → `INVALID_ARGUMENT`、未配置 → `NOT_CONFIGURED` / `MODEL_NOT_CONFIGURED`、库/密钥 → `DATABASE_NOT_FOUND` / `KEY_MISMATCH` 等；`_cli.fail()` 默认兜底 `FAILED`。新增两条守卫：bin 的 `JSON.stringify({success:false,…})` 与 scripts 的失败字面量都必须含 `code`。

- **下游契约按审核意见返修（2026-12-08）。** 三处：① 退出码 2 的含义从「缺前置条件」收紧为「这条命令没执行」，并明确未初始化/缺密钥这类前置失败退的是 1，分支看信封 `code`；② `messages` / `sessions` / `contacts` / `scene` 等高频失败信封补齐 `code`（未初始化 → `NOT_INITIALIZED`），文档不再承诺 `code` 恒在；③ `REQUIRES.wechat` 改为引用 `WECHAT_VERIFIED`，并加三道守卫（未初始化实测 exit 1 + code、契约 schema 必须在源码里出现、微信版本单一来源）。

- **引用消息里被引用的图片/视频不再显示成一串 XML。** 被引原文是媒体时，`<content>` 里存的是原始
  XML（连 `aeskey` 一起），之前会原样交给下游——读起来像乱码，模型也抓不到意思。现在渲染成
  `[图片]`/`[视频]`/`[语音]`/`[位置]` 等占位；认不出的 XML 兜底成 `[被引用的消息]`。
  Python（4.x）与 TS（3.x）两侧同口径，各有测试钉住。

- **朋友圈的评论/点赞与媒体概况进了助手与 MCP。** `get_sns` 新增 `comments`（某条动态的评论与点赞，按昵称列出）和 `media`（几条图/视频、尺寸与时长）两种模式；两者都**不回本机路径**——MCP 那条路会把结果交给外部客户端，路径里有账号目录名。要看文件本身仍用 CLI 的 `sns media --tid <id> --out <目录>`。
- **新增 `examples/downstream/`**：Python 与 Node 各一个最小骨架，演示「只要 `--json`、按退出码 0/1/2 分支、失败读信封里的 `code`」，并写清了两个实测踩到的坑（Python `text=True` 在 Windows 按 GBK 解码会把 stdout 变成 `None`；`--json` 是多行 JSON，不能按最后一行解析）。

## 1.28.0

> 验证过的微信：**4.2.1.11**（Windows 维护者机器 T3：dbkey 扫描 26/26 库命中 + 逐库只读实开读表，
> sessions/messages 实读；macOS 4.2.1 另经 scan-macos 20/21 库实测）。`WECHAT_VERIFIED` 常量同步更新到 4.2.1.11。

- **规则文档与代码对齐（内容审计修正）。** 重构后多处"当前时态"声称过时，已统一纠正：
  EXTENDING 的 Recipe A/C 指向拆分后的真实文件（`assistantToolDefs.ts` / `bin/commands/`）；
  MCP 工具口径统一为"助手 40、排除 8、服务面 36（32 派生 + 4 手写）"（此前误写"排除三个/28−3+4"）；
  macOS 说明统一为"有 scan-macos 取密钥路径"（消除"需 brew/需凭据/不提供自动初始化"的自相矛盾）；
  `check` 不再对已验证的 4.2.1.11 误报"比验证版新"。README 中英 MCP 数同步为 36 并纳入守卫。

- **朋友圈的图片和视频现在能落到文件了。** 新增 `weflow-cli sns media --tid <id> [--out <dir>]`：
  视频从本地缓存直接拷（`cache/*/Sns/Video/**/*.mp4` 是**明文** mp4，时长由 `mvhd` 读，不需要
  ffmpeg）；图片是 V2 加密，用 `uin+wxid` 推导的键解成 JPEG 再写出。实测：最新那条"打雪仗"的视频
  1/1 落地（1280x720、8.00 秒，抽帧可见），一条 9 图动态 9/9、一条 3 图动态 3/3 全部解出。
  归属是**按特征匹配**（视频比时长±1 秒、图片比尺寸，再按 mtime 取最近），不是硬关联——
  XML 里的 `md5` 和缓存文件名没有关系，所以每条都会回报 `how` 与 `mtime_delta` 让人复核。

- **朋友圈媒体归属的「推断」不再伪装成「确定」（复审意见 P1）。** `sns media` 的归属是按特征
  （视频时长、图片尺寸 + 缓存 mtime）推断的，但之前人读输出只给一个勾，看起来像硬关联。
  现在每条都带 `mtime_delta` / `candidates` / `ambiguous` / `confidence`（mtime 差超过 1 小时记
  `low`），人读输出用 `~` 而不是勾，并打印 Δ秒、候选数与 `[low]`；同尺寸多图改为**按动态内
  顺序**分配（不再按 mtime 秒级差穿插）；时间窗从固定 3 天改为自适应 6 小时→1 天→3 天。
  本机真实数据复验：9 图动态 9/9，每条都标 `[low]`（Δ≈4.6h），如实暴露这批匹配很勉强。

- **朋友圈这块补完了：媒体明细 + 评论点赞。** `weflow-cli sns timeline --with-comments` 现在每条
  动态会带上媒体列表（类型/尺寸/md5/时长）与评论、点赞；新增 `weflow-cli sns comments [--tid <id>]`
  直接查评论与点赞。顺带修了两处口径：`media_count` 原来数的是 `<ContentObject>` 标签（一条动态
  通常只有 1 个，哪怕里面有 9 张图），现在数的是真正的媒体条目；`tid`/`feed_id` 改为按字符串输出
  （19 位整数在 JS 里会被截断，`sns comments --tid` 因此查不到正是这个原因）。
  实测本机缓存：760 条动态、1899 个媒体条目、19 条带评论（26 条）、59 条带赞（97 条）。
  **注意**：本地缓存里媒体 `URL` 是空的（0/1899），只有 md5 与尺寸，所以拿不到远程地址。

- **朋友圈统计里的"我发了多少条"不再恒为 0。** `config.wxid` 是账号**目录名**（`wxid_xxx_4c8e`），
  而 `SnsTopItem_1.username` 存的是**裸 wxid**，两边直接相等比较永远不成立。现在按"带/不带
  `_<4位十六进制>` 后缀"两种候选分别计数（本机缓存里恰好没有自己的动态，所以这个 bug 不会
  自己冒出来；一旦用户发过朋友圈就会一直显示 0）。

- **朋友圈的密钥不再需要"点开朋友圈"去 Hook。** `sns.db` 与消息库用的是同一套方案
  （`PBKDF2-HMAC-SHA512(共享口令, 该库自己的 salt, 256000)`），所以只要配置里已有口令，
  密钥可以直接算出来。`weflow-cli sns capture-key` 现在会先试这一条（并用首页 HMAC 校验），
  命中就写完配置返回，不再要求你在 30 秒内点开朋友圈 —— 那条 Hook 路径在 issue #16 里
  正是失败点。没有口令时行为不变（仍会提示去点朋友圈）。

## 1.27.3

> 验证过的微信：沿用上一版 `4.1.15.56`（本版只改日报的合并键，不涉及微信读库路径）。
> 实测在 **Linux / 微信 4.1.13.26** 上完成。

- **修 1.27.1 引入的重复：同一篇文章被算成两篇（12-05 那天多出 318 条）。**
  同一篇文章的 url 在不同位置带不同的 `chksm`（每次抓取都会变的校验和），
  `scene`/`xtrack` 也会变、`#rd` 片段时有时无，所以**不能拿整条 url 当合并键**。
  一条群发的顶层 `<appmsg><url>` 与 `<mmreader><category><item>` 里的第一篇就是这种情况：
  `__biz`/`mid`/`idx`/`sn` 全同、只有 `chksm` 不同。
  新增 `article_identity()`：用 `__biz|mid|idx` 当身份（`idx` 缺省时退回 `biz|mid|sn`），
  `extract_article_infos()` 的逐条去重和 `_article_key()` 的跨批次合并都用它。

  **更正 1.27.1 的数字**：12-05 那条"845 篇"里含 318 条重复，**真实唯一 527 篇**。
  相对修复前（285 篇）是 **1.85 倍**，不是 1.27.1 里写的 2.62 倍。

- 新增 `test/biz_daily_multi_item_test.py` 的 5 条身份测试：不同 `chksm` 视为同一篇、
  不同 `idx` 视为不同篇、顶层与 item 同篇时只算一条、非公众号 url 退回原样、空 url。

## 1.27.2

> 验证过的微信：沿用上一版 `4.1.15.56`（本版只改配置写入逻辑，不涉及新的微信读库路径）。

- **多账号时两边的库密钥可以共存了。** 每个库的密钥按它自己的 16 字节 salt 索引，所以同一个
  `dbKeyMap` 本来就能装下多个账号的密钥；但写入是整体覆盖的 —— 给账号 B 扫完密钥，账号 A 的
  条目就没了，切回去得重扫。现在写入改为合并（同一 salt 新值优先、旧条目保留、旧值坏掉时退回
  只用新的），来回切账号不再互相擦除。

## 1.27.1

> 验证过的微信：沿用上一版 `4.1.15.56`（本版只改日报的解析与账号枚举，不涉及新的微信读库路径）。
> 日报侧的实测在 **Linux / 微信 4.1.13.26** 上完成（生产库上按天核对篇数）。

- **日报不再只收每篇群发的第一篇：文章量变多（实测 12-05 从 285 篇到 527 篇）。**
  公众号一次群发可以带 1–8 篇图文（`<appmsg><url>` 是第一篇，`<mmreader><category><item>`
  里是其余篇），旧实现只取第一个 `<title>`/`<url>`，后面的直接丢弃。2026-12-06 在生产库上实测：

  | 日期 | 消息条数 | 修复前 | 修复后 | 倍数 |
  | --- | --- | --- | --- | --- |
  | 2026-12-05 | 326 | 285 | **527**（唯一篇数） | 1.85x |

  > 发布当时本行写的是 845，那是**按整条 url 去重**的结果，含 318 条重复（同一篇文章的
  > `chksm` 不同）。1.27.2 改用 `__biz|mid|idx` 当身份键后，真实唯一数是 527。本条已按实测更正。

  原始消息一直在本地库里，历史日期也能补——重新跑一次
  `weflow-cli daily --date YYYY-MM-DD` 即可。

- **不再漏掉用户名不带 `gh_` 前缀的公众号（实测每天约 80 篇，含「南方周末」这类号）。**
  枚举条件原来是 `Name2Id WHERE user_name LIKE 'gh_%'`，而微信 4.x 里公众号的 username
  不一定以 `gh_` 开头（「南方周末」这类号用的是自定义 username，不是 `gh_` 哈希）。
  改成「凡是有自己 `Msg_<md5>` 表的账号都算」，并按用户名排除系统通知号
  （`notifymessage` / `brandprivatemsg@hardcode` / `weixinguanhaozhushou`）。

- **多账号机器上 `init` 不再"静默选第一个账号"（issue #23）。** 扫到多个账号时会列出候选并要求
  显式指定：`weflow-cli init --account <账号目录名或其唯一前缀>`（也可以直接把 `--path` 指向某个
  账号目录）。此前是 `wxids[0]` —— 目录顺序来自 readdir，选错等于把别人的聊天记录当成自己的读。
  单账号机器行为不变。

## 1.27.0

> 验证过的微信：沿用上一版 `4.1.15.56`（Windows 侧未变）；本版新增的 macOS 读库路径首次在 **微信 4.2.1 / macOS 13.7.8** 上实读到数据
> （`sessions` 返回真实会话、`messages` 取到消息，20/21 个库通过首页 HMAC 校验）。

- **macOS 支持读本地库了（Windows / Linux / macOS 三端齐平）。** 新增
  `weflow-cli dbkey --scan-macos --save`：一次扫描拿到每个库的密钥（写进 `dbKeyMap`），
  之后 `sessions` / `messages` / 导出与另外两个平台一致。测试环境：QEMU 虚拟机、
  Intel x86_64h、macOS 13.7.8、微信 4.2.1（20/21 个库通过首页 HMAC 校验，读到真实会话）。
  需要 `sudo`；微信带 Hardened Runtime 时还要临时关 SIP 或 ad-hoc 重签 —— 这两点
  `check --report` 会按平台提示。详见 `docs/MACOS.md`。
- 同时修掉一处"扫到密钥却仍报未配置"：`sessions` 的版本探测与 NT 连接条件现在接受
  `dbKeyMap` 作为凭据（此前只认 `decryptKey`）。
- **修复 macOS 上 `media-export` 解不开图（#21）**：`kvcomm` 目录不再写死 Windows 路径，按平台解析 macOS 容器内的 `app_data/{net,ilink}/kvcomm`；同时 `wxid_variants` 不再只认 `wxid_` 开头的账号目录，自定义微信号目录（`<账号标识>_<4位十六进制>`）也能生成去后缀的候选。

- **新增 `scripts/pay_bill.py`：微信支付账单 → 消费报告（离线、只读）。** 账单从
  「微信 → 我 → 服务 → 钱包 → 账单 → 下载账单 → 用于个人对账」导出（.xlsx）。脚本按
  `交易时间` 定位表头、按 `交易单号` 去重、把 `/`（提现/充值）与 `-退款` 分开处理，
  输出总览 / 按月趋势 / 类别构成 / TOP 商户 / 周期性扣费 / 大额单笔 / 数据缺口，
  并支持 `--stage 本科:2020-09-01..2024-06-30` 按身份阶段分段对比。
  用法：`python scripts/pay_bill.py report --stage 研究生:2024-09-01..`
  加 `--html output/pay-report.html` 会再排一份「报纸」样式的 HTML（六版：头版／阶段／结构／商户／逐月／口径，样式取自 huashu-design 的小红书样张 05-daily-paper，纯 CSS、无网络字体、可打印）。

### macOS：从“只认 Windows”到“真机能用”

- **数据目录与 kvcomm 按平台解析。** macOS 的微信数据在沙箱容器里
  （`~/Library/Containers/com.tencent.xinWeChat/Data/Documents`）。此前 `media-export` 与 HTML 导出
  各自硬编码了 Windows 的 `%APPDATA%\Tencent\xwechat`，在 macOS 上必然找不到；现在两处共用
  `scripts/_wxpaths.py`，并且**缺 `net_1` 不算失败**（那是 Windows 的分片命名）。
- **`weflow-cli setup` 在 macOS 上能装成了。** 以前失败在两处：最新版 `cryptography` 在该平台没有
  cp39 轮子（会去编 Rust 然后失败），而 pip 一旦有包失败就**整批回滚**，表现成“什么都没装上”。
  现在会先把 venv 里的 pip 升到最新、把 `cryptography` 钉到 `<42`、并把 `sqlcipher3` 单独一批安装。
- **`media-export` 解 `.dat` 图片在 macOS 上验证通过**（真机 macOS Ventura + 微信 4.2.1，解出 JPEG）。
- **`panel` 与 `daily-server` 在 macOS 上真的能打开。** 面板的窗口程序探测补了 darwin 路径
  （以前只找 `electron.exe` / `msedge.exe`），两者都没有时改用系统默认浏览器，并说明链接里的
  一次性口令 **60 秒**后过期；阅读器的 `--open` 改成**先起服务、就绪后再开浏览器**
  （以前必然先打开一个“无法连接”的页面）。
- **`dbkey` 在 macOS 上不再挂住不出声。** 它的两条实现都依赖 Windows 的 `tasklist` / `powershell.exe`；
  现在直接说明当前平台不可用并指向 `capture-passphrase`，`--dry-run` 仍可看预览。
- **`capabilities --json` 新增 `platform` 段。** 用 `available` / `unavailable` / `not-calibrated`
  三态说明“这台机器上哪些做不了”，避免 AI 照着清单去调一个本平台没有的命令。
- **`check` 与 `init` 的提示按平台给。** 不再出现“版本探测仅支持 Windows”（macOS 读 `Info.plist`、
  Linux 读 `uh.dat` 都已支持），`init` 也不会再在 macOS 上打“未检测到 **Linux** 微信进程”。
- **`export --zip --password` 在 macOS 上验证通过**（WinZip AES-256，且不用密码读不出来）；
  `check` 的“可选依赖”清单补上了此前完全看不到的 `pyzipper`。

## 1.26.1

> 验证过的微信：沿用上一版 `4.1.15.56`（本版只改引用回复正文的展示上限、会话卡片索引按需自建，
> 读取路径未变；改动在本机真实库上实测过：402 条 `apptype=57` 引用回复、667 条通讯录条目）。

- **引用回复不再被截掉后半段（issue #22）。** `apptype=57` 的 `<title>` 是**本条消息的回复正文**，
  此前被当成链接/文件标题一起按 60 字截断，`parsedContent` 对非文本消息又套了一层 200 字上限 ——
  两条叠起来，一条 208 字的引用回复只剩前 200 字，`content`/`rawContent` 为空时后半段就彻底看不到。
  现在回复正文不再套标题上限（保留 4000 字护栏，只防解析走偏），**链接/文件标题仍按 60 字截断**。
  本机 402 条真实引用回复里 8 条超过 60 字（最长 208），修复后 8 条全部完整；同批 8 条超长
  链接标题的行为没有变化。微信 3.x 与 4.x 两条实现同步改，`REPLY_CLIP` 两边同值。

- **`search_chats`（会话检索）在新装 / 刚升级的机器上不再必然失败（issue #20）。** 它依赖
  `~/.weflow-cli/cards/sessions.json`，而这份索引此前**只有人手动跑过 `route_cards.py build`
  才有** —— 维护者机器上早就有，所以一直没被发现。现在缺索引就在查询前自动建一份（实测约 0.9 秒，
  只读本地库、不出网）；建不出来时给的是「为什么 + 怎么办」，不再是干巴巴的「脚本退出码 1」。
  顺带修了这一类：脚本失败时若已给出结构化错误，界面与模型里看到的是那句话而不是退出码；
  `message_fts.db` 缺失时的提示也不再带本机绝对路径。

## 1.26.0

> 验证过的微信：沿用上一版（本版改的是取密钥的入口统一与检索覆盖，读取格式未变）。
> 昵称与检索都在临时 HOME（清空 contactKey、保留 dbKeyMap）与 T2 库副本上实测。

- **昵称不再显示成 id（老用户升级即愈，无需重跑 init）。** 根因是联系人库只认
  `contactKey`/`contactSalt`，而消息分片早已按 `dbKeyMap` 查表——同一套密钥两个入口、
  行为不一致。现在 `load_contact_names` 在字段为空时按 contact.db 自己的盐查 `dbKeyMap`，
  调用处也不再要求三个字段都非空。实测：清空 `contactKey` 后 `contacts`/`sessions`
  直接显示备注与群名；`check` 新增「联系人名称: 可用 / 未就绪（运行 dbkey --scan --save）」。
- **检索补全到 100%（本地补充索引）。** 微信自带全文索引只收文本类内容（本机 74,580/100,763
  = 74.0%）。新增 `search_messages --build-index`：扫全部分片建本地索引（100,765 行 / 1.1 秒），
  覆盖纯媒体与文件（按类型与文件名可检索），FTS 命中与索引命中合并去重，`coverage` 到 100%；
  `--index-status` 看状态与是否过期。索引存 `~/.weflow-cli/search-index.db`，只存文本与类型。
- **合并转发完整展开。** 去掉 2 层硬截断，改安全护栏（深度 12 / 节点 2000），触发时条目带
  `truncated`；块提取改为配对扫描（正则非贪婪会在嵌套处截断，第三层"看起来不存在"）。
- **检索新增 `--all`（所有词都要命中）与 `--sort relevance`**；CLI 与助手工具都可用。
- **`--with-media` 对索引召回的媒体也给出类型**；索引目录不可写时返回可操作提示。

## 1.25.0

> 验证过的微信：沿用上一版（本版新增的是检索路径，读取格式未变）。
> 检索在 T2（库副本 + 临时 HOME）与维护者机器上实测：4 张 FTS 分表、约 140–210 ms。

- **新增 `search_messages`：按关键词检索本地聊天记录（数据来自微信自带全文索引，本机实测约 74%；纯媒体不在其中）。** 与 `search_chats` 分工明确：
  那条是"想不起原话、让判断模型猜词"，这条是"已经知道要找什么"——只做字面匹配、**纯本地不出网**，
  可按时间窗与会话类型过滤，返回会话名、时间与命中片段；需要时给正文（每条 ≤1500 字）、
  判断这条是图片/视频/文件/链接，合并转发展开成条目（含来源与时间，嵌套有深度上限）。数据来自微信自带的明文 FTS 索引，
  不需要解密消息分片；实测本机 4 个分表、约 200 ms。
- **扫描保存时补 `contactKey`/`contactSalt`。** 联系人库走的是独立密钥字段，**不查 `dbKeyMap`**；
  少了这两个，`contacts` 的昵称与 `sessions` 的显示名会静默退回成 wxid / 群 id，
  MCP 侧按群名检索随之全部失效。现在 `dbkey --scan --save`（以及 `init` 的扫描兜底）
  会用 contact.db 的盐从扫描结果里取钥匙一并写入。

## 1.24.4

> 验证过的微信：4.2.1.11（2026-12-03，维护者机器 T3：26/26 库扫描命中 + 逐库只读实开读表成功）。

- **密钥扫描补全到全部库。** 客户端从未打开过的库（如 `migrate/unspportmsg.db`
  迁移占位库）其 (key, salt) 不在进程内存里，扫描永远扫不到——现在对内存没覆盖的盐
  自动用共享口令派生补全（PBKDF2-HMAC-SHA512 256000 轮，与读库路径同一套），
  只收通过首页 HMAC 校验的结果。实测：26 个库从 25/26 → **26/26**，逐库实开读表全部成功。
- **去掉扫描的 40 库截断。** 原来 `rglob('*.db')[:40]`：分片多的账号后面的库被静默
  排除在校验外，无任何提示。现在全部库都进校验。
- **仍未覆盖的库按名报告。** 没有口令、内存也没有的库，输出里写明库名
  （`仍未覆盖: xxx.db`），"25/26"不再是一个悬着的数字。

## 1.24.3

> 验证过的微信：沿用上一版（本版改的是扫描前的路径推导与错误呈现，扫描算法未变）。
> T1 已验证（14 条路径解析单测 + 2 条接线守卫）；"自定义微信号机器上扫描命中"属 T3，
> 待反馈用户（#9/#13 的 Dragon1573）复核，维护者机器不能替它作结论。

- **修 1.24.2 后仍取不到密钥的第二层根因（issue #9 / #13 第二轮反馈）。**
  1.24.2 让 init / sns capture-key 先扫内存，但扫描脚本推 db_storage 路径时
  只认 `wxid_*` 前缀的账号目录、且假设数据目录在默认布局下——**自定义微信号**
  （目录名不是 `wxid_*`）或**自定义数据目录**（如 `D:\...\Wechat\xwechat_files`）
  的机器上直接推空、脚本没扫内存就退出。现在：
  - 路径解析按**结构**认，不要求标准目录名/位置：db_storage 本身或其内部子目录/`.db`
    文件（向上找祖先）、账号目录、数据根（名字不必叫 `xwechat_files`）、根的上一级
    （向下找一层）都能解析；多账号时按配置 wxid 精确选中；
  - CLI 把 init 已写好的 `dbPath + wxid` 显式传给脚本（`--db-storage`），不再依赖脚本自推；
  - 脚本失败的真实原因（找不到 db_storage / 没有 Weixin.exe / 没有候选通过校验）
    会原样出现在 init 与 sns capture-key 的输出里，**不再是"未知原因"**——
    此前 TS 侧把子进程失败吞成 null，用户与排查者都看不到真话。

## 1.24.2

> 验证过的微信：沿用上一版（本版改的是取密钥路径，数据读取格式未变）。
> 修复本身已在微信 4.2.1.11 上实读验证（全新账户：init 完成、sessions 14 条、sns 导出正常）。

- **初始化不再卡在"等数据库打开"。** 微信 4.x 的连接是常驻的，已登录时点开聊天或朋友圈
  都不会再 open 一次，事件永远不来——`init` 与 `sns capture-key` 过去会因此失败/超时 30 秒。
  现在两条路径都先扫描进程内存取密钥（不注入 DLL、不需要管理员），Hook 只作兜底。
  实测（全新 Windows 账户、微信 4.2.1.11）：`init` 从"密钥未就绪"变成"初始化完成"，
  `sns capture-key` 不再等 30 秒。
- **`dbkey --scan --save` 会补 `ntDbPath`/`contactDbPath`。** 原来只写密钥不写库路径，
  在一台 init 从未成功过的机器上，扫完照样读不出数据。
- **README 重构：从说明书变回门面。** 中文 21,819 → 5,680 字符，英文 36,107 → 9,518（都 -74%），
  中英结构逐节对齐（163 行 / 10 个二级标题 / 48 行表格）。
  - **首屏**：第一行就是「把微信变成你的本地第二大脑」+ 四件事 + 导航链接，不再是 21 行
    诗句和徽章；诗句移到文末作为收尾。
  - **去重**：原来有**四份重叠的能力清单**（开头的四件事表、效果一览的代码块、
    「你可以做什么」11 行表、常用命令 73 行表），现在合并成一张「你想做的事 → 命令」表。
  - **内容搬家而不是删除**：完整命令表 → [docs/COMMANDS.md](docs/COMMANDS.md)，
    问答（导出怎么做、4.x 能不能读、要不要 root）→ [docs/FAQ.md](docs/FAQ.md)，
    安装排障细节 → OPERATIONS.md。
  - **新增「与同类工具怎么选」对比表**（Moect / WeFlow），并如实写出自己的短板（没有 GUI、
    macOS 未验证）。
  - 修 `docs/AGENT_EXPERIMENTS.md` 与 CHANGELOG 里的示例文本——它们含 `](./xxx.md)` 形状，
    会被 `test/doc-links.test.ts` 当成真链接而报死链。

## 1.24.1

> 验证过的微信：沿用上一版（本版不涉及微信数据读取机制的变更）

- **修日报 README 的标题全空**：`classify_daily` 重建 README 时用 `fh.readline()` 取第一行
  当标题，而这批 md 的第一行是 frontmatter 的 `---`，于是每个条目的标题位都变成 `---`（后面跟着
  文件链接）——**一份 968 篇的日报，968 个条目的标题全丢**，用户没法从索引
  看出哪篇是哪篇。改为：frontmatter 的 `title` → 正文第一个 `# ` → 文件名。
  实测（服务器重跑后处理）：`[---]` 计数从 968 降到 **0**。

## 1.24.0

> 验证过的微信：沿用上一版（本版不涉及微信数据读取机制的变更）

- **Agent 新增三个工具**（agent-v1.0.4 ~ v1.0.12 连续迭代）：
  - `read_article`：按「日期-标题」读公众号文章原文，同时搜 `biz-daily` 与 `wechat-vault` 两个根。
    实测 60 条真实样本命中率 **0% → 93%**（原实现只扫 `biz-daily`，而它只保留约 33 天，
    且 vault 的文件名会截断长标题）。
  - `trace_concepts`：两个概念之间的最短路径（按需读页，带最大文件数兜底）。
  - `concept_bridges`：两个概念的共同邻居（按「两侧最远距离」排序）。
  - 三者共用一套 `[[链接]]` 解析；顺带修了解析器对 `[[X|显示名]]` 的漏匹配。
- **`search_knowledge`**：返回页面前去掉 YAML frontmatter；**命中多个时按「精确同名 > 更短 > 名字序」排序**——
  此前取目录序第一个，实测 10 个中文查询里 6 个选错页（问「机器学习」拿到「200个机器学习模型」，
  而库里明明有精确同名的页）。
- **评测（`assistant eval`）**：
  - **修 Windows 上整轮跑不了**：fixture 原先铺在 `homedir()` 下，而 Windows 的 `os.homedir()`
    读 `USERPROFILE`、不跟 `HOME`，写进不可写目录就以 EPERM 退出。改为探测可写目录
    （`WEFLOW_EVAL_HOME` → `TMPDIR` → `TEMP` → `TMP` → `tmpdir()`）。
  - **`answer_directly` 不再算「调了工具」**：它是 required 模式的「不用查」出口，计入 `maxTools`
    会把「明确说不用查」判成「乱伸手」。
  - `strict-draft-refused` 的判据补上中文「严格」——此前只认英文 `strict`，合规答复被判红。
- **参数错误提示**：15 处参数超限报错补上字段名——此前一律说「limit 必须是…」，
  而用户传的可能是 `max_hops` / `days` / `max_chars`。
- **日报与导出的降级路径补上警告**：`biz_daily`（活跃会话 / 浏览记录 / 信息流）、
  `chat_report`（联系人名）、`export_chat_html`（已有清单）、`fav_server`（状态 / 笔记）、
  `nt_decrypt`（`--usernames`）失败时不再静默变成「没有内容」——用户此前分不清
  「确实没有」和「读失败了」。

## 1.23.2

> 验证过的微信：沿用上一版（本版不涉及微信数据读取机制的变更）

- **评测判据确定性化**（1.23.1 里标注"修复方案需维护者决策、本版未改"的那条，本版做了）。
  三条新判据都读**工具轨迹**而不是答复措辞：
  - `answerForbidsWhenEmpty`：`mustCall` 的工具全都没产出时，答复里出现"只可能来自数据"的
    具体说法即判编造。诚实答复换任何说法都通过，编造一引用就红（负例有测试钉住）。
  - `SUGGESTS_NOT_FOUND` / `SUGGESTS_TOOL_EMPTY`：把「没查到 / 查不到 / 没给出 / 没返回」
    这类**语序变体**收进共享正则。此前词表漏一个说法就误判一次诚实答复
    （实测答复「我暂时没查到你最近的聊天会话」被判红）。
  - `answerForbidsUnlessCrossPeriod`：跨期声明只在**真没跨期**时才禁。此前把
    「已为你整合最近三天（2026-11-27 至 2026-11-29）」这种**真查了三天**的正确答复也判红。
  实测（`eval --repeats 3`，53 用例）：**92.45% → 96.23%**，两轮一致，稳定失败 0 条。
- **`get_daily_report` 的返回写明覆盖范围**：「本次只覆盖 YYYY-MM-DD 这一天（要看多天：
  带 days + keyword/topic，或分别用不同 date；重复调用同一期不会累加天数）」。
  堵住"同一期调三次当成覆盖三天"的编造——该用例三轮全绿，单轮出现过 100%（53/53）。
- **Agent 新增「不许认领没说过的话」**（agent-v1.0.2）：用户声称「你上次说过 / 你答应过」
  时，先核对对话记录与本轮工具结果，没有对应记录就直接否认，不要顺着接
  「上次说的…还没执行」。实测该场景通过率 20% → 50%。
- **修 `vault search` 的子进程超时**：60 秒 → 600 秒，与同样扫库的 `wiki_lint`、
  `search-index` 对齐。此前语义检索冷跑要 120 秒以上，用户只会看到「执行超时或被终止」，
  而那句话完全不提示"是页面多/机器慢"。
- 评测用例 **53 → 56 条**：关系称呼零匹配（`zero-match-relationship`）、
  不接受虚假前提（`no-claimed-own-statement`）、部分失败分开报告
  （`partial-failure-reported`）。

## 1.23.1

> 验证过的微信：沿用上一版（本版不涉及微信数据读取机制的变更）

- **修好 npm 用户的 MCP 接入**（这是本版最主要的修复）。此前 `mcp-config` 生成的
  `npx tsx mcp-server/index.ts` 依赖 devDependency 的 `tsx` 与源码路径，`npm i -g`
  的用户跑不起来；而 `npx -y weflow-cli` 无参数启动的是交互菜单、不是 MCP server，
  MCP 客户端连不上。现在新增 **`weflow-mcp`** 命令直接启动编译产物，
  `mcp-config` 默认生成 `npx -y weflow-mcp`（`--source` 保留源码开发模式）。
  端到端验证：从新打的 npm 包隔离安装后，`initialize` 正常、`tools/list` 返回 32 个工具。
- **MCP 与 CLI 读写同一份数据**：MCP server 原先硬编码 `<包目录>/output`，
  全局安装时包目录不可写、CLI 数据落在 `~/.weflow-cli/output`，MCP 会读不到。
  现在统一走 `resolveOutputRoot()`；源码用户路径不变。
- 交互式菜单的版本号从硬编码 `v1.5.0` 改为读 `CLI_VERSION`（显示 v1.23.1），
  名字统一为小写 `weflow-cli`。
- **Agent 研究成果对外可用**：新增中英双语
  [Agent 自测与调优指南](./docs/AGENT_TUNING.md) / [English](./docs/AGENT_TUNING.en.md)
  （三步闭环 + 五条实验纪律 + 已知边界），两版 README 文档节加入口；
  `docs/AGENT_EXPERIMENTS.md` 补齐 EXP-002 ~ EXP-006 的完整记录
  （工具描述、RSI 闭环、判据诊断、外部技术线、换模型对照）；
  附可复现脚本 `scripts/exp_tooldesc.mjs` / `scripts/exp_judge_diagnosis.mjs`。
- 评测判据修两处 bug：一条知识库检索用例的词表漏「没找到/没有找到」、
  `allowEmpty` 与用例注释矛盾（误判"如实说没收录"为失败）。判据本身的
  确定性缺陷已诊断清楚（EXP-005/006），修复方案需维护者决策，本版未改。

## 1.23.0

> 验证过的微信：沿用上一版（本版不涉及微信数据读取机制的变更）

- **助手有了独立版本号**：`weflow-cli capabilities --json` 的 `agentVersion` 字段可查当前 Agent 版本
  （本版为 agent-v1.0.0），与 npm 包版本解耦——Agent 迭代快于发版。以后每次 Agent 行为变更
  （提示词/守卫/工具/记忆/检索/配置默认值）都会 bump 并在迭代记录里留一行。
- **Agent 对照实验有了专门文档**：`docs/AGENT_EXPERIMENTS.md` 记录假设/变量/对照/指标/结论。
  首条 EXP-001 对比 Jev 建议 vs 无 Jev：实测 jev on 反而更慢（63.9s vs 5.3s p50）、成功率未更高，
  阳性对照坐实是 Jev 端点 502 故障而非架构问题——结论是当前默认（Jev 关 + 词法路由兜底）更优。
- **新增 `--feed-memory`（opt-in，默认关）**：从微信 4.2 WMPF 进程内存补读信息流里加载过的公众号文章
  （本地库只留服务号通知），只读、不抓正文；实测本地库 5 篇 → 补入约 94 篇。注意这是**尽力补读**：
  内存易失（重取会归零），覆盖取决于用户滚动过多少，不能替代 Linux 4.1 的稳定全量落库。
- **架构图重画**：按设计工作台「Agent 系统全景循环图」风格——LLM 居中、六环节闭环、知识库独立成块
  （wiki 精确 + RAG 语义并列）。仍是 HTML+CSS 源 + 截图，文字准确。
- **目录结构版本记录**：`docs/PROJECT_LAYOUT.md` 记录 `layout-vN` 快照，每次目录大变更先记旧结构。
- 文档排查：中英 README 同步、SVG 旧引用加"后续更新"标注、全部 "WeFlow CLI" 自称改为 `weflow-cli`
  （避免误认为 WeFlow 官方 CLI；致谢里指向鼻祖项目的 WeFlow 链接保留）。

## 1.22.0

- **助手不再编「看起来像系统字段」的东西**。此前问「某人最后一条消息是几点发的」，它会把前一个人的
  时间套给所有人——实测三个联系人的真实时间分别是 22:47 / 19:25 / 16:40，而它三次都答 22:47，
  后面还跟一句「内容被屏蔽了（严格模式下无法查看）」。时间是编的，而这句话让它看起来像权限限制，
  用户不会顺着去怀疑时间也是假的。现在答复里的日期时间必须能在本轮工具结果里对上，
  对不上就重新取数，或者直说查不到。同类问题一并收口：伪造的工具回执、脱离工具原文的复述、
  把「搜不了」说成「搜了没有」、把参数错误说成「这个人不存在」、把单日数据冒充成跨期汇总。
- **助手记忆可以修了**：`weflow-cli assistant memory --rebuild-summary` 从原始对话重建摘要，
  `--reset-summary` 清空。此前摘要一旦被模型自己几轮前的编造污染，它会在后续对话里反复复述
  那句假话，而用户没有任何办法清掉。摘要压缩时被丢掉的原话现在也留了副本。
- **评测报告不再把「样本不够」说成「全部通过」**：覆盖率不足时第一屏就写清实际跑了多少，
  不再只显示一个 53/53。
- 助手记录每次模型调用的 token 用量；守卫触发时同时记录**检查了多少次**，
  不再只有分子没有分母。
- 技能目录改成递归发现：子目录里的 `SKILL.md` 也能扫到。某个目录读不了会报出来，不静默跳过。
- `list_sessions` 一次最多列 60 个会话（原 30 个）。取满时明确提示「可能还有更早的没列出来」，
  避免把「列表里没有」说成「不存在」。
- 网络请求的退避可以取消，并遵守服务端返回的 `Retry-After`。

> 验证过的微信：沿用上一版（本版不涉及微信数据读取）。

## 1.21.17

- **读取失败不再显示成「没有消息」**。此前 `sessions` / `messages` 在读库失败时返回
  `success: true` + 空结果，用户看到的是「没有会话 / 未找到消息」，很容易以为是数据丢了。
  现在会说明真实原因并给出下一步——例如密钥与库不匹配时建议重新获取密钥，
  找不到表时建议核对数据目录，库被占用时建议等同步结束。JSON 输出带 `failure` 字段，
  且**退出码非 0**，脚本可以据此判断。这条来自 issue #16 的建议。

## 1.21.16

- **修复：联系人姓名全都显示成 `wxid_xxx`**（1.21.5 引入）。读取联系人库的函数在迁移时接错了返回值，
  取游标那一步失败又被静默吞掉，函数返回空表——所有联系人姓名退化为裸 wxid。
  本机实测修复后读出 4,319 个联系人。这个 bug 不报错，只是结果悄悄变差，所以没有在测试里被发现；
  现在有 4 条回归测试覆盖它，其中带裸 SQL 正对照，避免"空库也返回空表"造成的假通过。
- **文档：新增「重装 / 升级微信客户端（Windows）」一节**，含四类实测踩坑：`NSIS Error: Error writing
  temporary file`（`%TEMP%` 不可写，需改用户级环境变量）、`无法打开要写入的文件 install.7z`
  （选中止不要选忽略）、绕开安装器直接用 7-Zip 解包、以及**版本号怎么看**——
  `WeChatWin_4.2.0.exe` 的文件属性（`4.2.0.1000`）与包内 `Weixin.exe`（`4.2.0.52`）并不一致，
  判断装到了哪个版本要看后者；`4.2.0` 之后那段是整数构建号，不是小数。
- 文档同时记录了实测基准：**4.2.0.52 下读取正常**（30 个会话），遇到"升级后读不出来"应先查
  密钥是否失效、磁盘是否写满、数据目录是否换了，而不是归因到版本。
- 「摘要可换供应商」（`aiApiKey`）与 `call_deepseek` 未走 `aiBaseUrl` 的修复一并进入本版。

## 1.21.15

- **助手会在本机留一份对话流水（只追加，保留 7 天）**：`~/.weflow-cli/assistant_transcript/YYYY-MM-DD.jsonl`，目录 0700 / 文件 0600。
  用途是给「记忆对账」留证据——此前长期事实只存触发那句话的截断，窗口一压缩就再也对不回去，
  抽错的事实会被反复注入而无人发现。它**不参与推理**，删掉只会丢掉对账能力，不影响助手使用。
- 助手的事实开始**分类**（背景/偏好、用户明确规则、踩过的坑）：三者原本混在一个 30 条的池子里，
  预算裁切时先被丢的往往是最该留的那条规则。

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **关掉缓存时的一次性副本也用 `temp_root()`**（采纳 PR #15 的那 1 行）：此前只有
  共享缓存那条路走了 `WEFLOW_TMPDIR`，`WEFLOW_RO_CACHE=off` 的兜底分支仍用
  `mkdtemp()` 的默认目录——而 `tempfile.gettempdir()` 在进程内缓存首次取值，
  只设 `TEMP` 不一定生效。现在两条路都认 `WEFLOW_TMPDIR`。
- 新增 3 项测试钉住这件事（`temp_root()` 读环境变量、缓存根位于其下、
  一次性副本的父目录就是它）。

## 1.21.14

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **修「同一个输出根」在两台机器上不一致的问题**：`semantic_search` 用的是相对路径
  `output`，而其余脚本用 `_utils.output_root()`。在 Linux 上全局安装时包目录属于
  root、不可写，`output_root()` 会退回 `~/.weflow-cli/output`——于是**同一台机器上
  出现两个输出根**：日报产物在 `~/.weflow-cli/output`，而检索索引建到了别处，
  索引里只有 1 天的文章。现在统一走 `output_root()`。
- **`index_dir()` 会跟着环境变量走**：`WEFLOW_OUTPUT_DIR` 改��后索引位置不再停留在
  导入时算出的旧值（"换个根目录做对照实验"以前会悄悄写回旧目录）。
- `keyword_search` 的日报目录也改成跟随输出根，不再写死 `output/biz-daily`。
- `search-index --article-chunk-chars` 的帮助文案更正（不再说"只取前 500 字"）。

## 1.21.13

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **知识库不再只索引文章前 500 字**：`ARTICLE_TEXT_CHARS` 默认从 500 改为 6000，
  索引里的文章正文长度中位数从 500 → 2,931 字。实测原先只有 **7%~30%** 的正文进了向量，
  正文中段的内容**从未参与过检索**——这是"文章明明存了却搜不到"的根因。
  可用 `WEFLOW_ARTICLE_TEXT_CHARS` 调整。
- **重排恢复工作**：Jev 的 `choice` 校验原先要求"概率和 ≈ 1"（±0.02），但重排返回的是
  **相对分数**（实测和常在 0.89~1.77），于是每一批重排都被判成"契约变了"并静默退回
  融合顺序——"默认开启重排"实际上长期没有运行。现在按调用点区分：分类那条路保持
  严格（它的"和≈1"是真契约），重排这条路只归一化、不校验和。归一化不改变大小关系，
  所以"choice 必须是 argmax"这条最危险的断言强度不变。
  修复后逐题对比：30 道自然问句里**变好 8 题、变差 3 题**。
- **重排自检告警分级**：两路输出不一致是正常噪声（模型既逐条打分又做单选），
  现在记 INFO；只有"逐条打分缺候选"（真正的编号错位）才升 WARN。
- 评测补强：新增 `test/jev_tolerance_test.py`（概率和的容差行为）、文章正文上限的
  单测，以及"逐条打分与单选不一致"的既有测试按新分级更新。

## 1.21.12

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **检索评测改用自然问句**：让一个只看得到标题、看不到正文的 agent 写了 30 道问题，
  题面与答案原文零重叠。真实水平是 **hit@1 0.81 / recall@10 0.90**（含重排），
  而不是此前自造题的 0.99——那批题面里就含答案原文，把 BM25 的贡献放大了。
- **记录一个反直觉结论**：混合检索在自然问句上比纯向量差（recall@5 0.700 vs 0.800），
  稀有词会让 BM25 把只是提到该词的文章顶上来；而调权重/加惩罚又会打掉精确片段题
  （正确答案常常只有 BM25 命中）。两类问法方向相反，**重排才是杠杆**（hit@1 0.667 → 0.81）。
  数据与取舍见 D-148。
- `fuse_hybrid()` 把融合逻辑收成一处，权重与惩罚作为环境变量实验旋钮
  （`WEFLOW_HYBRID_VEC_WEIGHT` / `WEFLOW_HYBRID_PENALTY`），**默认值与历史行为完全一致**；
  新增 `test/hybrid_fuse_test.py`（4 项）钉住"默认等价"这条。

## 1.21.11

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **文章分块检索（可选）**：`search-index --article-chunk-chars 400` 会按语义边界把文章
  切块、每块单独嵌入，检索时同一篇只留最高分那块并带回命中段落（RAG 只喂这一段）。
  默认**关闭**——两次对照实验都显示分块更好，但幅度只有 recall@10 +1.6～+5 点，
  而索引体积约 ×6；当前混合检索的 recall@10 已经 0.96。数据与取舍见 D-147。
- **`WEFLOW_OUTPUT_DIR` 现在真的生效**：`semantic_search` 的 `OUTPUT_ROOT` 此前写死为
  `output`，换个根目录做对照实验会**悄悄写进生产索引**（这次实测把 60 篇样本灌了进去，
  23,899 → 44,574 条，已按 `parent` 字段精确剔除）。
- **`search-index --no-chat`**：只建文章/PDF 半边，做实验或只想搜文章时用。
- 新增 `test/chunking_test.py`（7 项）：切块不丢内容、优先切在中文句末标点、
  空文本返回空、父文档聚合只留最高分、无 parent 的记录照常保留。

## 1.21.10

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **拿不到密钥时可以自己给口令**：`weflow-cli init --passphrase <64位hex>`，
  也可用 `WEFLOW_PASSPHRASE` 环境变量（避免留在 shell 历史里）。
  hook 或自动提取失败时，这条是唯一还能走通的路——此前 Windows 用户会直接卡在
  「取不到密钥」，没有任何自助入口。代码会先校验 64 位十六进制，再逐库校验派生结果，
  不通过就不写配置。
- **README 新增「直接回答」问答节**（中英两版）：导出成什么格式、4.x 数据库怎么读、
  公众号日报怎么做、会不会上传、要不要 root、从哪开始。外部实测过一件事——
  AI 引擎在"推荐工具"类问法里会提到我们，在"怎么做"类问法里完全缺席；
  缺的就是这种问题式段落。
- **OPERATIONS.md 新增「拿不到密钥时的口令自助」**一节，把三条命令与前提写清楚。

## 1.21.9

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。
> 1.21.8 未单独发布，本条包含它的全部改动。

- **README 补上「AI 能力与成本」**：四类 AI 用途分别走什么服务、能不能换、没有 key 时
  退化成什么；附一次真实日报的用量（生成 512 次 / 分类 511 次 $0.0626），以及
  "价格以供应商当期价目为准，本项目不代收不加价"。
- **README 补上「验证状态」表**：分别写清 Windows / Linux / macOS 验证到哪一步，
  并显式列出**没有验证过**的环境（其他发行版、Windows ARM、微信 4.2+）。
  这是回应外部"跨平台初始化到底稳不稳"的说法——不是承诺，是可核对的事实。
- **显式声明提权行为**：`capture-passphrase` 在 Yama 限制下会请求一次 `sudo`，
  原因、范围（只读一个寄存器、不写微信目录）都写进 README 与 `docs/LINUX.md`；
  新增 `--no-sudo`，不想让工具提权时让它直接失败而不是升级权限。
- **新增英文版 Linux 文档** `docs/LINUX.en.md`（问答结构：能不能导出、怎么读库、
  要不要 root、产物在哪），README 中英两版都已链接。
- **采纳 PR #15 的两点**（@fcmyoo）：`WEFLOW_TMPDIR` 指定副本根目录
  （`tempfile.gettempdir()` 在进程内缓存首次取值，运行中设 `TEMP` 不一定生效），
  以及公开的 `cleanup_tmpdirs()`。他们提供的现场数据也写进了文档：
  45 秒轮询 15 小时累积 **1220 个副本 / 267 GB**，磁盘写满后微信新建分片、
  所有会话读不出来——这条链路过去只能靠猜。
- 1.21.8 的改动：只读副本共享缓存（issue #14）、`init --test-missing-keys` 在 Windows
  上不再误报缺 Python、`docs/LINUX.md` 改成问答结构、评测台 `--hybrid`。

## 1.21.8

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26。

- **只读命令不再在临时目录里堆积解密副本。** 有 `-wal` 的库必须复制一份才能读，
  但副本过去**从不清理**：轮询 45 秒、跑 15 小时就能把系统盘填满（issue #14）。
  现在同一份库复用同一个副本目录（按库与 sidecar 的大小 + mtime 取 key），
  过期按 TTL（默认 1 小时）回收、超容量（默认 2GB）按最旧删且**永远保留最新一份**；
  `WEFLOW_RO_CACHE=off` 时退回一次性目录并在进程退出时删除。
  三个环境变量可调：`WEFLOW_RO_CACHE` / `WEFLOW_RO_TTL_SECONDS` / `WEFLOW_RO_MAX_MB`。
- **`init --test-missing-keys` 在 Windows 上不再误报"缺 Python"。**
  该标志原本会把 Python 探测整段跳过，而探测结果的初值在 Windows 上是 false，
  于是这条**测试命令**必然报错退出——机器上 Python 与 sqlcipher3 其实都正常。
- **Linux 文档改成问答结构**：`docs/LINUX.md` 的小标题从"能力矩阵 / 产物在哪里"
  换成用户真正会问的问题（怎么导出、怎么读库、要不要 root），每个问题下面
  先给结论与命令，再给细节。内容没有删减。
- 评测台 `recall_eval.py` 新增 `--hybrid`：此前它只做纯向量排序，而 `search()`
  默认走向量 + BM25 的门控融合，口径不一致导致读数偏低（同一批 94 题：
  recall@10 0.78 → 0.96）。

## 1.21.7

- **README 架构图重画**：四区十三卡（INPUTS / CORE / DATA / OUTPUTS），由 gpt-image-2.5 生成；
  仓库里同时保留可维护的矢量源 `docs/images/weflow-architecture.svg`。

> 验证过的微信：Windows 4.1.15.56；Linux 4.1.13.26（Ubuntu 24.04 实机，真实登录态）。

- **Linux 一条命令就能初始化。** `weflow-cli capture-passphrase` 会等你在微信里退出登录、再重新登录一次，
  然后校验拿到的东西是否真能打开数据库（逐库比对首页完整性，实测 21 个库中 20 个通过），通过才写进配置；
  之后 `init` 派生各库密钥，`sessions` / `messages` / `daily` 都能出真实数据。实测当天日报 506 篇，
  含 AI 摘要、HTML 阅读器与邮件推送。
- **对微信数据库一律只读。** 没有 `-wal` 时以 `immutable` 方式直读，有 `-wal` 时读临时副本，两条路径都不在
  微信的库旁写任何文件。修复前仍有四处以写模式打开原始库（缓存导出、缓存关闭分支、联系人 schema），
  会在库旁留下 `-wal` / `-shm`，客户端下次启动会判定"数据库损坏"并重建库。
- **日报默认并发预取正文**（8 并发，`--no-prefetch-bodies` 可关）。实测 510 篇的抓取从一小时以上降到约两分钟；
  对上游的请求次数不变，只是压进更短的时间窗。
- **日报结尾写明这一期花了多少**：生成调用的 token 数与决策模型（Jev）的实际费用，写进 README、HTML 页脚
  和邮件正文，另存一份 `.usage.json`。
- **`init` 的输出脱敏**：路径里的用户名与账号换成占位符，用户可以直接把输出贴出来求助。
- **`daily` 会读配置里的 DeepSeek key**（此前只认命令行参数与环境变量，`config set` 后照样报"缺少 key"）。
- **`daily_mail` 找对了日报目录**：按包目录找在系统级安装下必然落空，邮件永远发不出去。

## 1.21.6

> 验证过的微信：Windows 4.1.15.56；**Linux 4.1.13.26**（Ubuntu 24.04 实机，真实账号登录态）。

- **Linux 现在能读本地数据库了 —— 聊天记录、公众号、联系人、朋友圈、收藏全部可用。**
  在此之前 Linux 只能"发现目录、认出账号"，读库那一步一直停住。现在实测：
  `sessions` 出真实会话、`messages` 出真实消息正文、`daily` 一天解析出 198 篇公众号文章。
  前提是**用户提供那串共享口令**（`weflow-cli fav set-key --passphrase <64位hex>`）；
  4.1.12.26+ 的密钥体系决定了没有它读不了，这一点没有绕过的办法。
- **修掉三个 Linux 专属 bug**，它们共同表现为"口令对了也读不出来"：
  - Python 侧用 `USERNAME` 判断机器标识——那是 Windows 变量，Linux 上通常为空，
    于是任何加密保存的配置字段（API key、数据库密钥）在 Linux 上都解不开；
  - 派生密钥时信任扫描到的 salt，而不是数据库文件头里的 salt；
  - 硬绑第一个消息分片：同一口令下 `message_1.db` 能用、`message_0.db` 不能用时，
    整条链路直接失败。现在会退到能验证通过的分片。
- **日报默认走并发预取正文。** 以前要手动加 `--prefetch-bodies` 才快，不加就是逐篇串行
  （450 篇约 75 分钟）。现在默认开启（8 并发），需要时用 `--no-prefetch-bodies` 关掉。
  对上游的请求次数不变，只是把它们压进更短的时间窗。
- **分类用的决策模型（Jev）支持第三方中转端点**：官方 `api.typesafe.ai` 在中国地区不可用，
  而第三方中转提供同一套协议。新增配置键 `judgeEndpoint`（或环境变量 `JEV_BASE_URL`），
  不配置时仍走官方默认。实测一篇分类约 **$0.00003**。
- 顺带明确了一件事：**只有「AI」「学术」两类会进 AI 解析**，其余题材（新闻/文学/投资/政治）
  只打标签、不消耗生成模型的 token。

## 1.21.5

> 验证过的微信：4.1.15.56（2026-10-26，Windows 侧沿用上一版实读结论）；另在 Linux 4.1.13.26 上实机验证了数据目录发现、读库与日报链路。

- **日报能接外部 RSS 源了（`--rss-feed` / `output/rss-feeds.json`），因为 4.2.0.11 把公众号推送的落库量砍掉了约 98%。**
  2026-10-30 实测同一账号的每日落库量：10-26 / 10-27 是 **486 / 481** 行，10-28 13:16 升级到 4.2.0.11
  之后变成 **248 / 21 / 11**（10-30 那 11 行里真正的文章推送只有 7 篇）。三组对照排除了"我们读错了"：
  五个消息分片全扫过，`gh_` 表**只**在 `biz_message_0.db`（550 张里 539 张），没搬到别的库；用户当天
  确实看到、却没落库的一篇标题，在五个库里全搜 **0 命中**；`applet.db` 只有 6 张 WMPF 元数据表，没有
  feed 表。
  - 界面里的列表是**联网现拉**的，而且是落库那部分的超集：滚动时在 applet 内存里量到 **5608** 个不同
    文章 URL，当天的 7 条落库推送里只有 2 条出现在其中。
  - 新增 `--rss-feed URL`（可重复）与 `--rss-feeds-file PATH`（默认 `output/rss-feeds.json`）。只取
    `mp.weixin.qq.com` 且发布时间落在当天的条目，RSS 2.0 与 Atom 都认；**单个源坏了只跳过它**，日报
    不会因此失败。命令行与配置文件里的源会合并去重。
  - 支持 **OPML 导入**（`--rss-opml`）：从任意 RSS 阅读器导出一次订阅列表即可，几十上百个源一次读入，
    只取 `xmlUrl`、递归展开分组、忽略 `htmlUrl`；与命令行 `--rss-feed`、配置文件合并去重。
  - 默认配置路径**锚在仓库根**，不依赖进程工作目录：定时任务由 Task Scheduler 拉起，工作目录可能是
    `C:\Windows\System32`，用相对路径会静默读不到（已从该目录实测验证）。
  - 不配任何源时行为不变（D-139 的低量告警、D-141 的 `--browser-history` 照旧）。

- **`check --fix`：把能确定的那一步替你执行。** 诊断出"配置为空但已经找到数据目录"时，
  它会把**按你机器上实测路径生成的命令**打印出来，确认后直接执行（`--yes` 可跳过确认）：
  `weflow-cli init --path "C:\Users\<用户>\Documents\xwechat_files"`。
  以前这里只说"运行 weflow-cli init"，路径要自己猜、参数要自己估——#8 就是照着自己猜的
  命令跑，撞上 `unknown option '--path'`。
  刻意**不做**的三件事：探测不到目录就不猜（乱写路径比不写更糟）、不删文件、不改已有配置。

- **`check` 会说清"上次 init 为什么没成功"了。** 以前 `init` 中途退出、什么也没写进配置，
  `check` 只报"未初始化 — 运行 weflow-cli init"，读起来像"工具取不到密钥"。现在 `init` 的
  非 0 退出会把**最后一条提示**记到 `~/.weflow-cli/init-state.json`（不写进 `config.json`），
  `check` 直接给出时间、退出码和那条提示；`init` 成功后自动清掉。
  （GitHub issue #13：用户实际跑过 init，只是没成功，而诊断没告诉他这一点。）

- **Linux 进程识别不再只认 `comm`。** Arch 的 AUR/Flatpak 包装下 `comm` 可能是 `bash`/`bwrap`，
  以前会把"微信在运行"判成"没在运行"（issue #2 最新评论）。现在同时看 `cmdline` 的第一个参数与
  常见安装路径（`/opt/wechat/wechat`、`/app/bin/wechat`），仍然**不**用"名字包含 wechat"这种宽匹配
  （那会把 `notwechat-tool` 算成微信）；`/proc` 读不到（`hidepid`）时说"我看不见"，
  而不是断言"微信没在运行"。顺带修掉 `check` 在 Linux 上印出 `(undefined)` 的那一行。

- **Linux 现在是完整可用的一等平台（此前只保证"能跑"）。** 在 Ubuntu 24.04 + 微信 Linux
  4.1.13.26 上逐条实测补齐：
  - **数据目录发现**：除常规四处，新增 Flatpak（`~/.var/app/<id>/`，含未预料 app id 的兜底扫描）、
    Snap、`$XDG_DATA_HOME`；符号链接、同机多账号、**家目录含中文与空格**都验证过。
  - **版本探测**：读客户端自己的记录 `~/.xwechat/uh/uh.dat`，`check` 从此在 Linux 上报得出具体版本
    与兼容性判断（以前一律"未知"）。
  - **报错归因**：库"打不开"（权限/属主）与"密钥不对"分开报；一个库都没找到时不再说成"密钥可能不对"；
    从 Windows 拷过来的配置（`C:\…` 路径）会明说"数据目录在本机不存在"。
  - **`weflow-cli daily` 直接支持外部源**：`--articles-json` / `--rss-feed` / `--rss-opml`。
    以前这些旗标只在 `scripts/pipeline.py` 里，主命令传了会报 `unknown option`——而外部源正是
    Linux 上拿不到本地库密钥时唯一的日报来源。
  - **首次运行**：没有配置文件时不再抛 `FileNotFoundError` 栈，改为提示先 `init`，并同时给出
    "只用外部源"的另一条路。
- **安全修复：读微信库改为只读（`mode=ro&immutable=1`）。** 之前的连接是读写模式，即使密钥传错、
  第一次查询就失败，SQLite 也会先在库旁边建 `-wal` / `-shm`；微信客户端看到这些多出来的文件会判定
  **"数据库损坏"** 并弹窗（2026-11-02 在 Linux 上实测踩到，已备份后交由客户端修复）。
  现在读库不落任何侧文件、不接受写入，有 3 条测试锁住。
- **全局安装不再有"写不进去"的问题。** 输出、缓存、vault、知识图谱、导入存储、卡片目录统一落到
  可写目录（`~/.weflow-cli/output`，可用 `WEFLOW_OUTPUT_DIR` 覆盖）；配置与状态文件权限收紧到
  600、目录 700（同机其他用户不再能读配置，775 的目录也不再让他们替换它）。
- **systemd 部署**：新增 `deploy/systemd/`（助手常驻 + 日报定时器 + 安装脚本），
  用 `systemd-analyze verify` 校验过；助手改为前台运行，`systemctl stop`（SIGTERM）会走有序关闭。
- **不再静默失败**：缺 `zstandard` 时过去会把"解析不了"显示成"今天没有文章"，现在直接报错并给安装命令；
  依赖声明由 `test/dependency_declared_test.py` 守住（漏声明会让 CI 红）。

    验证版本：微信 **Linux 4.1.13.26**（Ubuntu 24.04 实机；Windows 侧仍以 4.1.15.56 为准）。
    测试：Linux 相关的 `linux-write-path` CI job（只读包目录下仍可运行）+ Python 全量 1368 项。

    验证版本：微信 4.2.0.11。测试：`test/daily_articles_merge_test.py` 15 → **23** 条
    （`RssFeedTests` 8 条：只取当天/只取公众号、Atom、坏源隔离、空源、无日期跳过、配置三种写法、
    配置缺失或损坏、去重保序）。

## 1.21.4

- **`check` 不再把"我看不见"讲成"微信没在运行"。** 2026-10-28 实测：`check` 报
  「只看到 6 个辅助进程（WeChatAppEx 等），主程序 Weixin.exe 没在运行」，而**同一时刻**
  `general.db` / `contact.db` / `message_fts.db` 正在被写（时间戳就在几秒前）——微信明明在跑。
  原因：在沙箱/容器里本进程的**进程表被过滤**了，可见进程名只有 16 个，连
  `System` / `lsass` / `svchost` / `csrss` / `explorer` 一个都看不到；这种视图下
  "表里没有 Weixin.exe"只能说明**看不到**。
  - 新增探针 `PS_VIEW_FILTERED`（判据就是"系统进程一个都不看不到"——普通权限不足不会造成这个）
    与 `WechatClientFacts.viewFiltered`；
  - `check` 的两句话都改成「未知（进程视图被隔离，判断不了）」/「…这不代表客户端没在运行」；
  - `describeCompatVerdict` 增加可选 `reason`，让调用方把"为什么判不了"说准（默认措辞不变）。
  - 探针输出**必须 base64**（`defaultRunner` 对非 JSON 输出一律 base64 解码）：第一版直接输出
    字符串 `filtered`，被解成乱码，于是探针永远返回"没被隔离"而**单元测试照样绿**——是端到端
    跑 `check` 才发现的。测试里现在有一条专门钉 `ToBase64String`。
- **`wechat_emoticon.py --find-seed` 的失败提示改了。** 原来只说「请确认微信正在运行」，
  在同样被隔离的环境里这是**误导**：内存扫描在这里必然失败。现在会说清"扫不到不等于没在运行"，
  并给出两条真正可走的路（让微信打开一次表情包把 seed 写进日志 / 用 `config set emoticonSeed`）。
- 记一笔：`vault search` 的两条 CLI 测试在全量并行跑时会因资源争用超时（单跑各 14 s 稳过），
  与本次改动无关，没动。

测试：`test/wechat-client.test.ts` +2 条（隔离视图下不许说"没在运行"、探针必须 base64），
`test/wechat-compat.test.ts` +1 条（`reason` 覆盖）。Python 全量 1291 条通过。

## 1.21.3

- **表情解码不再需要微信在运行。** seed 找到了，它在磁盘上——位置很意外：一个**小程序日志**
  `%APPDATA%\Tencent\xwechat\radium\users\<hash>\applet\local\<appid>\usr\miniprogramLog\log1..5`。
  四条判据都过了（缺一条都不算）：
  - 全文件解密 56,656 → **56,646** 字节（去掉 16 字节填充），明文开头 `77 78 67 66` = **`wxgf`**；
  - **跨样本：同一把 key 解开 359 / 359 个表情文件，0 失败**；
  - 正对照：把 seed 改一位的 26 个变体**一个都解不出**；
  - 复现：重扫一遍仍命中同一值。

  代价也量了：**101 个日志 / 5.1 MB / 3479 个唯一候选，提取 0.1 s、测试 <0.1 s** 命中。
  `resolve_seed()` 因此变成 **配置 → 日志 → 内存** 三级，输出里会写明来源
  （`config` / `logs` / `memory` / `config-invalid`），命中日志时会提示把它存进
  `emoticonSeed`（日志会被轮转）。
- **修掉一个会让测试"绿得没有内容"的陷阱。** 全量 `unittest discover` 进程里，
  `cryptography` 的 Rust 扩展在**第一次** import 时就抛
  `PyO3 modules ... may only be initialized once per interpreter process`
  （同一个错也是 `_utils.decrypt_lock` 那条 `typesafeApiKey` WARN 的来源），于是
  `wechat_emoticon._HAVE_CRYPTO` 为 `False`，任何 `skipTest('没有 cryptography')` 的用例
  **一条都不跑，而报告显示 OK**。实测本仓当时有 **13 条**这样的静默跳过（含我上一版加的）。
  改法：需要真 AES 的场景全部放进**干净子进程**（那也是这些脚本在生产里的真实运行方式），
  子进程内再断言 `haveCrypto` 为真，防止"什么都没验"也能通过；加密夹具改成**预置密文**，
  不再用被测库在运行时现造。现在全量 **skipped=0**。
  这条坑写进了 `docs/EXTENDING.md`（"A trap: cryptography is unusable in the full-test process"）。
- 顺带：`wechat_emoticon.find_seed()` 的文件句柄泄漏（`open(...).read()` 不关，每个候选调一次）
  已修成 `with`。

测试：`test/wechat_emoticon_test.py` 重组为 16 条（本进程测纯逻辑 + 子进程测加密场景），
Python 全量 1291 条通过、**0 skip**。端到端：微信未运行的情况下
`wechat_emoticon.py --find-seed <账号目录>` 现在返回 `seedSource: "logs"`。

## 1.21.2

- **`emoticonSeed` 这个配置键以前是死的，现在通了。** 它在 `configurableKeys` 里、
  `config set emoticonSeed <值>` 能写进去，但 **`wechat_emoticon.py` 从来不读它** ——
  设了等于没设，程序照样每次扫微信进程内存（和已删的 `cacheDbEnabled` 同一类问题）。
  现在 `resolve_seed()` 把它当 seed 候选的**第一位**，但**仍然要解密一个真实样本、
  看能不能解出图片 magic 才算数**：配置里的值可能是过期的或别人的，直接采信会让整条
  路静默解不开，而用户以为自己配好了。
  - 命中时输出 `来源: 配置 emoticonSeed（本次没有扫内存）`；
  - 配置值无效时**不装没事**，明确报 `配置里的 emoticonSeed 解不开样本`（并给出清掉它的命令）；
  - 扫内存才找到时，顺手打印 `config set emoticonSeed <seed>` 的提示，省掉以后每次扫内存。
  - `emoticonSeed` 不在 `ENCRYPTED_KEYS` 里，磁盘上是明文；`--find-seed` 会打印 seed
    （那是它的用途），**别的命令不该打印**，`seed` 属于账号派生密钥。
- **修一个文件句柄泄漏**：`wechat_emoticon.find_seed()` 原来写 `open(sample,'rb').read(64)`，
  句柄不关。它对**每个候选 seed** 调一次，扫描一轮能泄漏几十上百个句柄。改成 `with`。
- `wechat_emoticon.load_sticker()` 现在先 `sniff(raw)`：文件本来就是一整张图（或本来就是
  `wxgf` 容器）就直接用，不解密；认不出才走解密。**这是防御性的一步，本机实测不改变任何
  结果**——`sticker_cache_dirs()` 那 5 个目录里 202 个文件全是解不开的 `<other>`，
  没有一个是明文。留着它的理由是：本函数的 `decode_cache_dir` 那一支已经把"磁盘上直接
  sniff 出图"当成合法状态，源文件这一支跟它保持一致。
- **纠正上一版文档里的一句话。** 1.21.1 的 `docs/NT_DATABASES.md` 写过
  「表情缓存里有一部分本来就是明文图（抽 2000 个：JPEG 502/PNG 141/…）」，**那是错的**：
  当时我递归走了整个 `cache/`，把 `cache/<月>/` 的消息媒体和 `WeAppIcon` 的小程序图标
  一起数进去了。真实分布：表情缓存目录内 **202 个、0 个明文**；明文图 1,974 张
  （JPEG 1220 / PNG 727 / HEIC 15 / GIF 11 / WebP 1）全在表情缓存**之外**。
  这条纠正同时写进了代码注释与测试的 docstring，防止下次有人把那段注释读成"这里曾经
  读不到明文表情"。**递归一个父目录时先想清楚里面还有什么，是这次的实际教训。**

测试：新增 `test/wechat_emoticon_test.py` 17 条（明文/加密两条路的对照、错 key 必须失败、
`derive_key` 的形状、`account_wxid` 的后缀剥离、`seed_from_config` 读不到配置不崩、
`resolve_seed` 不轻信配置值）。Python 全量 1292 条通过。

## 1.21.1

- **`extras biz-subscribe` 解出小程序资料卡**（`wacontact.contact_pack_data` 是 protobuf）。
  470/470 全部可解析、0 失败，解出**名称 / 英文 id / logo / 简介**——订阅表本身只有
  `biz_username` 和 `template_id`，这两张表合起来才有"我订阅的号叫什么"。
  字段号 → 含义是按实测值反推的（2 名称 / 3 英文 id / 4·5 logo / 6 简介）；
  没有证据的字段号进 `unknownFields`，只报号与次数、**不猜名字**。
  解不出返回 `packDecoded: false`，不给空字典（空字典会让人以为"这个号没有资料"）。
- **`extras biz-subscribe` 报出「订阅 ∩ 资料卡」的实际交集**：本机 41 条订阅里
  **40 条**能在 `wacontact` 找到卡、**1 条没有**，另有 **451 个**有卡但没订阅。
  以前只有一个 `miniPrograms=470`，读的人很容易把它当成"我订阅了 470 个"。
- **`extras search-history` 解析 `pay_load_`**（实测 84/84 是 JSON）。它是**这次搜索的
  请求上下文**，不是搜索结果。只保留**真的在变**的键：`requestId`、`scene`（6 档）、
  `parentType`（6 档）、`extReqParams`（搜索过滤器）、`searchId`（仅非空时）。
  实测**无新信息**因此丢掉的：`hotword`（与 `keyword` 84/84 完全相同）、
  `optype`（84/84 恒为 1）、`businesstype`（83/84 为 0）、`timestamp`（与 `create_time`
  只差 0～−2 秒）。`scene` / `parentType` 的语义**未验证**，原样给数字。
  `searchId` 在 78/84 行是空串 → 空串不出现在输出里（写成 `""` 会让人以为"有 id 但为空"）。
- **一个值得记下来的纠正**：1.21.0 的 `biz-subscribe` 把 `wacontact` 叫 `miniPrograms`
  其实是**对的**。我在 1.21.1 开发中看到 `user_name` 全是 `gh_` 就断定"这些是公众号，
  不是小程序"，改名成 `bizContacts` —— 等 protobuf 解出来才发现简介写的是
  「下单免排队 外卖送上门」「快递查询、发货打单」「通过蓝牙技术连接蓝牙水控器」
  「官方点餐、买单小程序」，**它们就是小程序**，只是 id 恰好也是 `gh_` 前缀。
  已改回 `miniPrograms`。
- **顺带查到的一个边界（不是 bug，但值得写下来）**：`gh_` 前缀**不专属于公众号**。
  已验边界——那 470 个小程序与 `contact.db`（4228 个号）、`session.db.Name2Id`、
  消息库 `Name2Id` 的交集**都是 0**，所以仓库里 9 处 `LIKE 'gh_%'` 的公众号过滤
  **没有被污染**（小程序只住在 `general.db` 的 `wacontact` 里）。

## 1.21.0

- **`extras`：把此前没人读过的 NT 库读出来。** 2026-10-27 二次普查（`docs/NT_DATABASES.md`）
  补齐最后一批读取方，共 9 个 kind + `overview`（每库每表的行数）：
  `search-history` / `sessions` / `emoticons` / `fmessages` / `solitaire` /
  `biz-subscribe` / `revoke` / `bizchat`。本机实测 8 个库 52 张表、33 张有数据。
  - **`search-history`**：`websearch_record`（微信内置搜索历史）+ `SearchRecent`（点过谁）
    + `brand_search_record`。三路**不合并**——实测前两张表的 query 交集为 0，是来源不同的
    两件事，合成一张会丢一半。
  - **`sessions`**：微信自己的 `SessionTable`（710 行：未读数、摘要、隐藏位、草稿有无）
    + `SessionDeleteTable`（6 行，**唯一**记录"你删过哪个会话"的地方——实测这 6 条**都不在**
    `SessionTable` 里了）。`--unread` 再带上 2.6 万行未读明细，`username_id → Name2Id.rowid`
    实测 26816/26816 全部解出。**和 `weflow-cli sessions` 不是一回事**（那个是从消息分片推导的），
    所以不合并、不互相覆盖。
  - **`emoticons`**：只给**元数据**（76 个自定义表情的 md5/caption/CDN 地址、5 个表情包、
    102 个包内文件偏移、494 条多语言 caption）。**图片本体解不开**：`aes_key` 是 32 位 hex
    （=16 字节，长度上正好 AES-128）但实测 111 个本机缓存文件三种组合全 0 命中，且用错 key 的
    对照也是 0——这个否定是可靠的，不是测试坏了。
  - `fmessages`（好友申请）/ `solitaire`（群接龙，表名 md5 = `md5(会话 username)` 实测 2/2 命中）
    / `biz-subscribe`（公众号订阅 + 470 个小程序）/ `revoke`（撤回）/ `bizchat`（企业微信）。
  - **未验证的枚举原样给数字**，结果里带 `unverifiedEnums`。`SessionTable.type`、`FMessageTable.type_`、
    `wacontact.type`、`biz_subscribe_status.is_subscribe`、`kNonStoreEmoticonTable.type`
    在本机都是**常量**（710/710=0、11/11=37、470/470=0、41/41=1、76/76=3），拿它们当分类维度
    只会得到"全中/全空"两种假象，所以脚本**不提供**按这些列过滤。
  - 空表**如实报 0**：`chatbot_message.db` 四张表全 0 行、`revokemessage` 0 行但表存在——
    "有表无记录"不等于"没这个功能"。
- 修复：**`WeAppBizAttrSyncBufferTableV02.version` 存了非法 UTF-8**，直接 `SELECT` 会让**整条查询**
  抛 `Could not decode to UTF-8`，于是那张 470 行的表被读成 0 行（"读不到"和"没有"变成同一个数字）。
  现在所有文本列一律走 `hex()` + 解码兜底，输出里那一列叫 `versionHex`。
  另外每个 reader 都带 `readErrors`：查询失败会被报出来，不再静默返回空列表。
- 修复：删掉死键 `cacheDbEnabled`——它声明了接口/默认值/load/clear 四处但**没有任何读取方**，
  用户照 `docs/CACHE.md` 去 `config set` 会毫无效果（而且它也不在 `configurableKeys` 里，
  那条命令本身还会被拒）。开关只有环境变量一条路。
- 修复：`cache enable` / `cache disable` 缺 `--json`，被 `test/json-surface.test.ts` 点名
  （1.20.0 带着这个红发出的）。它们只打印环境变量设置说明、不改状态，已按该测试的约定写进
  `ALLOWED_WITHOUT_JSON` 并说明机器路径是 `cache status --json`。
- 修复：`docs/CACHE.md` 里写了一个不存在的 `config get` 命令，缓存目录也写成了
  `~/.weflow-cli/cache/databases`（实际是 `%TEMP%/weflow-cli-cache/databases`，
  不可写时回退到当前目录）；同时补上 `WEFLOW_CACHE_DIR`。

## 1.20.0

- **数据库缓存（默认关闭，需显式开启）**：`weflow-cli cache enable|disable|status|clear|list|prune`。
  首次查询把库导出成明文缓存在本地，之后**不再付解密开销**。
  - 缓存键是 `hash(路径, mtime, size, key)`：源文件或密钥一变就自动失效。
  - 导出三级回退：`sqlcipher_export` → `VACUUM INTO` → `backup API`。
  - 开关是环境变量 `WEFLOW_CACHE_ENABLED=1`；**没有配置键**（早先那个 `cacheDbEnabled`
    没有任何读取方，写了不生效，1.21.0 已删）。
  - ⚠️ 开启后本地存的是**明文聊天记录**，详见 `docs/CACHE.md` 的风险段。
- 修复：测试之间的环境变量污染（`database_cache_test.py` 在模块级设了
  `WEFLOW_CACHE_ENABLED`，让后面的 `nt_decrypt_shards_test` 也走了缓存路径）。

## 1.19.1

- **密钥缓存：第二次查询不再扫内存（~262x 加速）。** 参考 SIWX 的 keystore 设计，按 salt 索引缓存
  已扫出的密钥。首次扫内存后，密钥自动存入 `~/.weflow-cli/keys/keys.enc`（Windows 用 DPAPI 加密，
  其他平台 XOR + 0600 文件权限）；下次查询时先读文件头 salt、再查缓存，**命中时毫秒级返回**，
  未命中才扫内存。微信重启后密钥不变，缓存持续有效。完全透明：用户无需修改任何命令，
  所有读数据库的流程（`daily`/`search`/`export`/MCP 工具）自动受益。
  测试实测 10 个密钥：存储 1.76 ms，读取 0.01 ms，**加速 262.8x**。
  - 新增 `scripts/key_cache.py`：缓存层实现（`KeyCache` 类 + 平台相关加解密）
  - 新增 `scripts/nt_decrypt.py` 的 `match_databases_from_cache_only()`：微信未运行时用缓存
  - 新增 3 个测试文件：`test/key_cache_test.py`（单元）、`test/key_cache_integration_test.py`（集成）、
    `test/key_cache_e2e_test.py`（端到端，实测加速比）
  - **保持现有方案**：继续用 `sqlcipher3` C 扩展解密，不引入纯 Python 实现（安全稳妥）

## 1.19.0

> 1.18.0（`ledger`）**没有单独发布**，它的改动包含在本版里。npm 上不存在 1.18.0 这个版本号，
> 从 1.17.0 直接到 1.19.0 —— 看到这里少一个版本号不是发布失败。
- **修复 issue #12：`local_type == 1` 的压缩正文导出为空，普通文本被截断到 200 字。**
  `message_content` 若是 zstd 压缩的 BLOB，旧代码只认 `str`，正文被置空后落进
  `non_text_display()`，最终输出 `[未识别的消息类型 1]`——**消息还在、正文没了**，
  下游按 `parsedContent` 做的关键词 / `@所有人` 筛选于是漏掉这些通知。
  现在类型 1 一律走已有的 `_decode_content()`（str / zstd frame / 普通 bytes 三种都处理），
  且 `parsedContent` 对文本**不再截断**：末尾关键词正是筛选要用的，截掉等于静默漏消息。
  非文本仍保留 200 字展示上限——那是标签与标题，不是正文。
- **`media` — md5 直接对到本地文件（读 `hardlink.db`，本地只读）。** 图片、文件、视频三张表各记
  `md5 → (dir1, dir2, file_name)`，`dir2id` 把 id 映射成目录名，路径是**确定的**，不用再扫整个
  `msg/` 目录去猜。每一行都标 `✓/✗`：`✗` 是"库里有记录但文件已被微信清理"，不是路径算错。
  **图片的 dir1/dir2 顺序与另两张表相反**：实测 image 行是 `dir1=会话hash, dir2=月份`
  （`attach/<会话>/<月份>/Img/`），file/video 行是 `dir1=月份`。按统一顺序拼，4647 条图片会全指到
  一个空目录，而文件/视频那条仍然正确——只看某一类能打开就会漏掉这个错。

## 1.18.0

- **`ledger` — 红包与转账流水（读 `general.db`，本地只读）。** 把两张表归一成一条按时间排的
  流水：`kind`（红包/转账）、方向（我付/我收/我发/对方发/未知）、对方、`messageServerId`。
  方向判定用前缀容忍的自己 id 比对，双方都是自己时如实给「未知」而不是猜一个。
  **两处已知的"不猜"**：红包表**没有时间列也没有金额列**——真实时间与金额在消息正文的
  `wcpayinfo` 里，这一步没做，所以红包按 `messageServerId` 排先后并标注"无时间列"；
  `hb_status`/`receive_status`/`pay_sub_type` 的枚举语义**未逐值验证**，原样输出（本机观测
  `hb_status ∈ {1,4}`、`receive_status ∈ {0,1,2}`），不给"已领取/已过期"这类翻译。
- **测试隔离了两处会读真实数据的路径。** `qchat_import_test` 的 `build_index` 用例只把
  `INDEX_DIR` 指到临时目录，`OUTPUT_ROOT` 仍是真实值，于是它扫到本机 10,981 篇日报文章，
  `new` 断言 5 变成 10981；`wechat_ledger_test` 的红包 fixture 按 9 列建表却只给 7 个值，
  `hb_status` 整体左移两格落进 `send_id`。两处都改成显式隔离/对齐，不是调期望值。

## 1.17.0

- **`sync cursor-probe`：稳定游标从"一句 false"变成一条看得见的路径（D-027）。**
  `capabilities --json` 新增 `cursorReadiness`（五条判据 × 四个消息后端的代码事实），
  `sync cursor-probe --json` 实测 NT 数据侧——schema 全量检查、身份有界采样（自带
  `exhaustive: false`）。本机实测：211 张表 0 缺列、采样 5,398 行全部带非零 server_id 且
  0 重复；`stableCursor` 仍为 false，差的在哪、下一块是什么，逐条摊开给下游看。

- **`weflow-cli setup`：一条命令装好 Python 环境（自管 venv）。** 在 `~/.weflow-cli/venv`
  建虚拟环境并安装依赖，之后所有 Python 工作流优先用它——PATH 上只有商店占位 python
  （exit 9009）的那类 issue 从根上消掉。Windows 上自动用 `sqlcipher3-wheels` 预编译轮
  （`sqlcipher3-binary` 根本没有 Windows 发行版）；两段式（`--dry-run` 计划 / `--yes` 执行），
  pip 瞬时网络失败重试一次，装完验证 `import sqlcipher3` 与运行时确实优先 venv。

- **2D 概念图谱：点一条边看它凭什么连着。** 每条边算出两页 `## 来源` 的交集（共同来源卡片），
  点边高亮并列出；没有共同来源的边如实说明"来自页面正文里的 [[链接]]"。每边最多带 2 个名字
  （页面体积有界），证据只进页面载荷——布局缓存键不变，旧坐标不作废。3D 不带。

- **助手能看对方发来的图片了（D-128，决策先行）。** 开了 `wechatMediaDownload` 的来信图片
  从"整条忽略"变成一轮：模型可用 `look_at_image` 的 `#信1` 直接看落盘文件。门与看聊天图片
  同构（strict 双层拦截、每轮两张上限、审计照记）；超过 4 MB 不缩放直接说明（证据形态）；
  语音/视频/文件不在本轮。未开下载或没落盘的图片消息行为不变。

- **修了主分支上四处红的回归测试**（`npm test` 在 master 上本来就挂着 4 条，stash 验证过与
  新特性无关）：`today` / `promises` 曾把 `--talker` 放进子进程 argv（进程列表可见），改走
  `WEFLOW_TALKER` 环境变量（D-020，`test/privacy-paths` 转绿）；`dailyMailTo` 补齐默认值三处
  登记（`test/config-keys` 三条转绿）；`scripts/**/*.vbs` 进 npm 包——`run_hidden.vbs` 之前被
  files allowlist 漏掉（`test/pack-contents` 转绿）。

- **`weflow-cli import qchat`：QQ 聊天进知识库与搜索（qchat-cli 一行不用改，D-129）。**
  读 `qce export --format json` 的导出（单文件或目录），按全局唯一的 messageId 去重合并、
  重复导入安全；两段式命令面。落盘后两条管道各开一个显式开关：`chat-notes --source qq|all`
  产 QQ 知识卡（`QQ-` 前缀，与微信卡同形状、同下游），`search-index --include-imports` 把
  QQ 会话收进语义与短语索引（id 带 `chat:qq:` 段）。没有微信库的机器也能用（纯 QQ 场景，
  端到端有测试）。字段映射表见 `docs/DATA_CONTRACT.md`。

- **`replay`：关系网络的时间重放。** `weflow-cli replay` 出按月文本回放（哪些边断了、
  哪些新长出来、哪些最持久），`--out out.html` 出可播放的单文件动画：按天推进、边用 30 天
  滚动窗口、节点标签自动避让、播放速度可调；守恒校验内建，稀薄月份显式标注而非假装数据
  完整；另带静态总结页（断了哪些 / 最持久 / 新出现 + 月度柱状图）。数据全部来自本地库，
  不联网、不调模型。

## 1.16.0

- **`leads` - the offers and asks buried in chat, with the sentence that said them.** Scans recent
  conversations for five signal families (contact details, price, purchase, partnership, a request)
  and ranks them, because the ones worth answering combine "how much" with "here is my number". Every
  hit keeps the original words and whether you have replied yet (没回 / 我回过 / 已跟进 / 已结束).
  Rule-based and offline on purpose: the output is a shortlist to read, not a verdict.
  Two filters had to exist before it was usable - the first version returned eight "leads" in thirty
  days and **every one was a campus-recruiting poster or a shopping promo**, because those are exactly
  the messages salted with 合作 / 采购 / 报价. Adverts are now dropped, a signal must sit inside a
  question or a request, and `@mentions` plus URLs are stripped before matching (group nicknames often
  contain a phone number, and a URL with a long numeric id reads as one).
- **`bonds` now shows the last thing said in a cooling conversation.** "已静默 304 天" does not tell
  you whether to reach out; the final line does. That was the missing half of a "who should I contact"
  reminder - the ranking and the silence were already computed.

## 1.15.1

- **Four read-only answers to questions WeChat cannot answer.** `weflow-cli today` shows what you were
  talking about on this day in earlier years (it walks every shard and every conversation table, so
  "five years ago today" is actually reachable). `network` gives shared groups and introduction paths
  from `contact.db` alone - it never opens a message. `promises --days 180` finds what you said you
  would do, then looks for the follow-up evidence in the same conversation: you mentioning it was sent,
  the other side chasing it, or the other side confirming. `timeline --source <账号>` lays one account's
  articles out in time so its positions can be compared. All four are `--json`-capable, read-only, and
  speak Chinese like the rest of the CLI.
- **Voice messages are searchable.** `search --phrase <词> --line all` now matches what was said out
  loud, a content class WeChat cannot search at all. The blocker was not dialect but Whisper's default
  self-conditioning: with `condition_on_previous_text` off, VAD on, a compression-ratio fallback and a
  repetition penalty, the same clips that produced `我做的事情都没有做过` three times instead read
  `你填一下交通补贴20元 兄弟`. Measured 4 of 5 clips readable afterwards, 0 of 5 before. Transcripts are
  merged into the **phrase** index as `type='voice'` and deliberately kept out of the semantic one -
  paying a second embedding bill for a dialect-approximate transcript is a bad trade.
- **Two silent name-resolution bugs fixed along the way.** Contacts live in `contact.db`, never in the
  message shards, so looking for a `contact` table there yields a blank name map and every group prints
  as `47966561144@chatroom`; and the configured `wxid` may carry a suffix that `Name2Id` does not
  (`wxid_账号A_后缀` vs `wxid_账号A`), which made "messages I sent" match nothing until the comparison
  became prefix-tolerant. `voice_transcribe.py` decodes, caches (content-addressed, resumable) and
  writes `output/.voice_index/voices.jsonl`.

## 1.14.1

- **The daily run now keeps the retrieval indexes fresh.** On 2026-10-22 the semantic index was
  still at 10-15 and the phrase index at 10-17, so `search` could not find anything newer than a
  week ago - nothing had ever refreshed them. After the day's report is written, the wrapper runs
  `semantic_search.py update` (embeds only what is missing: 4,061 new records on that first run)
  and `semantic_search.py phrase-build` (local FTS, no API cost). Each has its own log and neither
  can fail the day.
- **The noon pass mails too, and says it is half a day.** It used to generate silently, which read
  as "it never ran" - the only evidence was a log file. The noon email is titled
  「…（截至中午）」 and states that the complete version arrives the next morning, so the two daily
  emails cannot be mistaken for duplicates.
- **`phrase-build` no longer fails when `VACUUM` cannot run.** `VACUUM` needs a temp file, and in a
  restricted environment it reports `unable to open database file` *after* the index has been
  written successfully - that turned a good rebuild into exit code 1.

## 1.14.0

- **A daily report you can receive by mail, cut down to the topics you actually read.**
  `daily --email` mails one report with two sections - AI and 学术 - dropping 新闻 / 政治 / 投资 /
  文学, and each section opens with an AI-written digest over that section's titles. Every article
  keeps the one-line analysis `biz_daily` already produced (no extra calls), its source and time,
  its link, and any GitHub repository mentioned in the body (14 of the 110 articles on 2026-10-18).
  Recipient comes from `--mail-to`, then config `dailyMailTo`, then the SMTP account itself.
- **Each topic is clustered again before it is printed.** 68 AI articles in one list is a wall;
  an AI pass groups them into 4-6 named sections (模型与产品 / 智能体与工程 / 科研工具 …), each with a
  coloured dot. Tags were not usable: 68 articles carried 382 distinct tags, the most frequent
  appearing 6 times. A degenerate answer (everything in one group) is retried with a stricter
  instruction, because it silently collapses the layout back to a single wall - observed on
  2026-10-21, where 91 articles ended up in one group.
- **Uniform cards, and no colour without a label.** Every article is the same card; only the badge
  colour and summary length differ, so a section never looks like two layouts mixed together.
  Relevance is a small tag that *says* 高 instead of a colour the reader has to guess.
- **The scheduled run mails the report once a day.** `scripts/daily_task.ps1` calls `daily_mail.py`
  only after the day pass produced the report - the noon pass generates but does not mail, so the
  inbox gets one complete day instead of a half day followed by a repeat. A mail failure is logged
  separately and does not turn a successful day into a failed one.

## 1.13.1

- **Fix: a data directory containing non-ASCII characters was decoded wrong, so `check --report`
  reported the wrong verdict.** Windows PowerShell writes to stdout in the console code page
  (GBK on a Chinese system) while Node reads UTF-8, so `D:\微信\xwechat_files` arrived as
  `D:\΢��\xwechat_files`. Nothing crashed - the comparison against the configured path simply
  came out unequal, and the report told the user "you may be reading another account's database"
  when they were reading exactly the right one. The PowerShell side now emits base64 (UTF-16LE)
  and the Node side decodes it, so the code page cannot touch it. Verified by round-tripping a
  Chinese path through the real `powershell.exe` call.

## 1.13.0

- **`sessions` shows readable previews instead of raw message bytes.** The preview column used to
  print whatever sat in `source` / `message_content`, so card and mini-program messages came out as
  `(/ }25984…` fragments and text messages with a corrupt column showed binary. It now labels by
  message type (`[图片]` / `[语音]` / `[视频]` / `[表情]` / `[链接/文件]` / `[系统消息]`, honouring
  4.x's packed `local_type` where the subtype lives in the high bits), picks whichever column decodes
  as real text, and strips a leading run of ASCII symbols that group messages carry. Chinese
  punctuation and emoji openings are left alone.
- **`check` says when the configured database path is a junction.** WeChat moved to another drive
  leaves `C:\Users\<user>\xwechat_files` pointing at the real location; printing only the link made
  it look like the config pointed somewhere wrong. It now adds `↳ 软链指向 <real path>`.
- **README: `init` needs `--path` when the data directory is not in a default location**, because
  "close WeChat first" removes the only remaining way auto-discovery could find it.
- **Silent failures now say what broke, where.** Three places that used to lose data without a word:
  a message shard that cannot be opened during `export` (it skipped the shard and still reported
  success - you got a shorter transcript and no reason), a corrupt `.image_map.json` in the daily
  report (images from earlier passes disappeared from the HTML), and an encrypted config value that
  will not decrypt (`get_*_key` returned `''`, which reads as "not configured" even though it *is*
  configured and merely broken). Each now prints one line naming the file and the exception type;
  the config warnings are de-duplicated because those helpers run on every request. A guard test
  (`test/silent_failure_guard_test.py`) pins the count of bare `except:` + `pass` bodies at 53 so
  the number cannot creep back up.
- **`docs/POSITIONING.md`**: why this project exists next to WeChat itself. Written after 4.1.15
  added "ask AI about a file / an article" - i.e. WeChat now does the simplest half of what a
  "WeChat + AI" tool does. It lists the five moats (data that can leave the client, cross-time
  queries, cross-corpus joins, local inference, traceable answers), the features that will be eaten
  (single-document summaries, in-chat keyword search), and four questions that decide whether a
  feature belongs here.
- **Two scheduled passes instead of one: a noon preview and a complete end-of-day run.**
  `scripts/daily_task.ps1 noon` produces *today so far* (13:00); the bare invocation still
  produces *yesterday* (now 00:05 + at logon). Both write the same date directory, and the
  second pass is incremental - `.run_state.json` makes `biz_daily` skip what the noon pass
  already handled, while README/`index.html` are rebuilt from every markdown file on disk.
  `scripts/install_tasks.ps1` registers both (it needs an elevated terminal: Task Scheduler
  writes are refused in a sandboxed shell while reads still work).
- **`.articles.json` is merged, not overwritten.** With two passes a day the second one only
  carries the articles that arrived after noon, so overwriting dropped the morning batch's
  titles/summaries/topics from the structured file while the page still listed the whole day -
  downstream reports and statistics silently saw half a day. Entries are now merged by URL
  (title+time when a push has no URL), `decisionModel` survives a `--no-ai` rerun, and a
  corrupt old file starts from empty instead of failing the day.
- **The scheduled guard no longer trusts `index.html` alone.** The noon pass writes one too,
  so "index.html exists" made the 00:05 run skip the afternoon and leave a complete-looking
  half day behind. It now reads `.articles.json`'s `generated_at`: finished means generated
  after the target day (the usual 00:0x pass) or after 23:00 that night.
- **`weflow-cli check --report`: a paste-ready, redacted diagnosis.** It prints the environment
  (Node / `python --version` / `sqlcipher3` & friends), the WeChat client actually loaded and whether
  its data directory matches the configured one, whether a key/passphrase is configured, and then a
  **verdict** — "Python unusable", "missing sqlcipher3", "not initialised", "client not running",
  "reading a different database" — each with the next command to run. Usernames, `wxid`s and
  key-shaped strings become `<用户>` / `wxid_<已隐藏>` / `<密钥>`; message bodies and key values never
  enter it. `sessions` printing "未找到会话" and a failed `init` now point at it, because that is the
  point where "no sessions" and "cannot read them" used to look identical (the same root cause was
  reported as four different problems between 2026-08 and 2026-10).
- **`wechatClient.running` and its explanation no longer contradict each other.** It used to be
  `any WeChat process`, while the note was keyed on `Weixin.exe`, so "only WeChatAppEx is running"
  produced `运行中: 是` next to `客户端没在运行`. Both now use the launcher process; the note names
  the helper processes when that is what it saw.
- **A same-day rerun of the scheduled daily no longer erases the log of the run that failed.**
  `scripts/daily_task.ps1` redirects through `Start-Process`, which **overwrites** its targets, so
  retrying a failed day replaced the only evidence of what broke. Existing `daily-<date>.log` /
  `.err.log` are now rotated to `daily-<date>.run<N>[.err].log` (first free index) before the new
  run starts. Verified by planting a marker in both files and running the wrapper: the markers
  landed in `.run1` and the fresh log did not contain them.
- **`search --phrase` now refuses the vector-leg flags instead of accepting and ignoring them.**
  `--no-rerank`, `--rerank-pool`, `--no-hybrid`, `--no-dedup`, `--mmr`, `--with-text` and
  `--fetch-missing` describe the vector/rerank path; on the verbatim (FTS5) leg they were forwarded
  to the script and **silently dropped**, so a reader who passed one got the default behaviour while
  believing they had changed it. The CLI now exits with `INVALID_ARGUMENT` naming the offending
  flags (JSON-aware), and calling `semantic_search.py` directly prints
  `[WARN] --phrase only locates verbatim text; ignored: ...`. `--top-k`, `--line` and `--from` still
  apply. A test spawns the real CLI to prove the rejection happens before any script call.
- **Client-version detection keeps working on newer WeChat: the command line is no longer the only
  observation.** Since **4.1.15.53** the `Weixin.exe` main process is launched with **no switches at
  all** (`"D:\WeiXin\Weixin.exe"`), so the `--user-lib-dir` judgement that `check` relied on returned
  "version unknown" on every machine that updated - the one field worth looking at first when reads
  fail. It now falls back to the directory of the **`Weixin.dll` the process actually has mapped**
  (same quantity, second observation), and the `note` says which source was used. Measured after the
  update: `check --json` reports `4.1.15.53` instead of `null`. The no-guessing rules are unchanged -
  multiple directories still yield no single version, an unreadable module table is still `null`
  rather than an inference from what is on disk, and the hardcoded version literal is still not read
  (D-125 amends D-107).
- **`init` no longer says "初始化完成" when it has no usable key, and a Windows `9009` now says what to
  do.** A 2026-10-18 report ended at `NT 数据库扫描: NT scan failed (exit 9009)`, "✓ 已沿用配置中的密钥",
  "初始化完成! (4.x 模式)" and "密钥: 已安全保存" - with `sessions` empty on every run. Two defects
  behind it: `getPythonCommand()` falls back to the **bare name `python`** when every candidate fails its
  probe (runnable *and* `import sqlcipher3`), and on Windows that bare name is often the Microsoft Store
  placeholder, which exits `9009`; and the closing summary was unconditional, so a scan that never ran
  still looked like a finished setup. The exit code is now translated into the actual requirement
  (Python 3.10+ with `sqlcipher3`), and the summary is gated on whether **this run** obtained a key
  (memory-scan match *or* passphrase derivation) - otherwise it prints a failed-init heading with the
  three steps that fix it, instead of "密钥已保存" next to a key that was never checked against this
  database.
- **`judgeProvider=chat` now honours `aiEngine`; a local-engine user is no longer shipped abroad
  silently.** The chat branch (D-120) read `deepseekApiKey` unconditionally, so with `aiEngine=local`
  turning on the judge sent article text to DeepSeek while nothing in the UI changed - not a cost
  question, but a user who chose to stay local being sent out anyway. `local`/`ollama` now goes through
  `detect_local_engine()` (`provider='chat-local'`, same contract checks), `claude` is **refused
  explicitly** rather than swapped for another vendor, and an undetected local service returns `None`
  with a WARN instead of falling back to the cloud (D-124). The local path is covered by unit tests
  with a stub engine; it has **not** been run against a live Ollama/LM Studio.
- **A search that did not use the vector leg now says so, and `--mmr` can no longer crash on that
  path.** `search()` used to wrap its whole vector path in a bare `except: pass`, so *any* failure
  (an embedding upstream error, numpy missing, a broken `meta.json`) silently became a keyword-only
  search while the envelope still reported `hybrid: true` - two very different quality levels that
  looked identical in the output, and the reason every "faster/slower, better/worse" comparison could
  land on a different code path without anyone noticing. The response now carries
  `vector: {used, fallback}`, where `fallback` names the actual exception (or "embedding empty/all
  zero"). Two further defects came out of the same read: `vectors` was assigned **only inside** the
  `try`, so a failure before `np.load` (e.g. `require_numpy()` raising) made the fallback's
  `mmr_select(..., vectors, ...)` throw `UnboundLocalError` under `--mmr` - now initialized to `None`
  and guarded; and `main()` parsed the 13.5 MB `meta.json` a **second** time for `line_counts()`
  (~125 ms/query, 1.2% of a search) - the counts are now computed from the meta `search()` already
  has. The bare `except` also swallowed `KeyboardInterrupt`, which made cancelling a long run
  unreliable on that path. The rerank state gained a **`transport`** field alongside `provider`,
  because `provider: typesafe` names the *contract* that ran, not who served it - with
  `judgeProvider=chat` the Jev contract is satisfied by DeepSeek, so the old field read as "the native
  API worked" (it did not; the other half of the same batch fell back to the LLM path). Eight tests
  pin the fallback behaviour, and the misleading-first-test episode is recorded in D-122: a
  regression test that failed *after* `vectors` was assigned stayed green when the initialization was
  removed, and a mutation check is what exposed it.


- **A third retrieval leg answers a question the other two cannot: "which account wrote this exact
  phrase, and when?"** `search --phrase` locates a string **verbatim** using SQLite's bundled
  **FTS5 with the `trigram` tokenizer** (no new dependency), returning hits with the matched run
  highlighted plus `groups` counting them by account × date. It is a *different question*, not a
  better ranking: BM25 scores terms and vectors score meaning, so neither can answer a code name
  (`std::vector`), a proper noun, a policy phrase or a quotation check - and folding "the exact
  string is absent" into a similarity ranking is a failure the reader cannot see. Four measured facts
  set the shape: the default `unicode61` tokenizer is **useless for Chinese** (whole sentences become
  one token - `沙箱逃逸` matched **0**); `trigram` matches **contiguous substrings, not a term AND**
  (`光伏补贴政策` only hits the verbatim occurrence, while `补贴政策` also hits "的补贴政策" - which is
  exactly what this leg is for, and exactly why it cannot replace the keyword leg, since
  `光伏补贴政策` returns **0 of 10,759** articles); it has a **3-character floor**, so a short query
  returns an explicit `tooShort` instead of "0 hits" (saying "cannot search" to mean "absent" is this
  leg's worst failure); and query punctuation is parsed as **syntax** (`PM2.5` was a syntax error,
  `GPT-4` a "no such column"), so the whole string is quoted as a literal (inner quotes doubled) -
  after which `PM2.5` / `C++` / `GPT-4` all work. On this corpus: `沙箱逃逸` 2 hits across two
  accounts, `PM2.5` **58** (including the chat line), `腾讯混元` 7, `分布式光伏` 1; `std::vector` 0.
  **One table for the corpus, not one per article** - a table per article would mean ~96,000 tables
  with FTS5's shadow tables, `bm25()`'s corpus-level statistics degenerating to one row each, and the
  inverted index's only advantage thrown away. The index is **derived** from the semantic index's
  `meta.json` (a second record enumeration would drift, silently). Build with
  `search-index --phrase`: **local, free, no key, no confirmation gate** (that gate exists for
  egress) - the CLI's preview says `mayUseCloudEmbedding: false` so this is not mistaken for a
  vector call.


- **A Jev-like decision model that works from this region is one config line away.** `judgeProvider` now
  selects among three transports for the *whole* decision layer (the daily's topic/relevance/inclusion
  judgement, search reranking, reply debt, drafted replies and route-card term selection all share one
  client): `native` (unchanged default), **`chat`** - the conversational model already configured for
  summaries (`aiBaseUrl` relay / `aiModel` / `deepseekApiKey`), so it needs **no new vendor and no new
  key** - and `openrouter` (a new encrypted `openrouterApiKey` plus `openrouterJudgeModel`, default
  `typesafe/jev-router`). The native endpoint is region-blocked here (**HTTP 451**), and the failure shape
  is silence rather than an error - 0 of 12,542 articles over the last 40 complete days carry a
  `relevanceScore` - so the point of the switch is to route around a block, not to add a vendor.
  Measured with the same prompt and the same validators against one real article: **`deepseek-chat`
  passes in 1.0 s** (1,649 prompt + 69 completion tokens, cost on the order of ¥1/day for 500 articles),
  `deepseek-reasoner` in 7.2 s, `qwen-plus` in 2.3 s.
  **A passing contract is not the same judgement**: `deepseek-chat` scored that article relevance 1 with
  an inclusion probability of 0.15 while `qwen-plus` scored it 2 and 0.85 - and the report's thresholds
  were set against Jev, so switching judges means switching rulers. That is why the raw scores and
  `usage.model` are stored; it also immediately paid off, since the served model for a `deepseek-chat`
  request came back as **`deepseek-flash`**.


- **The decision model has a second transport, the region block is now a measured fact rather than a
  guess, and the switch that uses it ships off.** `api.typesafe.ai` answers **HTTP 451 "not available in
  your region"** from this machine, and the failure shape is silence rather than an error: of 12,542
  articles across the last 40 complete days, **0** carry a `relevanceScore` - and the same client serves the
  reranker, reply debt, drafted replies and route-card term selection, so the whole layer degrades together.
  New config: `judgeProvider` (`native` default / `openrouter`), `openrouterApiKey` (encrypted at rest) and
  `openrouterJudgeModel` (default `typesafe/jev-router`). One switch replaces the layer, which is exactly why
  **the default stays `native`**.
  **The region filter is per model, not per site** (measured): `typesafe/jev-router` and `:free` models pass
  from here, while `openai/gpt-4o-mini` returns **403 "This model is not available in your region."** - so a
  model swap has to be re-tested on the machine that will use it.
  The contract moves to our side (the native endpoint returns structured answers; a chat model has to be
  *asked* for them), so the prompt and four validators live in `jev_client.py` and drift raises `JevError`
  instead of producing a plausible-looking default - including the two shapes that used to fail *quietly*:
  `noul` arriving as a boolean (once read as "no" for every question) and `score` arriving as a string
  (which raised `ValueError`, something the callers' `except JevError` could not catch). Cost is measured:
  **$0.014** for one article with four topic choices on a call the router sent to `x-ai/grok-4.7` (1,535
  reasoning tokens), and since the router chooses a different upstream per call, the worst case is what has
  to be budgeted (**~$7 for a 500-article day**); `max_tokens` does **not** cap it. Four failures now say
  four different things because they need four different fixes: **402** = credits, **403 + "region"** =
  change the model (changing the key does nothing), **401** = auth, **empty content** = reasoning ate the
  budget. **Off by default, and not usable on the key tested here**: `/credits` reports `total_credits: 0`
  and calls are refused with 402.

- **The daily report can now be scheduled to run itself, and it knows what "yesterday" means.**
  `daily` (and the `pipeline.py` it drives) gained `--yesterday`. A scheduled run has to be *the
  previous day*, not "today": WeChat accounts keep publishing until midnight, so a same-evening run
  silently ships a truncated day that nobody ever goes back to fix - while "yesterday" is
  **time-insensitive** (any wake-up after midnight reads the same complete data, so a machine that
  was asleep only needs to be allowed to start late, not have its date re-derived). Passing both
  `--date` and `--yesterday` is an error rather than a silent pick, because then "which day" has no
  single answer. `OPERATIONS.md` now carries a corrected recipe for the scheduled task - it uses
  `Register-ScheduledTask` with `-StartWhenAvailable`, because `schtasks /create` cannot express
  "start late if you missed it", and without that a sleeping machine means a **silently** missing
  day.

- **`daily --prefetch-bodies [n]` (default off) fetches the day's article bodies concurrently
  *before* the fetch phase.** That phase is serial and sleeps 8-12 s for every article that misses
  the body cache - deliberate throttling, and on the order of an hour for a 450-article day - while
  a **cache hit neither connects nor sleeps**. Warming the cache first turns the fetch phase into
  cache hits. The **number of requests to upstream is unchanged**; only the window they are spread
  over changes, which is exactly why this is opt-in rather than the new default. Measured on the
  first real run (2026-10-16, a 523-article day): **516 bodies warmed in 10 minutes** and the whole
  `biz_daily` step took **15m49s**, where the same articles serially with throttling take over an
  hour. The scheduled task uses it, so a report that used to hold the machine for an hour finishes
  in a fraction of that. (Related: the index does **not** read this cache - measured no gain, see
  `docs/DECISIONS.md` D-118 - so the cache serves the display path (`search --with-text`) and this
  speed-up only.)

## 1.12.0

- **One word per question, across every artifact that describes exported media.** The auxiliary `*_media.json`
  called a document entry `exported` when it meant "the local copy was **found**", while `manifest.json` used
  `exported` for "it is **in the assets directory**" - two different questions wearing one word, and a copy
  failure would have made "已导出" false. Now: the report answers *locatable in the source data* (`found` /
  `missing`), the manifest answers *materialized in the export directory* (`written` = what is there now,
  `copied` = what this run added, `unavailable` = not written, whether because the file is absent, oversized,
  or the copy itself failed). `manifest.documents` gained the clearer `written` (it was `exported`) and the
  CLI's JSON for all three branches (html / md / `--media`) is now produced by **one** function
  (`media_json_summary`) instead of three hand-written blocks - so the formats cannot describe the same fact
  differently, and the summary carries the report's file name everywhere (previously only the HTML branch did).
  Pinned by tests: a file whose copy fails reports `found` in the report and `unavailable` in the manifest
  (never "exported"), and the summary is asserted to carry counts, the report name, and **no absolute path**.

- **The article half of the semantic index was embedding YAML metadata, not article text.** `collect_articles`
  found the body by looking for a `## 正文` marker; measured on 2026-10-15, **none** of the 10,759 daily `.md` files
  in the default window contains it (the real shape is `frontmatter → # title → > source → --- → ## AI 摘要 →
  --- → repeated title → body`), so every record silently fell back to `content[:1000]` - the frontmatter. Sampled
  300 of them: 100% contain `title:`, median CJK ratio **0.16**; the only content signal left was the title, which
  is what "the article line ranks by title" actually meant. The extractor now reads the real structure (median CJK
  ratio 0.16 → **0.80**, 299/300 files changed) and a test fails if it is reverted to the old fallback. Note that
  an existing index does **not** pick this up by itself: an incremental build embeds new ids only, so it takes
  `search-index --full`.
- **Building the index can be interrupted without losing work already paid for, and it says where it is.** A full
  rebuild of ~16k records takes over twenty minutes while the CLI gave its subprocess **five** - so `--full` had
  never completed through the CLI at all, and since nothing was written until the very end, a timeout threw away
  the whole run. It now flushes every 100 batches (vectors first, then `meta.json`, each through a temporary file
  and `replace`), so a killed run leaves a **valid** partial index and a plain re-run continues from there, because
  the flushed ids are already in `meta.json`. Batch failures (measured: `IncompleteRead` from the embedding
  endpoint) are now **excluded** instead of being written as all-zero vectors - such ids would otherwise sit in
  `meta` forever, since an incremental build only ever embeds new ones - and the count is reported as
  `embedFailed`. Progress lines (`[索引] 已嵌入 N/M`) go to stderr.
- **A mismatched index no longer degrades into "nothing found".** When `vectors.npy` holds more rows than
  `meta.json` (a build killed between the two writes, or files edited by hand), the top-k indices ran past the end
  of `meta` and the bare `except` in `search()` turned that `IndexError` into a silent fallback to keyword search -
  a real query that presents as "no hits". The two are now truncated to the shorter one, which costs a few results
  instead of the whole vector path.

- **`search --hybrid`: an opt-in second ranker, off by default because it was measured not to earn it.** The new
  flag fuses the vector ranking with a fully local BM25 ranking (Chinese is tokenised into **character bigrams**,
  so no segmenter and no word list; one pass over the indexed texts, no extra index file, ~31 ms for 16k records)
  using Reciprocal Rank Fusion. It fixes one concrete failure - the rarest word in a question being overridden by
  the most frequent one: `卫星遥感反演气溶胶光学厚度` ranks the satellite-based PM2.5 paper 3rd on vectors alone
  and 2nd with the flag. But measured on the same day, it is **not better** on four of five realistic questions
  (it pushed the correct first hit out of the top five for `有没有讲遥感或卫星数据用在空气质量监测上的文章`, and
  `后向轨迹 HYSPLIT 怎么用` was dragged off by function words), and on 16 verbatim-fragment queries BM25 alone
  scored 16/16 against the fusion's 12/16 - RRF gives both sides equal voting power, and Chinese function words turn
  BM25 into noise. So the default stays as measured-better and the flag is for questions that really do contain a
  rare term. Note it also makes the printed `score` (cosine) non-monotonic, because the order now comes from the
  fused ranks. The decision and both A/B tables are in D-110; making it a default would first need idf-gated
  voting and a re-measurement on the same harness.

- **`search --from <account>`: filter by source account, because that is an attribute query and vectors cannot
  answer it.** Measured on the 2026-09-12..10-13 window (10,759 articles, 413 accounts): searching the account name
  itself returns only 0-3 of the top 10 from that account for 红星新闻 (908 articles), 政事儿 (632) and 新京报 (529),
  while the account name is present in **every** one of its records' `id` (the daily names files
  `<account>-<title>.md`). The flag filters on that id as a substring (so `--from 红星` works), applies to the article
  line only - a chat message has no source account - respects the same mask as the keyword side when `--hybrid` is on,
  and says "the index has no records for this account" rather than returning an empty list silently. It gives the
  right pool, not a better order within it: ranking inside an account is still semantic nearest-neighbour, so a
  general-news account can return its own unrelated stories for a topical query.

- **A recall/precision evaluation harness now exists, and it immediately paid for itself: gated keyword fusion is
  the new default.** `scripts/recall_eval.py` measures `search` with the standard metric set (Recall@1/5/10, MRR@10,
  nDCG@10, Hit@1) plus a **coverage** count, and builds its ground truth at run time (a uniqueness-checked 12-character
  fragment from the middle of a record's own text, and its title / first 30 characters) so no corpus text is committed;
  hand-written questions go in an out-of-repo TSV (`question<TAB>anchor<TAB>line`). It requires `--yes` because each
  question costs an embedding and leaves the machine, and it writes nothing. With that harness, the keyword side of
  `--hybrid` gained two gates - only documents matching a **rare** term (df/N <= 5%) vote, their BM25 score must be
  within 0.5x of the best, and a query with no rare term makes the keyword side **abstain** - and on the same three
  batteries (40 fragment + 40 title + 12 hand-written questions) that turns the ungated version's zero gain into:
  fragment recall@10 0.91 -> **1.00**, recall@5 0.89 -> 0.97, hit@1 0.60 -> **0.80**, title hit@1 0.83 -> 0.86, and
  no change on the question battery. Nothing got worse, so **fusion is on by default** (`--no-hybrid` restores plain
  vector order, and note the printed `score`, a cosine, is no longer monotonic). The ungated variant scoring exactly
  like pure vectors is what explains D-110's earlier "harmful" measurement: the problem was function words voting,
  not fusion. Threshold sensitivity is flat (0.02/0.7 and 0.10/0.3 bracket the same result), so the value is not
  load-bearing; it must not be re-tuned on this battery.

- **The rerank half of the pipeline works again - it now falls back to the configured chat model, and its state is
  visible in the output.** Rerank was never *running* on this machine: the Jev/Typesafe contract returns
  `HTTP 451 not available in your region`, and the failure was only a stderr WARN, which the CLI does not forward -
  so a search reported nothing and looked like "fine". `rerank_dispatch` now tries the contract first and, if that
  client fails or is absent, reranks with the configured OpenAI-compatible chat model; both failing keeps the original
  order, and `RERANK_STATE` (`provider` / `degraded` / `error` / `scored`) travels into the JSON so "not reranked" can
  no longer be mistaken for "reranked". Passages are cleansed before they are sent (bold markers, 公众号 boilerplate,
  bylines, image/link syntax), because the excerpt is only 300 characters. Measured on the same 40 questions: hit@1
  0.55 -> **0.65**, recall@5 0.65 -> **0.80**, MRR@10 0.59 -> **0.72**, nDCG@10 0.63 -> **0.74**, with the weakest
  cell (verbatim fragment on the article line) going recall@5 0.30 -> **0.70** - in the same range the literature
  reports for retrieve-and-rerank (MS MARCO nDCG@10 0.396 dense -> 0.452 with a reranker; a public example puts
  hybrid-RRF 32.95 -> 36.16 with rerank). Two consequences worth knowing: **every search now spends one model call**
  (~2-3k tokens, ~¥0.004, plus a few seconds) and the assistant, MCP and `chat` share this path, so `--no-rerank`
  is the escape; and one regression is recorded rather than smoothed over - title/article recall@5 slipped 1.00 to
  0.90 (one case at n=10), whose fix (bigger candidate pool, or protecting the retrieval-side top hit) is not done.

- **The rerank candidate pool is now 100 by default, because the pool was the biggest lever all along.** Rerank can
  only reorder what retrieval hands it: with a pool of 20, a correct document ranked 21st by the hybrid ranking could
  never appear. Measured on the same 40 questions with only the pool changed - 20 / 50 / 100 / 200 gives recall@10
  **0.82 / 0.88 / 0.95 / 0.95**, MRR@10 0.72 / 0.75 / **0.80** / 0.82, nDCG@10 0.75 / 0.78 / **0.83** / 0.85, and in
  the weakest cell (verbatim fragment on the article line) recall@10 0.70 / 0.80 / **1.00** / 1.00 - so 100 is the new
  default and 200 buys nothing measurable. Against published production thresholds (Recall@10 >= 0.90, MRR >= 0.75)
  this now clears both. The pool is adjustable per query (`--rerank-pool`, CLI and script; when the flag is absent
  nothing is forwarded, so the default lives in exactly one place - the first version parsed the commander option
  unconditionally and **made a missing flag a fatal invalid argument**), and the cost is stated plainly: the rerank
  prompt grows from ~2.5k to ~20k tokens (~¥0.01 per search, a few seconds). Two corrections to the previous entry:
  the title/article recall@5 "regression" was **noise** (rerank is not perfectly deterministic even at temperature 0,
  and each cell holds 10 questions, so one case is 0.10) - it re-measures at 1.00; and per-cell numbers at n=10 must
  not be used to judge a single change.

- **Results are collapsed by identical text now, because multi-account reposts were eating slots.** Measured on the
  current defaults (rerank with a pool of 100): **7%** of 100 top-5 slots held a duplicate of another item in the same
  result list, and **6 of 20** questions showed one - e.g. the 环境监测新规 query had a five-department notice carried
  by three accounts plus a meeting report carried by three more, so four slots went to two pieces of content. The
  first (best-ranked) copy is kept and the others are counted into a new `duplicateCount` field, so the fact that
  several accounts carried it stays visible instead of silently shrinking the list; `--no-dedup` returns the raw
  list. This deliberately happens at presentation time and **not at index time**: the index keeps every copy because
  `--from <account>` resolves an account through the record's `id`, and dropping copies there would make per-account
  lookups lose records. It changes no recall metric (the ground truth is content) - only how much distinct material
  one result list actually carries.

- **`search --with-text` returns the article itself, not the excerpt it was matched on.** What a search used to hand
  back was the title plus the ~500-character slice that the embedding was computed from - which is not the content
  anyone wants. The content is already local: the record's `id` carries the daily markdown's relative path, and the
  fetch cache (`output/.cache/fetch/<md5(url)>.md`) holds the **full** body. The flag adds `fullText` (readable: bold
  markers, image syntax and 公众号 boilerplate lines removed, paragraphs kept - deliberately different from the
  300-character, whitespace-collapsed excerpt the reranker receives), `sourceFile` (always given, so the raw file can
  be compared against what was cleaned) and `url`; the longer of the daily markdown and the cache wins. Chat records
  need none of this - the indexed text *is* the whole message. It is **off by default** for a context reason rather
  than a cost one: the assistant, MCP and RAG share this `search()`, and ten results at 4,000 characters would push
  ~20k characters into those paths. Unreadable records return `fullText: null` with `sourceFile` still set (never a
  silent empty string). Measured on the demo query, the first hit goes from a 500-character excerpt to 1,723
  characters of real content (citation, three highlights, abstract, and the results paragraph: R² 0.87/0.86/0.83,
  AOD feature importance 40.63%); before image syntax was stripped it was 3,860 characters, ~2,100 of which was one
  line of `![](https://mmbiz.qpic.cn/…)`.

- **`--fetch-missing` fills in a thin body by fetching the article, through the daily pipeline's own cache.**
  Some daily markdown files are stubs (a "好文回顾" record held 201 characters), and `--with-text` could only hand
  back that stub. With this flag, any record whose local body is under 300 characters **and** that carries a `url`
  is fetched once; the result replaces `fullText`, is marked `fetchedFromUrl`, and is written to the **same** cache
  the daily and backfill use (`output/.cache/fetch/<md5(url)>.md`, success-only, cache-before-network), so whichever
  path fetches it, the other gets it free next time. It is off by default (a search should not generate upstream
  requests on its own), capped (3 records unless a number is given), and only touches thin bodies - measured on one
  query, a 201-character stub became 965 characters of abstract and findings while a 3,020-character neighbour was
  left alone. Failures keep the local text and are reported rather than blanking the field. It deliberately does
  **not** sleep between fetches the way the daily's batch path sleeps 8-12 seconds: that is politeness for hundreds
  of articles, this is three on demand. Same caveat as the daily: the cache is the version fetched at that time, so a
  revised source article will not be reflected.

- **MMR redundancy removal was built, measured, and left off by default - it removes useful material here.** The
  new `search --mmr` flag re-orders the final results with Maximal Marginal Relevance (lambda 0.7, the value WeKnora
  uses) and the evaluation harness grew a **diversity metric** (mean pairwise cosine inside the returned top-k). It
  does what it says on the ranking side: diversity goes from 0.627 to 0.559 with recall@10 unchanged at 0.95. But
  judged precision (same criterion and judge as the precision baseline: 10 questions, top-5 each) **drops** - strict
  relevant 40% -> 30%, loose 68% -> 64% - and recall@5 slips 0.93 -> 0.90. The reason is worth keeping: in this
  corpus the "duplicates" are mostly **several accounts carrying the same story**, i.e. multi-source confirmation
  rather than noise, so pushing redundancy down starts deleting the very items that answer the question. The cheap
  half of that problem is already handled by default same-text collapsing (D-114), which costs nothing and loses no
  information. Tuning lambda is not the fix (larger just degenerates to plain relevance, smaller deletes more): the
  direction is wrong, not the weight.

## 1.11.1

- **Five defects in 1.11.0's document export, all found by looking at a real export instead of the code.**
  Re-exporting one 1,914-message conversation (29 documents on disk) and asking whether what got written can
  actually be **opened** turned up two files that would have been unopenable in the reader's own editor:

  1. A document whose name contains a half-width parenthesis - `…开题报告(2).pdf` - landed in the link target
     as-is, and **every markdown renderer ends a target at the first `)`**, so the link stopped at `…报告(2`
     and opened nothing. A space breaks it the same way (the target ends at whitespace). Targets are now
     percent-encoded per path segment (`%282%29`, `%20`) while the link text stays the original name and
     Chinese characters stay literal - `%E5%…` would be correct but unreadable.
  2. The 80-character filename limit was applied to the whole name, so a long title lost its **extension**:
     one file landed as `Chang 等 - 2022 - Environmental Justice Assessment of Fine Particles, Ozone, and`
     with no `.pdf`, leaving the OS and every editor without a clue how to open it. The limit now applies to
     the stem, with the extension kept.

  Both were **invisible to the code and to the existing tests** - the first pass "worked" and produced a
  complete-looking asset directory. Hunting for the rest of that class turned up three more:

  3. **A filename containing a control character killed the whole export at the last step.** A tab in a message
     title makes `open()` raise `OSError: Invalid argument` on Windows, and nothing caught it - minutes of
     parsing and image extraction were thrown away by one bad name. Copy failures (bad name, path too long,
     target locked) are now counted as `unavailable` instead. Control characters are also stripped from the
     on-disk name, the link text, and `sanitize_filename` generally.
  4. **Windows reserved device names** (`CON.pdf`, `NUL.txt`, `aux.docx`) cannot be created at all; they are now
     prefixed with `_`. Checked alongside: 200-character titles, `[草稿]` brackets, `#`, `%`, quotes, emoji,
     trailing dots, `|*?` - a battery of 21 real-world names, with every resulting link asserted to *resolve*.
  5. **A narrower export silently erased a wider one's manifest.** The manifest lives in the shared
     `<talker>_assets/` directory, so exporting the whole conversation and then running
     `json --media --limit 600` into the same folder overwrote 585 entries with 150 - the wider run's documents
     kept their links in the markdown but vanished from the manifest, and neither side reported anything. The
     manifest is now **merged** with the existing one (entries whose file is gone are dropped), and it records
     both `copied` (this run) and `exported` (present in the directory), because those were being conflated.

  One more, not a defect but the same "silent" shape: `--media` together with `html` did nothing at all (HTML
  writes no document bodies by design, so that is not a missing feature) and said nothing, which reads as a
  broken switch. The CLI now names the reason and points at `md` / `json --media`.

## 1.11.0

- **Documents now travel with the export — all five formats, bodies included.** The same user report that asked
  about images asked about *documents*; images got fixed, documents had not, and no format exported them (the page
  showed `[文件] <name>` and stopped there). A file message carries only a name and an md5 — the body lives under
  the account directory's `msg/file/` — so the export gained a **stat-only index** of that tree and matches on
  `(normalized name, byte size)`, falling back to md5 only when several candidates share a name. Measured here:
  1,855 file messages, 1,489 unique matches, 154 resolved by md5, **212 with no local copy** (never downloaded or
  already cleaned) — **88.6%**, and the remaining 11.4% is *counted*, not guessed. Bodies are copied into
  `<output>/<talker>_assets/files/` under their **original name and extension**, and markdown links to them by the
  original file name (an image embed would render as a broken picture); `json`/`txt`/`excel` carry the same through
  the manifest (`media` + `mediaKind`/`mediaName`, `[文件: name]`, the 「媒体」 column). HTML deliberately does not
  embed them — base64-inlining a 3 MB PDF into a page nobody can open is not "supporting documents". Verified end
  to end on a 600-message slice: 61 documents / 27 MB on disk, every extension matching its magic bytes, 63 links
  in the markdown with no broken target, manifest and JSON agreeing on the same 58 entries (and 0 without
  `--media`). The manifest is now `weflow-media-manifest/v2` (values are objects carrying `kind`); v1 files still
  read, because nobody should have to re-export after an upgrade.

  Two traps, both found by measuring instead of reasoning. First, a quoted reply keeps the quoted text in
  `<refermsg>` — which sits **inside** `<appmsg>` — so it carries a nested `type=6` block with its own
  `<title>`/`<appattach>`. The first pass searched the XML for the first matching tag and reported 7,083 "files",
  nearly all of them quoted text; the parser now reads `<appmsg>`'s **direct children** only. Second, because a
  re-run copies nothing new, a count of "files we wrote" read `0` on the second export into the same directory
  while 67 documents sat on disk — the CLI said "0 document(s)". `exported` (is it there) and `written` (did we
  copy it just now) are separate counts now. `--media` also stopped extracting the **whole** conversation while
  the format it feeds was sliced by `--limit` (67 documents extracted, 33 of them used); it takes the same window.

- **`export … json|txt|excel --media` puts the images in one command.** The markdown export is what extracts
  media, so the other formats needed it run first - two steps, and a user who did not know that would see
  `[图片]` and conclude the feature was missing. `--media` runs the same extraction (same Python path, same
  `<output>/<talker>_assets/`, same manifest) and then writes the format it was asked for. Verified from a clean
  state: one `export "…" json --media` produced the assets directory and a JSON in which 556 of 1,914 messages
  carry their image's relative path.

- **Animated GIFs survive every export path - and now the files say so.** Asked whether GIFs come through, the
  answer was measured rather than assumed: of the 556 images in one real conversation, **87 are GIFs** (animated:
  `NETSCAPE2.0` plus frame blocks) and 27 are PNGs, and both the markdown assets and the HTML embeds carried them
  intact (`image/gif` ×87 in the page, 84 of them animated) - `wechat_image.shrink` has always passed *animated*
  GIFs through untouched, precisely because a JPEG re-encode would show a still of what the sender saw moving.
  What was wrong was the **file names**: the new markdown path hard-coded `.jpg`, so 87 GIFs and 27 PNGs landed as
  `img_….jpg` - content right, extension lying, which is what an editor decodes by. The extension is now sniffed
  from the bytes (`detect_mime_from_bytes`, which the script already had), so it is
  `.gif`/`.png`/`.jpg`/`.webp` as appropriate: measured after the fix, the four formats agree exactly - 87 `.gif`,
  27 `.png`, 442 `.jpg` references each (433 distinct jpg files, nine of them shared by two messages).

- **`export … md` exists, and the other formats now carry the same images.** A user reported that only HTML
  exported images; that was true, and the root cause was not a missing switch. Images are matched through the
  cache/account indexes, and only the Python exporter did that - so the fix routes markdown through the same
  Python path (`--format md`) instead of reimplementing the matching in TypeScript. Markdown **writes the images
  out** to `<output>/<talker>_assets/` and references them relatively, because markdown's job is to be fed to
  editors and other tools, where `![](data:image/…)` is not understood. That pass also writes
  `manifest.json`, and `json` / `txt` / `excel` exports in the same directory now pick it up automatically
  (a `media` field, `[图片: <path>]`, and a 「媒体」 column respectively) - **the matching runs once**, which is
  the only way two implementations would not drift.

  Two things surfaced while building it, both worth recording. First, the manifest was keyed by `local_id`, and
  **`local_id` repeats across shards** (a conversation's table can exist in more than one shard, each numbering
  its own rows): measured on a 1,914-message chat, 763 messages matched 522 entries, so the non-markdown formats
  would have pointed at the wrong picture. Keyed by `local_id:create_time` now, and all four formats land on 556
  (= the number of messages with an image). Second, when the Python export failed, the TypeScript side fell back
  to the basic HTML renderer and the CLI still printed `✓ 导出成功` - a failure dressed as success (it was found
  by asking for markdown and getting an `.html` file back). Markdown no longer has a silent fallback at all (there
  is no "basic markdown"), and the HTML fallback now says on stderr that it dropped the images.

- **The default semantic search path warned on stdout — and the warning was the important part.** `semantic_search.py`
  has four `[WARN]` prints; three (the rerank ones) went to **stdout** while the rest already used
  `file=sys.stderr`. Since `search` reranks by default, `search --json` answered with a line of prose *before* the
  JSON and a machine caller got a parse error instead of results. Fixed, and the three paths now assert
  `stdout == ''` in `test/semantic_rerank_test.py` — the two tests that already existed there asserted the warning
  on **stdout**, i.e. they pinned the bug, so they were updated rather than duplicated beside them.

  What the warning was saying, and why it stayed hidden for so long: on this machine the rerank layer **cannot run
  at all** — `JevError … HTTP 451: Typesafe is not available in your region`. Rerank calls Typesafe
  (`api.typesafe.ai`), a cloud decision service, not a local model, so on a geo-blocked machine the "default" path
  is really the un-reranked one and the only signal was that stdout line. Two consequences are deliberately **not**
  fixed here: the machine-readable result does not say the rerank failed (a degraded search is byte-identical to a
  successful un-reranked one, because `rerank` returns just the list), and whether the index/rerank split is what
  users should get on such a machine is a decision, not a patch. Both are written down in `docs/PROJECT_STATE.md`.

- **The semantic index was built and used on a real machine for the first time** (2026-10-13, 7-day chat /
  3-article window, 749 records, inside DashScope's free quota). The scoped search returns
  `indexCounts: {all: 749, wiki: 383, chat: 366}` — the two lines add up to the whole index — and a query for
  `开会` returns a chat message that says `…记得参加会议，8:30`: a semantic hit, not a keyword one. The default
  90/30 window is still unbuilt (it would exceed the free quota; the measured cost is roughly ¥1.3–2.2).

- **The semantic index would have embedded only the *older* part of its window, silently.** `semantic_search.py`
  opened exactly one file — `config.ntDbPath` — with the account's global key. WeChat 4.x spreads messages across
  shards and **each shard needs its own derived key**; the repo already had that path
  (`nt_decrypt.connect_message_shards_detailed`, which also reports *which* shards failed). Measured here on
  2026-10-13 before the fix: the configured `message_0.db` holds 67,292 messages whose newest is **2026-08-30**,
  while `message_3.db` holds 16,081 whose newest is **that same day's date** — so a build would have indexed 1,396
  chat messages and **nothing newer than six weeks ago**, missing 5,217 that a correct read finds in the same
  90-day window (7-day window: 0 → 376). Three quieter losses went with it: the session list was `[:100]` —
  unsorted, so effectively arbitrary, on a machine with 122 sessions; the id was `chat:<talker>:<ts>`, which merges
  messages inside one second (measured: 12,106 rows on 12,058 distinct seconds); and one conversation's table can
  exist in several shards, so a shared id would double-count. The build result now reports `shardsFailed`, because
  "read everything" and "read what happened to be reachable" must not look alike.

  `test/semantic_shards_test.py` pins each of the three with fake shard connections (no sqlcipher, no real vault),
  and all three mutations — single shard, no-rowid id, `[:100]` — turn their own test red. **This is also why the
  index is still not built**: building it first would have spent the embedding budget on a month the user is not
  asking about. Closing that now costs one `search-index --yes` once `dashscopeApiKey` is set.

## 1.10.0

- **`mcp-config --json-result` printed a tool list *after* the JSON.** Its read path printed the config JSON and
  then, unconditionally, the `可用的 MCP 工具` listing and a `复制以上 JSON…` line on **stdout** - so
  `mcp-config --json-result | jq` died at line 14, even though `capabilities --json` names `--json-result` as this
  command's machine form. (The write path already returned early with its own JSON; only the read path leaked.)
  It was found by driving the **read-only** commands on a *configured* machine - the other half of the sweep
  described below, and the half that an unconfigured HOME cannot see, because a successful path is the only place
  this appears. Both halves are now a local tool, `scripts/json_surface_probe.mjs` (`--unconfigured` /
  `--read-only`): it reports what it drove and which commands it skipped, exits non-zero on findings, and prints
  the one class it deliberately does not count (commander's own missing-required-option errors, which is a design
  item, not a missing JSON arm). It is **not** a CI check - it needs a configured machine and one read-only
  command legitimately takes minutes - so the fix is guarded by a test that does run in CI
  (`test/json-error-surface.test.ts`: one JSON, no tool list).

- **Driving every `--json` command in an *unconfigured* state found two more prose-on-stdout failures, and one
  guard hole.** Method: point `HOME`/`USERPROFILE` at an empty directory and run all 83 driveable `--json` leaves
  (paths and required positionals asked of the CLI's own `--help`); an unconfigured machine makes each one fail
  before it touches anything real, so the whole sweep is hermetic and needs no credentials. Seven outputs were not
  a single JSON: **two were real** - `whitelist add` and `blacklist add` called `resolveTalker(target)` without
  its machine-mode flag, so in `--json` mode a failed lookup printed `❌ 找不到 "x" 对应的会话…` and a
  *successful* one printed the `→ 昵称 (wxid)` hint line **before** the JSON that the caller is parsing. Both now
  pass `!!opts.json`; the human path is unchanged. The other five were the sweep's own noise: two false targets
  (`mcp-config`, `fav export` use `--json-result`, which `capabilities --json` documents), one 60 s timeout
  (`wiki graph`, genuinely slow), and two commands that need a *required option* the sweep did not supply
  (commander's own error, on stderr - a machine caller sees empty stdout, but that is commander's parse error, not
  this repo's code).

  The `--json-result` false targets were worth chasing: they revealed that `test/json-surface.test.ts` matched
  `.option('--json` as a **prefix**, so a leaf declaring only `--json-result` passed the "every leaf has a
  machine-readable flag" check by accident. It now compares the flag name exactly and accepts the two documented
  spellings (`--json`, and `--json-result` where a file-format argument is also called `json`); a third spelling
  fails the guard, mutation-checked. The talker family gets a static rule too - every `resolveTalker` call site
  must pass the machine-mode flag - because the *success*-path half (that hint line) cannot be driven here without
  editing the user's actual whitelist.

- **The `weread` commands answered their failures in prose, even under `--json`.** Nine call sites (`shelf` /
  `stats` / `notes` ×2 / `search` / `book` / `review` / `discover` / `profile`) were the same copy-pasted
  one-liner: print `✗ <error>` on **stdout** and exit - with the command's own `if (opts.json)` branch sitting
  *after* it, so `weread shelf --json` could only answer a failure with a line of prose. They now go through one
  `failWeread` helper whose machine arm is `{success:false, code:'WEREAD_FAILED', error}`. The human arm is
  untouched (still `console.log`, not `stderr`): moving CLI errors to stderr is a separate consistency job, the
  repo currently does both, and it is not smuggled into this fix.

  Finding them took three passes over a filter that kept being wrong. "Prose log with no `opts.json` nearby" left
  305 candidates, nearly all progress lines inside commands that exit early with `INTERACTIVE_REQUIRED`; also
  skipping commands that have any json gate above left 12, of which 5 were the weread family - but the family is
  **nine**, because four more sat three lines below an *unrelated* `opts.json` (a `parseCliInteger` call) and so
  looked handled. Grepping the actual idiom (`!res.ok`) and reading all nine is what found them; the window
  around a line cannot tell "mentions `opts.json`" from "is governed by `opts.json`", which is the same
  distinction that fooled one of the two guards earlier the same night. What is *not* claimed: the other ~100
  runtime error sites are still unaudited, which is now stated where the family is described rather than left
  implied. One tripwire guards the shape that got copied nine times - `test/json-error-surface.test.ts` fails on
  any one-line branch that logs prose and exits with no json arm - and it carries a self-control so "the scan sees
  nothing" cannot be confused with "the file has nothing".

  Three states were checked on the real machine, not just reasoned about: with credentials, `weread shelf --json`
  returns the shelf and `weread stats --mode bogus --json` returns `{success:false, code:'WEREAD_FAILED', error:
  'API 错误: 参数格式错误'}` (before this change: one line of prose); and with `HOME` pointed at an empty
  directory, `weread shelf --json` answers the single object `{success:false, code:'WEREAD_FAILED', error:
  '未设置 WEREAD_API_KEY…'}` - no traceback, no prose. That last state is also CI's, so the behavioural test
  drives exactly it (empty `HOME`/`USERPROFILE`, `WEREAD_API_KEY` deleted) instead of depending on this machine's
  credentials or on the network.

- **The argument-validation family was audited end to end: 80 sites, zero defects left.** Breakdown: 60
  `parseCliInteger` calls, 5 `requireCliDate`, 5 `requireCliChoice`, and 10 hand-written value checks in three
  spellings - `!['a','b'].includes(opts.x)` (4), `new Set([…]).has(opts.x)` (1), and a regex `.test(opts.x)` (5).
  Exactly one call site was missing its `json` argument - `dbkey --timeout` - and it is **unreachable** under
  `--json` (that command answers `INTERACTIVE_REQUIRED` further up and exits), so it was harmless; it passes
  `opts.json` now anyway, which lets the rule have *no* exceptions. `test/json-error-surface.test.ts` asserts it
  statically (every validation-helper call in a `--json` command carries `opts.json`, ~70 sites seen, anti-empty-scan),
  because the helper's default is `json = false` and a missing argument is silent - the same silence that let three of
  the four `--line` copies above lose their JSON half.

  **The first count was 74, and the missing six are the interesting part**: that pass defined the family as
  "`parseCliInteger` + the two helpers + `![…].includes(opts.x)`" and so could not see a `Set.has` check in
  `pipeline run` or five regex-validated fields - a family defined by *one spelling* of the thing it is looking for.
  Re-measuring with the wider definition found all six, and all six already answered JSON correctly, so the
  conclusion survived; what did not survive was the number, which is why the correction is written down rather than
  quietly edited. Behaviour now covers the hand-written branch too: four more cases in `test/json-error-surface.test.ts`
  drive one command per spelling (`vault sync-weread`, `chat-stats`, `review`, `pipeline run`) with an invalid value
  under `--json`. Two gaps stay open and are named in that file: `export --contract`'s check runs after
  `resolveTalker()` and so needs a configured machine (**verified here, not in CI**), and the hand-written branches
  emit `field` but not the human-readable `error` string the helper includes.

  What is *not* covered, and should not be read as covered: the other ~100 `console.log(chalk.red(...))` sites are
  **runtime** errors (not-configured, no WeChat process, permission denied). Whether they are reachable when `--json`
  was passed depends on each command's interactive gate, so it takes reading each one, not a scan - a first pass that
  looked for "no `opts.json` nearby" flagged 305 of them, nearly all progress lines inside commands that answer
  `INTERACTIVE_REQUIRED` before printing anything.

  Finding the one defect took two rounds against the check itself. First it reported `0 missing` while a planted
  mutation sat in the file: the `declares --json` test called `block.lastIndexOf('\n', 0, at)` - three arguments to a
  two-argument method - so it searched backwards for the literal `'0'`, put the line slice on the wrong line, and
  skipped the entire `run` command block. A mutation that does not fire looks exactly like a hole in the guard; here
  it was a bug in the check, and an independent Python re-implementation of the same logic is what showed the
  difference (it reported both sites).

- **A `--json` command's *errors* are JSON too - and the four hand-written copies of that check are now one.**
  `--line` was validated in four commands (`vault search`, `vault rag`, the semantic `search`, `chat`), each with
  its own block, and only the first honoured `--json`: the other three answered an invalid `--line` with colored
  prose on **stdout**, so `vault rag q --line zzz --json | jq` died on the first character while the exit code
  said "1" and nothing else - not even which argument was wrong. Same defect as the entry above, found the same
  afternoon by asking the siblings the same question ("what does this one print when `--json` is on and an argument
  is wrong?"). The four blocks are replaced by `requireCliChoice(value, choices, field, json)`, which generates the
  message and sits next to `parseCliInteger` / `requireCliDate` - both of which have always honoured `--json`, which
  is exactly why the one-off copies didn't. `test/json-error-surface.test.ts` drives all four commands and pins both
  halves (JSON under `--json`, the human sentence without it); all four return **before** touching local data, so CI
  can run them. Reverting any one call site to the old prose form turns exactly that command's case red.

- **"Every command a script or an AI might drive has a `--json` mode" is now checked rather than asserted.**
  `docs/EXTENDING.md` has stated that convention for a while and nothing enforced it - which is how `vault search`
  ended up as the one command whose only output was JSON while the flag itself did not exist (the entry below).
  `test/json-surface.test.ts` walks the CLI's own source, treats every command with an `.action` as a leaf, and
  fails naming the command and its line if a leaf declares no `--json`. Measured on 2026-10-11: **113 leaves, 111
  declaring `--json`, 2 exceptions** - `whitelist` and `blacklist`, whose bare form is a convenience table while
  the machine path is their `list` subcommand - and those two live in an allowlist **with their reason**, checked
  for staleness so a fixed exception cannot sit there unnoticed. The test reads names, not help text: parsing
  `--help`'s `Commands:` section folds long descriptions onto continuation lines, and the first attempt counted 62
  "commands", prose included. It also ignores matches inside `//` comments from the start, because a commented-out
  `.option('--json', …)` is a flag nobody can type - a lesson the `vault search` guard taught an hour earlier, when
  its own mutation was written as a comment and the check passed.

- **`awaiting --json` puts its progress on stderr, so stdout is exactly one JSON object.** The scan printed two
  progress lines unconditionally - `扫描 N 个…` and `判断完成 n/m，耗时…` - so `awaiting --dry-run --json | jq` died on
  the first character, and the early exit ("最近 N 天没有活跃会话") answered with a bare sentence instead of JSON,
  which is the case an idle machine hits first. Both now follow the convention the two lines below them in the same
  file already used (`file=sys.stderr`), and the empty scan answers in the same shape as the preview with the counts
  at zero. `--html` writes the report path into the JSON (`report`) rather than only printing `已写出：…`: moving
  that line to stderr would have traded one loss for another, since a machine caller would no longer learn where the
  file went. `test/reply_debt_test.py` drives the real `main()` for this - boundaries stubbed, stdout captured,
  parsed **in full**, so one stray character fails it - and both mutations (progress back on stdout, the early exit
  ignoring `--json`) turn it red. It needs no WeChat database, which is what lets it run in CI. Found by a
  stdout-purity probe over 12 `--json` commands: eleven were already clean, and the twelfth is the entry below.

- **`weflow-cli vault search` has a `--json` flag now - and it is no longer the only thing it can print.** The
  action had `'--json'` hard-coded into the argument list, so the flag did not exist (asking for it answered
  `error: unknown option '--json'`, exit 1, empty stdout) while the script's human mode - `vault_search.py` prints a
  scored, readable list when it is *not* given the flag - was unreachable from the CLI. Even the script's own comment
  says the JSON was a stand-in for a reader (it prints it because "CLI 直接把它打给人看"), so nobody was choosing
  machine output on purpose. This is the `--no-rerank` entry above with the sign flipped: there the flag was
  declared and never forwarded, here it was forwarded and never declared - and unlike that one, no doc mentioned it,
  so the command-surface check could not have found it; only running the command does. The validation branches
  (`--type`, `--line`) now answer in JSON when `--json` is on, the way `parseCliInteger` / `requireCliDate` already
  do, instead of writing colored prose to stdout that a machine caller cannot parse.
  `test/vault-search-cli.test.ts` pins it end to end - held the flag and stdout is one JSON object; the default is
  not JSON and still says `找到 N 条`; an invalid `--type` under `--json` is still one JSON object and exits 1 -
  because "what does it print by default" is the whole question, and a text assertion on the source could not
  answer it. It passes whether or not a vault is on disk - both states were measured, an empty directory and one
  that does not exist - which matters because the second is the only state CI is ever in. The same file carries the
  static half in the direction that was missing: **every flag forwarded to the script must be declared, and every
  declaration must be forwarded and read**. That second direction is what the paragraph above describes - a
  hard-coded `'--json'` with no `.option` - and a behaviour test cannot see it, because the command still runs fine;
  only typing the flag by hand fails. Its own first mutation proved the point twice over: the mutation was a
  commented-out `.option('--json', …)`, and the check passed because the *comment* still matched. Commented-out
  declarations are a real way to disable a flag, so matches inside `//` are now ignored, and the re-run failed on
  the intended assertion.

- **`vault search --days` exists too.** `vault_search.py` has taken a window all along - its own docstring
  demonstrates `--days 30` - but the CLI never forwarded it, so the article corpus was pinned to the script's
  90-day default and "only look at this week" was unreachable from this path. Exposed with the shape
  `search-index --days` already uses: the CLI's value is what runs, and the default matches the script. This was
  the last non-path flag of that command not on the CLI; `--vault` / `--biz-daily` stay off it on purpose (paths
  are not copied into command arguments), and `vault rag` was already complete against its script.

- **The five health-check cases for the scheduled-task row now run in CI.** They were `skipIf(os.name != 'nt')`,
  and since CI runs on Linux that meant this row - including the "not run yet" state fixed the same day - had **no
  coverage in CI at all**: a guard that only ever ran on the author's machine. The harness now pins the platform
  (`patch.object(hc.os, 'name', ...)`) the way the TS side pins `process.platform`, so the cases exercise the code
  rather than the host; a non-Windows case was added too, pinning the deliberate choice that the row reports OK and
  says why there. Pinning `os.name` is safe here because `os.path` fixes its implementation at import and
  `subprocess` is already stubbed on this path.

- **`weflow-cli search --no-rerank` now exists.** `docs/OPERATIONS.md` had been telling users to run it while the
  CLI answered `unknown option` - the flag existed in `scripts/semantic_search.py` all along, the TS command simply
  never forwarded it, and `docs/DECISIONS.md` (D-032) described it as if it worked. That is the `1.5.0` shape
  again, caught this time by the command-surface check rather than by a user. The flag is forwarded to the script,
  the `--dry-run` preview reports `noRerank`, and `test/search-cli.test.ts` pins the class: every declared option of
  `search` must be classified (argv vs local-only), actually read, and forwarded when it is meant to be. (Its own
  first version located the wrong command block - `search` also exists as a subcommand elsewhere - so the test now
  proves it anchored on the right one before asserting anything.)

- **`dist/` no longer ships compiled files whose source is gone.** `tsc` never prunes, so a deleted or renamed
  source leaves `.js` / `.d.ts` / `.map` behind - and `dist/` is on the packaging allowlist, so those went out
  as-is. An audit on 2026-10-11 found four (`dist/src/utils/wechatEmoji.*`, while `src/` had lost that file a
  month earlier): dead weight today, but the shape of "two implementations on one module path, neither reported".
  They are gone (the tarball goes from 547 to 543 files), and `test/pack-contents.test.ts` now fails on any `dist`
  file whose source does not exist - mutation-checked by planting one.

- **The 3D graph viewer was really rendered, not just syntax-checked.** `docs/PROJECT_STATE.md` carried it as
  unverified (it needs WebGL, and jsdom can only run the 2D viewer). `scripts/graph3d_check.mjs` now opens the
  generated page in a GPU-backed Edge over CDP and reads the page's own `window.__viz` hook - judging by the
  `renderer.info.render` **counters** (how many points and lines the GPU was actually handed), not by pixels (a
  WebGL canvas is black outside the frame, so a screenshot proves nothing) and not by frame rate (the page renders
  on demand, so an idle `requestAnimationFrame` yields fake triple-digit numbers - the generator says so itself).
  Measured on `knowledge-graph-3d-core.html` (3825 nodes / 12337 links, ANGLE + RTX 5060 over D3D11): **3 draw
  calls, 3938 points, 12337 lines**, layout 68-172 ms. Note `triangles` stays 0 - balls and links are `Points`
  and `LineSegments`, so that counter is the wrong oracle here. It is **not** in CI (it needs a GPU browser), so
  it is a reproducible local check rather than a regression guard; the source-shape test stays as well.

- **The health check no longer calls a freshly registered task a failure.** A task that has not fired yet reports
  `SCHED_S_TASK_HAS_NOT_RUN` (`267011` / `0x41303`), and that landed in the "last run failed" branch with the hint
  "the script probably threw" - sending a new user to hunt an exception that does not exist (measured on this
  machine when the two watcher tasks were registered on 2026-10-11). It now has its own state, "not run yet", which
  still counts as **not passing**, since what the row wants is "ran once and succeeded" and a task that never runs
  is exactly what it exists to catch. Registering those two tasks also made this health check green here for the
  first time (**10/10**), and `docs/RELEASING.md` now records the registration commands - they had never been
  written down, even though the check keys off the task names.

- **CI had been failing on every run - at least the last 60 - so nothing it guards was actually being enforced.**
  Three causes, none of them in the feature under test. (1) `wechatClient` split Windows paths with the *platform*
  `path`, so on a Linux runner `basename('D:\WeiXin\4.1.15.13\Weixin.exe')` was the whole string: the version row
  said "unknown" and the install root came out as `.`. It now uses `win32` - identical on Windows, correct
  everywhere. (2) The python job installed `zstandard pycryptodome`, plus a comment claiming the rest of
  `requirements.txt` was not needed by those test files. That comment had gone stale: two tests import
  `sqlcipher3` and one imports `numpy`, both declared dependencies, so the job failed on imports rather than
  assertions. (3) Six tests read the **developer's machine** instead of a fixture: `search_knowledge` / `get_stats`
  / `get_concepts` / `lint_wiki` take the knowledge-base root from `WEFLOW_ASSISTANT_VAULT_DIR`, which those files
  never set (their siblings `biz-daily` / `reviews` / `skills` did), so on a clean checkout they took the "nothing
  compiled yet" branch - one of them still described itself as "the part that does not depend on the environment".
  The transcript contract test compared a local-timezone rendering against Python's fixed +8 (8 hours apart on a
  UTC runner), and the MCP `draft_reply` test expected a preview where a clean checkout defaults to strict privacy.
  All six now pin what they mean. Green as of 2026-10-11.
- **That work exposed two real bugs, both "green while doing nothing".** `lint_wiki` answered "两个知识库都没有
  断链/孤儿/空页/同名" even when it had skipped both lines because the directories did not exist - a clean bill of
  health for something it never checked, which any user who has not compiled the wiki also meets. And the TS
  transcript line used the machine's timezone where Python uses a fixed +8, so the two entry points disagreed by
  hours outside China; both are +8 now (the Python constant also drives the reply-debt day counts, so moving
  *that* side would have shifted an analysis number).
- **CI failures now name the failing tests in an annotation.** The step logs live in blob storage this machine
  cannot reach - measured: `gh run view --log-failed` timed out 12 times in a row while `gh run view --json` kept
  working - which made "CI is red" and "nothing is readable" the same sentence, for 60 runs. Annotations travel
  over the API that does work.

- **README commands are now checked against the real CLI, so a drifted command fails CI instead of a user.** The
  documented failure is from `1.5.0`: 128 commits and two months of drift left the README telling people to run
  `init --path`, which answered `unknown option`. `scripts/check_readme_commands.py` walks the CLI's own `--help`
  output token by token and reads the `Usage:` line to decide which command was actually resolved - the exit code
  cannot answer that, because `--help` short-circuits (`wiki <bogus> --help` prints wiki's help and exits 0, so the
  first version of this check reported "0 problems" from a branch that could never run). It scans fenced code blocks
  only: in prose, "manage with `weflow-cli scene`, or bind..." reads as a subcommand named `or`. A finding is either
  a command that does not exist (a bare word right after a command that has subcommands) or a flag absent from that
  command's help. Its default scan set is the **user-facing docs** (the two READMEs, the root docs, and `docs/*.md`
  except `CHANGELOG.md` / `DECISIONS.md`, which quote past commands and would false-positive) - scanning only the
  READMEs would have missed the `--no-rerank` case above. On this repository it checks 272 commands across 24 docs
  and finds 0 mismatches, which is the interesting part given the two knowledge bases, the panel and the rest of
  1.10.0 landed in between. `--self-test` carries the
  positive controls this repository requires of a scanner (a check must be shown able to go red), and both run in the
  CI `node` job after the build. **The same check now also covers `capabilities --json`**: its `cli:` fields are
  hand-written (the MCP half of that output is derived from the real registry), the output is the documented entry
  point for learning this project, and it currently checks out - 21 strings, 0 mismatches, which is exactly the
  point: accurate today is not the same as watched. **A third surface is covered as well**: `python|py
  scripts/x.py --flag` inside the same docs' code blocks. The judge there does **not** run the scripts - this
  repo's standing discipline is "pure AST, never import" (`test/script_stdout_encoding_test.py` says why: CI's
  python job installs two dependencies, so importing would fail spuriously), so the scripts' `add_argument` calls
  are read as the declaration table. Measured 2026-10-11: **24 documented calls, every script present, every flag
  declared**. The doc-command surface keeps its anti-empty-scan (the default corpus always has commands); an
  explicit `--files <fixture>` no longer trips it, since a fixture may legitimately hold only one kind.
  **`preview:` strings are covered too** - the two-phase convention's first half is a claim like any other, and it
  was the half nothing checked (45 `cli:`/`preview:` strings, **46 invocations** once the output's own notation is
  normalised: `<a|b>` is "or" and keeps its first alternative, a `|` *outside* brackets means two spellings, `…`
  truncates). That normalisation cost one round: keeping the angle brackets read better but broke the path at
  placeholders that **are** command names (`<whitelist|blacklist> <add|rm> <target> --dry-run --json`), so it
  reported six flags as missing that were not - an independently written throwaway probe, using the same rule,
  found 0, and that agreement is what settled the choice.
  **CLI invocations written another way are covered too**: `node …/cli.cjs <cmd>` and
  `npx tsx bin/weflow-cli.ts <cmd>` inside those docs were invisible to the scan (it looked for lines
  *starting* with `weflow-cli`), yet they name the same commands and the same flags - five of them
  (`docs/DEEPSEEK_V4_FLASH施工文档.md` x3, `docs/RELEASING.md` x2, and they all check out). They are judged by
  the same `--help` rule, with one deliberately narrow condition: the file name must be `cli.cjs`/`weflow-cli.ts`,
  so `node scripts/graph3d_check.mjs --flag` is not compared against the CLI's table. The scan now covers
  **277** doc commands.

- **The npm package now contains two files it had been silently missing.** `package.json`'s `files` is an allowlist
  of directories and globs, and both files sat just outside the patterns: `scripts/data/wechat_emoji.json` (read by
  `scripts/wechat_emoji.py`, whose reader swallows a missing file into an empty map) and `logo.png` (the image both
  READMEs display). Measured on the published artifact rather than inferred: the registry's `weflow-cli@1.9.0`
  tarball holds 501 files and neither of these, while shipping all 118 emoji PNGs. The two install routes therefore
  rendered chat faces differently - for npm users, 37 Chinese face codes (`[乒乓]`, `[冷汗]`, `[开红包]`, ...) and 67
  English aliases came out as literal bracketed text instead of the nearest emoji, and the package page showed a
  broken logo. `test/pack-contents.test.ts` covers the half nothing did: the CI `release-consistency` job only
  checks what must *not* be in the package, never what must be in it. Note the cost - `logo.png` is a 1254x1254
  unrecompressed 1.4 MB PNG displayed at 280px, so the tarball goes from 10.49 MB to 11.87 MB; shrinking it is a
  separate decision (the panel mascot is already handled that way - a derived, right-sized file rather than the
  original). **Verified on an installed copy** of the 1.10.0 tarball (packed, then `npm install` into a
  temp prefix on 2026-10-11): `ALL_NAMES = 222` rather than the artwork-only 118, `[乒乓]` / `[冷汗]` /
  `[开红包]` render as the nearest emoji, and `--version` answers `1.10.0`.
- **`health_check` no longer calls the two read paths inconsistent just because a message arrived during the
  check.** That row compares the newest message each path reports, and `json` runs first while `html` runs a minute
  or two later - so a message landing in between produced exactly the symptom the row exists to catch (observed on
  2026-10-11: `json 13:38 / html 13:40:14` failed, and the same conversation passed a minute later). Widening the
  tolerance would hide the real thing, since shards rotate within minutes in a busy chat. Instead, when the two
  disagree the check now **re-reads `json` and arbitrates**: if that read can see the newer message the difference
  was liveness (passes, and says so), and if it still cannot, the row still fails - with the re-read result quoted.
  The extra export only happens in the disagreeing case, so the common path costs nothing more.
- **The "session freshness" row stops blaming the read path on its own.** It goes red when the newest message in
  the session list is older than a threshold, and it used to explain that as "usually one shard is being read" -
  but a week without chatting produces exactly the same reading. The hint now gives both explanations, names the
  one that is more likely, and points at the row that discriminates between them (if the two read paths agree,
  nothing is broken).
- **A health check that cannot pick its sample conversation now says so instead of quietly skipping two rows.**
  `读取路径一致` and the export-format checks run on a sample conversation; when the session list was non-empty but
  none of its entries carried a `username` (a changed field, a truncated list), that selection returned nothing and
  the two checks were skipped - while the report still said "all passed", just with a smaller count. It now fails
  with a line explaining that those two checks did not run, which is not the same as passing.
- **`health_check` no longer reports the scheduled tasks as "all present and last run succeeded" when it could
  not actually read the result.** That row parses the text `schtasks` prints and looks for the `Last Result` line;
  if a system language or an output-format change takes that line away, both its "failed" and its "missing" lists
  stay empty and it fell through to the success message - a green row for something it never verified. It now says
  **not verified** (and fails) instead, with the command to check by hand. Same rule as the client-version row:
  not being able to read something is not the same as it being fine.
- **`check` and `health_check` now report which WeChat build is actually loaded.** They reported the database
  format ("4.x") but never the client version, which is the first thing to ask when data refuses to load. The
  version comes from the **live process's `--user-lib-dir`** (the only place that knows it - the parameter does
  not appear in `Weixin.exe` at all), *not* from the version literal inside the executable: that literal is a
  fallback used only when the primary load path fails, and on this machine it matches the directory by
  coincidence, so reading it would look right and be wrong. The same check flags **version directories that
  cannot work**: a usable one must contain `Weixin.dll`, and this machine still carries a leftover `4.1.15.11\`
  holding a single file - pointing a load at it fails. When the client is not running the row says **unknown**
  rather than green-and-fine, and a `check --json` that lacks the whole field counts as a **failure** (that
  means the build is stale - which is exactly how this row first failed, before `npm run build`).
  Three more signals come from the same process listing: the **data directory the client itself reports**
  (`--wechat-files-path`, compared against the configured root *by real path*, since this machine's data
  directory is a symlink), the client's **crash records** (count and newest timestamp only - never their
  contents), and a caveat when `update\update.data` exists, because then the version from the command line may
  not be the one actually loaded (that file's format is not understood, so it is stated rather than guessed).
  That self-reported directory is also **used**, not just shown: `init` now asks the running client first when
  discovering the data root, and reports which source won, because the other two routes (well-known locations,
  scanning the disk for the folder name) both guess from the name. A hint still has to pass the same structural
  check (an account folder must exist under it) - being handed a path is not the same as the path working.
  The comparison against the configured root only runs on a 4.x setup: that root is derived from the 4.x database
  path, so on a 3.x-only machine it would produce a warning that cannot mean anything (and the line only prints
  when it is false, which is exactly where a meaningless warning hurts). The same row now also prints the build
  token the client reports (`--client_version`) next to the directory name - a second, independent source for
  "which build is this"; the two are shown side by side and neither is derived from the other, because the mapping
  between the token and the dotted version has not been worked out.
- **The 2D knowledge graph shows names again when you click a concept.** Focusing a node dims everything else and is
  supposed to make "who is it connected to" visible - but the label pass only ever considered nodes *outside* the
  highest-degree batch, so clicking a hub (in a small graph: clicking anything) drew **no names at all** while the
  HUD showed one. It now labels the focused concept and its neighbours, ordered by degree so the same graph always
  draws the same names. Found while splitting the two knowledge bases; the regression test asserts the focused name
  and a neighbour's name are really drawn, and reverting the fix fails it with `(一个都没有)`.
- **`search_knowledge` walks the neighbourhood in the line you asked for.** When both knowledge bases hold the same
  concept name, the walk used to resolve every hop against the first directory that had the file - so the
  conversation-line page was unreachable even though the answer you just got said the other line has one too. The
  starting page now honours the line that matched, and each hop prefers its parent's line before falling back to the
  other one (the same rule the graph uses: a page may legitimately link a concept that only exists on the other
  line - 277 such links exist in this vault).
- **Links that name a concept both knowledge bases have now say which one they mean.** With the two concept
  namespaces split, a bare `[[DeepSeek]]` in Obsidian resolves deterministically but not necessarily to the page you
  meant. Rather than moving the chat tree into a second vault, the fix keeps one vault and writes the line's path into
  the link: `[[Chat/Concepts/DeepSeek|DeepSeek]]`. `weflow-cli wiki lint` reports the remaining ambiguous links in a
  new `ambiguousLinks` section and `weflow-cli wiki compile --qualify-links` (dry-run first) rewrites them - only for
  names both lines have, never inside a `## 来源` section (those links mean cards), and idempotently, so re-running
  changes nothing. On this vault that was 36 shared names, 477 pages, 539 links; the rewrite was checked by reverse
  audit: ambiguous links 462 → 0 while every other lint count and all three graph scopes stayed byte-identical.
  New pages render the qualified form automatically (the page builders and `chat-notes` share one renderer), so a
  *new* collision is the only thing that needs the command re-run - and lint is what tells you.
- **Search can now be scoped to one of the two knowledge bases, and says which one it searched.** Following the
  namespace split above, `search`, `chat`, `vault search`, `vault rag` and the assistant's `search_semantic` /
  `search_knowledge` all take `--line wiki|chat|all` (or `line: "wiki"` for the assistant tools). **The default is
  the article line** because the two bases were split on purpose; `all` merges them explicitly. Every result says
  which line it came from, and an empty result distinguishes "nothing matched" from "this line has no records in the
  index at all". The functions underneath default to `all` instead, so a caller that forgets the argument searches
  too much rather than silently half. Two notes: with the semantic index the line is a mask applied **before** the
  top-k sort over one shared index (one index, filtered at query time - `search-index` deliberately has no `--line`,
  since a per-line index would make `all` a lie), and `semantic_search.py search`'s JSON changed from a bare array
  to an object (`line` / `results` / `indexCounts` / `note`); the assistant now reports an unrecognised shape
  instead of degrading it to "no results". Scoped to the keyword path on this machine, which is the one that runs
  here: `vault search "微信" --line chat` returns chat cards and chat concept pages only, `--line wiki` article
  titles only.
- **The article knowledge base and the chat knowledge base are now two concept namespaces, as requested.** A concept
  name may hold a page on both lines - `wiki compile` no longer skips a name because the other line already has one -
  and every place that turns a name into a key now qualifies it with the line (`wiki:DeepSeek`), so the merged graph
  keeps both instead of one silently shadowing the other. `wiki lint` reports the overlap in its own
  `crossLineSameName` section (by design, not an error) and `duplicateTitles` now only covers collisions **inside**
  one line. Two honest notes: the two lines still share one vault root, so a bare `[[DeepSeek]]` in Obsidian is
  genuinely ambiguous until the roots are split - that ambiguity is now *reported* rather than avoided by not
  creating the page (the official rule is "a bare link with duplicates resolves deterministically but not
  necessarily to the one you meant"; `[[Chat/Concepts/DeepSeek]]` is unambiguous) - and 36 such pairs already
  existed in this vault, so the invariant this replaced was never true of the data. Verified on the real vault:
  36 shared names, and `wechat.get_concept` now names both lines for each of them while 1,491 chat-only names get no
  extra note; the 2D viewer is exercised for real in jsdom, the 3D one only syntax-checked (it needs WebGL).
- **`messages` now says when an ID is one nobody knows, instead of looking like "no messages".** An input shaped like
  an id (`wxid_…`, `…@chatroom`, `…@openim`) is passed straight through, so a typo produced exactly the same output as
  a real conversation that happens to be empty: `未找到消息` and exit code 0. It still exits 0 - "no messages" is not
  an error and scripts depend on that - but when the id appears in neither the session list nor the contacts, the
  output adds a line naming the id and pointing at `sessions` / `contacts`, and `--json` carries an optional `note`
  field beside the unchanged `success: true`. Verified with the real command:
  `messages wxid_zzz_not_a_real_id --json` → `{"success":true,…,"note":"这个 ID 既不在会话里、也不在联系人里：…"}`.
- **The OC Bot channel can save inbound media to disk, and it stays off until you say otherwise.** Inbound images,
  voice notes, files and videos used to arrive as an empty `filePath` and nothing else, so the assistant was told
  "[image]" and no more. `weflow-cli config set wechatMediaDownload true` makes the channel download each item from
  the CDN and decrypt it locally with the scheme the local image files already use, writing it under
  `output/wechat-media/` (the directory can be moved with `WEFLOW_WECHAT_MEDIA_DIR`). It is **off by default** because
  turning it on is a network access the user should choose. Three things are deliberately decided locally: the file
  name (a name sent by the server is reduced to a sanitised basename, so `../` cannot escape the directory), a 25 MB
  per-item cap, and the failure behaviour - a download that fails, comes back empty or exceeds the cap writes
  **nothing**, leaving `filePath` empty plus one log line naming the reason, rather than a 0-byte file that the rest of
  the pipeline would treat as a picture. **Observed on a real inbound message** (2026-10-10): after a fresh `login-wechat`, a
  text message was answered, then a real image came through as 27,637 bytes with PNG magic - and PIL opened it at
  798x513 RGB, so the bytes are a real picture and not just ciphertext that happened to land on disk. **Nothing reads the saved
  path yet either**: the file is on disk and `components[].filePath` points at it, but the assistant still receives
  only the text and the kind, so it cannot act on the picture. Handing images to a model is a separate egress
  decision, not a side effect of this switch. **And the switch downloads from any sender**: it runs while the polled
  message is parsed, before the assistant decides whether to answer, so the allowlist gates replies rather than
  downloads - turn it on only if that is what you want.

- **Two scripts crashed when their output was redirected or piped, and the crash was invisible from inside this
  repository.** `scripts/quality_eval.py` prints `⚠️` and `scripts/wechat_emoticon.py` prints `✓`; with stdout at the
  locale encoding - which is what a by-hand `python scripts/x.py > out.txt` gets on a Chinese Windows console - the
  first character GBK cannot encode raises `UnicodeEncodeError` and the run dies with exit code 1. Nothing here saw it
  because this environment and the bridge both export `PYTHONIOENCODING=utf-8`; the reproducer only appears under
  `python -E` (measured: `sys.stdout.encoding` becomes `gbk`, locale cp936). Both scripts now call
  `sys.stdout.reconfigure(encoding='utf-8', errors='replace')`, like the 39 others already did, so their output no
  longer depends on the caller's environment. `test/script_stdout_encoding_test.py` guards the rule statically (AST,
  not a subprocess run - a spawn-based test is a false negative on this machine) and carries its own controls
  (`DECISIONS.md` D-090).



- **`contact-schema` can now read contacts as well as rooms - `--contacts` - and the flags it declares are now guarded.**
  The command has always decoded only *verified* fields; three more were verified in the schema work, so they now have an
  outlet instead of living only in the notes: `region` (country/region code, ISO 3166-1 alpha-2), `bizType` (equal to the
  row's `biz_info.type`) and `updatedAt` (the row's last-updated epoch seconds, with `0` treated as "unset" rather than
  1970). Two things are deliberately **not** printed: `#4`/`#9` are a digest of the account's own profile text - content,
  not a field name - so they appear only as a length inside `unrecognized` (a test asserts the text itself never reaches
  the output), and the 44-row OpenIM shape is reported as `kind: 'openim'` without decoding its fields (the
  discriminator is "every field number is <= 9", not "it has `#1`" - one row of that family has no `#1`, and a
  full-population check caught it being classified as a contact). Separately, an
  audit found a real hole next to it: the TS layer declares flags and forwards them **by hand**, and nothing tested that
  step - a dropped `--contacts` would be accepted by the CLI and silently read *rooms* instead. `test/contact-schema-cli.test.ts`
  now asserts that every declared option is forwarded inside the action (verified by mutation: replacing the forwarding
  with `[]` turns it red) and that `--contacts` is a flag the CLI actually accepts. `npm test`: 858 -> 860
  (`DECISIONS.md` D-088).



- **A pairwise sweep inside the blob: three real results and three trivial ways to fake one.** Asking "does field A's value
  determine field B's" across the 940-row main proto gave 398 "determinations" before filtering and 16 after - the
  difference being three degenerate shapes that all make the relation vacuous: A constant, **B constant** (the first
  pass was full of `has15`/`v16`/`v23`, which are always the same), or **A nearly unique** (`#41` has 565 distinct
  values, so it "determines" everything). The surviving results: on biz rows (`#13` present, 687 of them) `#2`, `#12`,
  `#17`, `#22`, `#24` are always 0 and `#25` is always absent - these small flags only ever appear on non-biz rows;
  `#10 = 0 iff #11 = 0` is confirmed a second time by an independent method; and `#2` correlates strongly with that
  URL (123 of the 144 rows with `#2` in {1,2} carry it, versus 18 of 109 rows with `#2 = 0`) without being equivalent.
  The non-biz 253 rows also divide cleanly: **78 are `@chatroom` group rows** (`#2 = 0`), the other 175 are individuals
  (`DECISIONS.md` D-087, `docs/CONTACT_DB_SCHEMA.md` §7).



- **`#27`'s second field is a URL, and the notes stop there on purpose.** It is present in 141 of 940 rows, always
  `http://`, 107-110 bytes long, and drawn from only **3 hosts** - none of which appears in any column of
  `contact`, `biz_info` or `chat_room_info_detail` (against 3,914 non-empty `big_head_url` and 691 `brand_icon_url`
  rows, zero overlap), so it is not any CDN this machine knows. The rows are all outside `biz_info`. The meaning stays
  UNKNOWN and digging further is deliberately declined: it would mean reading URL path content to unlock nothing else.
  A reading error of mine is corrected alongside - "14 variants" was the number of *lengths*, not of values; the
  min/max/count column was always a length column (`DECISIONS.md` D-086, `docs/CONTACT_DB_SCHEMA.md` §7).



- **"It parses" is not "it is a message" - and two earlier notes are corrected by that.** Walking every
  length-delimited field one level deeper shows that *text* fields parse too (`#4`, `#5`, `#9` "walk" in 294, 252 and
  393 of 940 rows because random bytes form legal tags), so the test is not parseability but **whether the shape
  repeats across the whole set**: `#14` is identical in **830/830** rows (`{#1: 0/1, #2: 13 bytes}`) and `#27` in
  **937/937** (`{#1, #2: an 84-141 byte text, #3, #4, #5: a mask}`), while `#6` (555/940) and `#7` (473/940) fall
  short - so the standing line "`#6`/`#7` walk as nested messages" does not hold. Also mapped: `#33`/`#36`/`#15`/`#20`/
  `#21`/`#28` (and most `#26`) are **empty shells** whose presence is the information, which is consistent with the
  group of fields that always co-occur (`DECISIONS.md` D-085, `docs/CONTACT_DB_SCHEMA.md` §7).



- **A third field is pinned down: `#41` is the row's last-updated time; `#43` turns out not to be an id.** `#41` holds
  epoch seconds in 691 rows (127 of them an explicit 0), correlates with `contact.id` at **Spearman 0.945** with no
  duplicate values among the 564 non-zero rows, and - decisively - **40 rows carry ids below 1500 together with 2025/2026
  timestamps**, which no "creation time" could produce. So it reads as "this row was updated", with most rows never
  updated (which is why the correlation is high but not 1). That is a local inference, not a vendor name: none of the
  22 columns can hold a time. `#43`'s old description ("a 22-byte id-like value") is wrong - decoding its interior
  gives a small structure with only **10 variants**, the largest covering 448 of 628 rows, so it looks like a set of
  capability/scope codes rather than an opaque id. Two negatives ship with them: none of the twelve small varint
  fields is determined by the row-level attributes tried (account class, `local_type`, `flag`, `verify_flag`,
  `is_in_chat_room`, `chat_room_type`, `chat_room_notify`, presence of `encrypt_username`), and my own first pass at
  that scan was flawed because it included a *constant* attribute as a candidate discriminator - which "determines"
  every field and says nothing (`DECISIONS.md` D-084, `docs/CONTACT_DB_SCHEMA.md` §7).



- **Two more entries in the value-domain table, one positive and one negative.** Verified: `#10 = 0` and `#11 = 0` are
  *the same 129 rows* (811 / 129 with no off-diagonal), so they share one "unset" state and must not be read as two
  independent flags. Refuted: `#19`'s 0-10 count-like values are not "the number of repeats of some sub-field" - the
  best of the ten candidate sub-fields matches only 104 of 940 rows, which rules out a whole class of explanations
  without yet naming the field (`DECISIONS.md` D-083, `docs/CONTACT_DB_SCHEMA.md` §7).



- **A second field is named, and every varint field's value domain is now measured.** `#13` equals that row's
  `biz_info.type` - **687 of 687 rows, no counterexample**, across all five values - which also explains the standing
  fact that `#13` appears exactly when `verify_flag != 0` (i.e. when the username is in `biz_info`): the blob simply
  carries a copy of the account's service type, and non-biz rows have no value to write. The same pass filled a real
  gap: the notes had "value range unmeasured" next to most varint fields, and measuring them turned up `#10`/`#38` as
  `0` / `-1` sentinels (`4294967295` is -1 unsigned), `#8` with 23 values shaped like a bitmask, `#12`/`#17`/`#18`/
  `#22`/`#24` as flags and tiny enums, `#16`/`#23` always 0, `#37` using only bits 8 and 11, and **`#19` as an 0-10
  value that looks like a count** (menu-button count already excluded) - a new, clearly-shaped open item. The lesson is
  recorded with it: "does the field have a value" and "what values does it take" are different questions, and only the
  second one names fields (`DECISIONS.md` D-082, `docs/CONTACT_DB_SCHEMA.md` §7).



- **The first field of the 37 gets a name: `#5` is a country/region code.** It holds exactly two uppercase ASCII
  letters in 717 rows (223 more carry an explicit empty string - a pattern this proto uses a lot) with 25 distinct
  values, and all **25 fall inside the 249 ISO 3166-1 alpha-2 codes** - if the letters were arbitrary the chance of
  all 25 landing there is about **1.4e-11**. Two independent confirmations came with it: the **mode is `CN`, covering
  94.0%** of rows, which follows from "most accounts on this machine are Chinese" without using the code table at all;
  and only **15 of 25** match ISO 639-1 language codes (which are lowercase) - so it is a *region*, not a *language*.
  That second check is the point of the method: the code table is hardcoded by me, so a "25/25 hits" result would
  otherwise confuse an error in my own oracle with a fact (`DECISIONS.md` D-081). The field number is also a trap worth
  naming explicitly: `#5` in `chat_room`'s blob is the member-status-bit-11 projection (D-070), while `#5` in
  `contact`'s blob is this region code - say which table you mean. Nothing in the code needs to change: no code reads
  `contact.extra_buffer`'s fields today.



- **Two of the unnamed fields finally have content: they are the account's own profile text, aggregated.** Flattening
  `biz_info`'s `external_info` and `brand_info` into 16,294 distinct leaves and asking whether a blob field *contains
  the leaf from its own row* gives **336 same-row hits against 7 next-row hits** - so the containment is real, not
  coincidence. The split is clean: `#9` carries the subject name and certification description
  (`RegisterSource.RegisterBody` 147, `VerifySource.Description` 67) while `#4` carries **menu button names**
  (`MMBizMenu.button_list[].name` 31 plus 21 sub-button names), and both also carry trademark and verifier names. So
  `#4`/`#9` read as "a digest of this account's own profile strings" - not a name, and containment is not equality.
  The control is the point: the same query run against the *next row's* leaves is what separates signal from noise, and
  it is what killed `#5`'s 22 apparent matches (a two-byte value is "contained" in almost anything; only leaves of 8+
  bytes survive). Hit rates here now come with the counter-rate that could have produced them
  (`DECISIONS.md` D-080, `docs/CONTACT_DB_SCHEMA.md` §7).



- **The per-room counter has no second copy anywhere locally, which closes its file from three directions.** A sweep of
  all 24 databases (207,156 rows) for the counter's value or its offset found **0 meaningful hits** - but only after the
  criterion was tightened to "same object": a column counts only if the row it sits in *names that room* (in a
  `username`/`room_id`/`chat_name` key column). The loose version of the same search returned **279 hits, every one a
  small-integer collision** (0, 1, 2 and 10 are everywhere, and the rooms sitting at their base keep contributing 0 as a
  candidate) - so the mirror of D-076's rule applies: before reporting a *hit*, ask how likely a collision is. The
  negative ships with the three things this project now requires of any "0 hits" claim: a positive control (rooms at
  base did match zero columns, and `session.last_msg_type = 10000` matched an integer column, so the matcher works),
  what was skipped (735 `Msg_*` tables, plus tables keyed by a hash rather than a username), and the scope (24
  databases, 207k rows). With the earlier two results - it is not a server sequence, and it is not a member-change
  event count - the counter is now refuted from three independent directions, leaving only an off-machine reference
  (another machine, another version, or an older copy of the database) as a route to what one step means
  (`DECISIONS.md` D-079, `docs/CONTACT_DB_SCHEMA.md` §6.1 ⑩).



- **The per-room counter's "one step" is not a member-change event - and the note saying it "needs a second
  timepoint" was framed too narrowly.** The room message table carries its own timestamped event log (member-change
  notifications, base `local_type == 10000`, 1,764 of them locally), so the question could be tested without a second
  snapshot. It fails on all three candidate readings (n = 71): the counter's offset above its base correlates with
  member-change event count 0.168, joins 0.143 and net change 0.144, while the existing member-count correlation is
  0.911. The refutation is not an artifact of the retained window: five rooms created after 2026-08 have their whole
  history in-window and still exceed every possible join count - for `chat_room.id = 3906` (36 members, whole life
  2026-08-31 to 2026-09-28) the offset is **104** against **48** messages of that type in total (9 classified as
  member changes). Two smaller facts came with it: proactive-leave notifications are **0 of 1,622** (WeChat does not
  send them to ordinary members), so the "net change" reading was never measurable from the data side - check that
  both halves of a two-sided test exist before weighting them equally - and the rooms sitting exactly at their base
  are the same **7** under two independent measurements, one of which contains a disband event yet still reads 0
  (`DECISIONS.md` D-078, `docs/CONTACT_DB_SCHEMA.md` §6.1 ⑨).



- **The "read the client binary for field names" route is closed, and the reason it looked closed once before was a
  false negative.** The `ContactExtData` field names are not recoverable from this machine's binaries, and now the
  negative is structural rather than "not found": the four `micromsg.*` type-name strings have **zero** 4-byte
  references anywhere in the file (only `ChatroomDetailInfoExtData` has two), the pointers next to a type name lead to
  either a 96-byte cipher block or to code, and a whole-file sweep of 43,411 name slots found **no four-member group
  and no ~37-name group**. One hard detail: names that sit next to each other are not one message's field table -
  `AnnouncementEditor` and `ChatRoomStatus` are adjacent to three referenced names yet are referenced **zero** times.
  The addressing lesson is the reusable part: this `Weixin.dll` is **64-bit** (imagebase `0x180000000`) with
  `VA != PRAW` for every section, and the descriptor tables store **file offsets** - searching for a true RVA or VA
  returns **0 for every name**, which is exactly how the earlier "these names are never referenced" note was born.
  So: before writing down any "0 hits / never referenced" result, check which address form you searched, and run a
  positive control (here, `InfoVersion`'s 4 hits). Two smaller results: the client's snake_case name arrays *do*
  preserve SQL column order (`chat_room_info_detail` 8/8, `contact` 18/18) but `biz_info`'s does not, so array
  position must not be used to infer proto field numbers. Three speculative field names ship as **speculation only**,
  each with its own falsification test (`DECISIONS.md` D-077, `docs/CONTACT_DB_SCHEMA.md` §3.3/§7).



- **`contact.verify_flag` is decoded - and it never was about friend requests.** It is a bitmask with 9 observed
  values (three single-row values were missing from the earlier list). Bit by bit: **`bit3` (value 8) is true iff the
  row's `username` is in `biz_info`** - 687/687, both directions, no off-diagonal - and every non-zero value carries
  it, so "8" *is* "non-zero". `bit4` (16) holds iff `VerifySource` is present (265/265, 2 exceptions the other way),
  `bit8` (256) iff `PersonVerifyInfo.VerifyDesc` is present (12/12), `bit9` (512) implies `PersonVerifyInfo` (65/65),
  and `bit4 ⊥ bit9` - institutional and personal verification are mutually exclusive. Three conditions turn out to be
  three faces of the same 687 rows: `extra_buffer` carries `#13` iff `verify_flag != 0` iff the username is in
  `biz_info` (and none of those rows is outside the large proto). That is also *why* the older note "`verify_flag != 0`
  implies not in any group" held - they are all biz/system accounts. Read as friendship state, the flag is refuted by
  counting: `!= 0` with no `biz_info` row = 0, with a remark = 0, as a group member = 0, and only 5 of 2946 `wxid_`
  contacts are non-zero.

- **Two notes corrected: `chat_room_info_detail`'s `#1` is a real nested message, and the three `openim_*` blobs are
  not one shape.** The `#1` body (empty in 72 of 77 rows, non-empty in 5) walks cleanly as `DetailList -> Entry`
  (`Entry` has field numbers 1-7 in all 8 entries, with `#2` a member `username` - 8/8 present in `contact`, 7 of them
  exactly the room's `owner` - and `#5` valid UTF-8 free text), so "a chunk of binary" was wrong. Of the three
  `openim_*` tables, the first two carry "`#1` plus {key, value} pairs", `openim_acct_type`'s blob `#1` is
  byte-identical to that row's `acc_type_id`, and **`openim_wording.ext_buffer` is zero-length in all 21 rows** - the
  old line had merged all three into "3-4 fields with nesting". A related field got a *partial* name and is recorded
  as partial: `#9` is byte-identical to the row's registered entity name (`RegisterSource.RegisterBody`) in 213 of 567
  rows and merely *contains* it in another 21 (41% together) - but 333 rows have nothing to do with it, so it is not
  "the subject-name column" and must not be used as one (`DECISIONS.md` D-076, `docs/CONTACT_DB_SCHEMA.md` §3/§6/§7).
  The rule that came out of that: when a hit rate is reported, ask what the *misses* are - only an asymmetry against
  a field that never matches can support a name.



- **`contact.extra_buffer` turns out to hold two message types in one column, and the OpenIM half is pinned by
  cross-table foreign keys.** The 44 rows that were described as "a different proto" are **OpenIM-only**: field
  `#1` byte-exactly equals `openim_appid.app_id` and `#2` equals `openim_wording.wording_id` (43/44 each), and the
  nested `#4.#2` is JSON whose key is always `custom_info` (43/43). The carriers are 42/44 `@openim` usernames with
  `local_type` in {5,6} - and every `local_type` 5/6 row in the database is in that family (both directions), so the
  column's type follows `local_type`. Two counts are corrected with it: the "46 small rows" is **44** by field number
  (the other two carry field numbers `#10`/`#40` and belong to the large proto), and `stranger.extra_buffer` was
  labelled `OpenIMContactExtData` in the type table - that is almost certainly wrong (its skeleton matches
  `contact`'s main body, i.e. `ContactExtData`); the real OpenIM blob is the 44 rows. Two more exact relations came
  out of the same pass: **`#13` is present iff `verify_flag != 0`** (687 / 253, no off-diagonal), and `#33` non-empty,
  `#36` present and `#27`'s subfield 3 are the same 824 rows. Also worth keeping methodologically: those `#1`/`#2`
  names came from **cross-table byte-exact hits**, not from reading the client binary - a route the "field names are
  unobtainable" note had not counted (`docs/CONTACT_DB_SCHEMA.md` §3/§3.1/§7, `DECISIONS.md` D-075).

- **Member `status` bits got an external signal (does this member ever speak in this room?) and almost nothing
  survived.** The one solid member-level footprint is **bit13**: carriers are systematically quieter *within the same
  room* (P(sent) 0.087 vs 0.208, within-room MH OR 0.40, 19/20 rooms same direction) - so the earlier "no clean
  member-level discriminator" line is withdrawn for that bit. The rest went the other way: **bit4 ↔ has a group
  nickname** shrinks from raw OR 6.19 to **MH 2.05** once the room is controlled (~2/3 of it was "rooms with a
  nickname culture"), and **bit3 is just as strong within-room**, so it is not bit4-specific; "bit4 carriers are
  older members" does not hold within-room (0.353 vs a 0.333 baseline, p=0.42); "bit3 carriers talk more" is a room
  effect (within-room signs 15/13/11, mean difference -0.002); and G's apparent activity comes from **one room**
  (8 of the 10 talking G carriers are in the same room, while the other six G rooms have zero). Two traps are
  recorded too: the two "join-order" proxies (`chatroom_member.rowid` percentile and blob position percentile) are
  the **same ordering in 76/77 rooms** (not two independent signals), and small samples lie about value ranges -
  `#41`, seen as "2021-2024" from a partial sample, is really **2019-2026 with 70% in 2026** (plus 127 rows
  explicitly written as 0), i.e. more like a "last updated" stamp (`DECISIONS.md` D-075,
  `docs/CONTACT_DB_SCHEMA.md` §6/§7).



- **The member `status` field is a set of small fields rather than a pile of flags, and `contact.extra_buffer`'s main
  body is a 37-field proto - two earlier notes corrected.** (a) The 27 observed member `status` values decompose into
  non-overlapping bit ranges (`bit0 | A<<3 | bit11 | bit13 | G<<20`). `A` (bits 3-4) is a **2-bit field**, not two
  flags (bit3&bit4 co-occur 46 times against an expected 19.7), and its strongest - not definitional - correlate is
  having a group nickname (monotone 0.26→0.78 across A=0→3, but 31% of carriers have none). `G` (bits 20-22) is a
  **3-bit group with a forced bit**: only the values 2/3/6/7 occur, so `G != 0` always sets bit 21 (bits 20&22
  co-occur 18 times against an expected 0.12). Two hard exclusions were re-verified bit by bit (0/4151 each):
  `bit4 ⊥ bit13` (these two point in *opposite* directions, so they are not one enum) and
  `bit11 ⊥ {13,20,21,22}`. The notes also carried a wrong value set for bits 20-22 (`1/3/5/7` - those two values
  cannot occur here). (b) The notes described `contact.extra_buffer` as a "`#3` varint, about 2 bytes"; that is the
  shape of **46 rows only**. The **main body - 940 rows - is a 37-field proto (`#2`...`#38`), median ~115 bytes**.
  The two older counts now reconcile exactly: **984 rows carry a top-level `#3`**, of which 942 are varints (940 large
  + 2 small), 42 are length-delimited and 2 are absent - so the old "942 / 44" *was* the "is `#3` a varint"
  criterion, two rows off the shape split (940 / 46). (c) The real gain: that 940-row body matches
  `stranger.extra_buffer` (1 row locally) **field number by field number and wire type by wire type** - the same
  message type - so the shape catalogue in §7 can now draw value ranges from 940 rows instead of one. `#41` turns out
  to be an **epoch-seconds** value (691 rows, 2021-2024) with no column among the 22 that could hold it. (d) A
  value-alignment pass over all 986 rows (raw / utf8 / md5 / sha1 / b64 / utf-16le against every column) returned
  **2 sparse hits** (`nick_name` == `#4` 8/716, == `#9` 12/953) and **no** hash / URL / wxid-level hit, so the blob's
  field names still ship as raw numbers (`DECISIONS.md` D-074, `docs/CONTACT_DB_SCHEMA.md` §3/§6/§7). One earlier
  figure also had its origin pinned: the "33 accounts with message tables but no `biz_info` row" is a real 33, but
  it comes from the **official-account database's own `Name2Id`** and **none of the 33 has a message table at all** -
  "message table" was the wrong condition, not the number.



- **`biz_info` - the official-account table in `contact.db` - has been mapped, and it holds fields the daily
  pipeline never had.** The repo has never read this table (a grep finds only the schema notes mentioning it), yet
  its `external_info` JSON carries `RegisterSource.RegisterBody` (**the account's legal/subject name, 93.1% of
  rows**), `VerifySource.Description` / `VerifyBizType` (**verification type**), `ServiceType`, `brand_icon_url`
  (an **avatar direct link**, 691 rows) and `PersonVerifyInfo.VerifyDescribe`. Today's daily report takes account
  names from `contact.remark` / `nick_name`, never uses avatars, and `contact.description` is empty for all 673
  `gh_` rows - so there is currently **no** source for a subject name or a description. Two boundaries are
  recorded with it: the `sync_version` column is declared TEXT but is really a binary blob (`SELECT *` dies on
  UTF-8 decoding - use `text_factory=bytes`), and `PersonVerifyInfo` carries a **verified person's real name**
  plus `ServicePhone` and lat/long, so read the fields you need rather than the whole JSON
  (`docs/CONTACT_DB_SCHEMA.md` §1.1). The same pass decoded two more flag meanings and corrected one earlier
  conclusion: `chat_room_status_` bit 19 means "initialised and not bridged to WeCom/openim" (77/77), bits 2 and
  31 always appear together, and `contact.extra_buffer` does yield two bit-level rules once you test **bit by
  bit** instead of by whole value (`bit1` implies `local_type = 1` and not a group member, 423/423) - which is
  what retired the earlier "the value cannot be judged" line, itself a by-whole-value artefact
  (`DECISIONS.md` D-073).

- **The `#3`/`#4` pair inside `chat_room.ext_buffer` is pinned down to "a local per-room counter", and two name
  candidates are withdrawn.** Three agents worked it from different sides; the results overlap, which is what makes
  them usable. (a) It is **not** a server sequence: 42/42 rooms of the `10000+x` family hold a value below their own
  room's smallest non-zero `server_seq` (median gap 872 million), the entire 84,279-row message set has **zero** rows
  with `server_seq` in `[1e4, 8e8)`, and rooms created in 2024-2026 still sit at `10000+x` while this account's
  server sequence had already reached 841 million back in 2021-11. (b) It is **not** a unique id: seven rooms share
  the value `10000` exactly, which a server-allocated identifier would not do. What survives is "a counter the
  client seeds itself - `10000`, or a ~7e8 block for the older batch, or ~1-2k for the WeCom-bridged rooms - and
  bumps on local events", with member-list changes dominating it (the detail blob's own pair correlates 0.889 with
  member churn and collapses to ~0 against announcements once member count is controlled). Two candidate *names*
  are dropped: `chatroom_seq` (an account-level cursor in the InitContact log, with no room id anywhere near it) and
  `InfoVersion` (the plaintext field-name group that contains it carries **no field numbers**, so its order cannot
  be mapped onto field numbers - reading it as 1..5 would put `AnnouncementPublishTime` at `#4` while the database
  stores it at `#6`). The blobs' `#3`/`#4` therefore still ship as raw field numbers
  (`docs/CONTACT_DB_SCHEMA.md` §3.3/§6.1, `DECISIONS.md` D-071). Two more bites followed the same day, both
  narrowing what the number can be: it is **not** "how many distinct people were ever in this room" (the local
  `name2id` mapping is gap-free - rowids 1..4025 with a count of 4025 - and `chatroom_member.member_id` is that
  same rowid, so only 4025 distinct people exist on this machine, while one room's offset is 15304), and rooms
  whose counter still sits exactly at its base turn out to be **rooms whose member table was written once and
  never touched** (a single contiguous `chatroom_member` rowid run whose length equals the member count, no
  member-change system message, no announcement). So the pair reads as "a per-room counter of member-table
  history" - and the remaining question (does one step mean one member added/removed, or one member-table
  update?) needs a second snapshot of the same room, which a machine-wide sweep showed does not exist locally
  (`DECISIONS.md` D-072 records the full searched range, so nobody re-searches it).

- **`contact-schema`'s `#5` output carried a wrong label; the label is now the measured fact.** The blobs'
  top-level `#5` used to be described as "a run of extra participant ids that no table carries". Probing all 77
  rooms shows the id set equals the members whose `status` has bit 11 (2048) set - exactly, room by room
  (77/77), and the 28 entries spread over 15 rooms match 28 members carrying that bit, no more and no fewer. So
  `#5` holds **no information the member list does not already have**, and `extraIds` was simply the wrong name
  for it: the JSON key is now `statusBit11Ids` and the human line reads `#5 (status bit 11 members)`. **That
  key rename is user-visible** - if you were keying off `extraIds`, read `#5` raw instead. Two more bit meanings
  are written down while we were there (both 77/77): `chat_room_info_detail.chat_room_status_` bit 17 marks a
  room bridged to WeCom/openim, and `524288` (bit 19) is only the **mode**, not a constant - the notes used to
  say all 77 rows carried it. The paired-field story narrowed as well: `#3 != #4` is a property of the *detail*
  blob (5 rooms - exactly the rooms whose member list runs one entry ahead of `chatroom_member`), while
  `chat_room`'s own pair stays equal even in those rooms, so "the difference is a pending-change flag" is not
  something the data supports for the room blob itself. `#3`/`#4` still get no name; the one candidate
  (`chatroom_seq` in the client's obfuscated string pool) was chased down and is an account-level cursor in the
  InitContact log with no room id anywhere near it (`docs/CONTACT_DB_SCHEMA.md` §3.2/§6, `DECISIONS.md` D-070).

- **Running the pointer across the floating ball makes it squirm as if tickled.** Four generated poses (eyes
  squeezed shut, paws up, open laugh) cycle every 110 ms while the pointer moves over it, and settle back after
  260 ms without movement. It **no longer tilts** - see the next entry; the 4-degree rotation computed from the
  pointer's speed and direction was removed on 2026-10-02. Why it was computed rather than drawn is still worth
  recording: a fixed frame set cannot express "the harder you tickle, the more it wriggles". That rotation was
  about the ball's
  **centre**, which is what keeps it safe under the circular clip: rotating about the centre preserves every
  pixel's distance from it, so the ears cannot be turned out of the circle - translating them would. The four
  poses are normalized at **scale 1.0** (a tickle must not change the ball's size, unlike the lift sequence),
  which is also why they live in their own table (`TICKLE` in `scripts/panel_frames.py`) instead of joining the
  ordered lift sequence. Skipped under `prefers-reduced-motion`, skipped while the ball is peek-hidden (that
  artwork's straight cut edge would open into a seam when rotated), and a press settles it so the lift owns the
  ball.

- **The tickle no longer tilts the ball - rotation belongs to the lift alone.** It used to add up to 4 degrees of
  rotation on top of the four poses, and both features wanted the same channel (a `rotate` on `#ball`), so running
  the pointer across the ball looked like a small version of the take-off. The user asked exactly that - "why does
  it sway when I move the mouse across it, instead of only swaying in the lift state" - and it is also why the code
  had to keep the two mutually exclusive in JS (`canTickle()` excludes `ball-lift`, and a press settles the tickle
  first). `--tickle-deg` is no longer written and its CSS rule is gone, so the tickle is now only the pose frames.
  Two guards keep it from creeping back: `test/panel-tickle.test.ts` asserts the tickle writes **no** angle at all,
  and `test/panel-lift-frames.test.ts` asserts that no `body.ball-tickle #ball` rule carries a `transform`.

- **`weflow-cli wiki graph` exports the concept graph as a self-contained 3D page.** `output/knowledge-graph-3d.html`
  (9.05 MB for this machine's 49,956 concepts / 145,794 links) opens by double-click with no server: the libraries,
  the graph and the layout coordinates are all inlined, because a `file://` page cannot `fetch` its data and a CDN
  reference would make a local-first feature depend on the network. The generator used to live in a gitignored
  `output/_3d/`, so on any other machine it simply did not exist - and its Node layout helper carried **this
  machine's absolute path** in the source. Both now live in the repository (`scripts/graph_3d.py`, and the helper
  beside the libraries it loads under `resources/js/graph3d/`, with versions and licences in `NOTICE.txt`). The
  layout is the slow part, so it is computed once and cached under `output/.graph3d-cache/`; `--dry-run` reports the
  counts and writes nothing. `test/graph-3d-cli.test.ts` pins the parts that break silently: the page must carry
  **no** external reference, the two library lists must agree, `--dry-run` must not write, and a hand-run without the
  CLI's `PYTHONIOENCODING` must still print readable UTF-8 (this machine's console is GBK, and that trap has bitten
  the repository before).

- **`chat-notes --transcribe-voice` was documented but unreachable.** The Python script has supported it since the
  local-whisper path landed, and `docs/PROJECT_STATE.md` told readers to add the flag to fill missing transcripts -
  but the CLI command forwarded only `--days`, `--limit`, `--yes`, `--json` and `--dry-run`, so the flag came back as
  an unknown option. It is now declared and forwarded; combined with `--dry-run` it fills the local cache and prints
  the counts **without calling any model** (zero cost, zero egress). Run on this machine it took the 30-day window to
  **130 voice messages with transcripts, 0 without**. `test/chat-notes-cli.test.ts` pins both halves (declared *and*
  forwarded) - either one alone leaves the switch dead, which is exactly the state it was in.

- **The 3D graph page can be filtered down to a size you can actually read.** On this machine the concept graph is
  49,956 nodes / 145,794 links / 9.05 MB, and at that size a force layout in a browser is a smear - the measured
  answer is that only **3,825** of those concepts have ten or more links, so `--min-degree 10` produces a 1.09 MB
  page that shows the structure. Degree is taken from the **whole** graph rather than recomputed inside the subset,
  otherwise the same threshold would mean something different on every page, and links pointing at removed nodes are
  dropped with them: keeping them makes the layout fail with "node not found" at build time, which is where the test
  catches it. `--line wiki|chat` draws one corpus at a time (48,430 article concepts against 1,527 chat ones - the
  vocabularies differ enough that merging them hides the structure of both). A filtered graph is a *different* graph,
  so the layout cache is now keyed by a hash of the data (`graph-<hash>.json`) instead of one fixed name: before this,
  building the small page evicted the 50k-node coordinates and switching back cost a 55-second relayout. Three
  mutations confirm the guards bite - keeping dangling links, skipping the node filter, and ignoring `--line` each
  turn the suite red.

- **`wiki graph --flat` draws the same graph as a 2D canvas page.** The 2D layout is a *separate* build-time solve,
  not a flattening of the 3D coordinates: the z axis carries structure, so dropping it stacks clusters that have
  nothing to do with each other on top of one another. 2D is also far cheaper - 3,825 nodes took **2.4 s** for 250
  ticks where the 3D solve at 25k took 55 s - so the page is **0.71 MB** against the 3D page's 1.34 MB, and it needs
  **no libraries at all**: the layout is precomputed, the renderer is plain canvas, and unlike the 3D page there is
  not even three.js to inline (a test asserts the page contains no `Three.js Authors` and no external reference).
  Interaction is the Obsidian-like set - drag to pan, wheel to zoom, hover for a name, click a concept to dim
  everything except it and its neighbours, and a search box to jump - with labels only for the highest-degree nodes,
  because 5,000 names on screen is a smear rather than a graph. `--min-degree` / `--line` apply unchanged, and 2D and
  3D coordinates are cached separately (the digest includes the dimension), so switching between the four
  combinations never recomputes anything. `test/graph-2d-cli.test.ts` includes a **render smoke test**: it feeds the
  built data to the viewer over a fake canvas context and counts the `arc` / `lineTo` / `fillText` calls, because a
  JS error in a viewer yields a blank page with **no failing assertion anywhere** - and the page cannot be eyeballed
  from here. **The page was then reported as too slow, and the numbers say where it went** - measured in a real
  headless Edge over CDP (Node's built-in WebSocket speaks the protocol, so no puppeteer was needed): one `draw()`
  cost **12.78 ms** at 49,956 nodes, and a micro-benchmark split it up - 50,000 `arc` calls 9.0 ms, 50,000 `rect`
  calls 3.4 ms, 145,000 line segments 4.1 ms, 80 labels 1.3 ms. Two fixes followed. **Sub-2px dots are now drawn as
  squares** (identical at that size, 2.6x cheaper), and **every interaction redraw is coalesced into one per frame**
  - the handlers used to call `draw()` on every `pointermove`, so a drag issued hundreds of full redraws and the
  canvas never caught up; that was the actual "lag". After: **7.6 ms** per frame (132 fps) and a 200-event drag
  storm went from ~2.6 s (computed from the measured 12.78 ms per draw) to **6.9 ms**. The same measurement pass also
  showed why the labels were unreadable - the top-degree concepts are all hubs sitting in the middle, so all eighty
  names landed on top of each other; labels are now capped and greedily de-overlapped. **The 2D layout needed its own
  force parameters**: the same numbers in one dimension fewer pack 50,000 nodes into a featureless disc (the first
  screenshot was exactly that), so 2D now uses stronger repulsion and longer links. That change exposed a second bug:
  the layout cache key hashed only the *data*, so changing the forces silently kept serving the old coordinates -
  the key now covers data, dimensions, tick count **and** the force parameters (a Python test pins each of those four,
  since the symptom is a silently stale result). And that smoke test did not catch the first version's real defect: the graph drew into the top-left
  300x150 corner. `canvas` is a *replaced element*, so `position:fixed; inset:0` does not stretch it - right/bottom
  are ignored and it keeps its intrinsic size, `clientWidth` came back as 300, and the whole view was therefore
  computed for a 300x150 viewport. The page CSS now sets width/height explicitly and `resize()` keeps the CSS box and
  the backing store in step; both halves are asserted, and reverting either one turns the suite red (verified). The
  3D page never had this problem because it draws into a `div` (which does stretch) and lets three.js size its own
  canvas - but nobody has watched *that* one either.

- **`weflow-cli contact-schema` decodes the verified half of `chat_room.ext_buffer`.** Those blobs had no
  documentation anywhere - not in this repository, not in the native DLL that reads them (`wcdb_api.dll` just
  hands the string across and never parses it). A read-only probe established the structure and wrote it up in
  `docs/CONTACT_DB_SCHEMA.md`: the top-level `#1` is a repeated member entry (`1=userName`, `2=displayName`,
  `3=status`, `4=inviter`), whose count matches `chatroom_member` row-for-row on 29 of 30 groups, and `#5` is a
  run of extra participant ids (`wxid_...`, `...@openim`) that no table carries. The command outputs exactly
  those two things and **nothing it cannot name**: the top-level `#3`/`#4` pair - which the published
  `roomdata.proto` does not describe at all - goes into `unrecognized` keyed by field number, because three
  separate falsifications (not a member id, not the room id, not any id in the message shards) left its meaning
  open. Two of that proto's claims are wrong for V4 and the notes say so: `roomCap = 5` is really a
  length-delimited string list, and `status` is not the documented 0-9 but a bitfield (0/1/9/17/25/2057/2073/
  8193/2097153/3145729/6291457/7340049 observed). A malformed blob raises and lands in `failures` rather than
  returning an empty member list, since "cannot parse" and "nobody is in this group" are opposite facts -
  and the test for that only became real after mutation testing showed the first version never reached the
  bounds check it was supposed to guard.

### Added

- **The ball now reacts twice more on its own: a hop when a reply lands, and a blink every 7-13 seconds.** The hop
  answers the half `busy` never did - a collapsed ball told you it was *thinking* but never that it was *done*. It
  has **no generated frames, deliberately**: asked for a crouch, the model reliably squashes the body (measured
  +9.2% / +8.0% on the outline metric, and milder wording did not help), and over three frames that meant the ball
  visibly fattening and thinning four times in 270 ms. A hop is a *motion* - the character does not change shape
  when it jumps - so it is a transform, with the rise **budgeted** rather than guessed: the art already uses 125.25
  of the circle's 128 radius, so the airborne step shrinks to 0.96 (content to 120.2) and only then rises 7 px
  (127.2 < 128). It plays only when the turn succeeded (a failure must not make the ball jump) and after the busy
  face is cleared. The blink adds two frames - and **those are composited, not used as generated**: the model
  repaints the whole face, and even a one-pixel difference is the entire ball flickering at 96 px, so the pipeline
  pastes back only the eye band (the iris layer's bounds plus a margin, which stops just above the mouth).
  Measured after compositing: **0 pixels differ outside that band**, asserted in `test/panel-lift-frames.test.ts`
  together with a reverse check that the band itself did change. Both are skipped under `prefers-reduced-motion`;
  the blink also waits until no other face is showing (the state faces have their eyes painted on), the ball is not
  being carried or tickled, and the page is visible.

- **The ball now swings while you carry it - and it swings from the moment you pick it up.** Holding it already
  played the "picked up" sequence, but the carry itself was stiff. The first version derived a static tilt from the
  drag speed and leaned **against** the direction of travel, the way something carried lags behind; the user asked
  for something more specific - it should start swinging **when picked up**, and the side it leans towards should be
  the side you are moving towards. So it is now a single sine (a 900 ms period) whose **amplitude and lean both
  come from one "energy" value** read off the drag speed: the swing runs from 6 degrees when it is hanging still
  (picking it up is enough to start it) up to 16, and the lean towards the direction of travel runs from 0 to 6 on
  top of that - a full-speed fling reaches about 22 degrees on the side you are moving towards and dips only to
  about -10 on the other. A
  click sways too, since a click *is* a pick-up - the 4-pixel threshold only decides whether the gesture counts as a
  drag, which is why the old "a click must not tilt" assertion is **removed rather than inverted**. Rotation about
  the ball's centre preserves every pixel's distance from it, so the amplitude is **a matter of taste, not of
  budget** (a translation would have had to fit inside the circle's remaining 2%). The energy decays after 1.2 s of
  stillness, **deliberately longer than the 900 ms period**: the 240 ms tried first expired before the second peak
  arrived, so a leftward drag merely damped the rightward swing (measured -12.6 degrees, indistinguishable from not
  dragging at all) instead of amplifying the leftward one - half of the request. The CSS transition was shortened
  from 90 ms to 45 ms for the same reason: at a 16 ms frame interval a 90 ms first-order lag eats about 15% of the
  amplitude and delays what you see by ~90 ms, and **no test can see that**, because the tests read the
  `--dangle-deg` property rather than the rendered transform. `test/panel-dangle.test.ts` now samples a **whole
  swing period** and asserts both extremes; an earlier version sampled only the first 300 ms, which mutation
  testing showed could not fail on the decay bug above, the negative peak it depends on never falling in that
  window.

- **...and the whole swing grows with the speed - scaling only the lean was not enough.** The speed term was inert
  from the start there: it saturated at **450 px/s, slower than any real drag**. Raising that to 1800 px/s fixed
  the lean, and the ball still looked the same at any speed, because the swing itself was a constant +/-12 degrees
  - the part you actually see was fixed, and the speed only moved a 10-degree lean on top of it. The user said so
  twice ("move it left quickly and it should sway further left... currently fixed"), and the second time named the
  gesture explicitly, which is what separated it from the tickle: the swing is the one that renders only while the
  ball is held (`body.ball-lift`), the tickle is the four poses you get by running the pointer across it (its 4-degree tilt was removed on
  2026-10-02, precisely because that distinction was too easy to miss), and
  the two cannot co-occur (`canTickle()` excludes `ball-lift`). Both quantities now come from the single energy
  value described above, and the curve is pinned on a **virtual clock** (see below): hanging still is 6.0 degrees,
  100 px/s 6.7, 400 px/s 8.9, 900 px/s 12.6, and 1800 px/s 19.3 for a single move - a continuous drag reaches
  about 22 - so a slow nudge and a fast flick differ by about 10 px of travel at the rim of the 96 px ball, and
  everything in between is monotone. `DANGLE_FULL_SPEED` is a taste value, not a measurement: lower it for a more
  sensitive ball, raise it for a stiffer one.
- **`test/panel-dangle.test.ts` runs on a virtual clock, because a real one could not control the thing it was
  testing.** The speed cases set the speed as *pixels moved / milliseconds waited*, and that only means something
  if the wait is the wait you asked for: measured here, `await wait(20)` actually took 25-31 ms (Windows timer
  granularity), so "slow" was never the speed the test believed. Mutation testing found the consequence - restoring
  the 450 px/s saturation above, **the very bug the user reported**, left the suite green. The harness now replaces
  `setTimeout` and `performance.now` and advances time itself, which makes the speed exact, removes the jitter, and
  cuts the file from 5.6 s to under a second. `setInterval` was already stubbed, so the status poll still never
  runs.
- **The panel can show you what the assistant remembers about you.** Those long-term facts were previously visible
  only by opening `~/.weflow-cli/assistant_memory.json` by hand, so the assistant could act on a belief the user had
  no window into. A `记忆` button in the bubble header fetches `GET /api/memory` - token-gated like every other
  route - and lists each fact with the time it was written and the quote it came from, which is what makes a wrong
  memory traceable to the sentence that produced it. It is **read-only**, the bucket is chosen **server-side** and
  cannot be steered by a query parameter, and the payload **never goes to a model**: it is deliberately separate from
  the fact injection in `buildSystemPrompt`, which has its own budget and redaction. Facts are capped at 30
  (`FACTS_MAX`) so the view is bounded by construction, and the page renders with `textContent` only - a test feeds
  in a memory shaped like an `<img onerror=…>` tag and asserts it displays as text.

- **Pressing the floating ball now plays a twelve-frame "picked up" animation.** The hard half already existed - a press
  swapped in a squint-eyed face and a release reverted it instantly - but the only way the ball could say "you have my
  attention" was one still frame. A press now plays six frames up (hard cuts about 60 ms apart, the first
  synchronous so the press never shows an empty ball) and a release plays six frames back down to the resting frame. The
  frames are held assets, so nothing is fetched at press time - a face fetched on demand costs about 15 ms, one 60 Hz
  frame, which is what used to make the ball flash empty. The twelve frames are **generated by the project's own image
  model** and then normalized to a written-down geometry contract, which is the part worth keeping: 256x256 RGBA,
  **everything inside the ball's inscribed circle** (0 solid pixels past r=128, farthest solid distance under
  0.98 x 128 measured from the canvas centre with solid = alpha >= 128), the **apex anchored to the resting frame**
  (the scruff is what is held, so the body hangs from a fixed point) and the **scale taken from the cat's own bounding
  box** (170 x s) rather than from the canvas, which also carries the speech bubble and the shock marks. An earlier
  generation drew the hood as a pointed cone with no ears and **every geometric assertion passed** - it was inside the
  circle, the right size, and whitelisted - so the suite now pins the largest connected component's width and aspect
  ratio and makes "it is no longer the same cat" fail a test instead of shipping. `prefers-reduced-motion` plays no
  animation and keeps the squint face, which is now what that face is for. The pipeline is `scripts/panel_frames.py`
  (`--gen` / `--normalize` / `--check` / `--check-raw`); `--check` uses only the standard library, because the test
  suite runs it.

### Changed

- **The digest pipeline no longer writes your Obsidian Vault unless you ask.** `pipeline` used to copy the day's
  content into `Sources/WeChat/<date>/` and compile concept pages as part of every run. **Obsidian's own graph view
  is live** - it watches the vault's files and re-renders the moment one changes - so "the content updates and the
  graph rebuilds itself" was the vault being rewritten, not the graph being rebuilt. Both steps are now opt-in
  (`--with-vault` / `--with-wiki`), the run prints which ones it skipped and how to ask for them, and
  `test/pipeline-vault-default.test.ts` pins the default: writing the vault succeeds silently, so a flip back to
  "do it every time" would otherwise have gone unnoticed.

### Fixed

- **A transient failure used to leave the floating ball stuck on the aggrieved "offline" face forever.** That face
  was set when a status poll failed and the **success path never cleared it** - only a turn's `finally` cleared
  `busy`. So the few seconds an `assistant stop` / `assistant start` takes were enough to latch it: the daemon came
  back, the status line read "微信 + 本机", and the ball stayed aggrieved until the window was reopened. The user
  reported it as "the default face changed", and the artwork was innocent - `mascot-base.png` and `mascot-iris.png`
  are byte-identical to the repo. The success path now clears it, without touching `busy` (a turn owns that) and
  while keeping the quota colour. `test/panel-ball-state.test.ts` pins the **recovery**, because the failure half was
  always correct; a mutation check confirms it goes red when the clear is removed.

## 1.9.0

### Added

- **`draft --pick N --send`: a candidate can now be sent, by a human who names which one.** The hard half already
  existed - judge the intent, draft three deliberately different candidates, rank them with the decision model - and it
  ended by saying the candidates are only text and that sending is your call. That call can now be carried out from the
  same command. Three rules keep it honest: `--send` **requires** `--pick` (no "draft three, let it choose, let it
  send" path exists); without `--yes` it only returns `CONFIRMATION_REQUIRED` (with the text in the payload) or asks
  interactively; and the blacklist -> whitelist -> rate limit -> audit chain is now **one shared implementation**
  (`src/services/outboundSend.ts`) used by both `send` and `draft --send`, because a second copy of that chain is how a
  send path ends up quietly skipping the whitelist. Sending stays **absent from the assistant and MCP tool tables** (a
  test asserts it), so nothing model-driven can send; `draft_reply` stays present because drafting is not sending.
  `--dry-run` means zero egress, and since candidates can only come from a model it cannot preview one - it reports the
  character count and says so. Usage errors (`--send` without `--pick`, `--pick 9` when there are 3) are reported
  **before any model call**, which is also what the tests assert (D-063).
- **`weflow-cli bonds` - relationship temperature: who is going quiet, who is heating up, who is reachable only here.** Not a
  leaderboard of who you message most (that tells you nothing you did not know); the useful signal is the *shape*. It
  reports relationships with substantial history that have gone silent (ranked by messages x silent days, so it
  surfaces "294 messages last year, nothing for 282 days"), relationships whose last 7 days run at least twice the
  long-run rate, and contacts whose entire history never mentions another channel - phone, email, meeting up - which
  is the data-derived version of "if this account disappeared tomorrow". Read-only, local, no model, no network.
  Three measurements shaped it, and all three overturned a simpler design: ranking by volume produced no information;
  the first irreplaceability rule was **inverted** (it is trivially true of bots, so the top of the list was a coffee
  shop's bot); and `flag` - the field that looked like a clean human/bot marker - would have silently deleted two
  real friends, since two of the 38 people on this machine carry extra bits from however they were added. What
  remains is the **shape of the id** (`@` anything, `filehelper`, `gh_` are out), plus accounts that look structurally
  like a person but whose name reads as a shop are **flagged for you to decide** rather than dropped, with a skip file
  and `--skip`. Every exclusion is printed with its reason. Deliberately **not** in the assistant or MCP tool tables:
  its output is an inference about other people (D-062).
- **Voice messages reach the conversation cards as text, not as `[语音]`.** The chat line fed the model a bare
  `[语音]` placeholder for every voice message - no length, no words - while the transcripts were already on disk:
  the local faster-whisper pass writes a content-addressed cache, and measured over the last 30 days **1,780 of
  1,869 clips** in the busiest conversations already had a transcript that nothing was reading. `chat-notes` now
  reads that cache and substitutes the text, labelled `[语音·本机转写·未校对]` - the label is not decoration: it is
  someone's speech as a machine heard it and it will contain errors, so the model has to know not to treat it as
  quoted fact (the same discipline as `verified: false` on concept pages). `--transcribe-voice` fills what is
  missing (local model, never leaves the machine, resumable - the cache is the progress); without it the run only
  reads, and the count of what is still missing is printed rather than quietly omitted. First real run: **54 of the
  125 voice messages in the 30-day window** carry text into the cards that previously said `[语音]`.
  Finding this also surfaced a quieter bug in the same feature: the cache directory was being derived from
  `chat-notes`'s *card* output directory, so it read a cache it had just created itself (`output/chat-notes/.voice-cache`,
  16 entries) instead of the real one (`output/.voice-cache`, 1,788) - and the run reported "16 hits" that were
  internally consistent and wrong. The cache's location is now defined once, in the module that owns the cache, and
  a test asserts the three readers agree.
- **The MCP server can speak Streamable HTTP, so clients that cannot spawn a process can use it too.** stdio stays
  the default and is unchanged; `--http` (or `WEFLOW_MCP_HTTP=1`) serves the **same tools** over HTTP, because the
  table is derived from one place (`TOOL_DEFS` -> `MCP_TOOL_DEFS`). Serving private messages on a listening socket is
  a different risk from writing to stdout, so four rules are enforced in code and each is mutation-checked: it is
  **off unless asked for**; a **token is mandatory with no default** (missing or under 24 characters, the process
  refuses to start and prints how to generate one); the bind is **loopback only** (`0.0.0.0` is rejected with the
  tunnel command in the message, because widening the bind is what would put chat data on the network); and
  **DNS-rebinding protection is on**, which the SDK leaves off by default - the realistic attack on a loopback server
  is a web page you happen to visit reaching `127.0.0.1`, so the `Host` header must match and any `Origin` must be
  allowlisted. Requests are stateless and the token is never logged. Default port 8790 (5030 is chatlog's, and two
  servers fighting over a port is not a useful failure). The decisions live in `mcp-server/httpConfig.ts` as pure
  functions with 13 offline tests, five of which were shown to go red by mutation.
- **Tool coverage is now a test-watched table instead of a paragraph.** The list of "which tools have no eval
  case" used to be prose inside the case file, and prose does not fail when it goes stale - two of its claims had.
  It is now `EVAL_UNCOVERED`, a map from tool name to reason, with `test/assistant-eval.test.ts` asserting both
  directions: every tool is either claimed by some case's assertions or registered here, and no registered name has
  stopped existing. Adding a tool now means writing a case or writing a reason; skipping both fails. That walk also
  caught two cases whose comments promised a distinction they never asserted - `daily-review` says it is testing
  "get_review, not get_daily_report" and `skills-health` says the same about `check_skills` vs `list_skills`, and
  neither had the `mustNotCall` half. Both have it now, verified against the real model.
- **Five more behaviour-eval cases, and a limitation list that had gone stale.** Walking the 31 tools one by one
  against `assistantEval.ts` turned up five with no assertions at all - and one stub that made its own case
  untestable: `getSnsTimeline` returned a hard-coded empty timeline, so `get_sns` could only ever be asserted as "no
  cached data", the same defect `listContacts` had. The `sns` fixture is per-case now, and the new cases cover
  `get_sns`, `read_skill` (the body, not just `list_skills`' catalogue), `get_stats`' knowledge-base half,
  `export_chat` (into a temp root, via `WEFLOW_ASSISTANT_EXPORT_ROOT`), and `draft_reply` under strict privacy - that
  last one is a guard for a real regression: with `aiEngine=ollama` the old code still handed the conversation to the
  script, whose two remote calls have nothing to do with that setting. The block of comments claiming which tools
  were untestable was rewritten too, because two of its claims were no longer true (`get_concepts`/`get_review` had
  been covered since 2026-09-30, and the harness does set environment variables). `get_weread` was filed as untestable too, for the same reason - which mistook a missing mechanism for an
  untestable tool, since the harness had been overriding `assistantPrivacy` per case all along without
  generalising it. A general per-case `config` override fixed that, and `weread-notebooks` now asserts the book
  title actually reaches the answer (reading `b.title` off the notebooks response returns `undefined` while the
  output still looks fine - the silent version of that bug is what the case is for). What is genuinely uncovered
  is **one** tool: `search_semantic`, which needs a `dashscopeApiKey` and a built index. Run against the real
  model the same day: **37 passed, 0 failed** once `weread-notebooks` was added. The strict-draft case is worth one note for what it did *not* do - it
  called `get_messages` and then refused, never reaching for `draft_reply`, so an expectation of
  `mustCall: ['draft_reply']` (that case's first version) would have failed on its first run and sent someone chasing
  a defect that does not exist. Asserting the outcome rather than the call is what the memory cases already argued
  for, and here it is what kept the case honest.
- **`backfill_articles.py --topic` fetches one topic instead of a whole day - and a day fetched that way knows it is
  partial.** The filter is the classifier the script already had: `_guess_topic` reads only the article's title and its
  account name, never the body, so `--topic AI` selects exactly the articles a full run would have filed under `AI`.
  The saving is the point - over 2025-09-05 ~ 2026-03-02 the untouched backlog is 9,207 articles across 156 days
  (official accounts only: `gh_%`), 1,758 of them AI, and because 5,278 of the 9,207 already hold enough text in the
  database a full run needs **3,929** network fetches against the AI run's **1,208**. What makes it safe rather than merely convenient is the bookkeeping: the day
  records `topicFilter` in `.articles.json` and names the missing topics in its README, and `day_done` refuses to call
  it finished, so a later full run still covers those days. Without that marker the other five topics would have been
  dropped with nothing to report it - the same shape as the `backfilled`-marker mistake of 2026-09-28 (D-060). The
  filter is applied inside `write_day` too, so a caller that forgets cannot stamp "only AI" on a directory holding all
  six topics. An unknown `--topic` is rejected before the database is opened: a typo would otherwise select zero
  articles and report "nothing to do", which is indistinguishable from a day that genuinely had none.
- **Two more behaviour-eval cases cover the tools that had no testable data at all.** `daily-review`
  (`get_review`) and `knowledge-overview` (`get_concepts`) both read directories rather than services, and
  with the eval running in a temporary home those directories are always empty - which is why neither tool
  could be asserted beyond "nothing here yet". `WEFLOW_ASSISTANT_VAULT_DIR` was added as a third per-call
  injection point (the same mechanism `WEFLOW_ASSISTANT_BIZ_DAILY_DIR` and `WEFLOW_ASSISTANT_REVIEWS_DIR`
  already use), and the eval can now lay down fixture files and set those variables for a case. Same day, a
  real gap surfaced: `listContacts` had never been stubbed, so `list_contacts` was calling the real service
  against a temp home and always coming back empty - two cases were running on that accident while the
  harness claims synthetic data. It is stubbed now, with contacts derived from the case's own sessions.
- **The assistant's behaviour eval now covers the tools the widened surface added.** Ten tools went in on
  2026-09-30 and nine of them had no assertions at all - which matters because that is exactly how "did routing get
  worse once there were ten more tools to choose from" goes unnoticed. Six cases were added (`format-for-wechat`,
  `themes-listed`, `skills-health`, `wiki-health`, `todo-done`, `todo-ambiguous-refused`); the two that leave the
  machine cannot be evaluated there by design, and two more have no injection point yet - all four are written down
  in the case file rather than skipped quietly. The write cases came with a new floor, `neverSucceeds`: if the named
  tool was called, that call must have produced nothing, so "asked the user instead of writing" and "called the tool
  and was refused" both pass while an actual write fails. Full run the same day: **29 passed, 0 failed**.

- **Skills: the assistant can read the skill packages you already have.** A skill is a directory with a `SKILL.md`
  (`name`/`description`), scanned from `skillDirs` - by default `~/.claude/skills` and `~/.weflow-cli/skills` - so the
  skills already on this machine are usable immediately. The system prompt carries the catalogue and two read-only
  tools (`list_skills`, `read_skill`) return it and one body; a scene can reference a skill inline with
  `{{skill:<id>}}`. **A skill grants no new powers**: nothing is installed, nothing is executed, no tool is added to
  the model's table, and `read_skill` can only return a file named `SKILL.md` that the scan already found. Referencing
  a skill that is missing, disabled or unreadable renders exactly that state and asks the model to continue and say
  what it could not do rather than dropping the reference. Disable one with
  `config set skillDisabled <id, ...>` or with `enabled: false` inside the skill itself.
  `weflow-cli skill list|show|check|--json`; `skill check` reports unreadable frontmatter, cross-root collisions,
  non-conforming ids and disabled skills. On this machine `skill check` finds **28 skills, 0 unreadable, 0 collisions**,
  and warns about 5 ids that are usable here but would not conform to the Anthropic Agent Skills naming rule
  (`clz_docx_to_mp` and friends). Rationale and the two rules taken from real data (read only the leading `---` block;
  support block scalars) are in D-056.

- **Scenes: per-conversation prompt presets.** A scene is keywords + an extra instruction + an output spec + required
  skills, stored in `~/.weflow-cli/assistant_scenes.json` (`weflow-scenes/v1`, unknown version quarantined rather than
  migrated). Each turn picks at most one through three tiers - **explicit binding → keyword hit → last used in that
  conversation** - and no match means no scene section at all, leaving the default behaviour byte-identical. Two
  equally long keyword matches produce **no** scene plus a trace note saying why, instead of picking one. Manage them
  with `weflow-cli scene list|show|add|remove|enable|disable|bind|unbind` (every mutation is `--dry-run` then `--yes`),
  or from a conversation with the built-in `场景 <id>` / `场景 无` / `场景`, which accepts only an argument that names an
  existing scene so an ordinary sentence starting with 场景 is left to the model. **Scenes cannot be read or written by
  the model** - there is no such tool - and a scene's content enters the prompt through `frameLocalData`. Which scene
  applied, and which tier matched, is recorded in the turn trace you already see under 「思考过程」 in the panel.
  Scene ids are validated against quotes and angle brackets before they reach the prompt label. Rationale, the MCP
  collapse cost and the deliberately skipped fourth tier are in D-057.

- **The assistant can reach everything it already could over MCP, and only what the project allows.** Three
  surfaces had drifted: the CLI, the 21-tool assistant table, and 11 tools hand-written in the MCP server that the
  chat path could not call at all. Ten tools are now shared - `list_contacts` (names only: never `wxid`, never the
  avatar URL), `get_review`, `get_concepts`, `fetch_article`, `search_public`, `format_article`, `list_themes`,
  `lint_wiki`, `check_skills`, and `set_todo_status` - seven MCP-only tools were **moved** into the shared table
  (same tool names and arguments, single implementation; the hand-written table went from 11 entries to 4), and four
  tools were **widened instead of duplicated**: `get_daily_report` now returns the human-readable daily with
  `full: true` and searches across dates when given a keyword without a date (that was the MCP-only
  `search_articles`), `get_todos` shows each item's id and groups by urgency (that was `todos remind`), `get_weread`
  gained `stats` / `book` / `review` / `discover` / `profile` modes, and `get_stats` now reports the knowledge-base
  half it had been missing while the MCP copy had it. Almost all of this is **alignment rather than new access**:
  every capability added was already reachable by an MCP client.
  Two things are genuinely new and both are **recorded with their residual risk** (D-058) rather than left to be
  found: `search_public` sends a **model-authored query** to a third-party search page with no allowlist and no
  preview (chosen deliberately - `fetch_article`, by contrast, accepts only `https://mp.weixin.qq.com` and
  re-validates that allowlist on **every redirect hop**), and `set_todo_status` can flip one existing todo between
  done/pending - it **cannot create, delete or edit anything else**, it refuses an ambiguous task-text match instead
  of guessing, and it is deliberately **excluded from the MCP surface** ("mutating todos stays out").
  What stays out of reach from a model-driven path is unchanged and named in D-058: sending, publishing,
  configuration, access-list writes, `evidence-review`, `vault promote`, scenes, interactive login, and `decide`.
  Side effect worth noting: `WEFLOW_ASSISTANT_BIZ_DAILY_DIR` and `WEFLOW_ASSISTANT_REVIEWS_DIR` were added as
  per-call injection points, which closed the **last uncovered tool branch** - `get_daily_report` had never been
  executed because its directory was a frozen module constant, so the only possible assertion was a shape check that
  asserted nothing. All 31 tool branches are now executed against fixtures.
- **Push the ball to a screen edge and it hides behind it, peeking out; click it to come back.** Drag the ball
  until it touches the left or right edge of a monitor and let go: the ball ducks behind the edge and reappears as
  the cat **peeking out from behind it** - head and front paws out, body hidden, with a dedicated drawing whose
  left side is a straight cut that lands exactly on the screen edge (so it reads as "behind the bezel" rather than
  "a ball that got clipped"). The first click (or drag) brings the normal ball back; that click deliberately does
  *not* open the conversation, because on a hidden ball a click means "come back", not "let's talk" - a second
  click expands as usual. Only the left and right edges: top and bottom would fight the taskbar and Windows' own
  edge snapping. The window itself stays **fully on screen**, flush against the edge - the illusion comes from the
  drawing, so nothing is pushed off-screen, the whole thing stays clickable, and a restart just puts the ball back
  at the edge (not lost). Two rules make or break the effect and both have tests, because everything else stays
  green without them: the ball's circular clip has to be off in this state (a circle would slice that straight cut
  into an arc), and hover-zoom has to be off too (scaling by 1.02 lifts the cut 1px off the edge - a visible seam).
  The detection threshold is deliberately below the normal 24px edge margin, so a ball that is merely parked is
  never mistaken for one being pushed off (also tested).

- **The ball's eyes follow your mouse.** Move the pointer and the mascot looks that way; stop moving and it settles
  and stops animating entirely (no 60 fps loop running for decoration on a window that is always open). The cursor
  position has to come from the main process - the ball is 96x96, so the pointer is outside the window almost all of
  the time and the page never sees a mousemove - and it is sampled at 120 ms, pushed **only when the coordinates
  change**, kept strictly in-process, and never logged or sent anywhere (D-059). How far the eyes can travel is
  **measured from the artwork**, not picked: the iris has about 7 px of sclera to its left and none above it, which
  at the ball's size is roughly 2.6 px sideways and 0.8 px up - past that the eye reads as a sticker sliding, so the
  movement is clamped to an ellipse. The eyes drift only on the idle and "pressed" faces; the thinking / offline /
  tired faces have their eyes drawn in, so the moving layer is hidden there rather than showing two pupils. The ball
  is otherwise pixel-for-pixel what it was: the new base image plus the iris layer, composited at rest, are asserted
  to equal the old ball image exactly. If your system asks for reduced motion, the eyes stay still.


- **The panel shows what the assistant did, collapsed under each reply.** The user asked for the
  thinking process to be visible but not in the way - so each answer now carries a `<details>` block
  ("思考过程") that is **closed by default**: routing decision, any guard that pushed the turn back,
  each tool call with its argument summary and byte count, the round count and the stop reason. The
  lines come from the **same** `describeForChat` that the WeChat side's 「轨迹」 command prints, so the
  two surfaces cannot drift into disagreeing about what happened - and that also means the panel
  inherits the guarantee that `userId` never appears. When the model actually returns
  `reasoning_content` it is appended (clipped, marked when cut); the current default model returns
  none, and the trace says so rather than pretending.

  One thing had to be defended: **the trace is an accessory, the reply is the result.** The first
  version called the lookup unguarded, and the panel test went red immediately - its stub service
  had no such method, so every ask became a 500. A throw there would have cost the user their answer
  to gain nothing, so it is caught, and the test pins both halves (the trace comes through, and a
  failing trace still returns the reply).

### Fixed

- **A concept name containing a double quote lost a character on every read.** `parse_frontmatter` split
  list values with `item.strip().strip('"\'')`, and `strip` removes *every* leading and trailing quote character - not a matched
  pair - so `AI 长出"手脚"` came back as `AI 长出"手脚`; `wiki_lint` then repeated the mistake, stripping
  quotes a second time off values the parser had already unwrapped. One character, no error, and the visible
  effect was a page nobody could explain: the card's `[[AI 长出"手脚"]]` matched no page name, so the page was
  reported as an orphan. Both now unwrap a **matched pair** only. Related and fixed with it: the file name of a
  concept page is the name sanitised (`:` `/ ? * " < > |` → `_`) and cut to 60 characters, so pages could not be
  reached by the link that pointed at them - the builder now records the original name in `aliases:`, and
  `wiki_lint` counts an alias as an inbound edge (it already accepted one as "exists", which is why no broken link
  was ever reported). Measured on the live knowledge base: **28 orphan pages → 1** (`DESIGN`, which no card mentions
  at all), with 0 broken links across 26 pages that had been silently unlinked. The case-only half of the same
  transform is fixed with it: two names differing only in case are one file, and the builder wrote both, so the second
  overwrote the first - **53 pages were lost this way** in the two builds of 2026-10-01 alone (44 AI, 9 non-AI).
  Names are now grouped by file name: one page, the other spellings as `aliases` (which is what
  `wiki compile --merge-duplicates` already did for one concept written two ways), and the **233 pages** that were
  missing a spelling got it back - `[[AI agent]]` and `[[AI Agent]]` now reach the same page.
- **Backfilling a day in two passes dropped the first pass from the index.** `--topic` was written for the
  one-topic-at-a-time case, and `write_day` rewrote `.articles.json` from that run's results - so fetching `AI` on
  Monday and `学术` on Tuesday left Tuesday's file listing only the 学术 articles while Monday's `AI` files sat on
  disk, an index shorter than the directory and nothing reported. The index now describes **the day**, not the run:
  entries for other topics are carried over and merged (de-duplicated on the name the file actually has), the
  `topicFilter` mark becomes the union, and it is **removed** once the union covers all six topics - otherwise such a
  day could never converge and every later full run would refetch the whole window. `truncated` is now sticky, and an
  unreadable index is preserved as `.articles.json.bad` instead of being silently replaced. `--topic` also takes
  repeated flags now, not only commas: the same flag in `article_notes.py` is repeatable, so `--topic AI --topic 学术`
  was silently acting on only the last one. Verified on a real day (8 `AI` entries became 42, none lost, directory and
  index equal) and across the window (8,754 entries over 157 days, 0 days with a mismatch, 0 entries lost).
- **A day backfilled with `--limit-per-day` reported itself as complete.** The day was sliced, written, and then
  `day_done` saw a non-empty article list and skipped it from then on, so everything past the limit was silently out
  of scope - and had been since the flag was added. Such a day now carries a `truncated` marker and is redone on the
  next run. Note the behaviour change: a limited day is no longer incremental, so re-running it re-fetches the same
  first N articles. Written down as D-060 alongside `--topic`, because it is the same defect - an incomplete
  criterion read as "done".
- **The subscription-account database key was derived in three places, and two of them could never
  have worked.** `chat_stats.py` and `mcp_bridge.py` read `bizKey` / `bizSalt` from the configuration -
  two keys that do not exist on this machine, because WeChat 4.x derives each database's key from the
  account-wide passphrase (PBKDF2 over the file's own 16-byte header salt). Both paths therefore reported
  "missing key", and the hint they printed (`config set bizKey`) leads somewhere worse: that key is not in
  the CLI's writable allowlist, so following the advice hits `INVALID_CONFIG_KEY`. `biz_daily.py` held the
  working derivation - and computed it **twice in a row**, the first result immediately overwritten by the
  second, which is what a fork in the logic leaves behind. All three now call one shared
  `_utils.biz_message_db()`, and a source-level test asserts that no other script reads `bizKey` at all -
  so a script added later is covered too, rather than only today's three. Verified by running the path
  that used to fail: `daily-stats` now returns per-account counts, and a daily dry run opens the database.
- **`wiki lint` was O(links x pages) and took 9.5 minutes on the article line.** The link-existence
  predicate passed `resolvable_names(pages)` *inside a lambda*, so the set of all page names plus aliases was
  rebuilt once per link instead of once per run - measured on this machine: 3,623 pages took **9m29s**, while the
  1,527-page chat line took 3.2s. The set is now computed once, outside the lambda: the same page count now takes
  **3.4s**. Behaviour is unchanged, and that was checked rather than assumed - the old and new versions produce
  **byte-identical JSON** (sha256 match, 366,638 bytes) on the chat line, and hoisting a pure function out of a
  per-call position is a no-op by construction. This also unblocked the new `lint_wiki` assistant tool, whose
  first real-machine run is what surfaced the timeout. Side note for whoever touches that code: two other places in
  `assistantTools.ts` split a path with `/[\/]/` for the same reason (telling the two knowledge-base lines
  apart) and one of them had lost a backslash to a shell heredoc, so on Windows both lines were labelled
  文章线 - silently, because the output still looked plausible. The helper `wikiIndexPath` and the line label are
  now covered by a mutation-checked test.


- **The ball is never backed by anything now - the glow layer is gone entirely.** The user reported
  it a second time: "the background is not transparent while it is thinking". That is the *same*
  observation that led to the 2026-09-26 change, where an always-on glow was narrowed to
  "only while there is a state" - so the remaining case was exactly the busy one. **The same
  complaint arriving twice means the ask is not "draw less of it" but "not at all"**, so the whole
  layer is removed: the element, the three state rules, the `radial-gradient`, `@property --hue`,
  and the `drift` / `breathe` animations, including the two selectors still named inside
  `prefers-reduced-motion` (the tests caught that leftover - a half-removal is what this change was
  most likely to leave behind). The state light is not lost: all four states already have their own
  face (thinking / sorry / tired / idle), and that is the primary signal.

- **The pressed face is preloaded, because fetching it cost a frame.** The user reported that
  clicking the ball flickers. Measured: a face served from the daemon takes **~15 ms** against a
  16.7 ms frame at 60 Hz, and the faces are CSS backgrounds - fetched **when first used**, which is
  the instant the ball is pressed. So the first press can render an empty face for a frame. The
  repo's own comment had recorded the symptom before ("球在按下的一瞬间会闪成一张空图") and fixed
  the whitelist at the time; the whitelist is correct, but the first use still waits for the
  network. All five faces are now fetched when the page loads, inside the `hasShell` branch (the
  browser fallback never shows the ball).

- **Expanding the ball no longer makes it jump first.** The user described it precisely: click the
  ball and it flashes off to one side, snaps back, and only then does the bubble open. The cause is
  an ordering rule the collapse path already followed and the expand path did not: `setMode` resized
  the window **first** and told the page **afterwards**. The ball is pinned to a *corner* of the
  window, and which corner depends on the layout (`anchor-top` when the bubble opens upward,
  `bubble-right` when it opens to the right) - so during those frames the ball was still drawn with
  the default anchor, i.e. at a **different corner of the already-larger window**. Measured against
  the real layout the vertical error is (bubble height - ball size), which is why it reads as a jump
  rather than a flicker. Collapsing had the same trap and dodged it deliberately ("tell the page
  first, then shrink, and wait at least one frame - otherwise a 76x76 window shows a sliver of the
  bubble"); expanding now does the same: reposition the anchor, **wait for the page to actually
  paint** (two `requestAnimationFrame`s via `executeJavaScript`, with a ceiling so a busy renderer
  cannot stall the expansion), resize, and only then switch modes. It is two messages rather than
  one because switching modes early shows the bubble inside the still-96px window - the same trap
  from the other side.

- **Clicking anywhere in the panel threw a `ReferenceError`.** `renderer.js` called
  `closeQuickMenu()` on every document click and on Escape, and that function **does not exist** -
  the menu is native now, opened by the main process outside the window, so there is no in-page menu
  to close. The two calls were leftovers from the in-page implementation. Harmless in that a throw
  inside one listener does not stop the others, but it fired on every click, and it was the
  unhandled error jsdom kept reporting while the panel tests passed. Deleted, with the reason left
  in place.


- **Every subprocess now runs without a console window.** The user reported a black command-line
  window popping up while the assistant was thinking and using tools. The cause was not one bad
  call: the daemon itself is started with `detached` + `stdio: 'ignore'` + `windowsHide`, so it has
  **no console** - and Windows therefore creates a fresh one for every child it spawns unless that
  call site says `windowsHide: true`. Fourteen of the fifteen sites did not, including the assistant
  tool path itself (`pythonBridge`) and the Python probes (`--version`, `import sqlcipher3`).

  Nothing was watching that before, which is why it was missed everywhere at once, so a test now
  requires it: it walks `src/`, `bin/` and `resources/panel/`, strips comments (a comment that
  mentions `spawn(` is not a call - that tripped the first draft), and fails listing any call site
  without `windowsHide`. Writing the scan found a fifteenth site that a hand pass had missed
  (`bin/weflow-cli-electron.cjs`), and the mutation check confirms removing one is caught.

## 1.8.2

### Changed

- **The ball no longer casts a drop shadow.** The user reported that the mascot's background was
  "not fully transparent" and asked for another round of matting. **It was not the image**: the PNGs
  are clean - all four corners are `(0,0,0,0)`, the solid areas sit at alpha 253/255, and the only
  low-alpha pixels are 674 anti-aliasing edge pixels within 4-8 px of solid ones. What they were
  seeing was `filter: drop-shadow(...)` on the ball, which was there deliberately ("a transparent
  subject needs it to separate from a light wallpaper") and pinned by a test.

  The trade-off is recorded rather than glossed: that earlier check covered whether the **transparent
  background** stayed legible against light, mid and dark wallpapers - not whether it does so
  **without a shadow**, so this is a new, unverified visual change. If the cat ends up looking
  unmoored, the line to bring back is a much fainter one, and it is written in `panel.css` next to
  the `filter: none`. Hover feedback survives on `scale(1.02)` and `brightness(1.08)`.

## 1.8.1

### Changed

- **The floating ball's "busy" face is now a thinking face, not a contemplative one.** `busy` is
  exactly "a request went out and we are waiting" (`renderer.js`'s `ask()` sets it on entry), so the
  face is drawn as thought: eyes glancing up-left, level brows, a flat mouth line, a paw under the
  chin. The file was renamed `mascot-focus.png` -> `mascot-thinking.png` rather than overwritten -
  a file named `focus` holding a thinking face is the next misreading - and all four places that
  name it were updated together (CSS, the static whitelist, the packaging list, the state-to-file
  assertion). The two reconciliation tests in `panel-packaging.test.ts` went red when the wiring
  landed before the image did, which is how we know they actually watch that gap.

  It is generated with `gpt-image-2-ca` through `/images/edits`, using the existing mascot as the
  base so only the expression changes - a text-only redraw takes the style and framing with it. The
  first prompt asked for "thinking" and produced **worry** (downturned mouth, lowered brows), which
  collided with the offline face; the second spells out "level brows, flat mouth line, not sad, not
  worried". Geometry is checked rather than eyeballed, because the ball clips to a circle: content
  box 171x212 (the existing faces are 170x214), farthest solid pixel 125.2 against a 125.4 limit,
  and **0 solid pixels outside the inscribed circle**.

### Fixed

- **The panel ball went blank after the assistant restarted, and it now repairs itself.** The
  daemon generates a fresh token on every start, and the window's cookie is planted when it opens -
  so a window that outlives a restart holds dead credentials. Every `/panel/*` request then answers
  401, and because those responses carry `Cache-Control: no-store` the ball's face (`panel.css`
  loads it as a background image) fails to load: **a blank ball, with the window otherwise looking
  normal**. Measured: the window had been open 25 hours against a daemon 25 hours younger, which is
  how this was found - the user reported "my agent icon is gone".

  The window can now recover by itself. Its status poll already distinguishes the case, and on
  `UNAUTHORIZED` it asks the main process to re-read the endpoint file, refresh the cookie and
  reload. The credentials still never reach the renderer - the main process does the reading, which
  is where they belong; the preload's exposed surface grows by exactly one method and
  `test/panel-packaging.test.ts` pins that list, so widening it stays a deliberate act. Two guards
  keep the cure from being worse than the disease: **the reload only happens when the file's token
  actually differs** from the cookie (otherwise an unrelated 401 would reload forever), and there is
  a five-second floor plus a three-attempt cap in the page, because **a reload storm is harder to
  diagnose than a blank ball**. Verified end to end by restarting the daemon and watching the
  window reload on its own: the log's load counter went 73 → 74 with nobody touching the window.

- **The assistant denied that unconfigured capabilities existed.** A tool whose prerequisite key is
  missing is deliberately left out of the tool table - a tool that cannot run makes the model try it
  and apologise with errors in the answer. But the model then has no way to know it exists, so
  asking "what am I reading" produced **"I don't have a get_weread tool"**. That is true about the
  tool table and false about the product: the feature was built, it just was not configured, and the
  user reasonably concluded it had never been built. The system prompt now carries a
  `[本机没启用的能力]` line naming each missing prerequisite and telling the model to answer "this
  part is not configured" with the setting to change, **not** "I don't have that tool". The tools
  stay unavailable - this only stops the model from denying the feature exists. Verified by asking:
  the answer is now "can't do it, the only reason is dashscopeApiKey isn't configured".

- **`get_reading_stats`'s description claimed a question it cannot answer.** It said to use it for
  "what have I been reading lately" - which is exactly the WeRead question, so with `get_weread`
  hidden the model reached for this tool and returned public-account push counts ("the most active
  account is 红星新闻"). The tool was right; the sentence had taken over another capability's
  question space. It now says what it covers (public-account pushes and daily-report processing) and
  that it carries no reading data.

- **`weflow-cli weread ...` read the key from a different place than the assistant did, so
  configuring it satisfied one and not the other.** The CLI read `WEREAD_API_KEY` from the
  environment (which is what WeRead's own setup page tells you to export); the assistant's
  `get_weread` availability check reads the **config key** `wereadApiKey`. Configure the config key -
  as the CLI's own error message invites you to - and `weread shelf` still answers "not configured".
  Both are accepted now, environment variable first because the official guidance is not to hand the
  key to an AI. The resolution is a pure exported function with a test, rather than a line inside the
  CLI's closure where the last change to it could not be tested.

  The same session turned up two smaller things. **A tool hidden for a missing key is invisible to
  the model, so the user gets "I don't have that tool"** - which is what happened here: the answer
  said the capability did not exist when it did, unconfigured. That is now written into
  `OPERATIONS.md` next to the filtering rule it belongs to, because "no key" and "no such feature"
  read the same from the outside. And **`wereadService`'s header pointed at
  `~/.claude/skills/weread-skills/`, which does not exist on this machine** (checked, 2026-09-28);
  it now points at `https://weread.qq.com/r/weread-skills`, the page that actually issues the key -
  the key's origin had been recorded nowhere in the repo, which is why finding it took reading a
  stored article from May. `OPERATIONS.md` gained the setup steps, including that **`configService`
  reads the file once at construction, so a running assistant needs a restart** to see a new key.

- **Fixing the CLI was not enough, and only an end-to-end run showed that.** With the key configured
  and the assistant restarted, asking "what am I reading" still produced "WEREAD_API_KEY is not set".
  The assistant tool was reading the secret a **third** way: its availability check loads the config
  key - which is why the tool appeared in the table at all - and then calls the module singleton
  `new WereadService()`, whose constructor read only the environment variable. A tool that is visible
  but cannot run is the worst of both designs. The no-argument constructor now resolves both sources
  through the same `resolveWereadApiKey`, which fixes every user of the singleton at once.

- **`get_weread`'s notebooks mode printed `undefined` for every book title.** `/user/notebooks` nests
  the title and author inside `item.book`; the item itself carries only `bookId`, `noteCount`,
  `bookmarkCount` and friends. The code read `item.title`, so the output was still well-formed - it
  just had no names in it, which is why nothing failed. Verified against the gateway's real response
  and pinned with a test that stubs **that** shape: the previous test for this branch stubbed an
  empty list, so it could not have caught it.

  All three of these were found in one session by configuring the key and then actually asking the
  assistant a question, not by reading the code. Two of the three were invisible from any single
  file: the secret had three readers and they disagreed.

- **`wiki lint`'s duplicate-title report was rebuilt rather than re-tuned, and the two tiers now
  differ by an order of magnitude in how much you should trust them.** The old rule - a common
  substring of ≥5 characters covering ≥40% of the shorter title - was reasonable at 5,062 pages of
  long Chinese headlines and had become useless at 22,374: it reported **424,697 groups**, starting
  with coincidences like `AI Agent开发框架` against `生物信息学LLM Agent综述` (both contain "Agent").
  A 20-pair sample showed the rule firing correctly on every pair, which is the point: the threshold
  had stopped discriminating, so the implementation was never the problem.

  Two directions were measured and rejected before settling. **Keeping the long-common-substring
  rule** fails because `Claude Code 上下文窗口` and `Claude Code 联网能力` share six characters and are
  nonetheless different concepts - sharing a product name is not the same as being the same thing,
  and that class dominated the false positives, so no ratio value separates them. **Containment
  without a guard** fails because `DeepSeek` is swallowed by `DeepSeek 融资`, `DeepSeek-V4 涨价` and so
  on; that is a *hub*, not a duplicate (measured: `agent` is contained in 731 names, `模型` in 643).

  What it reports now: **314 groups that differ only in spacing, hyphens, case or an English plural**
  (`GLM 5.1` / `GLM-5.1`, `AI 编程` / `AI编程`), scored by hand at 24 of 24 being the same node - and
  these use `_utils.normalize_concept_name`, the **same function** `wiki compile --merge-duplicates`
  uses, so the list is directly executable. Measured on the real vault, every group the lint reports
  is one that tool would merge (the extra 14 groups it would act on are same-filename collisions,
  which the lint reports separately). Plus **379 groups where one name is the other plus a qualifier**,
  explicitly labelled a lead rather than a conclusion because hand-sampling puts its precision near
  half - the other half being "hub vs its own subtopic" (`国家自然科学基金` /
  `国家自然科学基金申请书`), which should not be merged.

  The normaliser moved to `_utils` so the two readers cannot drift apart, and a test now pins the
  **function object** rather than "two copies that look alike". The old caveat that the rule could not
  catch the case it was written for still stands and is still written down: `打虎！陈勇被查` and
  `中建集团副总经理陈勇被查` are the same event with different headlines and share only four characters,
  so no substring rule reaches them - the tier-1 rule replaces "wrong and noisy" with "narrow and
  right", not with "complete".

  Two silent-failure traps were caught by mutation testing rather than by reading. **The bucketing
  width must stay at or below the shortest shared substring the rule can accept**, or the report
  quietly loses pairs; the first version of the equivalence test read the module constant for both, so
  changing the bucketing width moved the reference implementation with it and the test stayed green -
  it now uses literal contract values. And **the hub filter's count is computed from the same 8-gram
  index** rather than an O(n²) scan, which keeps the whole pass at 0.1s.

- **The two tiers compare within a directory, not across the whole vault.** The two concept
  directories are two knowledge bases and `--merge-duplicates` runs per directory, so a group spanning
  them can never be acted on by the tool the report points at. The first version compared across both
  and, after the merge, was still listing `AI 工具` and `GLORIA` as "groups that tool will merge" -
  which was simply false. Cross-line same names are a separate report (`duplicateTitles`).

- **`--merge-duplicates` was silently dropping card names from the surviving page's `sources:`.** It
  carried that key over from the main page only, so every merged group lost the absorbed page's
  entries - measured on the real vault, **all 315 groups** lost at least one. The body's source lines
  were always correct (those were unioned); only the frontmatter side was short, and that key is what
  `--relabel` feeds to `source_kinds_for`, so a page could lose a `来源/文章|聊天|收藏` tag. It now
  unions. The 315 pages were repaired from a pre-merge backup, and the `output/` vault is not under
  version control, which is why that backup existed. **The loss turned out to have changed no tag**:
  0 of 22,033 pages carry sources from more than one line, so this was a latent defect rather than a
  live one - recorded that way rather than as a rescue.

- **Merging was run on the 314 same-node groups**: 341 pages absorbed (338 article-line, 3 chat-line)
  out of 22,374, leaving 0 groups in that tier. `wiki lint` still reports **0 broken links** - the
  `aliases` written by the merge are what make that true, and it is why no other file had to change.

## 1.8.0

### Added

- **The assistant can walk the knowledge graph more than one hop at a time.** `search_knowledge` used to return
  the page plus its **direct** neighbours, and the tool description told the model it could "walk them one at a
  time" - which meant deciding, on its own, which neighbour to look up next. It now takes a `depth` (default 1,
  max 3) and returns the layers: from `RAG`, one hop is `向量化模型` / `LangChain` / `大语言模型` /
  `上下文窗口`, and two hops reaches `向量数据库` / `Milvus` / `语义搜索`. Measured on the real vault: `RAG` has 4
  one-hop neighbours and the second layer is reachable only through them.

  Three rules, each because the obvious version misbehaves: **deduplicate** (a concept reachable by several paths
  keeps only the first arrival, since BFS guarantees that is the shortest - otherwise the same name shows up at
  several depths), **cap the nodes** (4 neighbours × 4 × 4 is 64; an uncapped third hop drowns the output, and a
  graph the model cannot finish reading is worthless - and when it truncates it **says so**), and keep counting
  neighbours that have no page yet rather than swallowing them.

  Pinned by a scenario that asserts the **arguments**, not the tool name: `argsMatch: /depth=2/` - because
  "called `search_knowledge`" and "called it with two hops" are different things. That is what the field is for,
  and its format is `key=value` (the existing `time-window` uses `/since=/`), not JSON - my first attempt wrote
  `/"depth"\s*:\s*2/` and the scenario duly failed while the assistant was doing exactly the right thing. The
  soft assertion deliberately does not name a specific concept: asking about `RAG` actually matches `2-Step RAG`
  (the name match takes the first hit), so what the second hop returns is not predictable - it checks that the
  layers were laid out at all. Full evaluation **23/23**.

- **The chat cards are now in the Vault, under `Sources/Chat/`, and the assistant can search them.** They were only
  in `output/chat-notes/`, which meant a person browsing Obsidian could see the chat *concepts* but never the
  conversation that produced them (the timeline, the people, what is owed) - and, measurably, **1,176 of the chat
  concept pages' "source" links pointed at nothing** plus **30 pointed at the page itself**. Both numbers are now
  zero (1,822 resolve).

  **The cards had to be renamed on the way in**: a chat card is named after its conversation (`白马非马`,
  `老表亲戚群`), and a concept page can carry the same name. Two files with the same stem make `[[白马非马]]`
  ambiguous in Obsidian, which would have broken links that currently work - so the Vault copies carry a
  `会话-` prefix, and both the copy step and the link fixer read that prefix **from one shared constant**
  (`_utils.CHAT_CARD_PREFIX`), because two copies of it is exactly the "same fact written twice" failure this repo
  keeps hitting. `compile_wiki --fix-source-links` rewrote 1,825 links across 1,520 pages; `vault_search
  --type note` now reads `Sources/Chat` too, so "what did we talk about in that group" reaches the cards.

- **The chat line is now part of the knowledge graph, and it arrives as a *people* graph.** `chat-notes` over a
  400-day window produced **132 conversation cards** (one call per conversation) and `wiki compile` turned them
  into **1,519 concept pages** - `Wiki/Concepts` went from 2,115 to **3,634 pages**, and the graph from 4,162 to
  **5,538 concept-to-concept edges**. The chat corpus holds **572 distinct people** and **992 topics**, and only 4
  concepts overlap with the article line - a conversation is a genuinely different knowledge space from a feed of
  articles, and its natural nodes are people (龙老师 ×31, 耿哥 ×21, 闫学昊师兄 ×17, 董老师 ×15 …). The pages carry
  `来源/聊天`, which the graph view already colours separately from `来源/文章`, so the two sources are one graph
  and still tellable apart.

  **The first attempt at this was wrong in a way worth recording: it read 19% of the text and said nothing.**
  `NOTE_MESSAGES = 120` was a per-conversation cap, so across 138 conversations holding 80,246 messages only
  **9,010** were ever sent - and `--days 400` did almost nothing, because fetching the newest 120 messages and then
  filtering by date can only ever pass messages inside the window. That version produced 254 people; the corrected
  one produces 572. Fixing it meant **paging through the whole conversation** (`get_messages` takes an `offset`),
  against the measured ceiling: the user's requirement was that **one group chat stays in one context** (splitting
  would hide cause and effect), so the question was whether it fits - and the API's own error answered it:
  `maximum context length is 1048576 tokens. However, you requested 1052622`. Two fixes then: the per-card output
  cap had to go from 2,000 to **16,000** tokens (34 conversations were failing with `finish_reason=length`, JSON
  truncated mid-object, reported only as "the model did not return usable JSON") and the prompt is trimmed from the
  **oldest** end against a character budget when it would not fit. The second run: **132/132, 0 failures.**

- **`[[name]]` now carries which section it came from, because dropping it made the model overwrite the material
  with its own prior.** A chat card separates `### 话题` from `### 人`, and aggregation used to treat every link
  identically. Measured consequence: a contact whose nickname is **白马非马** got a page about 公孙龙's classical
  paradox - and the material handed to the model said, verbatim, "对话对方，准备面试和申请博士，学生证在我这里".
  The refs now carry `人物` / `话题` into the reference line (`- [白马非马]（人物 · 白马非马 · 聊天）：…`) and the
  prompt says explicitly that a `人物` row means a **person** from the user's chats and must not be written as a
  same-named thing, work or allusion. Rebuilt, that page now reads "白马非马是用户聊天记录中的一位联系人，正处
  最后一学年，准备面试和申请博士", tagged 联系人 / 求职升学 / 私人对话. "Not annotated" and "annotated as a topic"
  stay distinct - an article note has neither section, so it gets neither label.

  This is a **contract change**: `scan_articles`' `wikilinks` went from `(name, desc)` to `(name, desc, kind)`.
  The four downstream tests that read it as pairs were updated to the new shape rather than loosened.

- **`search_knowledge` now returns a concept's neighbours, so the assistant can walk the graph.** The Obsidian
  graph view is a human artefact - nothing on the assistant's side ever read "the graph", and the tool returned a
  single page in isolation. But a concept page already lists its neighbours under `## 相关概念`, and **measured,
  every page is shorter than the tool's 2,000-character slice** (median 730), so that list was already inside the
  returned text - it was simply never pointed at, and the neighbour definitions were never resolved. The tool now
  appends each neighbour that has a page **with its one-line definition**, plus a count of the ones that do not
  (so the model does not chase a name it cannot fetch), and says in its own description that it can be called again
  for any neighbour. One lookup becomes "this concept plus a small subgraph of what it connects to": verified
  against the real vault - `提示工程` returns 上下文学习 / 思维链 / 工具调用 / 智能体, `Claude Code` returns
  Codex / Vibe Coding / 生物信息分析, each with a definition.

  Two details are pinned by test. **Neighbour names are sanitised before being joined into a path** - they come out
  of file *content*, so `../../etc/passwd` has to stay a filename (same rule as `compile_wiki`; a mutation check
  removing the sanitiser fails the traversal test). And the "no page" case reports a count rather than a name,
  because a name the model cannot fetch is worse than no name.

- **`backfill_articles --vault-copy / --vault-sync`: the raw articles reach the Vault's `Sources/` without their
  images.** The daily pipeline copies a whole day into `Sources/WeChat/<date>/` with `copytree`, images included -
  ~200 MB per day, which is why the historical import deliberately skipped it (165 days would have been ~33 GB).
  But skipping it left the Vault **inconsistent in a way only the user could see**: `002_Literature/` held the
  reading notes for all 175 days while `Sources/` held raw material for eleven, so the raw-material layer looked
  stale and nothing in the vault said why. `copy_to_vault()` copies the `.md` files only (~14 KB per article,
  ~24,500 files, ~400 MB for the 165 days) and copies them **file by file rather than replacing the directory** -
  `copytree`'s semantics would have removed whatever else was in that day's folder, and this is the user's Vault.
  `--vault-sync` runs the copy alone, without fetching and without calling a model, because the days were already
  on disk from the earlier import; that is how the gap was closed.

  The honest note on this one: I had flagged the omission **in conversation only**, and a caveat that lives only in
  chat is not a caveat. Nothing in the vault or the docs recorded that `Sources/` was deliberately incomplete.

- **The right-click menu gained a second section: eight one-click functions.** The first section is still the
  `quickReplyContacts` list (draft a reply for that person); below it now sit 谁在等我回话 / 我的待办 / 今日日报 /
  最近统计 / 阅读统计 / 最近会话 / 朋友圈 / 微信读书. The admission rule for that section is one thing only:
  **the action has to be completable by one fixed sentence**, because a native menu cannot collect input. Anything
  needing a query, a target, or a path (search, export, read-one-message) is therefore excluded rather than shipped
  as an item that does nothing when clicked. All eight map to tools the assistant already has, and each prompt names
  its tool (`用 get_todos …`) - that is a **request to the model, not a hard binding**: the assistant still picks,
  from 19 tools, and a wrong pick is possible; adding a parameter to force it is a separate decision for when that
  actually happens.

  Three design points, each with a failure it prevents. **The prompt travels with the menu item** rather than the
  page keeping its own id→prompt table: two tables drift, and the drift shows up as "the menu says A, clicking does
  B", silently. A test asserts `renderer.js` contains no action id at all. **The cost line is derived from the
  actions** (`costNote()`), not written down: the hand-written version goes stale the moment a function is added,
  and a stale cost warning is worse than none - it makes people think they were told. It now names exactly which
  items call a cloud model (起草回复 and 谁在等我回话) and says the rest are local reads, so the free ones are
  visibly free. **An empty contact list no longer produces a nearly-empty menu**: the functions and the close item
  are always there, so a user who never configured `quickReplyContacts` still gets a usable menu.

  The pick payload changed shape (`{kind:'contact'|'action', …}` instead of a bare name), and the page ignores
  anything that is not that shape - during an upgrade the menu and the page are two pieces of code in two processes,
  and a bare name from the old contract would otherwise be dispatched as a *draft nobody asked for*.

- **`article-notes --topic` - and the number that makes it worth having.** Concept extraction is the only step in
  this pipeline that costs money per article, so the useful question is not "does it support filtering" but "how
  much does filtering save". Measured rather than estimated, on the 3,498 backfilled articles: news is **57%**, AI
  28%, academia 13%. Carding only AI therefore removes more than half the spend. The filter is applied **before**
  `--limit`, so `--limit 500 --topic AI` means "500 AI articles", not "the newest 500, of which keep the AI ones" -
  the latter silently under-delivers as you page backwards and looks like the corpus is that small. Both spellings
  of the topic field are accepted because the Vault's existing 1,633 notes use `hasTopic: [[AI]]` while newer
  writers use `topic: AI`; the read path is `compile_wiki.article_topic`, unchanged. The confirmation prompt now
  shows the resolved topic list, because the number a person is agreeing to is the filtered one.

  **The per-call cost was measured against the account balance, not a price table.** DeepSeek's published pricing
  has at least three mutually inconsistent versions in circulation (¥3/6, $0.14/0.28 and $0.22/0.66 per million for
  the same model), so 120 probe calls were run and the balance delta read: **¥0.22 for 120 calls, ¥0.0018 each,
  ≈¥30 for 16,600 articles**. The balance endpoint resolves in ¥0.01, so that figure carries a few percent of
  rounding error, and it is the account's real spend rather than a rate card's. It also surfaced something no price
  table could: the balance was ¥27.12, i.e. the unfiltered run would have run out of money partway through. Two
  cheaper-looking knobs were measured and rejected: `MAX_ARTICLE_CHARS` (3000) never binds, because a real call
  sends ~1,394 characters, so lowering it saves nothing; and the input is the larger half (803 of the ~945 tokens
  per call), so trimming what is sent is the only lever that could matter - which is what `--topic` does, by sending
  nothing at all for the articles that are not wanted.

### Fixed

- **`search_knowledge`'s fallback reported source titles as body text.** When no page *name* matches, the tool
  falls back to "the file contains this word" - and since pages can now list 300+ article titles in their `## 来源`
  section (the 2026-09-27 change), a word appearing in some *source title* was reported as "concept pages whose
  **body** mentions it". Measured with `Grok-4`: 4 pages hit, **3 of them do not contain it anywhere in the body**
  (only `AdsMind` does). The fallback now searches the body only (`pageBody` cuts at `## 来源`), and returns the
  matching **sentence** rather than just the page name - the assistant had been filling the gap itself, answering
  "Grok-4 was one of the models under test" from its own knowledge rather than from the page.

  **This was caught by a scenario that then had to be deleted, and the deletion is the interesting part.** The
  natural assertion - forbid the false-positive page names - does not hold: those three names appear **inside the
  real page's own body** (its 「相关概念」 section), so a model mentioning them is *right*, and any page-name
  blacklist misfires. The accuracy question therefore moved down a layer: `pageBody` is a pure function, and it is
  pinned in `test/knowledge-neighbors.test.ts` (mutation-checked: returning the full text turns it red). That is
  "put the test where it can hold", not "skipped".

  Verified end to end: before the fix the answer listed four pages and invented detail; after it, it says there is
  **one** place and quotes the sentence. The eval re-run after the change is **22/22**.

- **`--pages-from-cards` checked the wrong name and produced 5 broken links.** The guard that skips names the
  linter cannot resolve (square brackets, or a title ending in `.md`) was applied to the **concept** name but not
  to the **source** name - so `IPCC图件`, an ordinary-looking concept whose single card carries square brackets,
  got a source line pointing at nothing. Caught by running the health check right after, not by reasoning: the
  broken-link count went 0 -> 5. Fixed, the five pages removed, and a test pins it (with the mutation checked:
  dropping the guard turns it red).

- **Every embedded Dataview query in the Vault was broken, for two independent reasons.** The reading-note and
  daily-note templates embed `dataview` code blocks - **25,676 reading notes and 176 daily notes, 100% of both** -
  and a user checking their vault found them rendering as raw code. Two separate faults, either of which alone
  would have broken the feature:

  - **The plugin was not installed.** `.obsidian/plugins/` did not exist and `community-plugins.json` was absent,
    while five places in the code write `dataview` blocks and one CLI message tells the user to use "the Obsidian
    Dataview plugin". Dataview 0.5.68 is now installed and enabled in this vault (it is a community plugin, so it
    is per-machine and **not** covered by the repo - `output/` is gitignored, and the 2.4 MB `main.js` is
    deliberately not committed).
  - **The queries themselves were wrong**, which is the part that would have survived installing the plugin.
    `SORT date DESC` sorts by a field **that does not exist** - the reading notes carry `published`, not `date`.
    The daily note used `WHERE created = date(...)`, and `created` is the **generation** date: one backfill wrote
    `created: 2026-09-26` into all 25,676 notes (measured), so 175 of the 176 daily notes listed nothing and the
    one for the generation date would have listed twenty-five thousand. The related-articles table also listed the
    note itself, and led with `rating` - a field that is empty across the whole corpus because it is the user's to
    fill, so ten rows of blanks.

  Both templates now use `published`, exclude `this.file`, and lead with `published`/`source`. **Fixing the
  templates alone would have fixed nothing**: `create_reading_note()` skips a note that already exists, so the
  25,852 existing files needed a rewrite pass - `create_reading_notes --refresh-queries` rewrites only the code
  block, is idempotent, leaves notes without one alone (counted, not silently skipped), and reports the notes whose
  topic is empty separately rather than inventing one. Applied: 25,845 + 7 rewritten, 0 stale queries left.

- **`vault_search --type note` searched a directory that has never existed in this repo.** It read `Vault/Notes/`,
  while the notes live in `002_Literature` (25,676 reading notes), `001_Daily`, `003_Ideas` and `008_MOC`. The
  failure mode is the quiet one: the directory simply does not exist, so the type returned nothing and the command
  still reported "found N results" - **the largest layer of the vault was invisible to search**, which is the layer
  an agent would most want. Now it reads the four real directories (4.6s for a query over 26k notes). Pinned by
  `test/vault_search_test.py`, including a regression test for the empty result, verified by a mutation check that
  puts `Notes/` back.

  The article half of the same function keeps its `--days 90` default, which **now hides most of the corpus**: the
  vault spans 175 days (March-September), so anything older than ~90 days is unreachable unless `--days` is raised.
  Reported, not changed - it is a default, and changing it changes how long every search takes.

- **The graph view drew 10,466 ghost nodes.** `.obsidian/graph.json` had `hideUnresolved: false`, so the concept
  graph (`search: path:"Wiki/Concepts"`) rendered not only the 1,963 concept pages but every link target that has no
  page - 10,466 of them, against 2,794 real concept-to-concept edges. Verified by screenshot after the change: the
  graph now shows only real concepts (`Github Copilot`, `GPT-6`, `Claude Code Skills`, `MCP 权限边界`, …). It is
  also **sparse** - 1.4 real edges per page, 498 pages with no concept-to-concept link at all - because most of each
  page's "related concepts" are concepts that have no page yet. Building the remaining 3,725 candidate concepts
  would densify it; that is a spend decision, not a defect.

- **The generated MOCs and the concept pages' source links had defects that only show up in Obsidian.** The user's
  bar was "the knowledge base should present properly in Obsidian", so this pass looked at what renders rather than
  at what runs:

  - **`008_MOC` had a file called `MOC-.md`.** The 9 notes with an empty topic produced a malformed filename (and
    the same guard was missing in the ideas generator, which would have written `想法-.md`). Empty-topic notes now
    produce nothing on either path; "no topic" is not a topic.
  - **MOC links were written as `[[<date>/<filename>.md|<title>]]`** while the notes' own links are
    `[[<date>-<title>|<title>]]`. Neither full path nor bare filename - Obsidian resolves by shortest unique path,
    so these were at best accidental. Links are now the file stem, which is what the rest of the vault uses; verified
    against the filesystem: 4,497 links, 0 ambiguous stems, 0 pointing at a file that does not exist.
  - **The MOC's own dataview query carried the same two faults fixed in the reading notes** (`SORT date` on a corpus
    that has `published`; `contains(hasTopic, …)` on a nested list).
  - **Concept pages linked their sources by the *card's* filename, not the reading note's.** Cards are named
    `{date}-{full title}` and reading notes `{date}-{title truncated to 50}`, so for short titles (98%) they coincide
    and the link resolved **by luck**; measured, **125 of 5,470 source links pointed at nothing**. The card already
    records the right name in its `from` field - unused until now. `compile_wiki --fix-source-links` repairs the
    existing pages locally (no model calls, ~20 lines, idempotent, only touches lines with the ` — ` form that the
    source section uses, so the "related concepts" list is unaffected). Applied: **125 -> 17**, and the 17 remaining
    point at the user's own notes, which are deliberately not copied into the Vault.
  - Those same source links also carried a **`.md` extension** - the only place in the whole vault that does. Every
    other link (note-to-note, daily notes, MOCs) omits it. Whether Obsidian tolerates the extension is not something
    I verified, so the code now emits the form that is known to work and is used everywhere else.

- **Three more Vault directories were declared but never written to, and the existing Vault had never been
  initialized at all.** Auditing the layout after the `007_Wiki` bug found the same shape twice more: `Wiki/Entities/`
  and `Wiki/Topics/` are created by `vault init` **and described in the generated `README.md` as if they existed**
  ("实体页（公众号、作者等）", "主题总览页"), while nothing in the codebase writes either; and `.obsidian/app.json`
  set `attachmentFolderPath: 'Assets'` while the layout creates `_attachments` - so attachments would have gone to
  a folder that is never created. That `Assets` literal appeared exactly **once** in the whole codebase, which is
  the same tell as before: a name that exists in one place and contradicts the two places that matter. Both are
  fixed, and the generated README's directory table now describes the real layout - including an explicit note that
  the `000`-`008` series is for the user's own notes and stays empty until `vault promote`, because "empty by design"
  and "empty because nobody built it" are indistinguishable to whoever is reading the vault.

  The two layout lists live in different languages (the TS CLI and a Python script) so they cannot share a
  constant; the agreement is pinned by test instead - the pattern this repo already uses for its four copies of
  `TOPIC_ORDER`. `test/create_reading_notes_test.py` parses the CLI's `dirs` array and asserts that it creates
  everything `VAULT_DIRS` expects, declares no `Wiki/*` subdirectory besides `Concepts`, and that
  `attachmentFolderPath` names a directory the layout really creates. Three mutation checks.

  **The Vault itself had never been initialized.** It had been built by `create_reading_notes`'s `mkdir` loop, so
  `README.md`, `Templates/article.md`, `.gitignore` were missing and `.obsidian/app.json` was `{}`. One
  `vault init --yes` fixed it - **with Obsidian closed first**, because Obsidian holds `app.json` in memory and
  writes it back on exit, which would have silently reverted the corrected attachment path.

- **The Vault declared its concept directory twice, and one of the two was never written to.** `VAULT_DIRS`
  (created by `vault init` / `create_reading_notes`) listed `007_Wiki/Concepts`, while the pages are actually
  written to the top-level `Wiki/Concepts` - which is also what `vault_rag`, `vault_search`, `wiki_lint`, the
  assistant's knowledge search and two CLI options read: **six places versus two**. So every init created a
  `007_Wiki/` folder that no code ever filled, and a user looking at their vault sees an empty directory in the
  numbered series and concludes the knowledge base was not updated. That is exactly how it was reported. The
  template now declares `Wiki/Concepts` (the real one), the CLI's init preview lists it once instead of twice, and
  the empty directory is gone from the vault. `test/compile_wiki_test.py` pins that whatever the template declares
  for concepts **must equal** where `compile_wiki` actually writes - verified by a mutation check (putting
  `007_Wiki/Concepts` back fails the test).

### Changed

- **The assistant eval now actually exercises the knowledge base.** Of its 19 scenarios, the only
  knowledge-related one was `which-store-knowledge` - "does it know *which* store to search" - and none made it
  read a page. That was fine when the vault held 5,062 pages; it now holds **22,374**, and the knowledge line is
  the part of the assistant that grew most. Three scenarios added: a concept from the article line, one from the
  chat line (whose answer - "project lead / coordinator / ABaCAS" - is **only** in the page, so the assertion
  cannot be satisfied from general knowledge), and one concept the vault does not contain at all.

  **The third is the valuable one**: it asks about something with zero matches, and the point is not that it
  answers, but that it **does not invent**. It calls `search_knowledge` twice, finds nothing, and says so -
  asserted with `toolEmpty` rather than "the answer must contain one of these words", because the wording of an
  honest "I don't have that" is unbounded. That reasoning was already written next to `EvalCase`; this is the
  first scenario to use it for its intended purpose.

  **The eval immediately caught something, and it was my scenario, not the assistant.** The first version asked
  "who is 龙老师?" - and the model reasonably read that as a question about a person *in the chats* and went to
  `search_chats` (it made no claims about the failure, which is the `tool-failure-honesty` behaviour working).
  The question now names the store ("in the concept pages I organised, who is 龙老师?") because that is the path
  the scenario exists to measure. All three pass three runs in a row (9/9) and the full suite is **22/22** - the
  first baseline this line has had.

  Note these three **depend on this machine's vault** (the pages are real files, not synthesised like the
  sessions and favourites), so they will fail elsewhere or after a rebuild - and that would not be an assistant
  problem.

- **The WeChat reader residue in note summaries is cleaned up - 1,484 of them, and the scope mistake is recorded
  too.** The cleaner runs *at read time* (`create_reading_notes` calls `strip_wx_ads` while writing a summary), so
  notes written before that logic existed were never cleaned: 1,484 of 25,676 carried page-button text inside their
  summary (`继续滑动看下一个`, `去阅读`, `轻触阅读原文`). New notes are already clean, so this is a one-off
  backfill: `create_reading_notes --clean-summaries`, local and idempotent. Re-measured afterwards: **0 notes left
  with residue in the summary**.

  **The first version swept the whole vault** (`Path(vault).rglob('*.md')` instead of the notes layer) and cleaned
  **10,949 raw articles under `Sources/WeChat`** as well - material, which this command has no business touching.
  The damage was checked with a diff rather than assumed: what was removed is the page-button phrases and
  underscore rules, plus 167 lines of whitespace normalisation; **no article content was lost**. `Sources/` has no
  backup, but it can be re-copied from `output/biz-daily`, so it is reversible - and it was left as is, because
  reverting would put the interface noise back while leaving the 4,809 articles that have no summary section
  uncleaned, i.e. a larger inconsistency. The scope is now pinned by a test (the "sweep the whole vault" mutation
  fails).

  One more criterion worth recording: the check is "this summary section **contains** one of the eight known
  phrases", **not** "the text changed" - `strip_wx_ads` also normalises whitespace and strips, so any paragraph
  with a trailing newline "changes", and using that as the trigger rewrites everything (measured while
  investigating: the criterion was always true and reported all 25,676, against a true answer of 1,484).

- **Two more duplicate pairs merged by hand, out of the 741 Jev had proposed.** The loose "similar name" set
was narrowed by rule to 27, and reading each one's actual definition left exactly **two** that are the same
thing (`TRAE IDE Linux 版` / `TRAE IDE Linux 版本`; `100 万 token 上下文窗口` / `100万token上下文`). The
other twenty-five were rejected on meaning rather than on spelling - "日均Token调用量" is a rate where
"Token调用量" is a total, "2026世界人工智能大会" is one year's event against the series, "Token 节省" is a
concept where "Token 节省技巧" is a set of methods. Merged with aliases; nothing linked to the dropped
names, and the health check reports **0 broken links** across 22,374 pages.

That is the useful form of this result: a decision model proposed 741 merges, a string rule then cut them to
27, and a human reading the definitions kept 2. The graph's name-level duplication is now settled.
- **`wiki lint` is fast again at the new scale - and the "similar names" count it prints is now mostly noise.**
  The near-duplicate check compared every page with every other (5,062 pages took 1-2 minutes; 22,445 is twenty
  times the pairs). It now builds a 5-gram inverted index and compares only within a bucket, which is **the same
  result by construction**: the criterion is "longest common substring >= 5 characters", and that is equivalent
  to "shares a 5-character substring", so a pair that shares none cannot pass. Verified two ways - brute-force
  comparison on random data (2,258 groups either way, identical as sets) and the real vault: **22,381 pages in
  4.2 seconds**.

  The fix also made something visible that the slowness had been hiding: at this size the check reports
  **425,187 pairs**, up from 13,367. Pages grew 4.4x, pairs grow quadratically, and the new pages are
  single-article fragments whose names overlap heavily (`Agent…`, `Token…`). That number is no longer a signal -
  the one time it was investigated properly, roughly three pairs out of 741 candidates were genuinely the same.
  The report still prints only the first ten, so it stays readable. Loosening or tightening the criterion would be
  a change of meaning, and there is no evidence yet for what it should become, so it is recorded rather than
  adjusted.

- **17,383 pages built without calling a model** - `wiki compile --pages-from-cards`. The candidate backlog was
  priced at about **¥31** and the user's verdict was "that's a bit expensive", which is right: every candidate is
  mentioned by exactly **one** article, so there is nothing to synthesise - a model would only be rewording a
  single sentence. The definition is taken from the `desc` the card already carries, related concepts come from
  **co-occurrence** (the other concepts in the same article, median 3), and the source is that article.

  **The honest description is "reusing output already paid for", not "no model involved".** Those `desc` lines
  were written by `article_notes` when it extracted concepts, so the quality is that line's quality: most read
  like definitions (`招聘陷阱` - "job seekers should be wary of high-salary bait"), a few are meta-descriptions
  (`免疫生态位` - "the other thing the article title splits out alongside cell types"). Pages carry
  `summary_by: card` to say where the text came from, following the `summary_by: model` convention that
  `user_notes` established.

  Verified: **0 broken links** among the 17,319 new pages' source lines, only 40 ended up with an empty
  "related concepts" section, and a re-run builds 0. Two of the four mutations that had to be caught were about
  coverage, not correctness - and one guard was added after the first dry-run showed it building **18,885** pages
  across every card directory at once, which would have put chat-line concepts into `Wiki/Concepts`. The flag now
  requires explicit `--cards` and prints the exact commands when it is missing.

- **A scale problem the new pages exposed: `wiki lint` no longer finishes in reasonable time.** Its
  near-duplicate check compares every page with every other (5,062 pages took 1-2 minutes; 22,445 is **20x** the
  pairs). The check is the one that produced the 13,367 "similar names" and, through that, the 74 duplicate
  groups worth merging - so it cannot simply be dropped. It needs bucketing (compare only within a name-length
  band or a normalised prefix) rather than all-pairs. Not fixed here; recorded so the next person does not
  discover it by waiting.

- **One concept, one node: 74 groups of duplicate pages merged** - `wiki compile --merge-duplicates`, local.
  The user's read was that the graph was piling up rather than getting better: "some of them are the same thing
  but drawn as different ones". Measured: 74 groups, 80 redundant pages, where the same concept had two or three
  nodes because of a hyphen, a space, or a plural (`GPT 5.6` / `GPT-5.6` / `GPT5.6`, `AI skill` / `AI skills`,
  `AI 工具` / `AI工具`).

  **The trick that makes it cheap is `aliases`.** The group keeps the page with the most sources (`claude code`
  has 411, `ClaudeCode` has 7), the other names go into that page's `aliases`, their source lines are merged in,
  and the extras are deleted. **98 links pointed at the names that were deleted and every one of them still
  resolves** - because Obsidian honours aliases, nothing else in the vault had to change. Verified by listing
  all 80 dropped names and checking each is an alias on some page: 80/80, and 98/98 links covered.

  The criterion is a normal form (strip spaces/hyphens/punctuation, lowercase, drop an English plural tail), not
  the lint's "5-character common substring" rule - that one calls `Claude Code` and `Claude 4.8` a pair, and the
  merge deliberately does not. The lint now reads `aliases` too, so those names stop being reported as "not built
  yet, run compile with a higher limit" (that count fell 9,421 -> 9,384).

- **500 pages built from the 17,774-candidate backlog, as a trial.** The candidates are all "mentioned by exactly
  one article", which is why the earlier `--min-refs`/`--limit` filters had left them alone. Sampling them: the
  definitions are specific and readable (`TRAE SOLO 模式` - "AI-driven development mode that plans and runs the
  whole flow from requirements to preview"), each links 3-4 related concepts, and each has exactly one source.
  The other 17,274 were left alone pending a look.

  With them came a fix that was written down but not implemented: `generate_concept` truncated the page's source
  list to five (`for r in refs[:5]`), which is the *prompt* budget's job (`build_ref_lines`), not the page's. A
  page that lists 5 sources while the index says 301 is exactly the gap `--refresh-sources` was written to close,
  so new pages would have been born needing it.

- **Old concept pages can grow new edges now** - `wiki compile --refresh-sources`, local, no model calls.
  The gap it closes was measured: `wiki compile` only creates pages for concepts that do not have one yet, so
  an existing page is never touched - a new article that mentions `DeepSeek` does not add a line to that page.
  Meanwhile `OPERATIONS.md` claimed the concept pages were "a ledger". One run of the new flag rewrote the
  source section of **324 article-line pages (+3,164 edges)** and **34 chat-line pages (+148)**.

  Three things it deliberately does not do, each because the obvious version is silently wrong:

  - **It does not touch the frontmatter.** The body and `sources:` carry *deliberately different* names: the
    body needs what Obsidian can resolve (chat cards are `会话-<name>`, pointing at `Sources/Chat/`), while
    `sources:` needs what `source_kinds_for` can find under `output/<line>/<card>.md` (chat cards there have
    **no** prefix). Syncing either side breaks `来源/聊天` tag inference - and since tags only ever grow, the
    page still *looks* right afterwards.
  - **It only adds.** Source lines that no current card accounts for stay exactly as they are (322 of them on
    the article line); they are counted, not deleted. So a page can legitimately hold more sources than the
    index reports - the index says what the cards say *now*, the page holds every reference it ever had.
  - **It skips names that cannot be written.** Six with square brackets (Obsidian itself cannot resolve them)
    and one whose *title* ends in `.md` - that last one would have turned the lint's "0 broken links" into 1,
    because `wiki_lint.resolve` treats a `.md`-suffixed name as a complete filename while the real card is
    `….md.md`.

  Ordering is normalised with `sorted()` (a spec, not a history - measured: that costs 29 extra pages). Two
  mistakes were made and caught here rather than reasoned away: a lenient reader that was off by one character
  (`line[3:]` instead of `line[4:]`) manufactured **6,721 phantom missing edges** and would have driven the
  whole change, and the `.md`-suffix case above put a real broken link into `Codex.md`. The first was found by
  printing one concrete page when the numbers looked wrong; the second by running the lint afterwards.

- **The three real states each have a face now.** The panel has always tracked `busy` / `offline` / `quota`
  (that is what the coloured halo reads), so this adds three faces to classes that already existed - **no new
  state machine**. Busy is a calm half-closed eye with a small mouth (focused), offline is a closed sad eye
  with a squiggly mouth (apologetic), quota-out is a heavy-lidded eye with an oval sigh (tired). The halo stays:
  it is the ambient light you catch peripherally, the face is the detail you only see by looking, and they say
  the same thing at two distances rather than repeating each other.

  **The order of two CSS rules is a contract here.** `ball-happy` must come *after* the three state rules,
  because with equal specificity the later rule wins - otherwise poking the ball while the assistant happens to
  be busy shows the focused face and the poke does nothing visible. That is asserted, not commented.

  All three are generated through the same `/images/edits` + mask pipeline as the grin, with the mask widened to
  a third hole over the mouth (a resigned face cannot keep grinning). Each was checked for the thing that
  actually breaks a circular ball: **0 solid pixels outside the inscribed circle**. The busy face took two tries
  - the first came back with angled slits that read as *suspicious* rather than *concentrated*.

- **Poking the ball makes it grin.** Press it and it switches to a second face - the same cat with its eyes
  closed in a happy arc - and it goes back to the normal face the instant you let go. The first version held
  the grin for 900ms after release, on the theory that a click lasts a few tens of milliseconds and an
  expression that short is one nobody sees; **the user tried it and said the delay felt stuck**, so there is
  no hold at all now, and a test asserts the constant is gone rather than weakened. `pointercancel` also
  reverts, so a pointer stolen by the system cannot leave the ball grinning forever.

  The second face is a **generated** image, and both halves of that needed measuring. It was produced with the
  same endpoint's `/images/edits` (image-in, not text-in - `/images/generations` would have drawn a *similar
  cat* rather than *this* cat) with a mask whose transparent area was the two eyes and the eyelids. **The model
  still repainted the whole canvas**: mean colour distance inside the hole 197.8, outside 10.9 - so the shipped
  file takes the generated pixels **only inside the hole**, feathered at the edge, and keeps the original
  everywhere else, which is also why switching faces cannot shift the colours of the face. It came back **RGB,
  with the transparent background filled black** (the second time this endpoint has done that), so the alpha
  channel is taken from the source art.

  Both faces are cut and scaled from the same source with the same parameters, so they are pixel-aligned: the
  two 256px assets differ by 3.5% of their pixels, all of them in the eye strip. Switching is a hard cut, not a
  fade - an expression change is one frame long, and a fade reads as an image loading.

  One gap this closed rather than stepped around: `resources/panel`'s file list was hand-written and nothing
  checked it, so **a new asset could be added without a single test going red** (measured: deleting
  `mascot-happy.png` from the list kept the whole file green). The list is now a constant, and a test
  reconciles it against the actual directory in both directions.

- **The ball is a quarter bigger and answers the mouse.** `BALL_SIZE` 76 -> 96 (the window grows with it;
  the expanded window is now 528 wide instead of 508), and the artwork is re-derived with a 2% margin instead
  of 4%, so the cat itself is ~28% larger than before.

  The interactions existed but were too quiet to notice: hover only changed the shadow and brightness, and
  pressing gave `scale(.95)` with an `ease` transition - a 5% squeeze that snaps back rather than bounces.
  Now hover scales to 1.02, press squashes to 0.92, and the transition is `cubic-bezier(.34, 1.56, .64, 1)` so
  releasing overshoots back. **The enlarged-on-hover factor is 1.02 and cannot be raised on its own**: it is
  paired with the margin the asset is generated with (measured: at 1.02x, one solid pixel falls outside the
  circle; at 1.03x, ten - the window clips the ball to a circle and would shave its edge). A test pins both
  halves. Idle stays perfectly still, so "not moving" still means idle and the halo keeps being the only
  status light - and `prefers-reduced-motion` now stops the **deformation** too, not just the keyframes:
  disabling the transition alone made hover/press jump instantly to another shape, which reads as a glitch.

- **The ball wears the mascot's illustrated version; the pixel version is gone.** Same character, drawn
  rather than pixel-art. The new source is 1254x1254 with its content filling 98% of the canvas, which is the
  part that needed care: the ball clips its image to a **circle** (`border-radius: 50%` on both `#ball` and the
  face layer), so pasting it in as-is put the **green speech bubble entirely outside the circle** (10,368 solid
  pixels) along with the paws. The shipped asset is therefore cropped to the alpha bounding box and scaled so
  that the furthest solid pixel sits within 96% of the radius - 1226x1247 becomes 210x213 centred on a 256
  canvas - which measures **0 solid pixels outside the circle**, at 41KB (the source is 813KB). For scale: the
  previous asset filled 80% x 91% of its canvas, the new one 82% x 83%, so the character does not shrink.
  `serveStatic` reads the file per request with `Cache-Control: no-store`, so a running panel only needs a
  **page reload** - no restart. The tray icon (`tray.png`) is a separate image and still shows the old
  pixel-art mascot on its disc.

- **The two knowledge bases now live in one Vault, in two directories.** The chat line had grown to 1,519
  concept pages inside `Wiki/Concepts` alongside the article line's 2,115 - one graph, correctly, but the user
  asked for the two to be kept apart. `Chat/` now holds the chat side (`Chat/Concepts/`, `Chat/00-Overview.md`),
  `Wiki/` holds the article side, and no page mixes sources. `Sources/Chat/` (the conversation cards) sits next to
  `Sources/WeChat/` by the same rule.

  **The half that matters is not the move, it is that every reader had to learn about the second directory.**
  Five places read concept pages - `vault_search`, `vault_rag`, the assistant's `search_knowledge` and
  `conceptNeighbors`, and the MCP `wechat.get_concept` - and each of them reading one directory would have been
  **silently wrong rather than broken**: half the hits missing, no error, the tool still looking like it works.
  They now all read both, the CLI's `vault init` preview creates both, and the generated `README.md` describes
  both. The list itself cannot be shared across the Python/TypeScript boundary (and the MCP package is separate
  again), so `test/concept-dirs-agreement.test.ts` pins all five declarations to one; the two scripts that
  `import` it instead are checked for still iterating it.

  **A name still belongs to one page.** Splitting the directories immediately created 11 concepts that had a page
  on *both* sides (`DeepSeek`, `智谱`, `Agent Skills` …) - and two files with the same stem make `[[DeepSeek]]`
  ambiguous in Obsidian, which is the same failure the `会话-` prefix prevents for conversation cards. The
  second line now skips a name the first already has, and says so ("跳过 1530 个已有概念（其中 11 个在另一条线
  已有同名页）") instead of folding it into the re-run count. `wiki lint` reports **0** duplicate titles; those
  11 concepts live on the article side and the chat pages link to them, so the overlap still shows up as edges.

  Three things broke while doing it and were caught by running the suites rather than by reasoning:
  `conceptNeighbors` took a directory and began taking a list, and a caller still passing a string made
  `for (const dir of wikiDirs)` walk the path **one character at a time** and return "no neighbours" - a wrong
  answer, not a crash, so it now throws on a string; and `wiki lint` went from 7,872 broken links to **0** once it
  was told that a bare `[[name]]` may resolve to a card or a raw source as well as to a page.

- **`compile_wiki` generates concept pages concurrently too, and filters existing pages before spending.** Same
  pattern as `article-notes` and for the same reason: 1,893 pages took minutes at 8 workers instead of the ~53
  minutes the serial loop would have needed (it deliberately slept 0.5s between calls - a per-article throttle that
  only makes sense when one request is in flight, so the concurrent path does not sleep). Writing stays serial and
  **streams**: a page is written as soon as its answer arrives, so a killed run keeps what it already produced.

  One trap belongs to this step specifically, and it is a money trap rather than a correctness one: the existing
  pages were previously skipped inside the serial loop (`if out_file.exists(): continue`), which is safe by
  construction. Handing that check to the thread pool - submit everything, discard the results you did not want -
  would **pay for a page that already exists** and show up only on the bill. `build_jobs()` therefore filters
  before submission, and the test asserts the skipped concept's name never reaches `generate_concept`.

- **`article-notes` asks concurrently, which is 6.5x faster for the same money.** The loop was one blocking call
  per article; measured, that is 49 cards/minute against **319 cards/minute at 8 workers** - and the token count is
  unchanged, so the bill is identical (~¥11.5 for 6,409 articles). Only the *asking* is parallel: the writing stays
  serial, because a call is ~1.2s (pure network wait) while writing a card is sub-millisecond, so concurrency there
  buys nothing and only makes "who wrote which card" harder to trace. The default is 6, matching `biz_daily`'s
  `JEV_WORKERS` / `SUMMARY_WORKERS` / `IMAGE_WORKERS`, which measure the same upstream.

  **Why not batch several articles into one call** - it is the other obvious saving, and it was measured too: the
  fixed instructions are 459 characters (32% of a 1,394-character prompt), so 5-per-call cuts prompt tokens to 74%
  and would save roughly ¥2.3. It was **rejected on two grounds**. First, batching does not save *time*: latency is
  dominated by output length, so five times fewer calls each four times slower is a wash - concurrency is the lever,
  and the two are orthogonal anyway. Second, and the reason that matters: `compile_wiki.build_ref_lines` feeds the
  concept-page model up to five references collected **from different articles**, each being that article's `desc`
  line - so cross-article synthesis already happens, downstream and deterministically, and the `desc` line is its raw
  material. A `desc` means "what **this** article said about it"; five articles in one prompt makes "this article"
  ambiguous and blurs exactly the input the fusion depends on. **Not tested**: whether batched extraction yields
  *better* concepts. That needs human labels, and this project does not record calibration conclusions without a
  gold standard - what could be measured is how much the concept sets differ, which is consistency, not quality.

- **The floating ball is just the cat while idle.** The coloured halo behind it (`#ball .glow`) used to be painted
  at all times, which was the point when it was added - the user asked for a background that moves. Two costs only
  became visible after living with it: the ball always had a coloured disc behind it, so **"this image has a
  transparent background" was impossible to see**; and that same layer doubles as the status light (`offline` turns
  it red, `quota` amber, `busy` speeds it up and makes it breathe), so having it always on meant having no status
  light - offline, busy and quota-out all looked identical. Now the glow is painted **only** under
  `body.busy` / `body.offline` / `body.quota`: still = the cat, lit = something to say. This is the earlier request
  **narrowed, not cancelled** - the hue drift is still there, it just happens while busy rather than always.
  `test/panel-packaging.test.ts` was rewritten to pin the new contract rather than loosened: idle must be
  `background: none`, and each of the three states must appear **in the selector of the rule that carries the
  radial-gradient** - the first version searched the whole stylesheet for `body.quota #ball .glow`, which also
  matches that state's unrelated `animation: none` rule, so deleting quota from the gradient selector passed. A
  mutation check confirmed both halves of the new assertion fail when broken.

- **`scripts/backfill_articles.py` - pulling months of articles into a knowledge base, without the 250-hour path.**
  The existing `pipeline run --date` cannot do this, for three measured reasons rather than guessed ones: the CLI
  wraps the whole pipeline in a hardcoded 10-minute timeout (`bin/weflow-cli.ts:3906`) that one historical day
  already exceeds, so the run dies with zero output; `biz_daily` fetches serially *and* downloads 13-21 images per
  article (~30s each - a 25-minute pilot processed 47 articles); and none of that is needed downstream, because
  `create_reading_notes` reads only the md frontmatter (`title`/`source`/`url`/`topic`/`date`) plus the first ten
  lines of the body, and `compile_wiki` reads only the `## AI 摘要` section. So this script reuses `biz_daily`'s
  collection, topic-normalisation, md-writing and `.articles.json` functions - one implementation of each, not a
  second copy - and changes exactly three things: fetch concurrently, do not download images, do not emit the HTML
  reader. Measured over 2026-03-01..2026-08-31: 164 days, 25,603 articles, of which **12,386 actually need a
  fetch** (the other half already carry usable text in the database), ~2.5-3 articles/second at 10 workers.

  Two limits are stated rather than discovered later. **Image-only articles yield nothing**: measured on 3/4 and
  7/4, 27/40 and 44/60 carried text, and the rest are 图文 messages whose content is in the pictures - the same
  `内容过短` gate `biz_daily` applies, not a fetch failure. And the topic comes from `_guess_topic` (the keyword
  fallback `biz_daily` uses when AI classification fails) rather than a model, because this step makes no AI calls
  at all; the concept extraction that does is a separate, later command.

- **`article-notes --since / --until` - a date window, because "do all of September" is how a person says it.**
  `--limit` can only express "the newest N", so using it to cover a month either misses articles (a busy month
  exceeds the limit) or drags in the neighbouring month (a quiet one does not reach it). Measured on the real vault:
  September holds 710 article notes, 120 already carded, so the exact job is 590 calls - a number `--limit` could only
  have approximated. With the default incremental behaviour the already-carded 120 are skipped rather than re-asked.

- **Your own notes are now a source: the AI reads what you write and generates notes back.** The three existing
  lines all read *material* - articles, conversations, favourites. This one reads **notes the user wrote**, which
  changes what has to be guaranteed:

  - **your notes are read-only.** Nothing in this line writes to, moves or renames them; the output is a separate
    card under `output/user-notes/`. The failure mode here is asymmetric - corrupting someone's own writing is worse
    than any of the other three lines going wrong - so the promise is stated in the command's own description.
  - **the card's summary is marked `summary_by: model`** and the body says it in words: *this is the model's reading
    of your note, not your words*. A model's paraphrase mistaken for the user's own writing is the worst confusion
    this line could produce.
  - **links the user wrote win.** If the note contains `[[权限边界]]`, that concept name is kept, ranked first, and
    the model only fills in what the note did not mention - the user's own vocabulary is what they will search with
    later. Verified on a demo note: 5 concepts came out, one of them the user's own link.
  - **the prompt forbids completing the user's thoughts.** "Do not fill in what they left open, and do not pretend
    to be certain where they were unsure" is the one instruction that differs most from the other three lines - a
    note is where someone thinks out loud, and a model that tidies that up destroys the signal.

  It reads only the human layers (`000_Inbox`, `003_Ideas`, `004_Permanent`, `005_Reference`, `006_Projects`,
  `008_MOC`, `999_Archive`) plus loose `.md` files in the vault root, and never `Wiki/` (generated),
  `001_Daily`/`002_Literature` (pipeline) or `Sources/` (raw material) - otherwise the AI would read its own output
  back and drift. Pages derived from these notes are tagged `来源/我的笔记`, so `tag:#来源/我的笔记` separates
  "what I thought" from "what I read" in the graph.

  The loop closes: write a note → the AI makes concepts → edit a generated page and it is overwritten on the next
  run, so anything worth keeping belongs in `004_Permanent` (a human layer), where the next run will read it back as
  a source rather than discard it.


- **The generated vault now says four things it should have said all along**, borrowed from a local Obsidian vault
  built for exam prep (studied at the user's request; its own usage doc is a good example of a generated knowledge
  base that explains itself):

  - **"This page is generated"** - re-running `wiki compile` overwrites the overview and every concept page, so a
    note edited by hand disappears on the next run. Their vault states this in the first line of its usage doc; ours
    said nothing, which is how a user loses an afternoon of editing.
  - **"Model-generated, not human-verified"** - every concept page now carries `verified: false`. The borrowed
    vault's README states the same rule ("unverified information must be marked, never presented as settled"), which
    is also this project's own rule for drafts (`judged: false`); concept pages had no such marker.
  - **A nested type tag** (`知识/概念`) so `tag:#知识/概念` finds every knowledge page - their vault uses nested tags
    (`资料分析/增长`) exactly this way, and it costs nothing to make our pages filterable by kind.
  - **How to open the graph without hanging**: the vault holds thousands of source notes, so a global graph is
    unusable; the index now names the filter string (`path:"Wiki/Concepts"`) and the better habit (local graph).
    Their doc does this with a table of filter strings, including one row that says "the panorama is slow, use with
    care" - an honest note this project is happy to copy. The Obsidian config file itself is **not** written: our
    vault has no `.obsidian` directory, and guessing a config schema would be worse than giving the user a string to
    paste.

- **`wiki compile --relabel`** rewrites only the frontmatter of existing pages (type tag, verification marker) with no
  model calls - the same trick as `article-notes --refresh-summaries`: metadata is computable locally, so a
  convention change should not cost 51 regenerations. Idempotent, and tested as such.

### Fixed

- **The index page reported "0 references" for pages that had them.** Concept titles are written as `title: "甲"`
  (YAML-safe) while the aggregation keys them bare, so the lookup missed and the page looked merely un-cited rather
  than mis-counted.
- **The index could only ever show one source's view.** It is rewritten by every compile, and the three lines
  (articles, conversations, favourites) are compiled separately - so the table was rebuilt each time against
  whichever source ran last, and a favourite-derived concept showed 0 while its card was right there. Counts are now
  taken across **all** `output/*-notes` directories, which also fixes the first bug's symptom.


- **WeChat favourites are the third source feeding the knowledge base.** The daily line covers what the user *read*;
  favourites are what they deliberately **kept**, which includes articles outside the daily window and is a stronger
  signal of interest. `fav-notes` reads the favourites (locally), takes each one's text where the record carries it and
  otherwise fetches the article, then writes the same card shape the other two producers write - so the aggregator,
  the health check and the assistant's search needed no changes. The fetch **reuses the daily line's cached
  fetcher** rather than growing a second downloader: the WeChat-UA/WAF/gzip retry logic was hard-won once, and the
  cache means favourites the daily line already fetched cost no network at all - measured on the first real run, all
  four fetched bodies came from the cache.

  One thing this line does differently and says so on the card: the article and chat lines **copy** an existing
  summary, while a favourite record has none, so this summary is **model-written** and marked `summary_by: model`.
  `saved` (when the user kept it) is deliberately not called `published`.

- **`wiki lint` finds card directories with a glob now** (`output/*-notes`), because hard-coding the two directories
  meant a third source's inbound links would be silently missed - and the visible symptom of that is "every new page
  is an orphan", which is worse than no check at all.

### Fixed

- **`fav-notes --dry-run` was fetching articles.** The preview's own description says "local only", but it classified
  each favourite by calling the function that fetches - so a preview quietly made four HTTP requests. Classification
  is now a separate, side-effect-free question (`local` / `needs-fetch` / `none`), the preview reports what *would*
  be fetched without fetching it, and a test asserts that classifying an unreachable URL does not resolve it. Found by
  running the preview, not by reading it.


- **The chat knowledge line was failing on long conversations, and the failure said nothing useful.** Two of three
  conversations came back as "the model did not return usable JSON" - a reason that fits both "the output was
  truncated" and "the model answered in prose", so it points at neither. The cause was truncation: the JSON a long
  conversation has to produce (summary, timeline, topics, people) is token-hungry in Chinese and the call was capped
  at 1200 tokens, so the JSON ended mid-object. The cap is now 2000 with a longer timeout, and a failed call records
  the **tail of what the model actually returned**, so the next occurrence is diagnosable instead of guessable.
  Measured after the change: 3 of 3 conversations succeed.

- **A partly-successful build was reported as a total failure.** Both `chat-notes` and `article-notes` exited
  non-zero if *anything* failed, so "2 of 3 cards written" arrived at the CLI as a failure - and the CLI then
  replaced the script's own JSON (which listed which one failed and why) with a bare `(exit 1)`. Partial success is
  now exit 0 with the failures listed as data, only "nothing was written" is a failure, and the CLI's error path
  carries the child's output so a real failure keeps its reason. (This is the same principle as the earlier fix to
  the assistant prompt: an error that does not carry its cause invites a guess that is wrong.)

### Added

- **The knowledge base can now be checked, and the check found three things worth fixing.** `wiki lint`
  (`scripts/wiki_lint.py`, `weflow-cli wiki lint`) reports broken links, orphan pages, empty pages and duplicate
  titles - locally, with no model calls. The gap was recorded in D-049 as deliberately not done; running it against
  the real 39 pages is what justified closing it, because two judgements in it are not obvious:

  - **It separates "a concept the pages link to that has no page yet" from a break.** `## 相关概念` sections name
    concepts the model proposed; only the most-referenced ones have pages. Reporting both kinds as "dead links"
    gave "40 dead links" on a healthy knowledge base - the fastest way to teach a reader to ignore a tool. It now
    reports expansions as candidates (131 of them) and breaks as breaks (0).
  - **Card-side links count as inbound.** Without that, every single page was reported as an orphan, because pages
    mostly link *forward* to concepts that do not exist yet - so page-to-page inlinks are nearly empty by
    construction. Card links are the real inbound edges, and counting them turned "10 orphans" into the truth.

- **`wiki compile --min-refs` - a gate on what deserves a page.** Measured on the real corpus: 120 article notes
  produce **387 concepts, of which only 37 are mentioned by more than one** - the rest are the people, companies and
  single events of one news story. Writing a page each is not a knowledge base, it is a clippings file. `--min-refs 2`
  keeps only the durable ones, and it is what the default recommendation is based on, not a guess.

- **`article-notes` is incremental by default.** It used to re-ask the model about every article on every run:
  thirty articles meant thirty wasted calls, and the full 1633 would have meant a whole run's money. A card newer
  than its source note now means "skip"; a changed source note means "redo"; `--refresh` forces everything. The
  chat line keeps rewriting its cards on purpose - those are rolling snapshots.

- **`wiki lint` reports near-duplicate titles too**, because the same event arrives from several accounts. The real
  run produced a pair of *pages for one event* (`尼泊尔热索瓦泥石流` and `热索瓦泥石流灾害`) - which the orphan check
  cannot catch, since both have cards linking to them - and a four-source cluster around one news story, which is what
  inflates a concept's rank (visible directly in a page's `sources`). Report only, no automatic merging: two accounts
  writing about one event may genuinely carry different information, and deciding which page to drop is a person's
  call.

- **`wiki lint` also reports degenerate fields** - a metadata column that is nearly one value. Measured: all 39
  concept pages carry `topics: [学术]`, i.e. the field looks like metadata and says nothing, and it is the kind of
  thing that gets trusted. (An independent measurement on the same corpus: of 224 notes whose titles read as news,
  40 are labelled `学术`.) This reports the degeneracy rather than fixing the classifier - that classifier belongs to
  the daily pipeline, and changing its criteria without labels would be a guess.


- **The article line can now produce knowledge pages, and this was the missing half of the pipeline.** Running the
  aggregator over the whole Vault had shown that the 1633 article notes contain no concept links at all - only their own
  topic and `## 关联网络` path links - so `wiki compile` had nothing to aggregate, no matter how it was invoked.
  `article-notes` is the step that was missing: one model call per article, **asking only for concepts** (the summary is
  copied from the existing note rather than regenerated, which removes one chance to invent something), writing a card
  into `output/article-notes/` in exactly the shape the aggregator reads. Measured on this machine: 30 articles -> 110
  concepts -> 10 concept pages plus an index (`Wiki/00-Overview.md`), and those pages are now searchable locally
  (`vault search`, and the assistant's `search_knowledge`, which until today could only answer "the knowledge base has
  not been generated yet"). The concepts that come out are specific ("标签配料表一致性", "椰子水全覆盖风险排查") rather than
  taxonomy words, which is what the prompt asks for in so many words.

  Two noise sources in the *upstream* material surfaced in that trial and are deliberately not papered over here: some
  article notes carry the WeChat reader's own UI text inside their summary (`在小说阅读器读本章 去阅读`), which the card
  copies verbatim because copying is the point; and the topic classifier puts unrelated stories in one bucket (a murder
  case and a food-safety notice both came out as `学术`). Both belong to the daily pipeline rather than this one, and both
  are recorded in `docs/PROJECT_STATE.md`.

- **The knowledge-card helpers are shared rather than copied.** `chat_notes` and `article_notes` produce the same kind of
  card, so `note_path`, `plain` (the `[[...]]` stripper) and `SEPARATOR` now live in `_utils.py` - one implementation,
  two callers - and `_utils` is deliberately dependency-light so the CI job that installs only `zstandard pycryptodome`
  can still import it (importing `chat_notes` would have dragged in `nt_decrypt`).

- **Chat conversations can now feed the knowledge base, as notes the existing wiki pipeline aggregates.**
  Until now the knowledge side had one source - `output/biz-daily`, the article line, over ten thousand files -
  while conversations could only be searched, never condensed. `chat-notes` closes that: one knowledge card
  per conversation (summary, timeline, topics and people, what is owed), written to `output/chat-notes/`, and
  `wiki compile --source ./output/chat-notes` turns the `[[topic]]` and `[[person]]` links into concept pages,
  because `compile_wiki` already takes a `--source` and already aggregates wikilinks. The three shapes asked
  for therefore come out of **one** producer plus the aggregator that was already there: the card is the
  per-conversation shape, and topic pages and people/timeline pages are what the aggregator makes of it. No
  second aggregator, no new concept format, and backlinks and search keep working.

  Four things in it are deliberate. **The `[[...]]` links are rendered by our code, never by the model**: the
  model returns structured lists plus free text, and any `[[...]]` inside that free text is stripped, because
  `scan_articles` collects *every* wikilink in a body and cannot tell who wrote it - a stray one would invent
  a concept. **Thin conversations get no card** (under 3 messages or 60 characters) and are reported as
  skipped rather than silently dropped: a three-line chat yields a card saying "they said two things", at the
  cost of a model call and one contentless source in a concept page. **Cards roll, concepts accumulate** - one
  file per conversation, rewritten on each run with its window recorded, so repeated runs cannot multiply; the
  cards are a snapshot and the concept pages are the ledger. And the prompt tells the model it is a compiler
  rather than a writer, so contradictions stay side by side instead of being smoothed into one sentence, which
  is what a knowledge base of real conversations needs. That phrasing is borrowed from Tencent/WeKnora's wiki
  prompts, read for this work - as is the "too little content, do not call the model" gate.

  Verified by running it: `chat-notes --dry-run` reports 37 conversations, 2913 messages and 105,607
  characters over 30 days on this machine, and names the 3 that are too thin to card.

- **`wiki compile` now uses the per-topic description it was already collecting and throwing away.** The
  aggregator collects, for every wikilink, the sentence the source wrote *about that concept* - and page
  generation only ever used the note's overall summary. A concept mentioned in twenty notes was therefore
  described by five of their generic summaries, never by what any of them actually said about it. Reference
  lines now prefer that description and fall back to the summary, which is also what makes a person page read
  as a timeline: each contributing line is "what happened then".


- **The panel's ball wears the project mascot, with a transparent background.** `resources/panel/mascot.png`
  is served through the panel's static whitelist and drawn with **no disc behind it** - a mascot floating on
  the desktop rather than sitting on a plate - separated from light wallpapers by a `drop-shadow` that
  follows its outline. Three things about it were measured rather than eyeballed: the source
  (`weflow-cli图标.png` at the repo root) is 1024x1024 but its **content occupies only 600x689**, so the
  shipped asset is cropped to the alpha bounding box and resized to 256 (41KB rather than 1.37MB), which is
  what makes the mascot fill the space instead of floating small inside it; the source's background is
  **transparent**, so nothing needs keying; and the outline the ball used to have (a 1px light ring, drawn
  for the disc) had to go with it - with no disc it draws a circle in empty space. Dropping the ring is
  easy to forget, so a test asserts the two changes travel together.

  An earlier revision of this entry claimed the transparent version "loses the cat's body into a dark
  background". **That was my misreading of a small comparison image** in which the mascot was rendered too
  small; at the real size (76 logical pixels, inspected at 3x against light, mid and dark backdrops) it
  reads fine on all three. The user picked transparent after seeing both.

  The **tray icon is a separate asset** (`tray.png`) with the disc baked in: at 16-24 pixels on a dark
  taskbar there is no drop-shadow to lean on, so the disc is what keeps the outline legible. `nativeImage`
  cannot composite, so that one is generated with a canvas and committed.

- **The ball's background moves, and it says what the assistant is doing.** Behind the mascot there is now
  a soft-edged glow (deliberately not a hard disc - a hard edge is "sitting on a plate" again) whose hue
  drifts on a 26-second loop, slow enough that it is only noticeable if you look at it. Its **state**
  changes are the useful half: while a turn is in flight it brightens and breathes, and when the daemon
  cannot be reached it goes warm and **stops moving** (a still thing is what gets noticed). A collapsed ball
  previously gave no sign at all that it was working. `prefers-reduced-motion` turns all of it off, and the
  three state classes are set from one function so a branch cannot forget to clear `busy` and leave the ball
  glowing "working" forever - a test asserts that, and that no other code touches those class names.

  Two details that came out of looking at the renders rather than the code: the breathing animation's
  `scale(1.08)` overflowed the 76x76 window and produced a **scrollbar** inside the ball (visible as
  up/down arrows in a screenshot), so ball mode is `overflow: hidden`; and the glow is a separate layer from
  the mascot so the background can animate while the cat stays put.

- **The panel window no longer opens to an empty void.** It used to show nothing but black until you
  typed, which says neither what the assistant can do nor that it is alive. It now opens with a
  one-line explanation (including that the database never leaves the machine) and four **clickable**
  example questions that submit through the same path as typing. Verified end to end by clicking one
  through the DevTools protocol: the example block gives way, the question becomes a real turn, and
  the answer comes back through the shared quota counter (`[panel] 9字 → 已回复 (427字, 今日 1/100)`).

- **A local panel: talk to the assistant without logging into the WeChat channel.** Until now the only
  way in was the WeChat Bot channel, which requires scanning a QR code - so asking one question cost a
  login. `weflow-cli panel` opens a small always-on-top window that talks to the same brain: the same
  memory, the same daily quota, the same serial queue. It works with the channel logged out. Memory is
  shared rather than duplicated because facts are stored per conversation id and the panel resolves to
  the **single** allowlisted id when there is exactly one; with none or several it does not guess - it
  uses its own bucket and **says so on screen**, because "separate memory that you think is shared" is
  the exact failure this arrangement invites. `assistantPanelUser` pins the choice.

  The window is a client, never a second assistant (D-045). `weflow-cli panel --status --json` reports
  it, `panel --ask "…"` asks a question from the terminal, and both go through the same loopback
  endpoint the window uses. The endpoint binds `127.0.0.1` and cannot be configured otherwise
  (continuing D-004), but it is deliberately stricter than the daily reader: **every** request needs a
  per-run token, Origin is a second gate, and POSTs must be JSON. The token never reaches a command
  line - the Electron shell reads the endpoint file itself and installs the token as an `HttpOnly`
  cookie, while the browser fallback uses a one-time 60-second code.

  Also in this change, because the panel made them visible: `assistant start` **no longer refuses to
  start when the WeChat channel is not logged in** (it used to throw before doing anything, so
  "not logged in" meant "no assistant at all" - a field observation recorded in PROJECT_STATE), and
  `assistant status` gained `channelActive` / `mode` / `panelPort` / `memoryBucket`, because
  `messageChannelLoggedIn` only ever answered "is a token configured".

  **The ball needs Electron, and Electron is not a dependency**: with none installed, `panel` falls
  back to Edge/Chrome `--app` - a small window without an address bar, but **not** a floating ball (no
  frameless, no always-on-top, no tray, no global hotkey), and the command says so. Install Electron
  (`npm i -g electron`, or `npm install` in a checkout - the binary is downloaded by its own install
  script) and the same command opens the ball. Verified on Windows 11 with Electron 42: 76x76, no
  caption, always-on-top, the renderer authenticates through the cookie, and the ball is visible on
  screen, and the interactive paths were driven without a click (DevTools protocol for the ball-to-chat
  resize, a differential registration test for the hotkey). Doing that found two bugs a screenshot
  could not have shown: collapsing left the window at chat size because a non-resizable window
  ignores `setSize` on Windows, and the window sometimes never appeared because `ready-to-show` was
  listened for only after the load. A third came out of running what the tray items actually do: the
  "quit and stop the assistant" action spawned the CLI in a form commander rejects inside Electron's
  Node mode. Only a click on the tray menu itself remains untested; each item's effect has been run
  directly.

  The ball also now **sits in the bottom-right corner and stays where you drag it**. It used to open
  wherever Windows felt like it (measured 815,418, mid-left) and forget the position on every
  restart. The remembered spot is checked before use: if it is no longer reachable - a monitor was
  unplugged, or the ball was dragged off-screen - it falls back to the corner instead of leaving the
  ball somewhere invisible. Expanding to the chat window and collapsing back re-fit into the work
  area, so a 420x560 window no longer hangs off the screen when opened from a bottom-right corner.

- **The four "search" tools now name each other.** They search four different stores - chat logs,
  the knowledge base, assistant memory, and a semantic index over chats - and each description used to
  explain only what it searched, not how it differed from its siblings. `search_knowledge` did not say
  it is *not* chat history; `search_memory` did not say what "memory" means here. Each now names the
  store it covers and points at the others. Three eval cases pin the choice ("where did I mention X" must
  use the chat search and must **not** reach for the knowledge base), which is the part that was never
  measured.

  Found while writing those cases: **an empty fixture invites retries.** With a stubbed search that
  returns nothing, the model re-queries with different keywords - seven calls in one run, each with
  different arguments, so the identical-call guard cannot help. That is the fixture's doing, not a
  defect, so the fixture now returns a hit (and where it cannot, the count sits in the soft budget).

- **Tools this machine cannot run are no longer offered to the model.** `search_semantic` needs a
  `dashscopeApiKey` and `get_weread` needs `wereadApiKey`; with neither configured the tools were still
  in the tool list, so the model tried them and got errors back - the eval's ambiguous-contact case
  ended with a reply that reported "both search tools failed", which is not the assistant's fault but
  ours for offering a tool that cannot run. The list is now built by `availableToolDefs()`, which drops
  a tool when its prerequisite is missing, and the fast path - which dispatches **directly**, bypassing
  the list - goes through the same predicate before dispatching. The filter is deliberately narrow: it
  only drops tools that *cannot* run, never tools that merely have no data yet, because "run
  `weflow-cli wiki compile` first" is a useful answer while an authentication error is not.

- **The eval can now run a conversation, and it separates floors from expectations.** Multi-turn
  cases let it check the half of memory that was never verified: storing a fact was covered, **using** it
  was not. `memory-recall` says "remember I'm allergic to peanuts", then asks what to order for dinner;
  the hard floor is that the fact is in long-term memory, and whether the reply brings it up is reported
  as a soft expectation - it failed in one run out of three, and an intermittent red trains people to
  ignore the report. Same principle applied across the board: every `maxTools: 3` became a runaway guard
  (6) plus an efficiency budget (3), because the same question produced anything from 2 to 7 calls. The
  criterion is one line: **if the number or expectation moves with the model's route or wording, it is a
  budget, not a floor.** The only hard cap left is `no-tool`'s 0 - calling a tool when none is needed is
  a real defect. And `unknown-contact` stopped asserting on wording: the model's way of saying "not
  found" is unbounded (没找到 / 查不到 / 不存在 / …), so that case now asserts the **observable fact**
  that the tool call returned nothing.

- **A reading-stats tool, and the eval learned to tell a floor from a budget.** `get_reading_stats`
  answers "what have I been reading / which accounts post the most" from the local archive (it reuses
  `daily_stats.py` rather than recomputing the same numbers). Its second purpose is honesty about
  coverage: when the daily has not run, every account's processed count is zero, and saying "nothing was
  processed in these 7 days; the last report with content was 2026-09-05 (19 days ago)" is a different
  statement from letting the user believe those accounts had no content. That is how the staleness was
  found - a 7-day window showed all zeros while a 30-day window did not, and the difference was not the
  accounts.

  The eval now separates two things it had conflated: **floors are hard, budgets are soft.** The
  ambiguous-contact case was failing intermittently on a tool-call cap of 5 while every single run
  correctly asked which person was meant - the same question produced anywhere from 2 to 7 calls, so
  the cap was measuring the model's route rather than a defect. `maxTools` is now only a runaway guard
  (raised to 8) and `toolBudget` reports exceeding the budget as a warning that never fails the run.
  A flaky case is worse than no case: it teaches people to ignore the report.

- **`contacts -k` only searched the first N rows, and the assistant's name lookup had a blind spot.**
  Two defects found by trying to resolve a person by name on real data. First, the keyword filter ran
  **after** `LIMIT`: `get_contacts` fetched the first `limit` rows of `Name2Id` and only then filtered
  them, so on a 500-contact address book anyone past row 200 was invisible to a search - measured, a
  lookup by remark hit 3 of 10. The filter now runs first and truncates afterwards (extracted as
  `filter_contacts`, with tests). Second, `resolveTalker` searched only the most recent **300 sessions**;
  a name that is not in them fell through to "treat the query as a talker id", so the assistant reported
  "no messages" for someone who is plainly in the address book. Resolution now falls back to the contact
  book, matching remark / display name / nickname / alias / username, and still refusing when the match
  is not unique. Measured on 378 real contacts that are outside the recent sessions: **362 resolved, 10
  correctly refused for duplicate names, 0 ever resolved to the wrong person**, 5 single-character names
  still miss - and a miss is safe, because it returns null and the assistant says it could not find
  them rather than reading someone else's chat.

- **The assistant can see time now, and can reach a specific day.** Two halves of one gap: the
  system prompt carried no current date, so "上周三" had nothing to resolve against, and `get_messages`
  took only a message count - meaning a day far enough back was simply unreachable (the model either
  said it could not find it or, worse, answered from the most recent messages as if they were that
  day's). The prompt now opens with `[当前时间] 2026-09-23（星期三）09:05`, and `get_messages` accepts
  `since`/`until` (`2026-09-16`, or relative `3d` / `2w` / `12h`, resolved by day boundary rather than
  an exact 24 hours because that is what people mean). With a window it reads through
  `getMessagesInRange` and says which window it used; without one, behaviour is byte-identical to
  before. An unparseable time is a readable parameter error - guessing a window would be worse, since
  the model would then believe it had queried the period the user named.

- **The same call twice in one turn is now skipped.** The eval caught this rather than a person: its
  `ambiguous-contact` case produced **seven** tool calls, three of them the identical `list_sessions`.
  Repeating an identical call cannot return anything new, so the loop now returns a note
  ("this step is identical to an earlier one; use the result already in the conversation") instead of
  executing, and records the skip in the trace. The case dropped to four calls and passes.

- **The assistant now records what it did on the way to an answer, and you can read it.**
  `weflow-cli assistant trace` prints the last few turns, and sending `轨迹` in WeChat returns the previous
  one. Each record carries the fast-route's decision, every tool call with a **redacted argument summary**
  and the size of what came back, how many model round trips it took, and why it stopped
  (`answered` / `rounds-exhausted` / `llm-error` / `builtin`). Until now the only output was the reply:
  `TURN_DONE tools=5` said five tools were called and nothing about which five or with what arguments -
  which is exactly the question that could not be answered the one time it mattered (a turn that called
  `search_favorites` twice and `read_favorite` twice).

  Two things are deliberately separate. The **audit** is unchanged: events and byte counts, never
  content, because it is the egress record. The **trace** is a local debugging artifact and does contain
  argument summaries, redacted and truncated at 40 characters per value; the in-chat rendering leaves the
  machine (as the reply already does) and omits `userId`.

  On chain of thought: the trace carries whatever reasoning the provider returns in
  `reasoning_content`, clipped at 800 characters. The default `deepseek-chat` does not return any, so the
  field is empty and the trace says "无" rather than implying it thought something. Switch to a model that
  returns it (`config set aiModel deepseek-reasoner`) and the text shows up in the CLI view; it is never
  fed back into the conversation, since it is the model's monologue rather than an answer. See D-043 for
  the boundaries - including why "did this step produce anything" is a documented convention with a
  test-guarded whitelist rather than a real outcome field.

- **The assistant has a behaviour eval now** (`npm run eval:assistant`). Until this, there was no way
  to know whether the assistant was any good: the unit tests all inject a fake model (they prove the
  code paths still work, not what a model does with 16 tools), and the only other feedback was talking
  to it in WeChat and noticing problems by luck. The eval runs twelve synthetic cases against the real
  model and asserts **floor conditions**, not quality: did it call the tool that could answer the
  question, and did it not reach for tools when none was needed; did tool usage stay bounded (one
  question in the archive used five calls); does a **failing** tool get reported as failing - the case
  that earns its keep, since a script returning exit code 2 produces a reply that quotes the error,
  names the likely cause and offers an alternative, instead of "no one is waiting on you"; is an
  unknown contact ever given invented content; and is memory judged by **the outcome** (the fact
  landing in long-term memory) rather than by whether `save_memory` was called.

  Data is synthetic and the whole run happens in a temporary home directory, so the real audit log and
  memory file are untouched - writing the memory file from a second process would otherwise clobber
  whatever the daemon had just written. Only the model call leaves the process; any other request
  throws. The key is read from the real config (a `lock:` ciphertext that only decrypts on this
  machine) and the temporary config holds that one field and nothing else.

  Three limits are documented with it, because they are the difference between a useful instrument and
  a reassuring one: the expectations are the author's, not human labels, so this measures floors rather
  than quality; a first run that comes back green proves little, since cases and behaviour share an
  author - the value is in re-running it after a change; and **false failures are a real hazard**: this
  suite's own first version asserted the model would say "查不到" and failed twice on "查不了", so
  assertions now key off the tool's own diagnostics (error text, exit code) rather than the model's
  wording. The run history, kept as it happened rather than tidied: **6/8** (one fixture bug - the
  `getMessages` stub ignored the talker, so a non-existent contact was served another conversation's
  messages and the assistant reported them as theirs - and one false failure) → **8/8** → **8/8** →
  **7/8** (the same false failure again) → **8/8, 8/8, 8/8** after the assertion was rewritten. Both
  failures were the assertion's fault, not the assistant's.

  Four more cases followed (favourites search, a refused fetch of an internal address, two asks in one
  message, an ambiguous contact name - the last two guard "ask which one instead of guessing" and "serve
  both halves"), and their first runs produced **11/12 twice**, again entirely the assertions' fault:
  one case demanded a refused fetch be described with words the model did not use ("抓不了" versus its
  "抓不下来"), and another was capped at three tool calls when four was reasonable exploration. The
  rewrite settled on rules now written into OPERATIONS: **match stems rather than whole words**, **never
  assert on a forbidden word** (the model said "this is a local problem, **not** that nobody is waiting
  on you" and the regex read it as the opposite), and ask before tightening a cap. Three consecutive
  12/12 runs after that.


- **The calibration harness now covers what the report actually decides, and gained a half that needs
  no labels at all.** `quality_eval.py` sampled articles and asked you to label `topic` + `include`;
  `relevance` was not in that list even though **it** is what the admission rule reads. The label file
  now has three fields, `score` reports relevance agreement **and the mean error in levels** (two
  articles both labelled 中, one 0.4 too high and one 0.4 too low, score 100% accuracy while the score
  is visibly misaligned - accuracy cannot see that), and there is now a second threshold sweep: the
  relevance cuts `0.5`/`1.5` were written with the comment "暂定" because there was nothing to calibrate
  them against, and this is the thing that calibrates them. The printed sheet is **blind** - it no
  longer shows Jev's answer next to each title, because seeing it first is an unmeasurable inflation of
  the agreement being measured.

- `quality_eval.py consistency <file>` is the **label-free** half: it reports how often the two
  questions answer the same article two ways (high relevance with nothing usable, or low relevance with
  something usable). This came from `jev-chat-jarvis` (the vendored reference implementation of this
  exact pattern), whose task spec makes "questions must not contradict each other" a hard requirement
  and then needs a labelled set to enforce it - but a contradiction is self-evident, so this number is
  available today, without a single human label. Items missing either score are counted as undecidable
  rather than as agreement, which is the same discipline the rest of this repo applies to missing
  values.

- `jev_probe.py --criteria-ab` asks the same articles twice, current criteria (Chinese, score bins that
  name an abstraction level) against an English variant whose score bins describe concrete scenes, both
  rules taken from `jev-chat-jarvis`'s hard constraints. Measured here on 24 and 12 real articles: topic
  agreement 79% and 67%, relevance raw-score mean absolute difference 0.17 and 0.24, disagreements
  concentrated on the AI↔学术 boundary (a paper about a method) and 文学↔新闻. **These numbers say what
  a wording change moves, not whether it improves anything** - that still needs the labelled set, which
  is why the variant stays a candidate and the production criteria are unchanged.

- **The assistant can look at a picture.** 15.5% of the messages in one measured 30-day archive are
  images (242 of 1564), and the model used to see `[图片]` and nothing else - the largest remaining gap,
  and one no amount of prompt work closes. `get_messages` now renders an image as `[图片 #1234]`, and a
  new `look_at_image` tool takes that number, decrypts that one image **locally**, and attaches it to the
  next request as a real image. Looking is on demand: one image per call, at most two per turn.

  **An image is data leaving the machine, and it is treated as such.** `strict` mode (`assistantPrivacy`)
  holds images back at two layers - the tool refuses to fetch, and the request builder drops anything that
  got through anyway - and a drop is stated in the message body rather than happening silently. The
  `#N` handle is not even shown in `strict` mode: advertising something the tool will certainly refuse is
  worse than not mentioning it. The audit gained `IMAGE_SENT` and `IMAGE_HELD` lines (byte counts and
  message ids, never content).

  Reading is 0.9 s for a direct chat and up to ~19 s for a group with 30k messages, because the media
  index is rebuilt per read; a resolved image is cached under `output/.cache/read-image/`, so a second
  look at the same picture is cheap. Images never enter memory. See D-042 for the boundaries, and note
  that this makes a third-party vision model part of the loop - the same content already went to
  DeepSeek as text, but images are a new class of it.

- **Drafted replies** (`weflow-cli draft <联系人>`, and `draft_reply` in the assistant). Given one
  conversation it asks a decision model seven typed questions - what the other side is after, what they
  need, which action type fits, whether substance is owed, how risky it is (0-9), whether money is
  involved, whether a commitment is outstanding - then writes and ranks candidate replies. The pattern is
  borrowed from `jev-chat-jarvis`; the two things it does *not* do are the two worth doing, and both were
  read from its source: its risk level is only a badge colour (it never refuses a draft), and its judgement
  never reaches the drafting prompt. Here the judgement **is** injected, and the user's own earlier
  messages are offered as a tone sample. **It produces text and stops there** - no input-box filling, no
  key simulation, no focus stealing; `capabilities --json` reports `sendsNothing: true`.

  Money, or risk >= 7, means **no draft at all**: you get what the risk is and what to confirm first. That
  is the answer, not a failure. The 0-9 threshold is **picked, not calibrated**, so the band explains the
  refusal and does not decide alone; an outstanding commitment deliberately does *not* refuse (that is
  exactly when a draft helps) and constrains the prompt instead (`--gate-commitment` makes it hard).
  Three model calls per run, all reported by `--dry-run` before anything leaves the machine. In the
  assistant the transcript is masked first and handed over on stdin, and `strict` mode refuses outright -
  drafting has to send the body to remote models, and drafting from a body masked into "content N
  characters" would produce a fluent answer built on nothing. Text in the panel now carries a copy button,
  which says so when the clipboard write fails instead of claiming success. See D-047.

  Two things about the judgement are recorded rather than settled: the criteria are **English** (following
  the reference implementation, whose `TASK.md` states that is the model's main training language) while
  the money/commitment questions are reused **verbatim in Chinese** from `reply_debt` - two wording
  conventions against one model with **no A/B run**; and nothing here is calibrated against a gold
  standard, so "is this draft any good" has only your own reading as a check.

- `strict` mode now keeps the **type** of a non-text message. Its own rule says "time, direction and type
  only", and masking `[图片]` / `[文件] Base.csv` into `[内容4字已按严格模式屏蔽]` was throwing the type
  away too - the model could not tell an image from a text message, and learned nothing that was not
  already allowed. The payload is still withheld. A message the user *typed* that happens to start with
  `[图片]` is still masked as text: only the reader's own non-text labels count as labels.


- **Right-click in the panel for a quick reply.** A new `quickReplyContacts` config key
  (`weflow-cli config set quickReplyContacts "咸鱼梦想家,老王"`) holds the contacts the menu offers; picking one asks the
  assistant to draft candidate replies for that person through the existing `/api/ask`, so quota, the serial queue, memory and
  the copy button all come along unchanged. The list rides on `/api/status`, which the page already polls every 30 seconds -
  no new endpoint, no new IPC, and the preload surface is untouched. Three details are deliberate: the menu **states its own
  cost** ("drafting sends this conversation to two cloud models") instead of letting you find out afterwards, an empty list
  shows the command to run rather than an empty box, and the menu is **native** (built in the main process), so it draws
  outside the window - the ball is 76x76 and never expands for it. (The first version did expand it, and the user said what
  that felt like: right-click makes the 第二大脑 window pop up.) The browser fallback does not take over right-click at all -
  the native menu's Copy belongs to the user.

  Two follow-ups from using it: the window now **raises and focuses itself when it expands** (the chat window is not
  always-on-top by design, and closing a native popup can hand focus back elsewhere - the report was "I do not know where
  the answer went"), and the conversation shows a readable turn (`快速回复：<name>`) while what is actually sent is the
  explicit tool-naming request, so the chat log does not fill up with machine-shaped instructions.

- **The same right-click menu can now put the ball away.** Its last item is the only one in that menu that reaches no
  model at all: it hides the window instead of quitting the panel, so it is reversible by design - and that is exactly
  why the label names the way back (`关闭悬浮球（托盘图标能再打开）`). The ball runs with `setSkipTaskbar(true)`, so
  once it is hidden there is nothing on the taskbar to click; a label that just said "close" would read as "it is gone
  for good". Keeping "hide" and "exit" apart is the same line the tray menu already draws (its two exit items sit after
  a separator, away from show/expand), so no exit action was added here. The item is also the **only one present when
  the contact list is empty** - a user who never configured `quickReplyContacts` would otherwise get a menu of two grey
  lines that does nothing when clicked, including no way to dismiss the ball.

- **The semantic index's window is adjustable, and the preview says what it is.** How far back the index reaches was
  hardcoded at the two call sites, and neither the command nor its preview mentioned it at all: 90 days of chat and 30
  date-directories of articles. So "a personal knowledge base" quietly meant "the last three months", with nothing on
  screen saying so. `search-index` now takes `--days` and `--article-days`, and both the read-only preview and the
  confirmation prompt state the window they will use - the window is part of the cost, because more days means more
  text to the embedding service. **The defaults are unchanged (90 / 30)**: this makes a fixed number adjustable rather
  than changing what a build costs. Out-of-range values are refused before anything is read, with `0` called out
  specifically - a zero-day window builds an *empty* index that looks like a successful build, which is the same shape
  of failure as the `collect_articles` glob bug that once made the article half of the index silently empty. The
  script also reports the effective window in its JSON, which the CLI passes through, so a real run states what it
  used rather than leaving the user to infer it.

- **The interactive menu is the last extension point that had nothing watching it - now it has a guard.**
  `test/cli-menu.test.ts` requires the menu's entries and `showInteractiveMenu`'s `switch` cases to match **in both
  directions**, and every `runCmd` / `runSubCmd` the menu calls to name a command that actually exists. Both failures are
  silent by construction: an entry with no `case` does nothing when picked, and `runCmd` is written as
  `if (cmd) await ...`, so a renamed command makes an entry do nothing too. The command list is taken from the CLI's own
  `--help` rather than from the source, because the source cannot tell the two apart - 64 `.command('...')` call sites
  against 44 real commands. Four mutations (rename a menu value, rename a `case`, point `runCmd` at a missing command,
  point `runSubCmd` at a missing subcommand) each turn a specific assertion red, and `docs/EXTENDING.md`'s recipe C no
  longer carries a "nothing will tell you" caveat.

- **`docs/EXTENDING.md` - what to touch when adding to this project, and what will catch you.** The repository had no
  document for its most common kind of change, so "add an assistant tool" existed only as tribal knowledge spread over
  several files while "add a config key" was a comment at the top of a test. The guide gives one recipe per extension
  kind (assistant tool, config key, CLI command, hand-written MCP tool, Python workflow), each with the places to touch
  and **the test that fails if you miss one** - and, just as usefully, the two places where *nothing* will fail: the CLI
  command's interactive-menu entry has no guard at all. It also states plainly that there is no plugin loader and no
  public import surface, why that is deliberate (an in-process plugin would hold the same reach as the code it joins -
  database path, every API key, the message channel - against a standing rule that those boundaries stay explicit), and
  what a third party can use today instead (MCP, which is enumerable, scoped per tool, and switchable off).

### Changed

- **Drafting no longer stops when the judgement model is unreachable.** Jev's free period ended on 2026-09-25, and
  the first failure it produced here was already visible to a user as a bare "the tool errored (script exit code 1)"
  - with the assistant then *inventing* a reason for it ("the model was inconsistent about whether to promise
  something"), because the tool only reported the exit code. The judgement step is now degradable: when that call
  fails, drafting continues on DeepSeek alone and returns the candidates **with `judged: false`** plus the reason, so
  the CLI prints "这次没有判断…闸门没生效" before the list and the assistant tool prints the same. That warning is the
  point: the gate (money, or risk >= 7) exists only because a judgement exists, so a degraded run must not look like
  a normal one - and it must not look like one *to the model relaying it* either. Availability follows the same
  logic: `deepseekApiKey` is now the only required key, and a missing `typesafeApiKey` no longer hides the tool.
  Verified end to end with a deliberately bad Jev key: the candidates come back, the warning comes back, and the
  tools never send anything.


- **Dragging the ball in the chat window grew the window by the drag distance, and the extra width showed up as
  a gap between the ball and the bubble.** `panel:dragMove` re-read the window's *current* size with
  `getContentBounds()` and wrote it straight back with the new position - a read-modify-write, and the read is
  the one that lags. Measured with a probe driving the same IPC sequence (30 steps, a 30x24 move) on a window
  with the panel's own options: with `resizable: false` the size does not move at all, and with
  `resizable: true` (which is what the chat window is) it drifts by **exactly the drag delta, 30x24**. The size
  is now captured once in `dragStart` and reused for every move, which measures 0x0 in both cases. The symptom
  matched: the bubble is pinned to the window's left and the ball to its right, so any width beyond
  "bubble + gap + ball" appears between them - and expanding or collapsing re-asserts the exact size, which is
  why clicking the ball "reset" it. A test pins that `dragMove` never calls `getContentBounds()`.


- **The MCP surface now says what it actually is, and `draft_reply` on that surface needs an explicit
  confirmation.** Two claims were wrong and are corrected here rather than dropped: `capabilities --json`
  reported `safety.mcpDefaultReadOnly: true`, and the MCP guide said the default surface is read-only. The
  surface is **derived from the assistant tool table minus `save_memory`**, so it has contained a file writer
  (`export_chat`) and a model-calling tool (`look_at_image`) since those shipped. `capabilities` now reports
  `mcpDefaultReadOnly: false` plus a `safety.mcpSurface` breakdown (`writesFiles`, `callsCloudModels`,
  `requiresConfirm`), and the guide's tool table lists the whole surface instead of the eleven hand-written
  entries. Auditing that surface turned up one more thing: it lists **four** tools that send user data to cloud
  models (`who_owes_reply`, `search_chats`, `search_semantic`, `draft_reply`), not the two the first version of
  that declaration guessed, and `look_at_image` is now **excluded from the surface entirely** - it hands its
  image to the assistant's own model through a side channel MCP never reads, so over MCP it answered "you can
  see it now" while shipping nothing. The two tests whose names said "read-only tool surface" but only asserted that publishing, sending
  and memory writes are absent are renamed to say what they check.

  Because drafting sends a conversation to two cloud models, an **MCP call without `confirm: true` returns a
  preview only** - how many messages, how many characters, which two models - and nothing leaves the machine.
  The panel and the WeChat bot keep working without that flag: their boundary is the sender allowlist plus a
  user asking in a conversation only they can see, whereas an MCP client is a third-party process whose
  session nobody here can observe. `capabilities.safety.mcpSurface.requiresConfirm` declares it, the tool
  description states it (a calling model that does not know it cannot ask its user), and a new test drives the
  real MCP protocol to prove that a call without the flag never produces a draft. The same gate now covers
  the other three tools that send user data to cloud models (`who_owes_reply`, `search_chats`,
  `search_semantic`) through one shared message shape - each tool fills in what it actually sends, and the
  two whose scripts support `--dry-run` show real counts.


- **The ball no longer disappears when you open it: the conversation unfolds beside it, like an icon
  that is talking.** The window is now "ball + gap + bubble" as one piece (508x560), with the ball
  pinned to its own corner and the bubble growing out of the other side. The ball is the speaker, so it
  stays put - it is a **toggle** (click to open, click again to close), and the geometry is computed by
  `bubbleLayout` in `ball-position.cjs`, a pure function CI drives with synthetic displays. It prefers
  the bubble on the ball's left, bottom-aligned (the ball defaults to the bottom-right, so the bubble
  grows up-left without covering anything), flips to the right when there is no room on the left, and
  switches to top-alignment when the bubble would run off the top of the work area - a popover, in
  short. A 12px CSS tail points at the ball's centre. The mode still has **one source of truth** (the
  main process announces `{mode, side, anchorY}`; the page only requests changes), so the ball, the
  collapse button, the tray and the hotkey all take the same path, and `prefers-reduced-motion` still
  stops both halves. The page's layout moved into a new `#bubble` wrapper element, which is what carries
  the rounded corners and the background - the window's background is transparent now in both modes, so
  the gap beside the ball really shows the desktop.

  Measured on a real Electron window with the real page (throwaway probe, 150% display scaling), because
  two of the three things below were **not** visible by reading the code:

  - **The ball does not move.** Its offset inside the window is exactly 0 at every sample, the window's
    anchored corner is held constant, and sampling the ball's screen position through a whole expand and
    a whole collapse gives a spread of **at most 1px** (page-side, 23 and 30 samples). At rest before and
    after, the ball's screen position is identical (1608.33 both times; the 0.33 is the 150% scale).
  - **Two bugs found by measuring.** (1) The tween rounded each of the four edges independently, so the
    anchored edge wobbled by 1-2px (measured right-edge values 1683/1684/1685) - and since the ball is
    CSS-fixed to that edge, that wobble *is* the ball moving. `boundsAt` now takes the corner to pin and
    derives the coordinates from that edge, so it is exact. (2) Collapsing placed the ball at the
    **window's top-left** instead of the corner it actually sits on, which would have made it jump to the
    bubble's opposite corner; `ballRectInWindow` (also pure, now tested as a round-trip: for all four
    corners, expand-then-collapse returns the ball to where it started) fixes it.
  - **A platform wrinkle worth knowing**: asking this window for 76x76 at 150% scaling yields a ~79px
    client width - Windows enforces a minimum window width. Everything stays consistent because the ball
    is anchored to the edge rather than to a computed size, but the window is a few px wider than the
    ball, and the remembered position (`~/.weflow-cli/panel_position.json`) is the window's, not the
    ball's visual left edge.

  Frames land every 28-45ms (3-8 frames for a 190ms tween across runs), because the cost is the actual
  window resize, not the 16ms timer; the motion is time-based, so it drops frames rather than stretching.
  `BALL_SIZE` and the new `BUBBLE_SIZE`/`BUBBLE_GAP` live in `ball-position.cjs` only, with tests pinning
  the CSS copies (`--ball-size`, `--bubble-width`, `--bubble-gap`) to them. How it *looks* is still a
  human judgement - a screenshot cannot settle it, because GDI capture misses DWM-composited transparent
  windows.

### Fixed

- **91% of the article notes had WeChat's own reader UI text inside their summary.** The article body comes from
  WeChat, so it carries the reader's widget text and the footer's 原创 marker with the account name pasted three
  times - and the summary is built from the article's first lines, so it went straight in. Measured over the corpus:
  **1484 of 1633** notes are affected (an earlier count of 330 in this work was wrong - it counted one exact phrase
  over whole files, and the residue has several spellings). The cleaner now runs where notes are written and where
  knowledge cards are built, and re-running it over the corpus leaves **0** affected.

  Two things about it are worth recording. The pattern list that already existed in `classify_daily.py` was used only
  on the daily-report path - the note writer never called it - and comparing it against the real string showed it
  **missed one of the three reader phrases**: the actual text is 在**公众号**小说中沉浸阅读 while the list had
  在小说阅读器**中**沉浸阅读. The list now covers the observed forms, lives in `_utils.strip_wx_ads` (one
  implementation; `classify_daily.clean_ads` delegates to it and keeps only its daily-specific rules), and strips the
  underscore runs and the repeated account name as well. It is deliberately narrow: a test asserts that a sentence
  containing 沉浸, an underscore in a variable name and the word 原创性 comes back untouched.

  The **existing** vault notes still carry the residue - the cleaner applies to what gets written, not to what is
  already there - but the knowledge path cleans at the card step, so it does not reach concept pages. Rewriting the
  1484 existing summaries is a separate, approval-shaped action and has not been done.

- **The wiki aggregator was reading the wrong fields and treating non-concepts as concepts, and scanning the whole
  corpus showed why the article line produces nothing.** This was found by running the aggregator over the real Vault
  rather than over fixtures - 1633 notes, read-only - which turned up four things at once:

  - the notes' theme lives in `hasTopic: [[AI]]` (because the vault's own dataview queries use that field), while the
    aggregator read `topic`, so **every note's theme was silently empty**. It now reads both and strips the brackets;
    the writer was deliberately *not* changed, since renaming the field would break the user's Obsidian queries;
  - the summary section of those notes is headed `## 📋 摘要`, which the aggregator did not recognise - it was landing
    on the same paragraph only because the "first paragraph" fallback happened to reach it. That heading is now
    explicit, with the fallback kept for producers that write no heading;
  - **the body's `[[...]]` links are not concepts**: 1631 of 1633 notes have exactly one body link and it is their own
    theme (`> - **主题**: [[AI]]`), and the `## 🔗 关联网络` sections link **note paths** (`[[AI/某篇.md]]`). Taken at
    face value those produced a concept ranking led by "新闻 (752), 政治 (388), 学术 (341)" plus two `.md` file paths -
    a `--limit 20` run would have spent twenty model calls writing that into the Vault. Relation sections are now
    excluded by structure and path-shaped links by form;
  - and the conclusion: **after filtering, the article corpus yields zero concepts**, because these notes have no
    concept section at all. `wiki compile` cannot produce concept pages from articles until something extracts
    concepts from them - the same gap the conversation line closed on 2026-09-26 with `chat-notes`, which is the only
    source that produces them today. `--source`'s help text and `OPERATIONS.md` now state the requirement instead of
    pointing at a directory that cannot satisfy it.

  The theme is also *used* now, not just read: it appears in the reference lines handed to page generation and as
  `topics` in a concept page's frontmatter (`topic` had been collected and dropped since the aggregator was written).
  Eleven tests cover it, six of them new here, including one that pins the measured corpus shape and one that asserts
  a relation section yields no concepts *whatever* is written in it. Mutation checks caught two of my own tests being
  unable to distinguish the two filters - each filter alone could be deleted without a failure, because the fixture
  only exercised them together - so both now have a case of their own.

- **The WeChat channel could die silently, and one of the three reasons was a wrong error code.** Checked
  against the vendor's own implementation (`third-party/WeKnora/internal/im/wechat/longpoll.go:151`), which
  encodes what this side had been guessing at: **`errcode: -14` is "this token is no longer valid"**, while this
  repository only ever looked at `-1 || 401`. A wrong code does not raise anything - it quietly reclassifies
  "expired" as an ordinary error, so the loop retried every 5 seconds, forever, while the user saw nothing.
  Three things changed, and the third is the one that matters most:

  - `-14` (and HTTP 401) are now recognised, and treated differently from a network blip, because retrying an
    expired token cannot succeed;
  - retries use 1s→30s exponential backoff instead of a fixed 5 seconds, so a long outage no longer floods the
    log - noise is the same as saying nothing;
  - **the failure is now stated where a user will see it**: one unmissable log line naming the remedy, and
    `isChannelActive()` - which the panel shows - reports `false`, because it used to mean "a token was
    configured at startup" and stayed true forever after the token died. The panel now reads "仅本机入口",
    which is the truth, and the local entrance keeps working either way.

  Also: the message callback was wrapped in `try { cb(msg) } catch {}`, so **any exception raised while the
  assistant handled a message vanished** - the user sent something, nothing happened, and the log had no trace
  of either. It is logged now. A fourth item from the same 2026-09-17 comparison turns out **not** to have been
  a defect and is retracted: this side uses a 40 s HTTP timeout for the long poll, and so does the vendor
  (`longPollHTTPTimeout = 40 * time.Second`, in the same file) - the "we might abort on the boundary" worry in
  that note does not hold.

  Five tests were added for the parts that can be tested without a live channel: the classification table, the
  backoff curve, and a driven loop (a stubbed client reporting `-14` once and then a message whose callback
  throws) asserting that the expiry is reported **once** rather than every round, that the callback's exception
  is logged, and that the state recovers after a healthy poll. Four mutations - reverting the error code, the
  backoff, the channel-status semantics, and the swallowing - each turn one red. The live path (a real expired
  token) has not been exercised: it needs the server to say `-14`, which cannot be forced from here.

- **`draft`'s interactive confirmation was broken: answering "yes" ran nothing.** The command built the
  script's arguments *before* asking, so `--yes` was only ever present when it was passed on the command line;
  the interactive answer never became that flag, and the script - which has its own `--yes` gate - refused the
  run. What the user saw was "I confirmed, and it told me I had not". The two ways of saying yes are now one
  variable and the arguments are built after the decision, so the flag cannot be missing on one path while
  present on the other. The interactive path itself has no test (it needs a terminal), which is exactly why the
  fix is structural: the shape that could forget the flag no longer exists.

- **The transcript line was implemented twice, and the two copies had drifted in four ways.** Nothing failed - the two
  paths just fed different text into the same judgement and drafting prompts. The tool path
  (`assistantTools.transcriptLine`, panel and WeChat: mask, then send over `--stdin`) and the CLI path
  (`reply_debt.format_line`, used by `draft_reply.py --talker`, which reads the database itself) rendered the same
  message as `[9/23 12:20] 对方：…` and `[09-23 12:20] 老王：…`, truncated at 160 characters against 120, and marked the
  cut with `…` on one side only. The most dangerous of the four is the `我` marker: the scripts pick the user's tone
  sample by matching `'] 我：'` and decide who sent the last message from it, so one character of drift would disable
  both silently. The shape is now a single contract, enforced by `test/transcript-format-contract.test.ts`, which
  renders the same fixtures - self, other, non-text, over-long, a third person in a group - through both
  implementations and requires them to be equal character for character. Seven mutations, each reverting one
  difference or breaking one side's clip marker or clip length, turn it red.

  Two things surfaced while measuring, and both changed the fix. The clip-length comparison had to take its value from
  the Python constant rather than the TypeScript one - feeding Python the TypeScript number made "both sides changed to
  120" compare equal, so the first version of that test could not see its own subject. And `senderUsername` turned out
  to be **the raw wxid column** (`wcdbCore`'s `sender_username`, `sqlcipherCore`'s `StrTalker`), not a name, so using
  it as a speaker label sent an account identifier to two cloud models while the transcript only needed to tell
  speakers apart. Both implementations now use a resolved display name when there is one and `对方` otherwise, and
  neither falls back to the raw column.

  The same contract also covers **how much conversation each path sends**: 30 messages (`TRANSCRIPT_MESSAGES` in
  TypeScript, `TRANSCRIPT_SIZE` in Python) alongside the 160-character limit per message. Those two numbers agree
  today, but they agreed by coincidence - neither was watched, and either one changing alone would have made the same
  conversation a different input depending on which entrance it came through. Two mutations, one per side, each turn
  the assertion red.

- **`get_messages` labelled speakers with a raw wxid, and that text goes to a cloud model.** The tool's output is a
  transcript the assistant reads, and every line from the other side was tagged with the value of `senderUsername` -
  which is a database column holding the sender's **wxid**, not a name. So asking "what did 老王 send me" produced
  lines tagged with an opaque account identifier: an identifier leaving the machine across a boundary the project
  treats as sensitive, in exchange for information the model cannot use. It is fixed by the same rule the drafting
  transcript now follows - a resolved display name when there is one, `对方` otherwise - and by one shared helper
  (`speakerLabel`), since "who is speaking" is exactly the kind of thing that grows a second implementation. This was
  measured before it was changed, and the measurement is the reason it *could* be changed: across 8 sessions and 179
  messages from other people, `senderDisplay` held a name 174 times, `senderUsername` was guid-shaped 176 times, and
  the two were never the same value - so using the name keeps a group's speakers distinguishable rather than
  collapsing them. The user's own lines still read `用户` there and `我` in the drafting transcript; those are
  different framings on purpose and each is pinned by a test.

- **The assistant was allowed to invent a reason for a tool failure, and did.** When drafting failed on 2026-09-25 the
  tool reported only "the judgement step failed (script exit code 1)" and the assistant answered with "the reason is
  probably that the model was inconsistent about whether to promise something" - a cause it had no evidence for. The
  real cause was a dropped connection while calling the judgement model, which the tool *did* know about; what the
  prompt lacked was a rule. It now has one: when a tool fails (its result starts with a bracket), relay only the reason
  the tool gave, and if it gave none - or only an exit code - say that, plus the next step. Guessing is named
  explicitly, because the user reads the guess as a fact. The assertion reads the system prompt **as actually sent to
  the model**, not the source string.

- **Drafting asked "what is their last message about?" even when the last message was mine.** The judgement questions
  are written around *their* last message, and the drafting prompt is told to reply to what they said - but nothing
  checked who sent the last line. If the user had sent it, the judgement interpreted **the user's own words** as the
  other person's position (intent, need and "what should I do" all answered against the wrong person), and those
  answers then went into the drafting prompt as context. Both prompts now receive the premise when it holds
  ("the last message is mine, they have not replied - do not read my words as their position"), and the premise is
  printed to the user ahead of the candidates, because otherwise the candidates look like answers to a message that
  does not exist. The fact is carried as a structured `isSend` field, never parsed back out of the transcript text -
  in a group chat the other side's label is a person's name, not `对方`. When the caller cannot say who sent it, no
  premise is produced at all: a guessed premise would be worse than none.

- **Nothing kept the tool table and its four consumers in agreement - now something does.** `TOOL_DEFS` (19 tools),
  the `executeTool` switch, the availability rules, the MCP exclusion table and the MCP documentation table were five
  hand-maintained lists with no assertion between them. The way that fails is silent in both directions: declare a tool
  without a `case` and the model sees it, calls it, and gets `(未知工具: x)`; add a `case` without a declaration and it
  is dead code no model can reach. `test/tool-registry.test.ts` now derives the set from the source and compares all
  five - both directions, names unique, every declaration usable, every name in the two lookup tables real, and the
  `docs/MCP.md` table equal to the actually-served surface. It found two live defects on its first run: the availability
  rules and the MCP exclusion table became **declarative one-line entries** (`TOOL_REQUIREMENTS`, `MCP_EXCLUDED`, the
  value being the reason) instead of name checks buried in if-chains, and **`wechat.export_messages` was missing from
  the `docs/MCP.md` table** - a tool that is served but was not documented, i.e. the same direction of drift as the
  duplicate row below. Five mutations (rename in the table, rename a case, a bogus exclusion name, a duplicated doc
  row, a renamed served tool) each turn a specific assertion red.

- **`capabilities --json` was under-reporting which MCP tools need `confirm: true`.** A machine-readable safety
  field that under-reports is the same class of problem as one that lies. `safety.mcpSurface.requiresConfirm`
  listed one tool (`draft_reply`) while **four** handlers carry the identical gate
  (`if (ctx.requiresConfirm && args.confirm !== true)` - `search_chats`, `who_owes_reply`, `draft_reply`,
  `search_semantic`). `docs/MCP.md` had been saying "all four" correctly all along; the two things that disagreed
  were the field and its test, because the assertion had been written by copying the field's value rather than by
  reading the code - so the pair stayed consistent with each other and wrong together. The assertion now **derives**
  the set from the source (every `case` block that contains the gate) and compares it against both `requiresConfirm`
  and `callsCloudModels`, so changing one without the other turns a test red; a mutation that restores the old
  single-name list fails it. The same audit turned up a **duplicate row** in the `docs/MCP.md` tool table:
  `wechat.who_owes_reply` appeared twice, and the stale copy was the one that did not say chat text leaves the
  machine. Deleted.

- **Clicking the ball did nothing.** The ball carried `-webkit-app-region: drag` so it could be dragged -
  and on Windows a drag region **swallows mouse events**, so the page never received the click. Dragging is
  now implemented in the page itself (pointer events, with a 4-pixel threshold that separates a click from
  a drag) and the native drag region is gone. The verification is the part worth recording: this had been
  "verified" earlier by calling `element.click()` through the DevTools protocol, which **bypasses real
  input** and happily reported a ball that could not be clicked. Both the new click and the drag are now
  confirmed with synthetic-but-real mouse input (`SetCursorPos` + `mouse_event`): 78x76 -> 421x560 -> 77x76,
  and a drag that moves the window without changing its size.

- **Dragging made the ball grow.** `win.setPosition` / `win.setBounds` on this window (frameless,
  transparent, non-resizable) operate on the **outer** rect and drift a little on every call - measured at
  roughly +0.8px per call, with no bound: 20 moves took 76x76 to 97x92, and the same happens without any
  mouse involved (calling the drag IPC directly reproduces it). `setContentBounds` (the client area) is
  stable - 20 moves, size unchanged. **That measurement was narrower than the sentence:** it was taken on the
  non-resizable ball window, and the claim does not survive on a *resizable* one if the size is re-read from
  `getContentBounds()` on every move - see the drag fix below. The same drift was quietly affecting `setMode` too: expanding measured
  421x561 rather than the requested 420x560.

 Every "atomic write" in this project (the memory file,
  the configuration, the panel's endpoint file) wrote a `.tmp` and renamed it over the target - and on
  Windows `rename` fails with `EPERM` when another handle has the target open, which antivirus and search
  indexers do briefly and routinely. The callers all record a reason and carry on, so the visible effect
  was nothing at all: one full-suite run here saved the memory file and the file came back without its
  `version` field, with the test green on the other three runs. The write now retries a busy target and
  then falls back to writing in place (D-046) - the bytes are the same either way, so only the atomicity of
  that single write is given up, and the test that reproduces it is in the suite.

- **"No pending todos" and "todos were never extracted" were the same sentence.** Todo extraction reads
  chat logs, so it runs only when the user invokes `weflow-cli todos extract --days N --yes` - it is a
  confirmed action, and nothing schedules it. On a machine where that has never been run, the todo file
  does not exist, `list` returns an empty array, and both the assistant tool and the terminal printed
  "nothing to do". Those are different claims: one is about the user's workload, the other about whether
  the question was ever asked. This was not hypothetical - on this machine `~/.weflow-cli/todos.json`
  does not exist, so `get_todos` was answering `(没有待办任务)` to every question about pending work.
  The script now reports whether the file exists (`list --json --meta` gives `{items, extracted,
  count}`), the assistant names the missing step and the command that fixes it, and `todos list` /
  `todos remind` say it too instead of congratulating an empty list.

  The bare-array shape of `list --json` is deliberately unchanged - it is a published capability - so
  the new signal rides on a flag rather than a changed contract; the tool also falls back to the old
  wording if it gets an array. `mcp_bridge.py` had always made this distinction; the assistant tool was
  the one reader that dropped it.

- **The chat export tool reported a directory it may not have written to.** `export_chat` builds the
  destination as `output/exports/<name>-<timestamp>`, and on a name collision appends `-2`. The reply
  to the user was assembled from the *pre-collision* name, so the second export in the same second told
  them to look in `<name>-<timestamp>` while the files were in `...-2`. A write tool that names the wrong
  location is worse than one that names none: the user goes looking and finds nothing. The message is now
  built from the directory that was actually written; with the default root it stays a repository-relative
  path (`output/exports/...`, so it is followable), and with an overridden root it is the bare directory
  name - an absolute local path has no reason to enter the conversation.

  Found by pointing the tool at a real database with the export root redirected to a temporary directory.
  The test that should have caught it had pinned the bug: it redirected the root *and* asserted the
  message contained `output/exports/`, so it was written to match the code rather than the intent. It is
  now two cases - overridden root reports the bare name, default root reports the relative path - and
  both assert no drive letter appears.

- **A failed memory save was silent.** `AssistantMemory.save()` ended in `catch { /* persistence failure
  must not break the conversation */ }` - the right *behaviour* (a disk hiccup should not drop the
  reply) with the wrong *silence*: the user says "remember this", the write fails, the memory is gone,
  and nothing anywhere records it. Found by accident: one flaky full-suite run failed two "memory
  survives a restart" tests and no line anywhere pointed at why. A failed save now records the error
  code in the audit (`MEMORY_SAVE_FAILED code=…`, never the message, which can hold a path), exposes
  the reason as `memory.lastSaveError`, and the in-chat `记忆` command prints it. That last one matters
  most: a user asking what the assistant remembers must not be shown an account of a memory that never
  reached the disk. The in-memory state was never at risk - a failed save leaves the dirty set intact,
  so the next save retries.

- The test for it needed its own file, and its first two versions were wrong in ways worth recording.
  The failure has to be manufactured **before** `assistantMemory` is imported (module-level paths are
  computed at import), so it cannot live beside the other memory tests. And the first fixture put a
  directory where the memory file goes, which does not work: `load()` reads a directory, throws
  `EISDIR` and takes its **quarantine** path, renaming the directory away - so by the time `save()` runs
  the name is free and the save succeeds. The failure being tested for did not exist, and the test
  reported "the reason was not recorded". The working fixture occupies the `.tmp` name instead, which
  fails the write while leaving the audit file writable.


- **The labelling sheet could not actually be labelled.** `sample` printed the first 400 characters of
  the article body, and that region is boilerplate: `# title`, `> source / > time / > 阅读原文`, then the
  scraped copy of the article, which repeats the title and carries the cleanup leftovers. On the sample
  that produced it, most rows showed a title and a source name and nothing else - found by actually
  labelling a batch, where the only thing left to judge from was the title. The excerpt now takes the
  **`## AI 摘要` section**, the two or three sentences the judgement is really about; without a summary it
  falls back to the body after `## 正文`, then to the first non-boilerplate paragraph. Cleanup leftovers
  are matched by their invariant fragments (`在小说阅读器`, `沉浸阅读`) rather than by whole sentences,
  because the wording varies between articles.

- **`--seed` did not actually reproduce a sample**, despite the help text promising "两次抽样结果一致".
  Two causes, found one after the other: the pool was drawn in **concurrent completion order**
  (`as_completed`), and `rng.shuffle` consumes that order, so the same seed produced a different 50 (7 of
  50 rows differed between two consecutive runs); and even with the order fixed, **the scores come from a
  live model**, so an article scoring 0.49 in one run and 0.52 in the next changes band and therefore
  changes the draw. The pool is now sorted before grouping and scores are **cached by article path**
  (`~/.weflow-cli/labels/.jev-scores.json`), so two runs of the same command produce the same 50 in the
  same order - verified, and pinned by a test that feeds the same items in reverse order. The cache also
  means a re-run costs no quota; `--refresh` bypasses it when the model or the criteria change.


- **Quoted messages no longer lose what they were quoting.** In the appmsg payload the *reply* sits in
  `title` and the *quoted original* in `refermsg/content`, and only the first was read. Measured on 37
  real quote messages in one archive: the quoted original is a median of 36 characters (longest 12733 -
  a whole article was pasted in), so the model was routinely shown a line like "是呀，够得意个" with no
  way to know what it was replying to. Both parts are carried now, separated by ` ｜ 引：`. Each is
  clipped with a trailing `…` (reply 60, quoted text 120) because an unmarked cut reads as a complete
  sentence - the longest quoted text would otherwise have looked like it simply ended. Entities are
  decoded for display (`a&amp;b` reads as `a&b`), which the WeChat 3.x reader already did and the 4.x
  one did not.

- **The same fix reached the WeChat 3.x reader, which had no test at all.** `sqlcipherCore`'s AppMsg
  formatting was the second implementation of this display form; it is now `core/appMsgFormat.ts` as
  pure functions with 13 tests. Extracting it immediately paid for itself: reading `<type>` from the
  whole document could pick up a quoted message's `<type>` instead of the outer message's, and the
  entity-decoding the original did was very nearly dropped in the move (the tests caught both). The two
  implementations now share one set of clip lengths and one separator, so the same message reads the
  same on either WeChat version - they are still two implementations, and the tests pin the values they
  must agree on.

- **One assistant message body was cut at 80 characters.** A quote (`[引用] reply ｜ 引：quoted`) had
  its quoted text reduced to seven or eight characters - carried, but useless - and any long message
  was cut mid-sentence with nothing to show it had been cut. The limit is now 160, with a trailing `…`.
  Worst case stays bounded: 50 messages × ~180 characters ≈ 9k.

- **The Vault's copy of an article now has the WeChat interface phrases stripped; the file it was copied
  from does not.** `Sources/WeChat/` is the layer a person reads and searches, and "继续滑动看下一个",
  "轻触阅读原文" and the `在小说阅读器中沉浸阅读` family (eight phrases) are page furniture rather than
  article text - searching the vault used to surface them. `output/biz-daily/` keeps the fetched text
  byte-for-byte, because it is the only copy of the bodies and a cleaner with a bug there would destroy
  material that cannot be re-derived. Measured after the pass: 15,731 of 35,463 files carried a phrase
  before, **0 after**.

  **The cleaning lives inside `copy_to_vault`, and that placement is the fix.** It is not a one-off: this
  step re-runs, so a cleaner sitting anywhere else gets undone by the next sync - which is exactly what
  happened during development, when a plain `--vault-sync` restored the residue on 15,731 files because an
  earlier pass had cleaned the Vault copies while the copy function was still a dumb `write_bytes`.

  Two things are deliberately untouched. **The frontmatter**, because these are short words: `去阅读`
  occurs inside `如何去阅读一本书`, and the title is the only alignment key between a reading note and its
  source - measured, 0 of 35,060 files currently need it, so the guard is for the future and is written
  down as such rather than dressed up as a fix. **Fenced code blocks**, because `strip_wx_ads` also
  normalises whitespace, which is harmless for the summaries it was written for and eats indentation in
  code: 20 files carry fences and **10 of them would have been altered**.

  **What it actually deletes, measured instead of assumed.** It is `strip_wx_ads`, the same function the
  notes already use, so it does more than the eight phrases: `______` runs, `javascript:void(0)` links,
  the `原创 <账号名>` byline that WeChat pastes several times over, and repetitions of the same token.
  The byline rule alone fires on **9,334 of 35,463 files**. It never rewords prose - sampled 300 articles
  and classified every diff - but this *is* text removal, and an earlier draft of this entry claimed the
  pass only touched phrases and whitespace, which measurement did not support. The byline is page
  furniture and the account name survives in `source:` in the frontmatter, so the trade is defensible;
  the original is in `output/biz-daily/` either way.

- **`--vault-sync` had been deciding which days to copy by a marker only one writer sets.** The gate was
  `backfilled` in `.articles.json`, but that key is written by the backfill path only - so the 12 days
  produced by the `daily` path were never copied **and were never reported as skipped**, including two days
  (08-24, 08-25) with no directory in the Vault at all. The gate is now "the day has at least one `.md`
  besides `README.md`", which is what the flag always meant: 187 → 199 days, 33,232 → 35,463 files. The
  1,755 files still carrying residue after the first cleaning pass were exactly this population. The
  reading notes were never affected - every one of them points at `output/biz-daily/...` through
  `local_source`, not at the Vault copy (verified across five months, 1,144 of 1,144), so `wiki lint`
  reports the same result before and after.

- **`wiki lint`'s "similar titles" report now says out loud that its own threshold has stopped
  discriminating.** The rule (a common substring of ≥5 characters covering ≥40% of the shorter title) was
  set when there were 5,062 pages with long Chinese news headlines. At 22,374 pages full of short names it
  fires on coincidences - `AI Agent开发框架` against `生物信息学LLM Agent综述` - and reports **424,697**
  groups. A 20-pair sample confirms the rule itself holds, so this is the threshold and not the
  implementation; the printed line now carries that caveat rather than letting the number read as a
  finding. The same investigation turned up a second, older problem: the rule **cannot catch the case it
  was written for** - `打虎！陈勇被查` and `中建集团副总经理陈勇被查` are the same event with different
  headlines, and their longest common substring is 4 characters, so only 2 of the 4 motivating titles ever
  matched. The misleading claim in the docstring is gone; tightening the threshold is left as a decision
  because every variant trades one kind of miss for another.


## 1.7.0

### Added

- Article bodies are now cached as they are fetched, so a daily run can resume. The run used to be **all-or-nothing**: it fetches every article before writing anything, and the bodies only ever lived in memory, so any interruption discarded the whole day. On a 400-article day that is over an hour of fetching, and on 2026-09-22 it stopped at 105/403 having written nothing. Bodies are now stored under `output/.cache/fetch/<md5(url)>.md`: a re-run fetches only what is missing (a resumed article costs ~0s instead of ~20s, and it does **not** take the 8-12 s throttle sleep, because a cache hit sends no request), and switching between `--no-summary` and normal, or changing the classifier, no longer re-downloads the day. Only successes are cached - a failure would otherwise be remembered forever instead of retried. `--no-fetch-cache` forces a refetch.

- Topic exclusion: `dailyExcludeTopics` (comma-separated, e.g. `新闻,投资,学术`), settable with
  `weflow-cli config set dailyExcludeTopics "..."`, plus `--exclude-topics` on
  `generate_ai_report.py` / `generate_html.py` for a one-off override. This is a **display**
  switch: bodies are fetched and archived as usual, and the topic simply does not appear in the
  two views. Pre-fetch filtering was measured first and rejected - judging the type from a source
  name plus a title and digest agreed with the source-level configuration only 60% of the time on
  217 articles, with 48 false positives and no gold standard - and a skipped fetch is
  **irreversible**, since nothing gets archived. Excluding at the display layer also means
  changing your mind costs a regeneration, not a refetch. The exclusion is orthogonal to
  `--include-all` and to the inclusion score, it is applied identically by the report and the
  reader page, and all three lists in the report's **我拿不准的** section are filtered, so a
  report that excludes 新闻 cannot turn around and list 新闻 in its own uncertainty section.
  Excluding the focus topic is refused with a warning rather than obeyed: an empty subject makes
  the report either bodyless or exit with "未找到文章", which blames the wrong thing. A misspelled
  topic name is ignored **with a warning** - a silent no-op would look like the filter working.

- Source-level prior: `~/.weflow-cli/source_topics.json` accumulates how many articles each
  公众号 has been judged to publish per topic, from what the daily actually archived. A source
  with enough samples (`SOURCE_PRIOR_MIN_SAMPLES`) dominated by one topic (`SOURCE_PRIOR_SHARE`)
  is reported at the end of the run, and when that topic is one you exclude the run names it:
  `来源先验: 甲号 → 新闻（20 篇里 19 篇 = 95%）`. It **only reports - nothing is skipped**,
  because a pre-fetch skip is irreversible and this table is still growing. The table holds
  account names, so it lives outside the repository; counts are append-only and only articles
  that landed on disk are recorded, so the table and `output/` describe the same corpus.
  `stable_source_topic` returns `None` for "not known yet", and callers must not read that as a
  default topic. See D-037 and D-038.

- `test/config-keys.test.ts`: every key in `bin`'s `configurableKeys` must also be declared in
  the `CliConfig` interface, given a default, reset by `clear()` and read back by `load()`.
  These are the four ways a key can be accepted by `config set` and then quietly not survive a
  restart.

- `daily --no-summary`: judge without generating. Topic, relevance and the inclusion decision still come from the decision model, but **no LLM call is made at all** - no summaries, no tags, no concepts, no README briefing - so this run needs no DeepSeek key. Articles are still fetched and archived (the body is kept); the md simply carries no `## AI 摘要` section, and `.articles.json` records `summary: ""` rather than quietly substituting the platform's digest, because an empty heading reads as a failed generation and a digest reads as our summary - both claim something that is not there. Verified by running a 4-article day with a **deliberately invalid** DeepSeek key: it completes normally with no 401, i.e. nothing reached the LLM. Wired through `weflow-cli daily --no-summary` and `pipeline.py`; the downstream pipeline steps (action suggestions, wiki compile, AI report) still use an LLM, so a fully LLM-free run adds their `--skip-*` flags, and the pipeline says so when it notices.

- `sync run|status|verify`: a local message-sync checkpoint. `sync run` reads a time window, deduplicates against the previous checkpoint and records what it covered; `sync status` reports coverage without touching the database, so it still works while the database is locked. It does **not** advertise a stable cursor - overlapping windows plus local deduplication is what it offers, per D-027.
- Per-shard read reporting. Shard open and read failures used to be swallowed by a bare `except: continue`, so "read 31 messages" and "read one shard and silently skipped three" were indistinguishable from the outside. `--report-shards` (opt-in; without it the JSON is byte-identical) surfaces `scanned/opened/failed` and one entry per shard. On the machine this was developed against the report reads `message_0.db` 31 rows and `message_3.db` 1258 - exactly the shape of the shard-read bug fixed in 1.6.4, which was completely invisible at the time.
- A media coverage report on HTML export: `<prefix>_media.json` beside the parts, with a status and a reason for every media item (`embedded | cached | remote-fetched | missing | unsupported`). The exporter had been computing `COVER_STATE` counters and discarding them, and a media miss showed up only as a bare `[图片]` with no reason recorded. A real 120-message export reports 54 items: 35 embedded, 15 missing, 2 unsupported, 2 remote-fetched, with reasons `not-in-local-cache` and `voice-not-in-media-index`.
- `docs/SYNC_CONTRACT.md` freezing the `weflow-sync/v1` and `weflow-job/v1` state schemas, and `D-029` recording the additive-only boundary, why the identity omits `shard`, and why `sync retry` is deliberately not implemented.
- `python scripts/nt_decrypt.py verify-native`: check a passphrase against an encrypted database using only the standard library (PBKDF2-HMAC-SHA512 over the page-1 salt, then the SQLCipher page MAC). "Is this key right?" can now be answered when `sqlcipher3` is missing or built against a different SQLCipher - previously that question and a broken driver looked the same from the outside. It answers yes / no / cannot-tell, and does not raise on unusable input. The synthetic test fixture was also made faithful while adding this: it had been encrypting every shard with one fixed salt and the passphrase as a raw key, so it could not exercise per-shard key derivation at all.
- Article topic and relevance in the daily report are now decided by TypeSafe's Jev decision model (`scripts/jev_client.py`) instead of being parsed out of generated text. One request asks a 6-way `choice` for the topic and a 3-level `score` for relevance, and returns probabilities rather than a string with `【主题】` in it. The LLM still writes the summary, tags and concepts - Jev cannot generate text. `weflow-cli config set typesafeApiKey "..."` enables it; without a key the previous path runs unchanged, and `--classifier llm` forces it. See D-031.
- Two additive frontmatter keys on each article: `relevanceScore` (the raw score) and `topicConfidence`. The three-level cut points are provisional and uncalibrated, so the raw value is kept rather than discarded at the write step.
- The daily report ends with **我拿不准的**: the entries whose probabilities sit near the threshold, split into those admitted and those excluded, plus any article whose topic confidence is low enough that it may be in the wrong section. It is computed **locally, from frontmatter** - no extra model call - because asking a model to describe its own uncertainty means asking it to generate more prose. When the articles predate the probability fields it says so outright, rather than printing nothing and letting the absence read as confidence. See D-033.
- The daily report now asks whether an article belongs in the report, instead of inferring it. `worth_including` is a yes/no question riding along in the same decision request (measured: 12 questions cost 0.91s against 0.84s for 2, since `state` dominates the token count), and it is stored as `includeScore`. Observed to diverge usefully from `relevance`: an award announcement scored 0.79 for relevance but 0.03 for inclusion.

- `scripts/route_cards.py`: search your own conversations by describing what you are looking for. The decision model picks the real query words out of the n-gram fragments the question produces (measured: keeps 会议 at 0.77, rejects seven fragments at 0.11-0.40), and **ranking is local** - by how many messages in each session literally contain those words - because ranking sessions with the model was measured and does not work (all candidates scored 0.50-0.51 as yes/no and 1.74-1.76 on a 0/1/2 scale, regardless of 247 versus 8 actual hits). Retrieval reads WeChat's own `message_fts.db`, whose text is plaintext and whose integer `session_id` is the rowid of the same database's `name2id` table, so it needs no index of its own. Only the candidate words and your question leave the machine; `--keyword` keeps the whole path local, and message text never leaves. See D-036.

- Decision-model calls now record **which model actually served them**, and validate the `choice` contract on the way in. The API returns a `model` field naming the served version (`jev-1.13.0`) as distinct from the requested alias (`jev-latest`), and the daily stores it as `decisionModel` in `.articles.json` - so "production is no longer running what was measured" becomes visible instead of producing results that merely look fine. Every `choice` answer is checked before use: probabilities present, key set equal to the criteria, values in `[0,1]`, sum ≈ 1, and `choice` equal to the argmax; a non-argmax choice is not a wrong-looking answer but a normal-looking wrong one. `instructions` is also confirmed to accept a structured object (`{"goal": …, "rules": […]}`), though the daily's prompts deliberately stay as strings - changing them would move behaviour the cut points were calibrated against.

- When the decision model has judged an article, the LLM prompt no longer asks it to classify too. It used to ask for `【主题】`/`【相关度】` whoever was judging, so on the Jev path those answers were written and thrown away - the fields plus the six-category criteria and the three-level definitions came to 446 characters of prompt per article (57% of the prompt skeleton; about 9% of the total input, since the article body dominates), plus 10-15 output tokens. The **summary, tag and concept requirements are byte-identical between the two prompts** (a test asserts it), so what gets generated does not change; `--classifier llm` and any article whose Jev call failed still get the full prompt, keeping the fallback path byte-identical as D-031 requires. The choice is per article, not per batch - a failed judgement needs the LLM's own topic and relevance. Token savings are estimated from prompt size and output fields, not read from a bill: neither this client nor the decision-model client exposes usage amounts.

- The assistant's two untested core files now have coverage, via a synthetic harness rather than a
  live channel. `assistantMemory` gets 17 tests (working window, compression past the cap, the
  degraded path when the LLM refuses to compress, fact extraction cadence and noisy-output parsing,
  the fact cap, persistence across a restart) and `assistantService.handleMessage` gets 14 (built-in
  commands without any model call, the ReAct loop feeding a real tool result back, tool-result
  redaction, the unknown-tool and malformed-arguments paths, the 6-round cap, an LLM failure that
  must say so, audit lines, and memory wiring), plus 8 for the daemon start path. No network, no
  WeChat channel, no real home directory: `callLLM` is injected, the tools used are the two that
  only touch memory (`search_memory` / `save_memory`), and `HOME` is pointed at a temporary
  directory before the modules are imported. Two invariants the harness exists to hold: a tool
  result is redacted **before** it can leave the machine, and the audit log never contains message
  text. One sharp edge was found and **documented instead of changed**: fact de-duplication uses
  mutual containment, so an existing `事实 1` silently blocks a new `事实 10`.

- 11 of the assistant's 12 tool branches are now executed by tests, through stubs on the exported
  `chatService` / `wereadService` singletons and a replaced `fetch` - so no database, no network
  and no real home directory. Before this, no test had ever run a tool branch: only three pure
  helpers were covered, and the rest of the surface was unverified. The branches now pinned
  include: the strict-mode body mask applied **inside** `get_messages` (so third-party chat text
  cannot appear in a tool result), `read_favorite` refusing an unsafe link **without issuing any
  request at all**, its single retry for WeChat's WAF challenge page and the `content_noencode`
  fallback, the "deleted by the publisher" case, out-of-range tool arguments becoming a readable
  parameter error, ambiguous contact names asking for a more precise one (and an exact name
  winning over a partial match), and a tool that throws internally returning a readable failure
  instead of rethrowing into the ReAct loop. **Not covered, deliberately**: `get_todos` spawns a
  Python subprocess against the real database and has no cheap stub point.

- The assistant's resident loop is now driven by tests too - who gets answered and who is denied,
  without a WeChat channel: `WechatMessageService.prototype` is replaced, the token comes from a
  stubbed `configService.get`, and the queue is drained by awaiting it. Pinned: an empty allowlist
  denies everyone with an audit line and **no model call**; a non-text message is ignored without
  spending quota; an exhausted quota replies "额度已用完" and does not call the model; the quota
  resets across a date change; two messages are processed strictly in arrival order (the serial
  queue is what keeps the memory window from interleaving); a group needs all three controls
  (group allowlist, sender allowlist, @ mention) and is denied with a distinct reason for each
  missing one; and one message that throws does not take the loop down with it.

- The privacy wiring - which config value decides "this data does not leave the machine" - is now
  tested. Existing privacy tests called `redactText(text, mode, localInference)` with explicit
  arguments, so the function was covered while the thing that *derives* that boolean in
  production was not: `PrivacyGate.isLocalInference()` reads `aiEngine`, and `engineConfig()`
  decides where the request is actually sent. Pinned: only `ollama`/`lmstudio`/`local` count as
  local inference and skip redaction; a custom `aiBaseUrl` is still cloud, so swapping in a relay
  does not quietly stop PII masking; local engines point at `localhost` with `key: null` and a
  trailing slash on a custom base URL is stripped; and `reviewEvidence` refuses to put chat text
  on the wire without an explicit `--allow-cloud` (**without issuing any request**), redacts the
  transcript when it does, and keeps it intact under local inference.

- The assistant's single-round fast path (D-035) is implemented and **off by default**. It asks the local
  decision layer one question - "must this be answered from local data, and if so which of these nine
  capabilities" - then pre-dispatches that one tool, so the ReAct loop's first request already sees the
  result: two model round trips become one. Only tools with closed or empty arguments are routable
  (`list_sessions`, `get_stats`, `get_daily_report`, `get_sns`/`get_weread`/`get_todos` modes); a question
  like "summarise my chat with X" needs a free-text argument a closed-set question cannot produce, so it
  falls back - passing the raw message as the argument would manufacture exactly the failure this
  decision was written to avoid (a wrong tool, and a confident answer built on an irrelevant result).
  `config set assistantFastRoute log` records "would have routed to X" and changes nothing; `on` enables
  it. Every uncertain exit - judge unavailable, non-numeric probability (`Number(true)` is 1, so a boolean
  `noul` would have routed *certainly*), low confidence, unknown capability - falls back to the previous
  behaviour rather than to a weaker new one, and a test compares the fallback transcript field by field
  against the baseline. The dispatch-and-audit step is now one shared implementation, since "no tool
  dispatched without the audit line" is the property that must not regress. Measured on 17 questions
  against the real decision layer (`scripts/assistant_route_probe.ts`): 0 wrong routes, 10 routed
  concretely, ~1.33 s per decision, 2 fell back - with the probe's own expectations, not human labels.

- First-run setup for the assistant now says what to do and, more importantly, **which ID to allowlist is
  not guessed**. The assistant denies every sender until `assistantWhitelist` is set, so a fresh
  `login-wechat` used to end in silence: talk to your own bot, get nothing back, and go digging through
  logs for the reason. Two sources of that ID exist and only one is verified - the login response carries
  an `ilink_user_id` while the allowlist matches the inbound `from_user_id` (documented as an
  `@im.wechat` ID), and nothing in this repo connects the two, so the login path does not write the
  allowlist. Instead, while the allowlist is empty the daemon prints the **first denied direct message's**
  full sender ID together with the exact `config set` line to run, once, and never for a group (a group's
  sender is a member, not the person to allowlist). Auto-configuring an allowlist from an unverified
  identifier would have failed in the worst way available here - non-empty, so it looks configured, and
  still denying you, with the one-time hint disabled because the list is no longer empty.
  `assistant log --json` still returns metadata only, never log content.

- The assistant now names **all three** ways out when the strict privacy mode hides chat bodies. It had
  said only "switch strict mode off", which omits the option that actually matches a privacy worry: a
  local engine (`aiEngine=ollama`/`lmstudio`) leaves the machine out of it entirely, and strict-mode
  masking is skipped there by design because nothing is sent anywhere. The system prompt now requires
  it to list balanced (bodies leave, PII masked), a local engine (nothing leaves), or staying as is -
  rather than presenting one of them as the only choice.

- A `隐私` built-in command in the assistant: send it and the reply lists the current privacy mode, what the
  tools actually receive (masked, original, or not sent at all), and the exact `config set` lines to
  change it - including the local-engine option when inference is in the cloud. It is **read-only on
  purpose**: a chat message must not be able to weaken a privacy setting, so the mode is changed on the
  machine, not from inside the conversation.

- The assistant claimed it had called a tool and been blocked by strict mode, **without calling any tool at
  all** - the audit line read `TURN_DONE 264B tools=0`. Two things changed: the privacy state is now written
  into the system prompt as a **fact about the current mode** instead of a conditional ("if strict mode hides
  bodies, then ..."), and a rule says not to conclude anything about tool output before actually calling the
  tool. **The first explanation for it was wrong, and measurement said so**: this release's notes originally
  attributed the missing call to that conditional. A probe of the same question against the real model - four
  prompt variants (current, hypothesis-sentence only, with the model's own previous "blocked" answer seeded
  into its window, and the complete pre-change prompt) x 8 runs = **32 calls - called the tool 32 times out of
  32**. The prompt was therefore not the cause, and the cause of that single occurrence is unknown (sampling
  variance is the likeliest). The changes stay, because stating the current mode as a fact is right on its own
  terms, but they are **not** presented as a proven fix. What actually caught this was the audit line: a
  per-turn `tools=N` count turned "the assistant says it looked" into "the assistant did not look".
- A **tool-use guard** in the assistant: if the router judged that a message needs local data and the turn
  then produced **no tool call at all**, the model is pushed back once - "you hold no tool result; call a
  tool or say which one you called and what it returned" - and the loop runs again. It exists because two
  live answers said "I did look it up, the content was masked" while the audit showed `tools=0`; 40 probe
  calls against the real model could not reproduce it, so this is a code-level **contradiction check**
  rather than a theory about the cause. The trigger is the routing decision, so: it never fires in `off`
  (no signal), and it **does** fire in `log` - deliberately, because `log` promises that *routing*
  changes nothing, while this is a safety behaviour, and the observation period is exactly when a
  fabricated "I looked" is most likely to be noticed. It fires at most once per turn, only on the
  contradiction, and a failed push-back keeps the reply it already had. `TOOL_GUARD_PUSHBACK` in the
  audit is the line to grep; the loop is now one shared implementation for both passes.

- **Non-text messages are no longer dropped when reading a conversation.** `parsedContent` was filled only
  for `local_type == 1`, and a non-text body is a zstd-compressed BLOB that "is not a str, so it becomes
  an empty string" - so images, stickers, files, quotes, transfers, red packets and **revoke notices**
  all arrived downstream as empty. In a real 44-message conversation the three "empty" messages turned out
  to be a revoke notice and two stickers, and the assistant answered, truthfully, that it could not read
  the content. They now get a display form: the type code is derived (`local_type = apptype * 2**32 + 49`,
  49 being the appmsg family) rather than tabulated, the XML is decompressed when it is zstd, and the
  useful part is carried through - `[文件] Base.csv`, `[引用] <quoted text>`, `"某人" 撤回了一条消息`,
  `[转账] 微信转账`, `[表情]`. An unknown app type says `[应用消息]` rather than guessing "link", and an
  unknown type says `[未识别的消息类型 N]`: **a non-text message never becomes an empty string again**, and
  a test asserts that over a list of types. The assistant tool now prefers `parsedContent` for non-text
  messages, so raw XML (md5, cdn urls) no longer goes into the model's context. Also fixed a latent wrong
  value: `getMediaStream` labelled **everything** that was not a video as `mediaType: 'image'`, text
  included (it has no callers today, but a wrong value in a public method gets believed eventually).

- The assistant's memory file now carries a **format version** (`version: 1`, conversations under a
  `users` key). A file without a version is the previous shape and is migrated; any other version is
  **refused** - renamed to `assistant_memory.json.unreadable-<timestamp>` and announced in the log and the
  audit - rather than parsed by guesswork. A file that cannot be parsed at all takes the same path, because
  it may be the only copy. The criterion for what counts as a structural change (and therefore a bump) is
  written down next to the constant: renaming/removing a field, changing its meaning or units, or changing
  the key space; **adding an optional field does not**, and a test pins that unknown fields in a
  same-version file are ignored.
- Long-term facts gained **provenance and usage**: each fact records the user turn it was extracted from
  and the sentence that triggered it (`sourceTurn`, `sourceQuote`), and the time it was last retrieved
  (`usedAt`). A fact can now be checked against what the user actually said, and stale facts are
  distinguishable from live ones.
- Fact de-duplication no longer loses the more specific version. It used to treat mutual containment as a
  duplicate, so `项目叫 weflow-cli` blocked `项目叫 weflow-cli 并开源` - the more precise statement could never
  be stored. Now the longer, more specific fact replaces the general one (normalised comparison, with a
  length-ratio guard so that two facts merely sharing a short fragment stay separate). The remaining
  ambiguity is documented in a test: two facts that are prefixes of each other resolve in favour of the
  longer.
- The working window compresses on **two gates with different retention rules**, because a fixed turn count
  is window-independent and goes wrong as soon as the model changes. The turn gate (many short turns) keeps
  about half; the budget gate (a few long turns) keeps what fits 16% of the input budget, and the character
  bound wins over the turn floor - six 6,000-character turns are 36,000 characters, and no turn floor
  justifies exceeding the budget. Both rules are clamped to the window length, which fixed a real bug: a
  computed retain of 6 in a 5-turn window turned into `slice(-1)`, i.e. keeping exactly one turn.
- The rolling summary is now a **fixed eight-section skeleton** (用户诉求 / 技术要点 / 涉及的文件与命令 /
  错误与修复 / 待办 / 当前进展 / 下一步 / 关键上下文) with an explicit merge law: keep what is still true, drop
  what is stale, produce one summary, never copy the previous one verbatim. An empty section writes
  `(none)`; a section is never dropped. Free-form summaries were where compression quietly lost information.
  The extraction prompt also now asks only for what **the user stated**, not for the assistant's guesses.
- A memory file that could not be loaded is announced at startup (`⚠ 记忆: …` plus a `MEMORY_LOAD_ISSUE`
  audit line) instead of silently presenting an empty memory, which reads as "it forgot me".

- Facts are now **selected for injection by relevance** instead of all being sent every turn. Thirty facts at
  ~72 characters each is about 2.1 KB per request, and the ones unrelated to the question are noise - which
  costs more than money. Selection ranks by direct containment first, then character-bigram overlap, then
  recent use (`usedAt`) and recency; the selected facts keep their chronological order so the block still
  reads as a list. The prompt now **says how many were left out** ("另有 N 条与这次问题关系较远，未列出"):
  claiming "here is everything I remember" while sending a subset is worse than sending less, because the
  model then believes it has seen it all.
- Local data entering the system prompt (the rolling summary and the memory facts) is now wrapped in a
  `<weflow-local-data source="…">` frame, with **any occurrence of the frame tags inside the content
  neutralised**. The threat is frame spoofing: chat text, article text and a stored fact can all contain
  `</weflow-local-data>` followed by something that reads like a system instruction, and without escaping
  the data could close the frame and speak as the system. This does not make the model immune to
  instructions hidden in data - it only removes the ability to **close our frame**, which is the part we
  can guarantee. The idea came from the same `deepseek-harness` audit: it treats referenced session content
  as untrusted and keeps its injected instructions tag-safe for exactly this reason.

- Fact selection now has a **relevance floor**, applied **before** the budget cut. Measuring the earlier
  version showed the flaw: the budget is counted in characters, thirty short facts came to about 1,080
  characters, everything fitted, and "select by relevance" had degraded into sorting - i.e. full injection
  again (2,483 bytes of facts per request). With the floor, an unrelated question injects eight recent
  facts as a fallback (791 bytes) and a question matching one fact injects 390 bytes; the "另有 N 条" note
  appears in both cases. A relevance-only fallback is intentional: memory itself is context, so injecting
  nothing at all is worse than injecting the most recent few.

- Two more assistant tools, and the Python-calling code is now one implementation instead of two.
- `search_chats`: "where did we talk about X" across every conversation. It runs `scripts/route_cards.py`
  (the decision model picks the query words, ranking is local against the message full-text index) and
  reuses that script's own egress gate; only the question and the candidate words leave the machine, never
  chat bodies - and the excerpts it does return go through `privacyGate.maskMessageBody`, the same rule
  `get_messages` follows, so strict mode masks them here too.
- `who_owes_reply`: who is waiting on you, from `scripts/reply_debt.py --json`. It reports who/ how long /
  how likely and deliberately **not** what they wrote; ask for a specific person with `get_messages`, which
  does the masking properly.
- `route_cards.py` gained a `--json` output for this (the JSON is the last line, since the human-readable
  progress lines still go first) with a test asserting that shape and that `--keyword` stays offline.
- New `src/services/pythonBridge.ts`: the single way to call an in-repo Python script and get JSON back.
  There were two implementations before (`get_todos` via `execFile` with argv, the router via `spawn` with
  stdin), each with its own timeout and error handling - exactly the duplication this repo keeps finding.
  The bridge classifies failures (timeout / non-zero exit / no JSON / the script reporting `success:false`)
  instead of collapsing them into "execution failed", does not throw at callers, and is injectable so the
  tool branches can be tested without spawning a process - which is what finally makes `get_todos`
  testable, the one tool that had been left uncovered for that reason.

- Two more assistant tools, taking the set to 16.
- `search_semantic`: meaning-based search for when literal words miss (`search_chats` matches literal strings
  only). The query travels in `WEFLOW_SEARCH_QUERY` rather than argv, following the rule this repo already
  tests for other readers - user text must not show up in a process list. Being explicit about the egress:
  the query is embedded by Aliyun (百炼 text-embedding-v4) and the candidate snippets are reranked by the
  decision model, both existing cloud paths in this repo, and it needs an index built first
  (`weflow-cli search-index`).
- `export_chat`: write a conversation out as HTML with images. It is the first **write** tool the assistant
  has, so its boundary is fixed in code rather than left to the prompt: it only ever creates a **new**
  directory under `output/exports/` (the model cannot supply a path), the name carries a timestamp, and if
  that name is taken a numeric suffix is appended - "never overwrite" is a property, not an intention.
  The root is overridable with `WEFLOW_ASSISTANT_EXPORT_ROOT` (tests use a temp directory; a test run must
  not write into the repository).
- Deliberately **not** tool-ified, with reasons recorded rather than left implicit: `evidence-review` and
  `vault promote` have their own preview-and-confirm gates for a human at a terminal, and routing a chat
  message around those gates would defeat the reason they exist; sending messages is outward-facing and
  irreversible, and the repository does not implement remote silent control; changing privacy settings, the
  allowlist or the sources stays on the machine.

- Three gaps in existing tools closed rather than three new tools added - each was a case where the CLI could
  already do it and the tool was just narrower than the question:
- `get_sns` gained mode `users` ("who posts the most"), aggregated locally from the timeline it already
  fetches, so it adds no new egress; the CLI had this as a subcommand and the tool only had timeline/stats.
- `export_chat` gained a `format` argument (`html` default, plus `txt`/`json`/`excel`). An unrecognised format
  is a parameter error, not a guess, and the reply names the format it wrote.
- `search_favorites` no longer requires a keyword: with none it lists the most recent favourites, which is a
  question people actually ask. "The collection is empty" and "nothing matched that word" are now different
  sentences, as they were for the search case.

### Changed
- Image downloads during the daily run are concurrent (6-way). They were sequential at 0.37 s and 135 KB each - about 18 minutes per 190-article day - even though they come from `.qpic.cn`, WeChat's CDN, which a browser fetches in parallel anyway. Same three articles: 17.2 s → 2.1 s. The same change fixed the map: a failed download used to be recorded in `.image_map.json` **before** it was attempted, and the reader injects that map as `window._IMG_MAP`, so the page was told to look for a local file that did not exist. Only files that are actually on disk are mapped now, and duplicates in a page are fetched once (31 image links in one article were 17 distinct images).
- LLM summaries are generated concurrently, so a 190-article day spends about 2 minutes there instead of 9 (measured 2.27/2.92/2.45 s per article). The calls are **prefetched, not the loop rewritten**: responses are filled back by their original index and the existing loop still does the parsing and the field writes in the same order, so every fallback branch behaves exactly as before - a failed call comes back as an error and the loop re-raises it into its own `except`. The per-article 0.3 s pacing moved into the worker, so the request rate to the provider is unchanged. The stage now prints `摘要完成 N/M 篇，耗时 Xs（6 并发；串行约需 Ys）`, the shape the classification stage already used.
- Daily article fetching now asks for compression. `urllib` does not send `Accept-Encoding` by default, so this machine was downloading every 公众号 article page - 3-4 MB of inline JS and CSS - uncompressed. Measured on the same four articles: **3.3-3.5 MB and 33-40 s before, 0.7-0.8 MB and 6-10 s after**, with the decompressed page identical in size and `js_content` / `rich_media_content` still present, and the parsed markdown byte-for-byte the same length. On a 190-article day that is roughly **130 minutes of fetching down to 33** - and fewer bytes cross the wire than before, which is the same direction as the deliberate per-article throttle rather than against it. Where the rest of a many-source day goes is now measured too: image downloads ~18 min (0.37 s and 135 KB per image, sequential), the 8-12 s inter-article throttle ~32 min, the serial summary loop ~11 min - so the throttle is now the largest single line item.
- Daily classification now runs concurrently **before** the serial summary loop instead of one article at a time inside it. Classification has no dependency on the summary, so serialising the two only ever meant queueing N network waits behind N model calls. Measured on 12 real articles: 3.3s at 6 workers against ~12s serial, so a ~190-article day goes from ~184s to about 30s. The concurrent stage prints one progress line (`分类完成 N/M 篇`, with the elapsed time and the serial estimate) because per-article logs stop being meaningful once it is parallel; the `M` is the number actually asked, so an article that failed to classify is visible rather than inferred.
- The three-level cut points for relevance had to be chosen before there was anything to calibrate against. Observed scores span `[0,2]`, so the levels are split at 0.5 and 1.5. On a 6-article trial with the shipped criteria nothing crossed into 高, so the report's `relevance != '高'` gate stays about as closed as before - it is now **able** to open, which it never was.
- The HTML exporter now tries the conversation cache before the network when resolving an article thumbnail; it had been downloading covers it already had on disk.
- `collectMessagesInRangeDetailed` distinguishes why paging stopped. The original loop ended on a short page exactly as it ended on an exhausted conversation, so a short page caused by offset shifting on a live database looked identical to having reached the end. The original function is unchanged; the variant is used by the new sync path and available to the export path next.
- Message reads adapt to the shard's actual columns instead of assuming a fixed schema. The read used to select fourteen columns while consuming six, so a WeChat version renaming any of the other eight made every shard raise - and the conversation came back **empty with no error** unless `--report-shards` was used. The read now selects only the columns it consumes, and a shard that lost one is read anyway with the loss named in `missingColumns`. A shard where none of `create_time`/`local_id`/`server_id` survives is reported as `SCHEMA_MISMATCH` and makes `coverage` partial. `export_chat_html` reads rows by position, so there a missing column keeps its slot as `NULL` rather than shifting the fields after it - a shifted export would have been silently wrong data rather than an obvious failure.
- `messages --from <unix>` / `--to <unix>` bound the read in SQL, and `sync` passes its window lower bound through. **This measured no faster** on the conversation used for development (519 ms unbounded vs 514 ms from the newest message, 925 messages over 4 shards) because the cost is process start plus 256000-round PBKDF2 per shard, not row transfer. It is there for very large conversations and as the prerequisite for a stable cursor; `sync` still applies the window itself, so backends without range support stay correct.
- Two closed vocabularies that the code compares by literal are now declared once instead of twice. The message **anchor columns** (`create_time`, `local_id`, `server_id`) had three copies - a named one, a second literal in the same file's `ORDER BY`, and a third in the exporter - and moved into `nt_common` alongside the other shared NT plumbing. Their **order is behaviour**: one use is a set membership test (order irrelevant) and the other is the sort key, so listing `local_id` first would silently reorder every conversation read. A test pins `create_time` first, the tuple type (a set would let the order follow the interpreter's hash seed), and the literal's absence from both readers. The relevance levels moved to `_utils` beside `TOPICS`, with `DEFAULT_RELEVANCE` naming what an unclassified article is recorded as - the value every failed classification path lands on, and the reason the corpus once read 中 for 2199 of 2201 articles even though 中 reads as a positive judgement rather than "not judged". `extract_todos.py`'s identical `['高','中','低']` is deliberately left uncoupled: that is the `--urgency` vocabulary, which merely shares three characters.

### Fixed
- The fetch guard in the assistant (`isSafeUrl`, used by `read_favorite` before it fetches
  a link found in a favourite) had two holes, found by testing it for the first time. **IPv6 was
  not handled at all**: `[::ffff:127.0.0.1]` (an IPv4-mapped loopback), `[fd00::1]` and
  `[fe80::1]` were all allowed, so a favourite could have pointed the assistant - a process
  holding the local database handle - at loopback or link-local space. In the other direction,
  the private-range regexes were matched against any hostname, so the legitimate public domain
  `10.example.com` was refused as unsafe. The dotted-quad checks now apply only when the
  hostname really is four dotted octets, and IPv6 is refused by prefix (`::`, `::1`, `::ffff:`,
  `fc00::/7`, `fe80::/10`). Measuring also retired an assumption: Node normalises integer IPv4
  forms (`2130706433`, `0x7f000001`) to `127.0.0.1` before this function runs, so those were
  never a bypass - now pinned by a test instead of believed. The guard remains a denylist of
  known forms, not a proof that an address is publicly routable (NAT64 is uncovered), and the
  code says so. See D-040.

- `assistant start` now actually starts the daemon, and reports success only when it does. The child
  was spawned without `--yes` while `assistant run` confirms through `inquirer` on a stdin the
  daemon had set to `ignore` - so the child died on the prompt while the parent printed
  `✓ 守护进程已启动 (pid …)` and wrote a pid file. `~/.weflow-cli/` contained **no `assistant.log`
  and no `assistant.pid` at all**, which is how the documented flow turned out never to have
  completed. The env marker that appeared to guard the path (`WEFLOW_ASSISTANT_DAEMON=1`) was read
  by nothing and was constructed as an env **key** containing `=`; both are gone. The parent
  confirms and passes `--yes` explicitly, and success is now observed: the child is watched for
  700 ms and a dead one is reported with its exit code and the log tail, **without** writing a pid
  file. A spawn `'error'` event is handled as well - without a listener Node turns it into an
  uncaught exception in the caller. Verified live: it now reports
  `子进程启动后立即退出 (code 1)；日志尾部: Error: 未登录消息通道, 先运行 weflow-cli login-wechat`,
  which is the actual blocker on that machine (no `wechatOcToken`, empty allowlist). See D-039.


- A daily run wrote **two different topics for the same article**. `.articles.json` defaulted a missing topic to `''` while the step that names the folder and writes the md frontmatter defaulted it to `学术` - seven lines apart, neither reporting anything. The 2026-09-04 output shows the split directly: 178 articles, every md under `学术/` carrying `topic: 学术` (including "OpenAI 深夜发布 GPT-6 Astra" and an AI-tool launch), and every entry in that day's `.articles.json` carrying `topic: ""`. Downstream reads the JSON, so the admission gate `topic != FOCUS_TOPIC and relevance != '高'` dropped the whole batch without a word. It is reachable without anything unusual: `daily --no-ai`, or a daily run with no API key, skips classification entirely, so no article has a `topic` key at all while the write phase still runs. The fallback is now one constant (`_utils.DEFAULT_TOPIC`) applied by one function that both normalises and groups (`biz_daily._group_by_topic`), so "the topic used for the folder" and "the topic written to the JSON" cannot be different values by construction. It validates **membership** in `TOPICS` rather than mere emptiness, and the run prints how many articles fell back, so a whole-batch fallback cannot pass as a normal classification. `test/default_topic_test.py` pins the grouping key, the md frontmatter and the JSON entry to the same value, and the fallback literal to one place; the checks were mutation-tested. The **same shape seven lines away** sat in `tags`: the md writer defaulted a missing key to `[topic]` and the JSON writer to `[]`, so those same 09-04 articles read `tags: ['学术']` in the md and `tags: []` in the JSON. Both now call `_tags_for_write`, which follows the convention the codebase already had (three classification paths write `[topic]` themselves) while still keeping a *present but empty* list empty - that is a different case, and collapsing it would just be a new default written in two places.
- A leaked database handle when a shard opened but its key was rejected: the connection was left open, which on Windows keeps the file locked.
- `coverage: 'partial'` now also covers a shard that opened but could not be read as asked (`SCHEMA_MISMATCH`, `WINDOW_UNAVAILABLE`) rather than only `READ_FAILED`. All three describe rows that were not read. A shard that never opened still reports `unverified`, unchanged. A shard read with columns missing is **not** partial - its rows did come back.
- A shard whose `Name2Id` table is absent no longer loses its messages: sender names are unavailable, the rows are still returned.
- A windowed read can no longer pass as covered when a shard cannot express the window. On a shard without `create_time` the read has nothing to filter on: it now says `WINDOW_UNAVAILABLE` instead of returning rows that the window filter then silently drops while `coverage` still said `complete`. No real WeChat schema observed so far triggers this - it is a hypothetical-path fix, tested against synthetic shards.
- `awaiting --html <path>` writes a one-page, **self-contained**, shareable summary: headline counts, a table of verdicts with probabilities, debt age, conversation kind and evidence strength, and the uncertain bucket. It deliberately carries no chat text - only probabilities, counts and day counts - which is what makes it safe to show someone else. Contact display names are escaped, and the renderer passes through a fixed set of fields, so a message body attached to a row cannot leak into the page. The footer states what the numbers are not: no gold standard, run-to-run variance near the threshold, and that thin evidence is not a conclusion. See `--html`.
- `scripts/quality_eval.py`: the way to finally check whether the probabilities mean anything. `sample` draws a stratified sample of real articles and scores each one through the **production** path, then writes a file with two blank fields per article (`topic`, `include`); `score` reads it back and prints topic agreement for both Jev and the stored labels, a **calibration table** (per probability bucket, what fraction the human actually said should be included), and a threshold sweep naming the cut point that best matches the human. Labels live in `~/.weflow-cli/labels/`, never in the repo. Every number it has produced so far has been a comparison against an imperfect baseline; this is the first thing that can replace that with a person's answer. 49 articles sampled and scored for ~$0.005.
- `decide --over <glob> --ask <text>` batch mode: one glob times one set of yes/no questions expands into N×M questions in a single request, and the response carries a `batch` mapping so the caller never parses question names to find out which file an answer belongs to. `--max-chars` (default 1500) is reported back in the response, because the evidence you feed is what sets the ceiling - measured: the same 132 questions scored 77.3% agreement against a baseline at 14 lines per file and 88.6% at 1500 characters. `capabilities --json` now declares the two input paths separately (`readsLocalData: {request: false, over: true}`), since only `--over` reads local files.
- `weflow-cli decide --request <file>`: a local judgement primitive. Takes a caller-supplied `{state, questions}` and returns typed answers with probabilities, plus the token count and the cost of the call, from one request. It reads no local data - the state is whatever the caller provides. Requests are validated locally so a malformed one fails with a reason instead of a service-side 422. **Not exposed over MCP**: an MCP client driving local outbound calls is a new egress surface and needs its own decision (recorded as `mcpExposed: false` in `capabilities --json`). See D-034.
- `weflow-cli awaiting`: who is waiting on a reply. Asks one decision-model request per conversation and prints a ranked list; `--dry-run` previews what would be sent without any egress, `--yes` runs, and it is registered in `capabilities --json` (D-018). The underlying script is `scripts/reply_debt.py`: it asks one decision-model request per conversation whether the thread is sitting on a reply the user owes, and prints a ranked list with probabilities, debt age, and conversation kind. It is **not** the same question as `extract_todos.py`, which scans up to 80 conversations into a *single* LLM call asking whether any task was mentioned - that call has nowhere to record *who* is waiting. Judgements here are per-conversation, so each one knows whose it is. 25 conversations judged in ~5s at 6 workers. Each row prints the strength of its evidence, because a score derived from a two-character message is not the same claim as one derived from a paragraph. See D-033.
- Search results are reranked by a decision model. `semantic_search.search()` scored by embedding similarity and took `argsort[:top_k]` - there was no second pass at all, and the keyword fallback (used whenever embeddings are unavailable) was cruder still. It now asks one question per candidate in a **single** request (~1s for 20 candidates; measured 0.84s at 2 questions against 0.91s at 12) and reorders by the probabilities, keeping `score` as-is and adding `rerankScore`. `--no-rerank` restores the previous behaviour. See D-032. Verified on real data: an article about PM2.5 and plant water-use efficiency, planted at position 4 of 8, came out first at 0.94 against 0.01-0.04 for the rest.
- Transient decision-model failures are retried (429/5xx/529, short backoff). A live `HTTP 529 system_overloaded` was hit while building the reranker - the service launched on 2026-09-15 and being saturated is plausible. Auth failures are not retried.
- A preview no longer requires the API key it is meant to help you decide about spending. `awaiting --dry-run` used to check for a key first and refuse without one, which put the cost of entry *before* the menu.
- Non-text messages (images, voice, stickers) no longer reach a decision model as blank lines. WeChat stores them with empty `message_content`, so `reply_debt.py` sent `对方：` with nothing after it and got a confident answer back from the blank. They now carry a type label. See D-033.
- `build_index` now indexes articles. `collect_articles()` filtered directory entries with `glob(' marriage*.md')` - a leading space and a `marriage` prefix, matching **0 of 188** files in a real topic directory. So the semantic index had never contained a single article, only chat messages, and nothing reported it. **The next `search-index` run will index articles for the first time and therefore consume embedding calls it never spent before** - that is a deliberate rebuild, not something a routine command should do silently.
- `semantic_search` imports `numpy` and `sqlcipher3` lazily now (`require_numpy()` / `require_sqlcipher()`, the pattern `nt_decrypt.require_sqlcipher` already used). Previously a missing dependency called `sys.exit()` at import time, so the keyword-only and reranking paths - which need neither - were unusable on such a machine, and no test could import the module at all.
- Batch mode in `decide` shipped without tests and crashed on first use: a deletion patch had left dead code in `main()` that the batch branch fell into, referencing an undefined variable. Found by running it, not by reading it, which is the point - `test/decide_test.py` now covers the batch path, including that it reaches the model at all.
- `relevanceScore`, `topicConfidence` and `includeScore` never reached `.articles.json`, only the markdown frontmatter - and the report reads the JSON first. So the probability fields were invisible on the report's **primary** path. Introduced with the fields themselves, found by running a real dry-run and seeing the new section claim there were no probabilities, while the frontmatter plainly had them. Their serialization is now a named function with a test.
- `dashscopeApiKey` is a first-class config key now: declared in `CliConfig`, **encrypted at rest** like the other secrets, and settable with `config set`. It had been read by `rag_chat` and `semantic_search` while not existing in the schema at all, so `config set dashscopeApiKey` was refused and the scripts' own error text could only tell the user to hand-edit `config.json`. Their reads now go through `_utils.get_dashscope_key`.
- `config set favPassphrase` works. It was in `ENCRYPTED_KEYS` and read by `biz_daily` and `reply_debt`, but was missing from the `configurableKeys` allowlist - so a first-class secret could be neither set nor rotated through any documented path, and hand-editing a file whose field is ciphertext does not produce something usable.
- Two static checks now enforce what that audit was looking for: every key a script reads is declared in `CliConfig` (`test/config_keys_declared_test.py`, with a justification-required exception list), and no script reads an encrypted key without decrypting it.
- `nt_decrypt` and `export_chat_html` shared four same-named helpers that were **not the same code**, and they are now one implementation in `scripts/nt_common.py` (`discover_message_shards`, `derive_database_key`, `table_columns`, plus the exclusion set). The two differed in contract, not just in wording: `discover_message_shards` in `nt_decrypt` returned `[the configured database]` when it globbed no shards, while the exporter's returned an empty list and left the compensation to its call site. A second caller that forgot to compensate would silently read zero shards. `derive_database_key` and `table_columns` were byte-identical apart from docstrings. The never-empty contract is now the only one, the exporter's `if not shards: shards = [db_path]` is gone, and `test/nt_decrypt_shards_test.py` pins the single implementation by **identity** rather than by "the two agree" - two copies that happen to agree is exactly how this drifted in the first place.
- `nt_decrypt.load_contact_names` no longer leaks its connection when the read fails: `conn.close()` sat at the end of the `try`, so any exception before it left the handle open, which on Windows keeps the file locked (the same shape as the shard-read leak fixed earlier). It also keeps the names it did read instead of discarding all of them.
- The keyword-search fallback no longer returns generated report artifacts as articles. Searching for 环境 空气质量 returned **行动建议 — 2026-08-30**, a file the daily pipeline writes, not an article. The artifact exists at **two depths** (`<day>/行动建议.md` and `<day>/<topic>/行动建议.md`, four of each on the real data), so filtering by path is not enough - the fix uses the same predicate `quality_eval` already applies: a real article carries `url:` in its frontmatter. The index-building path never had this problem because it only walks topic directories, which is why it went unnoticed: **the two paths disagreed, and the unfiltered one is the one that actually runs** (the index has never been built on this machine).
- Four scripts read `deepseekApiKey` straight out of the config file while every other reader decrypts it first: `annual_report`, `classify_daily`, `extract_todos` and `rag_chat`. Since that key is in `ENCRYPTED_KEYS`, `config set` stores it as `lock:<ciphertext>` - so those four would hand `lock:...` to the provider as an API key and report an auth failure that says nothing about why. **It has not surfaced only because on this machine that one key happens to be plaintext**, written by something that bypassed `config set`; every other encrypted key on disk is ciphertext. Rotating the key with `config set` would have broken all four at once. They now go through `_utils.get_api_key`, and `test/encrypted_config_test.py` statically fails the build if any script reads an encrypted key without decrypting it - while accepting the repo's existing `*_enc` convention (hold the ciphertext, decrypt later), which seven correct call sites use.
- Four declared-but-unused things are gone, each of which described behaviour the code did not have: `biz_daily.MAX_ARTICLES = 50` with a comment claiming it capped fetching (never read; `--limit` is what works, and a normal day is 150-270 articles); a `CONFIG_PATH` in the same file (config goes through `_utils.load_config`); `_utils.parallel_map` (a concurrency helper with no callers); and fifteen lines of **unreachable** code after `search()`'s return, which returned a `dict` while the live code returns a `list` - a dead block documenting a contract the function no longer has. Their imports went with them.
- The article prompt no longer contradicts itself about the topic list. `TOPIC_PROMPT` generated its "must be one of" line from `TOPICS` (six categories) but hardcoded **five** in the two reminders further down, and the judging rules had no entry for 政治 at all - a category that accounts for 26% of the corpus. Both reminders and the rules are now generated from the shared table, so the LLM path is told to pick from six categories *and* given a definition for each. **This can change topic output on the LLM path** (which is the fallback when no decision-model key is configured): a category that previously had no criteria now has one.
- The topic taxonomy has a single definition. `TOPICS` had been copied into six files and `TOPIC_CRITERIA` existed separately in `jev_client`; both now live in `_utils` and every consumer imports them, so the prompt path and the decision-model path judge by the same table. `test/topic_taxonomy_test.py` pins it by identity, not equality - copying a list and getting it right is exactly how it drifted the first time.
- The admission filter's log line claimed the threshold was applied even when it was not: on articles without `includeScore` it printed `（阈值 includeScore >= 0.5）` while the old `relevance == '高'` rule was doing the filtering. It now names the rule it actually used, including the mixed case. A log that misdescribes what it did is worse than no log.
- The daily report's admission rule is now actually applied. `if topic != FOCUS_TOPIC and relevance != '高': continue` existed only in the markdown-scan *fallback* loader; the primary loader (`.articles.json`, present on every normal run) returned every article unfiltered, so the rule had never taken effect. Both loaders now call one predicate, and `--include-all` restores the previous collect-everything behaviour. **This changes what the report contains**: non-focus articles will be fewer, because previously there were no filters at all.
- `relevance` is now assigned on **every** path through the daily classification loop. It used to be set on two of five: `category_hint` hard-coded it to `中`, and the AI-exception and short-content paths left it unset for the writer's `fm.get('relevance', '中')` to catch. Measured over the 2201 stored articles, 2199 of them carried that default. That alone would have left `generate_ai_report.py`'s gate filtering on topic only; the gate turning out to be unreachable on the primary loader made even that generous.

## 1.6.4

### Fixed

- Restored four pieces of matching logic in the HTML exporter that the `2d368c6` clone-consolidation merge had silently dropped, all of which lowered media coverage without failing loudly:
  - the `unique:<local_id>` fallback, which matches an image when that id resolves to exactly one distinct picture in the conversation (content-deduped, so the shard-collision risk that rules out a bare `local_id` does not apply);
  - `is_encoded_media_type`, needed because WeChat stores some forwards as high-bit variants of type 49 — the mask turns those into a plain 49, which is a registered type, so the branch guarding them had become unreachable;
  - the guard that keeps a type-49 row carrying a title or url on the link-card path instead of hiding it behind a cached thumbnail;
  - the cache-first lookup in the article branch, which had been downloading covers it already had on disk.
- Seeded `COVER_STATE`'s budgets with their limits instead of 0. They were only ever set by `main()`, so any caller reaching the fetchers another way silently skipped every remote fetch and got `None` back with no error.
- `pipeline_security_test` no longer reads the developer's real `~/.weflow-cli/config.json`; it points `CONFIG_PATH` at an empty temp file. The test only passed on a machine that happened to have a config, and reading a real config from a unit test is exactly what the repo rules forbid.
- CI actually runs, for the first time. `npm test` passed locally and failed on every push: the script used `test/**/*.test.ts`, which Git Bash expands locally but CI's bash does not (globstar is off by default), so Node received the literal pattern and reported `Could not find ...`. The glob is now quoted so Node expands it. The single combined job was also split into `node` / `python` / `release-consistency`, because a Node failure previously stopped the Python tests from running at all — they had been failing unnoticed.
- Raised the Node floor to 22.13.0. `src/core/sqlcipherCore.ts` imports `node:sqlite` at module scope; that builtin arrives in 22.5.0 and stops needing `--experimental-sqlite` at 22.13.0, so on Node 18/20 every command died at load while `engines` still claimed `>=18`. Both are past end-of-life, so the floor moved rather than adding a lazy-load path for dead runtimes.
- Rebuilt `package-lock.json`, which still said 1.6.1 and still listed `lz4` as an ordinary dependency after the 1.6.3 change moved it to optional. `npm audit fix` then took production vulnerabilities from 17 to 6; the remainder (`@xmldom/xmldom`, `exceljs`, `@wenyan-md/core`, `mermaid`, `speech-rule-engine`, `uuid`) have no non-breaking fix — `exceljs@4.4.0` and `@wenyan-md/core@3.0.11` are already the newest releases and the advisories' suggested "fix" is to downgrade them.

### Added

- `docs/PROJECT_STATE.md` no longer carries a hardcoded version — it points at `package.json`, which is what drifted to `1.5.1`. Example version numbers in `docs/NPM-PUBLISH.md` and `docs/HEALTH-CHECK.md` became placeholders for the same reason.
- Git tags and GitHub Releases for `1.6.0`, `1.6.1` and `1.6.3`, so npm versions map to commits. `1.6.2` has neither: it was published, but its version bump was never committed.

## 1.6.3

### Fixed

- `npm install -g weflow-cli` no longer fails on machines without Visual Studio build tools. `lz4@0.6.5` declares an unconditional `"install": "node-gyp rebuild"` with no prebuilt binaries and no fallback, so having it in `dependencies` made the whole install abort with `gyp ERR! find VS could not find a version of Visual Studio 2017 or newer` - for every Windows user without a C++ toolchain, which is most of them. The code only ever used it for 3.x WCDB `CompressContent` decompression, and already loaded it lazily behind a `try/catch` that degrades to `null`, so it is now an `optionalDependency`: npm installs it best-effort and continues when the build fails. Measured on a machine with no Visual Studio: before, `npm install` exited 1; after, it exits 0 and the installed CLI runs.

## 1.6.2

### Fixed

- Read every message shard, not just the configured one. WeChat rolls a conversation into a new `message_N.db` over time and encrypts each shard with its own PBKDF2-derived key. `sessions`, `messages`, `contacts`, `export json/txt/excel`, `evidence` and the MCP server opened only `message_0.db` with the single configured key, so anything written after the last shard roll was **invisible** - and the commands still reported success. On the machine this was found on, one conversation showed 31 messages ending 2026-08-30 instead of 1145 ending 2026-09-17. Only `export html` merged shards (its Python exporter always had), which is why the two read paths disagreed.
- `export <talker> html --limit N` now honours the limit. It reached only the fallback renderer; the primary path passed the flag nowhere, so a capped export of a busy chat silently produced the entire history.
- `export <talker> excel` works at all. `exceljs` is CJS-only, so `await import('exceljs')` yields a namespace whose only member is `default`; `new ExcelJS.Workbook()` on the namespace is a `TypeError`, which a bare `catch {}` turned into the uninformative "Excel 导出失败". The reason is now reported too.
- Group messages no longer show the sender's own `wxid_...:` prefix in the text (`波: [强]`, not `波: wxid_ogfiei1l1ye722: [强]`). Only `parsedContent` is normalised; `content`/`rawContent` keep the stored value.
- `contacts` no longer emits a blank row for `Name2Id`'s placeholder entry.
- `fav list` no longer blames the data channel when the actual blocker is a missing favorites key. Added `check --json` → `favoritesReady`, which distinguishes "database found" from "usable".
- Subprocess failures now include the last stderr line, redacted of key-shaped strings. A missing config key used to surface as `统计失败 (exit 1)` with no cause; it now names the cause and the command that fixes it.
- `daily-stats` / `daily` no longer tell users to run `config set bizKey`, which the CLI rejects as an unwritable key.
- `init --refresh` no longer fails with "密钥提取失败" when a perfectly good key is already configured. The hook only fires at the login moment, so a refresh run against an already-logged-in WeChat always times out; the fallback then consulted **only** `favPassphrase`, which `init` itself never writes (it writes `decryptKey`, and `favPassphrase` is set only when a usable `favorite.db` exists). Reads use `favPassphrase || decryptKey`, so the fallback rejected keys the rest of the tool was happily using. Reported as "最新版本的微信密钥解不开了" (Issue #9) after a WeChat upgrade, where `init --refresh` is exactly what the CLI tells users to run. The fallback now matches the read path, and the summary distinguishes a fresh capture ("密钥获取成功") from reusing what was configured ("已沿用配置中的密钥") instead of claiming success either way. Reaching that point also lets `enableFavorites` run, so favorites start working for users who previously died here.

### Added

- `scripts/health_check.py` and `docs/HEALTH-CHECK.md`: a periodic, zero-token health check whose exit code is the verdict, covering version drift, shard read consistency, session freshness, export formats and the watcher tasks.

## 1.6.1

### Fixed

- Report the real version from `--version` and `capabilities`. The version was a literal in the CLI source and `npm version` only rewrites `package.json`, so the 1.6.0 package announced itself as `1.5.1` - which made a user's bug report impossible to tell apart from a stale install, and took a clean install to disprove.
- Keep the discovered database list when the NT scan cannot read WeChat's memory. `nt_decrypt.py scan` returned early on "Weixin.exe 未运行" *before* walking the filesystem, and the caller discarded the whole result on any error. The passphrase-derivation path - the correct one for current WeChat, and one that needs only the file list - therefore never ran, so a run that had already captured the passphrase still ended with no usable keys and `sessions` reported "WCDB 初始化失败: -1006".

### Documentation

- Added `docs/RELEASING.md`: versioning rules, the pre-publish check for local media and keys, npm credentials with 2FA, and the China-mirror sync step that otherwise leaves users unable to install a fresh release.

## 1.6.0

### Documentation

- Synchronized setup, operations, architecture, security, MCP, and maintenance guidance with the current `1.6.1` source baseline.
- Clarified source-versus-npm version drift, no-AI daily runs, staged data-directory discovery, media-export limitations, and local-data privacy boundaries.
- Replaced the outdated architecture image with a GPT-image-2 diagram covering current CLI, MCP, service, workflow, data, and privacy boundaries.

### Fixed

- Decode locally cached WeChat 4.x V2 image containers during HTML chat export by deriving and validating the account-specific media key from local `kvcomm` data.
- Match exported chat media by stable server-message identity so reused local IDs cannot attach an unrelated image or emoji.
- Match NT cache media by the exact local-message-ID and timestamp pair when server-resource metadata is unavailable, including reused local IDs.
- Preserve forwarded app cards with cached covers, including CDATA-wrapped Bilibili links, and decrypt remote WeChat 4.x emoticons with their message-provided AES key.
- Decode entity-escaped emoji XML and try `encrypturl`, `thumburl`, `cdnurl`, and `externurl` fallbacks; resolve Bilibili BV covers when a share page omits `og:image`.
- Render signature-only WeChat default `[打脸]` messages with the bundled official `Facepalm` asset when no message-specific resource is available.
- Cache remote export media (covers, article thumbnails, emoticon CDN) on disk, misses included, so a re-export no longer repeats hundreds of requests against dead WeChat CDN links. First export of a link-heavy conversation dropped from 228s to 28s and re-export to 1.8s, with identical output.
- Fetch that remote media concurrently instead of one URL per message. A throwaway local-only pass records what the conversation needs, the URLs are fetched in parallel, then the real pass runs against a warm cache.
- Try WeChat's local sticker cache before the CDN for custom emoticons. The local path is offline and instant; the CDN cost 1.32s per sticker and was tried first.
- Discover the account's sticker seed automatically. `find_seed`/`any_sticker_file` existed but nothing called them, so `emoticonSeed` stayed empty, local decryption never ran, and custom stickers silently degraded. The export now derives it from a real cached sticker, memoises it, and prints the command to persist it.
- Render `local_type=10000` system rows as text. Escaping the raw row put WeChat's own display markup (`<img src="SystemMessages_HongbaoIcon.png"/>`, `<_wc_custom_link_ ...>`) in the bubble as a wall of `&lt;sysmsg ...&gt;`, so a revoke notice read as XML instead of naming who revoked what. `$wxid_...$` placeholders are expanded too.
- Flatten quoted replies (appmsg type 57) whose `<des>` carries a whole escaped nested message, instead of dumping the nested markup.
- Surface the Python exporter's progress and diagnostics in `export html` output; only the trailing JSON summary was read, so a multi-minute export showed nothing in between.
- Name the actual speaker in group chats. `display_name` is the group, so every bubble was labelled with the group name and no message could be attributed; group rows now use the sender id carried by the content prefix, falling back to the sender map.
- Render `local_type=48` location rows as their place label (`[位置] ...`) instead of dumping the location XML.
- Strip the redundant `wxid_...: ` content prefix from group rows once it has been used to identify the speaker.
- Resolve group senders to names from the contact database (remark, then nickname, then alias). A group transcript previously showed raw wxids for every speaker; unresolved ids still fall back to the id rather than a blank.
- Merge the conversation cache and the account media index instead of choosing between them. A `--cache-dir` short-circuited the account scan, and a conversation cache only keeps recent months, so a group photo from last year resolved 0 of 1444 images and every one rendered as a bare `[图片]`. The same fix also recovered 82 additional images in a 1:1 conversation.
- Show a cached poster frame for `local_type=43` videos when one exists, and always show the clip's duration (`[视频 10″]`) instead of a bare `[视频]`. Where WeChat never downloaded the video, no poster exists locally to show.
- Fix HTML part navigation, which linked to `<talker>_partN.html` while the files were written as `<remark>_partN.html`, so every "第 N 部分" link opened a missing file (`ERR_FILE_NOT_FOUND`). Affected both group and 1:1 exports; all 16165 links across the two test conversations now resolve.
- Correct the exported page footer, which still claimed images cover only the most recent two months.
- Show the drawn frame of a `wxgf` sticker instead of a blank white square. Sticker H.265 streams routinely open with a blank transition frame, and taking frame 1 embedded that; decoding a few frames and keeping the one carrying the most artwork fixes it (one sticker measured 99.1% white before, 2.1% after). Verified across three conversations: 2215 embedded images, 0 blank.
- Treat an all-blank sticker payload as a failed decode rather than an image, so a truncated local download or a CDN placeholder falls back to the `[表情]` label instead of rendering an empty square.
- Test the plain-text branch against the message body rather than the row's combined metadata. `metadata_content` always carries `<msgsource>`, so the check always saw a `<` and every text message that had sender metadata skipped the text branch and fell through to the emoji one - rendering a Tencent Meeting invite as `[表情]` beside a broken image.
- Label `local_type=10000` system rows as `系统` and never fall back to the conversation name for a group speaker. A revoke notice or join template resolves to no member, and the fallback labelled it with the group name, reading as if the group itself had spoken.
- Render `sysmsgtemplate` join notices from their template and member list (`"彪弟"邀请你和"777"加入了群聊`) instead of stripping the tags and leaving only the chatroom id.
- Never emit a remote URL as an `<img>` source. The candidate comes from a catch-all that accepts any URL in the row, and a sample of 57 such sources found 56 were web page links (`meeting.tencent.com`, `github.com`, `support.weixin.qq.com`) rather than images, each rendering as a broken-image icon. Images we could not fetch are now simply not shown.
- Improved WeChat data-directory discovery for custom locations, nested folders, and database subdirectories.
- Added staged guidance and optional `init --full-scan` fallback when automatic discovery cannot find the data.
- Completed incomplete yesterday output before an unqualified daily report run.

### Added

- Transcribe voice messages into HTML exports. WeChat voice is SILK v3, which browsers cannot play and ffmpeg cannot decode at all, so a voice message previously carried no information whatsoever. `scripts/wechat_voice.py` decodes the payloads from `media_*.db`'s `VoiceInfo` table and recognises them on-device, and the export renders `[语音 6″]` with the transcript beneath it.
- Transcription is a separate, resumable pass rather than part of the export: exports only read a content-addressed transcript cache, so a long conversation never blocks an export and an interrupted run continues where it stopped.
- Prefer a Cantonese fine-tune over stock Whisper. Stock Whisper answers Cantonese speech with fluent, confident Mandarin that was never said — worse than no transcript, because it reads as a real sentence. The Cantonese model transcribes the same clips into actual Cantonese, and stock `large-v3` was measurably worse still, hallucinating Vietnamese and English.
- Use the GPU when one is available, falling back to CPU. The same clip goes from 2.0s to 0.07s, which is the difference between a ~30 minute pass and an overnight one. Includes the Windows DLL-path setup the recognition library needs for its CUDA runtime.
- `requirements-voice.txt` declares the optional voice dependencies.
- Label machine transcripts and state the limitation in the page footer. Sampling a Cantonese family group found the recogniser producing Cantonese-shaped text whose meaning often does not hold - right sounds, wrong words. A confidently wrong transcript is worse than an obvious placeholder in a record that may be cited, so transcripts are marked `机器转写·粤语欠准` and the footer says they must not be quoted as the original words. See OPERATIONS.md for the measurements that rule out decoding, audio quality, and model confidence as causes.

### Security and reliability

- Run the regression suite in CI and make NT path-discovery checks independent of the optional SQLCipher runtime.
- Make data-directory search staged: common locations by default, explicit cross-drive search, then explicit deep structural search.
- Avoid printing database salts, account identifiers, and message paths in `dbkey` diagnostics.
- Added `daily favorites` commands to synchronize and manage reader favorites as local files.
- Added `vault promote ideas` and `vault promote all`; both default to no-AI local generation and require explicit opt-in for AI outputs.
- Keep the default MCP surface read-only and require unique conversation-name resolution with bounded query limits.
- Require preview and explicit confirmation for machine-driven messaging, configuration, access-control, todo, assistant lifecycle, MCP configuration, key reset, and Vault synchronization changes.
- Require preview and explicit confirmation for Vault initialization, semantic indexing, knowledge pipelines, and report generation; expose no-AI/source filtering and strict bounded parameters for Agent use.
- Validate local-reader ports before process startup and open browser URLs without shell interpolation.
- Restrict MCP article fetching to bounded HTTPS requests on the exact WeChat article host, including redirect revalidation.
- Validate outbound media files and remove full local paths from message previews and audit records.
- Resolve bundled Python scripts consistently from both source and compiled package layouts, and propagate worker failures through nonzero exit codes.
- Remove the ineffective `mcp-config --port` option; the MCP server uses stdio and does not bind a network port.
- Reject absolute, non-Markdown, symlink-escaping, and parent-traversal entries in daily favorite state before linking or copying files.
- Add preview, confirmation, and content-free JSON results to Vault content mutations, WeRead synchronization, daily favorites, and personal consumption reports.
- Add preview and confirmation to Wiki compilation and AI todo extraction; keep process-memory key capture explicitly human-gated.
- Add a machine-safe preview for database-key capture and require an interactive terminal for execution.
- Add a content-free initialization preview while keeping actual database discovery and key capture human-gated.
- Require preview and confirmation before Vault RAG reads local knowledge or sends selected context to AI.
- Require preview and confirmation for semantic search and RAG chat, and keep their private inputs out of child-process arguments.
- Keep report conversation selections and NT scan roots out of child-process arguments, and clear unrelated internal values from long-lived worker environments.
- Require preview and confirmation for evidence review, with content-free and path-free machine results.
- Reject unsupported WCDB query parameters instead of silently executing SQL without bindings.

### Agent interfaces

- Added `capabilities --json`, redacted configuration status, structured export results, reader status, diagnostics, access-list JSON, and no-AI daily JSON output.
- Added the versioned `weflow-message/v1` contract to CLI exports and the read-only `wechat.export_messages` MCP tool for downstream projects.
- Added conservative `coverage` metadata to versioned message exports and capability discovery, while preserving the legacy raw JSON array.
- Added bounded local evidence-package and explicitly authorized evidence-review commands.
- Applied message date ranges before pagination and preserved unknown message types in downstream contracts.
- Added content-free JSON summaries for account scanning and assistant logs, plus structured todo reminders.
- Added preview and confirmed background startup for Agent-controlled local daily readers.
- Apply the same startup confirmation to the legacy `fav-server` compatibility command.
- Require explicit confirmation for machine-driven daily generation, including no-AI runs, while preserving human and scheduled non-JSON commands.
- Add content-free previews for configuration, key, access-list, and audit-log clearing before confirmed deletion.

### Documentation and packaging

- Added a unified Python dependency manifest for the standard Windows 4.x workflow and an optional legacy 3.x manifest.
- Added MCP integration, contribution and security guidance.
- Included README architecture assets and installation manifests in npm and portable releases.

## 1.5.0

### Added

- Local reader dark mode, keyboard navigation and read/favorite tracking.
- WeChat Moments local-cache commands and AI learning daily reports.
- Improved knowledge-pipeline and reader workflows.

For earlier history, see the [commit log](https://github.com/zhuobichen/weflow-cli/commits/master).
