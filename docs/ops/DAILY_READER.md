# 公众号日报与阅读器

> 由根目录 [OPERATIONS.md](../../OPERATIONS.md) 按场景分卷；本卷内容自原手册迁出（命令保持原样）。遇到问题先跑 `weflow-cli check --report`；总导航见 [OPERATIONS.md](../../OPERATIONS.md)。

## 5. 公众号日报与阅读器

### 当天的 `images/` 默认会被删掉

日报跑完会把 `output/biz-daily/<日期>/images/` 删掉——它每天 0.6–1.3G，而日报主页与
所有 md 都**不引用**它（正文图片是远程 URL），只有单篇阅读视图 `article.html` 用得上。
想过几天还能在本地翻图，就关掉这个清理：

```powershell
weflow-cli daily --keep-images            # 只这一次
weflow-cli config set dailyKeepImages true  # 以后都保留
```

删的时候会打印「清理了 N 个文件，释放 X MB」。

### 刚登录完，先别急着跑日报

客户端**刚登录时会回填当天历史**，而回填不是瞬间完成的：先有会话，再有关注号的消息落盘。
在这两分钟里跑 `daily`，读到的就是「回填到一半」的库——产出可能是半天、四成的量，
而且**不会报错**：数量看着合理，邮件照常发出，README 照常生成，看不出少了什么。

顺序固定为：

1. 登录（扫码 / 手机确认）
2. 等回填落盘。判据是 `db_storage/message/` 下 `message_*.db` 的 mtime **停止变化**，
   而不是等固定秒数；保守再等一两分钟，或先跑一次 `weflow-cli sessions` 看会话数是否正常
3. 再跑 `daily`

跑完顺手对一眼量：当天日报的文章数如果明显低于历史同期（比如不到七成），
先别当成「今天冷清」，按上面查一遍是不是抢在回填之前读了库。

### 换 AI 供应商（摘要、标签、简报）

摘要那条线可以指向任意 OpenAI 兼容端点；**判断层（主题/相关度）始终走 Jev，不受影响**。

```powershell
weflow-cli config set aiBaseUrl "https://dashscope.aliyuncs.com/compatible-mode/v1"
weflow-cli config set aiModel   "qwen-flash"
weflow-cli config set aiApiKey  "<那家的 key>"
```

`aiApiKey` 只在配了 `aiBaseUrl` 时才生效，所以原来的 `deepseekApiKey` 会**原样保留**，
回退时把前两项清空即可（见 D-153）。

换完**先小样本验一次再发全天**，因为这类配错的表现是「静默降级」而不是报错：
主题全落到默认那一档、摘要是正文截断、邮件照发。判据是看 md 的 frontmatter 有没有
`relevanceScore` / `topicConfidence`——**有才是 Jev 真的判过**。

### 降级熔断（摘要失败太多就不发）

Phase 2 结束后会统计「本该拿到模型结果却没拿到」的比例，超过阈值就中止、不发邮件：

```powershell
weflow-cli config set dailyMaxFailureRate 0.2   # 默认；超过 20% 降级就中止
weflow-cli config set dailyMaxFailureRate 1     # 关掉熔断（全失败也不拦）
weflow-cli config set dailyMaxFailureRate 0     # 一篇失败就中止
```

中止时退出码是 2，日志里会打印降级比例与首个错误（见 D-154）。


补跑是安全的：`.run_state.json` 按 URL 指纹跳过已处理（不重复花 AI 的钱），
`.articles.json` 是合并写、不覆盖，README 与 `index.html` 从磁盘上的 md 重建——
所以补跑只会追加缺的那部分，不会把上一轮已有的条目挤掉（见 D-151）。

生成今天的日报：

```powershell
weflow-cli daily
```

报告末尾会附一段「我拿不准的」：收录分卡在阈值上的条目（分收了与没收两组）、以及主题
置信度偏低、可能被分错栏的条目。这一段在本地算出来，**不额外调用模型**。如果这一天的文章
生成于概率字段引入之前，它会直接说明"这份报告无法告诉你它哪里不确定"——那一段缺席
不等于"哪里都很确定"。

关闭本次运行的全部 AI：

```powershell
weflow-cli daily --no-ai
```

无日期运行会先补齐昨天的不完整产物；指定日期只处理该日期：

```powershell
weflow-cli daily --date YYYY-MM-DD --no-ai
```

只处理指定来源：

```powershell
weflow-cli daily --source "公众号A" --source "公众号B"
weflow-cli daily --source "公众号A,公众号B"
```

仅预览来源文章，不写日报、不调用 AI：

```powershell
weflow-cli daily --dry-run
```

