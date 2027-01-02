# 2027-01 可靠性审核修复交付记录（`weflow-review.md`：下次发布前值得修的三件事 + 6 项顺手修）

> 依据：独立审核报告 `weflow-review.md`（2027-01-02，针对 `master / ee36423`，源码版本 1.40.2，Node 24.24.0 / Python 3.12.16，合成数据、未连真实微信/模型/邮件）。审核建议：**下一轮时间先花在可靠性上**（保住已有文件、导出能用、缺片能恢复），专题界面/年报样式/新输出格式维持现状；第三批专题预览的“当前状态待核”是可保留的已知限制。
>
> 工作方式：从 `master ee36423` 新建独立 worktree `weflow-reliability-fixes`（分支 `fix/reliability-review`）；**主工作树与用户 WIP 未动**；未连接真实微信/模型/个人账号；未发版、包版本仍 1.40.2；交接审核附件 `weflow-checks.py` 未随本次消息提供，复现与回归均按报告描述用合成夹具自行搭建。
>
> Agent 版本：**1.6.1 → 1.6.2（patch）**——本批修复了助手工具可见的 `export_chat`/专题工具（`list_topics`/`get_topic`/`topic_scan`）数据层缺陷与 MCP `wechat.get_new_messages` 缺片语义，按 `AGENTS.md` 协议 bump；同步更新 `src/services/agentVersion.ts`、`docs/AGENT_ITERATIONS.md` 与提交信息。**未发版**。

## 0. 摘要与提交

- 基线：`ee36423c48870c2231b673f385dc32863e444e7c`（`master`，已含第三批面板专题预览与 D-303）。
- 提交（分支 `fix/reliability-review` 合入 `master`；按维护者指示把本批 **squash 为 1 笔** 后 `--force-with-lease` 推送，未发版）：
  1. 唯一提交：`fix(agent-v1.6.2): 可靠性审核修复——导出/状态文件/缺片游标/专题/同步`（相对 `ee36423` 共 **38 文件**：19 个源码/脚本文件 + 12 个测试文件 + 7 个文档文件（本报告、D-304、PROJECT_STATE、AGENT_ITERATIONS、DATA_CONTRACT、SYNC_CONTRACT、COMMANDS）；含 `agentVersion.ts` 1.6.2）
  - squash 前历史（3 笔，保留在备份 tag `backup-before-rebase-20270102-ecc713c`）：代码与回归测试 `a4d5846`（31 文件，+1418/−126）→ 文档 `a2a9e0b` → CI 回填 `ecc713c`；正文中出现的 `a2a9e0b`/`ecc713c` 均指 squash 前 head。
- 审核 16 项独立复核中的 **14 项待修复行为**（含 §2 六项顺手修；另 2 项对照通过）**全部按报告“最小修法与验收”落地**；未做审核明确说可保留/不需要的事（专题预览“当前状态待核”、界面风格、低频参数与模块大小重构）。
- 未改动：`scripts/topic_space.py` 原有 schema/文件位置、`weflow-topic/v1` 与 `weflow-message/v1` 的既有字段语义、MCP 工具表与工具名、包版本/CHANGELOG/发布流程、`optional/phase2` 与本地第二批分支（仍暂缓）。

## 1. 审核 §1 三件优先修

### 一、一次操作失败，不能损坏上次的成果

| 审核问题 | 修复 | 回归证据 |
| --- | --- | --- |
| 空日期媒体抽取覆盖旧网页：`export "联系人A" json --media --date 2025-01-04` 以 1 退出，却把旧网页覆盖成空页 | `scripts/export/export_chat_html.py` 空结果分支：**只有显式 HTML**（`--format html` 且非 `--assets-only`）才写“空日期页”；`--media` 的附件抽取（`--format md --assets-only`）与 `md` 在空日期时只打印 `No messages found for …!` 并以 1 退出，不落任何文件。TS 侧无需改动（`exportHtml` 已把空日期转成失败）。 | Python `export_atomic_write_test.py`：真实合成库 + 独立 HOME 跑 `export_chat_html.py`——assets-only/md 空日期退出非 0、旧 `同名人.html` 逐字节不变、不写 `.md`；显式 HTML（新目录）写空日期页；显式 HTML（含无归属旧页）保守另存不覆盖。E2E `read-coverage-cli.test.ts`：`export json --media --date 1999-01-01` 退出 1、旧页逐字节不变、目录无新增 HTML。 |
| 日报笔记/收藏把损坏 JSON 当空数据，新增一条会覆盖掉旧内容；并发保存相互覆盖 | `scripts/fav_server.py`：`_read_notes`/`_read_favs` 文件不存在才返回空；损坏 JSON、非 dict/list 一律抛错（`do_POST` 回 500），**原文件不动**；`_write_notes`/`_write_favs` 改为同目录临时文件 + `os.replace` 原子替换，失败清理临时文件；`_notes_lock`/`_fav_lock` 在**锁内完成读取→修改→写入**（收藏的 `_sync_folder` 也在锁内）；已读记录改用同一个 `_atomic_write_json`。 | Python `daily_reader_state_test.py` 新增 10 项：坏文件原样保留且保存失败；非对象/非列表状态被拒；24 个并发笔记全部保留；16 个并发收藏全部保留；持锁时保存线程阻塞且不写文件；`os.replace` 失败时旧文件保留、无 `.tmp` 残留；正常新增/读取对照。既有 `daily_reader_security_test`/`daily_reader_test`（Mock 改 `MagicMock` 以适配锁）继续通过。 |

