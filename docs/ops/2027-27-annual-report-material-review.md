# 2027-11 WF27-27 年报素材验收记录

> 执行日：2027-01-01（经负责人指示提前执行 11 月负责人项）。任务：**验收年报素材**；backlog 口径：**更新年份与合成数据说明、手机检查、回仓库路径**；验收：**免安装示例与正式版行为相符**。计划 11 月口径：**合成样例的总数与口径一致，所有主题显示同一份统计。缺口清晰可见，海报经过人工检查**。上游维护侧回归见 [2027-26-annual-report-year-boundary.md](./2027-26-annual-report-year-boundary.md)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围与约束：**全部为合成数据**（`scripts/data/annual_report_sample.json`，`demo: true`）；不读真实微信数据、不调用付费模型、不联网发布；不修改 tracker / `PROJECT_STATE` / `DECISIONS`；不 `git add`/`commit`/`push`；不对外发布；保留用户 WIP（`src/services/localDaemon.ts`、`test/daemon-ipc.test.ts`）。本文件区分「已实测」「Agent 目检」「仍待人类/真机」。
>
> 实测环境：`weflow-cli` **1.40.2**，仓库 `HEAD` **6840b07**（2027-01-01）；Windows 11 x64；Node **v24.24.0**；Python **3.11.9**；Microsoft Edge **159.0.4402.78**（headless + CDP）。

## 0. 结论

| 验收项 | 结果 | 证据 / 边界 |
| --- | --- | --- |
| 年份与合成数据说明 | ✅ 本地完成 | 年份保持 **2026**（截至 2027-01-01 的最新完整自然年；数据为 2026-01..12，不改成为未结束的 2027）。公开样例页面 `title`/品牌/页脚/「说明」统一为「2026 年度报告 · 模拟数据」「合成演示数据（非真实统计）」「不是真实微信统计」，并注明数据源 `scripts/data/annual_report_sample.json`；**正式版（`demo` 非 true）仍显示本机口径，不冒充合成**（jsdom 测试固定）。见 §1 |
| 免安装示例与正式版行为相符 | ✅ 实测 | 用当前正式版 CLI（`node cli.cjs annual-report 2026 --stats-json scripts/data/annual_report_sample.json --skip-ai --yes`）重新生成：模板与嵌入统计逐字段一致；归一化行尾（Windows CLI 写 CRLF→LF）后与仓库样例**逐字节相同**（115,081 B / 1,264 行，sha256 前 12 位 `78ccb9a37ab5`）。见 §2 |
| 手机 / 窄屏检查 | ✅ 本机 Edge 390×844 无头实测（**不是真机**） | CDP `Emulation.setDeviceMetricsOverride(390×844, mobile:true)`：封面/8 个正文章节/6 套主题 `scrollWidth` 均 = 390、无横向溢出、无 `NaN`/`undefined`；顶栏 5 个控件全部在视口内（高 36px）；章节导航可横滑（390/645）；说明弹层 354×683 完整可见；海报 Canvas 1080×1920、弹层预览 320×569 可见。见 §3；**真机/iOS/Android/触控未做** |
| 回仓库路径 | ✅ 已补 | 样例页脚固定给出「weflow-cli 仓库」「统计口径」两个外链（有明确名称）；「说明」弹层在合成样例中显示数据源、回仓库与统计口径入口；`ANNUAL_REPORT.md` 写明免安装复现命令；README「不接微信，先看效果」新增 1 个到合成读取文章的链接。见 §4 |
| 海报检查 | ✅ Agent 目检（**非人类负责人签字**） | 真实 Edge Canvas 导出 1080×1920 PNG（781,479 B）用 `read_image` 目检：顶部/底部均标「模拟数据」，`2026`、`162 条消息 / 62 / 100 / 12`、`联系人A/B/C`（占位名）无截断/遮挡/溢出，无真实姓名。弹层内预览 320×569 完整；海报隐私勾选跟随报告、海报内取消不改页面。见 §5；**真机海报输出与人类负责人最终目检仍待** |
| 负责人最终确认 / 提交发布 | 🟡 待负责人 | 本轮改动未提交、未发布；已发布 `1.40.2`（`ac90220`）**不含**本轮新增的合成说明/回仓库链接/测试文案；真机检查、人类海报目检与是否入库/发版由负责人决定。见 §8 |

