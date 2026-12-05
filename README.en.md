<div align="center">

<h1>𝗪𝗲𝗙𝗹𝗼𝘄 𝗖𝗟𝗜 <img src="./logo.png" width="280" valign="middle" alt="weflow-cli logo" /></h1>

[简体中文](./README.md) · **English**

</div>

**Turn WeChat into your local second brain.** Chat history, official-account reading, favorites and a personal knowledge base — four things, all on your own machine. No account login, no chat content uploaded.

**[Quick start](#quick-start)** · **[What it does](#what-it-does-for-you)** · **[Docs](#documentation)** · **[Changelog](./CHANGELOG.md)** · **[Issues](https://github.com/zhuobichen/weflow-cli/issues)** · **[How it compares](#how-it-compares)**

[![npm](https://img.shields.io/npm/v/weflow-cli?style=flat-square)](https://www.npmjs.com/package/weflow-cli)
[![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933?style=flat-square)](https://nodejs.org/)
[![WeChat](https://img.shields.io/badge/WeChat-4.1.15.56%20tested-07C160?style=flat-square&logo=wechat&logoColor=white)](./docs/PROJECT_STATE.md)
[![Local-first](https://img.shields.io/badge/local--first-zero%20telemetry-8A2BE2?style=flat-square)](./SECURITY.md)
[![License](https://img.shields.io/badge/License-MIT-f4b400?style=flat-square)](./LICENSE)

---

## What it does for you

WeChat only lets you scroll inside its own client. weflow-cli hands that data back to you — and **answers questions WeChat itself cannot**.

| What you want to do | Command |
| --- | --- |
| Export chat history (HTML / Markdown / JSON / TXT / Excel) | `weflow-cli export "Contact A" html` |
| Read what someone said in a period | `weflow-cli messages "Contact A" -n 20` |
| Find where something was said, across chats | `weflow-cli search-messages -q "keyword" --since 30d` |
| Who is waiting for my reply | `weflow-cli awaiting --dry-run` |
| What I promised, and whether I followed through | `weflow-cli promises --days 180` |
| Which relationships are cooling | `weflow-cli bonds` |
| What we were talking about on this day, years ago | `weflow-cli today --years 1,3,5` |
| Shared groups, and who could introduce us | `weflow-cli network --with "Contact A"` · `--intro "Contact A"` |
| How a publication's stance changed over time | `weflow-cli timeline --source "some account"` |
| AI-digested daily report of subscribed articles (optionally mailed) | `weflow-cli daily --date YYYY-MM-DD` |
| Local reader for that report | `weflow-cli daily-server` |
| Search WeChat favorites | `weflow-cli fav list -t article -k keyword` |
| Semantic search / RAG over your notes | `weflow-cli search "question"` · `weflow-cli chat "question"` |
| Concept graph (3D or 2D, opens locally) | `weflow-cli wiki graph --open` · `--flat` |
| Ask in plain language, every claim carries its source | `weflow-cli ask "what did I promise last month"` |
| Plug into Claude Code and other MCP clients | `weflow-cli mcp-config` |

`ask` is the natural-language shell over the rest: route → gather evidence → judge → compose → verify. **When it cannot decide, it says so** instead of filling the gap. In the default profile only your question leaves the machine (to pick a route); judging and composing happen locally, and `--profile offline` keeps even the question in.

## Quick start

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

## How it compares

| | weflow-cli | [Moect](https://github.com/mofan6/Moect) | [WeFlow](https://weflow.top) |
| --- | --- | --- | --- |
| Form | CLI + MCP | Desktop GUI | Desktop GUI |
| Chat export | ✅ HTML/MD/JSON/TXT/Excel | ✅ seven formats | ✅ several formats |
| Daily report of official accounts (fetch + AI digest + mail) | ✅ | ❌ | ❌ |
| Personal knowledge base / semantic search / concept graph | ✅ | ❌ | ❌ |
| MCP / tool interface for AI editors | ✅ 39 tools | ❌ | ❌ |
| Natural-language Q&A with evidence | ✅ | ❌ | ❌ |
| Windows | ✅ | ✅ | ✅ |
| Linux | ✅ verified | ❌ | ✅ |
| macOS | ✅ working | ✅ | ⚠️ needs sudo (see below) |
| GUI | ❌ | ✅ | ✅ |
| License | MIT | GPL-3.0 | not declared |

**The line is simple**: if you want a **double-clickable GUI**, pick Moect or WeFlow. If you want your chat history to **become data that scripts and AI can call**, pick weflow-cli. We deliberately ship no GUI and spent the effort on usable export formats, the daily report, the knowledge base, and 39 tool endpoints instead.

## Platforms and what is verified

| Platform | WeChat version verified | How far verification went |
| --- | --- | --- |
| Windows 10/11 x64 | **4.1.15.56** | DB reads, export, daily report, favorites, Moments, MCP — all exercised for real |
| Linux (Ubuntu 24.04) | **4.1.13.26** | `capture-passphrase` → 20 of 21 DBs passed validation → sessions/messages/daily report exercised |
| macOS (Ventura 13.7.8) | **4.2.1** | Data dir, account/version detection, V2 image decryption, and **database reading** (`dbkey --scan-macos --save` recovers keys for 20/21 databases; `sessions`/`messages` return real data) all verified on a real machine |

**Not verified**: other Linux distributions (Debian/Fedora/Arch untested), Windows on ARM, WeChat 4.2+. Do not assume those work — run `weflow-cli check`, it reports where it stopped.

macOS: [docs/MACOS.md](./docs/MACOS.md). Linux: [docs/LINUX.en.md](./docs/LINUX.en.md).

## Boundaries and privacy

- **Local-first**: data is processed on this machine by default and there is no built-in telemetry. Only features you explicitly enable reach the network — fetching official-account articles, WeRead sync, the cloud AI you configure, and the optional bot channel. **The database itself is never uploaded as a whole.**
- **Read-only**: databases are opened read-only and no files are left next to WeChat's own. Reading, querying, exporting and the daily report need no administrator rights; only the Linux "capture passphrase" step asks for `sudo` once, and `--no-sudo` disables it.
- **Lawful use**: only for **your own logged-in WeChat account**, on devices you control, on data you own or are explicitly authorised to access. Do not use it to monitor a spouse, employees or any third party without their explicit consent, and do not deploy it on someone else's machine or run it remotely and silently. WeChat's terms of service, account risk controls and local law all still apply — third-party tools may trigger rate limits or bans. Nothing here is legal advice.

The full security boundary (key encryption, separate key cache, optional plaintext DB cache and how they differ) is in **[SECURITY.md](./SECURITY.md)**.

## At a glance

**Favorites search** (reads the local `favorite.db`, filter by type and keyword):

```text
$ weflow-cli fav list -n 3

收藏列表 (共 1042 条, 显示 3 条):
[2026/8/21 19:42:42] [文章] "豆包型人格"爆火，可千万别学
    来源: 中国研究生
```

**One question, four stages, all local** (judging and composing never leave the machine):

```text
$ weflow-cli ask "what did I promise last month"
```

It does exactly one thing: **turn what is already retrievable into a paragraph you can check**.

## Documentation

| What you want to know | Where |
| --- | --- |
| Full command reference | [docs/COMMANDS.md](./docs/COMMANDS.md) (Chinese) |
| FAQ (export, can 4.x be read, does it need root) | [docs/FAQ.md](./docs/FAQ.md) (Chinese) |
| Install, troubleshooting, day-to-day operations | [OPERATIONS.md](./OPERATIONS.md) (Chinese) |
| Cross-machine setup | [docs/SETUP.md](./docs/SETUP.md) (Chinese) |
| The AI assistant (memory, tools, panel, scenes, skills) | [docs/AGENT.md](./docs/AGENT.md) |
| MCP integration (32 tools, permission boundaries) | [docs/MCP.md](./docs/MCP.md) |
| Architecture and module boundaries | [ARCHITECTURE.md](./ARCHITECTURE.md) |
| Design decisions — why it is built this way | [docs/DECISIONS.md](./docs/DECISIONS.md) |
| Current capabilities and limitations | [docs/PROJECT_STATE.md](./docs/PROJECT_STATE.md) |
| Security and privacy | [SECURITY.md](./SECURITY.md) |
| How to add a feature | [docs/EXTENDING.md](./docs/EXTENDING.md) |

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