### 二、导出成功，拿到的文件就应当能用

| 审核问题 | 修复 | 回归证据 |
| --- | --- | --- |
| 分页 HTML 打包：205 条分 69/69/67 三页，命令成功，ZIP 只含第一页（少 136 条） | `ExportResult` 新增可选 `files?: string[]`；`exportService.exportHtml` 从 Python 的 `files` 全量返回（`path` 仍为首个/主文件，兼容旧调用方）；`bin/cliShared.ts` 打包时纳入本次 `files` 全部页面、同名 `_assets`/`_media.json`（分页用去掉 `_partN` 的 `<前缀>` 查找）与 md 的 `<talker>_assets`，**绝不扫描输出目录**；多页时 ZIP 名用 `<前缀>.zip`（单页/其它格式与原来一致）。 | `output-export-receipt.test.ts` 新增 2 项：分页 stub 的 ZIP 恰含三页 + 媒体报告、不含旧页/旧会话；`opts` 无 `output` 时 ZIP 从产物目录生成。E2E `read-coverage-cli.test.ts`：真实 210 条（3 分片×70）导出 → 磁盘三页、ZIP 含三页（按 `--per-page` 均分 70/70/70）合计 **210 条**、页间导航链接正确、上次遗留的 `part9.html` 不进 ZIP、ZIP 名 `wxid_synthetic_contact.zip`。 |
| JSONL 补媒体再续传：源消息仍在时单独 `--retry-media` 把查询结果再追加一遍（205→410 行），`--resume` 因文件校验失败 | `src/services/exportService.ts` `exportJsonl`：**单独** `--retry-media`（无 `--append`/`--incremental`/`--resume`）只给已有行补字段，不追加、不新建文件；查询仍用于覆盖检查；无字段可补时不重写文件。若目录有本次检查点：先校验 schema/talker + 文件 sha256，通过后才改写；成功后只同步 `fileSha256`（`count`/`boundary`/`lastCreateTime` 不变）。检查点损坏或文件已被改动时拒绝且不改动导出文件。`--resume` 原有 from/to/sha 校验保留。 | `export-jsonl.test.ts` 新增 2 项：源消息仍在时增量 2 行 → `--retry-media` 后仍 2 行且媒体已补、检查点 sha 同步、再补一次字节不变、`--resume` 追加 0 条/总 2 条；无文件时不新建、检查点坏/文件被改时不改文件。原有 JSONL 与覆盖拒绝测试保留并通过。 |
| 同名会话导出：两个不同会话相同显示名，HTML/Markdown 互相覆盖，只剩第二份 | `export_chat_html.py` 新增 `_resolve_output_prefix`：输出目录内 `.weflow-export-owners.json` 记录“文件前缀 → 会话短标识（`sha1(talker)[:10]`，不落原始 wxid/群 id）”；同会话重导沿用自己前缀；不同会话撞名改用 `<显示名>_<短标识>`；没有归属记录的旧文件按“可能属于别人”保守处理不覆盖。HTML 分页、Markdown、媒体报告、空日期页统一走该前缀。 | `export_atomic_write_test.py` 新增 2 项（真实两套合成库、同名 `同名人`）：HTML 中 A 留 `同名人.html`（1 条）、B 为 `同名人_<tag>_part1/2.html`（共 2 条），重导 A 不新增第三份、A 内容不变；Markdown 中 A `同名人.md`、B `同名人_<tag>.md`，各归各且重导 B 不新增。`readback.py` 能识别归属记录；`export-readback-drill.test.ts` 只把可见文件当主产物（隐藏归属记录不参与主文件挑选），演练回读通过。 |