**建议 tracker 状态：🟡**（素材本地验收项完成、可复验；余下为负责人真机/人类目检签字与提交/发布决策）。若负责人认可「Agent 目检 + 无头 390px」可替代海报人工与手机检查，则本地部分可升 ✅；本文件不把真机/人类签字写成已完成。

## 1. 年份与合成数据说明

- **年份**：样例 `year=2026`、`scope.year=2026`、`monthly_activity`/`daily` 全部为 2026-01..12；README 命令 `weflow-cli annual-report 2026`、`ANNUAL_REPORT.md` 示例同为 2026。2027-01-01 时 2026 是最近一个完整自然年，**未改成 2027**（否则是未结束年份的空/假数据）。「更新年份」的落实是：把演示年份在页面标题/品牌/海报/文档中写明为 2026，并由页面 `document.title` 动态显示。
- **原来会误导的地方**：改动前模板页脚在演示样例里由 JS 写成「由 weflow-cli 生成 · +08:00 · 本地报告，不联网」，但静态占位与说明弹层仍有「数据来自本机微信记录」「数据来自本机」字样；只有品牌处有「· 模拟数据」。首次打开的人不一定能立刻分清这是合成演示。
- **本轮改动**（`scripts/data/annual_report_rich.html`，最小改动）：
  - `document.title` 变为 `weflow-cli 2026 年度报告 · 模拟数据`（正式版为 `weflow-cli 2026 年度报告`）。
  - 页脚：`demo === true` 时显示「合成演示数据（非真实统计）· 本地生成 · 不联网」；正式版仍为「由 weflow-cli 生成 · +08:00 · 本地报告，不联网」。
  - 页脚追加「weflow-cli 仓库」「统计口径」两个具名外链（GitHub 仓库主页与 `docs/ANNUAL_REPORT.md`）。
  - 「说明」弹层新增 `#infoDemo` 段，仅 `demo === true` 时显示：「合成演示数据（demo=true）：本页不是真实微信统计，162 条消息、12 个活跃日等均为构造的示例值。数据源 `scripts/data/annual_report_sample.json`；统计口径与免安装生成命令见 `ANNUAL_REPORT.md`；回仓库：`github.com/zhuobichen/weflow-cli`。」正式版保持隐藏。
- **数据**：`scripts/data/annual_report_sample.json` **未改**；`total_msgs=162`、`sent=62`、`received=100`、`active_days=12`、`longest_streak_days=7`、`display_total=18`、`peak_day=2026-12-15` 等保持原值；嵌入样例的统计字段与数据源逐字段一致（含 `emoji_assets` 为渲染时附加，共 61 键）。
- **测试**：`test/annual_report_test.py` 增补断言（`year==2026`、静态含「合成演示数据（非真实统计）」「不是真实微信统计」「数据源」「回仓库/统计口径」）；`test/annual-report-rich.test.ts` 新增 `WF27-27` 测试：样例 `title`/品牌/页脚/说明正确且页脚不再声称「数据来自本机微信记录」；正式版（`demo:false`）页脚为本机口径、合成说明隐藏、title 无「模拟数据」。

## 2. 免安装示例与正式版行为一致性

命令（仓库根目录，隔离 HOME/TEMP，`WEFLOW_DAEMON=0`）：

```bash
node cli.cjs annual-report 2026 --stats-json scripts/data/annual_report_sample.json --skip-ai --yes --output <临时目录>/regen.html
```

