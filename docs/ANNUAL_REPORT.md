# 年度报告（升级版）

`weflow-cli annual-report` 现在分两层：

1. **统计层**：`annual_report.py --format json` 只产出可核对的统计（不写文件、不调用 AI、不生成 HTML）。
2. **展示层**：`--template` 默认 `rich`（完整交互版式，可在六套插画版式间切换）；旧 CSS 主题（`classic`/`minimal`/`dark` + 6 套设计工作台主题）仍可显式指定。

## 常用命令

```bash
weflow-cli annual-report 2026 --report-format html --template rich --skip-ai --yes --output output/annual-report-2026.html
weflow-cli annual-report 2026 --report-format json --skip-ai
weflow-cli annual-report 2026 --report-format json --chat "联系人A" --since 2026-01-01 --until 2026-06-30 --tz +08:00 --skip-ai
weflow-cli annual-report 2026 --template rich --stats-json output/annual-report-2026.json --skip-ai --yes --output output/annual-report-2026.html
```

可用选项：

- `--template`：**`rich`（默认）**，单文件完整交互版式，可在六套插画版式之间切换；`rich-letter`/`rich-press`/`rich-orbit`/`rich-atlas`/`rich-ink`/`rich-pop` 指定首屏。旧的 `classic`/`minimal`/`dark`/`warm-editorial`/`swiss-mono`/`linear-bento`/`precision-data`/`song-block`/`tanaka` 仍可显式指定，不删代码；依赖“省略 `--template` 即 classic”的脚本请显式传 `--template classic`。
- `--since YYYY-MM-DD` / `--until YYYY-MM-DD`：按日期区间统计（含当天）；不传时用整年。
- `--tz +08:00`：统计边界与分桶时区（支持 `+HH:MM`、`-HH:MM`、`Z`；默认 `+08:00`）。
- `--chat <username或显示名>`：只统计一个会话；单会话/区间报告建议用 `rich` 版式（不混入账号整体文章/收藏/朋友圈数据）。
- `--top N`：榜单条数（1–50，默认 15）。
- `--hide-names`：隐藏真实姓名（**默认显示真实姓名**；分享/截图前用）。`--show-names` 为兼容保留，不改变默认行为。
- `--no-word-cloud`：关闭自动词云（**默认自动从文本消息本地抽样统计**；jieba 分词，过滤停用词/联系人名/URL，只用词频，不调用云端模型）。
- `--no-ad-filter`：关闭广告群自动过滤（**默认自动识别并跳过**；被跳过的写入 `excluded_chats`，不计入消息合计/词云/表情/榜单）。
- `--stats-json <file>`：从已有 `--format json` 统计文件渲染 HTML，不重新读库；适合先核对 JSON、再切换模板/主题。
- `--skip-ai`：不调用云端总结；年度报告**默认不读配置里的 AI key**，只有显式 `--api-key` 或进程环境变量 `DEEPSEEK_API_KEY` 才会调用云端总结（传了就把统计摘要发给该服务，需自行确认）。

## 数据与完整性

除原有字段（`total_msgs`/`monthly`/`hourly`/`heatmap`/`top_contacts`/`top_emojis`/`by_type`/`reply_latency`/`skipped_shards` 等），升级版增加：

- 收发：`sent`/`received`/`unknown_sender`（由每个分片的 `Name2Id` 找自己；没有 self id 时全部计入 `unknown_sender`，不猜）
- 逐日：`daily[]`（`date`/`total`/`sent`/`received`/`unknown_sender`）
- 逐月：`monthly_activity[]`（含月份/收发/未知）；保留旧 `monthly` 数组
- 季度、星期总量/日均、工作日/周末日均
- 四档回复分布：`reply_buckets.self` / `.other`（1 分钟内、1–5 分钟、5–30 分钟、30 分钟–4 小时）
- `type_percent`、`concentration`（前 5 会话/表情占比）
- `excluded_chats[]`：被自动过滤的广告群（名称、原始消息数、文本消息数、促销占比、`reason: ad_group`）
- `extensions`：
  - `voice` / `files`：来自消息元数据（条数/收发/月份/有记录天数；**不估算语音时长**）
  - `favorites`：按 `update_time` 归入报告期（不是“当年新增”）；未配置/读取失败显示不可用
  - `sns`：使用配置 `snsDbPath`/`snsKey`/`snsSalt` 读本机缓存时间线（含好友与本人已缓存动态）；`own_count` 按 `wxid`/去后缀匹配统计本人条数，显示 `ok` 不因本人 0 条而报错；未配置/无库/读取失败才标不可用
