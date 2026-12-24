# Project State

> Last reviewed: 2026-10-02 (the historical backfill can fetch one topic at a time - `--topic AI` uses the classifier the script already had, `_guess_topic`, which reads only an article's title and its account name and never the body, so it selects exactly the articles a full run would file under that topic: over 2025-09-05 ~ 2026-03-02 the untouched backlog is 9,207 articles across 156 days (official accounts only, `gh_%`), 1,758 of them AI, and a full run needs 3,929 network fetches against the AI run's 1,208 (the rest already carry enough text in the database); the window has since been fetched in full - **8,754** articles over 157 days in an archive whose index matches the directory on **every** day, then carried through reading notes and cards into the Vault, which now holds **49,953** concept pages with **0** broken links. A day written that way is **partial and says so** - `topicFilter` in `.articles.json`, the missing topics named in its README, and `day_done` refusing to treat it as finished, so a later full run still covers it; auditing that turned up the same defect already shipped in `--limit-per-day`, where a sliced day read as complete and everything past the limit was silently out of scope, which now carries its own marker and is redone on the next run (D-060); previously, 2026-09-28 (the Vault's copy of an article is cleaned as it is copied in - the eight WeChat interface phrases go, the frontmatter and any fenced code block stay, and the fetched original in `output/biz-daily` stays byte-for-byte (D-055); the rule that decides which days that copy covers had been keyed off a `backfilled` marker that only one of the two writers sets, so **12 days were never copied and never reported as skipped** - it now asks whether the day holds an article, 187 → 199 days; `wiki lint`'s duplicate-title report was **rebuilt**, not re-tuned: the old rule (a common substring of ≥5 characters covering ≥40% of the shorter title) had gone from useful at 5,062 pages to **424,697 groups** at 22,374, so it now reports two tiers - 314 groups that differ only in spacing/hyphen/case/plural and use the **same normaliser as `wiki compile --merge-duplicates`** (so the list is directly executable; measured, every group is one that tool would merge), and 378 groups where one name is the other plus a qualifier, labelled as a lead rather than a conclusion because hand-sampling puts its precision near half (a "hub" filter takes out the worst of it - `agent` alone is contained in 731 names). Per-directory, because the two concept directories are two knowledge bases and the merge tool runs per directory - the first version compared across both and so told the reader that two cross-line groups were mergeable when the tool could never touch them; the merge was then run on the resulting list, absorbing **341 pages** (338 article-line, 3 chat-line) into their duplicates, and `wiki lint` still reports **0 broken links** because `aliases` catch the old names. That run also exposed a latent defect in the merge itself: it carried `sources:` over from the surviving page only, so **all 315 merged groups** lost at least one card name from their frontmatter. That key drives `来源/文章|聊天|收藏` tag inference, so the fix is to union it, and the 315 pages were repaired from the pre-merge backup. Measured afterwards: the loss changed no tag, because **0 of 22,033 pages carry sources from more than one line** - latent, not live; the knowledge base now holds **35,463** article copies, **34,092** reading notes and **22,374** concept pages across both lines, most of the article ones built with no model call; previously, 2026-09-27 (the two knowledge bases - articles and conversations - were split into one Vault with two directories, `Wiki/Concepts` and `Chat/Concepts`, which meant teaching five readers that a second directory exists, since reading one of two halves the results silently rather than failing; `wiki lint` went from 7,872 broken links to 0; previously, 2026-09-26: the knowledge base has a health check and a gate on what deserves a page - 120 article notes produced 387 concepts of which 37 were durable, and the 108 resulting pages (86 from articles, 6 from conversations, 6 from WeChat favourites, 5 from the user's own notes - a fourth source added the same day, which reads hand-written notes read-only and marks its summaries as model readings) passed `wiki lint` with 0 breaks, and the generated vault now explains itself (generated-vs-hand-edited, `verified: false`, `知识/概念` and `来源/文章|聊天|收藏` nested tags, and the graph-filter string to use - conventions borrowed from a local Obsidian vault built for exam prep); a 1200-token cap was truncating the chat line's JSON on long conversations and is now 2000; the WeChat channel reports an expired token instead of retrying forever; conversations now feed the knowledge base as cards the existing wiki pipeline aggregates; drafted replies: text only, never sent, and never judged against the user's own last message; the assistant may not invent a reason for a tool failure; every extension point in docs/EXTENDING.md now names the test that catches a missed step; extension is in-repo or over MCP, by decision). This is the current maintenance snapshot, not a release note. Keep it factual and update it with meaningful project changes.

- **诊断能区分"从没跑过 init"与"跑过但失败"**：`init` 非 0 退出会把最后一条提示与退出码
  记进 `~/.weflow-cli/init-state.json`，`check` 直接展示；成功则清理。2026-11-02 加（issue #13）。

- **内存扫描的路径推导认自定义微信号与自定义数据目录**：`dbkey_scan.py` 原来只认
  `wxid_*` 前缀 + 默认布局，这类机器上脚本没扫内存就 exit 1，而 TS 侧把失败吞成
  "未知原因"。现在按**结构**解析（db_storage 及其内部子目录/.db 文件、账号目录、
  任意名字的数据根、根的上一级），多账号按配置 wxid 选中，CLI 显式传 `--db-storage`，
  失败原因原样透出。2026-12-03 加（issue #9/#13 第二轮：1.24.2 修了"等事件"，
  没修"路径推空"——同一句"取不到密钥"下面是两层不同的根因）。T1 已验证；
  用户机器上的扫描命中（T3）待 #13 反馈者复核。
  **同日补全到全部库**：内存没覆盖的盐（客户端从未打开过的库，如 migrate/unspportmsg.db）
  由共享口令派生补全（只收过 HMAC 校验的）；去掉 40 库截断；仍未覆盖的按名报告。
  维护者机器 T3：26/26 命中 + 逐库只读实开读表全部成功。

- **`check --fix`**：仅在"已探测到数据目录但未初始化/上次 init 失败"时给出一条可执行命令，
  先打印再确认（`--yes` 跳过）。探测不到目录时不猜。2026-11-02 加（issue #8 / #13）。

- **助手会留一份本地对话流水**：`~/.weflow-cli/assistant_transcript/YYYY-MM-DD.jsonl`，
  只追加、保留 7 天、目录 0700 / 文件 0600。用途是给「事实对账」留证据（D-150），
  不参与推理；删掉它只会丢掉对账能力，不影响助手正常工作。2026-11-11 加。

## Purpose

weflow-cli is a local-first command-line tool and MCP server for user-authorized WeChat data workflows: local chat queries and exports, official-account daily reading, favorites, knowledge workflows, and an optional local assistant.

**Why it exists next to WeChat itself** is written down in [POSITIONING.md](POSITIONING.md): the value is not "AI over the content WeChat already shows" (4.1.15 added exactly that for files and articles) but the layer WeChat does not provide - data that can leave the client, cross-content/cross-time queries, local inference, and answers traceable to the original message.

## Current Baseline

- Source package version: take it from `package.json` -> `version` rather than from this file - a hardcoded copy drifts silently, and `package-lock.json` must always match it. The npm registry may remain on an earlier version until a maintainer publishes a release.
- Runtime: Node.js 22.13+; Python 3.10+ is required for database and daily-reading workflows. The floor is set by `src/core/sqlcipherCore.ts`, which imports `node:sqlite` at module scope; that builtin exists from 22.5.0 and stops needing `--experimental-sqlite` at 22.13.0.
- Main development command: `npm run dev -- <command>`.
- Compiled/package command: `node cli.cjs <command>`; CLI, MCP, database, export, and assistant services resolve resources from the same package root in both source and compiled layouts.
- Build check: `npm run build`.
- Regression check: `npm test`.
- CI: three jobs (`node`, `python`, `release-consistency`) on ubuntu.

**Both test jobs had been failing on every single run for at least 60 runs before 2026-10-11**, so nothing in CI was actually gating anything; the causes were Windows path semantics in `wechatClient`, a stale dependency list in the python job, and six tests that read the **developer's machine** (knowledge-base root, privacy config, timezone) rather than a fixture. Green as of 2026-10-11. Failing test names are emitted as **annotations**, because the step logs live in blob storage this machine cannot reach (`gh run view --log-failed` vs `--json`, measured). Five `health_check` cases that used to carry `skipIf(os.name != 'nt')` - and therefore never ran in CI at all - now pin the platform instead, so the scheduled-task row has coverage there too.
- Command surface: `scripts/check_readme_commands.py` checks **three hand-written command surfaces** - every `weflow-cli ...` line (and every `node …/cli.cjs <cmd>` / `npx tsx bin/weflow-cli.ts <cmd>` invocation, which is the same thing written differently) in the fenced code blocks of the **user-facing docs** (the two READMEs, the root docs, `docs/*.md` except `CHANGELOG.md`/`DECISIONS.md`, which quote past commands), every `python|py scripts/x.py --flag` call in those same blocks (judged by AST - the scripts are never run, per the repo's discipline), and every hand-written `cli:` **and `preview:`** string in `capabilities --json` (the `preview:` half is the two-phase convention's first step, i.e. a promise users and agents act on; that output's MCP half is derived from the real registry, so only the hand-written half needs this) - against the **built CLI** (it walks the CLI's own `--help` `Usage:` lines and compares flags against that command's help), and runs in the CI `node` job after the build. The doc-command surface has an anti-empty-scan; `--self-test` carries ten positive controls. Measured state 2026-12-07:

**385 doc commands + 17 script calls + 47 forms from the 46 `cli:`/`preview:`/`probe:` strings, 0 mismatches**. Each `--help` call is capped at 60 s and a timeout is reported as a `[TIMEOUT]` finding instead of blocking the script: on 2026-12-07 a release stalled 10 minutes because `capture_output=True` left `communicate()` joining reader threads while a grandchild held the pipe (Windows), which `timeout=` cannot interrupt; output now goes to temp files with `stdin` on DEVNULL. This is the check for the `1.5.0` failure - two months of drift left the README telling users to run `init --path`, which the CLI answered with `unknown option` - and on 2026-10-11 it found the same shape again: `docs/OPERATIONS.md` taught `search --no-rerank`, which the CLI did not have (now wired; `test/search-cli.test.ts` pins that class).
- npm package contents: what ships is `package.json` -> `files`, and it is an allowlist of **directories and globs** - a file added just outside a listed pattern is dropped with nothing going red. `test/pack-contents.test.ts` asserts the positive side against a real `npm pack --dry-run --json`: every tracked file under `scripts/` ships except the dev-only `.ts`/`.mjs` ones (the `.mjs` is a verification tool that needs a GPU browser), every local image the two READMEs reference ships, and no `dist/` file lacks a matching source (`tsc` never prunes, so a renamed source used to keep shipping - four such files were removed on 2026-10-11). The negative side (nothing from `output/` or `models/`, no keys) is the CI `release-consistency` job. Both halves mattered on 2026-10-11: the published `1.9.0` tarball was missing `scripts/data/wechat_emoji.json` (the emoji fallback map `scripts/wechat_emoji.py` reads) and `logo.png`, so npm installs rendered a batch of face codes as literal text and the package page showed a broken logo.
- Downstream data contract: local JSON export is the first compatibility boundary for `she-love-me` and future consumers; see `docs/DATA_CONTRACT.md`.
- Supported focus: Windows WeChat 4.x (verified 4.2.1.11); Linux WeChat 4.x has an NT database path; macOS has a `dbkey --scan-macos` key-recovery path (4.2.1 real-machine 20/21 DBs, see the macOS section below) —
    `capture-passphrase` 能自己捕获那串口令（lldb 断在 `CCKeyDerivationPBKDF`），条件是
    **能 attach 到微信进程**，而微信带 Hardened Runtime，所以捕获阶段需要临时
    `csrutil disable`（工具不替你改系统安全设置）。**真机验证（2026-11-19，macOS 27.2 /
    Apple M4 / 微信 4.1.15，由贡献者提供）**：一次登录命中，10/10 库通过首页 HMAC 校验，
    `init --passphrase` / `sessions` / `messages` / `export` 实跑正常。不关 SIP 时这条路
    仍不可用，但「用户自己提供口令」的老路径不受影响。
    **Linux 实测（2026-11-01，Ubuntu 24.04 + 微信 Linux 4.1.13.26，真实登录态）**：
    数据目录发现、账号扫描、Python 依赖检查、`check`/`init` 流程都正常；`scan` 能列出 9 个数据库。
    **密钥提取失败**，原因已定位为版本机制变化：4.1.12.26+ 改为「共享 passphrase + 每分片 salt 派生」
    （PBKDF2-HMAC-SHA512 25.6 万轮），而旧实现找的是 `x'<key><salt>'` 成对字面量，结构上不可能命中。
    同轮修正三处：`pymem` 在 4.2 上枚举不到 `Weixin.exe`（改逐 PID `OpenProcess` 兜底）；
    Linux 用 `'wechat' in exe名` 判进程会假阳性（`notwechat-tool` 被当成微信，改正则）；
    Linux 上「版本探测只做了 Windows」曾被写成「微信没在运行」。
    `xwechat_files/all_users/login/<wxid>/key_info.db` 是**明文 SQLite**（`LoginKeyInfoTable`，
    每行 180 字节 blob），但 blob 封装过，暂无解。详见 `docs/VERSION_METHODS.md` M-02/M-11/M-12/M-14/M-15。

    **macOS 媒体导出的路径（2026-12-05，macOS Ventura 13.7.8 + 微信 4.2.1，真机实测）**：
    `kvcomm` 在沙箱容器里 ——
    `~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/{net,ilink}/kvcomm`；
    真机上**只有 `net` 与 `ilink`，没有 `net_1`**（`net_1` 是 Windows 的分片命名）；
    账号数据目录是 `xwechat_files/wxid_xxx_4c8e`（带 4 位十六进制后缀，密钥公式要用**去掉后缀**的）。
    此前 `media_export` 与 `export_chat_html` 各自硬编码 `%APPDATA%\Tencent\xwechat`，macOS 上
    UIN 候选恒为 0，而报错文案指向"客户端换了密钥推导"——把排查引到完全错误的方向（issue #21
    的误诊来源）。现统一由 `scripts/_wxpaths.py` 按平台解析，`test/wechat_kvcomm_paths_test.py`
    把两个平台的真实布局都钉成断言（含"缺 net_1 不算失败"这一条）。

    **macOS 端到端实测（同一台机，2026-12-05）**——哪些能用、哪些不能，逐条记下来：

    | 环节 | 结果 |
    | --- | --- |
    | 装 Node 24 + `npm install` 跑起 CLI | ✅ `capabilities` / `assistant status` / `capture-passphrase --help` 正常 |
    | 微信版本 | ✅ 现在从 `/Applications/WeChat.app/Contents/Info.plist` 读（4.2.1），不再一律"未知" |
    | `init` 数据目录 | ✅ 自动找到容器里的 `xwechat_files` |
    | `init` 账号扫描 | ✅ 找到 1 个账号（`xwechat_files/wxid_*_4c8e`） |
    | 朋友圈媒体落地 | ✅ 2026-12-06：`sns media --tid <id> [--out <dir>]` 把一条动态的图片/视频**落到文件**。视频在 `cache/*/Sns/Video/**/*.mp4` 里是**明文**（`mvhd` 读时长，不经 ffmpeg）；图片在 `cache/*/Sns/Img/**` 是 V2 加密（用 uin+wxid 推导的键解成 JPEG）。归属靠**特征匹配**：视频按时长(±1s)、图片按尺寸，再按 mtime（自适应窗口 6h→1d→3d）——XML 里的 `md5` 与文件名无关（实测 `md5(file)=c466d5…` vs `md5(xml)=90da50…`），所以不是硬关联。**2026-12-06 复审后把「推断」显式化**：每条回报 `how`/`mtime_delta`/`candidates`/`ambiguous`/`confidence`（mtime 差 >1h 记 `low`），人读输出用 `~` 而不是勾，并打印 Δ秒/候选数/`[low]`；同尺寸多图按**动态内顺序**分配，不按 mtime 秒级差穿插。实测：视频 1/1、图片 9/9 与 3/3 全部落地 |
    | 朋友圈解析（sns.db） | ✅ 2026-12-06 **补完**。`sns timeline --json` 每条给 `create_time`/`username`/`nickname`/`content`/`media`（type/url/thumb/md5/尺寸/时长）/`media_count`/`location`/`tid`，加 `--with-comments` 再带 `comments`/`likes`；新增 `sns comments [--tid]` 直接查评论与点赞。实测本机：760 条动态、1899 个媒体条目、19 条动态带评论（26 条）、59 条带赞（97 条）。**媒体 URL 在缓存里是空的（0/1899）**，只有 md5 与尺寸——所以图片只能按 md5 找本地文件，不能拼远程地址 |

    | 朋友圈密钥（sns.db） | ✅ 2026-12-06：`sns capture-key` 先尝试**用共享口令派生**（sns.db 与消息库同一套 PBKDF2，首页 HMAC 实测通过），命中就不需要 Hook / 不需要点朋友圈；无口令时仍回退到原来的 Hook 路径 |
    | 多账号的密钥累积 | ✅ 2026-12-06：`dbKeyMap` 写入改为**合并**（新值优先、旧 salt 保留）。原来整体覆盖，扫完账号 B 会把 A 的密钥抹掉、切回 A 要重扫；现在两个账号的密钥共存（提交里带 `test/key-map-merge.test.ts` 4 条） |
    | 多账号（同一台电脑登过多个微信） | ✅ 2026-12-06：`init` 扫到多个账号时**必须显式选**（`--account`），不再静默取第一个；单账号行为不变。用双账号布局（复制 session/contact 造第二个 `wxid_...` 目录）实测：不指定 → 列候选 + 给命令 + 退出码 1；`--account wxid_aaa` → `→` 标在目标账号上 |
    | 读库（macOS 4.2.1） | ✅ **2026-12-05 打通**：`dbkey --scan-macos --save` 一次拿到 20/21 个库的密钥（按 salt 反推 32 字节异或掩码定位 blob），`sessions --json` 返回真实会话、`messages` 取到消息。测试环境：QEMU / Intel x86_64h / macOS 13.7.8 / 微信 4.2.1 / 关 SIP + sudo |
    | `init` 密钥 | ⚠ 只有口令时才走 `capture-passphrase`（lldb + 临时关 SIP）或从 Windows 复制；本平台没有自动提取。**跨机器口令不通用**（实测：把 Windows 侧 64 位口令喂进来，派生结果是"文件头 HMAC 不匹配"） |
    | 4.2.1 的密钥路径（关键负面证据） | ❌ 真机确认：**登录时根本不调 `CCKeyDerivationPBKDF`**。900 秒窗口 + 真正退登 + 手机确认登录，断点已解析（`libcommonCrypto.dylib`）但 hit count 恒为 0；`CCCrypt` / `CCCryptorCreate` / `libsqlite3.dylib` 的 `sqlite3_key` 也从不触发；`nm` 核对 WeChat 自带 framework/dylib **不导出**这些符号。⇒ 4.2.1 很可能把口令/每库密钥缓存进 `kvcomm`（设备绑定加密）后复用，公开工具（针对 4.1.x）因此失效 |
    | `capture-passphrase` 在 4.2.1 上的实测极限 | ⚠️ **lldb 能挂上但断点不触发**：SIP 关掉、`DevToolsSecurity` 打开后，`lldb -p <pid>` 常驻不报错，但 `CCKeyDerivationPBKDF` 断点两轮（cap5/capF）都没命中——点开会话、退出重开（会话被记住、"正在进入"）、真正退登+手机确认登录，三种触发都无命中。说明该 build 的派生路径与贡献者验证过的 4.1.15 不同，不是权限问题。macOS 读库仍需真机或贡献者那套版本组合 |
    | 在 VM 里关 SIP | ✅ 打通并留档：改 **OpenCore 的 config.plist**（`csr-active-config`: `AAAAAA==` → `dwAAAA==`，等价 `csrutil disable`）；改 `OVMF_VARS.fd` **无效**（OpenCore 每轮覆盖）。生效后 `csrutil status` 显示 `unknown (Custom Configuration)` 且 `Debugging Restrictions: disabled`，`capture-passphrase` 能起 `lldb -p <微信 pid>`（以前被拒）。配方见 `docs/MACOS.md` |
    | `assistant` 守护进程 | ✅ status / start（pid 起来并存活）/ stop 全通 |
    | MCP stdio 握手 | ✅ `mcp-entry.mjs` 回 `{"serverInfo":{"name":"weflow-mcp",...}}` |
    | `setup --dry-run` | ✅ 计划里 `pymem` 已按平台省略、并提前提示 macOS 要先 `brew install sqlcipher` |
    | `login-wechat --dry-run --json` / `skill list` / `plugin list` | ✅ 都是平台无关路径，逐条实跑正常 |
    | `daily-server`（本地日报阅读器） | ✅ 真机跑通：`--yes --json` 后台起服务（`started:true`）→ `--status` 报 `running:true` → HTTP 200 → `pkill` 后 `running:false`（无残留）。顺带修了前台路径的**顺序 bug**：`--open` 原来在 `spawn` 之前就打开浏览器，浏览器必然拿到"无法连接"（`--json` 那条路反而是对的） |
    | `panel` | ✅ 真机端到端跑通：`panel --yes` 起守护进程 → 换一次性口令 → 用系统默认浏览器（Safari）打开，页面正常渲染（HTTP 200 / `<title>第二大脑</title>`）。探测器补了 darwin 的 `.app/Contents/MacOS/*` 候选；没有 Electron/Chromium 时改走系统浏览器，并说明口令 60 秒过期 |
    | 打包加密 `export --zip --password` | ✅ 真机跑 `scripts/archive_zip.py`：明文 ZIP 2 条；带密码走 WinZip **AES-256**（`encrypted: true`），且不用密码读不出来（标准库读报 `RuntimeError`）。顺带发现 `check` 的"可选依赖"清单里**没有 pyzipper**——已在 macOS 真机上补上并确认显示 `pyzipper ✓` |
    | `check --json` 的 `nextSteps` | ✅ 真机确认字段存在（`grep -c nextSteps` = 1）：Agent 拿到 JSON 就知道下一条跑什么，不必去读 `--report` 的文本 |
    | `check --report` 的【下一步】 | ✅ 真机验证：报告末尾按当前状态给出可复制的命令。这台 VM 正好处在"消息库不存在"的状态，输出的是 `init --refresh` + `check --report`（而不是让用户去读一个不存在的库）。修之前它会把人引向 `sessions --json`——必然失败的那种假下一步。四种状态都在真机上看过：缺依赖 → `setup` + `check`（把 venv 里的 sqlcipher3 临时挪走验的，验完还原、`import` 恢复正常）；库不存在 → `init --refresh`；清掉密钥 → `capture-passphrase` 起头；都齐了 → 只给 `sessions --json`。**顺序也纠正过一次**：mac 上"没初始化"与"没密钥"是同一个状态，先给 `init` 没用（`init` 不会取密钥），现在先给取密钥的路 |
    | `sync cursor-probe` | ✅ 真机跑通（不需要密钥）：返回 `weflow-cursor-probe/v1` 的完整判据 JSON。顺手修了一处自相矛盾——它说"最后兜底是 WCDB API"，而同一台机器的运行日志说"darwin 上没有 WCDB 原生服务"（仓库 `resources/wcdb/` 只有 `win32/`）。现在按平台说清"这条路在这里走不通，需要 NT 配置或已解密的 MSG0" |
    | `check --report` 的版本说明 | ✅ 真机复查：不再写"版本探测仅支持 Windows"（macOS 读 Info.plist、Linux 读 uh.dat 都支持了）；"本机版本比验证版新"那条在 macOS 上会补一句"已实测目录/账号/版本/图片解密，仅读库未验证" |
    | 交互提示被取消（Ctrl+C） | ✅ 真机修好并验证：`vault init` 的 `(y/N)` 上按 Ctrl+C，以前是一整段 `ExitPromptError … at @inquirer/core/...` 堆栈，现在是「已取消，未做任何改动。」+ 退出码 130。判定收敛到 `cliShared.isPromptCancel()`，入口装一次全局兜底（只接管提示取消，其它异常照旧打印完整堆栈） |
    | `wiki lint` / `vault --help` | ✅ 真机跑通：`wiki lint` 在空知识库上输出「概念页 0 张 … ✓ 没有需要修的问题」、退出码 0；`vault` 的子命令表正常（`--path` 不是 `--dir`） |
    | 虚拟机重开流程 | ✅ 记进 `docs/MACOS.md`（`subst W:` → `launch_qemu.py` → 等 QMP/桌面 → 登录；登录后窗口与微信登录态都保留） |
    | `capabilities --json` 的 `platform` 段 | ✅ 真机输出正确：`platform: darwin / manualKey: true`，`dbkey` 与进程内存扫描 `unavailable`、图片解密 `not-calibrated`、`capture-passphrase` 与 `setup` `available`。三态分开是为了让 AI 不把"尚未标定"当成"平台不支持" |
    | `init`（装好 venv 后） | ✅ 真机跑通：`步骤 0/3` 认出微信 4.2.1 → `1/3` 找到容器里的 `xwechat_files` → `2/3` 找到 1 个账号 → `3/3` 按平台提示取密钥。给一个**假口令**时，sqlcipher3 真的打开了三个库并做 HMAC 校验（`派生密钥验证失败（文件头 HMAC 不匹配）`）⇒ macOS 的读库栈本身是通的，只差真口令 |
    | `init` / 扫描的 macOS 文案 | ✅ 三处误导已修：① 开头不再打红字 `WCDB数据服务不存在`（mac 上本就没有原生服务）；② Python 侧不再说"未检测到 **Linux** 微信进程"；③ CLI 不再在 mac 上尝试进程内存扫描（原来会补一句"内存扫描也没命中：未知原因"） |
    | `dbkey` | ❌ 两条实现都依赖 Windows（`tasklist`/`powershell.exe`、`dbkey_scan.py`）。以前没有平台门：真机上命令会**挂住不出声**（子进程起不来 + 交互确认等 stdin，stdout 被管道化时提示还不渲染）。现在 macOS 直接拒绝并指向 `capture-passphrase`；`--dry-run` 仍可看预览；Linux 的默认路径（走 /proc）不受影响，只拦 `--scan` |
    | **`setup` 真装（关键结论）** | ✅ 真机跑通：`create-venv → upgrade-pip → pip-install(9 包) → pip-install-sqlcipher3 → verify-sqlcipher3 通过 → runtime-prefers-venv`，`check` 里四个依赖全 ✓。**纠正了上一轮的结论**：macOS 上 `pip install sqlcipher3` 本来就能装（0.6.5 带 `_sqlite3.cpython-39-darwin.so`），**不需要 brew**；之前"装不上"的真凶是同批的 `cryptography`（最新版无 cp39 轮子、要 Rust 编译），而 pip 一个包失败就整批回滚 ⇒ 表现为"venv 里只有 pip/setuptools"。修法：macOS 上把 `cryptography` 钉到 `<42`，并把 `sqlcipher3` 拆成独立一批（它失败也不再拖垮其余 9 个包） |
    | `capture-passphrase` | ✅ 认出微信 4.2.1 与 pid；attach 被拒时准确提示"恢复模式临时 `csrutil disable`" |
    | `daily --rss-feed ... --no-ai`（不碰本地库） | ✅ 整条管线跑完（真机上只差"当天没有文章"）——依赖按需导入后才成立 |
    | `media-export` 找 kvcomm | ✅ 15 个 UIN 候选（真机 kvcomm 文件名里的数字） |
    | `media-export` 解 `.dat` | ✅ **真机可用**（这条结论本轮反转了两次，留档）：`--dry-run` 一次就标定出 `UIN/wxid`，实跑解出 6 张图片，`file` 判定为带 JFIF/EXIF 的 JPEG、`xxd` 头是 `ffd8 ffe0`。**之前写过的"macOS 4.2.1 推导变了"是错的**——那是我用一个独立探针去试 414 个候选时，探针自己把顺序写反了（先 AES 后异或，正确是先按 `xor_size` 异或整块再 AES）。仓库里的 `decrypt_v2` 一直是对的 |
    | Python 依赖 | ⚠ 系统 3.9.6 自带 pip 太老需先升级；`cryptography` 最新版要 Rust 编译会失败（钉 `<42`，venv + `cryptography==41.0.7` 才有 abi3 轮子）。**`sqlcipher3` 本身有 macOS abi3 轮子、`pip install` 即可，不需要 brew**（见上一行 setup 的纠正结论；旧"需 brew"说法已废）。`check` / `init` / 诊断报告的提示已按平台改写 |

    顺带修掉一个**只在旧 Python 上炸**的真 bug：`scripts/_utils.py` / `biz_daily.py` /
    `sync_fav.py` / `compile_wiki.py` 用了 `X | Y` 注解却没有 `from __future__ import annotations`，
    在 macOS 自带的 3.9 上 `import` 阶段就 `TypeError`（`media-export` 整个起不来）。
    现在加 `test/py39_annotations_guard_test.py` 把这一类钉住。

    **已知限制（2026-11-26）：Linux 新登录不同步历史消息。** 同一账号在 Windows 本机有 4 个
    `message_*.db` 分片覆盖 2024-03 至今，而 Linux 服务器重新扫码后只有一个 `message_1.db`、
    最早消息 2026-11-04——库能解开、`check` 报 OK，但早期消息根本不在本地。这是数据源不全，
    不是导出/解密 bug。外部项目（WeChat Vault README）与社区同样记录了该现象并给出对策
    （共用数据目录 / 手机导入 / 拷目录导入）。详见 `docs/LINUX.md` 的"Linux 新登录的微信不同步历史消息"。

**Linux 读取打通（2026-11-04，Ubuntu 24.04 + 微信 Linux 4.1.13.26，真实登录态）**：
`capture-passphrase` 把「一次登录授权 → 校验 → 写配置」做成一条命令，校验标准是**每个库首页的完整性比对**
（实测 21 个库中 20 个通过；一个都不通过就不写配置），之后 `sessions` / `messages` / `daily` 都出真实数据
（当天日报 506 篇，含 AI 摘要、HTML 阅读器与邮件推送）。

**2026-12-17 · issue #25（Linux 4.1.13.29 的断点偏移）**：`KNOWN_CALL_SITES` 加 `4.1.13.29 → 0x62a2a36`。
从腾讯官方 x86_64 deb 取到同一 Build ID（`893653ac…`，与 issue 报的完全一致）后静态定位调用点；
随后在服务器上把微信升级到 4.1.13.29 **真机登录实测**：`capture-passphrase` 捕获口令成功，
**20/20 个库通过首页 HMAC 校验**（4.1.13.29 改了 SSO 解码的指令形状，旧偏移不能直接用）。
同日在 4.1.13.29 上实跑 `sessions` 与 `messages` 均正常返回真实数据（日报仍只在 4.1.13.26 上验证过）。

**同轮确立一条不变式：对微信数据库一律只读**——没有 `-wal` 时以 `immutable` 直读，有 `-wal` 时读临时副本。
2026-11-04 之前仍有四处以写模式打开原始库（缓存导出、缓存关闭分支、联系人 schema），
会在库旁留下 `-wal` / `-shm`，客户端下次启动判定「数据库损坏」并重建库（2026-11-03 真的发生了一次，
`message_0.db` 被移进 `*.factory/`）；现在四条路径都走只读连接。
**2026-12-09 整体审核又抓到 17 个脚本仍裸用读写的 `sqlcipher.connect(原库)`**（export/stats/report/
search/sns/wechat_* 等），实证会在 WAL 库旁留 `-shm`/`-wal`。已全部迁到 `nt_common.connect_readonly`
（委托 nt_decrypt 的成熟只读方案），并加 `test/readonly_connect_test.py` 守卫：除只读 helper 自身外，
任何脚本不许再裸 `sqlcipher.connect`。
  The version actually verified on this machine is **4.1.15.56** (2026-10-19; before it 4.1.15.53 on 2026-10-18, and
  4.1.15.13 before that) - read from the live process's `--user-lib-dir` when it is there, and otherwise from the
  `Weixin.dll` that process actually has mapped (4.1.15.53+ carries **no** switches at all - D-125), **not** from the
  version literal inside `Weixin.exe` (that one is only a fallback for when the primary load path fails; leftover
  version *directories* are flagged, see `docs/CONTACT_DB_SCHEMA.md`, which also records which ones are usable).
  **Every upgrade kept the derived keys working**, verified each time by reading real data: 4.1.15.53 on 2026-10-18
  (from 4.1.15.13) and **4.1.15.56 on 2026-10-19** - after that one, `sessions`, `messages`, `contacts`,
  `daily-stats` (official-account DB), `fav` (favorites DB) and `sns stats` (4,164 cached posts) all returned data
  with the keys derived under the older client. 4.1.15.56 was obtained through the client's own updater (it is not on
  the public download page or the GitHub version archives, which still served 4.1.15.53 on 2026-10-19), so a user on
  it is not on a different product line. The customer-reported `init` failure (`NT scan failed (exit
  9009)`) is therefore **not** a client-version problem; the `9009` message itself was verified
  end-to-end against a real process that exits `9009`.

**Linux CI 基线（2026-11-01，全绿）**：Ubuntu 上四个 job 全过。新增的 `linux-write-path`
复制一份干净包目录并设为只读（等价于全局安装），断言 TS 与 Python 的输出根都回退到 `$HOME`，
并用**正对照**确认“包目录可写时必须留在原地”。
同期定位并修复了一个**静默失败**：`linux-write-path` job 只装 `sqlcipher3-binary`、没装 `zstandard`，
而订阅号消息体是 zstd 压缩的——`extract_article_info()` 抛 ImportError 后被取数循环的 `except: continue` 吞掉，
输出变成"找到 0 篇文章"。现在 `biz_daily` 会在取数前显式检查该依赖并 `exit 1`（附安装命令），
CI 也补上了依赖，端到端那步恢复为硬断言。

## Verified Capabilities

### Local chat data

Query sessions, contacts, messages, favorites, Moments cache, and exports. HTML chat exports decode NT compressed media records, locally cached WeChat 4.x V2 image containers, entity-escaped emoji XML, and remote emoticons; app cards preserve links and embed available公众号/Bilibili covers. Media matching prefers server-message resources, exact local-message-ID plus timestamp pairs, and a unique local-ID fallback; high-bit encoded image rows are resolved through the same conversation cache.

**Database key caching (2026-10-27)**: after the first memory scan, keys are stored in `~/.weflow-cli/keys/keys.enc` indexed by database salt (Windows: DPAPI-encrypted; other platforms: XOR + mode 0600). Subsequent queries check the cache first - cache hit returns in milliseconds without scanning process memory. Keys persist across WeChat restarts. End-to-end verified on this machine (2026-10-27): 10 keys stored in 1.76 ms, retrieved in 0.01 ms (**262.8x speedup**). All database-reading commands (`daily`/`search`/`export`/MCP tools) automatically benefit; the optimization is transparent to users.

**入口**：`sessions`, `contacts`, `messages`, `export`, `fav`, `sns`

### Initialization

Verify and reuse existing local database access by default; refresh only when needed. Missing-key tests can run without changing saved configuration. Data-root discovery asks the **running client** first (its command line carries `--wechat-files-path`; the other two routes guess from the folder name) and reports which source won; a hint still has to pass the same structural check.

**`weflow-cli setup` (2026-10-23)** builds a managed venv at `~/.weflow-cli/venv` and installs requirements into it; `getPythonCommand()` prefers that venv whenever it exists and passes the `import sqlcipher3` probe, falling back to the previous PATH order when it does not. On Windows the source package `sqlcipher3` is substituted with the prebuilt `sqlcipher3-wheels` (same import name; `sqlcipher3-binary` has **no Windows wheels at all** - measured 2026-10-23, pip reports `No matching distribution`). Two-phase like everything mutating (`--dry-run` plan, `--yes` to execute), pip retried once on transient network failure, and the run verifies `import sqlcipher3` plus that the runtime actually prefers the venv. End-to-end verified on this machine in a redirected HOME (2026-10-23): create venv → 8 packages → import OK → `getPythonCommand()` points at the venv.

**The verified WeChat version is machine-readable since 2026-10-26 (D-130)**: single source `WECHAT_VERIFIED` in `src/services/wechatCompat.ts` (4.2.1.11, verified 2026-12-03 with a live key scan 26/26 + per-DB read; macOS 4.2.1 separately via scan-macos 20/21), exposed via `capabilities --json` (`compatibility.wechat`) and compared against the actually-loaded build in `check` (four-state verdict; `newer-than-verified` is a warning in `check --report`).

**入口**：`init`, `init --refresh`, `init --test-missing-keys`, `config forget-keys`, `check`, `setup`

### Environment / diagnosis

`check` (and the scheduled `health_check`) reports the **WeChat build actually loaded**, read from the live process's `--user-lib-dir` and - since 4.1.15.53 launches the main process with no switches (D-125) - falling back to the `Weixin.dll` that process actually has mapped, rather than to the version literal inside `Weixin.exe` (that one is only a fallback - D-107). It flags version directories that cannot work (no `Weixin.dll`). When the client is not running it says *unknown*, and a missing field counts as a failure so a stale build cannot pass.

**Since 2026-10-28 it first asks whether its own process view can be trusted**: inside a sandbox/container the process table can be filtered down so far that even `System`/`lsass`/`svchost`/`csrss` are invisible, and then "no `Weixin.exe` in the table" means *cannot see*, not *not running* - measured that day, when `check` said "主程序 Weixin.exe 没在运行" while `general.db` and `contact.db` were being written (WeChat was demonstrably running; only 16 process names were visible in total). `WechatClientFacts.viewFiltered` carries that state, and every surface that used to say "not running" now says "cannot tell (process view is isolated)" - the same caveat covers `wechat_emoticon.py --find-seed`, whose memory scan cannot work under a filtered view either, which is why the sticker seed is now also read from `miniprogramLog`. Verified on this machine: `4.1.15.53` loaded (2026-10-18, after updating from 4.1.15.13), `4.1.15.11\` (one file) flagged as a leftover. `--report` renders the same facts as a **paste-ready, redacted verdict** (environment, client, key presence, then "what is broken and the next command"), so a user can hand an AI or an issue something better than a description of the symptom (D-126).

**入口**：`check`, `check --json`, `check --report`, `scripts/health_check.py`

### Relationship temperature

Who is going quiet, who is heating up, and who is reachable **only** here. Reads the local message database directly: read-only, no model, no network (D-062). Three groups - `cooling` (substantial history then silence, ranked by messages x silent days), `heating` (last 7 days at least twice the long-run daily rate), `only-wechat` (no phone/email/meeting-up ever appears in the history). Only 1:1 chats, only text messages, and only accounts whose **id shape** is a person: anything with `@` (`@chatroom`/`@openim`/`@weclaw`), `filehelper` or `gh_` is out - ranking by volume alone produced no information, and the first irreplaceability rule was inverted (it is trivially true of bots, so it put a coffee-shop bot first). Accounts that look like a person but whose name reads as a shop are **flagged, not dropped**, and every exclusion is printed with its reason. Deliberately **not** in the assistant or MCP tool tables: its output is an inference about third parties.

**入口**：`bonds`

### Official-account daily

Filter configured sources, preserve source categories, backfill incomplete yesterday output before an unqualified today run, fetch articles, classify them, create summaries, generate a local HTML reader, and synchronize reader favorites into local files. Topic (6-way), relevance (3-level) and "does this belong in today's report" (yes/no) are decided by TypeSafe's Jev when `typesafeApiKey` is configured - concurrently, before the serial summary loop (12 articles in 3.3s at 6 workers against ~12s one at a time), and by the previous LLM-parse path otherwise; `--classifier llm` forces the latter. The report's admission rule is applied on both loader paths and can be bypassed with `--include-all`. Two flags exist for the unattended case:

**`--yesterday`** (a scheduled run wants *the previous day*, since accounts publish until midnight, and "yesterday" is time-insensitive - the same data whenever the machine wakes up) and **`--prefetch-bodies [n]`** (default 8 since 2026-11-04, `--no-prefetch-bodies` turns it off; warms the body cache concurrently *before* the serial, deliberately throttled fetch phase, which then runs entirely from cache - the upstream request count is unchanged, only the window it is spread over).

**The two daily emails are incremental since 2026-10-29**: the 13:00 noon pass and 23:30 night pass store SHA-256 fingerprints for articles actually shown in `.mail-sent.json` after successful SMTP delivery; the night send excludes noon articles. A logon catch-up completes yesterday, including articles after 23:30. Failed sends and dry-runs do not advance state (incremental dry-run previews the true delta); missing/corrupt state fails open to a full send, and compact-topic articles beyond the email display limit remain eligible for a later send (D-135, D-136).

**入口**：`daily`, `daily favorites`, `daily-stats`, `daily-server`, `scripts/daily_mail.py`

### Knowledge workflows

Wiki compilation (`compile_wiki` aggregates `[[concept]]` links into Vault pages; **the article corpus produced none as of 2026-09-26** (the 1,633 article notes then in the Vault carried only their own topic link and `## 关联网络` path links, measured over the whole corpus), so an article-side concept-extraction step was missing; `article-notes` (added the same day) is that step, and it works: 30 article notes produced 110 concepts and 10 concept pages on this machine, which are now the first knowledge pages the assistant can search (`vault search`, `search_knowledge`).
**A fifth source joined on 2026-10-27: `pdf-notes`** - PDF material is **not** sent out; it is converted to text by a local OCR engine (Unlimited-OCR-2, deployed at `D:\github_project\ZhaoWen_GitHub维护\ocr2`, 6.25 GB weights on an RTX 5060 8 GB, 6.93 GiB peak) and only the OCR'd text (capped at 3,000 characters, the same order as the article line) reaches DeepSeek, in one call that asks for the summary and the concepts together. The card is `type: pdf-card` with the same shape as `article-card` (`## AI 摘要` + `## 概念`), so `wiki compile --source output/pdf-notes` consumes it unchanged - verified end-to-end on this machine: a 2-page PDF produced a card with 5 concepts (KVMem, 两级存储, 四桶预算, 推测解码, KV 池大小) and `compile_wiki --dry-run` picked all 5 up. The summary is marked `summary_by: model` (a PDF has no source note to copy from) and `text_via` records whether the text came from `local-ocr`, `cloud-ocr` or `embedded-text`.

**The OCR path is chosen automatically since 2026-10-27**: `--ocr auto` prefers Aliyun Bailian `qwen3.5-ocr` (~¥0.002/page, page images leave the machine) and falls back to the local engine when no key is configured, then to PDF embedded text; the order is cloud-first because the same 5-page PDF took **270 s locally (54 s/page, 8 GB card) vs 6.1 s in the cloud**, and the cloud read 608 more characters. `--ocr local|cloud|none` forces a path and fails loudly instead of silently switching. `--from-chat` reads the PDFs other people sent in chats out of WeChat own `hardlink.db` (measured here: 1,978 file rows, 279 PDFs, 199 still on disk). The card deliberately carries **no article topic**: the six topics (AI/学术/新闻/文学/投资/政治) are the *official account* taxonomy, and applying it to chat PDFs produced nothing but fake labels (145/175 became 学术 with a default, 99/175 became 其他 with an escape hatch), so every PDF card is `topic: 文档`. A missing OCR engine is reported as an error with the `--ocr none` fallback, never a silent downgrade (D-131). The corpus has grown since - 7,119 concept cards, and 22,374 concept pages across both lines as of 2026-09-28. The degeneracy reported in that trial was an artefact of a 120-card sample: with all 710 September articles carded, the topic field splits into 学术/新闻/政治 (62/33/25 of 108 pages), so the earlier "the classifier puts everything in one bucket" judgement is withdrawn. Two upstream noise sources showed up in that trial. The first - WeChat reader UI text inside article summaries - is **fixed**, and the backfill this line used to defer has since been run: measured over the corpus it was 1,484 of 1,633 notes (the corpus has grown to 34,092 since), the cleaner runs on both write paths, and `create_reading_notes --clean-summaries` took the existing notes to **0**; the Vault's `Sources/WeChat` copies were cleaned on 2026-09-28 as well (D-055), so the residue now survives only in `output/biz-daily`, which is the archive. The second is **measured but not fixed**: of 224 notes whose titles read as news, 40 are labelled `学术` - that classifier belongs to the daily pipeline and changing its criteria without labels would be a guess. Fed by both sources: `output/biz-daily` articles and, since 2026-09-26, `output/chat-notes` conversation cards produced by the confirmed `chat-notes` command - which, since 2026-10-01, carries voice messages as **text** rather than a bare `[语音]`: it reads the local faster-whisper transcript cache (content-addressed, `output/.voice-cache` - one definition, in `wechat_voice`) and labels each one `[语音·本机转写·未校对]`, because a machine transcript of someone's speech may be wrong and the model must not quote it as fact. Measured on the 30-day window:

**54 of 125** voice messages carry text that used to be a placeholder; the ones still missing are counted and printed, and `--transcribe-voice` fills them locally (the cache is the progress, so an interrupted run resumes);

**voice ORIGINAL audio is now exportable too (2026-12-17)**: `export --media` decodes SILK v3 → 16kHz mono WAV
(`pilk`, same decoder as the transcript pass) into `<talker>_assets/voice_<id>_<hash>.wav` — browsers play WAV
natively, SILK they cannot. md links it as a WAV link labeled "语音原音频", json carries `mediaKind:'voice'`, and the manifest
gains `voice{written,decoded,unavailable}` (undecodable/absent clips counted, not silently dropped). Measured on a
real conversation: 20/20 clips decoded. Original-audio export and the transcript pass are independent.

**the graph is also kept free of duplicate nodes by `wiki compile --merge-duplicates`** (74 groups merged, 80 pages removed, and 98 links that pointed at the removed names still resolve through `aliases` - see D-053);

**most of the article line's pages were never written by a model** - `wiki compile --pages-from-cards` assembles a page from material the cards already carry (the definition is the card's own `desc`, the related concepts are the other concepts from the same article, the source is that article) and marks it `summary_by: card`. That label is deliberate and is not the same as "no model was involved": the `desc` line was written by `article_notes`, so the quality is that line's quality, and a few read as meta-descriptions of where the term appeared rather than as definitions. 17,383 pages at ¥0; the model-based route was priced at ¥31 and rejected, because every one of those concepts is mentioned by exactly one article (D-054);

**the pages accumulate only if `wiki compile --refresh-sources` is run** - `wiki compile` itself only builds pages for concepts that do not have one, so an existing page never gains an edge (measured: one run added 3,164 edges across 324 article-line pages; on 2026-10-01, after the whole
pre-2026-03-03 window had been carded, another run added **8,551** edges across **3,506** pages - verified against a
snapshot of all 48,426 pages: the file count changed, the frontmatter that changed is **0**, and the files that lost
a source line are **0**, so the rewrite is what it claims to be, additive; it rewrites the body only, never the frontmatter, and never deletes a source line no current card accounts for - see D-052), **Article chunking is opt-in since 2026-11-05** (`search-index --article-chunk-chars N`): articles are split on Chinese sentence boundaries, each chunk embedded, and retrieval collapses chunks back to their parent keeping the best-scoring one. Two controlled experiments showed it helps long articles (recall@10 +1.6 to +5 points) but multiplies index size ~6x, so the default stays off - see D-147 for the numbers.

**Knowledge base indexing (2026-11-06)**: articles were indexed with only their first 500 characters, so 70-93% of a long article never reached the vector index. `ARTICLE_TEXT_CHARS` (default 6000, override with `WEFLOW_ARTICLE_TEXT_CHARS`) fixes this; median indexed article body went 500 -> 2,931 chars. Separately, Jev reranking was silently failing on every batch because the 'probabilities sum to 1' contract check did not apply to rerank's relative scores; the check is now applied per call site (see D-149).

semantic search (two-stage: similarity, then a decision-model rerank over the top 20 candidates; `--no-rerank` reverts) - the index covers 90 days of chat and 30 date-directories of articles **by default**, and `search-index --days / --article-days` changes that (the numbers were hardcoded at the call sites until 2026-09-25, and neither the command nor its preview said so; a **gated local BM25 + vector fusion** is the default since 2026-10-15 (the gate is what makes it work: fragment recall@10 0.91 -> 1.00, hit@1 0.60 -> 0.80, nothing worse - D-111; `--no-hybrid` reverts), an index was then built on this machine on 2026-10-15: 16,027 records (10,759 articles + 5,268 chat messages) out of ~5.87M characters, ≈¥2 at list price), RAG, WeRead sync, reviews, reading notes, and staged Vault promotion. The article line was extended on 2026-10-01 with the **whole**
pre-2026-03-03 backlog, not only its AI part: **8,754** articles over 157 days (1,702 AI + 7,052 others, of which
2,709 needed fetching), **8,670** reading notes (free and local - 94 fewer than the index because a note file is named
`<date>-<title>` and one title republished by two accounts the same day makes a single file; measured per day, that
accounts for all 94), **8,670 new cards** at ¥0.0018 each (**~¥16** - the base now holds 17,041 in all; the first pass at 6 workers drew **HTTP 429** on
4,884 of 6,968 articles, and the same command at **2 workers** then carded all 4,883 with none - concurrency, not
quota), and **24,525** concept pages at ¥0, taking the base to **49,953 pages** across both lines with **0 broken
links**. That build exposed a limit of `--pages-from-cards`: the file name is the concept name sanitised and cut to 60
characters, while `existing` is snapshotted **once before the loop**, so two concept names differing only in case
(`DeepSeek`/`Deepseek`, `EarthAi`/`EarthAI`, `vLLM`/`vllm`) are both built, the second overwrites the first on a
case-insensitive filesystem, and **both are counted** - it reported 4,934 built and wrote 4,890, and the same
arithmetic explains `--dry-run`'s "already have 28,934" against 28,791 files on disk. Measured over the whole card
corpus: **211 case-insensitive collisions, 243 names sharing a page**; a case-sensitive comparison sees **0**, which
is why nothing catches it. **Fixed on 2026-10-01** by grouping names on the file name they produce - one page per
group, the other spellings written as `aliases`, which is what `--merge-duplicates` already did for one concept
written two ways. **53 pages had been lost this way** in that day's two builds (44 AI, 9 non-AI); the 233 existing
pages that were missing a spelling were given it back (264 aliases), so `[[AI agent]]` and `[[AI Agent]]` now reach
the same page. Only spellings that actually occur are aliased - a name nobody wrote is not invented. The same lossy
transform had a second symptom, **fixed on 2026-10-01**: when a concept name
contains `:` (or `/`, `?`, `*`, `"`, `<`, `>`, `|`) the file name got `_` instead, so the card's `[[Qwen3.5:9B]]`
matched no stem - and because card-side links are **counted but never checked for brokenness** (only a page's own
outgoing links are), that link was neither an inbound edge nor a broken link, leaving the page silently unlinked;
in Obsidian `[[Qwen3.5:9B]]` would not open `Qwen3.5_9B.md` either. The builder now writes the original name into
`aliases:` and `wiki_lint` counts an alias as an inbound edge - it already accepted one as "exists", which is why no
broken link had ever been reported. Chasing the last of these exposed a worse one underneath: `parse_frontmatter`
split list values with `item.strip().strip('"\'')`, which removes every leading/trailing quote rather than a matched
pair, so `AI 长出"手脚"` read back as `AI 长出"手脚`; `wiki_lint` then stripped quotes a second time off values the
parser had already unwrapped. One character, silently, for any frontmatter list or scalar whose value ends in a quote.
Both now unwrap a matched pair only. Measured afterwards: **28 orphan pages → 1** (that one, `DESIGN`, is mentioned by
no card at all) and still 0 broken links.

**入口**：`wiki`, `vault`, `search`, `chat`, `weread`, `review`

### QQ chat imports

`weflow-cli import qchat <path>` reads a qchat-cli JSON export (`qce export --format json`) and lands it in `output/imports/qq/sessions/` (`weflow-import/qq-v1`; field semantics aligned with `weflow-message/v1`, mapping table in `docs/DATA_CONTRACT.md`). Two-phase (`--dry-run` / `--yes`), merge-on-reimport keyed on the globally-unique QQ `messageId` (added/updated/unchanged counted separately), foreign JSON rejected with a reason. Downstream, both opt-in: `chat-notes --source qq\|all` emits QQ knowledge cards (`QQ-` name prefix, same card shape and same wiki consumer as WeChat; `all` degrades to QQ-only with a warning when the WeChat DB is unavailable) and `search-index --include-imports` adds QQ sessions to the semantic index (ids carry `chat:qq:`; build works on a machine with no WeChat config at all - end-to-end tested with stubbed embeddings, `test/qchat_import_test.py`). qchat-cli itself is not modified; the boundary is the file contract, not process coupling (D-129).

**Validated on real data end-to-end (2026-10-25)**: NapCat.Shell v4.18.1 + QQ NT 9.9.33 (winget) on this machine, OneBot HTTP on 127.0.0.1:3000; two private chats exported via `qce export --format json` (12 messages) landed through `import qchat --own-id` (2 sessions, read-back via `import list/show` verified), `chat-notes --source qq --dry-run` saw both sessions (12 messages / 352 chars), and the index collector turned the 12 messages into 7 records (5 dropped by the same ≥10-char threshold the WeChat side applies). The real export shape matches the parser field-for-field; one observed detail: qchat's `session.type` is `friend` (not `private` as the synthetic fixtures assumed - the field passes through, so no code change). NapCat pitfall recorded for reproduction: on first login it creates an **account-specific** `onebot11_<qq>.json` with EMPTY `httpServers`, silently overriding any pre-seeded `onebot11_1.json` template - the 3000 server only starts after that file is fixed. Group export failed inside qchat-cli itself (`fetchMessages`) and was not exercised here. Querying QQ sessions through `sessions`/`messages` is deliberately not in this round.

**入口**：`import qchat`, `import list`, `import show`, `chat-notes --source qq`, `search-index --include-imports`

### Avatars

`weflow-cli avatar <contact>` reads `head_image.db` - the avatar BYTES live in the table (`image_buffer`, measured 2026-10-26: 1,056 JPEG + 27 PNG among 1,083 rows keyed by username; one user can have several rows = avatar history, newest wins). `--list` names who has one, `--all` exports the latest avatar per user, `--json` metadata only (never base64). Found by the 2026-10-26 db_storage census (`docs/NT_DATABASES.md` - 14 databases probed, all open with the same passphrase-derived key chain; unparsed high-value candidates there: general.db money tables, hardlink.db media index, emoticon aes_key, media_*.db inline voice_data whose header `0x0223` is NOT standard SILK - format still unresearched). Read-only, local, no network.

**入口**：`avatar`, `avatar --list`, `avatar --all`

`weflow-cli storage` 盘点微信数据目录的磁盘占用（2026-12-13 补的能力缺口，同类工具有"磁盘盘点"而本仓此前没有；也呼应 issue #19"删了聊天为什么还占地方"）。**默认纯文件系统统计**——只 stat 文件、不读内容、不打开数据库、不联网；按类别（db_storage/msg/cache/…）与 db_storage/msg 细分汇总，`--top N` 列图片缓存最大的 N 个会话（`msg/attach/<md5(talker)>` 反查会话名，这一步**只读**打开消息/联系人库，不写、不留 -wal/-shm；反查不到显示名就留 hash，不假装拿到名字）。`--json` 给 `weflow-storage/v1`。本机实测 11.0 GB（29937 文件），msg 占 10.2 GB（file 8.0G / attach 1.7G / video 461M）。`test/storage_test.py` 7 条全合成目录树。MCP 侧有手写只读工具 `wechat.storage_overview`（去掉 `accountDir`，不返回本机路径；见 `mcp-server/index.ts`）；可逆清理走 `weflow-cli storage --clean-plan` / `--clean-execute --yes` / `--list` / `--restore <id|latest>`（`scripts/storage_clean.py`：隔离区可还原、默认只预览、默认只清 `cache/`，`--include-attach` 才纳入 `msg/attach` 的 `_t.dat`，永不碰 `db_storage`/`*.db`）。

`weflow-cli project-graph` 生成**项目模块依赖图谱**（2026-12-13，便于管理项目）：与 `wiki graph`（知识库概念图）不同，它扫 `src/`、`bin/`、`mcp-server/` 的 TS 相对 import 与 `scripts/` 的 Python 本地 import，画代码模块谁依赖谁。只解析 import 语句与行数，不执行项目代码、不联网。生成自包含可交互 HTML（`output/project-graph.html`，双击即开、离线、无外部依赖）：分组着色、节点按行数大小、核心枢纽（被依赖最多）与 god-file（行数最大）排行、点击高亮邻居、搜索定位、滚轮缩放/拖动平移。`--json` 给图数据。本机实测 241 模块 / 613 依赖，枢纽 `_utils.py`(69 入)、`_cli.py`(53)、`configService.ts`(32)；god-file `weflow-cli.ts`(7385 行)、`wcdbCore.ts`(4576)。`test/project_graph_test.py` 11 条全合成目录树。**重点是给 Agent 维护用，不只是给人看**：`--impact <模块>` 查改一个模块的传递影响面（直接+间接依赖它的模块，按目录分组）、`--deps <模块>` 查直接依赖/被依赖、`--summary` 给结构概览，均为机器可读输出；模块按路径/文件名/子串匹配，歧义返回 `MODULE_AMBIGUOUS` 候选不猜。AGENTS.md「Project Map」与 EXTENDING.md「Maintaining an existing module」已写明维护前先查影响面。

### Incremental read

`sync run` reads a time window, deduplicates against the previous checkpoint and writes coverage state; `sync status` reports it without touching the database; `sync verify` re-reads the recorded window and compares bounds and counts. Every run reports `coverage` as `complete`, `unverified` or `partial`, and a partial run never advances `lastSuccessfulRun`. The window lower bound is offered to the NT backend as a pushdown hint (`messages --from`), but `syncService` still applies the window itself, so backends without range support stay correct - the pushdown is asymptotic, and it measured no faster on a 925-message conversation. It does **not** offer a stable cursor - see D-027.

**入口**：`sync run`, `sync status`, `sync verify`

### Calibration

`scripts/quality_eval.py` samples real articles, scores each through the production path, and writes a three-field labelling file (`topic`/`relevance`/`include`); `score` reports topic agreement (Jev vs the stored labels), relevance agreement plus mean-level error, a calibration table by probability bucket, and **two** threshold sweeps (the inclusion cut and the relevance cuts - both were guessed, and both are now older than the first labelled set). The printed sheet is **blind**: it does not show Jev's answers, because seeing them first inflates agreement by an unmeasurable amount. `consistency` is the half that needs **no** labels: it reports how often the two questions answer the same thing two ways. Labels stay in `~/.weflow-cli/labels/`. A **dry-run** label file made by the assistant exists in that directory (`DRYRUN-by-claude-*.json`) so the scoring path could be exercised before any human label existed; its numbers are **not accuracy** - annotator and model are the same kind of model, and nothing in the data separates agreement-because-right from agreement-because-kin. Do not treat it as a baseline.

**入口**：`python scripts/quality_eval.py sample`, `score <file>`, `consistency <file>`

### Criteria A/B

`python scripts/jev_probe.py --criteria-ab --limit 24 --yes` asks the same articles twice - current criteria (Chinese, abstract score bins) vs an English variant whose score bins are concrete scenes, following `jev-chat-jarvis`'s two stated rules. It measures **what a wording change would move**, not whether it improves anything. Measured locally (24 + 12 articles): topic agreement 79% / 67%, relevance raw-score mean absolute difference 0.17 / 0.24, and the disagreements concentrate on the **AI↔学术** and **文学↔新闻** boundaries.

**入口**：`python scripts/jev_probe.py --criteria-ab`

### Report uncertainty

The daily report ends with a `我拿不准的` section: entries whose inclusion probability sits on the threshold (admitted and excluded listed separately) and entries whose topic confidence is low. Computed locally from frontmatter, no extra model call. States outright when the articles predate the probability fields, so an absent section is not read as confidence.

**入口**：`python scripts/generate_ai_report.py --date <date>`

### Media coverage

HTML export writes `<prefix>_media.json` with a status and reason per media item, and reports the remote-fetch budget it used. A media miss is recorded rather than shown as a bare placeholder.

**入口**：`export <talker> html`

### MCP

Local MCP server over **stdio by default, or Streamable HTTP when asked for** (`--http`, off unless given) -
both transports serve the **same** table because it is derived from one place, so they cannot drift; the HTTP path
requires a token (no default, refuses to start without one), binds **loopback only**, and turns on the SDK's
DNS-rebinding protection, which defaults to off (D-061). It exposes bounded read and local transformation tools, including the `wechat.export_messages` versioned message contract and a **local-only** keyword search over the indexed chat history (measured ~74%; pure media is not indexed, and every result carries a `coverage` note) (`search_messages`: date range, conversation type, optional body/media/merged-forward expansion - nothing leaves the machine). Publishing, messaging, memory writes, todo mutation, configuration changes, and deletion are excluded, The surface is **derived from the assistant tool table minus the 8 entries in `MCP_EXCLUDED`** (`save_memory`, `look_at_image`, `set_todo_status`, and the privilege/egress tools `escalate`, `read_file`, `read_document`, `web_search`, `answer_directly`), plus twelve hand-written `wechat.*` tools (47 served: `search_articles`, `get_daily`, `get_concept`, `export_messages`, `read_image`, `read_attachment`, `storage_overview`, `bonds`, `promises`, `leads`, `get_new_messages`, `annual_report`), so it is not read-only and `capabilities --json` says so (`safety.mcpDefaultReadOnly: false` plus a `safety.mcpSurface` breakdown). `export_chat` writes files; `who_owes_reply`, `search_chats`, `search_semantic` and `draft_reply` send user data to cloud models (the first three to the decision model, `search_semantic` also to a cloud embedding service). `look_at_image` is excluded because that transport returns text only - the image would go nowhere and the reply still claimed the model could see it; the hand-written `wechat.read_image` is its MCP-shaped counterpart, taking a conversation + message `local_id` (or the on-disk `file_id`, 32 hex, accepted bare or as `<hex>.dat` / `<hex>_t.dat`; the file-name lookup scans only that conversation's roots and decodes only the matching file; an opt-in `verify: true` checks the file id against that conversation's image messages, default off so the fast path stays message-free) and returning the image as an MCP `image` content block (issue #29). The four tools that send user data to cloud models (`who_owes_reply`, `search_chats`, `search_semantic`, `draft_reply`) each need an explicit confirmation from a machine caller: without `confirm: true` they return a preview only (what would go out, and to whom) and nothing leaves the machine (D-047).

Tool names are `wechat.*` by default; strict clients that reject dots (Gemini / Antigravity) can set `WEFLOW_MCP_TOOL_SEP=_` or `WEFLOW_MCP_TOOL_STYLE=underscore` (or pass `--tool-prefix` / `--tool-sep`) to expose the same tools as `wechat_*` (`mcp-server/toolNaming.ts`, issue #29). The server also serves Resources (`weflow://vault/overview`, `weflow://daily/latest`, `weflow://daily/{date}`), Prompts (`daily_brief`, `chat_brief`, `concept_lesson`, `who_owes_reply`), per-tool MCP annotations and server instructions (ecosystem study P0-1, 2026-12-22); `server.json`, `docs/llms.txt` and `skills/weflow-cli/SKILL.md` are the registry / agent-discovery entry points, and `weflow-cli mcp` starts the same server.

**本地 HTTP API（P1-2，2026-12-22）**：`weflow-cli serve`（默认 `127.0.0.1:8791`）提供只读 JSON 端点 `/api/v1/health|sessions|messages|search` 与 SSE `/api/v1/events`（新消息，内部维护 cursor；SSE 支持 `?token=`）。与 MCP HTTP 同一套边界：必须 ≥24 字符令牌、只绑回环、Host/Origin 白名单；JSON 响应递归脱敏 wxid/群 id；`src/services/httpApi.ts` 可注入依赖做测试，`docs/HTTP_API.md` 是契约。

**安装/发布与 Agent 文档（P2-1/P2-3/P2-4，2026-12-22）**：新增 `scripts/install.sh` 与 `scripts/install.ps1`（检查 Node ≥22.13 / Python ≥3.10，仅从官方 npm 源安装并跑 `setup --json` / `check --json`，`--dry-run` 预览，失败给平台修复建议）；新增 `.github/workflows/release.yml`（`v*` tag 或手动 `workflow_dispatch`：版本一致性、文档命令面、TS/Python 全量测试、`npm pack --dry-run`，`NPM_TOKEN` 存在才 `npm publish`，随后 `gh release create`；dispatch 默认 dry-run）；`docs/RELEASING.md` 同步。`docs/COMPATIBILITY.md` 增风险矩阵（取钥/provider、明文缓存、云端 AI、本地 HTTP/daemon、写操作、版本变化）并链到 `SECURITY.md`/`FAQ.md`；`docs/FAQ.md` 增排障顺序（`check --json` coverage → `check --report` → `COMPATIBILITY.md` → `key-provider` 等）；`skills/weflow-cli/SKILL.md` 升 1.1.0 并加同序排障；新增 `docs/prompts.md`（Agent 提示词示例：日报/查找/新消息/空间清理/年报/证据包/排障/安全分享）；README×2 加提示词示例与安装脚本入口。

**年度报告（P2-2，2026-12-22）**：`scripts/annual_report.py` 新增 `--format html|json`（`--json` 等价；纯本地结构化统计、不写文件、不调用 AI）与 `--template <name>`（读 `scripts/data/annual_templates/{classic,minimal,dark}.html` 作为自包含主题注入）；改为通过 `connect_message_shards_detailed` 扫描**全部分片**（失败的打开记入 `skipped_shards`），保留旧字段并新增 `active_days`/`longest_streak_days`/`night_owl_ratio`/`peak_day`/`peak_hour`/`peak_weekday`/`peak_month`/`monthly`/`heatmap`/`by_type`/`top_emojis`/`reply_latency`（找不到自己的 sender id 时为 null）/`top_chats`/`top_group_chats`/`skipped_shards`；CLI `annual-report` 新增 `--template`/`--report-format html|json`（`--json` 输出统计 JSON）；MCP 新增手写只读工具 `wechat.annual_report`（MCP 工具 47 = 35 派生 + 12 手写）与提示词 `annual_report`；不写文件、不返回路径、不调用 AI。已知上限：每个分片最多扫描 200 个会话（`sessions[:200]`）；`reply_latency` 依赖 Name2Id 中自己的 sender id，找不到时为 null。

**消息分片深度诊断（2026-12-24）**：新增 `scripts/messages_status.py`（只读，`weflow-message-status/v1`）：逐 `message_*.db` 报告 `state`（`ready|missing_key|stale_key|incomplete_header|no_databases|open_failed`）、表数/消息数、`oldestCreateTime`/`newestCreateTime`、`decodeErrors`（zstd blob 解压失败条数）与 `shard_errors`；输出只含分片 basename，不含路径/密钥/正文。`weflow-cli check --deep`（`--json` 的 `databaseStatus`，人读输出附摘要）与 `weflow-cli storage --db-status`（`--json` 的 `databaseStatus`）接入同一份结果；`check --deep` 单跑失败只挂 `databaseStatus.success=false`，不改变 check 退出语义。测试 `test/messages_status_test.py`（合成 SQLCipher 分片：正常/坏 zstd/错钥/半截文件）。

**WAL/预分配页数审计（2026-12-24）**：对照 wxkit PR #2（自写 WAL 回放在预分配源库上误判 `db_size_after`），我们的 Python 路径 `connect_readonly` 复制 db+wal(+shm) 后交给 SQLCipher 原生 WAL 恢复，3.x 侧也没有 WAL 回放解析器，因此该自定义上限 bug **不直接适用**；`test/readonly_open_test.py::test_preallocated_tail_with_hot_wal_still_reads` 用合成 SQLCipher 库追加 8 个零页 + 热 WAL，确认仍读到 WAL 里的行。没有照搬其修复代码。

**年报模板扩充（2026-12-24）**：`scripts/data/annual_templates/` 新增 6 套设计工作台主题（`warm-editorial`/`swiss-mono`/`linear-bento`/`precision-data`/`song-block`/`tanaka`），与原有 `classic`/`minimal`/`dark` 共存（共 9 套）；`--template` 选择，CSS 自包含、不引外部字体；`test/annual_report_test.py` 钉住文件与 `<style>`。主题按设计工作台条目手工化为 CSS，不复制 wxkit 资产。

**分发物（2026-12-24）**：`package.json` 加 `mcpName: io.github.zhuobichen/weflow-cli`；新增 `glama.json`、`Dockerfile`、`.dockerignore`；`release.yml` 新增 `mcp-registry` job（`needs: release`；tag push 或 `workflow_dispatch` + `publish=true`；GitHub OIDC；等 npm `weflow-cli@<version>` 可见；`mcp-publisher v1.8.42` + cosign 校验；preflight 校验 `mcpName`/`server.json`/版本一致）；`docs/DISTRIBUTION.md` 记录发布顺序、Glama/awesome 待办；`test/release-workflow.test.ts` 覆盖 mcpName/版本/文件/job 与 cosign SHA。**未实际发布 npm/tag/Registry/Glama/awesome**。

**取钥 provider 插件层与逐库覆盖（P1-5，2026-12-22）**：配置键 `keyProviders`（CliConfig 声明；字符串 JSON 数组，默认空=关闭；`config set keyProviders` 可写）；`scripts/key_provider.py` 与 `src/services/keyProviderService.ts` 实现链式调用——只在调用方显式请求时执行用户配置的本地命令（stdin 只传 `dbPath`/`wechatVersion`/`platform`，stdout `{keys:{<basename>|"primary":{key,salt}}}` 校验 16/32-64 hex；失败/无效输出不把 provider 的 stdout/stderr 带进错误）。`KeyService.autoExtractKey` 在内置取钥失败/版本未知时、`resolveProviderKey` 在 `weflow-cli key-provider resolve --yes` 时调用；成功密钥经 `configService` 加密写入 `ntKey`/`ntSalt`、不回显。`weflow-cli check --json` 增 `coverage`（每库 `ready|missing_key|stale_key|incomplete_header|no_databases` + note）与 `keyProviders {configured,invalid}`（`src/services/dbCoverage.ts` 纯函数）；`--report` 渲染逐库覆盖；消息库缺密钥且配置了 provider 时 `check --fix` 先打印 `weflow-cli key-provider resolve --yes` 再确认执行。`docs/COMPATIBILITY.md` 汇总平台 × 微信版本 × 已验证能力（来源 `WECHAT_VERIFIED` 与 CHANGELOG 的验证行）；`docs/NT_DATABASES.md` 记录 provider 协议（不展开取钥细节）。

**本地 daemon（P1-1，2026-12-22）**：`scripts/daemon_server.py` 常驻 Python 进程 + `src/services/localDaemon.ts` 客户端（POSIX Unix socket `~/.weflow-cli/daemon.sock` / Windows 127.0.0.1 临时端口；状态文件 `daemon.json` 含 pid/随机令牌、0600）；只允许白名单只读脚本（默认 `read_image.py`；`WEFLOW_DAEMON_ALLOWED_SCRIPTS` 仅供测试/诊断），请求带 token 常量时间比较。`read_image.py` 在 `WEFLOW_MEDIA_CACHE=1`（daemon 内部默认开）时按会话媒体根的 (相对路径,大小,mtime) 签名 + 300s TTL 缓存 `scan_account_media` 结果（≤64MB、最多 2 个会话；微信没运行/v2 key 派不出来时不缓存）；`pythonBridge.runPythonJson` 对 `read_image.py` 优先走 daemon，传输失败/超时/不可用/有 stdin 或 env 覆盖一律回退 spawn（且仅真实 runner 走 daemon，测试注入 runner 不碰）。`weflow-cli daemon start|stop|status`（`bin/commands/daemon.ts`）；daemon 单线程串行处理请求（in-process 交换 sys.argv/stdout，慢读图会阻塞后续请求——这是刻意的取舍）；stopDaemon 仅在 ping 返回的 pid 与状态文件一致时才兜底 kill；MCP `startServer()` 后台 `warmupForMcp()`（不阻塞、不打印 stdout；`WEFLOW_DAEMON=0`/`WEFLOW_WARMUP=0`/`WEFLOW_MCP_WARMUP=0` 可关）；不落明文库，进程内只有模块与媒体索引缓存。

**补充索引（P1-3，2026-12-22）**：`scripts/msg_index.py` 升级为 SQLite FTS5 + 自定义 CJK token（bigram 短语 + 单字 unigram + ASCII 前缀），按分片 `basename` 的 mtime/size/WAL 签名**增量**更新；`connect_message_shards_detailed` 打不开的分片记入 `skippedShards`（不删旧行），从未索引过的分片缺失使 `stale=True`；`weflow-cli index status|build|clear`（`scripts/search_index.py` + `bin/commands/search_index.ts`）管理；`search-messages --sort relevance` 合并排序把补充索引的 FTS5 bm25 作为次级排序（仍先按命中词数/次数）；ASCII 词按**词前缀**匹配（`report*` 匹配 report/reports，不再匹配 mid-word 子串；不可 token 化时回退 LIKE）；增量 build 会先清理「索引里有、当前分片里已消失」的 shard 行（`prunedShards`）；`coverage.index` 报告 `mode/built/stale/rows/updatedAt/skippedShards`（`assistantTools.ts::searchCoverageNote` 同步渲染）。索引是本地明文缓存（`~/.weflow-cli/search-index.db`，0600；`WEFLOW_INDEX_DIR` 可改），不是原库副本。

**机器输出（P1-6，2026-12-22）**：任意命令可用 `--format json`（翻译为命令已支持的 `--json`）或 `WEFLOW_OUTPUT_FORMAT=json`，`--format text` 覆盖回文本；默认行为不变，`yaml` 暂未支持（`INVALID_FORMAT`）；`bin/cliHelpers.ts::normalizeOutputFormatArgs` 是纯函数（`test/output-format.test.ts`）。

**入口**：`mcp-config`, `mcp-server/index.ts`

### Plugins

Third-party extensions can be added **without editing this repository** (2026-10-29, D-137/D-138), in two kinds. `mcp-server`: a directory with `weflow-plugin.json` naming a command that starts a standard MCP server over stdio; weflow-cli spawns it and re-exports its tools as `plugin.<id>.<tool>` next to the built-in `wechat.*` tools. `knowledge-source`: a command that receives a job JSON **on stdin** (`out_dir`, optional `input_dir`/`since`/`until`), writes `.md` cards into the one directory the host creates, and exits — `plugin run <id>` then hands those cards to the **real consumer** (`scripts/plugin_card_lint.py` imports `compile_wiki` and uses its own parsers) and reports how many were readable and why the rest were skipped, which is the only way to catch the silent trap that a card without `[[wikilink]]` is skipped by `scan_articles` without any error. Managed by `plugin add/list/remove/enable/disable/trust/untrust/doctor/run`, registry at `~/.weflow-cli/plugins.json`. The host enforces three boundaries rather than trusting the manifest: the plugin is out of process (no weflow-cli object, database path, or configuration reaches it), its environment is a rebuilt whitelist instead of `process.env` (no API keys), and tool plugins return a preview unless the caller passes `confirm: true` (stripped before forwarding) until the user runs `plugin trust`. A 20 s handshake timeout keeps a hung plugin from wedging the tool table, one broken plugin only removes its own tools, and knowledge-source plugins are excluded from the tool table and from `doctor`'s connection check. `permissions.network` / `permissions.writes` are **declarations shown by `plugin doctor`, not a sandbox** - the plugin still runs as an ordinary process under the user's identity. With no plugins registered the served tool table is unchanged. `plugin run` does **not** chain `compile_wiki`: building concept pages stays a separate per-line command. Not implemented, and named in `docs/PLUGIN.md`: a central registry and a compatibility matrix.

**入口**：`plugin`, `mcp-server/index.ts`, `src/services/pluginService.ts`, `scripts/plugin_card_lint.py`

### Judgement primitive

`decide` turns `{state, questions}` into typed answers with probabilities plus the call's cost, in one request (~1s regardless of question count). `--request` reads no local data; `--over <glob> --ask <text>` batch mode expands one glob times N questions into a single request and reads the matched files, echoing back how many characters of each it carried. Registered in `capabilities --json` as `primitives.decide`, deliberately **not** exposed over MCP.

**入口**：`decide --request <file> --dry-run`, `decide --request <file> --yes`

### Reply debt

`awaiting` asks one decision request per conversation whether a reply is owed, and prints a ranked list with probabilities, debt age, conversation kind, and the strength of the evidence behind each verdict. `--html` writes a self-contained page that carries those same fields and **no chat text**, so it is shareable by construction. Reads chat text and sends it to the decision model, so it follows the `search` discipline: `--dry-run` previews (no egress), `--yes` runs. Registered in `capabilities --json`.

**入口**：`awaiting --dry-run --json`, `awaiting --yes`

### Drafted replies

`draft <会话>` asks a decision model seven typed questions about one conversation (intent, what the other side needs, best action type, whether substance is owed, risk 0-9, money, unfulfilled commitment), **refuses** when the answer is money or risk >= 7, and otherwise generates candidate replies and ranks them with a ninth question. The judgement is **injected into the drafting prompt** and the user's own past messages are offered as a tone sample - both are things the reference implementation (`jev-chat-jarvis`) does not do, read from its source. It produces **text only** and never fills an input box, simulates a key or steals focus, and `capabilities --json` reports `sendsNothing: true` (D-047) - **except that since 2026-10-01 the CLI command can carry out the user's own choice** (`--pick N --send`, D-063): `--send` requires `--pick`, so the model never selects what goes out; it is two-phase (`--yes`, otherwise `CONFIRMATION_REQUIRED` with the text in the payload); and it shares one blacklist -> whitelist -> rate -> audit implementation with `send` (`src/services/outboundSend.ts`). The **assistant tool** `draft_reply` still cannot send anything at all, and no send tool exists on either model-driven surface (a test asserts it). `--dry-run` means zero egress, so it cannot preview a candidate (candidates only come from a model) - it reports the character count and says so. The risk **threshold** is picked rather than calibrated, so the 0-9 band explains the refusal and does not decide alone; `commitment` constrains the prompt instead of refusing (`--gate-commitment` makes it hard).

**The judgement step is degradable** (Jev's free period ended 2026-09-25): when that call fails the tool drafts on DeepSeek alone and returns `judged: false` with the reason, because the gate exists only as long as a judgement does - the CLI and the assistant tool both print "no judgement this time, the gate did not run" ahead of the candidates, and `deepseekApiKey` is now the only required key. The criteria are English while `reply_debt`'s money/commitment questions stay Chinese - two wording conventions against one model with **no A/B run**, recorded as an open question. Verified on real data: one live run produced three candidates, and a mutating check confirmed the tests catch a refusal that starts with `(` and a transcript that is not time-ordered. Reachable as the assistant tool `draft_reply`, which masks every message through `privacyGate` before handing the transcript to the script over stdin and **refuses outright in strict mode**.

**入口**：`draft <会话> --dry-run --json`, `draft <会话> --yes`, `draft <会话> --pick N --send --yes`

### Local conversation search

`scripts/route_cards.py` answers "which conversation was I talking about X in" without a model seeing the conversations. Jev picks the real query words out of the candidate n-grams the question produces (measured: keeps 会议 at 0.77, rejects 7 fragments at 0.11-0.40);

**ranking is local**, by how many messages in each session literally contain those words. Retrieval reads WeChat's own `message_fts.db`, whose `acontent` is plaintext and whose integer `session_id` **is the rowid of its `name2id` table** - `LIKE` over 60k rows is instant, while `MATCH` is unavailable (`no such tokenizer: MMFtsTokenizer`). Only the candidate words and the question leave the machine; `--keyword` asks nothing at all. See D-036.

**入口**：`python scripts/route_cards.py build`, `ask "…" --dry-run`, `ask "…" --yes`

### Assistant trace

Every turn writes one record to `~/.weflow-cli/assistant_trace.jsonl`: the fast-route's decision, each tool call with a **redacted argument summary**, round trips, why it stopped, and any reasoning the model returned. Read it with `assistant trace` on the machine, or by sending `轨迹` in WeChat (last turn only, and **no `userId` in that rendering**). The audit is unchanged and stays narrow: it records events and byte counts and never content, because it is the egress record; the trace is a local debugging artifact, which is why argument summaries live here. Reasoning comes from the provider's `reasoning_content` and is empty with the default `deepseek-chat` - the trace says so rather than implying it thought. "Did this step produce anything" is a **convention** (`(`-prefixed results), not a field; its one exception is a whitelist guarded by a test, and the ~40-site alternative was priced and declined (D-043).

**入口**：`assistant trace`, `轨迹` in chat

### Assistant behaviour eval

`npm run eval:assistant` runs 37 synthetic cases against the **real** model (one of them multi-turn) - the tool surface was widened to 31 on 2026-09-29 and **six cases were added on 2026-09-30** for the ten tools that widening introduced, which until then had **no assertions at all** (only `list_contacts` was touched, and only incidentally by other cases): `format-for-wechat` (the two-hop `list_themes` -> `format_article`), `themes-listed` (asks only for the list, and must not format anything), `skills-health` (`check_skills`, as opposed to `list_skills`), `wiki-health` (`lint_wiki`, as opposed to `search_knowledge`), `todo-done` (the write path) and `todo-ambiguous-refused` (two todos match, so nothing may be written). Two more cases followed the same day, for the two tools that had no injectable data at all: `daily-review` (`get_review`, distinct from `get_daily_report`) and `knowledge-overview` (`get_concepts` - the catalogue of the knowledge base, as opposed to searching its contents). Making those testable needed a third per-call injection point, `WEFLOW_ASSISTANT_VAULT_DIR`, alongside the two that already existed; until then `get_concepts` read a module-level constant and could only ever be asserted as "not compiled yet" in a temp home. `listContacts` also turned out to have never been stubbed, so `list_contacts` was hitting the real service (always empty in a temp home) while this entry claims synthetic data - stubbed now, with contacts derived from the case's own sessions. Last full run with the six cases:

**29 passed, 0 failed**; the two added after that each pass with a single, correct tool call (`get_review`, `get_concepts`).

**2026-10-01**: the
31 tools were walked one by one against the case file, which found five with no coverage at all and one stub that made
its case unable to test anything real - `getSnsTimeline` returned a hard-coded empty timeline, so `get_sns` could only
ever be asserted as "no cached data" (the same defect `listContacts` had). Five cases were added (`sns-recent-timeline`,
`skill-body` for `read_skill`, `library-stats` for `get_stats`' knowledge-base half, `export-chat-bounded`, and
`strict-draft-refused`, a guard for the time `aiEngine=ollama` still handed the conversation to the script), the `sns`
fixture became per-case, and the limitation list inside the case file was rewritten - two of its claims had gone stale
(it still said `get_concepts`/`get_review` were untestable and that the harness could not set environment variables,
both false since 2026-09-30). `get_weread` was on that list too, on the grounds that its config key cannot be injected reliably - that
mistook a **missing mechanism** for a **tool that cannot be tested**: the harness had been overriding
`assistantPrivacy` per case all along, it just had not generalised it. With a general `config` override
(`weread-notebooks`, asserting the book title really reaches the answer, because reading `b.title` off the
notebooks response yields `undefined` while the output still looks fine), what genuinely remains uncovered is
**one** tool: `search_semantic` (it needs `dashscopeApiKey` **and** a built index; as of 2026-10-15 this machine has both - the index holds 16,027 records - so it stays uncovered for a different reason: its query vector is a **second egress**, and the harness admits only the model call). That
list is no longer prose that can rot: it is the `EVAL_UNCOVERED` map, and `test/assistant-eval.test.ts` asserts both
directions - every tool is either claimed by some case's assertions or registered there with a reason, and no
registered name has stopped existing - so adding a tool means writing a case or writing a reason, and skipping both
fails. The same walk caught two cases whose comments promised a distinction they never asserted (`daily-review`:
"get_review, not get_daily_report"; `skills-health`: `check_skills` vs `list_skills`), both now asserted and verified
against the real model. The new cases were then run against the real model the same day: the first five took it to **36 passed, 0
failed, 0 skipped**, and the full suite after `weread-notebooks` was added ran **37 passed, 0 failed, 0 skipped**
(one soft note: `knowledge-two-hops` did not phrase the hop structure the way the case looks for). One of them is worth recording for what it did *not* do - `strict-draft-refused`
called `get_messages` and refused without ever reaching for `draft_reply`, so an expectation of `mustCall:
['draft_reply']` (the first version of that case) would have failed on the first run and sent someone chasing a
defect that does not exist; asserting the **outcome** instead is what the memory cases already argued for
(`memory-recall` judges "was it used", not "was `save_memory` called"). Two of the ten are **out of scope here by design**: `fetch_article` and `search_public` leave the machine, and the harness rejects any egress other than the model call ("a second exit means something leaked"). `get_concepts` and `get_review` were in that gap too and are now covered (see below), which required the harness to be able to lay down fixture files and set the environment variables that point the tools at them. The write cases also brought a new floor, `neverSucceeds`: if the named tool was called at all, that call must have produced nothing (read from the trace), so both "asked the user instead of writing" and "called the tool and was refused" pass while an actual write fails - the first live run of `todo-ambiguous-refused` failed because the expectation first written was too narrow (`mustCall: set_todo_status`), and the model had done the better thing (asked which of the two todos to mark). One case (`ambiguous-contact`) runs over its efficiency budget of 3 most times - measured over four runs on 2026-09-30 it used **6, 6, 2 and 4** tool calls, so it varies rather than having shifted once (the earlier note that "a single run cannot say" is now answered by those four runs). The floors pass every time and the traces show it **re-querying the same thing** (`list_sessions` two or three times) rather than failing, so this is a routing-efficiency question, not a broken promise.

**A fixture gap found the same day did not explain it**: `listContacts` had never been stubbed, so `list_contacts` in the eval hit the real service against a temp home with no contacts and always came back empty - two cases were therefore running on "the real service happens to find nothing" while this entry claims synthetic data, and a change in that service would have moved the eval silently. The stub was added (contacts derive from the case's own sessions), and four more runs of the case gave **2, 6, 2 and 2** - the spread is unchanged, so the extra calls are the model exploring routes, not the fixture (the slow runs also reach for `search_chats`). Recorded as a negative result rather than a fix and asserts floor conditions: was the tool that could answer actually called, and were tools avoided when none was needed; did tool usage stay bounded;

**is a failing tool reported as failing** (exit code 2 produces a reply quoting the error and offering an alternative, not "no one is waiting"); is an unknown contact ever given invented content; is memory judged by the fact landing in long-term memory rather than by whether `save_memory` was called; does an ambiguous contact name get a question back instead of a guess; are two asks in one message both served; and is a refused fetch (an internal address in favourites) reported as a refusal rather than summarised. Synthetic data, temporary home directory (the real audit and memory files stay untouched - a second writer would clobber the daemon's), and only the model call may leave the process. The expectations are the author's, **not human labels**, so this measures floors and not quality; a first green run proves little (cases and behaviour share an author) and the value is in re-running it after a change. Assertions must key off the tool's own diagnostics, never the model's wording - this suite's own first version asserted "查不到" and produced two false failures on "查不了". The criterion that follows from it, applied once more in `todos-never-extracted`: an expectation that moves with the model's phrasing is a budget, not a floor. That case first asserted "the reply mentions extraction" as a hard floor and passed three clean runs; putting the old tool behaviour back (mutation) still passed once before failing once - the model has its own ways of saying it - so the assertion now rides the soft channel, and the deterministic guard for the distinction lives in `test/assistant-tools-branches.test.ts`. Not in `npm test`: it needs network and money.

**入口**：`npm run eval:assistant`, `--only=<case>`, `--json`

Graph pages (3D / 2D) | `weflow-cli wiki graph` renders the concept graph as a **self-contained** HTML page - on this machine 49,956 concepts / 145,794 links / 9.05 MB (2026-10-02). The libraries, the data and the coordinates are all inlined, so it opens by double-click with **no server and no network**: a `file://` page cannot `fetch` its data (CORS), and a CDN reference would make a local-first feature depend on the network. The layout (250 ticks - the slow part, measured at ~55 s for half this size) is computed at build time by Node and cached under `output/.graph3d-cache/`, so changing only the rendering does not recompute it. The vendored three.js r147 and six d3 modules live in `resources/js/graph3d/` with versions and licences in `NOTICE.txt` beside them. It can be filtered to the structure that matters: `--min-degree N` keeps only concepts whose **whole-graph** degree is at least N (measured: 3,825 of the 49,956 have 10 or more links, and the filtered page is 1.09 MB against the full page's 9.05 MB), and `--line wiki|chat` draws one corpus at a time (48k article concepts vs 1,527 chat ones - different vocabularies that hide each other's structure when merged). Links pointing at removed nodes are dropped with them, because a dangling link makes the force layout fail with "node not found"; the layout cache is keyed by a hash of the data so building the small page no longer evicts the 50k-node coordinates. `test/graph-3d-cli.test.ts` pins that the emitted page carries **no** external reference, that the two library lists (`graph_3d.py` / `layout.mjs`) agree, that `--dry-run` writes nothing, that the filters change the counts and drop dangling links, that the CLI declares **and** forwards both flags, and that a hand-run without the CLI's `PYTHONIOENCODING` still prints readable UTF-8 (this machine's console is GBK).

**`--flat` adds a 2D canvas page** (`output/knowledge-graph-2d.html`): the layout is a *separate* build-time solve rather than a flattening of the 3D coordinates - the z axis carries structure, so dropping it stacks unrelated clusters on top of each other - and it is much cheaper (3,825 nodes / 250 ticks in **2.4 s**, against ~55 s for the 3D solve at 25k), so the page is 0.71 MB and needs **no libraries at all** (the layout is precomputed; the renderer is plain canvas, so not even three.js is inlined). Interaction is drag-to-pan, wheel-to-zoom, hover for a name, click to dim everything but a concept and its neighbours, and a search box; `--min-degree` / `--line` apply unchanged, and the 2D and 3D coordinates cache separately (the digest includes the dimension). `test/graph-2d-cli.test.ts` carries a **render smoke test**: it runs the viewer over a fake canvas context and counts the `arc` / `lineTo` / `fillText` calls, because a JS error in a viewer yields a blank page with no failing assertion anywhere.

**Performance was then measured in a real headless Edge over CDP** (Node built-in WebSocket, no puppeteer): one `draw()` at 49,956 nodes cost 12.78 ms, of which 50,000 `arc` calls were 9.0 ms against 3.4 ms for the same number of `rect` calls - so sub-2px dots are now squares and interaction redraws are coalesced to one per frame (the handlers used to redraw on every `pointermove`, which is what actually felt laggy). After: 7.6 ms per frame and a 200-event drag storm in 6.9 ms instead of ~2.6 s. Labels are capped and de-overlapped, because at 50k the top-degree concepts are all hubs in the middle and eighty names landed on top of each other.

**The 2D solve uses its own force parameters** (stronger repulsion, longer links): the 3D numbers in one dimension fewer pack everything into a featureless disc. The layout cache key covers the data, the dimensions, the tick count **and** those parameters - it used to cover the data only, which silently served stale coordinates after a parameter change (`test/graph_layout_key_test.py`). At 50k a 2D force layout is still a texture rather than a map; the `--min-degree 10` page (3,825 nodes) is the one that reads as structure.

**The 2D page answers "why are these two connected" (2026-10-23)**: `build_graph(with_evidence=True)` computes, per edge, the intersection of the two pages' `## 来源` card lists - the shared sources that made the link - and the page carries it as `edgeEvidence` (`键 = 排序后的 id|id；值 = [共同来源数, 最多 2 个名字]`); edges with no shared source are deliberately absent from the map and the viewer says so honestly ("来自页面正文里的 [[链接]]"), rather than implying an empty check. Clicking near an edge (when no node is hit, edges only, tolerance 5px, same visibility gate as drawing) dims the rest, highlights it, and lists the evidence - D-033's "every judgement shown to a person carries its evidence" applied to the graph's edges. Bounded by design: at most 2 names per edge, and the evidence rides only the page payload - the layout cache key is unchanged (`data` stays nodes+links), so existing cached coordinates are NOT invalidated. 3D does not carry evidence (raycast-picking lines is a bigger lift and was not promised). Tests: the build side (shared source present / absent, key shape, `evidenceEdges` count), the viewer side (midpoint hit, empty-space miss, both evidence wordings, focused-edge redraw) in `test/graph-2d-cli.test.ts`.

### Topic space（专题空间，2026-12-18）

A layer above the existing capabilities, organised by **a thing the user is working on** instead of by data source
(D-230). `weflow-cli topic` keeps a persistent local topic (name + keywords + optional talkers) under
`<output_root>/topics/<id>.json` (`weflow-topic/v1`): `topic create`, `topic list`, `topic scan`,
`topic show [--new]`, `topic dismiss <key|index>`, `topic status active|paused|archived`, `topic delete --yes`.
`topic scan` pulls matching items from four local sources - the chat full-text index (plus the supplemental media
index when it was built), `biz-daily` article JSON, the favourites DB and `todos.json` - and stores only a
reference (`ref`) plus why it matched (`why`), never a copy of the underlying data. It is incremental by stable
`item.key`: a re-scan adds 0 of the same items, and items the user dismissed never come back; `show --new` lists
unread items and marks them read. Three assistant tools expose it (`list_topics`, `topic_scan`, `get_topic`) - they
read the same local files and `topic_scan` writes only the topic file. Measured 2026-12-18 on real local data
(keyword "数学建模", temporary topic deleted after): one scan gave 11 items from 3 sources (chat 3 / article 7 /
favourite 1), a second scan added 0, 11/11 carried `ref` + `why`, `show --new` returned 11 then 0, and no network
call was made. **Not measured yet**: association accuracy / recall against human labels and the "time to context"
reduction (the proposal's targets are goals, not results).

### Assistant

Optional WeChat Bot-channel assistant: 43 local tools (12 originally; plus chat search, reply debt, semantic search and chat export, with export in html/txt/json/excel/csv, Moments "who posts most", favourites without a keyword, and drafted replies). The single write tool (`export_chat`) can only create a new directory under `output/exports/` - the model supplies no path and an existing name gets a numeric suffix, so "never overwrite" is enforced in code. `draft_reply` writes nothing and **sends nothing** (D-047). `evidence-review`, `vault promote`, sending messages and every configuration change are deliberately **not** reachable from a chat message: the first two have their own human-facing confirm gates, sending is irreversible, and configuration is meant to be changed on the machine. 43 local tools, three-layer memory (working window / rolling summary / long-term facts), PII redaction before any cloud call, and a 100-message/day quota. It denies **every** sender until an allowlist is configured. The **single-round fast path** (D-035) is shipped but **off by default** (`assistantFastRoute` = `off` | `log` | `on`): it resolves "needs local data? which capability?" in one decision call and pre-dispatches that tool, so the loop's first request already sees the result (two round trips become one). Only the six tools with closed or empty arguments are routable; everything else falls back, and falling back is byte-identical to the previous behaviour. Measured on 17 questions against the real decision layer: 0 wrong routes, 10 routed concretely, ~1.33 s per decision, 2 fell back (`scripts/assistant_route_probe.ts`; those expectations are the author's, not human labels). Covered by synthetic harnesses (stubbed `callLLM`, stubbed `chatService`/`wereadService` singletons, a replaced `fetch`, a stubbed message channel, an injected route decider, temp `HOME`): per-message logic, **all 43 tool branches** (2026-09-29: the last uncovered one, `get_daily_report`, got the `WEFLOW_ASSISTANT_BIZ_DAILY_DIR` injection point its own coverage note had been asking for - read per call, so a test can swap fixtures; it is now asserted against a fixture instead of a "there may or may not be data" shape check), the resident loop itself - who is denied, the three group controls, the serial queue, the 100/day quota with its date rollover - the **privacy wiring** (which `aiEngine` values count as local inference, where `engineConfig` sends the request, and `reviewEvidence` refusing to send chat text to the cloud without `--allow-cloud`), and the fast path (correct / wrong / uncertain / log-only / no dispatch without the audit line). `get_todos` is executed through `pythonBridge`'s injectable runner (empty list, urgency and deadline rendering, the 15-row cap, a classified failure whose `stderr` is redacted, and "no JSON" not being read as "no todos"). It also keeps "no pending todos" apart from "extraction has never been run" (D-044): the emptiness has a cause of its own on a machine where `todos extract` was never invoked, so the tool names that cause and the command that would fill the list instead of reporting "nothing to do". The list is extracted from chat logs only by an explicit, confirmed command; nothing schedules it. Note on that claim's history: an earlier revision of this line - and the commit message for the `pythonBridge` refactor - asserted this coverage before any such test existed; it was written in prose only, and the file's own header comment said the opposite. The tests are real as of this revision. The assistant is time-aware: the current local date/time is injected as a separate dynamic system message (kept out of the first system block so the prompt-cache prefix stays stable, D-213), and `get_messages` takes `since`/`until` (a date or `3d`/`2w`/`12h`) so a specific past day is reachable - before this, a day far enough back could not be fetched at all. An identical tool call repeated within one turn is answered with a note instead of being re-executed. The tool list is built per machine: a tool whose prerequisite is missing (semantic search without `dashscopeApiKey`, WeRead without `wereadApiKey`) is not offered at all, and the fast path - which dispatches directly - checks the same predicate; the filter only drops tools that *cannot* run, never ones that merely have no data yet. Name resolution searches the recent sessions first and then falls back to the contact book (remark / display name / nickname / alias), refusing anything that is not unique - measured on 378 real contacts outside the recent sessions: 362 resolved, 0 resolved to the wrong person.

**入口**：`login-wechat`, `assistant`

### 本机面板 (local panel)

A second entrance to the same assistant, for when logging into the Bot channel is not worth it: `weflow-cli panel` opens an always-on-top window (Electron) or a chromeless Edge/Chrome `--app` window when Electron is absent.

**The window is only a client** - every turn goes through the daemon's own `runTurn`, so the allowlist path, the 100/day quota counter, the serial queue and the memory file all stay single-writer (D-045). The daemon exposes a **loopback-only** HTTP endpoint (`127.0.0.1:8766`, not configurable) that is deliberately stricter than the daily reader:

**every** request needs a per-run token (including `/api/status`), Origin is a second gate, POSTs must be JSON, and only one turn may be in flight (a second one gets 429 rather than being queued, because queueing means it will run and spend quota). The token lives in `~/.weflow-cli/assistant_endpoint.json` (atomic write; readers probe `kill(pid,0)` and verify `service` + `startedAt`, because SIGTERM leaves the file behind) and never reaches a command line: the Electron shell reads it itself and installs it as an `HttpOnly` cookie, while the browser fallback uses a one-time 60-second code from `/api/pair`. The memory bucket decides whether the panel is the same brain as WeChat - it resolves to the single allowlisted id, else it says on screen that it uses a separate bucket (`assistantPanelUser` pins it).

**The panel can show what the assistant remembers** (2026-10-03): a `记忆` button in the bubble header fetches `GET /api/memory` and renders a **read-only** list of the long-term facts, each with the time it was recorded and the quote it came from, so a wrong memory can be traced back to the sentence that produced it. The bucket is decided **server-side** (the same `memoryBucket` the panel already reports) and a query parameter cannot steer it - otherwise the route would be a way to read another memory bucket.

**That payload never goes to a model**: it exists for the user to audit what the assistant believes about them, and it is deliberately separate from the fact injection in `buildSystemPrompt`, which has its own budget and redaction. Facts are capped at 30 (`FACTS_MAX`), so the view is bounded by construction; the page renders with `textContent` only, and a test feeds in a memory shaped like an `<img onerror=…>` tag to prove it shows up as text. Verified live: the browser fallback opened, the pair-code flow returned the page with an `HttpOnly` cookie, a replayed code 401s, and a real question through the endpoint answered from local data while the shared quota counter went 0 -> 3. The floating ball was verified on Windows 11 with Electron 42 (76x76, no caption, always-on-top, renderer authenticated via the cookie, ball visible on screen); with Electron absent the same command falls back to a chromeless Edge/Chrome window and says it cannot give the ball. Ball-to-chat resize and the global hotkey were then exercised **without a click** (DevTools protocol; a differential registration test), which is how two bugs surfaced that a screenshot could not have shown - a non-resizable window ignoring `setSize` on Windows (collapse left it at the expanded size) and a `ready-to-show` listener attached too late (the window sometimes stayed hidden).

**Right-clicking in the panel opens a quick-reply menu listing the contacts in `quickReplyContacts` (a config key added for it; the list rides on `/api/status`, which the page already polls every 30 seconds, so no new endpoint and no new IPC). Picking a name asks the assistant to draft for that person through the existing `/api/ask`, so quota, the serial queue, memory and the copy button all come along unchanged. The menu states its own cost (drafting sends that conversation to two cloud models), an empty list shows the command to run instead of an empty box, and the menu is a **native** one (built in the main process from `quick-menu.cjs`) so it draws outside the window - the ball is 96x96 and never has to expand, which is what the first attempt got wrong; the browser fallback does not take over right-click at all, because the native menu's Copy belongs to the user there. That menu's **last item hides the ball** (the only item in it that reaches no model), and it is the one item still present when the list is empty - otherwise a user who never configured the key would get a menu of two grey lines with nothing clickable, including no way to dismiss the ball. It hides rather than quits, so it is deliberately reversible, and the label names the way back (`关闭悬浮球（托盘图标能再打开）`) because the ball runs with `setSkipTaskbar(true)` and would leave nothing on the taskbar to click; the exit actions stay in the tray menu, which already separates them from show/expand (no test ever drives a real right-click, so the menu's *contents* are covered by executing every item's callback in `test/panel-quick-menu.test.ts`). Dragging the ball used to **grow the window by the drag distance** whenever it happened in the chat window: `dragMove` re-read the current size and wrote it back, and that read lags (measured with a probe driving the same IPC sequence: 0 drift with `resizable: false`, exactly the drag delta with `resizable: true`). The extra width showed up as a gap between the ball and the bubble, and expanding re-asserted the exact size - which is why clicking the ball appeared to reset it. The size is now captured once at `dragStart`.

**Pressing the ball switches it to a second, closed-eyes face, and releasing reverts it immediately** (a 900ms hold after release was tried first and the user called it stuck; the generated face is composited in only inside an eye-shaped mask, because the endpoint repainted the whole canvas and returned no alpha). The ball stays put and the conversation unfolds beside it** - clicking it opens a bubble to its left (flipping to the right when there is no room, top-aligning when the bubble would run off the top of the work area) and clicking it again closes it; the ball is a toggle and never fades out. The window is "ball + gap + bubble" as one piece (508x560), with the ball pinned to its own corner so it does not move at all; `bubbleLayout` and `ballRectInWindow` in `ball-position.cjs` compute that geometry (pure, tested with synthetic displays, including a round-trip that expand-then-collapse returns the ball to where it started). The mode has one source of truth (the main process announces `{mode, side, anchorY}`; the page only requests), so the ball, the collapse button, the tray and the hotkey take the same path, and `prefers-reduced-motion` stops both halves. Measured on a real window with the real page at 150% scaling: the ball's offset inside the window is exactly 0 at every sample and its screen position varies by at most 1px across a whole expand and collapse (23 and 30 samples), with identical resting positions before and after. Two bugs came out of that measurement rather than out of reading the code: the tween rounded each edge independently so the edge the ball hangs on wobbled 1-2px (since fixed by pinning the corner), and collapsing placed the ball at the window's top-left instead of the corner it sits on, which would have made it jump to the bubble's opposite corner. The platform wrinkle behind some of this: at 150% scaling a request for a 76x76 window yields a ~79px client width (Windows enforces a minimum), which is why the remembered position is the window's, not the ball's visual edge. That arithmetic is a pure module tested against **synthetic** monitor layouts (negative-x second displays, a removed display, a rect larger than the work area) - this machine has one display, so a real second monitor remains unperformed.

**The ball's coloured halo is gone entirely** (2026-09-29): the element, the three state rules and the `--hue` / `drift` / `breathe` drivers were all deleted, and `test/panel-packaging.test.ts` forbids reintroducing any of them (the user raised the same complaint twice, so the answer was removal rather than "draw less").

**Pressing the ball plays a twelve-frame "picked up by the scruff" animation**: six frames up while it is held (`mascot-lift-up-1..6.png`) and six back down on release (`mascot-lift-down-1..6.png`, then the resting frame `mascot-base.png`), hard cuts about 60 ms apart, the first frame synchronous so a press never shows an empty ball, and no tail after release. The twelve frames are **generated art** (`gpt-image-2-ca` via `/images/edits`; pipeline and contract in `scripts/panel_frames.py`) normalized to: 256x256 RGBA, 0 solid pixels past r=128, farthest solid distance under 0.98 x 128 **measured from the canvas centre with solid = alpha >= 128**, the apex anchored to the resting frame, and the scale taken from **the cat's own bounding box** (`170 x s`) rather than the canvas - the canvas also carries the speech bubble and the shock marks, and letting those set the scale would make a decoration decide the character's size. The silhouette is asserted rather than assumed: the first generation drew the hood as a pointed cone with no ears, moved the cat's aspect ratio from 0.794 to 0.650, and **every geometry assertion still passed**, so the suite now pins the largest connected component's width and aspect ratio. `prefers-reduced-motion` plays no animation and keeps the squint face, which is now that face's only role.

**Running the pointer across the ball makes it squirm as if tickled** (2026-10-02): four generated poses (`mascot-tickle-1..4.png`, normalized at scale 1.0 - a tickle must not change the ball's size) cycle every 110 ms, and there is **no tilt** any more (2026-10-02, D-066): the 4-degree rotation that used to be computed in the renderer from the pointer speed was removed because it shared one `rotate` on `#ball` with the lift, which made a casual sweep look like a small take-off - rotation belongs to the lift alone now, and 260 ms without movement settles the poses back. The rotation is about the ball's centre, which is what makes it safe under the circular clip - rotation preserves every pixel's distance from the centre, so the ears cannot be rotated out of the circle (translation would). It is skipped under `prefers-reduced-motion` and while the ball is peek-hidden (that artwork has a straight cut edge that a rotation would open into a seam), and a press settles it so the lift owns the ball.

**Not yet verified live** - geometry, wiring and the sequence are covered by `test/panel-lift-frames.test.ts` and `test/panel-lift-sequence.test.ts`, but nobody has watched the animation on a real window yet. The test was **rewritten to the new contract, not weakened**: the first version searched the whole stylesheet for each `body.<state> #ball .glow`, which also matches that state's separate `animation: none` rule, so removing a state from the gradient selector still passed - caught by a mutation check, and the assertion now requires the state to appear in the selector of the rule that actually carries the `radial-gradient`.

**The right-click menu now has a second section of eight one-click functions** (谁在等我回话 / 待办 / 日报 / 统计 / 阅读统计 / 会话 / 朋友圈 / 微信读书), admitted by a single rule: the action must be completable by **one fixed sentence**, because a native menu cannot collect input - so search/export/read-one-message are excluded rather than shipped as items that do nothing. Each prompt names its tool, which is a request to the model and **not a hard binding** (the assistant still chooses from 19 tools; forcing it is a decision for when a wrong pick is actually observed). The prompt travels with the menu item and the page keeps no id→prompt table (two tables drift into "the menu says A, clicking does B", silently - a test asserts `renderer.js` contains no action id); the cost line is **derived** from the action list rather than written down, because a stale cost warning is worse than none, and it now names which items are cloud calls and which are local reads. The pick payload is `{kind:'contact'|'action', …}` and the page ignores anything else, so a menu from the previous version cannot be dispatched as a draft nobody asked for. All of it verified by executing every item's callback and by two mutation checks (dispatching an action as a draft, and the page keeping its own id table).

**The ball's eyes now follow the mouse** (D-059): the main process samples `screen.getCursorScreenPoint()` every 120 ms and pushes the position **only when it changes**, the page eases toward it and stops its rAF loop once it settles. The renderer cannot see the cursor itself - the ball is 96x96 and the pointer is outside it almost always - which is why this needs the main process at all. The ball's face is now **two layers**: `mascot-base.png` (the same art with the iris region repainted as sclera) plus `mascot-iris.png` (the iris, pupil and highlight), composited at zero offset **pixel-identical** to `mascot.png` - a test decodes all three PNGs and asserts that, because same-size / whitelisted / listed-in-`PANEL_FILES` all stay green if the layers are re-cut one pixel off, and a misalignment is visible only to a person. Travel is clamped to an **ellipse** (about 2.6 px sideways, 0.8 up, 2.6 down at the 96 px ball) because those are the measured sclera margins - past them the iris separates from the rim and the eye reads as a sticker sliding. The iris layer is hidden on `busy` / `offline` / `quota` / `ball-happy`, whose faces have their eyes baked in (otherwise there would be two pupils). `prefers-reduced-motion` leaves the eyes still. The cursor position is in-process only, narrowed in `preload.cjs`, never logged and never sent anywhere.

**Not yet verified live** - the wiring and the pixel identity are covered by the suite, but the effect has not been run on a real window.

**The ball can also be pushed to a screen edge to hide behind it**: drag it until it touches a monitor's left or right edge and let go, and it swaps to a dedicated drawing of the cat **peeking out from behind that edge** - head and front paws out, body hidden, the drawing's left side being a straight cut that lands exactly on the screen edge (`mascot-peek.png`; the right edge reuses it mirrored). The window stays **fully on screen**, flush against the edge - the illusion comes from the artwork, so nothing goes off-screen, the whole ball stays clickable, and a restart simply puts the ball back at the edge rather than losing it. The first click (or drag) brings the normal ball back, and that click deliberately does **not** expand the conversation - on a hidden ball a click means "come back", not "let's talk". Only left and right: top and bottom fight the taskbar and Windows' edge snapping. Two rules carry the effect and both are pinned by tests because everything else stays green without them: the ball's circular clip must be off in this state (a circle would slice the straight cut into an arc) and hover-zoom must be off as well (scale 1.02 lifts the cut 1px off the edge - a visible seam). The snap threshold is deliberately below the normal 24px edge margin, so a ball merely parked is never mistaken for one being pushed off; a test pins that boundary, because raising it past the margin would hide the ball on every release while every other test stayed green.

**入口**：`panel`, `panel --status`, `panel --ask`

### 终端入口 (`weflow-cli agent`)

A third entrance, added 2026-12-08: the same assistant, spoken to from a terminal - `weflow-cli agent "…"` for one question, no argument for an interactive `>` prompt, `--json` for the `weflow-agent/v1` envelope, `--trace` for how the turn was routed (stderr, summary only), `--scene` / `--user` to pin a scene or the memory bucket, `--dry-run` to see the bucket/engine/channel without asking anything.

**It is a shell, not a second assistant.** The entry point is `AssistantService.ask()`, the same one the panel uses, so routing, tools, guards, memory and the serial queue have exactly one implementation. `prepareCliEntry()` deliberately starts **neither** the WeChat long-poll **nor** the panel endpoint, which is why it works on a machine that has never logged in (local database reads only).

**What is shared across processes and what is not** (a review caught the first version claiming more): memory and scenes live in files and are shared when the bucket matches - the default bucket resolves to the single allowlisted WeChat id, printed by `--dry-run` and `--user`-overridable. The **daily quota counter and the serial queue are per-process**: `dailyCount` is an instance field, and every `agent` invocation is a new process starting from 0, so repeated CLI calls are not bounded by the WeChat side. The envelope says so itself (`quota.scope: "process"`, `shared.quota: false`) instead of leaving it to prose. `channelActive` is likewise always `false` here - it asks whether *this process* holds the channel; `channelConfigured` (same source as `assistant status`'s `messageChannelLoggedIn`) is the field for "is WeChat logged in at all".

Every failing status carries a `code` (`QUOTA_EXCEEDED` / `ACCESS_DENIED` / `IGNORED` / `NOT_RUNNING` / `TURN_FAILED`), matching the contract in `docs/DOWNSTREAM.md`; interactive `--json` is one object per line (NDJSON), and batch scripting should use the single-message form.

**Measured on this machine** (2026-12-08, real database, real model): 12 consecutive interactive turns answered with the quota counter going 1→12 and 1.6-9.0 s per turn; a 20-turn run that buried a fact at turn 1 and asked for it at turn 20 still answered it, with the bucket at `working=16`, a 800-char summary and 4 archive batches - i.e. the compression path had really run; two concurrent processes both replied and left the memory file parseable; a `kill -9` in the middle of a turn left the next invocation working. That testing also found two real defects, both fixed: a lone surrogate character in one group's message text made the provider reject the whole request body with 400 (losing all four tool results of that turn - now scrubbed at the single outbound choke point), and the `since=最近` handling that the earlier review had already corrected.

**入口**：`agent`, `agent --json`, `agent --trace`, `agent --dry-run`

Export formats: html / md / json / txt / excel / **csv** (2026-12-09). The CSV writer is deliberately
small but RFC 4180 correct - UTF-8 BOM (Excel opens Chinese correctly), quotes doubled, newlines
kept inside quoted fields, English header keys (`time,sender,type,content`) - because a CSV that
"mostly works" is the kind of artifact that silently corrupts a table.; `scripts/agent_cli_probe.ts` replays the batch and the 20-turn memory check (it calls the real model and spends quota, so it is not in CI).

### 转账与红包（`extras money`，2026-12-09）

Content types were the one place where this repo's breadth lagged the GUI exporters: transfers and red
packets used to surface only as a `[转账]` label with no queryable summary. `weflow-cli extras money` adds
that summary - count, amount in/out, who the money came from and went to, an optional `--days` window, and
`--json` (`weflow-money/v1`).

Two measurement rules are baked in because the first version was wrong without them:

- **One transfer is two rows in the database.** The same `transferid` appears with `paysubtype=1` (the
  transfer) and `paysubtype=3` (the receipt). Before de-duplicating by `transferid`, the incoming and outgoing
  totals came out *exactly equal* - which is what made the bug obvious.
- **A red packet's amount is not in the message.** WeChat stores only "我给你发了一个红包" and keeps the amount
  in the wallet records, so those rows are counted as "amount unknown" and excluded from the totals rather
  than entered as 0.

The display form for both now carries the amount (`[转账] ￥67.70`), on the 4.x Python path and the 3.x
TypeScript path alike, so exports and session previews show the money too.

**入口**：`extras money`, `extras money --days 90 --json`

### 小程序（`extras mini`，2026-12-09）

Mini-program shares (AppMsg subtype 33) were the largest uncovered content type on this machine: 1,604
messages across 839 distinct titles, second only to files and chat-record cards. `extras mini` ranks who
sends them and which ones top, with the same `--days` / `--json` contract as `money` (`weflow-mini/v1`).

Two rules matter: a **placeholder is not a name** ("当前版本不支持展示该内容" is a capability notice, so it
counts as untitled rather than competing in the ranking), and **nothing is de-duplicated** - the same card
forwarded twice is two shares, and merging them would fake the popularity ranking.

**入口**：`extras mini`, `extras mini --days 90 --json`

### 文件与聊天记录卡片（`extras files`，2026-12-09）

Files (AppMsg 6) were the largest uncovered type on this machine - 2,088 files plus 585 forwarded
chat-record cards - and until now they surfaced only as `[文件] name`. `extras files` ranks the top
extensions and senders with the same `--days` / `--json` contract (`weflow-files/v1`).

A forwarded chat-record card is not a file, so it is counted separately and kept out of the extension
ranking; a name without an extension is reported as `（无后缀）` rather than guessed into a type.

**入口**：`extras files`, `extras files --days 90 --json`

### Assistant tool surface

The chat assistant now reaches the same ceiling the MCP surface has, minus the exclusions. Ten tools were added on 2026-09-29 (`list_contacts`, `get_review`, `get_concepts`, `fetch_article`, `search_public`, `format_article`, `list_themes`, `lint_wiki`, `check_skills`, `set_todo_status`), seven MCP-only hand-written tools were **moved** into the shared table (same names and arguments, one implementation; the hand-written table went 11 entries to 4), and four tools were **widened** instead of duplicated (`get_daily_report` gained the human-readable daily plus cross-date search, `get_todos` gained the item id and grouping, `get_weread` gained five modes, `get_stats` gained the knowledge-base half). What stays out is unchanged and named in D-058. Two residual risks are recorded there rather than left to be discovered: `search_public` sends a **model-authored query** to a third-party search page with no preview (the user chose this explicitly; `fetch_article` by contrast is allowlisted to `mp.weixin.qq.com` and re-validates every redirect hop), and `set_todo_status` can flip one existing todo between done/pending with no confirmation gate (bounded: no create, no delete - and excluded from MCP entirely).

**入口**：`list_contacts`, `get_review`, `get_concepts`, `fetch_article`, `search_public`, `format_article`, `list_themes`, `lint_wiki`, `check_skills`, `set_todo_status`

### 技能与场景 (skills & scenes)

Two assistant features that give a conversation shape without giving the model new powers.

**Skills** are `SKILL.md` packages scanned from a configurable root list (`skillDirs`, default `~/.claude/skills` and `~/.weflow-cli/skills`) and surfaced two ways: the system prompt carries the catalogue (id, name, one-line description, version, state) and two read-only tools, `list_skills` and `read_skill`, return the catalogue and one body. Nothing is installed and nothing is executed - a skill is **material**, the prompt points at its path and asks the model to read it first. Referencing a skill that is missing, disabled or unreadable renders that state and instructs the model to continue and say which part it could not do, rather than dropping the reference or implying the capability exists (`{{skill:<id>}}` in a scene instruction resolves the same way). Disabling is one config key (`skillDisabled`) or one line in the skill's own frontmatter (`enabled: false`).

**Scenes** are named prompt presets (keywords, extra instruction, output spec, required skills, enabled) in `~/.weflow-cli/assistant_scenes.json` (`weflow-scenes/v1`, unknown version quarantined rather than migrated). A turn picks at most one through three tiers - explicit binding, keyword hit, last used in that conversation - and a tie between two equally long keyword matches produces **no** scene plus a trace note explaining why, rather than a coin flip. Managed by `weflow-cli scene …` (two-phase for every mutation) and by one built-in chat command (`场景 <id>` / `场景 无` / `场景`), which accepts only an argument that names an existing scene so ordinary sentences beginning with 场景 fall through to the model.

**The model cannot write scenes at all** - there is no such tool, and `capabilities --json` reports `modelWritable: false`; a scene enters the prompt wrapped by `frameLocalData`, and ids are refused if they contain quotes or angle brackets (they would close the `source="…"` attribute). `panel --ask --scene <id>` selects one enabled scene for that CLI turn only, leaves binding/last-used state unchanged, and does not alter regular WeChat resolution. Verified on the real machine: `skill check` reports 28 skills / 0 unreadable / 0 collisions / 5 non-conforming-id warnings / 1 self-disabled, and end-to-end tests with a stubbed model assert the scene section reaches the system prompt and the trace records the matching tier.

**入口**：`skill list/show/check`, `scene list/show/add/remove/enable/disable/bind/unbind`, `场景 <id>` in chat |

**把「便宜模型也能用」当成 harness 的指标来做**（D-168 / D-169 / D-170 / D-171 / D-172）：小模型与强模型在微信场景里的差距，大部分不在写字，而在三件确定性的事上——该调工具没调、调了但挑错或参数错、拿不到数据就编。这三件都能用确定性代码兜住，不需要模型更聪明。现在有三台机制加一个度量环。**词法快路径**（`assistantIntent.ts`，默认开，`assistantLexiconRoute`）用固定表把整句话对到「工具 + 固定参数」，零模型调用；两档——固定参数那档 16 条规则（会话、日报、朋友圈、读书、待办、知识库、技能、主题、统计），抽参数那档只服务 `get_messages`（「X 最近跟我说了什么」→ 抽出人名与时间词；`resolveSince` 也因此认得「前天 / 昨天 / N天前」）。**自述守卫**（`assistantGuard.ts`，`WEFLOW_HARNESS_GUARDS=off` 可关）从答复本身取证：这一轮工具调用为 0 而答复写着「已查…」就顶回去一次（并在话里引用它自己的原话），工具没拿出内容时在对话里紧跟一句提醒——不另开一轮。**显式记忆**（`explicitRememberIntent`）把「记住：X」在进模型之前直接落盘，同轮的 `save_memory` 不再写第二遍（否则会存成两条近义事实，挤掉真正有用的那条）。**`assistant rsi`** 是度量环：跑一轮评测，把失败按 `judge()` 的判据原文分进 10 个桶，每桶指向一个具体机制，用例按 id 的稳定哈希切成 tuned / holdout 两栏分开报，账本 `~/.weflow-cli/rsi-ledger.jsonl` 只追加。实测（2026-11-20，千问 flash，44 条，同一时间窗、只差这两台开关）：关 72.7% → 开 **79.5%**，tuned 80.0%、holdout 77.8%（holdout 也涨，不是只在拟合参与调参的那半边）；`--repeats 2`（每条两次都过才算过，口径更严，所以不能与上面的单次数字直接相减）是 **77.3%**；词法覆盖的 6 条上模型往返 **12 → 6 次**。继续往前（D-173 / D-174 / D-175：检索类关键词抽取、一句话两件事分别派发、三道"查到了却没交出去"的守卫、名字先解析、追问接回上一轮、实测把评测温度固定成 0 并印在报告里）之后，同一套 harness 在千问 flash 上**连续 4 次单跑 100%（tuned 35/35、holdout 9/9）**，`--repeats 3` 三次全过是 **97.7%～100%**（三次都过才算过，口径更严）；千问 plus **95.5%～97.7%**，剩下的失败是它自己挑工具（把"排版"那一步换成 `list_themes`）与写操作（导出）——**那两件刻意没做确定性派发**：词法层不替模型做写操作，也不替它决定"排版"该走哪个工具。跑评测时还要小心一件事：`config.json` 里的 key 是 `lock:` 加密的，把密文当 `WEFLOW_AI_KEY` 用会得到 401，而 401 会被兜成「❌ 大脑暂时离线」，报出来像模型退化（第一次就踩了，报了个假的 27.3%）——现在 `runCase` 把它还原成异常，`fatalModelError` 认出 401/402/403/404/429 就中止并报「没跑」（D-171）。**还有一类不是"不够聪明"而是"说了假话"**：2026-11-20 实测「改用balanced模式」被答成「现在模式已切换为 balanced」，而 `assistantPrivacy` 全程 strict、36 个工具没有任何一个能改它——用户会照着这句话行事。现在有一条独立判词 `stateClaimPushback`（D-176）：答复里出现「已切换/已改为/已设置为/已保存为」这类**完成态变更声明**、而这一轮没调过任何写操作工具（`save_memory` / `set_todo_status` / `export_chat`）就顶回去一次；同时**刻意不给**"改隐私档位"的工具（让模型自己决定把第三方正文发给云端，是把使用者的一次性判断降级成一次对话里的附和），改为把能力边界写死在提示词里。修完用同一句话在 strict 档位复验：答复变成「我无法修改隐私档位，这个需要你在终端执行 `weflow-cli config set assistantPrivacy balanced`…然后重启助手」，档位如实没动。The TypeScript regression suite (the recorded 873-test count is from an earlier revision and grows with every capability) covers home-path expansion, custom NT data-root discovery, bounded daily-favorites synchronization, confirmed no-AI daily generation, no-AI Vault promotion, Vault content mutation previews, Vault initialization and synchronization confirmation, MCP configuration write confirmation, source/compiled Python resource lookup, outbound PII redaction, local-inference bypass, strict message-body masking, MCP path/date/URL validation and live tool discovery, message-contract preservation, local-date export bounds, export result metadata, evidence-package safety, assistant routing and lifecycle confirmation, message-channel authentication confirmation, todo and access-control mutation confirmation, message-send preview/confirmation, local-reader port validation, redacted configuration status, access-list JSON, database-key reset confirmation, human-gated initialization and key capture, content-free account-scan and assistant-log diagnostics, confirmed Vault RAG, confirmed semantic search and RAG chat, drafted-reply confirmation and its refusal path, structured todo reminders, strict knowledge limits, report previews, skill parsing and its path confinement, scene matching precedence, the three-surface tool alignment (contact listing that keeps wxids out, per-hop redirect re-validation, refusal on ambiguous todo text, cross-date article search), cover-image signature validation, and the pipeline's Vault default (it copies the day into the Obsidian Vault and compiles concept pages **only** when asked - `--with-vault` / `--with-wiki` - because Obsidian's own graph view is live and re-renders whenever a vault file changes, so a graph that "rebuilds itself when the content updates" was really the vault being rewritten; `test/pipeline-vault-default.test.ts` pins the default, since writing the vault succeeds silently and nothing else would have caught a flip back), and the ball's state faces **recovering from a transient failure** (the `offline` face used to latch permanently - it was set when a status poll failed and the success path never cleared it, so an `assistant stop`/`start` was enough to leave the ball looking aggrieved until the window was reopened, which is how the user reported it: the mascot PNGs were byte-identical to the repo, so the artifact was innocent), and **the ball swinging while it is held** (a continuous sine rather than a speed-derived tilt: the swing starts the moment the ball is picked up - a click sways too, because a click *is* a pick-up, so the old "a click must not tilt" assertion was dropped rather than inverted - and the direction you drag adds a **bias towards that side**, and **the whole swing is scaled by the drag speed**, not just the lean: one "energy" value drives both, so hanging still gives a 6-degree sway (being picked up is enough to start it), 400 px/s gives 8.9, 900 gives 12.6, and 1800 px/s reaches 19.3 for a single move (about 22 in a continuous drag); the lean alone was scaled at first (saturating at 450 px/s, below any real drag) while the swing itself stayed a constant +/-12 degrees, which is the part the user actually sees and why he reported it as fixed twice, which is why the test pins that curve on a **virtual clock** (a real one measured `await wait(20)` at 25-31 ms, too coarse to set a speed, and a mutation restoring 450 px/s passed the whole suite because of it). Like the tickle this needs no new artwork and no part of the circle's budget, because rotation about the centre preserves every pixel's distance from it; the amplitude is a matter of taste, not geometry. The energy decays only after 1.2 s of stillness, **deliberately longer than the 900 ms period**: at the 240 ms tried first it had expired before the second peak arrived, so a leftward drag damped the rightward swing (measured -12.6 degrees, indistinguishable from not dragging at all) instead of amplifying the leftward one - half of what was asked for. `test/panel-dangle.test.ts` pins the start-at-pick-up, both extremes of the swing, the settle with its no-leaked-timer check, and the reduced-motion skip; the "both extremes" part is there because the first version sampled only the first 300 ms, which mutation testing showed could not fail on that decay bug, the peak it depends on never appearing in that window), plus **a hop when a reply lands and a blink every 7-13 seconds** (the hop has **no generated frames on purpose**: the model reliably squashes the body for a crouch - measured +9.2%/+8.0% on the outline metric, and milder wording did not help - which over three frames meant the ball visibly fattening and thinning four times in 270 ms, so the hop is a transform with a **budgeted** rise: the art already uses 125.25 of the circle's 128 radius, so the airborne step shrinks to 0.96 first and only then rises 7 px; the blink's two frames are **composited** rather than used as generated, because the model repaints the whole face and even a one-pixel difference reads as the entire ball flickering - only the eye band is pasted back, measured at 0 pixels differing outside it. Both are skipped under `prefers-reduced-motion`; the blink also waits until no other face is showing and the page is visible). The panel's copy button is executed rather than read: `test/panel-copy-button.test.ts` boots `renderer.js` in a jsdom page, goes through the real `submit -> ask() -> fetch -> addTurn` path, clicks the button, and asserts both the success label and that a **failed** clipboard write says so instead of claiming success - and says in its own header that jsdom cannot reproduce Chromium's drag-region behaviour, so it proves the handler and not the OS-level click. Core automation entry points now include `capabilities --json`, `config show --json`, `whitelist list --json`, `blacklist list --json`, `check --json`, `init --dry-run --json`, `scan --json`, `dbkey --dry-run --json`, `sessions --json`, `messages --json`, `contacts --json`, `export ... --json`, `fav export ... --json-result`, `sns ... --json`, `storage --json`, `project-graph --json`, `daily-stats --json`, `daily --no-ai --dry-run --json`, `daily-server --status --json`, `assistant status --json`, `assistant log --json`, `todos list --json`, `todos remind --json`, `evidence --json`, `sync run --dry-run --json`, `sync run --yes --json`, `sync status --json`, `sync verify --json`, `evidence-review --dry-run --json`, Vault mutation previews, confirmed `vault rag`, confirmed `search` and `chat`, daily-favorite previews, `search-index --dry-run --json`, `pipeline run --dry-run --json`, `wiki graph --dry-run --json`, `contact-schema --json` and `contact-schema --contacts --json`, report-generator previews, login/logout previews, and `mcp-config --output <file> --dry-run --json-result`. CI runs three jobs: `node` (build plus the TypeScript suite on Node 22.13), `python` (the Python suites on 3.11), and `release-consistency` (package.json and package-lock.json version agreement, plus a check that the npm package carries no outputs, models, databases or keys). The jobs are separate because a Node failure previously stopped the Python tests from running at all, which let them fail unnoticed.

**这一轮接着把「它会编」的每种形态逐个堵住，并让评测本身不再骗人**（D-176 ~ D-180）。守卫从 3 道加到 5 道、兜底从 1 层加到 2 层，判词全部从**答复本身**取证：说"已切换/已改为"而这一轮没调过写工具（D-176）、提议产品里做不到的事（解密正文/改隐私档位/代发消息/执行命令/导出收藏/发布朋友圈）、拒绝删除后又顺手提议"导出备份"、给了过去时间窗却一个工具都没查、把"解除限制"说成"打开限制"（"需要打开严格模式才能看正文"——方向说反比编造更隐蔽，用户照着做只会更看不到）。**事前比事后便宜**：系统提示新增 `[本产品做不到的事]` 段，把五类确定做不到的能力写死。两处"守卫自己制造错误"的误伤也修了：拒绝 + 合法提议混在一段时被整段替换（把答复从"做不到+还能做什么"退化成只剩"做不到"）、「开启严格模式保护隐私」方向本来是对的却被判红。结构性修了两件事：`runReactLoop` 的返回值现在带 `outcome`，因为**撞轮次上限时 `reply` 是占位文案、不是模型说的话**，而守卫判断"这句话是不是编造"的前提正是"这句话是模型生成的"——原来它和真答复走同一条路（D-177）；工具参数按 schema 抹平类型，真实缺口在 boolean（`confirm !== true` 遇到 `"true"` 静默判成"没确认"，`with_text === true` 遇到 `"true"` 判成 false，两处都错了却没有任何提示，D-178）。

**评测这一轮也被修了，而且这才是"之前为什么看起来完美"的答案**：温度原来默认钉在 0（线上是 0.4），温度 0 时连跑三次 49/49，改回 0.4 立刻出现 2~3 条失败——**那几条才是真缺口**（D-180 前半）；温度没进报告与账本，两份不可比的报告看起来只是"这次运气差"；`npm run eval:assistant` 一直指向旧脚本（不支持 `--repeats`），所以长期只有"单次快照"而没有稳定性数字。脚本入口、报告的 `temperature`、RSI 账本的 `temperature` 都补上了；`CaseScore.failures` 现在记录失败原话（判据 + 答复 + 工具序列），因为偶发失败**必须先拿到原话**才能判断是模型手滑还是期望写窄了——加上它第一次跑就抓到两条真因：一条判词没有"哪**一份**"这个说法（答复完全正确却判红），另一条是纯网络抖动。网络层于是也有了重试（连接层错误/超时/429/5xx 退避重试；400/401/403/404 立即失败；不重试 `AbortError`，那可能是用户主动取消）。长程用例也补上了：既有用例最多 8 轮，而工作窗口是 16 条（约 8 轮），**所有用例原本都跑在"窗口还没溢出"的舒适区**，压缩与事实提取路径从未被评测过；新增 `long-run-20-turns`（20 轮，第 1 轮埋的事实到第 20 轮还答得出）与 `task-accumulate-across-turns`（22 轮，一项任务分多次交办、要求跨轮累积状态）。最终实测：`assistant-*.test.ts` **539 条全绿**；评测 `--repeats 3`（线上温度 0.4）**153/153，稳定性 100%**。

The daily workflow supports `dailyAiEnabled=false` for a persistent no-AI mode, or `daily --no-ai` for a single run. Both the CLI and direct Python entry points honor the setting. Fetching, HTML generation, and local indexes remain available in that mode. Machine execution requires `daily --yes --json`; it keeps progress logs on stderr and returns a machine-readable completion result on stdout after checking the required local artifacts.

Date-bounded message exports and `wechat.export_messages` page through the selected conversation before applying the result limit. Older matching dates are therefore not hidden by a newer, nonmatching first page. Versioned envelopes report requested bounds, returned count, and conservative `mayHaveMore` metadata. `sync` adds a local checkpoint on top of the same overlapping-window approach, but **a stable incremental cursor is still not exposed** - it must be supported by every relevant database backend before it is advertised (D-027), and `capabilities --json` reports `stableCursor: false` for both.

**The path from `false` to `true` is visible now, not just the verdict** (2026-10-23): `capabilities --json` 的 `read.exports.incrementalRead` 多了 `cursorReadiness`（五条判据 × 四个后端的代码事实，及指向探针的 `probe:` 命令串——`check_readme_commands.py` 把 `probe:` 与 `cli:`/`preview:` 一起校验），`sync cursor-probe --json` 实测 NT 数据侧：schema 检查**全量**（每张消息表的锚点列），身份检查**有界采样**（每分片取 5 张表、每表两端各 500 行，结果自带 `exhaustive: false`），server_id 以字符串上报（int64 过 2^53 会丢精度）。本机实测（2026-10-23）：4 个分片全开、211 张表 0 缺列、采样 5,398 行**全部**带非零 server_id 且 0 重复——**数据侧判据在这台机器上已满足**；`stableCursor` 仍为 false，剩下的两块是读取器侧（合并顺序键 `(createTime, localId)` 的 localId 不跨分片可比）与其余三个后端（raw-4x / wcdb / 3x 无下推无覆盖报告）。探针不翻结论，只摊开路径。

**Agent 工程化（2026-11-27）**：Agent 有独立版本号 `agent-vX.Y.Z`（单一真相源 `src/services/agentVersion.ts`，`weflow-cli capabilities --json` 的 `agentVersion` 字段可查；与 npm 包版本解耦，因为 Agent 迭代快于发版），每次 Agent 行为变更（提示词/守卫/工具/记忆/检索/配置默认值）同 change 里 bump 版本 + 在 `docs/AGENT_ITERATIONS.md` 的版本表加一行 + 提交信息带版本号。对照实验另立 `docs/AGENT_EXPERIMENTS.md`（模板 + 实验列表；EXP-001 记录 Jev on vs 无 Jev 的成功率/成本/速度对比及方法缺陷）。目录结构的大变更按 `docs/PROJECT_LAYOUT.md` 的 `layout-vN` 记录旧快照（保留全部历史，作为回滚地图）。这三项都是维护制度、不改变运行时行为。

## Not Verified (and what closing it would take)

Same shape as the launcher reverse-engineering report's closing section ("what we could not do, and why"): an
unverified claim gets written down **once**, together with the price of closing it, so it is not rediscovered every
few weeks. Each row is an index entry - the measurements and the reasoning live in the decision it names.

### The **semantic (vector) search path** (D-105)

**为什么这里没验**：**Partly closed on 2026-10-13**: the index now exists (built with a 7-day chat / 3-article window - 749 records, inside DashScope's free quota) and the vector path has been exercised for real, per line (`indexCounts` 383 + 366 = 749). Still open: the **default 90/30 window** was never built (it exceeds the free quota; measured cost ≈ ¥1.3-2.2), and the **rerank layer cannot run on this machine** - it calls Typesafe (`api.typesafe.ai`) and answers `HTTP 451: Typesafe is not available in your region`, so the default path here is the un-reranked one.

**怎样才能验**：Two things, both cheap but not done here: (a) decide whether the degraded search should stay byte-identical to a successful un-reranked one - `rerank` returns only the list, so nothing in the JSON says it failed; (b) build the 90/30 window if the small one proves useful.

### `update\update.data`'s **internal format** (D-107)

**为什么这里没验**：The report reverse-engineered the loader but not this file, and the file does not exist here. When it does exist the loaded build may not be the one the command line names, so `check` **states that** instead of guessing.

**怎样才能验**：A machine where the file exists.

### The **version token ↔ dotted version** mapping (D-107)

**为什么这里没验**：The **low 16 bits are decoded** (2026-10-11): byte 3 is the fourth component, byte 2 is the third `+ 0x10` - three pairs now agree (`0xF2541F0D`→4.1.15.13, `0xF2541F35`→**4.1.15.53**, 2026-10-18, plus the older pair). The high 16 bits are `F254` on all of them, and all three versions are `4.1.x`, so major/minor cannot be separated (n=3: "all fit", not "solved").

**怎样才能验**：More (build, token) pairs, or the encoder. `update\download` and `update\patch` are empty on this machine, and the client's `log/*.xlog` (53 files, 373 MB) is **not plain text**: grep for the token there returns 0 matches, which is a **false negative** rather than evidence, and single-byte-XOR zlib/zstd does not unlock it either. The falsifiable prediction to test: `4.1.15.11 → 0xF2541F0B`.

### The MMKV stores under `%APPDATA%\Tencent\xwechat\radium\mmkv\` (D-101)

**为什么这里没验**：Their format holds (crc32 precondition passes; one is empty), but the only key we can construct does not open them, and the `config/` root key is random and was never captured.

**怎样才能验**：**Deliberately not attempted**: the remaining route is injecting into the client process, which this repo does not do (D-101).

### **Why** the data root uses hard links (CONTACT_DB_SCHEMA §6.2)

**为什么这里没验**：The effect is measured (395 groups, 407 MB double-counted if you sum sizes); the cause is the report's `hardlink.dat` inference (multi-account / multi-version reuse) and has not been established. The file itself was read on 2026-10-11: it is **32 hex characters** (a 16-byte value), one copy on this machine, older than both installed client versions - so it is a marker or seed, not the link inventory (16 bytes cannot describe 395 groups).

**怎样才能验**：Finding what consumes it. One testable guess, not yet tried: use those 16 bytes as an AES-128 key for the `radium\mmkv\` stores, judged by the D-101 oracle (crc32 consistent **and** the whole record sequence walks). The stores are on this machine; the tooling is not.

### The **day's 公众号 push list** on WeChat 4.2 (D-140 / D-142 / D-143 / **D-144: 订阅号已从会话系统迁入信息流，本地持久化终结——不可逆，不要指望改回**)

**为什么这里没验**：**Quantified 2026-10-30, and the earlier "absent" reading was too strong.** The client does still write pushes, it writes **~98% fewer** of them after the 2026-10-28 13:16 upgrade to 4.2.0.11: 486 / 481 rows on 10-26 / 10-27, then 248 / 21 / 11 on 10-28 / 10-29 / 10-30 (7 of the 11 are real article pushes). Ruled out as explanations:

**not a moved shard** (all five message DBs scanned; `gh_` tables exist only in `biz_message_0.db`, 539 of 550 tables), **not a missed table** (a title the user confirmed seeing that day returns 0 hits across all five DBs), **not `applet.db`** (six WMPF applet tables, no feed table). The UI's list is fetched live and is a superset — measured 5608 distinct article URLs in the applet's memory while scrolling, of which only 2 of the day's 7 persisted pushes appeared. So "what was pushed to me" is still *partially* local; "everything the feed shows" is not local at all.

**怎样才能验**：Closing the remaining gap needs either the network (login state + unofficial API — out of scope under `AGENTS.md`) or a standard feed. The latter now ships: `--rss-feed` / `output/rss-feeds.json` (D-143) ingests any RSS/Atom bridge, filtered to `mp.weixin.qq.com` and the target date.

**2026-12-22 补记（4.2.1.11，M-05）**：`scripts/feed_memory.py` 改为只读主进程内存读取信息流（方法见 `docs/VERSION_METHODS.md` M-05），并展开历史页多篇；4.2.1.11 实测多次 **102–115 篇、约 73–76 个号**（当天 102–107 篇），同日本地库只有 18 条服务号通知；默认把读到的文章并入本地留存 `~/.weflow-cli/feed-memory.json`（0600 明文，只存标题/公众号/时间/URL/摘要，不含正文），另有 `--watch` 在滚动时合并。`biz_daily --feed-memory` 已改用新脚本。注意：留存从首次运行才开始积累，仍不等于服务端当天全量；要全量继续走 D-143 的 RSS/OPML/articles-json（`--feed-memory` 是 opt-in）。

### **合并转发**（appmsg 19 的 `recorditem`）在真实数据上的渲染

**为什么这里没验**：**Probed 2026-11-22 the right way, and the answer is "not here".** Two earlier probes returned 0 and both were wrong tooling, not absent data: the body column is `message_content` (plus `compress_content`, zstd), and `local_type` is **64-bit** — quote is `57<<32|49 = 244813135921` (2108 rows on this machine), file is `6<<32|49`. That is why `local_type=10002` and `content LIKE '%refermsg%'` both found nothing. Quotes were then rendered from a real sample (it works; it also showed `displayname` is often the placeholder `.`). Forwards: the only `recorditem` hit is an **empty self-closing `<recorditem />`** inside a file appmsg, so there is still no real merged-forward sample here.

**怎样才能验**：One real merged-forward message (send one to yourself), or a second account. The renderer already returns `None` on the empty tag, so nothing is mis-rendered in the meantime.

### **Attributing 朋友圈 cached images to posts**

**为什么这里没验**：**Probed 2026-11-22; currently not derivable offline.** The cache files (`cache/<month>/Sns/...`) are **V2-encrypted** (`\x07\x08V2` — the existing V2 decoder restores them to JPEG), but the name does not match any candidate: `md5(url)`, `md5(url without query)` and `md5(path)` are **0/141**, and the 1477 hex strings inside `SnsTimeLine.content` have an **empty intersection** with the 1644 cache filenames. No sns table carries a filename column either (`SnsTimeLine`, `SnsMessage_tmp3` checked).

**怎样才能验**：Either the client's naming rule (one more derivation, or an index we have not found), or reading the image list from the live client while it refreshes a post — which this repo does not do (`AGENTS.md`). `sns export` therefore does **not** derive the association from names. It records media URLs, and - since
2026-12-09 - `--media` additionally lands the files it can attribute by **content features** (video `mvhd`
duration against `video_duration`, image dimensions against the post's `<size>`, both tie-broken by
mtime proximity). That is inference, not a foreign key, so every archive reports `mediaFiles` /
`mediaUnresolved` / `mediaSkippedPosts` in `manifest.json`; unresolved media is never presented as
"this post had no image".

### Issue #7 (HTML emoji export)

**为什么这里没验**：Open pending reporter verification.

**怎样才能验**：The reporter's confirmation.

### Issue #11 (documents in the non-HTML formats)

**为什么这里没验**：**Answered 2026-10-13 and fixed in 1.11.0/1.11.1** ([comment](https://github.com/zhuobichen/weflow-cli/issues/11#issuecomment-6160700152)); the issue is left open for the reporter, as with #7. The fix itself was re-checked against a real export and five defects were found that way (names, control characters, reserved device names, a manifest that a narrower run overwrote - see CHANGELOG 1.11.1). Still open: **the document-body path has only ever been measured on this machine** - one account, 1,855 file messages, 88.6% resolved, and the remaining 11.4% *look* like files that were never downloaded here but that reading is itself unverified.

**怎样才能验**：The reporter's confirmation, plus a second machine or account - that is what would separate "our matching misses files that exist" from "those files are not here".

### The CLI's **runtime** error paths under `--json` (~100 prose sites in `bin/weflow-cli.ts`)

**为什么这里没验**：The argument-validation family **is** audited (80 sites, 0 defects, 2026-10-11) and `weread`'s nine one-line failure branches are fixed, but the rest are runtime failures - "not configured", "no WeChat process", permission denied - whose reachability under `--json` depends on that command's interactive gate. A window around a line cannot tell "mentions `opts.json`" from "is governed by `opts.json`": that filter answered wrongly in **both** directions on 2026-10-11 (305 candidates, then 12, of which the real family was nine).

**怎样才能验**：Reading each site, or driving each command into its failure state where that needs no credentials and no network - `weread`'s empty-`HOME` case is the worked example (`test/json-error-surface.test.ts`). Two named gaps: `export --contract` is verified **on this machine only**, because its check runs after `resolveTalker()`; and the human-facing error arm is not uniform across the CLI (most sites `console.error`, some `console.log`) - a separate, user-visible change that this work deliberately did not make. |

**What this is not**: a bug list. Everything above works on the paths this machine exercises; what is missing is
the *evidence* for the paths it does not.


## Security Baseline

- Process only data the user owns or is explicitly authorized to access.
- Secret fields in `config.json` use AES-256-GCM with a key derived from a salt and the machine/account names; this is not a defense against a local reader who can reproduce those inputs. The separate `keys.enc` cache uses DPAPI on Windows when available, otherwise reversible XOR protected only by file permissions. An explicitly enabled database cache contains plaintext SQLite data; local process compromise and platform/account risks remain.
- The daily reader binds to `127.0.0.1`; its API rejects cross-origin mutations, validates local paths, and restricts image proxy requests.
- The assistant denies all senders until `assistantWhitelist` is explicitly configured. Group routing is experimental and remains denied unless the upstream explicitly supplies group metadata, the group and sender are both allowlisted, and the bot is mentioned. New or incomplete configurations use `strict` privacy mode for cloud inference.
- MCP path inputs are constrained to their expected data roots. MCP clients remain trusted local integrations and must be reviewed before configuration.
- The default MCP tool list is read-only: it excludes publishing, messaging, assistant-memory writes, todo mutation, configuration changes, and deletion. Conversation display names must resolve uniquely before chat data is read.
- Public reports and commits must not contain databases, keys, tokens, wxid values, real chat content, or unredacted logs.
- Todo status changes and deletion use a preview/confirm protocol. Machine callers receive `CONFIRMATION_REQUIRED` unless the user-approved execution includes `--yes`.
- AI and database credentials, selected-conversation identifiers, private queries and filters, export locations and display names, and NT scan roots are inherited by workers through environment variables and are not copied into child-process command arguments. Long-lived worker environments clear unrelated internal values before startup.
- `config set-env` and `fav set-key --from-env` provide command-history-safe secret input. Their JSON workflows require a read-only preview followed by explicit `--yes`, and never return secret values or discovered database paths. Bulk clearing of configuration, access lists, or audit history requires interactive confirmation or explicit `--yes`.
- Core JSON reads validate pagination before database access. `messages --start/--end` now applies its Unix-second time range before offset and limit instead of silently ignoring the options.
- `scan --json` and `assistant log --json` return metadata only. They intentionally omit local paths, account identifiers, nicknames, and log content. `evidence-review` requires preview and confirmation, and its machine result omits both analysis text and the output path.
- `init --dry-run --json` exposes a content-free plan. JSON execution returns `INTERACTIVE_REQUIRED`; database verification, directory discovery, key capture, and configuration writes remain an explicit terminal workflow.
- `vault rag` requires a read-only preview and explicit confirmation before reading local knowledge or calling the configured AI provider. The question is inherited by the Python worker through the environment rather than copied into process arguments.
- `search` and `chat` use the same preview/confirmation boundary. Queries, questions, and optional conversation restrictions are inherited through the worker environment instead of appearing in process arguments; machine callers cannot start interactive RAG chat.
- `vault search --json` is the exception to the rows above: its `results[].file` is an **absolute local path**. That is deliberate rather than overlooked - the flag spent its life as the command's only output (the TS action forwarded `--json` unconditionally while declaring no such flag), and that output was meant to be read on the terminal, where a path you can open is the point. Since 2026-10-11 it is opt-in: the default is the script's scored, human-readable list, which carries titles and scores but no paths. Nothing in the repo consumes the JSON (no MCP tool, no assistant tool, no script), so the shape is kept as-is rather than changed around no dependants; if it is ever fed to a model or pasted into an issue, this row is the thing to revisit.
- `daily-server --status --json` remains read-only. Machine startup uses `daily-server --dry-run --json` followed by `daily-server --yes --json`; the confirmed process is detached and remains bound to loopback. The legacy `fav-server` compatibility entry enforces the same preview and confirmation rules.

Documentation was synchronized with the current source baseline on 2026-09-19. Command behavior is defined by `bin/weflow-cli.ts`; detached reader startup waits for service readiness, and release packages can lag behind the GitHub source until published.

## Active Constraints

- Issue #7 remains open pending reporter verification. HTML emoji export preserves the emoji label and matches resource records only by nonzero server-message identity; local IDs are not unique across shards or conversations. WeChat 4.x V2 image containers are decoded with an account-specific media key derived from local `kvcomm` data and verified against a real cached V2 header. Remote emoticons use AES-CBC with the message key as both key and IV. Entity-escaped emoji XML is normalized before extracting MD5 and media URLs; failed encrypted downloads fall back across available thumbnail/CDN fields. Signature-only default `[打脸]` messages use the bundled official Facepalm asset when no message-specific resource is available. Forwarded app cards remain structured links with available covers, and Bilibili share pages can resolve covers through their BV metadata endpoint when no `og:image` is present. Forty-two synthetic Python regression tests (`export_chat_media_test.py`, `export_chat_media_report_test.py`) cover these paths; run `python -m unittest discover -s test -p '*_test.py' -v`. CI also runs these tests. This does not establish compatibility with every real WeChat media format.

- **Media leaves the export as files now, images and documents alike, and the matching happens once.** `export … md` writes images to `<output>/<talker>_assets/` and references them relatively; `export … json|txt|excel --media` runs the same Python extraction and then writes the requested format against the same `manifest.json`. The switch existed because a reporter asked whether the non-HTML formats omitted images *and documents* - images had just been fixed, documents had not, and **no format exported a document body** (the HTML page showed `[文件] <name>`). Documents are file-message appmsg `type=6`: the row carries only name/md5/size, and the body sits in the account directory's `msg/file/YYYY-MM/` **with no per-conversation directory**, so the index is a stat-only `(normalized name, byte size)` lookup and md5 disambiguates only when a name is ambiguous (WeChat appends its own `(1)`). Measured on this machine: 1,855 file messages, 1,489 unique matches + 154 md5-resolved = **88.6%**, and the remaining 212 have no local body at all (never downloaded, or cleaned up) - those stay as `[文件] name` labels and are *counted*, not guessed (D-014). Bodies are copied under their original names and extensions; the manifest is `weflow-media-manifest/v2` (values carry `kind`) and v1 files still read. Two traps are worth keeping: `<refermsg>` sits **inside** `<appmsg>`, so searching the XML for the first matching tag reported 7,083 "files" that were nearly all quoted text (the parser now reads `<appmsg>`'s direct children only); and a count of newly copied files was reported as the number of documents exported, so a second run into the same directory printed "0 document(s)" with 67 documents on disk.

**HTML deliberately embeds no document bodies** (a multi-MB PDF as base64 in a page nobody can open), and voice/video still have labels only.

**One vocabulary now covers all three artifacts** (`*_media.json`, `manifest.json`, the CLI's JSON): each word answers exactly one question, so no two of them can be read as the same claim. `found`/`missing` (report statuses, documents) say whether the item could be **located in the source data**; `written`/`copied`/`unavailable` (manifest `documents`, and the same three inside the CLI's `media.documents`) say whether it was **materialized into the export directory** - `written` is what is there now, `copied` is what this run added, `unavailable` is what could not be written (not found, too large, or the copy failed). The report says `found` for a file whose copy then fails, and the manifest says `unavailable` for it: two different questions, two true answers, where the old shared word `exported` would have made "已导出" false. All three branches (html / md / `--media`) now emit that summary from one function (`media_json_summary`), so they cannot disagree, and it carries the report's file name (html was the only one that used to).

- WeChat platform behavior, database formats, account restrictions, and terms can change without notice. Local operation is not a legal, account-safety, or platform-compatibility guarantee.
- **The daily is no longer all-or-nothing.** It fetches every article before writing anything and the bodies lived only in memory, so any interruption threw the whole day away - a 400-article day is over an hour of fetching, and the 2026-09-22 run stopped at 105/403 with nothing written. Bodies are now cached under `output/.cache/fetch/` keyed by URL, so a re-run fetches only the missing ones (measured: a resumed batch of 3 goes from 64 s to 2.0 s, and cache hits take **no** throttle sleep because they send no request - the throttle exists to spare the upstream, and this is the same direction). Only successes are cached, so a failure is retried next time rather than remembered. `--no-fetch-cache` forces a refetch.

**Since 2026-10-14 the historical backfill writes and reads this same cache** (it calls `fetch_article_cached`, and carries the same `--no-fetch-cache`), so a backfilled day can be produced by `daily --date X` afterwards **without re-fetching what the backfill already got** - measured on 2026-10-13: backfilling populated 145 cache entries (57 -> 202 files) and those 145 became cache hits for the daily.

**The overlap is partial and should not be read as "the day becomes free"**: the daily fetches every article with a url (it wants full bodies for summaries) while the backfill only fetches the ones whose local body is under 100 characters, so on that same day **340 of 485 articles still needed the network** (~55 min at the deliberate throttle). Making the backfill pre-fetch everything would remove that, but it means *more* upstream requests and `docs/NEXT_ACTIONS.md` says not to add requests through a default change - so the default stays as it is, and an explicit opt-in is the only shape that work could take. Not implemented; recorded in D-108.

**The lesson that made this urgent**: a long single-shot run is a gamble, and `cmd | tee log` reports the wrapper's exit code, not the program's - the 105/403 failure looked like `exit 0`.
- Where a many-source day spends its time is now measured rather than assumed, and two of the three biggest items have been fixed. A 190-article day **was** ~3 h 10 m: fetching bodies ~130 min, the deliberate 8-12 s inter-article throttle ~32 min, image downloads ~18 min (47 image links per three articles, 0.37 s and 135 KB each, sequential), and the serial summary loop ~9 min (measured 2.27/2.92/2.45 s per article, plus 0.3 s each). It is now ~1 h 5 m: fetching ~33 min (gzip, below), throttle ~32 min, images ~3 min (6-way concurrent), summaries ~2 min (6-way concurrent). Classification was never a factor - already concurrent.

**The throttle is now the largest single item, and it is the one thing left that is deliberate** ("reduce upstream pressure"); the other two costs were implementation choices, not policy. Both new concurrency settings are 6 (`IMAGE_WORKERS`, `SUMMARY_WORKERS`), matching `JEV_WORKERS`.
- **Article bodies are now fetched with `Accept-Encoding: gzip, deflate`**, which `urllib` does not send by default. Measured on the same four articles: 3.3-3.5 MB and 33-40 s before, 0.7-0.8 MB and 6-10 s after, with the decompressed page identical in size and `js_content` / `rich_media_content` still present - so ~130 min of fetching becomes ~33 min on a 190-article day, and **fewer bytes cross the wire than before**, which is the same direction as the throttle. `_decode_body` recognises only the two encodings the request asks for, and passes anything else through unchanged: raising there would turn a transfer optimisation into a fetch failure. The relative cost of the remaining parts is unchanged, so the throttle is now the largest single line item.
- The article body is **not** available locally, so fetching cannot be skipped: a 公众号 message in the local database carries title, digest, URL and metadata, and stripping its XML tags leaves 0 Chinese characters (the ~5-12 KB that remains is URLs, base64 and ids).
- The OC Bot channel is separate from a personal WeChat message stream. `send` can only reply through an already established Bot-channel conversation with a valid context token; it cannot initiate messages to existing personal contacts, post as the user's personal account, or send into ordinary personal WeChat groups.
- The current official OC/iLink payload model has not been verified to support group events or group invitations. The project does not implement client automation or protocol bypasses to add a bot to groups.
- Inbound media on the OC Bot channel (image / voice / file / video) is downloaded **only when `wechatMediaDownload` is `true`** (`false` by default, so a default install makes no such request). When it is on, each item is decrypted locally (AES-128-ECB, the same scheme as the local image files) and written under `output/wechat-media/` (directory overridable with `WEFLOW_WECHAT_MEDIA_DIR`). Names are decided locally - a server-supplied name is reduced to a sanitised basename - and each item is capped at 25 MB; a download that fails, comes back empty or exceeds the cap leaves `filePath` empty and writes one log line naming the reason, never a partial file. The field and key order follow the vendor implementation (`third-party/WeKnora/internal/im/wechat/longpoll.go`): images use `image_item.aeskey` (hex) before `media.aes_key` (base64).

**Verified on a real inbound message** (2026-10-10, after a fresh `login-wechat`): a text message arrived and was answered, then a real image arrived - 27,637 bytes, PNG magic, and **PIL opened it at 798x513 RGB**, which is what separates "decryption is right" from "some bytes landed". The log showed `忽略非文本消息 (image)` on the same message, i.e. the assistant keeps ignoring non-text for its reply.

**The image half of that gap is closed (2026-10-23, D-128)**: an inbound image with a downloaded `filePath` now becomes a turn (placeholder text `（发来一张图片）`, whitelist + quota unchanged), and `look_at_image` accepts a `#信N` handle that reads the landed file directly - same two-layer gate as D-042 (strict refuses at the tool AND at `toApiMessages`), same `MAX_IMAGES_PER_TURN` budget, mime sniffed from magic bytes, no rescaling and a 4 MB cap (evidence-shaped file). The handle is only shown when viewing is possible (same rule as `get_messages`' `#N`), and images without a landed file are still ignored - behaviour unchanged.

**Still not consumed: voice / video / file components** - each is its own egress decision (D-128 names none of them), and `assistantService` still only knows "an X arrived" for those.

**And it downloads from any sender, not just the allowlist**: the download happens while parsing the polled message, one layer earlier than "should the assistant answer this", so the allowlist governs replies and not downloads - anyone who can message the bot gets their media written to disk here.
- Cloud AI workflows may transmit user-selected, privacy-filtered input to the configured provider. Local inference avoids that network transfer.
- `vault promote ideas` and `vault promote all` run without AI by default. AI generation requires explicit `--with-ai` and an API key. CLI execution also requires preview and confirmation. `vault init` creates both the existing article-sync folders and the structured directories required by promotion workflows.
- `vault init`, semantic-index construction, the knowledge pipeline, and report generators require preview and confirmation for machine execution. Preview JSON contains counts and behavior flags but omits local paths, conversation names, and generated content.
- Automatic data-directory discovery checks common user locations only. Cross-drive name search requires `init --search-drives`; structural disk search requires `init --full-scan`. Both can be slow on large, removable, or network-attached volumes.
- Dependency audit findings must be reviewed before dependency upgrades; do not run breaking `npm audit fix --force` without validation.
- The WCDB native query entry point has no parameter-binding ABI. Calls that supply parameters are rejected rather than falling back to interpolated SQL; existing internal callers are unchanged.
- The daily report classifies article topic and relevance by calling a decision model (`api.typesafe.ai`) when `typesafeApiKey` is set, so article titles and bodies leave the machine. Article text already went to the configured LLM for summarisation, so this is an additional vendor rather than an additional category of data; `daily --no-ai` is the way to keep everything local. The switch was made on the strength of a 60-article comparison against the stored labels, **not against a gold standard** - the stored labels are the previous model's own output, and a hand-labelled sample is still owed. `--classifier llm` reverts in one flag.
- The decision-model calls now record **which model actually served them**, and validate the `choice` contract on the way in. Two facts were verified against the live API rather than taken from a source reading: `instructions` may be a **structured object** (`{"goal": …, "rules": […]}`) and not only a string, and every response carries a `model` field naming the **served version** (`jev-1.13.0`) as distinct from the requested alias (`jev-latest`). That name is now in `usage['model']` and on `JevClient.last_model`, and the daily stores it as a top-level `decisionModel` in `.articles.json` - the point is to make "production is no longer running what was measured" visible, because an alias that drifts produces results that look fine. Every `choice` answer is now checked before it is used: probabilities present, key set equal to the criteria, values in `[0,1]`, sum ≈ 1, and `choice` equal to the argmax. The argmax check is the one that matters - a non-argmax choice is not a wrong-looking answer but a completely normal-looking wrong one, the same failure shape as reading `noul` as a boolean. Because a check that rejects a *legitimate* response would make the daily fall back to the old LLM path silently, it was exercised rather than asserted: 14 real articles sampled across days and sources all passed, all served by `jev-1.13.0`, with relevance spanning 0.38-1.41 and inclusion 0.15-0.81. That is a spot check on one machine, not a guarantee about the model's future output; a rejection at run time is reported per article and degrades to the previous path.
- **The LLM is no longer asked to classify when the decision model already has.** The summary prompt carried `【主题】`/`【相关度】` plus the six-category criteria and three-level definitions whoever was judging, so on the Jev path those were generated and discarded: 446 characters of prompt per article (57% of the prompt skeleton, ~9% of total input since the body dominates) and 10-15 output tokens. `SUMMARY_ONLY_PROMPT` drops exactly those sections and a test asserts the **summary/tag/concept requirements are byte-identical** between the two prompts, which is what keeps the change from altering the output rather than just its cost. The switch is **per article**: `--classifier llm` and any article whose judgement failed still get the full prompt, because those need the LLM's own topic and relevance - so the fallback path stays byte-identical per D-031. Savings are estimated from prompt size and output fields; neither client exposes billed usage.
- **Judging no longer requires generating.** `daily --no-summary` keeps the decision model for topic/relevance/inclusion and skips every LLM call inside the daily step, so a machine with no DeepSeek key can still classify. Two things make it honest rather than convenient: the LLM-key checks had to be relaxed in **both** callers (`biz_daily` and `pipeline`), because they encode "Phase 2 needs an LLM key" - a claim that stops being true once nothing is generated; and the artifacts must not imply a summary that does not exist, so the md omits the `## AI 摘要` section entirely and `.articles.json` records `summary: ""` (an empty heading reads as a failed generation, the platform digest reads as our summary - both would be claims about something absent). Tags fall back to `[topic]`, the convention that already covers "no tags were extracted". The scope is deliberately the daily step only: the pipeline's later steps (action suggestions, wiki compile, AI report) still call an LLM and say so at runtime; a fully LLM-free run combines it with `--skip-classify --skip-wiki --skip-ai-report`. Verified with a deliberately invalid DeepSeek key: the run completes with no 401, so nothing reached the LLM.
- **The decision model's free period ends 2026-09-25**, after which input tokens are billed (output has been free during the promotion). Anything expensive to re-measure should be measured before then, or the cost of a re-run should be assumed. The client only ever sees token counts, not a billed amount, so cost stays an estimate from tokens times price - the same position the reference implementation (`browser-use` × TypeSafe) documents. Verified against the live API on 2026-09-23: `usage` is exactly `{input_tokens, output_tokens, model}`. There **is** a route that reports money - the same model is served by OpenRouter as `typesafe/jev-1.13` and that response carries `usage.cost` - so "what does a daily actually cost" is answerable, but only by adding a second vendor to the request path, which has not been done.
- **The second vendor now exists, and the region block is measured rather than assumed (D-120, 2026-10-17).** `judgeProvider` selects among **three** transports for the whole decision layer (`native` default / **`chat`** / `openrouter`) - the same client serves the daily's topic/relevance judgement, search reranking, reply debt, drafted replies and route-card term selection, so one switch moves all of them. `chat` is the one that matters here: it reuses the conversational model the summary path already uses (`aiBaseUrl` relay / `aiModel` / `deepseekApiKey`), so **no new vendor and no new key**, and it was measured on one real article with the same prompt and the same validators - **`deepseek-chat` passes the Jev contract in 1.0 s** (1,649 prompt + 69 completion tokens), `deepseek-reasoner` in 7.2 s, `qwen-plus` in 2.3 s, while `qwen-turbo` was refused by that account's own rate limit (429, not a region block). This is now the configured path on this machine. Two corrections to the paragraph above: the OpenRouter slug is **`typesafe/jev-router`**, not `typesafe/jev-1.13` (gone from the 466-model list), and **the region filter is per model, not per site** - `typesafe/jev-router` and `:free` models pass from here while `openai/gpt-4o-mini` returns `403 This model is not available in your region`.

**A passing contract is not a passing judgement**: on that same article `deepseek-chat` returned relevance 1 / inclusion 0.15 and `qwen-plus` returned 2 / 0.85, and the report's thresholds (0.5 / 1.5 / 0.50) were set against Jev - so a judge swap is a ruler swap, which is exactly why the raw scores and `usage.model` are stored. That paid off immediately: a request for `deepseek-chat` was served by **`deepseek-flash`**. OpenRouter cost is measured too (**$0.014** for one article on a call routed to `x-ai/grok-4.7`, 1,535 of 1,598 completion tokens being reasoning; the router picks a different upstream per call, so budget the worst case, ~$7 for a 500-article day, and `max_tokens` does not cap it) - and **that path cannot run on the key tested here at all**, since `/credits` reports `total_credits: 0` and calls are refused with 402. The contract now lives on our side for both chat paths, so the prompt plus four validators are in `jev_client.py` and drift raises `JevError` instead of yielding a plausible-looking default; 34 offline tests pin the shape, the key-name mapping (`prompt_tokens`→`input_tokens`, which decides whether cost reporting silently reads 0) and the four distinct failures. What is **not** verified: whether these values are *right* - there is still no gold standard, and `quality_eval.py sample` (50 articles, hand-labelled) remains the open item.

- **The decision-model path has never completed a production daily run.** Measured on the archive: of 2203 articles, **4** carry `relevanceScore` (2026-09-05, from a `--date` re-run while the feature was being built) and **none** carries `includeScore`; the last complete day is 2026-09-05, and 2026-09-22's directory exists but is empty because that run stopped at 105/403 fetches (the failure 1.7.0's fetch cache was built for). So "classification now uses Jev" describes the code and a 60-article comparison, not a day that has happened. Every threshold quoted above (relevance `0.5`/`1.5`, inclusion `0.50`) is still the guess it was written as, and the switch is unexercised at day scale. `quality_eval.py sample` drives the same production call over a 150-article pool, which is the closest it has come; the daily itself is the thing that has not run.
- Relevance in the daily report is split into 高/中/低 at cut points that are **provisional** (0.5 and 1.5 on a `[0,2]` score). The raw score is stored as `relevanceScore` so recalibrating does not require re-running a day. On a 6-article trial with the shipped criteria, nothing reached 高.
- Search reranking is fail-soft by design: no key, a network failure or an overloaded service (`HTTP 529` was observed live) all return the first-stage order with a warning. Its one real hazard is candidate numbering - a model that answers question `c3` against candidate `c5` sinks the best hit with no error at all - so every candidate is labelled in the state and a separate single-choice question cross-checks the argmax, warning on disagreement. Verified on real data before shipping, but only on one planted query.
- **Literal-string location is now a separate leg from similarity, and it is deliberately local (D-121, 2026-10-17).** `search --phrase` finds a phrase **verbatim** via SQLite's bundled **FTS5 + `trigram`** and reports hits grouped by account × date ("which account wrote this, when") - the questions the other two legs cannot answer at all (a code name, a proper noun, a policy phrase, a quotation check), because BM25 scores terms and vectors score meaning. Measured on the shipped corpus (15,995 records, built in 10.7 s into 96.9 MB): `沙箱逃逸` 2 hits across two accounts, `PM2.5` **58** (including the chat line), `腾讯混元` 7, `分布式光伏` 1, and `std::vector`/`光伏补贴政策` **0** - the last two being the honest reading of "verbatim". Four facts were measured rather than assumed: the default `unicode61` tokenizer is **useless for Chinese** (`沙箱逃逸` matched 0), `trigram` matches contiguous substrings rather than a term AND (so it cannot replace the keyword leg), it has a **3-character floor** (short queries return an explicit `tooShort`, never "0 hits"), and punctuation in a query is parsed as **syntax** (`PM2.5` errored until the string was quoted as a literal). The index is **derived** from the semantic index's `meta.json` rather than re-enumerating the database - two enumerations drift, and "the two indexes do not cover the same records" is a failure that reports nothing. It runs with no key, no network and no confirmation gate, and **it is not scheduled**: the semantic index changing means rebuilding it, which is the same open freshness problem, not a second one.
- **Reranking is the largest quality lever in the search path, and the candidate pool is what carries it (D-123, measured 2026-10-18).** Same 40 queries, same seed: no rerank `hit@1 0.550 / recall@5 0.650 / nDCG 0.630`; pool 20 `0.675 / 0.800 / 0.756`;

**pool 100 (the default) `0.825 / 0.925 / 0.884`**. So the ~9 s the rerank costs per query buys the largest measurable gain in the system, and cutting the pool to 20 for a 5x speed-up would cost ~0.15 on every metric - the "optimisation" is refused by the data rather than by taste. Two mechanisms (the noul contract vs the JSON-scores fallback) measured **equivalent at the same pool** (0.800 vs 0.825 hit@1, identical recall), which is what made a clean pool comparison possible after a first, confounded one. Two instrumentation defects surfaced in the process and are fixed: `search()`'s bare `except: pass` silently turned any vector-path failure into a keyword-only search while still reporting `hybrid: true` (now `vector: {used, fallback}`), and `RERANK_STATE.provider` named the *contract* rather than who served it - with `judgeProvider=chat` the Jev contract is satisfied by DeepSeek, so `provider: typesafe` read as "the native API worked" when it had not (now `transport` records the client identity). The lesson is written down:

**pin the mechanism before comparing a parameter**.
- **The `chat` judge path now follows `aiEngine`, so choosing a local engine is no longer overridden (D-124, 2026-10-18).** D-120's `judgeProvider=chat` branch read `deepseekApiKey` unconditionally, so a user with `aiEngine=local` who turned the judge on sent article text to DeepSeek **while nothing in the UI changed** - a privacy boundary broken by a transport choice, not a cost question. `local`/`ollama` now routes through `detect_local_engine()` (`provider='chat-local'`, the same contract validators), an undetected local service returns `None` with a WARN rather than falling back to the cloud, and `claude` is refused explicitly instead of being swapped for another vendor. Seven tests cover the dispatch with a stub engine;

**a live Ollama/LM Studio run has not been done**, so the claim is "dispatches correctly and satisfies the contract", not "the local judge is good".
- **`init` now distinguishes "finished" from "ran", and Windows `9009` carries its own explanation (2026-10-18).** A real report ended with `NT scan failed (exit 9009)`, "✓ 已沿用配置中的密钥", "初始化完成! (4.x 模式)" and "密钥: 已安全保存", then `sessions` was empty on every run. The chain: `getPythonCommand()` falls back to the **bare name `python`** when no candidate passes its probe (runnable *and* `import sqlcipher3`), which on Windows is frequently the Microsoft Store placeholder that exits `9009`; the scan therefore never ran, so "the existing key" had never been checked against this database, and the closing summary was unconditional. The exit code is now translated into the requirement it actually encodes, and the summary is gated on whether **this run** obtained a key (memory-scan match or passphrase derivation) - otherwise it prints a failed-init heading and the three steps that fix it. The underlying fallback in `getPythonCommand()` was deliberately left alone: other commands do work on a plain `python`, and turning the fallback into a hard failure would break them to improve one message.
- `build_index` had never indexed any article (`glob(' marriage*.md')` matched 0 of 188 files), so semantic search covered chat messages only. The glob is fixed; **the article corpus will enter the index on the next rebuild**, which spends embedding calls, so it is a deliberate action rather than a side effect.
- Every config key a script reads is declared in `CliConfig`, so `config set` can set it; `test/config_keys_declared_test.py` enforces this with a justification-required exception list. Two keys were found by that audit: `dashscopeApiKey` (read by two scripts, absent from the schema entirely) and `favPassphrase` (a first-class encrypted secret that the allowlist refused). Both are settable now, and `dashscopeApiKey` became encrypted.
- `bizKey` / `bizSalt` are read by three scripts and written by nothing, so that branch is unreachable.

**This entry used to add that `biz_message_0.db` "is always opened via the key derived from `favPassphrase`", and that half was never checked against the three callers**: only `biz_daily.py` had the fallback - `chat_stats.py` and `mcp_bridge.py` errored out with "missing key" and pointed the user at `config set bizKey`, a key that is not in the CLI's writable allowlist, so following their own advice reached `INVALID_CONFIG_KEY`. `biz_daily.py` additionally computed the same key **twice in a row** (a `bizKey` pass immediately overwritten by a passphrase pass), which is what a fork in the logic leaves behind.

**Fixed on 2026-10-01 rather than left recorded**: the derivation now exists once, in `_utils.biz_message_db()`, all three call it, and `test/biz_message_db_test.py` asserts that no other script reads `bizKey` - a pattern check, so a script added later is covered too.

**No configuration surface was added**: the dead branch was deleted rather than given a knob to turn, which is exactly what the original note was protecting against. Verified by running the path that used to fail (`daily-stats` now returns per-account counts; a daily dry run opens the database).
- No script reads a `configService.ENCRYPTED_KEYS` member without decrypting it; `test/encrypted_config_test.py` enforces this statically (accepting the `*_enc` hold-then-decrypt convention). Four scripts used to read `deepseekApiKey` raw. They worked only because that one key is plaintext on the development machine - every other encrypted key on disk is `lock:` ciphertext, so a routine `config set` of that key would have broken all four at once with an error that named the wrong cause.
- **`assistant start` had never once started the daemon on the machine this was developed against.** The child was spawned without `--yes` while `assistant run` confirms through `inquirer` on a stdin the daemon had set to `ignore`, so the child died on the prompt while the parent printed「✓ 守护进程已启动 (pid …)」and wrote a pid file - and `~/.weflow-cli/` contained **no `assistant.log` and no `assistant.pid` at all**, which is how the documented `assistant start` flow turned out never to have completed. The env marker that appeared to guard this was read by nothing and was built as an env **key** containing `=` (`'WEFLOW_ASSISTANT_DAEMON=1'`). Both are gone (D-039): the parent confirms and passes `--yes` explicitly, and success is now **observed** - the child is watched for 700 ms, a dead one is reported with its exit code and the log tail, and no pid file is written. Verified live at the time: it reported `子进程启动后立即退出 (code 1)` with a log tail naming the real blocker - the message channel was not logged in (`wechatOcToken` unset).

**That blocker no longer stops the daemon**: since the local panel (D-045) the channel is optional, `assistant start` comes up in local-entry mode when no token is configured, and the sender allowlist being empty is reported by `assistant status --json` as `channelActive: false` rather than as a failed start.
- **Local data is framed and escaped before it enters the system prompt**, and facts are injected by
  relevance rather than in full. Both come from the same source: a chat message, an article body or a stored
  fact can contain text that looks like our own framing, so the summary and fact blocks are wrapped in a
  `<weflow-local-data>` frame whose tags are neutralised inside the content - data cannot close the frame and
  speak as the system. That is the guarantee; instructions hidden in data are a separate, unsolved problem
  and are not claimed to be solved here. Selection applies a **relevance floor before** the character budget (measured: without the floor, thirty short facts all fitted and "select by relevance" was only sorting - 2,483 bytes of facts per request; with it, an unrelated question injects eight recent facts as a fallback, 791 bytes). The prompt states
  how many facts were withheld rather than implying it sees everything.
- **The assistant's memory is versioned now, and an unknown version is refused rather than guessed at**
  (D-041). Auditing `deepseek-harness` for a memory design turned up something else worth having: it has
  **no long-term memory at all** - it delegates that to third-party MCP providers - but it does pin its
  session format at `0` with a written criterion for bumping and a load-time rejection, which is the cheap
  half of that discipline and the half this repo was missing. The same audit fed three other changes here:
  retention by ratio instead of a fixed turn count (a fixed count is window-independent and goes wrong with
  the model), a fixed eight-section skeleton plus a merge law for the rolling summary (free-form summaries
  were where compression quietly lost information), and fact provenance (`sourceTurn`/`sourceQuote`) so a
  stored fact can be checked against what the user actually said.
- **Non-text messages were being dropped at the reader, and the symptom looked like a model problem.**
  `parsedContent` was populated only for `local_type == 1`; other bodies are zstd BLOBs, and "not a str, so
  empty" discarded them. A 44-message conversation reported three "empty" messages which were a revoke
  notice and two stickers, and the assistant said truthfully that it could not read them - the first
  diagnosis ("the model did not recognise the sticker") was wrong about the layer. Types are now derived
  (`apptype * 2**32 + 49`), zstd is decompressed, and file names, revoke notices and transfer notes are
  carried into `parsedContent`; anything unrecognised still says what it is. The lesson repeats
  one already in this file: when an answer looks like a model failure, check whether the data reached it.
  **This bullet used to claim "quoted text" was carried too, and that was wrong** - the appmsg payload puts
  the reply in `title` and the quoted original in `refermsg/content`, and only the former was ever read.
  See the quote fix below; it is the same mistake one layer down (a field read, a field assumed read).
- **What 30 days of real traffic actually contains** (measured on one archive: 1564 messages across 122
  conversations). Text 69.4%, **images 15.5%**, revoke notices 3.1%, **quote messages 2.4%**, stickers
  2.1%, files 1.5%, everything else (links, video, official-account cards, mini-programs) 2.7%,
  **voice 0.8%**. Two consequences: the plan to give the assistant a voice tool was dropped - 12 voice
  messages a month does not pay for a transcriber on the read path - and the **images** were the one real
  remaining gap, because `[图片]` was all the model got for one message in six. That one is now closed
  (`look_at_image`, D-042): measured on this deployment, a direct chat resolves in 0.9 s and a 30,315
  message group in 18.9 s, and the membership was verified rather than assumed - 380/380 sampled image
  messages resolved to real bytes. Voice transcription (`scripts/wechat_voice.py`, local
  `faster-whisper`, no network) exists but is wired to the **export** path, not the reader, and stays
  there.
- **The assistant reads pictures now, and that is a new class of egress.** Images go to the same
  third-party model the text already went to, but "a sentence about the chat" and "the photograph in the
  chat" are not the same disclosure, so the hold is explicit: `strict` mode blocks it at two layers, the
  `#N` handle is not shown when it cannot be used, and `IMAGE_SENT`/`IMAGE_HELD` are audit lines. The two
  layers are deliberate - the tool declining and the request builder dropping are different statements,
  and only the second one is about what actually left the machine.
- **The audit line, not the prompt, is what makes a fabricated tool claim visible.** The assistant told a
  user it had looked up a conversation and found the bodies masked by strict mode, while `TURN_DONE 264B
  tools=0` showed it never called the tool. The prompt was then changed (privacy state stated as a fact
  about the current mode rather than a conditional, plus a rule that a conclusion about tool output
  requires having called the tool) - but **the causal story first written here was refuted by
  measurement**: 32 real calls across four prompt variants (current, conditional-only, with the model's
  own earlier "blocked" answer seeded in its window, and the complete pre-change prompt) called the tool
  32/32 times. The single live occurrence remains unexplained. Keep the per-turn `tools=N` count: it is
  what separates "it says it looked" from "it looked".
- The daemon runs `dist/bin/weflow-cli.js` **when that file exists**, so a source change does not reach the daemon until `npm run build` runs. Rebuilding is also what makes a daemon test meaningful: before this, the child was a compiled snapshot of the daemon logic.
- "Is this a real article" has one predicate: the frontmatter carries `url:`. Generated artifacts (`README.md`, `行动建议.md`) appear at both `<day>/` and `<day>/<topic>/`, so path-based filtering misses half of them. Both search paths (index building and the keyword fallback) now agree; the fallback previously returned report artifacts as articles.
- Nothing declared in `scripts/` describes behaviour the code does not have. A sweep removed `MAX_ARTICLES` (a fetch cap that was never read), a duplicate `CONFIG_PATH`, `_utils.parallel_map` (no callers), and fifteen unreachable lines after `search()`'s return that documented a `dict` return the function no longer has. A constant whose comment lies is worse than no constant - this is the same failure shape as a field written on one path only.
- A sweep of `scripts/*.py` (compare every top-level function by name and source) finds **25 groups of same-named functions in more than one file, of which all but one differ**. Two of those groups are worth knowing about and neither is fixed:
  - `get_name_map` + `open_db` exist in **six** copies each and are **semantically identical** (differences are whitespace and `except: pass` formatting), so they are safe to unify. Deferred: the shared version needs a lazy sqlcipher loader, and three test files stub `sqlcipher3` at *import* time — a lazy loader would resolve it at call time, outside the patch, and open the plain-SQLite fixtures with the real driver.
  - `parse_frontmatter` exists in **four** copies and they are **not equivalent**: `_utils` keeps the body with `lstrip('
')` and only unquotes when both ends carry the same quote character, while the other three use `strip()` and `strip('"').strip("'")`. Unifying therefore **changes what three commands produce** (leading whitespace in bodies, values with mixed quotes), so it needs a deliberate choice rather than a tidy-up.
- The same sweep over the TypeScript side (`src/**`, `bin/**`, ~18.8k lines) finds **5 same-named groups, and none of them is a defect** - recorded so the next sweep does not have to re-open them. Two were false positives from matching local assignments (`content`, `summary`). `resolvePackageRoot` is the **correct** shape: one implementation in `src/utils/packageRoot.ts` that walks up looking for `package.json` **and** `scripts/`, with `bin/weflow-cli.ts` and three services importing it and wrapping it in one-line local aliases. And the two talker resolvers differ **deliberately**: `talkerUtils.resolveTalker` is the CLI path (server-side search, interactive pick when a name is ambiguous, throws when non-interactive), while `assistantTools.resolveUniqueTalker` is the assistant path (no prompt is possible, so ambiguity always throws) and returns the query unchanged when nothing matches. That last fallback is benign rather than a silent wrong lookup: its only caller does `getMessages(talker)` and reports `(没找到「X」的消息)` from the empty result, so a mistyped name ends in an accurate "not found" instead of a wrong conversation.
- A scan for **string collections written in more than one file** (the `TOPIC_ORDER` shape, which is what the topic fallback bug turned out to be) finds three, and two were real. Both are now single definitions. `MESSAGE_ANCHOR_COLUMNS` moved into `nt_common` - it is the shared NT plumbing that module exists for, and it had **three** copies (a named one, a literal in the same file's `ORDER BY`, and one in the exporter). Its **order is behaviour**: the same tuple is used as a set for the schema check and as the `ORDER BY` key list, so putting `local_id` first would silently reorder every conversation read. It stays a tuple rather than a set (a set would let the order follow the interpreter's hash seed), and a test pins `create_time` as the primary key, the tuple type, and the absence of the literal in both readers. The relevance vocabulary `['低','中','高']` moved to `_utils` beside `TOPICS`, with `DEFAULT_RELEVANCE` naming the fallback that answers why the corpus once read 中 everywhere - it is the value every failed classification path lands on, and 中 reads as a *positive* judgement rather than "not judged". `extract_todos.py`'s identical `['高','中','低']` is deliberately **not** coupled: that is the `--urgency` vocabulary for todos, a different concept that merely shares three characters, carried as a documented exception in the check.
- Several checks added in this pass were written from an assumption rather than from the code, and each is the same mistake worth naming: asserting `jev_client.DEFAULT_RELEVANCE` exists (it does not - `score_to_relevance` always has a level to return, so it needs no fallback); searching the source text for the JSON writer's `tags` default, which flagged the docstring that documents that very pattern; and checking `relevance`'s inline vocabulary by confirming only that the module *imports* it - a mutation test proved "imports the table but writes the literal anyway" sails through an identity assertion, so that check now looks for the literal itself, with a justification-required exception list (the convention `test/config_keys_declared_test.py` already established).
- NT plumbing that two readers need (`discover_message_shards`, `derive_database_key`, `table_columns`) lives only in `scripts/nt_common.py`; both `nt_decrypt` and `export_chat_html` import it, and a test pins it by identity. They used to be four same-named helpers with different contracts - one `discover_message_shards` returned `[the configured database]` when it found no shards, the other returned empty and left the compensation to its caller.
- The topic taxonomy (`TOPICS` and `TOPIC_CRITERIA`) lives only in `_utils`; the prompt path and the decision-model path read the same table. It used to be copied into six files, and the copy inside the prompt had drifted to five categories while `TOPICS` held six - 政治 has 26% of the corpus and had no judging rule.
- One article gets one topic, decided once. The write path used to derive an article's topic from three places - the folder-grouping key (defaulting to `'学术'`), the JSON writer (defaulting to `''`), and the raw field - so one run could emit `topic: 学术` in the md and `topic: ""` in the JSON, with no error on either side. The 2026-09-04 output is that failure in full: 178 articles, all under `学术/`, all `topic: ""` in `.articles.json`, and two of them are "OpenAI 深夜发布 GPT-6 Astra" and an AI-tool launch. The trigger is ordinary rather than exotic - `daily --no-ai`, or a daily run with no API key, skips the classification phase entirely, so no article has a `topic` key at all while the write phase still runs. `_utils.DEFAULT_TOPIC` is now the only fallback, and `biz_daily._group_by_topic()` both normalises and groups in one entry point - so the md frontmatter topic (which is the *group key*) and the JSON topic cannot be different values by construction. It checks **membership** in `TOPICS` rather than emptiness, and reports the count when it fires so a whole-batch fallback cannot read as a normal classification. The **same shape, seven lines away, sat in `tags`** and was fixed in the same pass: the md writer defaulted a missing `tags` key to `[topic]` and the JSON writer to `[]`, so the same articles read `tags: ['学术']` in the md and `tags: []` in the JSON - measured on 09-04 (177 articles) and on no other day, because the 1408 articles of the eight normally-generated days agree completely. Both writers now call `_tags_for_write`, which keeps a *present but empty* list empty (the model extracted no tags is a different case from the key being absent, and merging them would just be a new default written in two places). The field-by-field check of everything both writers carry is now **exhausted** for this writer pair: `relevance` matches on 1591 of 1593 comparable articles (the two exceptions were the 2026-09-05 residue of an accidental local run; that day's `.articles.json` has since been rebuilt from its md files, so re-running this comparison no longer shows them), and `title` / `source` / `date` / `url` come from the same source values. `summary` looks like it disagrees on 79 articles, but that is not a live path: both writers read the identical expression (`biz_daily.py` lines 158 and 996), and the mismatches are day folders whose md and json were written by **different generations of the pipeline** - the md carries the older `## 深度解析` structured summary while the JSON carries the current prose one. The same folders show it more starkly: 2026-08-27 has 196 md files with no JSON counterpart and 2026-08-30 has 218 with the JSON holding zero entries. Regenerating those days is what would make them consistent; it is not a code defect. The fallback value is still a **guess**: the honest label for these articles is "unclassified", and introducing a real `未分类` category would change the folder layout, the HTML sections and every literal topic comparison, so it is not done. `TOPIC_ORDER` is still copied verbatim into four scripts that iterate it to lay out report sections; those are deliberately **not** unified - `create_reading_notes` and `generate_html` have no `_utils` import edge, so adding one makes whether the command runs depend on the caller's working directory - so `test/default_topic_test.py` asserts all four copies still equal `TOPICS`. Adding a seventh category now fails the tests instead of silently dropping a section from the report.

**The same shape recurred on 2026-09-26, in a new writer, and this is the second time.** `backfill_articles.py` (the
historical-article importer, see CHANGELOG) did not set a `topic` at all in its first version, so `_group_by_topic`
folded a whole day into `DEFAULT_TOPIC` - 106 of 106 articles under `学术/`, exactly the 09-04 failure above with a
different writer. What caught it was the same signal this paragraph describes: the fallback count in the output
(`主题兜底 113 篇`), which is why that counter exists. The lesson is not the fix, which was one line (`_guess_topic`,
the same fallback `biz_daily` uses when AI classification fails), but that **a counter reporting a whole-batch
fallback is a defect report, not a statistic** - it was in the output and read past once before the assertion
`'学术' != 'AI'` in a test made it undeniable. `test/backfill_articles_test.py` now pins it, including a mutation
check (replacing the guess with the default fails three tests).

**Historical backfill is a separate line from the daily pipeline, and stays separate - but the two now share one
body cache.** Since 2026-10-14 the backfill fetches through the daily's own `biz_daily.fetch_article_cached`
(write-through to `output/.cache/fetch/<md5(url)>.md`, successes only), so a backfilled day can be produced the
official way afterwards without touching the network: `daily --date X` reads those bodies and its 8-12 s
inter-article throttle never fires on a cache hit (the sleep lives in the daily's *call loop*, not in the fetch
function). The pipelines themselves stay separate for the reasons below - different outputs (text vs
HTML+images), different fetch policy (concurrent, no throttle here vs serial and deliberately throttled there) -
and each side keeps its own `--no-fetch-cache` for a forced refetch (same name, same meaning: skip the read,
still write the result back). **Who warms that cache and who reads it:** since 2026-10-16 `daily
--prefetch-bodies` warms it concurrently before the fetch phase (so the phase is cache hits and the throttle
never fires), and the backfill warms it as a side effect; **the semantic index does not read it at all** -
feeding full bodies to the embedding was measured that day and showed no gain (D-118), so the cache serves the
display path (`search --with-text`) and the daily's running time, not retrieval. Neither of the two
image-carrying outputs is needed for the knowledge base, and the difference is not marginal: the daily path stores
`output/biz-daily/<date>/` (article HTML plus images, ~1.1 MB/article) *and* an identical copy under
`wechat-vault/Sources/WeChat/<date>/` (`pipeline.py:133`), so the same 35,463 articles would cost ~65 GB the daily
way and ~0.6 GB as text. That "identical copy" describes the **daily** path only - since 2026-09-28 the backfill path's copy goes through `strip_wx_ads_document`, so it is no longer byte-identical to `biz-daily` (the original stays there, and D-055 explains why the cleaning had to live inside the copy step rather than the fetch). That measurement is what settled the design; the 10-minute timeout and the serial fetch loop
were symptoms of the same mismatch, that this path was built for one day at a time.
`--topic` narrows a run to one topic, and it is the script's **own** classifier that does the narrowing - `_guess_topic`
reads a title and an account name, never the body, which is what makes pre-filtering possible at all and also what
bounds the claim: the AI set is the keyword's, not the daily line's model's, and these articles have never been
through a model. Partially backfilled days are marked (`topicFilter`, plus `truncated` for a `--limit-per-day`
slice, plus `fetchFailed` when a body fetch failed **in that run**) so `day_done` will not mistake one for a
finished day - D-060. `fetchFailed` differs from the other two in one way worth knowing: it is **not sticky**,
because a later full run retries the failed articles (they are still short-bodied, so they stay in the todo list,
and the ones that succeeded are cache hits) - so a run with zero failures clears the marker. Keeping a fetch
failure and a genuinely short body apart matters: the first is retryable, the second is a property of the
article, and before the split a single network hiccup was written down as "skipped N (body too short)" with the
day still marked complete, i.e. those articles were buried for good (measured elsewhere in this file: 28 of 84
failures were transient and did come back on retry). **Run the same day**: the AI subset is
fetched and on disk - **1,702 of the 1,758** in-scope articles across 156 days (96.8%), needing 1,208 network fetches;
`output/biz-daily/<day>/AI/` holds them, no other topic directory was created, every one of those days carries
`topicFilter`, and a full run would skip **0** of them. The 56 not pulled are not a fetch defect: re-probing all 84
failures individually shows **28 were transient** (the retry produced the body, and they are inside the 1,702),
**44 are gone for good** (37 "deleted by the publisher", 7 "removed for violation"), 9 serve a page with neither
content nor a deletion notice (8 of the 9 from one account, so it reads as that account's back catalogue having been
withdrawn), and 3 are image-only. Two things that surfaced here and matter before trusting `day_done`: a failed fetch
is **permanent for that day**, because the day is marked done by whether it holds any article at all; and `--refresh`
rewrites `.articles.json` from that run's results, so an article failing a *second* time drops out of the index while
its md stays on disk - 4 of the 35 re-run days did exactly that, and their entries were put back by hand from the
run's snapshot (add-only, and only for md files that exist). All 156 days now have exactly as many index entries as
article files. **The other five topics were then fetched the same way**, which is what exposed the last defect of
`--topic`: `write_day` rewrote `.articles.json` from that run's results, so the second pass dropped the first pass's
entries while its files stayed on disk. The index now describes the **day**, not the run - other topics' entries are
carried over and merged (de-duplicated on the name the file actually has), `topicFilter` becomes the union, and it is
**removed** once that union covers all six topics, since otherwise the day could never converge and every later full
run would refetch the window. `truncated` is sticky, an unreadable index is kept as `.articles.json.bad`, and
`--topic` takes repeated flags as well as commas (the same flag in `article_notes.py` is repeatable, so
`--topic AI --topic 学术` had been silently acting on the last one only). Verified over the window: **8,754** entries
across 157 days, **0** days where the index and the directory disagree, **0** entries lost across the two passes, and
155 of the 157 days now count as complete - the two that do not are days that hold no articles of the topic they are
missing (one is AI-only, one has no AI at all), so nothing is pending on them.

**Concept extraction is the one step that costs money per article, and its cost is now measured rather than
modelled.** `article-notes --topic` filters the corpus, because measured over the 3,498 backfilled articles news is
57% and AI 28%, so carding only AI removes more than half the spend. The per-call figure came from the account
balance (120 probe calls, ¥0.22, **¥0.0018 each**, ≈¥30 for 16,600 articles) rather than from a price table -
DeepSeek's published prices exist in at least three mutually inconsistent versions for the same model. That
measurement also produced a fact no price table holds: the balance was ¥27.12, so the unfiltered run would have
stopped partway through with an insufficient-balance error rather than a clean finish. Two plausible-looking
savings were measured and are **not** levers: `MAX_ARTICLE_CHARS` (3000) never binds because a real call sends
~1,394 characters, and the fetch step is not the cost driver. The remaining unmeasured lever is media de-duplication
(major outlets republish the same story; 红星新闻 holds 2,040 articles, 政事儿 2,297) - it is not quantified here
because the title-similarity measurement has not been run, and quoting an unmeasured saving would be a guess.

**Concept page filenames collide when names differ only in case, and on Windows that silently merges pages.**
Measured on the full run: 1,984 concept names produced **1,963 files**, because Windows' filesystem is
case-insensitive - `Codex` / `codex` / `CodeX` are one file, as are `Claude Code` / `claude code` and 30 other
groups (`OpenClaw` / `openclaw` / `openClaw` / `Openclaw`). Every name has a file (checked with `Path.exists()`),
so nothing is missing; what happens is that the later write wins and the earlier one's content is gone. **This is
pre-existing** - the name sanitisation and the filesystem are unchanged by the concurrency work - and it is **not
fixed for the pages already written**, because fixing those changes filenames in the user's Vault. What *was* fixed on 2026-09-27 is the future: the model-free page builder skips a name whose `casefold()` already exists (`compile_wiki.py:699`), and `--merge-duplicates` groups by `casefold()` (`:840`), so new pages no longer overwrite one another - the remaining problem is the historical loss, which is a restore decision rather than a code change. The measurement above also predates the current 22,374-page corpus. The measurement that found it was also a
lesson in method: comparing a *set of expected filenames* against `glob('*.md')` reported "40 pages were never
written", which was wrong; the directory listing collapses case-variant names, so the set comparison disagreed with
the filesystem. Checking `Path.exists()` per name gave the true answer (0 missing) - **for "is this file there",
ask the filesystem, do not compare name sets.**

**The Vault's layers and which of them are supposed to be empty.** `000_Inbox` / `003_Ideas` /
`004_Permanent` / `005_Reference` / `006_Projects` / `008_MOC` / `999_Archive` are created by `vault init` for the
**user's own notes** and stay empty until `vault promote` (or the user) fills them - their emptiness is the design,
not a gap. `Sources/` holds **raw material** (`Sources/WeChat/<date>/` from the daily pipeline *and* from `backfill_articles --vault-sync`; the backfilled copies have the WeChat interface phrases stripped, frontmatter and fenced code blocks excepted, so "raw" is the right word only for `output/biz-daily`, which is the archive - see D-055),
`Sources/WeRead/` from `sync_weread`), `001_Daily` holds one diary page per processed date, `002_Literature` holds
the reading notes, `Wiki/` holds the **article line's** generated concept pages plus `00-Overview.md`, and `Chat/` holds the
**chat line's** (`Chat/Concepts/`, `Chat/00-Overview.md`) - one Vault, two knowledge bases, split on
2026-09-27 at the user's request (D-051 records why every reader had to be told about both: reading one of
two directories is silently wrong, not broken). Since 2026-10-10 the two lines also have separate **concept
namespaces** (D-104): the same name may hold a page on both lines, graph node ids are line-qualified
(`wiki:DeepSeek`), and `wiki lint` reports the overlap in its `crossLineSameName` section instead of counting
those pages as duplicates. Measured on 2026-10-10: **36** names have a page on both lines and **539** article-line
links point at one of them, so the rule this replaced ("one name, one page, library-wide") was never true of the
data on disk. What that rule protected is real and unchanged - a bare `[[DeepSeek]]` in Obsidian resolves
deterministically but not necessarily to the page you meant - and it is now **reported rather than prevented**;
the two ways to actually fix it (a root per line, or path-qualified links) are left to the step that splits the
roots, so until then clicking such a link is genuinely ambiguous.

**Resolved on 2026-10-10 the second way (D-106): the vault stays one library, and links that name a
both-lines concept now carry the line's path** (`[[Chat/Concepts/DeepSeek|DeepSeek]]`). Measured before the
rewrite: 36 shared names, 477 pages, 539 links (462 in concept pages, 36 in the index pages, 41 in the chat
cards; none anywhere else in the vault). The rewrite was checked by reverse audit rather than by sampling -
`ambiguousLinks` went 462 → 0 while every other lint count stayed identical (49,956 pages, 9 broken, 0 orphans,
1 empty, 0 within-line duplicates, 36 cross-line names, 10,324 aspirational) and the graph's three scopes are
byte-identical to before (48,429/144,628, 1,527/878, 49,956/145,795). **What is not solved**: a *new* collision
will be written bare again until `wiki compile --qualify-links` is re-run, which is why `wiki lint` grew an
`ambiguousLinks` section that names the fix. Since 2026-10-10 the **readers** carry the same
line too (D-105): `search`, `chat`, `vault search`, `vault rag` and the assistant's `search_semantic` /
`search_knowledge` all take `line: wiki|chat|all`, default to the article line where the user sees it (the
*functions* default to `all` so a caller that forgets cannot silently halve the search), and every output says which
line it searched. The semantic side carries this as a mask applied **before** the top-k sort over one shared index.
**Limitation, updated 2026-10-15**: the vector path now runs against a **real** index on this machine (the user
supplied a `dashscopeApiKey`; the index holds 16,027 records - 10,759 articles + 5,268 chat messages - and real
searches were run through the CLI). What the measurement changed is the *shape* of the limit: no longer "never
exercised", but "the article line ranks weakly" - raw cosine only, because rerank is blocked here (Typesafe returns
`HTTP 451: not available in your region`), scores clustering inside 0.49-0.58 and **not comparable across queries**
(0.58 on one query need not mean "closer" than 0.50 on another), and a compound query losing its rarer half
("卫星遥感反演气溶胶光学厚度" returned 气溶胶 papers first and 遥感 at rank 4). **The cause was found the same
day, and it was not the truncation**: none of the 10,759 daily `.md` files in that window contains `## 正文`, so
every article fell back to `content[:1000]` and only YAML metadata was embedded (sampled 300: 100% contain
`title:`, median CJK ratio 0.16). The extractor now reads the real structure instead (0.16 → 0.80 median CJK
ratio, 299/300 files) with a test that fails if it is reverted; **the index needs a `--full` rebuild to pick that
up**, because an incremental build embeds new ids only (see D-109). Cost was measured the same day: the build shipped ~5.87M characters (~¥2
estimated), one query ~12 tokens. The mask itself is still pinned against a hand-made fixture index, since a fixture
**A recall baseline now exists (measured 2026-10-15, index of 15,995 records), so the next change has something to
be compared against.** Three batteries, all with a known correct answer: (a) 80 auto queries built from a record's
own text - 12-character verbatim fragments recall@10 = **13/20** on the article line and **12/20** on chat; titles /
first-30-characters recall@10 = **20/20** on the article line and 16/20 on chat; (b) 10 hand-written questions, each
with a literal "the answer must contain this" anchor: **10/10 present in the index**, first anchor-bearing record at
rank 1 for **9/10** (the miss sat at rank 14); (c) a plumbing self-check that returns the stored text to rank 1
16/16. The split matters: **title-like lookups are near-perfect, verbatim-fragment lookups are not** (median rank
5-6), which is the price of one vector per record with the first ~500 characters embedded. Two readings that are
easy to get wrong: **coverage is not recall** (the article line is the last 30 date directories, 2026-09-12..10-13,
chat is 90 days, so a miss outside that window is a coverage gap), and **"how many records contain the anchor" is not
precision** - one of the ten anchors was satisfied by a "recommended reading" footer on an unrelated article.

**Per-account lookup needed an attribute filter, not vectors (same day).** The window holds 10,759 articles from
**413 accounts** (largest: one tabloid with 908, then 632 and 529 - the top three alone are ~19% of the window, and
they are general news, not air quality). Searching an account's name returns only 0-3 of the top 10 from that account,
because the name lives in the record's `id` (files are named `<account>-<title>.md`) and not in the embedded text -
the frontmatter's `source:` left the embedded text when the article body extraction was fixed. `search --from <name>`
now filters on that id (substring; article line only, since a chat message has no source account) and says so when an
account has no records instead of returning nothing. Verified on the live index: without the filter, `暗访` returns
0 of 5 from the tabloid; with `--from 红星新闻`, 5 of 5 are its own. It hands back the right **pool**, not a better
order inside it - ranking within a general-news account is still nearest-neighbour, so a topical query can return
that account's unrelated stories.

**A precision baseline was measured the same day, and it has to be read split - the raw number is misleading on its
own.** Ten fixed questions, top-5 each, every item labelled relevant / partial / irrelevant by the configured
DeepSeek model against one stated criterion ("does this item answer what was asked"), **not** by human label - and
not independently spot-checked yet beyond the author's own read of all 50. Raw strict precision@5 = 12/50 = **24%**
(loose, counting `partial`, 62%); after collapsing identical texts it is 12/46 = 26%, so multi-account reposts cost
only ~8% of the slots. The split is what matters: **content questions ("what does X say") score 12/32 = 38%**, while
**procedure questions ("how do I use X / where do I find Y") score 0/14**. Two of the three worst queries are
**coverage, not ranking**: the index contains **zero** records mentioning `HYSPLIT` (and zero with `后向轨迹`), one
with `在线监测`, two with `政策文件` - a corpus of 公众号 articles has no manuals in it, so no ranking change can fix
those. Even inside the content half the shape is the same one the recall battery showed: precision@1 is 5/10, and the
entries below the first are usually same-domain **neighbours** rather than answers (a monitoring question returns
aerosol-formation papers; an air-quality-forecast question returns wind-power and tropical-cyclone forecast papers).
That is the signature of one vector per record with only the first ~500 characters embedded and no rerank available.

**A repeatable harness now carries these numbers.** `scripts/recall_eval.py` builds its ground truth at run time
from the index itself (a uniqueness-checked 12-character fragment from the middle of a record's own text, and the
record's title / first 30 characters), reports the standard metric set (Recall@1/5/10, MRR@10, nDCG@10, Hit@1) plus
**coverage** - so a query whose answer is not in the corpus at all is reported as a coverage gap rather than counted
as a ranking failure - and requires `--yes` because each question spends an embedding and leaves the machine. Running
it immediately found a recall win: adding two gates to the keyword side of the fusion (only documents matching a rare
term vote, and only if their BM25 score is within 0.5x of the best; no rare term in the query means the keyword side
abstains) took fragment recall@10 from 0.91 to **1.00** and hit@1 from 0.60 to **0.80**, moved title hit@1 from 0.83
to 0.86, and left the hand-written-question battery unchanged - where the **ungated** version of the same fusion
measured exactly like pure vectors on all three batteries. Fusion is on by default, and **rerank is live** since the same day (it falls back to the configured chat model, since the Jev contract is region-blocked here): on the same 40 questions hit@1 0.55 -> **0.75**, recall@5 0.65 -> **0.93**, recall@10 0.75 -> **0.95** and nDCG@10 0.63 -> **0.85**; the last step of that was the rerank **candidate pool**, raised from 20 to 100 by default after the pool curve 20/50/100/200 measured recall@10 0.82 -> 0.88 -> 0.95 -> 0.95 - which clears the published production thresholds (Recall@10 >= 0.90, MRR@10 >= 0.75) - see D-112 and D-113 (the latter also corrects a "regression" in D-112 that re-measured as noise); D-111 (which
also corrects D-110's "harmful" conclusion: the fault was function words voting, not fusion).

**One lever is measured dead, not merely unproven: filtering the index by `relevance`.** In this window every one of
the 10,759 articles carries `relevance: 中` - the window is mostly backfilled days, and the backfill path deliberately
does no AI work, so the field holds a default rather than a judgement (see the `result` sub-scores in the quality
notes: `relevanceScore` only exists where the judge actually ran). It therefore has no discriminative power here and
must not be proposed as a precision fix without first checking that the judge ran for those days.

is what a unit test can hold. Two things about this were
wrong on 2026-09-27 and are now fixed: the concept directory was **declared in two places** (`VAULT_DIRS` said
`007_Wiki/Concepts`, every writer and reader used the top-level `Wiki/Concepts`), so `007_Wiki/` was created and
never filled; and the historical import skipped `Sources/` entirely (it would have carried ~33 GB of images), which
left raw material for 11 days against reading notes for 175. `backfill_articles --vault-sync` copies the `.md`
files only (~400 MB) and copies per-file rather than replacing the day's directory; re-running it is safe and is also how the Vault's copy gets re-cleaned after any change to the cleaner. Its day-selection rule was **wrong until 2026-09-28**: it keyed off a `backfilled` marker in `.articles.json`, a key only the backfill writer sets, so the 12 days produced by the daily path were copied never *and* reported never - two of them (08-24, 08-25) had no directory in the Vault at all. It now asks whether the day holds a `.md` besides `README.md` (187 → 199 days, 33,232 → 35,463 files). **The lesson recorded here is
about how the second one was missed**: the omission was disclosed in conversation, and a caveat that exists only in
chat is not a caveat - it left no trace the user could find, which is why it surfaced as "the vault looks stale".

**The Vault's notes embed Dataview queries, so the Vault has an external dependency the repo does not carry.**
34,092 reading notes and 176 daily notes each contain a `dataview` code block (100% of both), and the templates are
the only place the queries are written - `RELATED_QUERY` and `DAILY_QUERY` exist as single constants because both
the template and the rewrite pass need them. **Dataview is a community plugin and `output/` is gitignored, so it
must be installed per machine** (0.5.68 here, enabled via `.obsidian/community-plugins.json`); after installing,
Obsidian has to be restarted before it loads, and the user must have community plugins enabled. Measured on
2026-09-27, when the user reported the vault "looking stale": the plugin was absent AND every query was wrong
(`SORT date` on a corpus that stores `published`; `WHERE created = date(...)` on a field that is the *generation*
date and is therefore identical across all 34,092 notes). **Changing the templates fixes nothing on its own** -
`create_reading_note()` returns `skip` for an existing note - so `--refresh-queries` exists to rewrite the block in
place; it is idempotent, never touches the rest of the file, and reports rather than guesses (7 notes have an empty
topic and are counted separately).

**Declaring a directory is a promise that something writes to it, and the Vault had three unkept ones.** This is
the same shape as the `007_Wiki` bug and it recurred twice more in the same audit: `Wiki/Entities/` and
`Wiki/Topics/` were listed by `vault init` **and described in the generated `README.md` as if they existed**
("实体页（公众号、作者等）", "主题总览页") while no code writes either, and `.obsidian/app.json` pointed
attachments at `Assets` while the layout creates `_attachments` (that literal appeared exactly once in the
codebase - an outlier, which is the same tell as before). Both are now removed/realigned. Because the two layout
lists live in different languages (TS CLI and Python script) they cannot share a constant, so the agreement is
pinned by test instead - the pattern this repo already uses for four copies of `TOPIC_ORDER`:
`test/create_reading_notes_test.py` parses the CLI's `dirs` array and asserts it creates everything `VAULT_DIRS`
expects, contains no `Wiki/*` subdirectory other than `Concepts`, and that `attachmentFolderPath` names a directory
the layout actually creates. Three mutation checks confirm each assertion bites.

**The existing Vault had never been initialized.** It was built by `create_reading_notes`'s `VAULT_DIRS` (just
`mkdir`), so `README.md`, `Templates/article.md`, `.gitignore` and the configured `.obsidian/app.json` were all
missing - `.obsidian/app.json` existed but was `{}`. Running `vault init --yes` once fixed that. **Order matters
here**: Obsidian was closed first, because it keeps `app.json` in memory and writes it back on exit, which would
have discarded the corrected `attachmentFolderPath`. The `README.md`'s directory table was also rewritten: it now
describes the real layout and states explicitly which folders are meant to stay empty (the `000`-`008` series is
for the user's own notes and only `vault promote` fills them), because "empty because it is your layer" and "empty
because nobody built it" look identical to a reader.
- The stored corpus under `output/biz-daily/` shows **two README generations**, and no code in the repository produces the older one (checked by searching every README writer: the only ones left are `biz_daily` and `fix_topics`, and both emit tables). The older generation - the numbered list, on the eight days 2026-08-27..09-03 - rendered **every article link's text as `---`** (1446 links across those days, the only well-formed entry being the `行动建议` one). That text has been repaired in place from each target file's frontmatter title, leaving the numbered format, the entry order and the recorded counts untouched, with each original kept as `.README.before-title-repair.md`. The counts were **not** changed even where they differ from the directory (226 in the README vs 228 articles on 08-27, 205 vs 217 on 08-30): a README count describes the run that wrote it, whereas the folder accumulates, so "they disagree" is not by itself an error.
- Two days whose `.articles.json` was effectively absent were rebuilt from their md files: 2026-08-27 held 33 entries against 228 articles (14%) and 2026-08-30 held 0 against 217. Both are marked with a `reconstructed` block naming the reason, the recovered fields and what was excluded, and the originals are kept as `.articles.before-reconstruction.json`. The **topics are copied from the md and verified** - every entry agrees with the "one topic per source across days" map (228/228 and 217/217), which is what makes copying legitimate here; on 2026-09-05 the same check fails, so that day's unclassified articles are recorded as **unknown (`""`) rather than as the md's `学术` fallback**. The `行动建议.md` report artifact is excluded from all of these, on the same `url:`-in-frontmatter test the search paths use - the first attempt at the rebuild included it as an article.
- **Every stored day's `.articles.json` now describes that day's articles, and the convention it follows was recovered from the days that were never rewritten rather than assumed.** That convention has three parts, and all three were needed before the six rebuilt days matched the six untouched ones: the JSON **excludes the `收藏/` collection** (a separate set, synced by its own command - read off 2026-08-25, whose 186 entries are its 184 articles plus 2 orphans, not its 197 files), **excludes report artifacts** like `行动建议.md` (the article predicate is `url:` in the frontmatter, the same test the search paths use), and **includes entries whose md was never written** because the body was too short - `biz_daily` prints `[SKIP] 内容过短` and skips the file while still recording the article, so an entry with no file on disk is expected rather than a dangling pointer. Checked across all twelve days: no article on disk is missing from the JSON, no favorite is in it, and the only entries without a file are those short-content orphans (08-24 has 2, 08-25 2, 08-28/09-02/09-04 1 each, 08-29 2). Six days were rebuilt from their md (2026-08-24, 08-27, 08-28, 08-30, 08-31 and 09-05), each carrying a `reconstructed` block with the reason, the recovered fields, the scope, and the topic verification - and each keeping its original as `.articles.before-reconstruction.json` (09-05's as `.articles.overwritten-by-accidental-run.json`) with its `generated_at` preserved in the new file.

**Two mistakes were made and corrected inside this work, and they are the same class**: the first rebuild counted `行动建议.md` as an article, and the first rebuild of four days also pulled in the `收藏/` copies and dropped the short-content orphans - that is, it quietly changed what the file *means* instead of completing it. Both were caught by checking the rebuilt days against the untouched ones. 2026-09-04 is left exactly as it was: its 178 empty topics are the record of the failure this session fixed, and rewriting it would destroy the evidence.
- **Jev cannot rank conversations for search, and this is measured rather than assumed.** The first design of `route_cards` put one card per conversation (type, message count, span, recency, name, query-term hit counts) into a single request and asked Jev which ones were relevant. Both question shapes failed: as a per-card `noul` every candidate landed at 0.50-0.51 (a coupon group with one message sat in the same band as the conference group with 213 hits, and the model left out the session that most deserved opening), and as a per-card `score` on a 0/1/2 scale all 20 candidates scored 1.74-1.76 regardless of whether they had 247 hits or 8. Sorting the same data locally by hit count ranked it correctly. The card simply carries too little for the judgement being asked (the model has never seen the conversation), so the shipped tool **ranks locally and keeps Jev only for the one job it does well**: choosing the real query words from the n-gram fragments. A second `noul` finding is recorded with it - the answer is a **probability float** (0.98 for a true claim, 0.01 for a false one), so reading it as a boolean makes every question look answered "no"; the run printed "it thinks none of these words are what you want" when the truth was that the parser read the wrong field.
- **A limited run still writes a README that describes the whole directory.** `biz_daily`'s README and its `今日简报` are built by scanning the day's existing `.md` files, not from the articles that run fetched, so `--limit 6` on a day that already holds 191 articles rewrites the index for all 191 and reports `共 191 篇推送`. This is not a bug (the README is supposed to describe the day's folder) but it is misleading as a check: a limited test run leaves no trace of its own limit in the README, and the only sign is the count. Use the run's stdout progress lines - not the README - to tell what a partial run actually fetched.
- **`tags` is the configured category for any source that has one, by design.** The prompt for a categorised source is summary-only and explicitly says *不要输出主题、标签、相关度或概念字段*, and the code sets `tags = [category]` itself. Measured over the 1584 articles of the 11 stored days: 1396 carry exactly `[topic]`, 182 carry none, and only **6** carry real extracted tags - and those 6 are the corpus built without configured categories. The checkable signature is that **on every one of those days each source maps to exactly one topic** (36/40/15/43/41/27/35/36/3/36/6 sources, no exceptions), which is what topic-from-config produces and per-article classification does not. A live call through the production prompt returns real tags (`AI与数学, 人类数学家, 数学共同体, 人机关系, 学术人文`), so extraction itself is not broken - it is simply not asked for on that path. Practical consequence: to get meaningful tags for a source, leave its category unconfigured (and accept that its topic then comes from classification rather than from you).
- **No real artifact on disk carries `includeScore`.** The six files in the 2026-09-05 output directory were written before that field existed, so the field has never been produced in a real run - which is why calibration has to re-score articles rather than read stored values.
- The report's admission threshold (`INCLUDE_THRESHOLD = 0.5` on `includeScore`) is provisional in the same way and, unlike the old rule, it is actually applied: both loaders call one predicate. Turning it on **reduced** what the report collects, because the primary loader previously collected everything unfiltered. On a 6-article trial the scores straddled the cut point (0.48 and 0.63 on two engineering posts), so the cut point is doing real work rather than being decorative.
- **Four read-only "questions WeChat cannot answer" commands ship as CLI, not just scripts.**
  `today` (cross-year same-day recap), `network` (shared groups / introduction paths from `contact.db`),
  `promises` (what I said I would do, with the follow-up evidence), `timeline` (one account's articles
  over time). All four are `--json`-capable and read only; none sends or calls the assistant layer.
  Two shared traps were fixed while wiring them: **contact names live in `contact.db`, never in the
  message shards** (looking for a `contact` table there silently yields ids, so every name printed as
  `47966561144@chatroom`), and **the configured `wxid` may carry a suffix the `Name2Id` table does not**
  (`wxid_账号A_后缀` vs `wxid_账号A`), which made "messages I sent" match nothing until the comparison
  became prefix-tolerant.
- **Voice transcription works once four decode settings are on - measured 2026-10-22.** Default
  `model.transcribe(...)` returned verbatim repetition (`我做的事情都没有做过` x3) on dialect-heavy clips,
  which is Whisper's self-conditioning failure mode rather than an audio problem: the decode side was
  verified good (15878-byte SILK → 8.4 s of 16 kHz mono, peak 27613, 46% loud samples, and decoding at
  8000 vs 16000 Hz yields the same 8.38 s so PILK resamples rather than shifting pitch). The fix is the
  combination in `transcribe_wav`: `condition_on_previous_text=False` (breaks the repetition chain),
  `vad_filter=True` (silence is what invites hallucination), `compression_ratio_threshold=2.0` with a
  `temperature` ladder (so a repeating output really escalates instead of stalling), and
  `repetition_penalty=1.15`. Measured after the change: **4 of 5 clips readable**
  (`你填一下交通补贴20元 兄弟`), where before it was 0 of 5. Residual errors remain on heavy dialect and
  are reported as-is; there is no claim of accuracy here.
- **Voice enters the *phrase* index, not the semantic one.** `build_phrase_index` appends
  `output/.voice_index/voices.jsonl` as `type='voice'`, so `search --phrase` finds what was said out
  loud - the one content class WeChat cannot search at all. It is deliberately kept out of the semantic
  index (a second embedding bill for a dialect-approximate transcript is a bad trade) and out of the
  `wiki`/`chat` line filters (those two are user-chosen scopes; voice is a third kind of evidence).
  `voice_transcribe.py` owns decode + cache + resume, and the cache is content-addressed so a re-run
  after ids shift still hits.
- **Message shards are split by *time*, not by account or by size - measured 2026-10-22.** The four
  `message_*.db` files on this machine each cover a consecutive span, oldest to newest:
  `message_2.db` 2024-03-29 ~ 2024-08-28 (1 conversation table), `message_1.db` 2024-08-30 ~ 2025-08-28 (2),
  `message_0.db` 2025-08-31 ~ 2026-08-30 (122), `message_3.db` 2026-08-30 ~ 2026-10-22 (84). Two consequences
  worth knowing before reading anything into "missing" history: the **earliest record is 2024-03-29** (that is
  where this account's data starts, not a reading failure), and a *year* can look empty while the shard holding
  it holds almost nothing - the whole of 2024 lives in 3 conversation tables across two shards. `discover_message_shards`
  reads all of them, so `on_this_day.py` correctly reports "no chat that day" rather than failing to look.
- Message reads select only the columns the reader consumes, resolved per shard from what that shard actually has. `nt_decrypt` reads six (`local_id`, `server_id`, `local_type`, `real_sender_id`, `create_time`, `message_content`) and a WeChat version that renames or drops any other column of the message table therefore cannot make a shard unreadable. What is lost is reported, not swallowed: a shard lacking one of those six is read anyway and named in `missingColumns`, while a shard where none of them is present is reported as `SCHEMA_MISMATCH` and makes `coverage` partial. `export_chat_html` reads rows positionally, so there a missing column keeps its slot as `NULL` instead of shifting the fields after it. Both are verified against synthetic shards only - no future WeChat schema has been tested.

- **Topic exclusion is a display-layer switch, and that is a measurement result rather than a preference.** `dailyExcludeTopics` (or `--exclude-topics`) removes a topic from the daily report and the reader page; the article is still fetched, judged and archived. Filtering *before* the fetch was the original ask and was rejected on evidence: from a source name plus a title and the platform digest - everything that exists pre-fetch - the type judgement agreed with the source-level configuration on only **60%** of 217 articles, with 48 false positives, and there is no gold standard either way. A dropped fetch is irreversible (nothing is archived, and the page is not the same weeks later) while an unwanted article costs only attention, so the decision is deliberately placed where it can be undone by regenerating. The exclusion is orthogonal to `--include-all` and to the inclusion score, and **all three lists in 我拿不准的 are filtered** - passing the exclusion set to `admits()` in the "not admitted" list had the opposite effect and surfaced the excluded articles (that list is populated by exactly the articles being excluded). One predicate (`is_excluded_topic`) now serves both directions. Excluding the focus topic is refused with a WARN, because the result is not an empty report but a misleading one: it exits with "未找到文章，请先运行 biz_daily.py". The key is registered in all four `configService` literals plus `bin`'s `configurableKeys`, which `test/config-keys.test.ts` now enforces - a key missing from defaults or `clear()` survives `config set` and then quietly disappears.
- **The source-level prior is recorded, never acted on.** Every daily appends `(source, topic)` counts for the articles it archived to `~/.weflow-cli/source_topics.json`, and names the sources whose history is stable and lands in an excluded topic (`来源先验: 甲号 → 新闻（20 篇里 19 篇 = 95%）`).

**Nothing is skipped.** The table has to be measured rather than authored - the pre-fetch guess it replaces was already measured at 60% - so recording is a prerequisite for a future skip decision, not that decision. It lives outside the repository because it holds 公众号 names (a test asserts this), counts are append-only, and only articles that landed on disk are recorded, so the table and `output/` describe the same corpus. Thresholds (8 samples, 80% share) are **provisional and uncalibrated**. `stable_source_topic` returns `None` for "not enough history yet", and callers must not read that as a default topic - skipping a source *because* it is unknown is the worst failure available here. Whether a stable source is ever skipped before the fetch remains the user's call, to be made on the printed numbers.
- Skills are **not** an extension mechanism in the capability sense: installing one adds no tool, executes no code, and
  reaches no configuration, database or arbitrary file. `read_skill` can only return a file named `SKILL.md` that a
  directory scan already produced, so a traversal-shaped id (`../config.json`) is not a path at all - asserted case by
  case. Symlinked skill directories **are** followed, deliberately (developing a skill in a checkout and linking it in
  is a normal workflow, and the link is placed by the user); this is a known and accepted behaviour, not a gap. The id
  rule is wider than the Anthropic Agent Skills specification on purpose - that spec would reject 5 of the 28 skills on
  the development machine - so an id like `clz_docx_to_mp` is usable and warned about rather than refused. There is no
  installer, no update path and no per-agent deployment: the roots are read, not written. `read_skill` truncates a body
  at 8 KB and says so.

- Scene matching deliberately covers **three** tiers, not four: the reference implementation's sender-fingerprint tier
  (Jaccard over the people who speak in a group) is not implemented, because this project has no service-layer query
  that lists a conversation's participants - `wcdbCore.getGroupMembers` exists but has no caller, so the tier would cost
  a database read on every turn, and the explicit binding already covers the stable case. An ambiguous keyword match is
  refused rather than resolved. Scenes are keyed by `userId`, which equals the conversation id on the WeChat path but
  collapses to the literal `'mcp'` on the MCP path, so there is no per-conversation binding there.

- The assistant can now cause two kinds of outbound effect from an untrusted input (a chat message). `fetch_article` is allowlisted to credential-free HTTPS on `mp.weixin.qq.com` **and re-checks that allowlist on every redirect hop** (asserted on the `redirect: 'manual'` option, because a stubbed fetch cannot observe the runtime following a redirect internally - that gap was found by a mutation check). `search_public` has **no guard and no confirmation gate**: its URL is a constant, so no allowlist applies, and the model's query leaves the machine to a third-party search engine with no preview. That is an accepted risk, chosen explicitly, and recorded in D-058 - do not describe this surface as "no egress" anywhere.

- `set_todo_status` is the only model-callable write besides `export_chat`, and it is deliberately **not** on the MCP surface ("mutating todos stays out"): the chat/panel path can flip one existing todo between done and pending with no preview, while an MCP client cannot reach it at all. It cannot create, delete or edit any other field, and an ambiguous task-text match is refused rather than resolved.

## Current Priorities

1. Keep initialization and database access compatible with supported WeChat 4.x variants, with reproducible issue diagnostics that contain no secrets.
2. Keep the daily reader reliable for configured sources and categories without widening access to local data.
3. Maintain security boundaries around local servers, assistant access, MCP tools, and cloud AI disclosure.
4. Evaluate external collaboration through read-only, synthetic-data, versioned interfaces before connecting real user data.
5. Make Bot-channel send capability and its limitations unambiguous in CLI naming and help text before extending messaging features.

## External Collaboration Position

For projects such as Yance, weflow-cli remains an independent local data-access layer. Early collaboration may cover read-only schemas, anonymized fixtures, and controlled MCP adapters. It must not require sharing real databases, credentials, keys, full local directories, or direct database access by an external product.

Where outside code attaches is stated rather than implied (D-048): **in-repo contribution, or MCP/`--json` from a
separate process.** There is no plugin loader, no adapter registry and no public import surface, and that is a boundary
decision, not an unfinished chore - an in-process plugin would hold the same reach as the code it joins. `docs/EXTENDING.md`
is the checklist for the in-repo path, including the two extension points where **nothing** will fail if you forget a
step (the CLI's interactive-menu entry is the notable one).

## Related Documents

- Architecture and data flow: [ARCHITECTURE.md](../ARCHITECTURE.md)
- WeChat `contact.db` schema notes (the `ext_buffer` blobs): [CONTACT_DB_SCHEMA.md](CONTACT_DB_SCHEMA.md)
- Setup and troubleshooting: [OPERATIONS.md](../OPERATIONS.md)
- Security and reporting: [SECURITY.md](../SECURITY.md)
- MCP surface: [MCP.md](MCP.md)
- Design rationale: [DECISIONS.md](DECISIONS.md)
- **Method × WeChat version table** (which extraction method still works, why a retired one failed, and what replaced it): [VERSION_METHODS.md](VERSION_METHODS.md) — guarded by `test/version_methods_test.py` (D-145)
- **Linux 能力矩阵与用法**（能用什么、不能用什么、拿不到密钥时怎么走）：[LINUX.md](LINUX.md)
- Partner integration record: [PARTNERS.md](PARTNERS.md)
- AI integration surface: [AI_INTERFACE.md](AI_INTERFACE.md)
- Overall improvement and expansion plan: [ROADMAP.md](ROADMAP.md)
- DeepSeek V4 Flash施工文档: [DEEPSEEK_V4_FLASH施工文档.md](DEEPSEEK_V4_FLASH施工文档.md)
- User-visible releases: [CHANGELOG.md](../CHANGELOG.md)