| 对比 | 改动前 | 改动后 |
| --- | --- | --- |
| 样例文件 | `docs/showcase/annual-report-sample.html` 113,981 B / 1,259 行 / LF / 61 键 | 115,081 B / 1,264 行 / LF / 61 键；sha256 前 12 位 `78ccb9a37ab5` |
| 当前 CLI 重新生成 | 模板部分与样例完全一致；嵌入 JSON 逐字段一致；仅行尾 CRLF vs LF 不同（Windows 上 `open(...,'w')` 写 CRLF，仓库样例为 LF） | **归一化 CRLF→LF 后与仓库样例逐字节相同**（`cmp` 通过；重新生成的原始输出 116,342 B 为 CRLF，LF 版 115,081 B） |
| 嵌入统计 JSON | 与 `scripts/data/annual_report_sample.json` 每个字段一致；额外 `emoji_assets` 与 `presentation`（`privacy_default:false`、六主题、`initial_theme:warm-editorial`） | 改动前后嵌入 JSON 逐字段相同（61 键），仅模板文案/链接/标题有变 |
| 行为 | jsdom 六主题/隐私/故事/海报与移动端静态检查通过 | 同一套页面脚本，jsdom 14/14 通过；真实 Edge 159 下六主题切换、说明、海报、8 章均正常 |

- **结论**：免安装样例就是当前正式版模板 + 同一份合成统计 + 当前 `emoji_assets` 渲染出的页面；不是手写/旧版残留。正式版与示例共用 `render_rich_html()`，行为由同一套测试 + 真实浏览器复核。
- **口径**：样例为**静态快照**（2026 年度、合成数据），不随真实版本自动更新；以后改模板/统计字段后须按上面命令重新生成并跑 `annual-report-rich.test.ts` 与 `annual_report_test.py`，避免再次漂移。Windows 生成后请统一为 LF 再入库，保持仓库样例为 LF（`cmp` 前提）。

## 3. 手机 / 窄屏检查（本机 Headless Edge 实测，非真机）

**方法**：
- 浏览器：`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`（159.0.4402.78），`--headless=new --no-sandbox --disable-gpu --remote-debugging-port=9333`，独立 `--user-data-dir`；页面为仓库样例的副本（ASCII 短路径避免 MSYS/Unicode 路径干扰）。
- 真实 390px 视口：CDP `Emulation.setDeviceMetricsOverride({width:390, height:844, deviceScaleFactor:1, mobile:true, screenWidth:390, screenHeight:844})`，`Page.reload` 后读取 `innerWidth`/`documentElement.scrollWidth`/`getBoundingClientRect()`；截图用 `Page.captureScreenshot`，用 `read_image` 目检。
- 说明一个方法坑：直接 `--screenshot --window-size=390,844` 时 Edge 实际按约 492px 布局再裁成 390×844 截图（CDP 读到 `innerWidth=492`），会误判「分享海报按钮不在视口」；改用 CDP 覆盖设备指标后 `innerWidth=390`，**5 个顶栏控件全部在视口内**。故以 CDP 数据为准。

**结果（390×844，`mobile:true`）**：

| 项 | 实测 |
| --- | --- |
| 封面 | `innerWidth=390`、`scrollWidth=390`、无横向溢出；`title='weflow-cli 2026 年度报告 · 模拟数据'`；品牌「weflow-cli · 2026 年度报告 · 模拟数据」；页脚「合成演示数据（非真实统计）· 本地生成 · 不联网」+ 两个回仓库/口径链接 |
| 顶栏控件 | 5 个全部 `inView=true`、高 36px：说明 (x14,w30)、主题选择 (x70,w72)、显示姓名 (x168,w52)、故事模式 (x246,w52)、分享海报 (x324,w52)；`y=37` |
| 章节导航 | `clientWidth=390`、`scrollWidth=645` → 横向可滑动（预期）；页面本身不溢出 |
| 说明弹层 | 可见、`#infoDemo` 显示；弹层 `354×683` 位于视口内；`scrollHeight=681 ≈ clientHeight=681`（无需内部滚动即可看全）；内容含合成数据说明、数据源、回仓库、统计口径 |
| 8 个正文章节 | `overview/rhythm/people/reply/expression/reading/extras/share` 逐章：`scrollWidth=390`、无溢出、`#app` 文本无 `NaN`/`undefined` |
| 6 套主题 | `warm-editorial/swiss-mono/linear-bento/precision-data/song-block/tanaka` 逐一切换：封面数字仍为 162 / 12 个活跃日（各主题封面文案略异），`scrollWidth=390`、无溢出、无 `NaN`/`undefined` |
| 海报 | 打开后 `poster.open=true`、比例 9:16、Canvas `1080×1920`、页面预览 `320×569`；报告「显示姓名」时海报「隐藏姓名」未勾选（跟随报告）；在海报内取消勾选不改页面隐私（页面仍「显示姓名」） |
| 截图目检 | 封面、说明弹层、聊天搭档、分享章、海报弹层均无截断/横向溢出；页脚回仓库链接在分享章可见并换行居中 |