持久化来源和 AI 设置：

```powershell
weflow-cli config set dailySources "公众号A,公众号B"
weflow-cli config set dailyAiEnabled false
weflow-cli config set dailyAiEnabled true
weflow-cli config show
```

来源类别配置使用 JSON；值可以是公众号名称或稳定来源 ID：

```powershell
weflow-cli config set dailySourceCategories '{"公众号A":"新闻","公众号B":"政治"}'
```

**配了类别的来源会失去标签，这是设计。** 一旦某个来源有了类别，日报对它只发
"生成摘要"的提示词，并明确不要模型输出主题/标签/相关度/概念——主题用你配的那个，
标签直接取 `[类别]`。所以标签只有**没配类别**的来源才会有真内容。实测：11 天
1584 篇里 1396 篇的标签恰好等于主题、182 篇为空、只有 6 篇是真标签，而那 6 篇正是
唯一没配类别的语料。

代价要自己权衡：想让某个来源有真标签，就得把它的类别留空，代价是它的主题改由
模型判断而不是你说了算。类别值必须是 `AI/学术/新闻/文学/投资/政治` 之一——写错
一个词，那篇文章会被兜底类接住，运行时也会打一行 WARN 告诉你有多少篇落了兜底。

### 文章分类用谁判断

主题与相关度默认由 TypeSafe 的 Jev 决策模型判断（`choice` 选主题、`score` 打相关度，
返回概率而不是一段要解析的文字）。配了 key 就用，没配就沿用原来的 LLM 解析路径：

```powershell
weflow-cli config set typesafeApiKey "..."   # 机器绑定加密保存，和 deepseekApiKey 一样
weflow-cli config set typesafeApiKey ""      # 清空即回到 LLM 解析路径
```

### 不想看某一类：排除主题

```powershell
weflow-cli config set dailyExcludeTopics "新闻,投资,学术"   # 留空即不排除
weflow-cli config set dailyExcludeTopics ""
```

**这是展示层开关，不是抓取层的**：正文照常抓取、照常归档，只是不出现在日报报告和
日报页里。所以改主意不用重抓——改配置重新生成一遍就行。

为什么不做成"拉之前就判类型、不想要的不拉"：实测过，拉之前只有来源+标题+平台摘要，
按它判类型和你配的来源类别一致率只有 60%（217 篇里 48 篇误伤），而且**排除不可逆**——
没抓就没归档，而公众号页隔几周再看已不是同一篇。宁可多看一眼，不可丢掉一篇。

几条边界，写下来免得踩：

- 写错主题名会被忽略，但会**打一行 WARN**（静默忽略会让人以为过滤生效了）；
- **焦点主题（AI）不能排除**：排掉它不会得到空报告，而会得到一份会走错方向的报告——
  没有文章时它报的是"未找到文章，请先运行 biz_daily.py"。同样 WARN 后忽略；
- 排除和 `--include-all`、收录分是**正交**的：任何参数组合都不会把排掉的类带回来；
  报告末尾"我拿不准的"那三份清单也一起过滤，不会一边说不要新闻、一边在下面列新闻。

单个脚本上想临时看一次（不动配置）：

```powershell
python scripts/generate_ai_report.py --date 2026-09-05 --exclude-topics "新闻,投资"
python scripts/generate_html.py --date 2026-09-05 --exclude-topics "新闻,投资"
```

### 来源级先验：哪个号一贯发哪一类

日报跑完会在本地累加一张表（**仓库外**，`~/.weflow-cli/source_topics.json`）：每个公众号
被判断过多少篇、各属于哪一类。跑完会打两行，其中一行点名"已经稳到能判、且正好是你不
想看的那些类"的来源：

```
来源先验: 今天记了 187 篇，表里共 42 个来源（~/.weflow-cli/source_topics.json）
来源先验: 这些来源已经稳到能判，且正落在你配的排除主题里（只报数，不跳过）:
    某某号 → 新闻（24 篇里 23 篇 = 96%）
```

**它只报数，不跳过任何东西**：跳过是不可逆的，而这张表还在长。等某个来源攒够样本
（默认 8 篇、单一类占比 ≥80%）再由你决定要不要拿它做拉取前的筛选。计数只增不减——
它是你事后判断"这号稳不稳"的唯一依据。

- 相关度会写进 frontmatter 的 `relevance`（仍是「高/中/低」三个字），并额外写入
  `relevanceScore`（原始分值）与 `topicConfidence`（主题的置信度）。那三档的切点是
  暂定的，原始分留着，将来重新校准时不用重跑历史日报。
  **前提**：这三个分只在判断层（Jev）判过的文章上才有（它们来自 `decision`）。判断层不可用、整轮走 LLM 回退路径时，日报里就没有它们 —— 2026-10-10 实测：回填日的 383 篇里 0 篇带 `relevanceScore`，而 `biz_daily.py` 的 `_article_entry` 本身是会写这几个键的。
