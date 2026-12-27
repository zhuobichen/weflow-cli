<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.png">
    <img src="./docs/assets/hero-light.png" width="600" alt="weflow-cli — local WeChat data toolkit and AI integration platform">
  </picture>
  <h3>Turn your WeChat data into a local asset you can search, read and hand to an agent.</h3>
  <p>Read, search and export chats, Favorites and Moments, daily digests, knowledge pages and annual reports on your computer. Connect the same read-only surface to your own agent.</p>
  <p><a href="#universal-search-examples"><b>Search</b></a> · <a href="#quick-start">Install</a> · <a href="#feature-map">Features</a> · <a href="#ai-assistant-and-mcp">AI / MCP</a> · <a href="#annual-report">Annual report</a> · <a href="./docs/README.md">Docs</a> · <a href="./README.md">简体中文</a></p>
</div>

## Brand and positioning

**weflow-cli is a local-first WeChat data toolkit and AI integration platform.** It turns chats, WeChat Favorites, Moments, official-account articles and reading notes into data you can search, export and browse; the same read-only capabilities are exposed to your own agent through the CLI, a local HTTP API and MCP. No account login, no chat upload and no built-in telemetry by default.

- **Data stays on your computer**: databases are opened read-only; exports, digests, annual reports and indexes are local. `readVisibility` limits what a reading surface may see; it defaults to off.
- **Three ways in**: terminal commands and JSON, local browser pages (daily reader, exported pages, interactive annual report), and MCP / the built-in assistant.
- **AI is optional**: `ask`, knowledge Q&A, MCP and the assistant use your own model when configured; nothing leaves the machine unless that path is invoked. See [security](./SECURITY.md).
- This is an independent project unaffiliated with WeChat or Tencent. Only process data you own or are explicitly authorized to access.

### How it compares

| Interface | weflow-cli | Best for |
| --- | --- | --- |
| Browser | Digests, exported chats and annual reports | Reading at your own pace |
| CLI and JSON | Composable queries and exports | Regular archiving and data processing |
| MCP | ✅ 47 tools | Queries from your own agent |