- `integrity`：三项自检（`sent+received+unknown == total`、`sum(monthly_activity) == total`、`sum(daily) == total`）；报告顶部和 JSON 都会给出结果
- 叙事辅助：`monthly_top_chats[]`（每月私聊前 3）、`first_message`/`last_message`、`calendar_days`、`avg_per_active_day`/`avg_per_calendar_day`/`active_ratio`、`emoji_total`
- `scope`：年份/区间/时区/会话/榜单条数
- 账号级年报按分片枚举候选会话，不再只取前 200 个。仍按可见性和广告过滤规则统计。会话较多时，首次统计可能耗时更长。`integrity.ok` 只表示已统计的合计相符，不能证明所有记录都已读到。升级后要补齐旧年报，请从原数据重新生成，重绘旧 JSON 无法补回遗漏数据。
- `skipped_shards`：打不开的分片会如实提示，不把缺数据当成 0
- `unreadable_tables` / `empty_content_messages`：会话表查询异常、正文解出为空而跳过的计数（旧统计 JSON 没有这两个字段时按 0）。非 0 时交互年报的封面会提示「仅含部分可读记录」；`integrity.ok` 仍只校验已统计合计自洽，不等于所有记录都已读到。`decode_content` 对损坏的 zstd 会回退成按字节解码，解出的乱码仍会按非空正文计入，因此这两个计数为 0 也不能证明每条内容都语义正确。

## 广告群自动过滤

- 仅作用于 `@chatroom` 群聊；公众号/系统通知/openim 服务号本来就不按聊天统计。
- 群名关键词：好价、领券、优惠、福利、羊毛、折扣、特价、秒杀、拼团、团购、返利、线报、捡漏、神价、白菜、内购、代购、购物、好物、推广、广告、互推、引流、资源群、宠粉、促销、特卖、清仓、甩卖、低价、省钱、买买、剁手、种草、粉丝群、券等。
- 内容促销词：好价/领券/优惠/福利/凑单/到手价/下单/复制/淘宝/京东/拼多多/红包/口令/自营/跳转等。
- 判定：群名命中广告词且促销内容占比≥25%，或任意群促销内容占比≥75%（文本消息≥20 条）；被跳过的群写入 `excluded_chats[]`，rich 的“更多年度维度”会列出并可核对。
- `--no-ad-filter` 关闭自动过滤并纳入统计；`--chat` 指定单个会话时不做广告群自动跳过。

## 隐私（默认显示，可一键隐藏）

- **`rich` 版式**：页面**默认显示真实姓名**，顶部有姓名开关；故事卡和海报同样遵循隐私开关；海报每次打开默认沿用当前隐私状态（可独立勾选隐藏）。
- **旧 CSS 主题**：CLI **默认显示真实姓名**；传 `--hide-names` 时在服务端把姓名替换为「联系人 01 / 公众号 01…」。
- **重要边界**：`rich` 的原始 HTML 内嵌 JSON 仍含真实数据，隐藏开关只改变显示；旧 CSS 主题在隐藏模式下不把真名写进 HTML，但分享前仍应检查。不要把真实报告当作匿名样例发布。
- **素材规则（2027-11 复核，WF27-26；2027-01-01 验收更新，WF27-27）**：对外只发**合成演示**（`docs/showcase/annual-report-sample.html`，**2026 年度**，内嵌 `demo: true`，统计与 `scripts/data/annual_report_sample.json` 一致；页面品牌/标题/页脚/「说明」标注「模拟数据」「合成演示数据（非真实统计）」，并给出回仓库与统计口径入口）或**人工核对过的图片**；**隐藏姓名的真实 HTML 仍内嵌真实数据，不作为公开素材**。海报在本地 Canvas 生成，保存前人工检查预览（自动回归只覆盖 Canvas 绘制文本与隐私开关）。验收记录见 [docs/ops/2027-27-annual-report-material-review.md](./ops/2027-27-annual-report-material-review.md)。
- 报告输出在本地 `output/`；不要提交、上传或公开含真实联系人的报告。