审核建议的两条测试补充：`export-jsonl.test.ts` 新增“源消息仍在”的补媒体用例（保留原有快速用例）；`read-coverage-cli.test.ts` 新增“跨页后解压回读”的真实夹具用例（跨页合计 210 条）。

### 三、缺片要说清楚，恢复后要能补读

| 审核问题 | 修复 | 回归证据 |
| --- | --- | --- |
| `new-messages` 与 MCP：较早分片不可读时仍交付较新一条并推进游标，恢复后传回原游标收到 0 条 | `src/services/newMessagesService.ts`：`readMessages` 保留详细读取的 `shards` 与 `truncatedEarly`；整轮汇总分片报告（`mergeShardReports` + `buildReadMeta`）。**已知缺片**（分片失败/打不开/未完整）或 **`truncatedEarly`** 时抛 `NewMessagesError('READ_INCOMPLETE')`，本轮**不交付任何消息**，调用方保留原游标；CLI JSON 报 `code: NEW_MESSAGES_INCOMPLETE`（含 `meta`），MCP 返回 `(获取新消息失败：读取覆盖未确认（…）…重试)`，HTTP SSE 走 error 事件且 cursor 不前进。**拿不到分片报告的后端**（只有普通接口的旧实现/无分片能力）仍按旧行为交付，但结果单独标注 `coverage.shardReport: "unavailable"` + `coverage.warnings: ["SHARD_REPORT_UNAVAILABLE"]`；分片报告齐全并成功时为 `"complete"` + `[]`。 | `new-messages.test.ts` 新增 3 项：较早分片不可读 → `READ_INCOMPLETE` 且不交付；恢复后原游标两条全在，传回恢复后的游标 0 条；`truncatedEarly` 同样拒绝；旧后端交付但 `shardReport: "unavailable"`。**live MCP** 用例：合成库分片不可读 → 工具返回“获取新消息失败…覆盖未确认…重试”，文本不含 `"messages"`；恢复后同一 `since` 取回 4 条（`shardReport: "complete"`），传回游标 0 条。E2E `read-coverage-cli.test.ts`：CLI 缺片退出 1 / `NEW_MESSAGES_INCOMPLETE` / 无 `messages`，恢复后 4 条全在。 |
| `sync verify`：移走含较早消息的分片，重读 2→1 仍 `success=true`/`complete` | `bin/commands/sync.ts`：新增 `read-ok` 检查（读取层明确 `failure` 即失败）；新增 `recorded-shards-readable`——对照状态文件 `shards.items` 里曾读到本会话的分片（`rowsForTalker > 0`，或行数未知但表存在且已打开），检查**消失**、**打不开/读取失败**、**`rowsForTalker` 变少**；有差异时 `success:false`、退出码 1，且返回的 `coverage` 降为 `unverified`（`verify` 仍只读、不改写状态文件）；后端不报分片时该项 `skipped`；恢复分片后重新 `verify` 通过。 | E2E `read-coverage-cli.test.ts`：3 分片全量同步 → `verify` 通过；移走中间分片 `message_1.db`（最新时间仍在、当前发现的两片也都能打开——旧实现放过的场景）→ 退出 1、`success:false`、`coverage:"unverified"`、`recorded-shards-readable.ok=false` 且 `missing:["message_1.db"]`，`newest-message-present`/`shards-readable` 仍为 true；恢复后 `verify` 退出 0、`success:true`、`coverage:"complete"`。 |
| `export-batch --all`：库坏时 `sessions` 返回 `READ_FAILED`，批量命令却成功退出并报 0 个会话 | `bin/commands/export_batch.ts`：`--all` 改用 `chatService.listSessionsDetailed(undefined, maxSessions)`；有 `failure` 时 JSON 输出 `{success:false, code:'READ_FAILED', error:'读取会话列表失败：…', next?}` 并 `exit(1)`；真实空列表仍走原成功分支；显式 `.sessions.slice(0, maxSessions)` 保留 `--max` 截断。 | E2E `read-coverage-cli.test.ts`：健康合成库 `--all` 成功（total 1/succeeded 1）；两片全坏 → 退出 1、`success:false`、`code:"READ_FAILED"`、`error` 以“读取会话列表失败”开头、无 `total:0`；`Name2Id` 清空得到**真实空列表**（`sessions` 成功且 `[]`）→ `--all` 退出 0、`success:true/total:0/items:[]`；3 个会话加 `--max 1` → `total:1`、`items.length:1`（截断保留）。 |

