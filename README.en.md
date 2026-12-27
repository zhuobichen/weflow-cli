<div align="center">

  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.svg">
      <img src="./docs/assets/hero.svg" width="620" alt="weflow-cli">
    </picture>
  </p>

  <p><a href="./README.md">简体中文</a> · <b>English</b></p>

  <p>
    <a href="https://www.npmjs.com/package/weflow-cli"><img src="https://img.shields.io/npm/v/weflow-cli?style=flat-square" alt="npm"></a>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-22.13%2B-339933?style=flat-square" alt="Node.js"></a>
    <a href="#平台与验证状态"><img src="https://img.shields.io/badge/WeChat-4.x%20tested-07C160?style=flat-square&logo=wechat&logoColor=white" alt="WeChat"></a>
    <a href="./SECURITY.md"><img src="https://img.shields.io/badge/local--first-zero%20telemetry-8A2BE2?style=flat-square" alt="local-first"></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-f4b400?style=flat-square" alt="License"></a>
  </p>

</div>


**Turn WeChat into your local second brain.** Chat history, official-account reading, favorites and a personal knowledge base — four things, all on your own machine. No account login, no chat content uploaded.

**[30-second overview](#30-second-overview)** · **[Quick start](#quick-start)** · **[What it does](#what-it-does)** · **[Docs](#documentation)** · **[Changelog](./CHANGELOG.md)** · **[Issues](https://github.com/zhuobichen/weflow-cli/issues)** · **[How it compares](#how-it-compares)**

## Hand this to an agent (two steps)

Send this to an agent that can run commands on this machine (Claude Code / Codex / Cursor):

```text
Install and verify weflow-cli from https://github.com/zhuobichen/weflow-cli:
npm i -g weflow-cli
weflow-cli setup
weflow-cli check --json
weflow-cli mcp-config
Read-only check first: connect the MCP server using the mcp-config JSON and ask me "how many conversations do I have".
Do not read unrelated chats, do not extract or export keys, and never paste wxid values or paths into public content.
```

Agent Skill: [skills/weflow-cli/SKILL.md](./skills/weflow-cli/SKILL.md) · Agent index: [docs/llms.txt](./docs/llms.txt) · MCP Registry manifest: [server.json](./server.json)

---

## 30-second overview

WeChat only lets you scroll inside its own client. weflow-cli hands that data back to you — and **answers questions WeChat itself cannot**.

Once installed, the three things people reach for most:

```powershell
weflow-cli export "Contact A" html              # turn a conversation into a shareable web page
weflow-cli search-messages -q "keyword" --since 30d   # find where something was said, across all chats
weflow-cli ask "what did I promise last month"  # ask in plain language; every claim carries its source
```

It ships no GUI on purpose. The effort goes into **making chat history into data that scripts and AI can call**: 43 assistant tools; the MCP interface serves 47 tools (35 derived from the assistant table + 12 hand-written), plugging into Claude Code and other AI editors.

## At a glance

**One question, every claim tied to a source** (`ask` judges and composes locally; only the question itself leaves the machine to pick a route):

```text
$ weflow-cli ask "what did I promise last month"

2 promises, both still open:
  1. Send "Contact A" that report
     source · 2026-11-08 you said: "I'll send you the report before Friday"
  2. Ask about a venue for "Example Group"
     source · 2026-11-15 you said: "I'll go ask about the venue"

When it cannot decide it says "unclear"; an unimplemented route is reported as unimplemented. It does not fill gaps.
```

**Favorites search** (reads the local `favorite.db`, filter by type and keyword):

```text
$ weflow-cli fav list -n 3

收藏列表 (共 1042 条, 显示 3 条):
[2026/8/21 19:42:42] [文章] "豆包型人格"爆火，可千万别学
    来源: 中国研究生
```

It does exactly one thing: **turn what is already retrievable into a paragraph you can check**. How the data flows: [ARCHITECTURE.md](./ARCHITECTURE.md).

## Quick start

> You can also run the repository's `scripts/install.sh` (macOS/Linux) or `scripts/install.ps1` (Windows): it checks Node ≥22.13 / Python ≥3.10, installs from the official npm registry, and runs `setup` / `check` (supports `--dry-run`).

You need Node.js 22.13+, Python 3.10+, and a machine where WeChat is already logged in.

```powershell
npm install -g weflow-cli
weflow-cli setup        # creates a self-managed venv and installs Python deps
weflow-cli init         # close WeChat first; follow the prompt to log back in
weflow-cli check        # environment check: deps, data dir, how many DBs are readable
```

If `check` can list your sessions, it really read the data. To look before you leap:

```powershell
weflow-cli check --report     # redacted summary you can paste to someone else
weflow-cli sessions
```

Install-time traps (PowerShell execution policy, a non-default data directory, the extra login authorisation step on Linux) are documented in **[OPERATIONS.md](./OPERATIONS.md)** (Chinese); cross-machine setup is in **[docs/SETUP.md](./docs/SETUP.md)**.

### Three steps: confirm readiness, take a minimal read, check the receipt

**Step 1 · Confirm readiness** (`check --json` only runs diagnostics and does not read chat content; `success` means the diagnostic ran — readiness is in `configuration.initialized`, `dependencies` and `nextSteps`):

```powershell
weflow-cli check --json
```

**Step 2 · A minimal, authorized read** (only the conversation you named, only 5 messages; no export, no writes):

```powershell
weflow-cli messages "Contact A" -n 5 --json
```

**Step 3 · Check the receipt**: the outer JSON receipt carries `meta`. Treat `meta.coverage` as "fully read" only when it is `complete`; `unverified` / `partial` means some shard did not open or did not finish reading — readable messages are still returned, but you must not conclude "there is nothing more".

Complete receipt (all 3 shards opened and read):

```json
{
  "success": true,
  "talker": "Contact A",
  "messages": [{ "createTime": 1700000000, "content": "…" }],
  "meta": {
    "coverage": "complete",
    "shards": { "scanned": 3, "opened": 3, "failed": 0 },
    "warnings": [],
    "pagination": { "limit": 5, "offset": 0, "returned": 1, "mayHaveMore": false }
  }
}
```

Missing-shard receipt (1 shard cannot be opened; readable messages are still returned):

```json
{
  "success": true,
  "talker": "Contact A",
  "messages": [{ "createTime": 1700000000, "content": "…" }],
  "meta": {
    "coverage": "unverified",
    "shards": { "scanned": 3, "opened": 2, "failed": 1 },
    "warnings": ["SHARD_UNREADABLE"],
    "next": "weflow-cli check --deep --json",
    "pagination": { "limit": 5, "offset": 0, "returned": 1, "mayHaveMore": false }
  }
}
```

`meta.warnings` holds category codes: `SHARD_UNREADABLE` (a shard could not be opened → `unverified`), `SHARD_READ_FAILED` (opened but failed mid-read → `partial`), `READ_FAILED` (the read failed midway → `partial`), `RANGE_TRUNCATED_EARLY` (range cut short → `partial`), `SHARD_COLUMNS_MISSING` (rows came back with fewer fields; warning only), `SHARD_REPORT_UNAVAILABLE` (the backend reports no shard coverage → `unverified`); it contains no shard names, paths or chat content. `meta.next` gives the next step. Normal exports (JSON / JSONL / HTML, etc.) carry the same `meta`; a JSONL export run with `--incremental` / `--resume` refuses before writing anything when coverage is unconfirmed: `success: false`, `code: "EXPORT_COVERAGE_INCOMPLETE"` (a failed read returns `READ_FAILED`), leaving the target file and checkpoint untouched so a clean retry after recovery works. A checkpoint written by an older version may already span a gap: keep the old file and rebuild in a **new directory** over the original time range; do not append history to the old file. Pending sync coverage is described in [docs/SYNC_CONTRACT.md](./docs/SYNC_CONTRACT.md).

**Ask and the daily report follow the same boundary**: every conclusion from `weflow-cli ask` carries its source quote, and "no evidence found" is kept apart from "not done" — when some shards were not read (`unverified`/`partial`), readable facts can be cited but absence or non-delivery cannot be asserted; a complete read with no delivery evidence only says the range holds no such record, leaving offline completion possible; another matter's "sent" is never counted as this promise's delivery, and duplicate display names are listed separately with their session IDs. The daily report's source status counts **failed** and **not updated** sources separately and keeps the successful sources; `search_messages` reports **index coverage** and **shard coverage** separately (100% index coverage never vouches for an unreadable shard); `search_chats` literal search is also labelled as not full-library/full-shard coverage; `get_messages` will not claim "definitely none" when coverage is unconfirmed. Evidence paths and evaluation criteria: [docs/ASK_EVIDENCE_MAP.md](./docs/ASK_EVIDENCE_MAP.md).

## What it does

Grouped by what you want to do — jump to your own goal:

**Export and search**

| What you want to do | Command |
| --- | --- |
| Export chat history (HTML / Markdown / JSON / JSONL / TXT / Excel / CSV) | `weflow-cli export "Contact A" html` (big exports: `jsonl` + `--incremental`/`--resume`) |
| Read what someone said in a period | `weflow-cli messages "Contact A" -n 20` |
| Find where something was said, across chats | `weflow-cli search-messages -q "keyword" --since 30d` |
| Complete search coverage (local FTS5 index for media/files) | `weflow-cli index build` · `index status` · `index clear` (incremental per shard; index at `~/.weflow-cli/search-index.db`, 0600) |
| Local daemon (faster repeated image reads) | `weflow-cli daemon start` · `daemon status` · `daemon stop` (persistent Python process reusing modules/media-index cache; MCP pre-warms it by default; `WEFLOW_DAEMON=0` disables) |
| Annual report (templates + structured stats) | `weflow-cli annual-report 2026 --report-format html --template rich` (single-file chapter narrative: cover / portrait / rhythm / people / reply / expression / reading / more / share; `rich` is the default template; six illustrated layouts (e.g. `--template rich-ink` opens the landscape edition), privacy toggle, story/poster; legacy `classic\|minimal\|dark` and 9 CSS themes still work when passed explicitly; add `--since/--until/--chat/--tz` / `--stats-json` / `--hide-names` / `--no-word-cloud` / `--no-ad-filter`; names shown by default, local word cloud auto-generated (optional Rust accelerator: build `rust/weflow-core`, otherwise falls back to Python), ad groups skipped automatically (`excluded_chats` lists them), SNS reads the local cached timeline; `--json` returns sent/received, daily, reply buckets, integrity and more — local, no AI; see [docs/ANNUAL_REPORT.md](docs/ANNUAL_REPORT.md)) |
| Key-provider plugin layer (off by default) | `weflow-cli key-provider status` · `key-provider resolve --yes` (configure local commands in `keyProviders`; key is encrypted into config and never echoed) |
| Favorites export (markdown / json / **csv**) | `weflow-cli fav export csv -o fav.csv` |
| Search WeChat favorites | `weflow-cli fav list -t article -k keyword` |
| Contacts export (csv/md/json; **no wxid exported**) | `weflow-cli contacts --export csv --out ./output` |
| File shares (top extensions, who sends them; chat-record cards counted separately) | `weflow-cli extras files` · `--days 90 --json` |
| Mini-program shares (who sends them, which ones rank top) | `weflow-cli extras mini` · `--days 90 --json` |
| Transfers & red packets (how much, with whom; red-packet amount is not in the message) | `weflow-cli extras money` · `--days 90 --json` |
| Moments archive export (index.html / posts.json / posts.csv / posts.md; `--media` **saves** images & videos) | `weflow-cli sns export -o output/sns --media` |
| Local Moments (posts / comments / likes / media files) | `weflow-cli sns timeline --with-comments` · `sns comments` · `sns media --tid <id> --out <dir>` |

**Relationship insight** (reads the local DB only — no network, no model)

| What you want to do | Command |
| --- | --- |
| Who is waiting for my reply | `weflow-cli awaiting --dry-run` |
| What I promised, and whether I followed through | `weflow-cli promises --days 180` |
| Which relationships are cooling | `weflow-cli bonds` |
| What we were talking about on this day, years ago | `weflow-cli today --years 1,3,5` |
| Shared groups, and who could introduce us | `weflow-cli network --with "Contact A"` · `--intro "Contact A"` |
| How a publication's stance changed over time | `weflow-cli timeline --source "some account"` |

**Topic space** (collect chat / official accounts / favorites / todos under one thing you are working on; local only, stores references rather than copies)

| What you want to do | Command |
| --- | --- |
| Create a topic (a competition / thesis / job search) | `weflow-cli topic create "Math modeling contest" --keywords mathmodeling --talkers TeammateA,TeamGroup` |
| Gather once (incremental; seen and dismissed items are not re-added) | `weflow-cli topic scan` · `topic scan "Math modeling contest"` |
| See where the thing stands | `weflow-cli topic show "Math modeling contest"` |
| Only what changed since you last looked | `weflow-cli topic show "Math modeling contest" --new` |
| Drop a wrongly associated item (never re-added) | `weflow-cli topic dismiss "Math modeling contest" 3` (index or key) |
| Pause / resume / archive / delete | `weflow-cli topic status "Math modeling contest" paused` · `active` · `archived` · `topic delete "Math modeling contest" --yes` |

**Official accounts and knowledge base**

| What you want to do | Command |
| --- | --- |
| AI-digested daily report of subscribed articles (optionally mailed) | `weflow-cli daily --date YYYY-MM-DD` |
| Local reader for that report | `weflow-cli daily-server` |
| Semantic search / RAG over your notes | `weflow-cli search "question"` · `weflow-cli chat "question"` |
| Concept graph (3D or 2D, opens locally) | `weflow-cli wiki graph --open` · `--flat` |

**For AI**

| What you want to do | Command |
| --- | --- |
| Ask in plain language, every claim carries its source | `weflow-cli ask "what did I promise last month"` |
| Talk to the assistant in your terminal (shares memory with WeChat when the bucket matches) | `weflow-cli agent "…"` · `agent --json --trace` |
| Plug into Claude Code and other MCP clients | `weflow-cli mcp-config` |

`ask` is the natural-language shell over the rest: route → gather evidence → judge → compose → verify. **When it cannot decide, it says so** instead of filling the gap. In the default profile only your question leaves the machine (to pick a route); judging and composing happen locally, and `--profile offline` keeps even the question in.

**Connect over MCP (Claude Code / Cursor / Claude Desktop)**

`weflow-cli mcp-config` prints a ready-to-paste entry (or write it with `--output .mcp.json --yes`):

```json
{
  "mcpServers": {
    "weflow": {
      "command": "npx",
      "args": ["-y", "weflow-mcp"]
    }
  }
}
```

**Verify**: restart the client and ask "how many conversations do I have?" — it should return the real count (the tool list shows `wechat.list_sessions` and the rest). Full inventory and permission boundaries: [docs/MCP.md](./docs/MCP.md). `npx -y weflow-mcp` and `npx -y weflow-cli mcp` are equivalent; do not use `npx -y weflow-cli` as the command — with no arguments it starts the interactive menu, not the MCP server.

> Strict clients (tool names limited to letters, digits and underscores, e.g. Gemini / Antigravity): add `"env": { "WEFLOW_MCP_TOOL_SEP": "_" }` to the entry and the same tools are exposed as `wechat_list_sessions` (the default stays `wechat.list_sessions`).
>
> You can also pass `--tool-prefix <prefix> --tool-sep <.|_>`. The server also exposes Resources (`weflow://daily/latest`, `weflow://daily/YYYY-MM-DD`, `weflow://vault/overview`), Prompts (`daily_brief`, `chat_brief`, `concept_lesson`, `who_owes_reply`) and tool annotations (read-only / open-world hints); see [docs/MCP.md](./docs/MCP.md).

> **Script/agent output**: every command accepts `--format json` (equivalent to adding `--json`, e.g. `weflow-cli sessions --format json`) or the `WEFLOW_OUTPUT_FORMAT=json` environment variable; `--format text` overrides back to human text. The default stays human-readable (existing scripts keep their behavior); `yaml` is not supported yet.

> **Why Jev for routing**: the assistant uses a decision model (Jev) that **only judges, never generates text** to decide "does this need local data, and which kind" — instead of letting the generating model guess. Measured on 17 questions: **0 routed to a wrong tool**, ~1.3 s per decision, and every uncertain case falls back safely (byte-identical to having it off). Numbers and caveats in [docs/AGENT.md](./docs/AGENT.md) ("Why Jev for routing").

## How it compares

| | weflow-cli | [Moect](https://github.com/mofan6/Moect) | [WeFlow](https://weflow.top) |
| --- | --- | --- | --- |
| Form | CLI + MCP | Desktop GUI | Desktop GUI |
| Chat export | ✅ HTML/MD/JSON/JSONL/TXT/Excel/**CSV** | ✅ seven formats | ✅ several formats |
| Transfers, red packets, mini-programs, files | ✅ `extras money/mini/files` | ❌ | ❌ |
| Daily report of official accounts (fetch + AI digest + mail) | ✅ | ❌ | ❌ |
| Personal knowledge base / semantic search / concept graph | ✅ | ❌ | ❌ |
| MCP / tool interface for AI editors | ✅ 47 tools | ❌ | ❌ |
| Natural-language Q&A with evidence | ✅ | ❌ | ❌ |
| Windows | ✅ | ✅ | ✅ |
| Linux | ✅ verified | ❌ | ⚠️ official pkg Windows-only; community builds exist |
| macOS | ✅ verified | ❌ | ⚠️ official pkg Windows-only; site claims multi-platform |
| GUI | ❌ | ✅ | ✅ |
| License | MIT | GPL-3.0 | not declared |

> Platform column checked against each project's README / installers (2026-12-13), **deferring to official**: Moect is confirmed **Windows x64 only** (installers are `.exe`/`.zip` only). WeFlow is nuanced — the official repo linked in the table (hicccc77/WeFlow) ships Windows x64 only, but the weflow.top site claims multi-platform and community forks have macOS/Linux builds, so no hard verdict is given. **weflow-cli is the one with all three platforms officially verified working** (see "Platforms and what is verified" below).

**The line is simple**: if you want a **double-clickable GUI**, pick Moect or WeFlow. If you want your chat history to **become data that scripts and AI can call**, pick weflow-cli. We deliberately ship no GUI and spent the effort on usable export formats, the daily report, the knowledge base, and the MCP tool endpoints instead.

> Note: this project is named **weflow-cli**. It is a different project from WeFlow in the table above, with no affiliation.

## Used by

weflow-cli's CLI / JSON output is integrated by other projects as their **WeChat data layer** — not "mentioned in an article", but products built on top of it. All verified at the code level (2026-12 survey):

| Project | How it integrates |
| --- | --- |
| [WeChatAgent](https://github.com/sourcepro5/WeChatAgent) (2.3k+ ★) | Bundles weflow-cli as a **built-in component** (`components/weflow-cli/`) |
| [she-love-me](https://github.com/863401402/she-love-me) (1k+ ★) | WeChat chat romance-analysis Agent Skill; `scripts/convert_weflow_cli.py` **calls weflow-cli to export**, naming it the preferred Windows export entry |
| [wechat-bridge](https://github.com/zakir300408/wechat-bridge) | **npm dependency** pinned to a `weflow-cli` version; MCP link + gateway |

> This kind of integration is worth more than a review: a review is an opinion, an integration is a dependency. If your project uses weflow-cli too, open an issue and we'll add it.

## Platforms and what is verified

| Platform | WeChat version verified | How far verification went |
| --- | --- | --- |
| Windows 10/11 x64 | **4.1.15.56** (4.2.1.11 also exercised for key capture + DB reads) | DB reads, export, daily report, favorites, Moments, MCP — all exercised for real |
| Linux (Ubuntu 24.04) | **4.1.13.26**, **4.1.13.29** | `capture-passphrase` → 4.1.13.26: 20 of 21 DBs passed; 4.1.13.29: 20/20 passed on a live login. Sessions/messages/daily report exercised on 4.1.13.26; sessions/messages additionally exercised on 4.1.13.29 |
| macOS (Ventura 13.7.8) | **4.2.1** | Data dir, account/version detection, V2 image decryption, and **database reading** (`dbkey --scan-macos --save` recovers keys for 20/21 databases; `sessions`/`messages` return real data) all verified on a real machine |

**Not verified**: other Linux distributions (Debian/Fedora/Arch untested), Windows on ARM. Do not assume those work — run `weflow-cli check`, it reports where it stopped.

macOS: [docs/MACOS.md](./docs/MACOS.md). Linux: [docs/LINUX.en.md](./docs/LINUX.en.md).

## Boundaries and privacy

- **Local-first**: data is processed on this machine by default and there is no built-in telemetry. Only features you explicitly enable reach the network — fetching official-account articles, WeRead sync, the cloud AI you configure, and the optional bot channel. **The database itself is never uploaded as a whole.**
- **Read-only**: databases are opened read-only and no files are left next to WeChat's own. Reading, querying, exporting and the daily report need no administrator rights; only the Linux "capture passphrase" step asks for `sudo` once, and `--no-sudo` disables it.
- **Read-side visibility**: optional `readVisibility: off|blacklist|whitelist` (default `off`); when enabled, MCP/read-only queries filter chats at the source using the canonical wxid entries of the existing `whitelist`/`blacklist` (blacklist wins; an empty whitelist hides everything). Send permissions are unchanged. See D-250.
- **Sending and Bot conversations**: only the CLI `send` / `draft --pick --send` can send; MCP/assistant tools have no send tool. Sending uses the `login-wechat` ClawBot/iLink channel; the target must be whitelisted and not blacklisted (empty whitelist = deny all). Bot conversations use the iLink conversation ID (`xxx@im.wechat`) and need an inbound message for `context_token` (24 h window, ~10 messages per token). See D-008/D-251.
- **Lawful use**: only for **your own logged-in WeChat account**, on devices you control, on data you own or are explicitly authorised to access. Do not use it to monitor a spouse, employees or any third party without their explicit consent, and do not deploy it on someone else's machine or run it remotely and silently. WeChat's terms of service, account risk controls and local law all still apply — third-party tools may trigger rate limits or bans. Nothing here is legal advice.

The full security boundary (key encryption, separate key cache, optional plaintext DB cache and how they differ) is in **[SECURITY.md](./SECURITY.md)**.

## Documentation

Full navigation (organised as "I want to do X → read Y", covering all docs) is in **[docs/README.md](./docs/README.md)**. The most-used entry points are below.

**User guide** (start here)

| What you want to know | Where |
| --- | --- |
| Not sure where to start / FAQ | [docs/FAQ.md](./docs/FAQ.md) (Chinese) |
| Full command reference | [docs/COMMANDS.md](./docs/COMMANDS.md) (Chinese) |
| Install, troubleshooting, day-to-day operations | [OPERATIONS.md](./OPERATIONS.md) (Chinese) |
| Cross-machine setup | [docs/SETUP.md](./docs/SETUP.md) (Chinese) |
| Moments archiving and media | [docs/SNS_GUIDE.md](./docs/SNS_GUIDE.md) (Chinese) |
| The AI assistant (memory, tools, panel, scenes, skills) | [docs/AGENT.md](./docs/AGENT.md) |
| MCP integration (47 tools, permission boundaries) | [docs/MCP.md](./docs/MCP.md) |
| Local HTTP API (read-only + SSE, token/loopback/allow-list) | [docs/HTTP_API.md](./docs/HTTP_API.md) |
| Platform × WeChat version × verified capabilities | [docs/COMPATIBILITY.md](./docs/COMPATIBILITY.md) |
| Agent prompt examples (daily/find/cleanup/annual report/evidence) | [docs/prompts.md](./docs/prompts.md) |
| macOS / Linux platform notes | [docs/MACOS.md](./docs/MACOS.md) · [docs/LINUX.en.md](./docs/LINUX.en.md) |
| **Build on top of it** (contracts / exit codes / three integration paths) | [docs/DOWNSTREAM.md](./docs/DOWNSTREAM.md) |
| Upgrading (will a new version break me?) | [docs/UPGRADING.md](./docs/UPGRADING.md) |

**Deep dive / maintainer reference**

| What you want to know | Where |
| --- | --- |
| Architecture and module boundaries | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| Current capabilities and limitations | [docs/PROJECT_STATE.md](./docs/PROJECT_STATE.md) |
| Design decisions — why it is built this way | [docs/DECISIONS.md](./docs/DECISIONS.md) |
| Security and privacy | [SECURITY.md](./SECURITY.md) |
| How to add a feature | [docs/EXTENDING.md](./docs/EXTENDING.md) |
| Testing and environment discipline | [docs/TESTING.md](./docs/TESTING.md) |

AI cost: only the "AI" and "Academic" topics are sent to a model for summaries, the rest just get tags, and every daily report states what that issue cost (tokens and the decision model's actual charge).

## Running from source

```powershell
git clone https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
npm install
npm run build
npm run dev -- check
```

Tests: `npm test` (TypeScript) and `python -m pytest test/` (Python). Read [CONTRIBUTING.md](./CONTRIBUTING.md) before sending a change.

## Acknowledgments

With thanks to [sqlcipher](https://github.com/sqlcipher/sqlcipher), [pywxdump](https://github.com/xaoyaoo/PyWXDump), [WeChatMsg](https://github.com/LC044/WeChatMsg), [chatlog](https://github.com/sjzar/chatlog), and everyone who filed an issue or sent a pull request.

> *"People today have never seen the moon of ancient times, yet today's moon once shone upon the people of old."*
>
> *"Heaven and earth are the inn of all things; time, a passing traveler through a hundred generations."* — Li Bai

## License

[MIT](./LICENSE). This project is not affiliated with WeChat, Tencent, or any related project.