## 版式

`--template rich` 默认打开「见字如面」。也可以指定下表中的名字。打开 HTML 后，顶部下拉框可切换版式，保留当前章节和姓名显示状态。切换在本页生效，重新打开文件时恢复命令行选定的版式。

| 版式 | `--template` 参数 | 封面和阅读重点 |
| --- | --- | --- |
| 见字如面 | `rich-letter` | 暖色明信片，灯塔、海面和第一条消息的时间 |
| 对话年鉴 | `rich-press` | 黑白红套印，大年份和消息最多的一天 |
| 夜航电台 | `rich-orbit` | 星球与波形，午夜至早上六点前的消息占比 |
| 时间图谱 | `rich-atlas` | 24 小时表盘，线长对应各小时消息量，黄色标记高峰 |
| 浮生小记 | `rich-ink` | 竖排书名和远山，最长连续活跃天数 |
| 快乐切片 | `rich-pop` | 几何拼贴和微信表情出现次数 |

封面只使用已有统计。缺少对应数据时省略细节。六套版式共用**同一份统计与口径**（切换版式只换视觉，不改数字；总数/收发/活跃天数等在所有主题下一致），共用内嵌绘图代码，支持故事卡片、两种比例的 PNG 海报和整卷打印。建议用新版浏览器打开。不同系统的中文字体会略有差异。

在源码目录可用内置的合成统计预览，无需读取聊天记录。

```bash
node cli.cjs annual-report 2026 --template rich-ink --stats-json scripts/data/annual_report_sample.json --skip-ai --hide-names --yes --output output/ink.html
```

- **旧主题（显式指定）**：`classic`/`minimal`/`dark` + `warm-editorial`/`swiss-mono`/`linear-bento`/`precision-data`/`song-block`/`tanaka`（来自设计工作台）。HTML 无外部 CDN（图表为内联 Canvas JS），可离线打开。默认不再走这里，但参数与输出保持不变。
- **`rich`**：单文件**章节叙事**版式（Hash 路由；封面 / 年度肖像 / 年度节奏 / 聊天搭档 / 回复速度 / 表达方式 / 阅读与知识 / 更多维度 / 分享海报）。内置六套插画版式、隐私开关、故事模式（键盘 ←/→/Esc）、365 天日历热力、12 个月主角卡墙、7×24 热力、回复分布、类型占比、扩展卡片、词云/年度注记位、9:16 / 3:4 海报 Canvas 导出。**打印 / 存 PDF（整卷）**：点击或浏览器 Ctrl+P 时临时把封面到“更多年度维度”的全部章节按顺序铺成连续卷轴（跳过仅含操作按钮的分享章），单张长页卷轴（按内容高度动态设置 @page；不支持时回退 A4 连续流）、不强制按章分页，打印结束后恢复当前章节。CSP 禁止外部资源。
- 合成样例：`docs/showcase/annual-report-sample.html`（**2026 年度**；数据来自 `scripts/data/annual_report_sample.json`，**非真实统计**；与当前模板/正式版 `--stats-json` 渲染结果同源，仓库内为 LF，Windows 命令行直接写出为 CRLF）。在源码目录可用 `node cli.cjs annual-report 2026 --stats-json scripts/data/annual_report_sample.json --skip-ai --yes --output <临时路径>.html` 免装复现同一份页面；统计口径见本文件，回仓库入口见页脚与「说明」。
- 借鉴思路（**只借鉴信息架构/交互，不复用代码或资产**）：
  - wxkit：离线单文件、隐私开关、海报与校验、模板切换；
  - Feltron / 瑞士网格年报 / 杂志撞色数据页（设计工作台信息图库）：把数据当主角的排版，而不是“卡片堆”；
  - LifeArchiveProject/WeChatDataAnalysis 的 Wrapped：年度卡片、月搭档墙、日历热力、Bento 总结、故事模式；
  - Moect：章节导航、个人/双人年报、海报与隐私提示；
  - Rion-Wu-tech/wechat-intelligence-hub 的报告重设计调研：Hash 路由、渐进披露、正文/审计分离。