- 同一批问题里还问了一个**「该不该收进今天的日报」**（`includeScore`，0~1）。
  日报的收录门用它，而不是拿相关度顶替——相关度答的是"对读者的实用价值"，
  答不了"今天该不该收它"。切点默认 `0.5`，同样暂定；`generate_ai_report.py`
  里那个 `INCLUDE_THRESHOLD` 改起来不用重跑历史数据。想一次收全部：
  `python scripts/generate_ai_report.py --date <日期> --include-all`。
- `includeScore` 出现之前写下的老文章没有这个字段，会退回旧的
  「相关度 = 高才收」规则，所以**重新生成旧日期的报告不会突然换一批文章**。
- 单篇分类失败（网络、鉴权、超时）只影响那一篇，会打印一行 WARN 并退回 LLM 解析路径，
  不会让整天的日报中断。
- 分类要把文章标题与正文发往 `api.typesafe.ai`——和生成摘要发给 DeepSeek 是同一类动作，
  想完全不出网就用 `weflow-cli daily --no-ai`。
- 排查用 `python scripts/biz_daily.py --date <日期> --classifier llm`（强制老路径）对比。
- 如果日志里出现 `HTTP 451 … not available in your region`：那是**判断层按地区不可用**（服务端策略，不是配置错）。
  日报不会因此坏掉——每篇都会退回老的 LLM 解析路径，只是白试一次；想让这一天的日报**连试都不试**，
  加 `--classifier llm` 就行。同一条失败在日志里已经折叠成一次（`另有 N 篇因…被折叠`），不会刷屏。
- 只要判断、不要生成（连 DeepSeek key 都不需要）：`weflow-cli daily --no-summary`。摘要/标签/简报一律不生成，md 里不会有 `## AI 摘要` 段；主题与相关度仍由 Jev 判断。流水线里下游步骤（行动建议/概念编译/AI 报告）仍会用 LLM，要全关再加 `--skip-classify --skip-wiki --skip-ai-report`。

启动指定日期阅读器：

```powershell
weflow-cli daily-server --date YYYY-MM-DD --open
```

默认地址为 `http://127.0.0.1:8765/`。阅读器是本地服务，已生成的日报可离线阅读；文章正文、封面或图片的抓取可能需要联网。

查看来源阅读频率：

```powershell
weflow-cli daily-stats --days 30 --limit 30
```

### 让它每天自己跑（日报不会自己发生）

**没有任何地方给日报排期，它就不会跑**——这是"日报怎么好几天没更新"最常见的答案。
先确认流水线本身是好的（只读、不写盘、不调 AI）：

```powershell
weflow-cli daily --dry-run --json     # 看它读到多少篇、准备处理哪一天
```

正常会打印当天扫到的文章数与一个 `{"success":true,"dryRun":true,...}`。读到几百篇就说明
读取没问题，缺的只是一个触发。交给计划任务 —— **用仓库里的安装脚本注册，别手抄命令**：

```text
双击 scripts\install_tasks.cmd          ← 最省事：它自己申请管理员权限，装完窗口留着给你看结果
```

