<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.png">
    <img src="./docs/assets/hero-light.png" width="600" alt="weflow-cli">
  </picture>
  <h2>Organize WeChat with AI. Check the results yourself.</h2>
  <p>Search chats, organize Favorites and Moments, and turn articles into digests, a knowledge base or an annual review.<br>Use the local CLI, MCP server or Agent Skill with your own assistant.</p>
  <p><a href="https://github.com/zhuobichen/weflow-cli/actions/workflows/ci.yml"><img src="https://github.com/zhuobichen/weflow-cli/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a> <a href="https://www.npmjs.com/package/weflow-cli"><img src="https://img.shields.io/npm/v/weflow-cli" alt="npm"></a> · <a href="./docs/MCP-VERIFY.md">Verify with synthetic data</a> · <a href="./docs/MCP-CLIENTS.md">Five MCP clients</a></p>
  <p><a href="#connect-an-agent"><b>Connect an agent</b></a> · <a href="#install-and-check">Install the CLI</a> · <a href="./skills/weflow-cli/SKILL.md">Skill</a> · <a href="./docs/MCP.md">MCP</a> · <a href="./docs/README.md">Docs</a> · <a href="./README.md">简体中文</a></p>
  <p><b>Preview without connecting WeChat</b>　<a href="#annual-report">Annual report</a>　·　<a href="./docs/images/daily-reader.png">Digest reader</a>　·　<a href="https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html">Interactive report · 6 themes</a>　·　<a href="./docs/showcase/export-readback-experiment.md">Synthetic export readback · 4 / 2 / 0 messages</a><br><sub>Fictional data. Save the interactive report link as an .html file, then open it in your browser.</sub></p>
</div>

## Connect an agent

**Try it without WeChat.** Can an agent tell when a digest is missing a source? Will an unread preview leave a topic untouched? The [synthetic check](./docs/MCP-VERIFY.md) exercises both tools over stdio.