- **截图/原始数据**（仓库外工作区，未入库）：`_tools/tmp/wf27-public/mobile/`（工作区根，仓库外）（`mobile-cover-390.png`、`mobile-info-390.png`、`mobile-people-390.png`、`mobile-share-390.png`、`mobile-poster-390.png`、`poster-canvas.png`、`cdp-report.json`）。
- **未验证 / 局限**：不是真机；未测试 iOS Safari、Android Chrome/WebView、微信内置浏览器、真实触控/滚动惯性/字体差异；未做 320px 等更窄宽度与平板/宽屏；headless Chromium 的 Canvas 与真实手机 GPU 渲染可能有差异；「减少动态效果」未在本轮实测（既有测试只查 CSS 媒体查询存在）。

## 4. 回仓库路径

| 位置 | 内容 |
| --- | --- |
| 样例页脚（始终显示） | `weflow-cli 仓库` → `https://github.com/zhuobichen/weflow-cli`；`统计口径` → `https://github.com/zhuobichen/weflow-cli/blob/master/docs/ANNUAL_REPORT.md` |
| 样例「说明」弹层（仅 demo） | 数据源 `scripts/data/annual_report_sample.json`；`ANNUAL_REPORT.md` 入口；回仓库 `github.com/zhuobichen/weflow-cli` |
| `docs/ANNUAL_REPORT.md` | 「合成样例」段写明 2026 年度、非真实统计、仓库内 LF 与 Windows CRLF 差异、免安装复现命令（`--stats-json scripts/data/annual_report_sample.json`）与回仓库入口 |
| `README.md` | 仅在「不接微信，先看效果」加 1 个链接：`合成读取回读实验 · 4/2/0 条` → `./docs/showcase/export-readback-experiment.md`（其余 README 未动） |
| 公开文章 | [export-readback-experiment.md](../showcase/export-readback-experiment.md) 的「回仓库与下一步」列出 README、样例、ANNUAL_REPORT、DOWNSTREAM/UPGRADING 与本验收记录 |

- README 行数仍 298（上限 350）；`scripts/check_readme_commands.py` 0 处不符；`readme-counts.test.ts` 5/5；README 未改工具/功能计数。按本轮负责人约束未同步 `README.en.md`（仅新增中文文章链接，非功能描述；后续如需中英对齐由负责人决定）。
- `.gitignore` 的 `*.md` 默认忽略 `docs/showcase/*.md`（`docs/ops/**/*.md` 已放行）；已加 `!docs/showcase/**/*.md` 使新公开文章可被 `git add`（`git check-ignore` 不再命中；不改则读者拿不到文章）。

## 5. 海报检查（Agent 目检）

- **生成方式**：真实 Edge 159 打开样例 → 点击「分享海报」→ 从 `#posterCanvas` 调 `toDataURL('image/png')` 导出（9:16，1080×1920，781,479 B），保存到仓库外 `_tools/tmp/wf27-public/mobile/poster-canvas.png`（副本：`_tools/wf27-29-assets/poster-canvas-1080x1920.png`），用 `read_image` 实际查看。
- **目检发现（9:16 海报）**：
  - 顶部「weflow-cli / 年度报告 · 模拟数据」、底部「2026 / 模拟数据」清晰可见；**隐私标签存在且不遮挡内容**。
  - 主体：见字如面封面、`2026`、`162 条消息`、`发出 62 / 收到 100 / 活跃天数 12`、最常聊的会话 `联系人A 52 条 / 联系人B 38 条 / 联系人C 27 条`（占位名）；文字与插画无重叠、无截断、无溢出；中文字体由本机 Edge 渲染清晰。
  - 页面弹层预览（390px）：海报 `320×569` 完整落在弹层内；比例下拉、隐藏姓名勾选、保存 PNG 按钮、关闭按钮均可见；未遮挡关键信息。
  - 隐私行为：打开时海报「隐藏姓名」跟随报告当前状态；海报内取消勾选不改页面隐私（实测 `pagePrivacy` 仍为「显示姓名」）。