## 2. 审核 §2 六项“改到相关功能顺手处理”

| 功能 | 修复 | 回归证据 |
| --- | --- | --- |
| 专题移出条目：`show --new` 的编号与 `dismiss` 用不同列表，`dismiss 1` 移走已读条目 | `scripts/topic_space.py` `cmd_show`：文本与 JSON 都给**完整可见列表序号**（`index`，1 基）；`--new` 只显示未读但仍用其在完整列表里的位置；`bin/commands/topic.ts` `printTopic` 优先用 `it.index`；`dismiss` 的序号/ key 规则不变（仍按完整可见列表）。 | `topic_space_test.py`：把第 1 条设已读、第 2 条未读 → `show --new` 文本编号为 `2.`、JSON `index=2` 且 `key` 是未读那条；`dismiss 2` 移走该未读条目，第 1 条保留。既有 `dismiss 1`/按 key 测试通过。 |
| 专题收录与日期：同日同题不同链接的两篇被误并；待办 `created_at` 读成 0 | `_candidates_articles`：key 优先稳定链接（`article:<日期>:sha1(url)[:10]`），无链接退回 `sha1(来源+标题)`；带旧“日期+标题哈希”别名供 `scan_topic` 兼容旧专题（旧条目 `ref.url` 与新链接不同则不当作同一篇；旧条目无链接/dismissed 旧 key 保守视为已收录）。`_candidates_todos`：`when` 兼容 `createdAt`（秒）与 `created_at`（`YYYY-MM-DD HH:MM` 按 UTC+8 → 秒），并兼容 ISO/日期串。 | `topic_space_test.py` 新增 4 项：同日 3 篇同题（2 链接不同 + 1 无链接）得到 3 个不同 key 且 `scan` 新增 3；旧专题已按标题哈希收过链接 A 时重扫只补链接 B（1 条、旧 key 保留）；`created_at` 解析为 UTC+8 期望秒、旧 `createdAt` 秒仍生效。既有文章/待办匹配测试通过。 |
| 大群同步：15 万条 `SYNC_FAILED`（`Math.max(...15万)` 栈溢出），核验同写法 | `syncService.ts` 新增 `messageTimeBounds` 循环求极值，`runSync` 的 newest/oldest 与 `sync verify` 的 newest 均改用它；同类隐患顺手修：`evidenceService.buildEvidenceManifest` 的首/末消息时间、`qchatImport` 导入清单的 `oldest/newestCreateTime` 也改为循环（不再展开大数组）。 | `sync-service.test.ts`：**150,000 条**消息（localId/serverId 唯一、递增时间）下 `messageTimeBounds` 返回正确极值、`runSync(full, write:false)` 成功且 `coverage:'complete'`、`recordsRead/Returned=150000`、检查点 newest 正确；空数组返回 `{newest:null, oldest:null}`。`sync verify` 的 150k 路径复用同一 helper（E2E 用 3 分片验证缺片逻辑）。 |
| 按日导出 Markdown：`md --date` 被转成起止时间后拒绝，错误还提示用 `--date` | `bin/commands/export.ts` 与 `bin/commands/export_batch.ts` 的 `preserveDateForRichHtml` 改为 `format === 'html' \|\| format === 'md'`：HTML 与 Markdown 都把 `--date` 原样交给 Python 按本地自然日筛选（`from/to` 保持 undefined）；json/txt 等仍按原样换算起止秒。 | `date-range.test.ts` 加强 rich-HTML 保留日期的断言；E2E `read-coverage-cli.test.ts`：真实 4 条合成消息在同一天，`export … md --date <本地日期>` 退出 0、`count=4`、`.md` 含 4 条；`export-batch md --batch … --date` 成功 1 项、`count=4`、文件存在。 |
| 批量 ZIP 默认目录：单会话批量打包指定 `-o` 成功，省略则失败 | `bin/cliShared.ts` 打包目录改为从**实际产物路径** `dirname(result.path)` 推导（无产物才报“没有可打包的产物”），ZIP 路径/资产/媒体报告都以该目录为基准；`opts.output` 为空不再触发 `join(undefined)`。 | `output-export-receipt.test.ts`：`runOneExport` 的 `opts` 无 `output`（批量未传 `-o` 的真实形态），stub 产物在临时目录 → ZIP 成功生成在同目录且只含主文件。 |
| 最近半小时：帮助举例 `30m`，CLI/MCP 报日期无效 | `src/utils/dateRange.ts` `resolveSince` 正则增加分钟单位 `m`（与 `h` 一样按精确时长 `now - amount*60_000`，向下取整到秒；d/w 仍按自然日零点）；`resolveTimeWindow` 错误提示、`assistantToolDefs` 的 `since` 描述同步写 `30m / 12h / 3d / 2w`。 | `date-range.test.ts`：`30m` 恰好等于 `now-1800s`、`1m`/`90m`/`30 m`、`30m < 29m`（越早越小），原 `3d/2w/12h` 与日历词测试保留；`assistant-tools-branches.test.ts` 的“看不懂的时间”错误提示断言更新为含 `30m`。 |