或者在你自己的管理员 PowerShell 里：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <仓库>\scripts\install_tasks.ps1
```

它注册两个定时任务和一个登录补跑任务（重复运行只会覆盖成同样的定义）：

| 任务 | 时间 | 跑什么 | 为什么是这个点 |
| --- | --- | --- | --- |
| `weflow-cli Daily Noon` | **13:00** | **今天已到达的部分**（午间） | 当天先看一眼重点；不完整是有意的 |
| `weflow-cli Daily` | **23:30** | **今天截至夜间的内容** | 当天收尾；23:30 后到达的文章由登录补跑收进前一天 |
| `weflow-cli Daily Catchup` | 每次登录 | **昨天** | 补上 23:30 后的新文章，并恢复电脑休眠期间错过的夜间任务 |

> **为什么这步得由你点一下**：计划任务的**写入**在受限 shell / agent 沙箱里是整族被拒的。
> 2026-10-19 用管理员 token 实测三条路全红、而读取一直正常：
>
> | 路径 | 结果 |
> | --- | --- |
> | `schtasks /create` | `Access is denied` |
> | COM `Schedule.Service` → `RegisterTaskDefinition` | `0x80070005` |
> | `New-ScheduledTaskAction` / `-SettingsSet`（连**内存里构造对象**都） | `拒绝访问` |
>
> 所以"看得见却建不了"不是错觉，也**不是靠'以管理员运行'能解决的**——换一个不被沙箱监管的
> 终端（双击上面那个 `.cmd` 就会用你自己的桌面会话申请提权）才行。

午间与夜间跑的是**同一天目录**，靠 `.run_state.json` 增量：13:00 处理过的文章，23:30 不再重抓、不重复调 AI，
只补下午到达的那些；README 与 `index.html` 每次都从磁盘上的全部 md 重建。登录补跑再检查昨天，补齐 23:30 后或休眠期间到达的文章。

`.articles.json` 也必须是**合并写**（2026-10-19 修）：它按 url 去重后并进旧文件。以前是覆盖写，
午报后再跑日终会把上午那批的标题/摘要/主题从结构化数据里抹掉 —— 页面是全天、数据只有半天，
下游（AI 报告、统计）静默少一半。

动作只有一句"跑那个脚本"，具体的事在仓库里的 `scripts/daily_task.ps1`（纯 ASCII、路径全部相对自身）。
第一个位置参数是模式：`noon` 和 `night` 处理今天，`catchup` 处理昨天；缺省保持为昨天补跑，旧参数 `day` 仍可用。

> **动作是 `wscript.exe //B //Nologo run_hidden.vbs [noon|night|catchup]`，不是直接跑 PowerShell。**
> `powershell.exe` 是**控制台程序**：计划任务一触发，Windows 会先给它建控制台窗口，之后 PowerShell
> 才轮到隐藏自己 —— 结果就是每次运行都闪出一个黑框，全屏游戏时更明显（2026-10-22 实测：00:05 那次
> 弹窗被人顺手关掉，进程以 `0xC000013A`（Ctrl+C 类中断）退出，那天就没有日报也没有邮件）。
> `wscript.exe` 是没有控制台的 GUI 进程，`run_hidden.vbs` 内部再用 `WshShell.Run(cmd, 0, True)`
> 隐藏子进程并等待它结束 —— 全程零窗口，而 `True` 让任务的"上次运行结果"仍然是真实退出码。

它做六件事，每件都有理由：

1. **跑目标天**：夜报 `pipeline.py --date <今天> --prefetch-bodies`；午报同样按今天处理；登录补跑用 `pipeline.py --yesterday --prefetch-bodies`。
2. **把输出落盘**：`logs/daily-<日期>[-noon|-night].log` 与对应 `.err.log`（`logs/` 已 gitignore）。
   输出丢掉的计划任务只会回答"失败了"，答不了"昨天为什么短"。
   **同一天重跑不会覆盖上一次**：开跑前，已存在的当天日志会先被挪成
   `daily-<日期>.run<N>.log`（`N` 取第一个空位，`.err.log` 同样处理）——
   `Start-Process` 的重定向是**覆盖**，而重跑前最想留的恰恰是刚失败那次的日志。
3. **设 `PYTHONIOENCODING`/`PYTHONUTF8`**：这不是洁癖 —— 把 stdout 重定向到**文件**会改变 python 的
   stdout 编码（不再是控制台、而是本地代码页）。标题里出现该代码页放不下的字符时，`print` 会在
   **这一天已经写完之后**抛 `UnicodeEncodeError`，看着像失败而产物其实是好的。
4. **幂等守卫**：午报、夜报和登录补跑分别使用 `.noon_done`、`.night_done`、`.catchup_done` 标记；
   每个目标日期各跑一次。登录补跑单独处理昨天，避免 23:30 定时运行跨午夜后把日期写错。
   **夜报在 20:00 前被启动时按补跑处理**：`StartWhenAvailable` 会在机器醒来时补启错过的 23:30 任务，
   若那是次日早晨而仍按"今天"跑，会写下一个几乎空白的 `.night_done`，让当晚真正的夜报跳过自己。
5. **两次邮件增量去重**：午报和夜间邮件都用 `daily_mail.py --incremental`。只有 SMTP 成功接受邮件后，
   才把邮件里**实际呈现**的文章指纹原子写入当天目录的 `.mail-sent.json`；夜报从全天数据里排除这些文章，
   只寄新内容。邮件没发成功不记账；状态缺失或损坏时按完整日报发送以避免漏报；`--dry-run` 不发信也不更新状态，配合 `--incremental` 时会读取状态来预览真实增量。
   指纹是规范化文章 URL 的 SHA-256，忽略常见跟踪参数，不把标题、URL、正文或收件人复制到状态文件。
   新闻/文学/投资等紧凑主题邮件上限之外的文章**不会**标为已发送，后续重跑仍会补上。