Agents with local shell access can use **CLI + JSON** and the [Skill](./skills/weflow-cli/SKILL.md). For MCP, [install the CLI](#install-and-check) on the client machine. Merge the entry below into clients that use `mcpServers`.

```json
{"mcpServers":{"weflow":{"command":"weflow-cli","args":["mcp"]}}}
```

Check `weflow-cli mcp-config --json-result`. If an older release suggests another command, use the entry above. For Codex, Claude Code, Cursor, Claude Desktop and VS Code, see the [client guide](./docs/MCP-CLIENTS.md). List tools before granting access to personal data.

- **Prefer the built-in assistant?** Continue a question in the terminal or local panel. The same memory bucket can carry preferences and scenes across sessions. Check configuration locally with `weflow-cli agent --dry-run --json` and read the [entry guide](./docs/AGENT.md#入口与适用条件). This sends no question. Keep the output private because it contains identity details.
- **No WeChat yet, just try the demo**: Python 3.11+ (3.12 recommended) and the source tree only — run `python examples/daily-reader.py` as described under "Try the reader without WeChat" (eight synthetic articles + demo digest).

[Agent guide](./docs/AGENT.md) · [Prompts](./docs/prompts.md) · [Built-in assistant](#ai-assistant-and-mcp)

<details>
<summary>Hand this to an agent (two steps)</summary>

Use an agent with local shell access, such as Codex, Claude Code or Cursor. If it automatically sends terminal output to a model, run the checks yourself and share only redacted conclusions.

```text
Help me connect zhuobichen/weflow-cli. Start with an environment check only.
1. Check weflow-cli --version. If missing, explain the prerequisites and wait before installing.
2. If installed, run weflow-cli check --json. Report readiness for messages, the search index and export.
   Mark untested reads as unverified. Give me the next step and stop.
Keep message bodies, account identifiers, paths and secrets out of the model.
Do not export files or change settings.
```

</details>

**Local-first, with no built-in telemetry by default.** WeChat databases open read-only. Exports, indexes and topic files are written locally. Before connecting a cloud agent, check which results it sends to its model. [Privacy and security](#privacy-and-security) · [Security policy](./SECURITY.md)

## Install and check

Use Node.js 24 LTS and Python 3.12 on the computer signed in to your account. [Platform coverage](./docs/COMPATIBILITY.md)

<details>
<summary>Supported runtime versions and earlier releases</summary>

Use a computer signed into your own WeChat account with **Node.js 24+ (Node 24 LTS; Node 26 previewed in CI) and Python 3.11+ (3.12 recommended; 3.13 native dependencies tested on Windows)** (Node 22's upstream maintenance ends on 2027-04-30; by maintainer decision it is dropped early on 2027-01-01 and no longer supported from this branch; 1.40.2 is the last release line supporting Node 22. Python 3.10 reached end of upstream maintenance on 2026-10-01 and is no longer supported because the locked `numpy==2.3.5` requires Python >=3.11; Python 3.11 is a legacy environment and exits after upstream maintenance ends in October 2027). Review [tested platforms](./docs/COMPATIBILITY.md) for Windows, macOS and Linux.

</details>

```bash
npm install -g weflow-cli
weflow-cli setup --dry-run --json
```

Review the plan locally before installing the managed Python environment.

```bash
weflow-cli setup
weflow-cli check --json
```

`setup` installs dependencies and may use the network. A successful `check` means the diagnostics ran. Look at the relevant entry under `readiness.tasks`, plus `configuration.initialized`, `dependencies` and `nextSteps`. See the [setup guide](./docs/SETUP.md), or try the [fictional digest](#daily-digest) and [sample report](#annual-report).

<a name="how-it-compares"></a>

## Choose an interface

[Chat and export](#chat-and-export) · [Favorites and Moments](#favorites-and-moments) · [Daily digest](#daily-digest) · [Knowledge base](#knowledge-base) · [Topics](#keep-following-a-topic) · [Annual report](#annual-report)

| Interface | Capability | When to use it |
| --- | --- | --- |
| CLI + JSON | Search, analysis and export | Local shell access, scripts or an existing agent |
| MCP | ✅ 47 tools | An MCP client that can call local tools |
| Agent Skill | Routing, arguments and result checks | Help an agent choose a tool and know when to stop |
| Local reader | Digests, exported pages and annual reports | Browse or verify results in your browser |
| Built-in assistant | Terminal chat, preferences and memory | Resume work across sessions |

For a desktop app, see [WeFlow](https://github.com/hicccc77/WeFlow) or [Moect](https://github.com/mofan6/Moect). These are independent projects. Integration examples include [WeChatAgent](https://github.com/sourcepro5/WeChatAgent), [she-love-me](https://github.com/863401402/she-love-me) and [wechat-bridge](https://github.com/zakir300408/wechat-bridge). More in the [FAQ](./docs/FAQ.md).

## Chat and export

Use `contacts` for people and `sessions` for conversations. Read a thread with `messages`, search across chats with `search-messages` or check a time window with `new-messages`. Save a chat as a web page or spreadsheet with `export` or archive several with `export-batch`.

```bash
weflow-cli contacts -k "联系人A" -n 5 --json
weflow-cli sessions
weflow-cli messages "Contact A" -n 5 --json
weflow-cli export "Contact A" html
weflow-cli export-batch html --batch "Contact A,Contact B"
```

- `export` supports `html` / `json` / `md` / `txt` / `csv` / `excel` and more; `--media` also extracts images, files and original voice audio (SILK→WAV), and `--contract weflow-v1` emits the stable JSON contract.
- Incremental export and resume: `export --incremental` / `--resume`. When a shard was not fully read, the write is refused before touching disk (`EXPORT_COVERAGE_INCOMPLETE`); existing files and checkpoints stay unchanged. `--append` only appends to JSONL and does **not** deduplicate; repeating the same range duplicates rows.
- Sync checkpoints: `weflow-cli sync run/status/verify` records the overlapping window and cumulative coverage; `partial` and "unknown" are reported separately, and the `--json` receipt carries `pendingCoverage` and next steps. Check existing coverage with `sync status` / `sync verify`; a missing shard is not completion.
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

Browse official-account articles by topic. Filter unread stories, open the original article and highlight passages to annotate them. If a digest already exists, run only the second command below.

![Built-in reader list at 1640px: eight demo articles in five categories, two-column cards with local thumbnails, search, All/Unread/Read filters, favorites and read toggles.](./docs/images/daily-reader.png)

<sub>Actual built-in reader with fictional Chinese publications, articles, briefing and notes. Custom templates may look different.</sub>

**Generating and reading are different actions.** `daily` fetches, optionally calls AI and writes files; `daily --no-ai` only disables AI (fetching articles or images may still use the network and generation still writes files); `daily --dry-run` only previews articles without calling AI or writing a digest. `daily-server` and MCP `wechat.get_daily` read an existing digest and never generate a missing day for you.

```bash
weflow-cli daily --date YYYY-MM-DD --no-ai
weflow-cli daily-server --date YYYY-MM-DD --open
```

![Article view at 1640px in three columns: table of contents and reading progress on the left, body with AI summary segments in the middle, source/time/original link/tags on the right.](./docs/images/daily-article.png)

**Try the reader without WeChat**: the demo uses eight fictional articles and needs only Python 3.11+ (3.12 recommended; 3.10 is no longer supported) and the source tree.

```bash
git clone --depth 1 https://github.com/zhuobichen/weflow-cli.git
cd weflow-cli
python examples/daily-reader.py
```

Open the local address printed in your terminal. On macOS or Linux you may need `python3`. Ctrl+C stops the server and removes the temporary files, including notes. Your browser may retain reading state. Search for **自然观察簿** to find the ginkgo story, or open **文学** for the autumn letter.

<details>
<summary>Reader layout, read status, images and digest emails</summary>

`daily` fetches official-account articles and builds a local digest; `daily-server` starts the built-in reader: at ≥1190px the list is two columns with optional local cover thumbnails (from the first body image), hover lift and a slight image zoom; at ≥1250px the article is three columns — table of contents and progress on the left, body up to 820px in the middle, source/time/original link/tags on the right — narrowing or opening notes yields the rail, and phones stay single-column. AI summaries are segmented by markers such as 【核心观点】; title and fixed source block are deduplicated only when the generated format matches. Search, All / Unread / Read filters and counts, favorites, text highlights and notes, night theme and read-state sync all remain: opening an article marks it read; mark it unread again or undo within ~5.5 seconds; issue-wide actions ask for confirmation under More. Read state is guarded by a single-process lock in the local server (the new page submits `ids` + a target `read` boolean, at most 24 per request, idempotent on repeats; legacy single-`id` toggles still work), and the status area shows "local mode" — single-machine read-state management, not a promise of real-time cross-device sync. A custom `biz-daily/.template/article.html` still takes precedence over the built-in page.

For an existing digest, run just the second command. `--yesterday` targets yesterday; `--skip-images` / `--keep-images` control original-image download and retention. List thumbnails are picked from the first local body image at generation time (short side ≥144px, aspect 0.55–2.5, ≤16 MP) and embedded into `index.html` as JPEGs ≤18 KiB, so they survive original-image cleanup; same-day rebuilds reuse them from the previous `index.html`. Old digests whose originals were cleaned and whose old page has no thumbnails stay text-only (they cannot be backfilled); `--skip-images` without a cache is also text-only, while `--keep-images` keeps originals for offline reading. On localhost the article page prefers the local map, falls back to `/proxy`, then shows a placeholder.

The digest email now uses a warm beige single-column layout with inline styles and no remote images, scripts or tracking pixels; the collection-volume notice sits before the articles, key topics keep digests/groups/summaries, and other topics stay compact with the omitted count added (collection, fingerprint, incremental and sending logic unchanged).

</details>

## Knowledge base

Aggregate articles, chats, Favorites and your own notes into concept pages, then search them with `search`, `chat` or an Obsidian Vault. `wiki compile` builds concept pages; `wiki graph` emits an offline graph page; `wiki lint` reports broken links, orphans, empty pages and duplicate titles.

```bash
weflow-cli wiki compile
weflow-cli wiki graph --open
weflow-cli wiki lint
weflow-cli search "关键词" --line all --phrase
weflow-cli chat "上次聊到的方案" --line all --dry-run
```

- `search` searches the article line by default and accepts `--line wiki|chat|all`; semantic search needs an index, and embedding and (by default) reranking may contact cloud services. `--phrase` is a local exact-phrase lookup; `--dry-run` only previews; `--yes` confirms execution.
- `chat` and `vault rag` send selected context to a model; preview with `--dry-run` and confirm with `--yes`. `ask --profile offline` only covers implemented routes; it is not a product-wide offline guarantee.
- Note and card builders — `chat-notes`, `article-notes`, `fav-notes`, `user-notes`, `pdf-notes` — never send messages for you, but they **do** send selected text or notes to a generation model (preview with `--dry-run`, confirm with `--yes`). `pdf-notes` separates local OCR from generation: `--ocr auto` may use the cloud when no local engine is available, `--ocr local` forces local, and `--ocr-only` recognizes text without calling the generation model; `article-notes --refresh-summaries` is a local step. `vault` can sync and search an Obsidian Vault: `vault sync` pushes to a remote, `vault tag` / `vault rag` call models, and `vault sync-weread` contacts WeRead; each previews with `--dry-run` and confirms with `--yes`.
- The built-in assistant and MCP `search_knowledge` search local concept pages first; when nothing matches locally and `dashscopeApiKey` is configured, the query word is sent to dashscope as a semantic fallback — **MCP calls require explicit `confirm:true`** (without it only local concept pages are searched and the reply says what would be sent); the in-process assistant path does not need it. Without a key it says semantic search was not run, rather than reporting "not found".
- Evidence and evaluation rules: [ASK_EVIDENCE_MAP.md](./docs/ASK_EVIDENCE_MAP.md) and [prompt examples](./docs/prompts.md).

## Annual report

Lay out a year of messages: busiest months, biggest days, replies and reading habits. The default is a single-file **interactive report** with six illustrated layouts (Letters by the Sea, The Conversation Issue, Midnight Radio, Circadian Atlas, Notes in the Mist, Pieces of Joy), layout switching, a privacy toggle, story mode, posters and whole-volume printing.

![The Letters by the Sea cover uses 162 sample messages over 12 active days.](./docs/images/annual-letter.png)

```bash
weflow-cli annual-report 2026 --hide-names --skip-ai
```

- An interactive terminal prompts first; scripts and JSON flows preview with `--dry-run` and confirm with `--yes`. The default HTML may send a statistical summary to a configured AI service; `--skip-ai` skips the AI summary and keeps local statistics + HTML; `--report-format json` is local structured stats only (no files, no AI).
- Pick a starting layout with `--template rich-ink` (or `rich-letter` / `rich-press` / `rich-orbit` / `rich-atlas` / `rich-pop`); legacy CSS templates still work when passed explicitly, e.g. `--template classic`.
- Right-click the [sample HTML](https://github.com/zhuobichen/weflow-cli/raw/refs/heads/master/docs/showcase/annual-report-sample.html), save the link as an .html file and open it offline. Metrics, fields and privacy notes are in [ANNUAL_REPORT.md](./docs/ANNUAL_REPORT.md).
- **Check before sharing.** `--hide-names` controls the display only; the underlying HTML can still contain personal data. Share reviewed screenshots or posters only.

## Common workflows

### Find the original message

Search the local full-text index by keyword, then open the conversation to verify the message. Replace the sample keyword and conversation name with your own.

```bash
weflow-cli search-messages -q "final version" --since 30d --json
```

Check who said it, when, and in which conversation. If the conversation is "Example group", read the recent section next; the latest 20 messages may not include that message.

```bash
weflow-cli messages "Example group" -n 20 --json
```

Check coverage before drawing conclusions. When `meta.coverage` is `partial` or `unverified`, an empty result cannot establish that something was never said. Even `complete` applies only to the query scope; check `meta.pagination.mayHaveMore` for more pages. When nothing matches, check the time window and the index (`weflow-cli index status --json`). Back from a meeting and want what you just missed? `weflow-cli new-messages --since 1h --json` returns a time-window delta — not WeChat unread state.

Read the receipt before trusting a result: a failed contacts read is `CONTACTS_FAILED`; `new-messages` fails the whole round (and leaves the cursor unchanged) on a read failure or boundary overflow (`NEW_MESSAGES_FAILED` / `BOUNDARY_OVERFLOW`); HTTP read failures return `READ_FAILED` / `SEARCH_FAILED` — never an empty list or "no new messages". Exports count only the main file and ZIP written by this run, and batch `pendingCoverage` is the number of successful items whose coverage is still unverified. `daily` treats artifacts as complete only when this run's steps succeeded and the files are non-empty; `pipeline run --json` reports each step as done, failed, skipped or not requested, and a failed cleanup is surfaced separately as `cleanup` plus a warning. For the mail step, `mail.ok` only means the process exited normally, not that a message was delivered.

### Check commitments

**What did I promise, and did I follow through?** Read candidates and their original quotes, then look for follow-up evidence on the same matter. A "received" reply is not proof of delivery.

```bash
weflow-cli promises --days 30 --talker "Contact A" --json
```

You can also use `ask` on the implemented evidence path:

```bash
weflow-cli ask "What did I promise people?" --profile offline --json
```

`ask` currently implements only the `promises` / `search_chats` / `stats` routes; it does not answer every question. Separate three judgments when reading a result:

- `success` and the exit code mean the command ran;
- `verdict=unimplemented` with `answer:null` means the question is not implemented yet; follow `note` / `suggest` to an existing command such as `weflow-cli search`;
- `verdict=answered` with `verified=true` and `citations` means evidence can be checked; `verdict=insufficient` means the route exists but there is not enough evidence to conclude.

`--profile offline` keeps this `ask` run on implemented routes on this machine; it is not a promise that the whole session or product stays offline. `awaiting` (who is waiting for a reply) reads chat text and calls the configured decision model; `draft` calls decision and generation models. Preview both with `--dry-run` and confirm with `--yes`; `draft` only produces candidate text unless `--pick N --send --yes` is given. `todos` lists recorded tasks and `leads` flags business signals; neither is the same ledger as promise candidates.

### Keep following a topic

Use `topic` to group material by keyword. Create a topic once, then repeat the scan and show steps. Creation and scanning update local files. Check the status and warnings for each source.

```bash
weflow-cli topic create "Topic name" --keywords "keyword"
weflow-cli topic scan "Topic name"
weflow-cli topic show "Topic name"
```

`topic show` is a read-only view and does not consume unread items. Only add `--new` when you mean to mark the returned items as read:

```bash
weflow-cli topic show "Topic name" --new
```

An MCP-capable assistant can preview unread items with `wechat.get_topic` and `new_only=true`, which keeps the unread state; `wechat.topic_scan` writes local topic files and must be called explicitly. A topic collects leads and references by keyword; it does not decide for you. Concept pages hold concepts and assistant memory holds preferences; none of the three substitutes for the original evidence.

## AI assistant and MCP

Existing agents can use the CLI or MCP directly. The built-in assistant has **43 assistant tools**; the MCP interface serves 47 tools (35 derived from assistant tools + 12 hand-written), and the sets overlap: 35 shared, 8 built-in-only (including permission and internal-control tools) and 12 MCP-only. Check what your client sends to its model before connecting.

**The built-in assistant is for "carry my preferences and continue the same question tomorrow".** The same memory bucket can be reused across `agent` (terminal entry), `panel` (local mode in harness) and a configured daemon; `agent` is a new process each time, so its quota and serial queue are not shared across processes. For a single record, one export or a fixed statistic, direct commands are easier to verify; if you already use DSH or another host, you do not need the built-in assistant — use CLI JSON or MCP from the first screen. Local data readiness, model availability, message-channel login and a running daemon are confirmed separately; see the [Agent guide](./docs/AGENT.md).

Preview startup with `weflow-cli panel --dry-run --json`. When ready, open **weflow-cli harness** with `weflow-cli panel --yes`. It starts in local mode. Remote mode requires a separately running compatible bridge on this computer. Only the submitted question is forwarded. Drafts and transcripts stay separate in the current window.

In local mode, choose 专题 (Topics) below the input to review saved material or filter unread items. Previewing uses no model, runs no scan and leaves read status unchanged. You can place a question containing the topic ID in an empty composer and edit it before sending.

```bash
weflow-cli agent --dry-run --json
weflow-cli agent
weflow-cli assistant status
weflow-cli mcp-config --json-result
```

Preview a resident service with `weflow-cli assistant start --dry-run --json`. Opening the panel may start a daemon that remains active after the window closes. Review the channel, allowlist and model settings first. Opening the panel and starting the daemon require `--yes` in `--json` mode. Plain text mode can run immediately. Confirmation applies to the current action only.

**MCP permissions and network boundaries**: of the 47 tools, the ones that write local files are `wechat.export_chat` and `wechat.topic_scan`. Those that send content to cloud models and require `confirm:true` are `who_owes_reply`, `search_chats`, `search_semantic`, `draft_reply` (without `confirm` they return a preview only) and `search_knowledge` when its semantic fallback would call dashscope (without `confirm` it searches local concept pages only). `search_knowledge` sends the query word to dashscope when nothing matches locally and `dashscopeApiKey` is configured (MCP requires `confirm:true`); `fetch_article`, `search_public`, `read_favorite` and `get_weread` access the network. `readOnlyHint` is an MCP protocol hint, not a statement that a tool never uses the network. `wechat.get_topic` previews without consuming unread items; CLI `topic show --new` consumes them. `wechat.promises` and `wechat.leads` are hand-written MCP tools; the built-in assistant has no dedicated same-name tools, so use CLI `promises` or the implemented `ask` route for commitments.

[Agent guide](./docs/AGENT.md) · [SKILL.md](./skills/weflow-cli/SKILL.md) · [LLM index](./docs/llms.txt) · [Registry manifest](./server.json). The built-in assistant and MCP expose no send tools; `send` exists only as an explicit CLI command, and `draft` sends only with explicit `--pick N --send --yes`.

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
- Local-first, with no built-in telemetry by default. **More than models can use the network**: fetching official-account articles and images, WeRead, public article search, embedding/reranking in `search` / `search-index`, model calls in `chat` / `vault rag` / `ask` (non-offline) / `report` / `review` / `awaiting` / `draft` / `decide` / `timeline --ai` / note generation, and the `search_knowledge` semantic fallback when `dashscopeApiKey` is configured (MCP requires `confirm:true`) may send requests, questions or related content off this machine. `daily --no-ai` may still use the network and write files; `ask --profile offline` covers implemented routes only; `--dry-run`, `--skip-ai` and `--no-ai` affect only their own command. Keep exported files private.
- **Visibility filter**: `weflow-cli config set readVisibility blacklist --yes` (or `whitelist`; default `off`) limits MCP and read paths per conversation. It protects the reading view, not disk encryption, and does not cover group-member-level or account-level stats. See [SECURITY.md](./SECURITY.md).
- **Display privacy**: `--hide-names` only affects the interactive annual report's display (also toggleable in the page); the underlying HTML can still hold real data. Check unknown templates and old files before sharing.
- **Confirmation boundaries**: models, fetching, remote pushes, local writes and sending each have their own confirmation. CLI actions usually preview with `--dry-run` and confirm with `--yes`; the four MCP cloud tools require `confirm:true` (otherwise they return a preview only); `draft` only produces candidate text unless `--pick N --send --yes` is given. MCP and the built-in assistant expose no send tools; sending actions such as `send` / `draft --send` must be invoked explicitly.
- **MCP hints are not security boundaries**: `readOnlyHint` does not mean "no network", and `openWorldHint` and `confirm` each describe a different thing. Rely on [docs/MCP.md](./docs/MCP.md) and `safety.mcpSurface` in `capabilities --json`.
- **Keep configuration, identity and raw chat text off public channels**: treat wxid values, tokens, keys, local paths, logs and chat bodies as sensitive; for issues, share the redacted result of `weflow-cli check --report`.

---

[All docs](./docs/README.md) · [FAQ](./docs/FAQ.md) · [Troubleshooting](./OPERATIONS.md) · [Upgrading](./docs/UPGRADING.md) · [Changelog](./CHANGELOG.md) · [Issues](https://github.com/zhuobichen/weflow-cli/issues)

<details>
<summary>Install scripts, source builds and integrations</summary>

The [macOS / Linux installer](./scripts/install.sh) and [Windows installer](./scripts/install.ps1) support `--dry-run`. Build and test commands are in "Developer integration" above.

[Architecture](./ARCHITECTURE.md) · [Integration guide](./docs/DOWNSTREAM.md) · [Contributing](./CONTRIBUTING.md) · [Brand assets](./docs/assets/README.md)

</details>

Thanks to [SQLCipher](https://github.com/sqlcipher/sqlcipher), [PyWxDump](https://github.com/xaoyaoo/PyWxDump), [WeChatMsg](https://github.com/LC044/WeChatMsg), [chatlog](https://github.com/sjzar/chatlog) and everyone who has contributed.

[MIT](./LICENSE) · An independent project unaffiliated with WeChat or Tencent.