## 3. 构建、测试与验证

环境：Windows 11 x64；Node v24.24.0 / npm 11.6.2；Python 3.11.9 + `sqlcipher3`（合成加密库夹具）；独立 worktree、`npm ci` 后 `npm run build`（tsc）通过；测试使用隔离 `HOME`/`TEMP` 与合成夹具（`wxid_*_synthetic`/假密钥），无真实数据。

| 范围 | 结果 |
| --- | --- |
| TypeScript 构建（每次最终代码后） | `npm run build` 通过（含 Agent 1.6.2、`files`、新错误码与工具描述） |
| 本轮新增/加强的定向 Node 单测 | `date-range`、`export-jsonl`、`new-messages`（含 live MCP）、`sync-service`、`output-export-receipt`：**64/64**；`new-messages` 单文件 **8/8** |
| 修复后复跑此前失败的 5 个文件 | `assistant-tools-branches`、`export-readback-drill`、`help-startup`、`pack-contents`、`export-atomic`：**136/136** |
| 端到端 `read-coverage-cli.test.ts`（合成加密 NT 库，真 CLI） | **11/11**（原有 5 项 + 新增 6 项：分页 ZIP、md --date、export-batch、sync verify、new-messages、空日期；约 36 秒） |
| 全量 Python | **Ran 2236 tests — OK（skipped=5）**，135.3 秒，退出 0（首次全量遇到一次 Windows `WinError 10053` 连接中止的 `daily_reader_security_test` 瞬时抖动；单独复跑 10/10 两次、全量复跑通过） |
| 全量 Node（最终代码，隔离 HOME） | **1962 项**：**1949 pass / 11 skipped**，另有 2 项失败：① `test/daemon-ipc.test.ts:300` 清理临时目录 `weflow-daemon-old-*` 的 Windows `EPERM`——**既有环境问题**（前几批同机全量同样出现，本批未改 `test/daemon-ipc.test.ts`/daemon IPC）；② `test/decision-refs.test.ts` 指出文档引用了尚未写入的 `D-304`——**文档提交前的预期状态**，本报告/D-304 落地后单独复跑 `decision-refs` 通过（见 §5）。排除该文档时序项后，代码侧唯一失败为既有 EPERM；无新增跳过（11 项为仓库既有条件跳过）。 |
| 文档与决策守卫（文档提交后） | `decision-refs`、`doc-links`、`docs-guards`、`decisions-consistency`、`architecture-counts`、`readme-counts`、`agent-version` 及 README 命令面检查（结果见 §5 回填） |

- 新增测试全部加在既有测试文件内（不新增测试文件；`ARCHITECTURE.md` 的 408 文件/232 TS/176 Python 不变，未改 `ARCHITECTURE.md`）。
- `daily_reader_test.py` 原有 `Mock()` 处理器改为 `MagicMock()`（因 `_handle_notes_get` 现在使用 `with self._notes_lock:`）；断言语义不变。
- **CI 与推送**：squash 前 head（`a2a9e0b` 代码、`ecc713c` 文档回填）的两轮 GitHub Actions run `53275993692`、`53276461264` 均 **9/9 job 全绿**；随后按维护者指示 squash 为 1 笔并 `--force-with-lease` 推送（详见 §5）。

## 4. 兼容性、已知限制与回退