6. **渲染失败单独重试**：`pipeline.py` 的最后一环是渲染 `index.html`，而这一步已经挂过两次
   （2026-10-18 无输出 11 小时；2026-10-23 在 README 之后中断，日报只剩 13:00 的半天版）。
   抓取和摘要那时已经在 `.articles.json` 里，所以脚本会**单独**再跑一次 `generate_html.py`；
   它成功就把这次运行当作成功，索引与邮件照常继续。判据是 `.articles.json` 比 `index.html` 新
   （或页面不存在）——页面比数据新说明这一轮已经渲染过了，不重复。
   **没有这一步，渲染慢一次就等于当天没有邮件**，因为发信挂在"整天成功"上。

午报的邮件状态在目标日期目录里：`.mail-sent.json`。要手动重发全部内容时，先备份后删除这一个状态文件，再运行 `daily_mail.py --date YYYY-MM-DD`（不带 `--incremental` 即完整重发）；不要把该状态文件放进邮件或提交仓库。

> 为什么不把 python 命令直接写进任务动作：① 实测 `Register-ScheduledTask` 对带嵌套引号的
> `-Argument` 会报 `0x80004005`，而包一层脚本就不用跟引号搏斗；② 任务动作指向 CLI 那个 npm 包时，
> 它一旦是构建产物，"改完代码没 build"就变成"任务跑的还是旧逻辑"。
> 冒烟测试：`powershell -NoProfile -File <仓库>\scripts\daily_task.ps1 --help`（只打印帮助、零副作用，

#### Linux / macOS：用 `scripts/daily_task.sh`

Windows 的定时任务只认 PowerShell，所以 Linux 上另有一个行为对齐的 shell 入口
（模式、`.noon_done`/`.night_done`/`.catchup_done` 标记、日志轮转都一致，可共用同一份输出目录）：

```bash
scripts/daily_task.sh              # catchup：补昨天
scripts/daily_task.sh noon         # 午报：跑今天
scripts/daily_task.sh night        # 日终：跑今天（20 点前调用会自动降级为 catchup）
scripts/daily_task.sh catchup --no-ai   # 模式之后的参数原样转发给 pipeline.py
```

crontab 示例（北京时间 13:00 与 23:30）：

```cron
0 13 * * *  cd /path/to/weflow-cli && ./scripts/daily_task.sh noon
30 23 * * * cd /path/to/weflow-cli && ./scripts/daily_task.sh night
```

> **Linux 上读本地微信库需要额外条件**（2026-11-01 实测）：微信 4.1.12.26+ 用
> 「共享 passphrase + 每分片 salt 派生」，自动提取目前拿不到。要么由用户提供口令
> （`weflow-cli fav set-key --passphrase <64位hex>` 后重新 `init` 派生），
> 要么改走外部源（`--articles-json` / `--rss-feed` / `--rss-opml`）——那条路
> 在 Linux 上验证可用，无需任何本地密钥。详见 `docs/VERSION_METHODS.md` 的 M-11/M-15。

> **拿到口令后先验一遍**（Linux 上尤其值得，因为这是唯一可行的路径）：
>
> ```bash
> python3 scripts/nt_decrypt.py verify-passphrase-all --passphrase <64位hex>
> ```
>
> 它会遍历数据目录下的所有库，逐个用 SQLCipher 首页 HMAC 判据回答"这个口令能解开几个"，
> 输出形如 `共 13 个数据库，口令可解开 13 个`。**判据不依赖 sqlcipher3**，
> 所以即使原生库没装好，也能分清"口令错"和"环境坏"。
> 确认无误后再 `weflow-cli init`（或 `weflow-cli fav set-key --passphrase …`）。

> **只想问"现在能不能读"**：
>
> ```bash
> python3 scripts/nt_decrypt.py key-status
> ```
>
> 它读配置里的凭据，逐个库回答，输出形如 `口令可解开 13/13 个库`（全通）、
> `密钥可解开 0/9 个库` + 不匹配提示，或 `未配置凭据：…；9 个库都无法读取`。
> 加 `--json` 给脚本用（字段 `mode` / `total` / `matched` / `verdict`）。
> 并且会写进当天那份日志 —— 证明链路是通的）。

- 查看：`Get-ScheduledTask -TaskName 'weflow-cli Daily'`
- 手动跑一次：`Start-ScheduledTask -TaskName 'weflow-cli Daily'`
- 上次结果：`(Get-ScheduledTaskInfo -TaskName 'weflow-cli Daily').LastTaskResult`
  （**`267009` 不是错误**，它是"任务正在运行"`0x41301`；`0` 才是成功。）