- **未验证 / 边界**：未在真实手机/平板生成和查看海报；未目检 3:4 比例的真实 Canvas 输出（jsdom 只验证比例/尺寸与绘制文本）；未做打印/存 PDF 的真实浏览器分页目检；**人类负责人最终目检/签字未做**（本文件只记录 Agent 用 `read_image` 的目检）。

## 6. 改动清单

| 文件 | 改动 |
| --- | --- |
| `scripts/data/annual_report_rich.html` | 演示态 title/页脚/「说明」合成数据说明；页脚「weflow-cli 仓库」「统计口径」具名外链；正式版口径不变（`demo !== true`） |
| `docs/showcase/annual-report-sample.html` | 用当前正式版 CLI + `scripts/data/annual_report_sample.json` 重新生成；归一化 LF；嵌入统计 JSON 与改前逐字段相同 |
| `test/annual-report-rich.test.ts` | 新增 `WF27-27` 测试（样例年份/说明/回仓库/正式版不冒充合成） |
| `test/annual_report_test.py` | `test_showcase_sample_is_synthetic_and_matches_fixture` 增补年份与合成说明/回仓库断言 |
| `docs/ANNUAL_REPORT.md` | 更新素材规则与合成样例说明（2026、非真实统计、复现命令、验收记录链接） |
| `README.md` | 仅在「不接微信，先看效果」加 1 个到公开文章的链接 |
| `.gitignore` | 加 `!docs/showcase/**/*.md`，让公开文章可入库 |
| `docs/showcase/export-readback-experiment.md` | 新增公开文章（WF27-25），本文件回仓库路径引用 |
| `docs/ops/2027-27-annual-report-material-review.md` | 本记录 |

未改：`scripts/data/annual_report_sample.json`、`scripts/annual_report.py`、tracker / `PROJECT_STATE` / `DECISIONS`、用户 WIP、与年报无关代码。

## 7. 验证汇总

- `python test/annual_report_test.py`：**34/34 OK**（含新增断言）。
- `node --import tsx --test test/annual-report-rich.test.ts`：**14/14 pass**（含新增 WF27-27 项）。
- 文档/下游守卫：`doc-links` 1/1、`readme-counts` 5/5、`docs-guards` 6/6、`downstream-offline-samples` 6/6、`downstream-contract` 9/9、`export-readback-drill` 1/1；`python test/export_readback_test.py` 12/12 OK。
- 未跑完：`test/mcp-annual-report.test.ts` 在本机会话中超时未取到结果（本轮未改 MCP/统计逻辑，仅改模板文案/样例；该测试在 WF27-26 记录中为 1/1 通过）；Node 全量未跑（按负责人要求只跑定向测试）。
- `python -B scripts/check_readme_commands.py`：文档命令 439 条 + `py scripts/…` 15 条 + capabilities 48 种写法，**0 处不符**。
- `git diff --check` 通过；`git check-ignore` 确认新文章不再被忽略；未 `git add`/`commit`/`push`。

## 8. 未验证 / 边界 / 建议

- **真机**：真实手机（iOS/Android）、微信内置浏览器、触控与真实字体未验证；390px 无头 Chromium 结果不等于真机通过。
- **人类检查**：海报「人工检查」由 Agent `read_image` 目检完成，**没有人类负责人签字**；3:4 海报、真实设备海报与打印/PDF 未目检。
- **发布一致性**：样例/模板/测试改动**尚未提交、未发版**；npm/GitHub 已发布 `1.40.2`（`ac90220`）不含本轮新增的合成说明与回仓库链接。若对外使用样例或视频，须先提交/发版，或明确标注对应本地 `HEAD 6840b07 + 本轮改动`；不能宣称已发布版已含新说明。
- **建议**：本地素材验收完成，tracker 建议 🟡（待负责人真机/人类目检与提交发布决定）。
