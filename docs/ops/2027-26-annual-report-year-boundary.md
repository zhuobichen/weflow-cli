# 2027-11 WF27-26 年报跨年回归

> 执行日：2027-01-01（提前执行 11 月维护项）。任务：**年报跨年回归**；backlog 口径：**六套版式、空年、时区边界、缺口、海报隐私**；验收：**总数与口径一致，隐藏姓名的真实 HTML 不作为素材**。计划 11 月口径：**年报六套主题回归与手机检查，验证全年统计、空数据、跨时区、资料不完整及隐私显示。合成样例的总数与口径一致，所有主题显示同一份统计。缺口清晰可见，海报经过人工检查**。对应决策 [D-298](../DECISIONS.md#d-298)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：合成统计样本（`scripts/data/annual_report_sample.json` / 合成内存库）+ jsdom 页面脚本 + Python 统计函数；不读真实微信数据、不调用付费模型、不联网、不改发布配置与已发布历史。真实手机检查、海报人工观感检查与公开素材更新是负责人 **WF27-27**，未代做；本文件明确区分自动回归与人工检查。

## 0. 结论

| 验收项 | 结果 | 证据 |
| --- | --- | --- |
| 六套版式 | ✅ | `rich-letter`→`warm-editorial`（见字如面）、`rich-press`→`swiss-mono`（对话年鉴）、`rich-orbit`→`linear-bento`（夜航电台）、`rich-atlas`→`precision-data`（时间图谱）、`rich-ink`→`song-block`（浮生小记）、`rich-pop`→`tanaka`（快乐切片）。六套逐一切换：封面数字（162 条消息、发出 62 / 收到 100 / 活跃 12 天 / 最长连续 7 天）一致，切换只换视觉、不改嵌入统计 JSON 与章节；每套都能进入各章并显示同一份数据 |
| 空年 | ✅ | 真实空统计（`collect_chat_stats_multi([], …)`：0 条、12 个月为 0、`daily=[]`、无首尾/峰值）`integrity.ok=true`（0=0 自洽，不误报）；六套版式 × 全部 8 个正文章节 + 海报 + 故事逐页均无 `NaN`/`undefined`、无虚假缺口告警；旧 CSS 主题也能渲染空年且不出现 NaN |
| 时区边界 | ✅（发现并修 1 处缺陷） | 2026 年边界四个时刻（+08 元旦 00:30、-05 跨年前 20:00、-05 元旦 00:30、UTC 年中）在 `+08:00` / `Z` / `-05:00` 下分别统计为 4 / 3 / 2 条，月度/逐日/首末消息日期时间随所选时区一致；`--since 2026-01-01 --until 2026-01-01` 在三种时区下分别 3 / 2 / 1 条。**修复**：收藏扩展 `_collect_favorites_extension` 原硬编码 `+08:00` 分桶，现按 `--tz` 归月/归日（UTC 2026-01-31 23:30 在 `+08:00` 落 2 月、在 `Z`/`-05:00` 落 1 月） |
| 缺口 | ✅（补 1 类展示） | rich 六套封面显示 4 类警告：完整性失败、分片未读取、会话表查询失败、内容为空/无法解码；海报显示「合计校验未通过」或（合计自洽但资料不全时）「仅含部分可读记录」。**修复**：旧 CSS 主题的 `generate_html` 原先只提示完整性与分片缺口，现补上「会话表查询失败」「内容为空/无法解码」两类告警；扩展不可用仍显示「数据暂不可用/未配置」不填零 |
| 海报隐私 | ✅（自动回归） | 打开海报默认沿用报告当前隐私状态（报告隐藏→海报勾选隐藏；报告显示→不勾选）；每次重新打开都重新跟随报告，不保留上次海报的临时取消。隐藏时 Canvas 实际 `fillText` 文本不含任何真实联系人名（只出现「联系人 01/02/03」），取消海报勾选才显示真实姓名且**不改变报告页面的隐私状态**；故事卡在隐藏模式下同样不出现真实姓名；每张海报/页面均提示「原始 HTML 仍含数据」 |
| 隐藏姓名的真实 HTML 不作为素材 | ✅（规则+守卫+样例） | `rich` 的 `--hide-names` 只改变显示：原始 HTML 仍嵌入真实数据（测试固定此边界并断言警示文案）；旧 CSS 模板隐藏模式不把真名写入 HTML。`docs/ANNUAL_REPORT.md` 新增素材规则：对外只发合成演示（`docs/showcase/annual-report-sample.html`，`demo:true`）或人工核对过的图片；隐藏姓名的真实 HTML 仍内嵌真实数据，不作为公开素材。公开样例嵌入数据与 `scripts/data/annual_report_sample.json` 逐字段一致（162 条消息等）、`demo=true`、含六套主题 |
| 手机检查 | 🟡 维护侧静态检查；真机/人工留负责人 | 自动检查：`viewport` meta（`width=device-width, initial-scale=1, viewport-fit=cover`）、`@media(max-width:860px)` 卡片折叠单列、顶栏/工具栏 `flex-wrap:wrap`、章节导航横向滚动、控件 `min-height:36px`、无 CDN/外链。**真实手机/平板渲染、触控、真实浏览器截图与海报观感人工检查未做**（WF27-27 负责人项） |

## 1. 六套版式同口径

- 合成样本：`scripts/data/annual_report_sample.json`（`demo:true`；`total_msgs=162`、`sent=62`、`received=100`、`active_days=12`、`longest_streak_days=7`；`top_contacts` 为 联系人A/B/C/D…；含 `excluded_chats` 示例；六套主题共用这一份统计）。
- 测试 `test/annual-report-rich.test.ts`（jsdom，合成 fixture）：
  - 逐一切换六套主题，断言 `body.dataset.theme`、标题（见字如面/对话年鉴/夜航电台/时间图谱/浮生小记/快乐切片）、封面「12 个有消息的日子，共 162 条消息」与 hero 数字 `['62','100','12','7']` 在所有主题下完全一致；切换到 `overview` / `people` 仍显示同一份统计；切换前后 `#weflow-report-data` 文本逐字不变。
  - 另用 `rich-*` 预设生成（`test/annual_report_test.py`）确认 `initial_theme` 映射正确、`presentation.privacy_default` 随 `--hide-names`、`daily` 等统计字段逐字段等于样本。
- 公开样例 `docs/showcase/annual-report-sample.html`：测试解析其嵌入 JSON，断言 `demo=true`、与 `scripts/data/annual_report_sample.json` 每个字段一致（除渲染附加的 `presentation` / `emoji_assets`）、六套主题列表完整、`privacy_default=false`，并含「模拟数据」标识。

## 2. 空年（0 条 / 空数组）

- Python：`collect_chat_stats_multi([], 2026, {})` 返回 `total_msgs=0`、`monthly_activity` 12 个月全 0、`daily=[]`、`first_message`/`last_message`/`peak_day`/`peak_hour`/`peak_month` 为 `None`；`compute_integrity` 为 `ok=true` 且三项检查 0=0（空年自洽，不误报完整性失败）；旧 CSS HTML 与 rich HTML 均可渲染，无 `NaN`/`undefined`（旧 HTML 只允许脚本里 `typeof ResizeObserver !== 'undefined'` 这一处字面量）。
- JS：以真实空统计形状构造页面，六套主题逐一切换 + 依次进入 `overview/rhythm/people/reply/expression/reading/extras/share` 全部章节，断言封面「选定时段内没有可读的消息记录」、无 `NaN|undefined`、`.notice.warn` 数量为 0（不制造虚假告警）；空年海报可打开并绘制「0 条消息」，故事模式可逐页翻完且无 `NaN|undefined`。
- 空年不是缺口：`integrity.ok=true` 时海报状态显示「本机可读记录」（`demo=true` 时为「模拟数据」），不显示「仅含部分可读记录」。

## 3. 时区边界回归

### 3.1 年界与 `--since/--until`

合成内存库放 4 条消息（`tz` 为 `+08:00` 默认之外的固定偏移）：

| 消息 | 时刻 | `+08:00` | `Z` | `-05:00` |
| --- | --- | --- | --- | --- |
| A | 2026-01-01 00:30 +08（= 2025-12-31 16:30 UTC） | 2026-01-01 00:30 | 2025-12-31（排除） | 2025-12-31（排除） |
| B | 2025-12-31 20:00 -05（= 2026-01-01 01:00 UTC） | 2026-01-01 09:00 | 2026-01-01 01:00 | 2025-12-31 20:00（排除） |
| C | 2026-01-01 00:30 -05（= 2026-01-01 05:30 UTC） | 2026-01-01 13:30 | 2026-01-01 05:30 | 2026-01-01 00:30 |
| D | 2026-06-01 12:00 UTC | 2026-06-01 20:00 | 2026-06-01 12:00 | 2026-06-01 07:00 |

- 2026 全年：`+08:00` **4 条**（1 月 3 / 6 月 1，首条 2026-01-01 00:30，末条 2026-06-01 20:00）；`Z` **3 条**（1 月 2 / 6 月 1，首条 2026-01-01 01:00，末条 12:00）；`-05:00` **2 条**（1 月 1 / 6 月 1，首条 2026-01-01 00:30，末条 07:00）。`monthly_activity`、`daily` 求和与 `total_msgs` 一致，`integrity.ok=true`。
- `--since 2026-01-01 --until 2026-01-01`（`parse_day` 按所选时区取当天 00:00 到次日 00:00，固定偏移下差 86400 秒）：`+08:00` **3 条**（A/B/C）、`Z` **2 条**（B/C）、`-05:00` **1 条**（C），逐日 `daily=[{date:'2026-01-01', total: n, …}]`。
- `parse_tz`：支持 `+08:00` / `-05:30` / `+05:45` / `Z` / `UTC`；拒绝 `+24:00`、`+08:60`、`bogus`、`EST`。`parse_day('2026-01-01')` 为所选时区当日 00:00；`parse_day('2026-12-31', end=True)` 为次年 00:00。

### 3.2 收藏扩展的时区缺陷（本轮修复）

- **原行为**：`scripts/annual_report.py::_collect_favorites_extension(config, start_ts, end_ts)` 用 `datetime.fromtimestamp(stamp, tz=TZ)`（硬编码 `+08:00`）归月/归日；主流程虽然把按 `--tz` 算出的 `start_ts/end_ts` 传给了它，但跨月/跨日的月份索引与 `active_days` 仍按东八区，和聊天/文章/朋友圈/阅读不一致。
- **修复**：函数新增 `tz=TZ` 参数并在主流程传入 `tz`；收藏仍按 `update_time` 口径（不是“当年新增”）。
- **回归**：收藏 `update_time = 2026-01-31 23:30 UTC`。`+08:00` 下归入 **2 月**（`months[1]=1`、`active_days=1`）；`Z` 与 `-05:00` 下归入 **1 月**（`months[0]=1`、`active_days=1`）；`count=1`、`sum(months)=1`。若沿用硬编码东八区，后两者会错归 2 月。
- **边界**：只支持固定偏移（`+HH:MM`/`Z`），不模拟夏令时切换；跨年请分年生成（`--since/--until` 必须落在所选年份内，已有校验与测试）。

## 4. 资料缺口清晰可见

- rich 六套主题封面：`integrity.ok=false` → 「数据完整性校验未通过」；`skipped_shards` → 「有 N 个消息分片未读取，本报告只覆盖可读消息」；`unreadable_tables` → 「有 N 个会话表查询失败，未计入统计」；`empty_content_messages` → 「有 N 条消息内容为空或无法解码，未计入统计」。测试对六套主题逐一套件断言 4 条 `.notice.warn` 与文案；海报 Canvas 在 `integrity.ok=false` 时绘制「合计校验未通过」，在合计自洽但存在资料缺口时绘制「仅含部分可读记录」。
- 旧 CSS 主题（`--template classic` 等）：`generate_html` 既有完整性失败与分片缺口告警；**本轮补齐**「会话表查询失败」「内容为空或无法解码」两类告警，与 rich 同口径。测试断言 `generate_html` 输出同时含 5 类提示（完整性、分片、会话表、空内容、隐私模式）。
- `compute_integrity`：四项合计（`sent+received+unknown_sender`、`sum(monthly_activity)`、`sum(daily)`）与 `total_msgs` 任一不等 → `ok=false` 并列出失败项；缺 `monthly_activity`/`daily` 时按空数组求和，只要 `total_msgs>0` 即如实失败；`total_msgs=0` 时空年自洽为 `ok=true`。
- 扩展不可用（如收藏未配置、朋友圈无库）在 rich 显示「数据暂不可用/未配置」并用 `—`，不填 0；旧 HTML 同样 `—`/不可用。
- 边界：`integrity.ok` 只证明已统计合计自洽，不代表所有记录都读到（分片/表/空内容/可见性仍可能漏）；缺口提示不改变统计值本身。

## 5. 海报与 HTML 隐私

### 5.1 自动回归（jsdom + Canvas 绘制文本捕获）

- 打开海报：`posterPrivacy.checked = state.privacy`；每次 `openPoster()` 都重新赋值（上次临时取消不保留）。
- 报告处于隐藏状态时打开海报：捕获 `fillText` 文本，确认包含「联系人 01 / 02 / 03」，不包含 `fixture.top_contacts` 前三位的任何真实姓名；报告页面 `btnPrivacy` 文本为「已隐藏姓名」。
- 在海报里取消勾选「隐藏姓名」：只影响海报绘制（Canvas 文本出现真实姓名），页面按钮仍为「已隐藏姓名」；再次打开海报恢复跟随报告隐藏。
- `privacy_default=true`（等价 `--hide-names`）的报告：首屏显示遮罩，海报默认勾选隐藏、Canvas 不绘制真名。
- 故事模式：隐藏时 8 页故事卡均不含真实联系人名，出现「联系人 01」；月卡、榜单、广告群名、`title` 属性等沿既有遮罩逻辑（原有回归保留）。
- 隐藏姓名只改变显示：`render_rich_html(sample, show_names=False)` 原始 HTML 仍含 `"联系人A"`（真实数据在嵌入 JSON 中），页面含「隐藏姓名只改变页面显示，原始 HTML 仍含嵌入数据」「页面已隐藏姓名，原始 HTML 仍含数据，请勿直接分享」及海报说明「原始 HTML 仍含数据，请勿直接分享原文件」；旧 CSS 模板 `generate_html(..., show_names=False)` 不含真名并提示「隐私模式：姓名已隐藏」。

### 5.2 素材规则（已写入 [ANNUAL_REPORT.md](../ANNUAL_REPORT.md)）

- 对外只发**合成演示**（`docs/showcase/annual-report-sample.html`，`demo:true`，统计与 `scripts/data/annual_report_sample.json` 一致，页面/海报标「模拟数据」）或**人工核对过的图片**。
- **隐藏姓名的真实 HTML 仍内嵌真实数据，不作为公开素材**；不要把真实报告当作匿名样例发布。
- 测试固定边界与规则：公开样例必须是 `demo:true` 且与合成数据源逐字段一致；文档必须包含上述素材规则文案。
- **人工检查边界**：自动回归只验证 Canvas 绘制文本与隐私开关；海报真实观感、手机/平板真实渲染与截图由负责人 WF27-27 人工检查（未代做）。

## 6. 手机静态检查（维护侧）

- 断言 `scripts/data/annual_report_rich.html`：`viewport` meta（`width=device-width, initial-scale=1, viewport-fit=cover`）；`@media(max-width:860px)` 将 `.card.big/.side/.half/.third/.fourth` 折成 `grid-column:span 12`；`.bar` 与 `.tools` 允许 `flex-wrap:wrap`；章节导航 `overflow-x:auto`；顶栏控件/按钮 `min-height:36px`；不引用 CDN/外部字体脚本（离线 CSP `default-src 'none'` 保留）。
- 旧 CSS 设计主题（6 套）保留各自 `@media (max-width:600px)`；`classic/dark/minimal` 依赖内置 HTML 的媒体查询或只是小型配色覆盖。
- **未做**：真实手机（iOS/Android）浏览器打开、触控操作、真实截图、不同系统中文笔体差异、海报在真实设备上的渲染与人工核对——均属于 WF27-27 负责人项，不写成已验证。

## 7. 改动清单

- `scripts/annual_report.py`：`_collect_favorites_extension(..., tz=TZ)` 按所选时区分桶并在主流程传入；`generate_html` 增加「会话表查询失败」「内容为空或无法解码」告警。
- `docs/ANNUAL_REPORT.md`：六套版式同口径说明；素材规则（合成演示 / 人工核对图片 / 隐藏姓名真实 HTML 不作为公开素材 / 海报人工检查）。
- `test/annual_report_test.py`：新增 `CrossYearRegressionTests` 8 项（年界时区、区间日界时区、parse_tz/parse_day、收藏时区、空年、完整性与旧 HTML 缺口、公开样例同源、隐藏姓名边界与警示）；该文件共 34 项。
- `test/annual-report-rich.test.ts`：新增 6 项（六套同口径与合成标识、空年六套全章+海报+故事、资料缺口六套+海报状态、海报隐私/故事遮罩、隐藏姓名原始 HTML 边界+公开样例、移动端静态）；该文件共 12 项；`mcp-annual-report.test.ts` 1 项照常通过。

## 8. 未验证 / 边界（明确标注）

- **真实手机/平板与真实浏览器**：未做（jsdom 无布局与像素渲染；静态 CSS 检查不等于手机实测）。由 WF27-27 负责人做手机检查与素材更新。
- **海报人工检查**：未做；自动回归只测 Canvas 绘制文本、隐私开关与比例/尺寸，不验证真实海报的视觉排版/中文字体/截断/颜色对比。
- **真实微信数据**：全部测试用内存合成库与合成样本；未用真实账号/真实年报验证统计数字。
- **夏令时**：只支持固定偏移（`+HH:MM`/`Z`），不处理 DST 跳变地区；`year` 的起止按固定偏移计算。
- **旧 CSS 主题的视觉截图**：只做存在性/样式注入与缺口文案检查，未在真实浏览器逐套截图检查。
- **负责人项**：WF27-27（验收年报素材：更新年份与合成数据说明、手机检查、回仓库路径、免安装示例与正式版行为相符）未代做；本文件不把它写成已完成。

## 9. 验证汇总

- 定向：`annual_report_test.py` **34/34**；`annual-report-rich.test.ts` **12/12**；`mcp-annual-report.test.ts` **1/1**；`ai_report_gate_test.py` OK；定向/守卫合集 **64/64**（8 个文档/发布守卫 + python-support-policy + annual-report-rich + mcp-annual-report + downstream-offline-samples）；`check_readme_commands.py` 0 处不符；`npm run build` 0 错误；`git diff --check` 通过。
- 全量 Node（Windows 11，Node v24.24.0）：**1925 项 = 1913 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**（较 WF27-24 的 1919 项 +6 项本文件测试）。
- 全量 Python（Windows 11）：3.11.9 **2210 passed / 4 skipped / 0 failed**（156.48s）；3.12.13 **2196 passed / 11 skipped / 0 failed**（113.25s）；3.13.14 **2196 passed / 11 skipped / 0 failed**（110.14s）；均 138 subtests（较上轮 +8 项测试 / +9 subtests）。