几点要事先知道（每一条都是踩过的）：

- **23:30 夜间任务跑当天，登录补跑跑昨天**：午报与夜报共用目标日期目录，`.run_state.json` 避免重复抓取；
  登录补跑弥补 23:30 后到达的文章，也能恢复休眠期间错过的夜间任务。夜间任务与补跑分别使用独立标记，
  避免补跑过昨天后阻止当天 23:30 的正常运行。
- **要 `-StartWhenAvailable`（所以用 `Register-ScheduledTask`，不是 `schtasks /create`）**：
  `schtasks` 没有对应开关，它藏在任务 XML 的 `<StartWhenAvailable>` 里。没有它，
  机器在 23:30 休眠 = 定时触发可能错过，登录补跑会处理昨天。
- **`--prefetch-bodies` 把这一小时压成几分钟**：抓取阶段是**串行**的，每篇没命中缓存要
  `sleep` 8–12 秒（节流是为了少打扰上游），450 篇就是约 75 分钟。而**命中缓存既不联网也不 sleep**，
  所以这个开关在抓取之前先用 8 个并发（可带数字改）把当天正文全抓进缓存，抓取阶段于是全是缓存命中。
  对上游的**请求次数一模一样**，区别只是从"一个多小时里慢慢发"变成"十几分钟里发完"——
  这是个取舍（瞬时并发更高），所以**默认关**、要显式打开。
  【实测 2026-10-16，523 篇的那天】预热 **516 篇用了 10 分钟**（22:26:24 → 22:36:23；前 6 分钟约
  75 篇/分钟，最后 8 篇慢的拖了 4 分钟），**整天 `biz_daily` 15 分 49 秒**（22:26:21 起，22:42:10
  落 `.articles.json`）—— 同样这些篇数走串行 + 节流要一个多小时。
- **任务跑的是 `scripts/pipeline.py`，不是 `weflow-cli`**：npm 全局那个包是**发布版**，
  滞后于仓库；而且它一旦是构建产物，改完代码不 `npm run build` 就看不到改动（见
  「改完没反应」那类问题）。python 层没有构建步骤，是同一份源码。人在终端里跑还是用
  `weflow-cli daily --yesterday --prefetch-bodies --yes`，两者等价。
- **`--yes` 不能省**（走 CLI 时）：机器模式下没有它就会停在确认门上（这是有意的——日报会调 AI、会写文件）。
- **会花钱**：默认跑 AI（摘要/标签/简报）。想让它不出网、不花钱就用
  `--no-ai`；只要主题与相关度、不要摘要可用 `--no-summary`。
  【未知】单价仓库里没有常量、客户端也不回 usage，所以**事先算不准**，只能看账单。
- **没跑成留下的空目录不等于跑过了**：一个只有目录、没有 `README.md` / `.articles.json` /
  `index.html` 的日期**不算完成**，再跑一次不带日期的 `daily` 会先把它补上（D-011）。
  所以看到 `output/biz-daily/2026-09-22/` 这种空目录时，处理办法就是再跑一次，
  不需要手工删。
- **别把触发条件设成"上次成功才跑"**：那样第一次失败之后就再也不会被触发了。

#### 两种形态：完整日报 vs 历史回填（先认清你要哪种）

`output/biz-daily/<日期>/` 里可能是两种东西，**从 README 第一行就能分辨**：

| | 完整日报（`daily`） | 历史回填（`backfill_articles.py`） |
| --- | --- | --- |
| README 开头 | `# 公众号日报` | `# 公众号文章 — <日期>（历史回填）` |
| 内容 | AI 摘要 + 图片本地化 + `index.html` 阅读页 + 行动建议 | 只抓正文，**不下载图片、不调用模型** |
| 成本 | 一天约 1 小时（含 8–12 秒/篇的节流；**加 `--prefetch-bodies` 后抓取阶段只剩几分钟**）+ AI 费用 | 并发抓取，几分钟一天，**不花钱** |
| 排期命令 | `pipeline.py --yesterday --prefetch-bodies`（见上「让它每天自己跑」） | `python <仓库>\scripts\backfill_articles.py --since <昨天> --until <昨天> --workers 4` |

两条**可以并存**，但要知道区别：回填那条便宜得多、跑得快，代价是没有摘要/图片/网页。
本机实测（2026-10-16 复核）：归档 **372** 个日期目录 = **13 天有网页/图片**（`08-24`~`09-05` 那 12 天，
加当天刚产出的 `10-15`）+ **358 天只有 `.articles.json`（回填形态）** + 1 个 `.template`。