For a desktop app, see [WeFlow](https://github.com/hicccc77/WeFlow) or [Moect](https://github.com/mofan6/Moect). These are independent projects. Integration examples include [WeChatAgent](https://github.com/sourcepro5/WeChatAgent), [she-love-me](https://github.com/863401402/she-love-me) and [wechat-bridge](https://github.com/zakir300408/wechat-bridge).

## Universal search examples

Three read-only actions work right after setup:

```bash
weflow-cli messages "联系人A" -n 5 --json
weflow-cli search-messages -q "在船上" --since 30d
weflow-cli ask "上个月我答应过谁什么"
```

- `messages` reads the latest messages of one conversation and returns sender, time and a coverage receipt; `--json` adds `meta.coverage`, shard counts and next steps.
- `search-messages` searches the local full-text chat index by keyword, time and message type; everything stays local.
- `ask` routes the question, gathers evidence, judges it, then writes an answer with a source quote for every claim. Use `weflow-cli ask "…" --profile offline` when the question must not leave this machine.

> Check coverage before drawing conclusions. An empty message result with `meta.coverage` set to `partial` or `unverified` cannot establish that something was never said. Even `complete` applies only to the query scope. Check `meta.pagination.mayHaveMore` for additional pages.

## Quick start

For your own data, use a computer signed in to your own WeChat account, with **Node.js 22.13+ and Python 3.10+**. Check [which versions were tested on Windows, macOS and Linux](./docs/COMPATIBILITY.md).

```bash
npm install -g weflow-cli
weflow-cli setup
weflow-cli check --json
```

`setup` installs runtime dependencies. A `success` result means the check ran; inspect `configuration.initialized`, `dependencies` and `nextSteps` for readiness. See [setup](./docs/SETUP.md) for help. Install scripts are listed at the end of this page.

## Feature map

| Goal | Start here |
| --- | --- |
| Chats: read, search, sync, export | [Chat and export](#chat-and-export) · `messages` / `search-messages` / `export` |
| WeChat Favorites and cached Moments | [Favorites and Moments](#favorites-and-moments) · `fav` / `sns` |
| Official-account digest, reader, highlights and notes | [Daily digest](#daily-digest) · `daily` / `daily-server` |
| Knowledge base: concept pages, semantic search, Q&A, Obsidian Vault | [Knowledge base](#knowledge-base) · `wiki` / `search` / `vault` / `ask` |
| Interactive annual report (six illustrated layouts) | [Annual report](#annual-report) · `annual-report` |
| Built-in assistant, terminal chat and MCP | [AI assistant and MCP](#ai-assistant-and-mcp) · `agent` / `assistant` / `mcp-config` |
| Local HTTP API, JSON contracts, project graph and integration | [Developer integration](#developer-integration) · `serve` / `project-graph` |
| Visibility, privacy boundaries and security | [Privacy and security](#privacy-and-security) · `readVisibility` |
| Every command and option | [COMMANDS.md](./docs/COMMANDS.md) · [JSON contract](./docs/DATA_CONTRACT.md) · [HTTP API](./docs/HTTP_API.md) |

## Chat and export

`sessions` lists conversations; `messages` reads one; `search-messages` finds a quote across chats; `export` turns one conversation into a shareable web page or another format; `export-batch` handles several conversations with per-item failure isolation.

```bash
weflow-cli sessions
weflow-cli messages "联系人A" -n 5 --json
weflow-cli export "联系人A" html
weflow-cli export-batch html --batch "联系人A,联系人B"
```

- `export` supports `html` / `json` / `md` / `txt` / `csv` / `excel` and more; `--media` also extracts images, files and original voice audio (SILK→WAV), and `--contract weflow-v1` emits the stable JSON contract.
- Incremental export and resume: `export --incremental` / `--resume`. When a shard was not fully read, the write is refused before touching disk (`EXPORT_COVERAGE_INCOMPLETE`); existing files and checkpoints stay unchanged.
- Sync checkpoints: `weflow-cli sync run/status/verify` records the overlapping window and cumulative coverage; `partial` and "unknown" are reported separately, and the `--json` receipt carries `pendingCoverage` and next steps.
- Coverage rules and boundaries: [SYNC_CONTRACT.md](./docs/SYNC_CONTRACT.md) and [DATA_CONTRACT.md](./docs/DATA_CONTRACT.md).

## Favorites and Moments

- **WeChat Favorites**: `fav list` queries articles, text, images, videos and chat records; `fav export` writes markdown / json / csv. It reads the local `favorite.db`, read-only, with no network.
- **Moments**: `sns timeline` shows locally cached posts (optionally with comments and likes); `sns export` writes `index.html` / `posts.json` / `posts.csv` / `posts.md`, and `--media` saves images and videos. Both WCDB and NT 4.x connections are supported.

```bash
weflow-cli fav list -t article -k "关键词"
weflow-cli fav export markdown -o fav.md
weflow-cli sns timeline -n 10
weflow-cli sns export -o output/sns --media
```

> This is **WeChat Favorites**. The "favorite" button inside the daily reader belongs to that day's digest only; the two are separate.

## Daily digest

`daily` fetches official-account articles and builds a local digest; `daily-server` starts the built-in reader with search, unread filtering, favorites, text highlights and notes, story mode, posters and whole-volume printing. A custom `biz-daily/.template/article.html` still takes precedence over the built-in page.

![Eight demo articles in five categories, with search, unread filtering and favorites.](./docs/images/daily-reader.png)

<sub>Actual built-in reader with fictional Chinese publications, articles, briefing and notes. Custom templates may look different.</sub>

```bash
weflow-cli daily --date YYYY-MM-DD --no-ai
weflow-cli daily-server --date YYYY-MM-DD --open
```

`--no-ai` disables AI for this run (fetching articles or images may still use the network). For an existing digest, run just the second command. `--yesterday` targets yesterday; `--skip-images` / `--keep-images` control image caching.

![The built-in daily reader shows two highlighted passages with their notes alongside the article.](./docs/images/daily-notes.png)

**Try the reader without WeChat**: the demo uses eight fictional articles and needs only Python 3.10+ and the source tree.

```bash
git clone --depth 1 https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
python examples/daily-reader.py
```

Open the local address printed in your terminal. On macOS or Linux you may need `python3`. Ctrl+C stops the server and removes the temporary files, including notes. Your browser may retain reading state. Search for **自然观察簿** to find the ginkgo story, or open **文学** for the autumn letter.

## Knowledge base

Aggregate articles, chats, Favorites and your own notes into concept pages, then search them with `search`, `ask`, `chat` or an Obsidian Vault. `wiki compile` builds concept pages; `wiki graph` emits an offline graph page; `wiki lint` reports broken links, orphans, empty pages and duplicate titles.

```bash
weflow-cli wiki compile
weflow-cli wiki graph --open
weflow-cli wiki lint
weflow-cli search "关键词" --line all
weflow-cli ask "上个月我答应过谁什么" --profile offline
weflow-cli chat "上次聊到的方案" --line all --yes
```

- `search` accepts `--line wiki|chat|all` (article line by default). `chat` and `vault rag` send selected context to a model; confirm what leaves the machine. `ask --profile offline` stays local.
- Note and card builders — `chat-notes`, `article-notes`, `fav-notes`, `user-notes`, `pdf-notes` — only write local files and never send. `vault` can sync and search an Obsidian Vault.
- Evidence and evaluation rules: [ASK_EVIDENCE_MAP.md](./docs/ASK_EVIDENCE_MAP.md) and [prompt examples](./docs/prompts.md).

## Annual report

Lay out a year of messages: busiest months, biggest days, replies and reading habits. The default is a single-file **interactive report** with six illustrated layouts (Letters by the Sea, The Conversation Issue, Midnight Radio, Circadian Atlas, Notes in the Mist, Pieces of Joy), layout switching, a privacy toggle, story mode, posters and whole-volume printing.

![The Letters by the Sea cover uses 162 sample messages over 12 active days.](./docs/images/annual-letter.png)

```bash
weflow-cli annual-report 2026 --hide-names --skip-ai
```

- Pick a starting layout with `--template rich-ink` (or `rich-letter` / `rich-press` / `rich-orbit` / `rich-atlas` / `rich-pop`); legacy CSS templates still work when passed explicitly, e.g. `--template classic`.
- [Download the sample HTML](https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html) to explore it in your browser; metrics, fields and privacy notes are in [ANNUAL_REPORT.md](./docs/ANNUAL_REPORT.md).
- **Check before sharing.** `--hide-names` controls the display only; the underlying HTML can still contain personal data. Share reviewed screenshots or posters only.

## AI assistant and MCP

The same read-only surface is available to agents. The built-in assistant has **43 assistant tools**; the MCP interface serves 47 tools (35 derived from assistant tools + 12 hand-written), and the sets overlap. Check what your client sends to its model before connecting.

```bash
weflow-cli agent "帮我找上周答应过的两件事"
weflow-cli assistant start --yes
weflow-cli assistant status
weflow-cli mcp-config
```

**Hand this to an agent (two steps)**: send this to an agent that can run commands on this machine (Claude Code / Codex / Cursor).

```text
1. Check for weflow-cli. If missing, run npm install -g weflow-cli and weflow-cli setup.
   Run weflow-cli check --json. If it isn't ready, explain the next step and stop.
2. Once ready, run weflow-cli mcp-config and connect MCP using its output.
   List only the tools. Do not read messages, export files or send local identifiers,
   paths or configuration outside this computer.
```

[Agent guide](./docs/AGENT.md) · [SKILL.md](./skills/weflow-cli/SKILL.md) · [LLM index](./docs/llms.txt) · [Registry manifest](./server.json). The built-in assistant and MCP expose no send tools; `send` exists only as an explicit CLI command.

## Developer integration

- **Local HTTP API**: `serve` starts a read-only API + SSE, requires a Bearer token and binds to loopback only; routes and auth are in [HTTP_API.md](./docs/HTTP_API.md).
- **Data contracts**: fields and error codes for `--json` / `--format json` are in [DATA_CONTRACT.md](./docs/DATA_CONTRACT.md); machine-readable commands are in [COMMANDS.md](./docs/COMMANDS.md); `capabilities --json` lists the AI-callable surface.
- **Maintenance**: `project-graph` scans source imports into a dependency graph; `--impact` / `--deps` / `--summary` help an agent assess blast radius.

```bash
weflow-cli serve --token "$WEFLOW_API_TOKEN"
weflow-cli project-graph --open
```

Build and test from source:

```bash
npm install
npm run build
npm test
python -m pytest test/
```

**Try the reader from source**: `python examples/daily-reader.py` needs no install. **Brand assets** are generated by `python scripts/make_brand.py`; the source artwork and legacy fallbacks are documented in [docs/assets/README.md](./docs/assets/README.md). More: [Architecture](./ARCHITECTURE.md) · [Integration guide](./docs/DOWNSTREAM.md) · [Contributing](./CONTRIBUTING.md) · [All docs](./docs/README.md).

## Privacy and security

- Use your own account on a device you control, only for data you own or have explicit permission to access. Follow local law and platform terms. Third-party tools may carry account risks.
- Local-first, with no built-in telemetry by default. Fetching articles, cloud routing, models and external clients may transmit requests, questions or related content. Keep exported files private.
- **Visibility filter**: `weflow-cli config set readVisibility blacklist --yes` (or `whitelist`; default `off`) limits MCP and read paths per conversation. It protects the reading view, not disk encryption, and does not cover group-member-level or account-level stats. See [SECURITY.md](./SECURITY.md).
- **Display privacy**: `--hide-names` only affects the interactive annual report's display (also toggleable in the page); the underlying HTML can still hold real data. Check unknown templates and old files before sharing.
- MCP and the built-in assistant expose no send tools; sending actions such as `send` / `draft --send` must be invoked explicitly.

---

[All docs](./docs/README.md) · [FAQ](./docs/FAQ.md) · [Troubleshooting](./OPERATIONS.md) · [Upgrading](./docs/UPGRADING.md) · [Changelog](./CHANGELOG.md) · [Issues](https://github.com/zhuobichen/weflow-cli/issues)

<details>
<summary>Install scripts, source builds and integrations</summary>

The [macOS / Linux installer](./scripts/install.sh) and [Windows installer](./scripts/install.ps1) support `--dry-run`. Build and test commands are in "Developer integration" above.

[Architecture](./ARCHITECTURE.md) · [Integration guide](./docs/DOWNSTREAM.md) · [Contributing](./CONTRIBUTING.md) · [Brand assets](./docs/assets/README.md)

</details>

Thanks to [SQLCipher](https://github.com/sqlcipher/sqlcipher), [PyWxDump](https://github.com/xaoyaoo/PyWXDump), [WeChatMsg](https://github.com/LC044/WeChatMsg), [chatlog](https://github.com/sjzar/chatlog) and everyone who has contributed.

[MIT](./LICENSE) · An independent project unaffiliated with WeChat or Tencent.
