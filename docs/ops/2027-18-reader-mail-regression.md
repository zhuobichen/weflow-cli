# 2027-07 WF27-18 本地阅读器与邮件回归

> 执行日：2026-12-31（提前执行 7 月维护项）。任务：**本地阅读器与邮件回归**；验收面：**三种宽度、已读、回退、关图、减少动画、原文入口**；判据：**已读识别不依赖颜色，图片失败仍能读完**；7 月计划口径：**公众号日报阅读与邮件在手机、窄屏桌面和宽屏复核；关图、加载失败与减少动态效果时正文可用**。对应决策 [D-294](../DECISIONS.md#d-294)；进度见 [2027-plan-progress.md](./2027-plan-progress.md)。
>
> 范围：合成日报（假标题/来源/链接/图片地址，无真实微信数据）、`scripts/daily/generate_html.py` 生成的列表页与 `article.html`、`scripts/daily_mail.py` 生成的纯文本 + HTML 邮件；不联网、不调用付费模型、不发真实邮件。**真实浏览器三宽度截图、真实邮件客户端渲染与 5 人试用**属于负责人任务 WF27-19（见 §7）。

## 0. 结论

| 验收面 | 维护侧自动化回归 | 结论 |
| --- | --- | --- |
| 三种宽度 | 生成 HTML/CSS 断点与布局规则断言（`test/daily_reader_mail_regression_test.py`） | ✅ 手机 ≤640 / 窄屏桌面 ≤820（文章页 ≤700/≤768） / 宽屏 ≥1190（文章页 ≥1250 三栏）规则齐全；正文行长与容器有上限；窄屏边距收窄、顶栏换行 |
| 已读不依赖颜色 | 文字「未读/已读」+ CSS 伪元素圆点/对勾 + 卡片轮廓 + `aria-pressed` + localStorage 持久化 | ✅ 文本、图形、轮廓三重差异；动画关闭后仍清楚；首次打开可按「全部/未读/已读」筛选 |
| 回退 | 文章页「← 返回日报」（含加载失败兜底）；sessionStorage 保存筛选/专题/滚动；localStorage 保存已读；`pageshow` bfcache 恢复；点击标题/阅读全文两条路径先 `markRead` | ✅ 筛选、滚动、专题与已读标识保留；打开后已读的条目在「未读」筛选下不再出现（筛选语义，见 §3） |
| 关图 / 加载失败 | 文章配图 `error` 逐候选源回退→文字占位「配图暂不可用」；列表小图失败移除（本轮修复）；邮件无任何 `<img>`/远程资源 | ✅ 标题、正文、来源、原文入口不依赖图片；正文始终是文本节点 |
| 减少动画 | 两页均有 `prefers-reduced-motion:reduce` 全局兜底；关键帧/过渡只在 `no-preference` 下；目录跳转在 reduce 下用 `instant` | ✅ 动画禁用后已读状态仍由文字+对勾+轮廓表达 |
| 原文入口 | 文章页来源/时间/「阅读原文 ↗」（`target=_blank` + `noopener noreferrer`）；邮件标题链接 + 纯文本 URL + 本地阅读器兜底命令 | ✅ 从文章头 blockquote 识别「来源/时间/原文」；无原文链接时不产出空链接 |
| 邮件关图可读 | 标题、来源、摘要、原文 URL 在 HTML 与纯文本都出现；无 `<img>/<svg>/<script>/<iframe>/<link>/<form>/<object>/<embed>`、无 `url(`/背景图/1×1 像素/追踪像素 | ✅ 纯表格+文字+普通链接；不自动拉远程图片、无跟踪像素 |

本轮代码改动仅一处：列表卡片封面 `<img class="card-cover">` 增加失败兜底（错误或 `naturalWidth===0` 时移除小图），避免关图/缩略图损坏时留下破图；其余为回归测试与文档。

## 1. 三种宽度

| 断点 | 列表页（`generate_html`） | 文章页（`generate_article_viewer`） |
| --- | --- | --- |
| 默认 | 容器 `width:min(992px,92%)`；卡片两列以下单列；小图 122×86 | 容器 `max-width: 844px` / `#app` `max-width:880px`；`padding:12px 36px 76px`；正文与页头单列 |
| 手机 ≤640（列表）/ ≤700、≤768（文章） | 容器 `calc(100% - 32px)`；标题区 `.edition{width:100%}`；小图缩至 82×74，≤365 时 64×64；筛选按钮等宽、卡片按钮最小 42px 高；标题字号 20px | 正文 `font-size:18px;line-height:1.88`；`@media(max-width:700px)` 收紧文章头与首段间距；顶栏 `flex-wrap:wrap`；笔记侧栏 `max-width:100vw` |
| 窄屏桌面 ≤820 | 标题区 `.edition{width:53%}`、内边距收紧；顶栏搜索框单行 | 沿用默认单列 + ≤768 规则，正文行宽随容器收缩 |
| 宽屏 ≥1190（列表）/ ≥1250（文章） | 容器 `width:min(1416px,91%)`；`.cards-grid` 双列；卡片横向布局（文字 + 122px 小图右置）；标题 22px | `#app max-width:1592px`；`.edition` 三栏 `minmax(176px,1fr) minmax(0,min(55vw,820px)) minmax(176px,1fr)`：左侧目录/进度、中间正文（行长上限 820px）、右侧「文章信息」（来源/时间/原文/标签）；两侧栏 `sticky` 且可滚动；笔记侧栏打开时退出三栏避免挤压 |

测试断言：`test_three_widths_responsive_layout` 逐条钉住上述规则与 `name="viewport"`。**边界**：本轮为生成 HTML/CSS 的静态回归，未在真实浏览器做 390/820/1440px 截图或布局引擎测量；真实三宽度复核列在负责人 WF27-19。

## 2. 已读识别不依赖颜色

- 初始卡片 `<span class="read-badge">未读</span>`；`applyState()` 在已读时同步：
  - 文字：`.read-badge` →「已读」；`.toggle-label` →「标为未读」/「标为已读」；`.read-label` →「再次阅读」/「阅读全文」；
  - 属性/类：`card.dataset.read=String(read)`、`card.classList.toggle('read',read)`；
  - 图形：`.read-badge::before` 未读为 7px 圆点（`border-radius:50%;background:currentColor`），已读改为 9×5 对勾（`border-left` + `border-bottom` 旋转 -45°，无背景）；已读卡片同时切换底色/无阴影/边框（`.card.read`），不只靠颜色。
- 筛选按钮「全部 / 未读 / 已读」带 `aria-pressed`，数量实时更新；`#unread-count`/`#issue-read`/`#issue-progress` 同步。
- 持久化：`localStorage['weflow_read_<date>']`；`storage` 事件跨标签页同步；`pageshow`（bfcache）重新 `applyState()`；已读写入失败/离线时显示「已保存在本浏览器，暂未同步到本地服务。」提示与重试；操作有撤销 toast（「已标为已读 / 已恢复为未读」）。
- 测试断言：`test_read_state_has_text_and_shape_not_color_only` 覆盖文字更新、伪元素形状、卡片轮廓、存储键与恢复入口。

## 3. 回退：筛选、滚动位置与已读标识保留

- 点击卡片标题或「阅读全文」→ 先 `markRead(...)` 写 localStorage 并 `applyState()`，同时点击处理器把当前 `window.scrollY` 写入 `sessionStorage['weflow_scroll_<date>']`，再跳转 `article.html?file=<rel>&date=<date>`（`applyViewMode()` 重写链接）。
- 文章页顶栏 `← 返回日报` 指向 `./index.html`；加载失败/缺少 `file` 的兜底框同样带返回链接。
- 列表页回到前台时：
  - 筛选：`let mode = ({'1':'unread','2':'read'})[sessionStorage.getItem('weflow_unread_<date>')] || 'all'`；切换筛选写入对应值；
  - 专题：`sessionStorage['weflow_tab_<date>']` + URL hash；
  - 滚动：`restoreScroll()` 在初始化与 `pageshow(e.persisted)` 时读回 `weflow_scroll_<date>`；滚动时节流保存；
  - 已读：`applyState()` 在初始化与 `pageshow` 时按 localStorage 重新应用。
- 说明：在「未读」筛选下打开一篇文章后它会变成已读，返回时因筛选仍为「未读」而不再列出——这是筛选语义与已读状态的共同结果（不是状态丢失）；切到「全部/已读」即可看到它仍为已读。
- 测试断言：`test_back_navigation_keeps_filter_scroll_and_read_state`。

## 4. 关图 / 加载失败仍能读完

- **文章页**：正文由 Markdown 渲染成 `.article-body` 文本节点；`prepareImages(fragment)` 对 `qpic.cn` 图片按「本地缓存文件 → `/proxy?url=`（仅 localhost）→ 本地推导路径 → 原 URL」逐个尝试，全部失败时监听 `error` 并用 `<span class="image-missing">配图暂不可用 · alt</span>` 替换 `<img>`；图片 `loading='lazy'`、`decoding='async'`，不在解析模板时先请求远程；非 qpic 图片保持原样（浏览器禁用图片时不影响正文文字）。标题/来源/时间/原文由 `composeArticle` 在正文之外独立生成。
- **列表页**：卡片小图只接受本地内嵌 `data:image/jpeg;base64,`（本轮回归确认；不引入远程图）；**本轮修复**：`init` 里给小图加 `error` 监听与 `complete && naturalWidth===0` 检查，失败/关图时移除小图（`dropBrokenCover`），标题、来源、摘要、已读徽章与筛选照常。同时 `.card-preview`/来源/标签都是文本。
- **邮件**：`daily_mail.render` 只输出表格布局 + 文字 + 普通 `<a>` 链接，没有任何 `<img>`/背景图/远程样式，图片被禁用时标题、来源、摘要、原文入口完整。
- 测试断言：`test_images_off_or_broken_still_readable_and_source_entry`、`test_mail_has_no_remote_images_or_tracking_pixels`。

## 5. 减少动画

- 列表与文章两页均含 `@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}`。
- 具体动效只在 `@media(prefers-reduced-motion:no-preference)` 内定义：列表的已读确认 `confirmRead` 与卡片入场 `unfoldCard`、hover 位移/缩放；文章页页头/弹窗 `inkHeader`、侧栏过渡与按钮过渡。
- 文章目录/进度点击用 `matchMedia('(prefers-reduced-motion:reduce)')` 判定，reduce 时 `scrollIntoView/scrollTo` 用 `instant`。
- 已读状态在关闭动画后仍由「文字 + 圆点/对勾 + 卡片轮廓」表达（见 §2）。
- 测试断言：`test_reduced_motion_disables_animation_but_state_remains`。

## 6. 原文入口与来源核对

- **文章页**：`composeArticle` 识别 biz_daily 写出的文首 blockquote：
  `来源：X` / `时间：YYYY-MM-DD HH:MM` / 可选 `原文：[阅读原文](https://…)`；在右侧「文章信息」渲染 `.publisher`（来源）、`.pub-time`（时间）与 `.open-source`「阅读原文 ↗」链接（`target="_blank"`、`rel="noopener noreferrer"`），并在顶栏显示 `.article-source`；无原文链接时不造空链接。
- **列表页**：每张卡片显示标题、来源 `.source`、摘要预览、相关度/标签；文章链接统一指向 `article.html?file=…&date=…`。
- **邮件**：有 URL 的文章标题本身是 `<a href="原 URL">`，紧邻来源/时间元信息；纯文本版同时给出标题、来源、摘要与独立一行的 URL；无 URL 时不产出 `href=""`；纯文本末尾给出 `weflow-cli daily-server --date <date> --open` 本地完整版入口。
- 测试断言：`test_images_off_or_broken_still_readable_and_source_entry`、`MailRegressionTests.test_mail_readable_with_images_disabled_title_source_summary_and_link`。

## 7. 邮件回归（纯文本 + HTML）

- `mail.render` 的完整条目（`AI`/`学术`/`文学` 等摘要主题）在 HTML 与纯文本都含：标题、来源、时间、清洗后的摘要（`clean_summary`）、原文链接（HTML 标题链接 + 纯文本 URL）；没有 URL 的条目仍显示标题/来源/时间。
- 纯文本保留每篇 URL 与「在已生成日报的电脑上打开完整版 / `weflow-cli daily-server --date … --open`」兜底；HTML 无 `<img>/<svg>/<script>/<iframe>/<link>/<form>/<object>/<embed>`、无 `background-image`/`url(`、无 `width="1"`/`height="1"`/追踪像素，正文容器 `max-width:660px`（移动端可读）。
- 已有测试 `daily_mail_test.py`（增量去重、发信成功后才写 `.mail-sent.json`、失败不标记、渲染分区/长信/聚类）与 `daily_mail_idempotent_test.py`（已发标记/force）继续通过；本轮补的是「关图可读性 + 无图片/无追踪像素 + 原文入口」断言。
- **边界**：未在真实邮件客户端（Gmail/Outlook/QQ 邮箱）逐一手动渲染；只对生成的内联 HTML/纯文本做回归（负责人 WF27-19 可在试用中人工核对）。

## 8. 本轮改动、验证与边界

- **改动**：`scripts/daily/generate_html.py` 列表卡片小图失败兜底（`dropBrokenCover`）；新增 `test/daily_reader_mail_regression_test.py`（7 项测试 / 2 subtests，纯合成数据）。
- **验证**：新回归 7 项 / 2 subtests 通过；与既有 `daily_reader_test`、`daily_reader_state_test`、`daily_reader_security_test`、`daily_reader_cover_test`、`daily_read_edition_test`、`daily_mail_test`、`daily_mail_idempotent_test`、`daily_images_cleanup_test` 合跑 **76 passed / 4 subtests**；文档/发布守卫 **38/38**；`check_readme_commands` 0 处不符；全量 Python **2200 passed / 4 skipped（129 subtests，157s）**；全量 Node **1899 项：1887 pass / 1 fail（既有 `daemon-ipc` Windows 临时目录 EPERM，用户 WIP 未动）/ 11 skipped**；`npm run build` 通过（本轮未改 TS）。
- **未被自动化覆盖（负责人/后续）**：真实浏览器在 390/820/1440px 的像素级排版、`prefers-reduced-motion` 仿真、真实手机/平板/窄屏桌面；5 名志愿者逐项试用与回访（WF27-19 负责人）；真实邮件客户端关图渲染；真实日报数据下的内容质量（本轮只用合成数据）。这些缺口按计划保留为待人工验证，不写成已验证。