> ⚠️ **别把"有 `.articles.json` 和 README"当成"完整日报"** —— 最后一天完整日报是 **2026-09-05**，
> **不是** 09-28：那份 README 自己写着"历史回填…未下载图片、未调用模型"。也就是说完整日报这条线
> 暗了 **40 天**，中间那些天标题和正文在、**网页和图片不在**。同一个 D-060 的教训：文件在 ≠ 这天完整。

> 回填与完整日报**共用一份正文缓存**（`output/.cache/fetch/`，D-108）：回填抓过的正文，之后
> `daily --date X` 会直接命中、不再联网、也不等节流。但**别把接力读成"那天就免费了"**——日报对
> 每篇有 url 的文章都要抓完整正文，回填只抓"本地正文过短"的那些，所以 2026-10-13 那天 485 篇里
> 只有 145 篇在缓存里。想强制重新抓正文用 `--no-fetch-cache`（两边同名同义：跳过"读"，成功仍写回）。
>
> **预热缓存有两条路，别搞混**：① `daily --prefetch-bodies` 在**它自己要处理的那一天**上先并发抓一遍
> （推荐，见上「让它每天自己跑」）；② 回填时顺手抓（`backfill_articles.py`，但它的判据是"本地正文过短"，
> 所以填不满）。**索引不吃这份缓存**——2026-10-16 量过"让索引吃完整正文"没有增益（D-118），
> 这份缓存只服务展示路径（`search --with-text`）与"抓取阶段不 sleep"。

#### 4.x 之后：公众号推送还能知道吗

以前"当天推送了哪些"直接读 `biz_message_0.db` 就够。4.2 起订阅号变成**WMPF 小程序**渲染，推送不再写那个库，
于是只剩两条互补的路子：

| 数据源 | 能回答什么 | 局限 |
| --- | --- | --- |
| `biz_message_0.db` | 真正落库的推送 | 4.2 之后只剩一部分（D-140）；实测某天 553 张表合计 14 行 |
| 内嵌浏览器 `History` | 你**打开过**的文章（标题/URL/时间） | 只有点开的，每天 4–19 篇 |

一个开关（默认关）：

```powershell
python scripts\biz_daily.py --date YYYY-MM-DD --browser-history   # 补当天打开过的
```

**4.2.0.11 起落库量掉了约 98%，用 RSS 补回来。** 2026-10-30 实测同一账号的每日落库量：

| 日期 | 落库公众号消息 | 备注 |
| --- | --- | --- |
| 10-26 / 10-27 | 486 / 481 | 升级前 |
| 10-28 | 248 | 当天 13:16 升级到 4.2.0.11 |
| 10-29 / 10-30 | 21 / 11 | 升级后（其中真文章推送仅 7 篇） |

这不是采集失败：五个消息分片全扫过，`gh_` 消息只在 `biz_message_0.db`；用户当天确实看到、但没落库的那篇标题，在五个库里全搜 0 命中。所以是客户端不再把整个列表写进库。

补法（标准 RSS/Atom，可重复传）：

```powershell
python scripts\biz_daily.py --date YYYY-MM-DD `
  --rss-feed https://example.com/wechat-feed.xml `
  --rss-feed file:///D:/feeds/another.xml