- 表情：只从真正的文本聊天消息提取（appmsg/小程序/系统标签不算），只保留内置 WeChat 表情表/官方原图；HTML 渲染时内置 `emoji_assets`（原图 data URI，无原图回退标准 Unicode；`--format json`/MCP 不携带 base64，避免工具结果膨胀），不要把 `[图片]`/`[微信团队]`/小程序名称当表情。
- 词云：默认自动生成 `word_cloud`（`{word,count,weight}`，最多 24 个高频词）与 `word_cloud_scope`（说明抽取的文本消息数/分词器/过滤规则）；`--no-word-cloud` 可关闭。`--stats-json` 渲染时直接展示已有词云。可选 Rust 加速：构建 `rust/weflow-core` 后自动使用（失败/未构建回退 Python jieba），实测本地年度词云段约 8×、`word_cloud` 24 项一致；详见 [RUST_CORE.md](RUST_CORE.md)。
- 可选字段：统计 JSON 可带 `editorial_summary`、`highlights`、`topics`；`--stats-json` 渲染时会展示。**年度注记/摘要只在显式提供时展示；不调用云端 AI（除非显式 --api-key 或环境变量）。**

## Agent 工作流（推荐）

1. 先 `weflow-cli check --json` 确认环境；确认账号、年份/区间、时区、会话范围与保存路径。
2. 跑 `weflow-cli annual-report <year> --report-format json --skip-ai`（或加 `--chat/--since/--until/--tz`）；核对 `integrity.ok`、`skipped_shards`、`total_msgs == sent+received+unknown_sender == sum(monthly_activity) == sum(daily)`。
3. 只解析成功命令的 stdout；有分片缺口必须注明“仅覆盖可读消息”，不要补造零值。
4. 直接运行即可生成默认 `rich` 交互年报（或显式 `--template rich-*` / 旧 CSS 主题）；**默认显示真实姓名**；分享/截图前用 `--hide-names`（rich 里也可点隐私开关）。
5. 输出前核对文件存在、大小、隐私默认值；不要把本地路径/报告内容贴到公开处。
6. 词云默认在本地自动生成（`--no-word-cloud` 可关闭）；不调用云端 AI；需要 AI 总结时必须显式 `--api-key`/`DEEPSEEK_API_KEY` 并自行确认数据出境。

## 边界与已知限制

- 统计以本机可读记录为准；不宣称等于手机/服务端全量历史。
- 语音按消息条数，没有可靠时长；文件按消息计数，不是磁盘占用/去重文件数；收藏按更新时间；朋友圈只覆盖本机缓存且需核对本人 `wxid`。
- 日历日均使用所选范围的自然日；工作日/周末不做节假日调休调整。
- 回复分布是同一会话内 4 小时内换边样本；不能据此推断关系亲疏。
- `--chat` 模式下文章/支付/收藏/朋友圈不混入（避免把账号整体数据混进单会话报告）。
- `--since/--until` 只能落在所选 `year` 内（跨年请分年生成）；文章与支付也按该区间过滤，不再出现“区间聊天 + 整年文章/支付”。
- `--top` 控制统计 JSON 与版式中的榜单条数（默认 15，1–50）；top 列表不展示显示名仍是 wxid 的会话（隐私口径），因此数量可能少于 N。
- `--stats-json` 要求至少包含 `total_msgs`；缺字段时 `integrity` 会如实失败，不冒充通过。