- **新增文件**：导出输出目录会出现隐藏文件 `.weflow-export-owners.json`（仅“前缀 → 会话短标识”的哈希映射，不含 wxid/群 id/消息内容；不进入 ZIP；`readback.py` 可识别，回读演练忽略隐藏文件）。旧导出目录没有该文件时：同显示名首次导出按“无归属旧文件”保守另存为 `<显示名>_<短标识>`，不覆盖旧文件；删除该文件不会丢数据，但下一次导出会再次按保守规则另存。
- **兼容**：
  - `--retry-media` 语义修正（单独使用不再追加/不再新建）；若现有脚本依赖“用 `--retry-media` 当普通导出”，应改用普通导出或 `--append`。
  - `new-messages`/MCP 在缺片或提前截断时从“成功交付部分”变为“失败不交付、提示重试”；只有分片报告不完整的后端（旧实现/无分片能力）仍交付并在 `coverage.shardReport` 标 `unavailable`。`--json` 结果新增 `coverage.shardReport`/`coverage.warnings`，错误新增 `code: NEW_MESSAGES_INCOMPLETE`（服务层 `READ_INCOMPLETE`）与 `meta`。
  - `sync verify --json` 新增 `read-ok`、`recorded-shards-readable` 检查项；分片消失/读取失败/行数变少时 `success:false`、退出码 1、`coverage:"unverified"`（只读，不改状态文件）。
  - `topic show --json` 的条目新增 `index`（完整可见列表序号，1 基）；旧专题文件无需迁移；文章新 key 对旧专题通过旧标题哈希别名兼容（同一旧条目记录了链接 A 时不会吞掉链接 B；旧条目无链接记录或仅按旧 key dismissed 时保守跳过）。同题不同链接的 key 仍带日期段（同一链接跨多天日报重复出现时仍按天区分，属既有日期作用域行为）。
  - `export-batch --all` 读取失败改为非零退出并输出 `READ_FAILED`；真实空列表仍成功。
  - 无数据库/存储格式迁移；`todos.json`/`tweets` 等业务数据只读；`fav_server` 写入改为原子替换，路径/格式不变，损坏文件从“静默清空”改为保留并报 500。
  - Agent 版本 1.6.1→1.6.2（patch）；包版本仍 1.40.2，未改 CHANGELOG/发布流程。若后续合入 `optional/phase2`（其首份补丁也标 Agent 1.6.2）或本地第二批分支（T02/T05 的 D-303/D-304），需按合入顺序重编号/对齐版本号。
- **未覆盖/未验证**：真实微信库、真实模型、真实邮件、Electron/真机、macOS/Linux 本机运行（交由 CI 的 macos/python/windows job）；并发用合成分片/线程压力验证，不替代真实高并发；`weflow-checks.py` 原件未随消息提供，本批复现基于报告描述自建；审核提到的“只跑定向 1,109 项、未跑全仓”我们已补跑全量 Node/Python。
- **回退**：本批可整体 `git revert` 唯一提交，无数据迁移（squash 前 3 笔保留在备份 tag `backup-before-rebase-20270102-ecc713c`）；旧导出目录中留下的 `.weflow-export-owners.json` 可直接删除（只影响同名冲突判定，回到旧覆盖行为）；新字段/新错误码为 additive。已推送后的回退用新的 `git revert` 提交再推送，不改写公开历史。

## 5. 决定与回填记录

- 处理原则：审核 §1 三件优先修全部修；§2 六项顺手修全部修；§3 明确可保留的（第三批“当前状态待核”、界面风格、低频参数、模块大小）不动。`optional/phase2` 与本地第二批 T02/T05 仍暂缓、保持本地未推送（与第三批决定一致）。
- 推送与 CI（2027-01-02）：分支 `fix/reliability-review` 快进合入 `master` 并推送；GitHub Actions run **`53275993692`**（head `a2a9e0b`，代码）与 **`53276461264`**（head `ecc713c`，文档回填）均 **9/9 job 全绿**：`node`（全量 `npm test`，含本轮新增 E2E/MCP/并发测试）、`node26-preview`、`windows`、`python`、`python311-legacy`、`python313-preview`、`release-consistency`、`linux-write-path`、`macos`（文档回填 run 的 `macos` 前两次因 GitHub 托管 runner 15 分钟未分配被取消，第三次分配后通过）。随后按维护者指示把 `a4d5846`/`a2a9e0b`/`ecc713c` **squash 为唯一提交**，原对象保留在备份 tag `backup-before-rebase-20270102-ecc713c`，用 `--force-with-lease` 推送；squash 后 head 的 CI 由新的 master push 触发（同一文件树，仅本报告/D-304/PROJECT_STATE 中对旧提交号的措辞不同），结果见 GitHub Actions 最新 master run。