```

**常订阅的源写进配置文件更省事**：默认读 `output/rss-feeds.json`（该文件已被 gitignore，可安全放带 token 的源）：

```json
{
  "feeds": [
    "https://example.com/wechat-feed.xml",
    {"url": "file:///D:/feeds/my-feeds.xml", "name": "本地导出"}
  ]
}
```

三种写法都认：字符串数组、`{"feeds": [url, ...]}`、`{"feeds": [{"url": ..., "name": ...}]}`。文件不存在就当作没配，不会报错。配好之后定时任务**不用带任何参数**，日报自动带上；命令行 `--rss-feed` 与文件里的源会合并去重（用 `--rss-feeds-file PATH` 可以换路径）。

**从 RSS 阅读器导出 OPML，一次导入几十上百个源**（不用手抄地址）：

```powershell
python scripts\biz_daily.py --date YYYY-MM-DD --rss-opml D:\我的订阅.opml
```

OPML 是 Feedly / Inoreader / FreshRSS / 各种公众号桥的通用导出格式；只取其中的 `xmlUrl`（真正的 feed 地址），分组会被递归展开，`htmlUrl` 忽略。命令行、配置文件、OPML 三处来源会**合并去重**。
**先查"能迁移多少"再投入**（读本地 690 个订阅号，和公开收录列表比对）：

```powershell
python scripts\rss_match.py --refresh     # 输出三档：确认 / 疑似 / 迁移不了
```

2026-10-30 实测：公开收录 395 个号，本机 690 个订阅只命中 **6 个（1%）**——免费公开列表对个人订阅基本无用，要覆盖自己的号得自建桥。
只取 `mp.weixin.qq.com` 且发布时间落在当天的条目；单个源坏了只跳过它，不影响日报。要不要配、配哪些源由你决定——它补的是"没落库的那部分"，不是替代品（见 D-143）。

**"当天推送了哪些"在 4.2 上没有本地数据源。** 这一点 2026-10-30 三方独立测量过，结论一致：

- 滚动订阅号时唯一在写的非缓存文件是 `applet.db`，但它打开后只有 6 张 WMPF 元数据表
  （`PrefetchStat`/`WaPackageInfo`/`WaLaunchInfo`/`WaBizAttrVer`/`WaSubPackage`/`WxaAttr`），
  **没有任何 article/feed/msg/title/url 表**——写进去的是小程序启动与包信息，不是文章（D-142）；
- 74 个 MMKV（含 4 MB 的 `usrmmkvstorage0`）里 0 个公众号 URL、0 处相关内容；
- 浏览器侧只有 `History`（打开过的）、`Favicons`、`Share Data`（打开过的文章元数据，无时间字段）。

所以界面里的列表是**联网现拉**的，客户端只留「你打开过什么」。要给完整推送，只能走网络接口
（需登录态、属非官方协议），按 `AGENTS.md` 不做；或者让客户端重新把推送写进库（回退版本，见 D-140）。

#### 采集量突然变少：先看客户端有没有真的收到

**公众号推送只在客户端真正收到时才写进本地库**；订阅号界面里的内容可能是**联网现拉**的，
看完不留痕。两者在报告里长得一样，所以 2026-10-29 那天日报安静地发了一封 6 篇的邮件，
而用户界面里能看到约两百篇。

当天文章数低于最近 7 天中位数的 30%（中位数 ≥ 20、样本 ≥ 3 天）时，三处同时说出来：

- 日志：`[WARN] 本日只采到 N 篇，最近 M 天的中位数是 X 篇。客户端会话表同日也只有 A 个公众号有更新（前一天 B）——推送没到本机，不是读漏了。`
- `.articles.json`：`lowVolume: {today, median, ratio, sample, sessionToday, sessionPrevDay}`
- **邮件顶部一行**，收件箱里就能看见

判断方法是看两个**互相独立**的来源：消息表（`Msg_*` 行数）和会话表（`SessionTable.last_timestamp`）。
两者都少 = 推送没到本机；只有消息表少 = 才可能是读取问题。

⚠️ `sessionToday` 只对"刚结束的那一天"有意义：会话表记的是每个会话的**最新**一条，
所以更早的日期天然偏小，只能拿它和前一天比，别拿它当历史曲线看。

重登微信、打开订阅号、收藏文章都不会让已缺的推送补回来（收藏会写 `favorite.db`，
但那需要你手工收藏）。缺的那段时间是补不回来的。

#### 怎么看出某天"没做完"

按顺序看三个地方，一步就能定性：

1. **目录是不是空壳**：只有目录、没有 `README.md`/`.articles.json` → 那次在抓取阶段就断了。
2. **`.articles.json` 里有没有 `fetchFailed`**：这是"这一轮有 N 篇正文没抓到"，`day_done` 把它读作
   **没做完**，所以再跑一次只会重试那几篇（其余走缓存）。README 里也会写明篇数。
   ⚠️ 与此对应的是 `topicFilter`（只回填了部分主题）和 `truncated`（被 `--limit-per-day` 截过）——
   三种都表示"这天不完整"，但只有 `fetchFailed` 会在下次零失败的跑动后消失。
   **怎么判断剩下的失败是"重试可得"还是"永久没了"：连着跑两次，看失败数。** 2026-10-14 实测一轮
   13 天：首次 68 篇失败 → 重试后 43 篇，**再重试仍是 43 篇且逐日数字完全相同** ⇒ 触底了，那些
   正文在源站已经取不到（同仓库更早的实测：84 次失败里 28 次重试可得、44 篇是被删除或违规下架）。
   重试很便宜（命中缓存的那些不发请求），所以"再跑一次"是安全的确认动作，而不是赌运气。
3. **计划任务的上次结果**：`schtasks /query /tn "weflow-cli Daily" /fo LIST /v`（或换成你给任务起的名字）。
   任务不存在 / 从没运行 / 上次失败，是三种不同的情况，别混成"日报坏了"。
