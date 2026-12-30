# MCP

## 读取侧会话可见性（readVisibility）

`weflow-cli config set readVisibility off|blacklist|whitelist`（默认 `off`）。复用 `whitelist` / `blacklist` 条目的规范 wxid；黑名单优先，`whitelist` 模式空名单隐藏全部。开启后 MCP/只读层的会话列表、联系人、消息、搜索、增量、导出、图片/附件、本机统计（年度报告、关系、欠账、线索、存储榜）都会在源头排除隐藏会话；隐藏会话的单会话查询与不存在返回同一“未找到”。发送权限的 `whitelist`/`blacklist` 语义不变。语义索引（`search_semantic`/`rag_chat`）启用可见性后，旧索引中缺少规范 `talkerId` 的聊天记录会 fail closed，需要 `search-index --full --yes` 全量重建，并重建 `--phrase` 短语索引；旧语音清单（无 `talkerId`/非 `voice:v2:`）同样 fail closed，需重转写；专题存量条目在读侧过滤。非 chat 专题来源（待办/收藏）与历史 `chat-notes`/`wechat-vault` 派生知识库除外（见 `docs/DECISIONS.md` D-250）。 Integration

## Read-only message export

The local stdio MCP server provides `wechat.export_messages` for downstream projects that need the same versioned message contract as the CLI export.

Example input:

```json
{
  "contact": "wxid_example",
  "limit": 100,
  "from": "YYYY-MM-DD",
  "to": "YYYY-MM-DD"
}
```

The tool returns a JSON string with `schema: "weflow-message/v1"` and `coverage` metadata for the requested range, returned count, conservative `mayHaveMore` status, and returned time bounds. It also carries an additive sibling `meta` with shard coverage (`coverage: complete|unverified|partial`, `shards {scanned,opened,failed}`, `warnings`, `next`) and, on a failed read, a redacted `failure {code,message,next}` — never a path or raw exception; a failed read is not reported as an empty conversation. `limit` defaults to 100 and is capped at 1000. `from` and `to` are inclusive local dates. Use a session ID when a display name is ambiguous. Hidden sessions (read visibility) and nonexistent sessions fail with the same error.

This tool is read-only. It does not expose database paths, keys, configuration, or unrestricted filesystem access, and it does not invoke AI. Unknown WeChat message codes remain in the output with their original `localType` and `messageType: "other"`.

weflow-cli exposes article, knowledge-base, and selected local-data functions through an MCP server over stdio. The server reads the same output root as the CLI (`resolveOutputRoot()`) and only contacts external services when a requested tool requires it. The available inventory follows `mcp-server/index.ts`; do not hard-code a tool count in client documentation.

External article fetching accepts only credential-free HTTPS URLs on the exact `mp.weixin.qq.com` host. Redirects must remain on that host and all network reads have finite timeout, redirect, result-count, and response-size limits.

## Configure a client

From the project root, generate the baseline configuration:

```powershell
weflow-cli mcp-config --output .mcp.json --dry-run --json-result
weflow-cli mcp-config --output .mcp.json --yes
```

Without `--output`, `weflow-cli mcp-config` remains a read-only command that prints the configuration to stdout.

The generated server starts the `weflow-mcp` binary shipped with the npm package — no `tsx`, no source
checkout, and no `cwd` required:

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

If the CLI is installed globally, `weflow-mcp` can be used directly as `command` instead of `npx`.
Copy this entry into your MCP client's configuration and restart the client after saving.

**Do not use `npx -y weflow-cli` as the MCP command**: with no arguments `weflow-cli` starts its
interactive menu, not the MCP server, so the client will never complete the `initialize` handshake.

For development from a source checkout, add `--source` to get the old `tsx`-based entry
(point `cwd` at the checkout):

```powershell
weflow-cli mcp-config --source
```

The server reads its data from the same root as the CLI (`resolveOutputRoot()`: `WEFLOW_OUTPUT_DIR`,
else the package's `output/` when writable, else `~/.weflow-cli/output`). On a global Linux install
the package directory is root-owned, so both CLI writes and MCP reads resolve to the home fallback —
they stay in sync.

## Strict clients: underscore tool names

Some clients (Gemini / Antigravity, for example) only accept tool names matching `^[a-zA-Z0-9_-]+$` and
disable the whole `wechat.*` group because of the dot. Set one environment variable to expose the same
tools as `wechat_*` instead - the tool table, arguments and behavior are unchanged:

```json
{
  "mcpServers": {
    "weflow": {
      "command": "npx",
      "args": ["-y", "weflow-mcp"],
      "env": { "WEFLOW_MCP_TOOL_SEP": "_" }
    }
  }
}
```

`WEFLOW_MCP_TOOL_STYLE=underscore` is equivalent; the default stays `wechat.*`. You can also pass
server flags `--tool-prefix <prefix>` and `--tool-sep <.|_>` (or set `WEFLOW_MCP_TOOL_PREFIX`); a
prefix must match `[a-zA-Z0-9][a-zA-Z0-9_-]*`. Plugin tools (`plugin.<id>.<tool>`) are not renamed
by this switch. The mapping is implemented in `mcp-server/toolNaming.ts` and pinned by
`test/mcp-tool-naming.test.ts` (pure mapping plus a live stdio `tools/list` + call).

## Resources, prompts and tool annotations

- **Resources** (read-only documents generated under the output root):
  - `weflow://vault/overview` - `output/wechat-vault/Wiki/00-Overview.md`
  - `weflow://daily/latest` - the newest `output/biz-daily/<date>/README.md`
  - resource template `weflow://daily/YYYY-MM-DD` - that day's daily report
- **Prompts** (templates only; they do not call tools): `daily_brief`, `chat_brief`, `concept_lesson`,
  `who_owes_reply`.
- **Tool output redaction**: `wechat.storage_overview` strips `accountDir` and raw `wxid` values; `wechat.bonds` / `promises` / `leads` redact wxid-like strings to `[redacted]` in their JSON output.
- **Coverage on hand-written rule tools**: `wechat.promises` / `wechat.leads` return the script JSON as-is, including `coverage {coverage, shards, warnings}` and a boundary `note` when coverage is incomplete or the range has zero hits. A zero-hit rule list means "not found in the readable range", not proof that no promise/lead exists; hidden talkers are skipped at the source and do not reveal a count.
- **Tool annotations** (MCP hints): every tool carries `readOnlyHint`, `destructiveHint`,
  `idempotentHint` and `openWorldHint`. Local reads are `openWorldHint: false`; tools that send user
  text to cloud models (`who_owes_reply`, `search_chats`, `search_semantic`, `draft_reply`) are
  `openWorldHint: true`, and `search_knowledge` is `openWorldHint: true` as well because its
  no-local-hit fallback queries dashscope when a key is configured; `export_chat` and `topic_scan`
  write local files (`readOnlyHint: false`).
- **Server instructions** summarise these boundaries on initialize.
- **Entry points**: `weflow-mcp` (bin), `npx -y weflow-cli mcp` (same server), and `server.json`
  (Official MCP Registry manifest). Agent-facing discovery files: `docs/llms.txt` and
  `skills/weflow-cli/SKILL.md`.

## HTTP transport (opt-in)

The server speaks **stdio by default** and stays that way unless you ask for the other transport. Adding `--http`
(or `WEFLOW_MCP_HTTP=1`) serves the **same tools** over Streamable HTTP - the tool table is derived from one place
(`TOOL_DEFS`), so the two transports cannot drift apart:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # make a token
npx tsx mcp-server/index.ts --http --token=<that token>
# weflow-cli MCP 已监听 http://127.0.0.1:8790/mcp
```

Point an HTTP-capable client at `http://127.0.0.1:8790/mcp` with `Authorization: Bearer <token>`.

Four boundaries, enforced in `mcp-server/httpConfig.ts` and `mcp-server/http.ts` (pure decisions, offline tests in
`test/mcp-http.test.ts`, each one mutation-checked):

| Boundary | Why |
| --- | --- |
| **Off unless asked** | No `--http` means stdio, byte for byte what it did before. |
| **A token is required, and there is no default** | A silently generated token looks configured. Without one the server refuses to start (exit 1) and tells you how to make one. |
| **Loopback only** (`127.0.0.1` / `localhost` / `::1`) | `0.0.0.0` is rejected on purpose. For another machine use a tunnel (`ssh -L 8790:127.0.0.1:8790 <host>`) or your own reverse proxy in front of it - widening the bind is not something this command should do for you. |
| **DNS-rebinding protection on** | The SDK defaults it to `false`. The realistic attack on a loopback server is a web page you happen to visit reaching `127.0.0.1`, so the `Host` header must match and any `Origin` must be allowlisted. |

Since D-274 the same boundary is also checked **before** auth and routing by the shared
`src/core/localHttp.ts` (`checkLocalRequest`): a foreign `Host` returns `403 {"error":…,"code":"BAD_HOST"}`
and a foreign `Origin` returns `403 {"error":…,"code":"BAD_ORIGIN"}` (the SDK's own check remains enabled as
defense in depth). `src/core/localHttp.ts` also supplies the loopback listener with a readable port-in-use
error, unified JSON headers, bounded shutdown (`closeHttpServer`: active connections are closed and a timeout bounds `close()`, so SSE / keep-alive / half-open requests cannot hang SIGINT/SIGTERM; a repeated signal can force exit) and SIGINT/SIGTERM handling. The tool surface is derived from
`assistantOrchestration.ts` (`toolsForEntry('mcp')`, `MCP_TOOL_DEFS`) and the confirm gate from
`entryPolicy('mcp').requiresConfirm` — MCP has **no assistant-ask entry**, so an MCP call never consumes the
assistant daily quota or shares its memory; confirmation, tool availability (`unavailableToolReason`) and
`executeTool` are the same rules the assistant uses.

On startup (stdio or HTTP), the server kicks off a **background pre-warm** of the local daemon (`scripts/daemon_server.py`; only the read-only `read_image.py` script, reusing the media-index cache in memory; no plaintext database). Disable with `WEFLOW_DAEMON=0` or `WEFLOW_WARMUP=0`; inspect/stop with `weflow-cli daemon status|stop`.

A **separate** read-only HTTP API with JSON endpoints and an SSE new-message stream is available via `weflow-cli serve` (default `127.0.0.1:8791`, token + loopback + Host/Origin allow-list, same boundary rules); see [HTTP_API.md](./HTTP_API.md).

Port defaults to 8790 (`--http=9100`, `--port=`, or `WEFLOW_MCP_HTTP_PORT`); `--http=0` lets the OS pick one, which
is what the tests do. Requests are stateless - one server per request, no session state to leak between clients -
and **the token is never written to a log**.

An HTTP-capable client points at the URL instead of a command. The server is one you start (and stop) yourself, so
the client never manages the process:

```json
{
  "mcpServers": {
    "weflow": {
      "type": "http",
      "url": "http://127.0.0.1:8790/mcp",
      "headers": { "Authorization": "Bearer <the token you started it with>" }
    }
  }
}
```

Keep the token out of a file you commit: put it in an environment variable your client expands, or in a
client-local config that is not in version control.

## Available tools

| Tool | Purpose | Local data required |
| --- | --- | --- |
| `wechat.search_articles` | Search captured official-account articles. | `output/biz-daily/` |
| `wechat.get_daily` | Read a daily article collection; appends a source-gap note (failed vs not-updated counted separately, successful sources kept) when the report or its `.articles.json` records source status. | `output/biz-daily/` |
| `wechat.get_review` | Read an AI learning review. | `output/reviews/Daily/` |
| `wechat.get_stats` | Show article, knowledge-base, and local WeChat data statistics. | Generated output |
| `wechat.get_concepts` | List compiled concepts. | Vault Wiki output |
| `wechat.get_concept` | Read one compiled concept. | Vault Wiki output |
| `wechat.format_article` | Convert Markdown to WeChat-ready HTML. | None |
| `wechat.list_themes` | List available article themes. | None |
| `wechat.fetch_article` | Fetch and convert a public WeChat article. | Network access |
| `wechat.search_public` | Search public WeChat articles. | Network access |
| `wechat.read_image` | Read **one** chat image by conversation + message `local_id`, or by the on-disk `file_id` (32 hex) found in that conversation's attach files, and return it as an MCP `image` content block (no whole-conversation `--media` export). Local only; `local_id` and `file_id` are mutually exclusive; `file_id` accepts bare 32-hex or a filename/path carrying it (`<hex>.dat` / `<hex>_t.dat`). Optional `verify: true` (with `file_id` only, default off) first checks that some image message of that conversation references the file id via its content md5 or `message_resource.db` mapping. When it cannot, it explains why (no local copy, no image message references it, a file found but undecodable, vs the client not running). | Decrypted WeChat database |
| `wechat.read_attachment` | Read **one** attachment of a message by conversation + `local_id` (or `file_id` / attachment md5): images return an MCP `image` block, voices return an `audio` block (SILK decoded to 16 kHz WAV, needs `pilk`), files/videos return an MCP embedded resource (blob, max 8 MiB). Local only; with `file_id`, files/videos are only returned when some message of **that conversation** references the md5 (verified against message content / appmsg / resource map), otherwise a clear reason is returned. | Decrypted WeChat database / `hardlink.db` |
| `wechat.storage_overview` | Read-only disk usage inventory of the WeChat data directory (`weflow-storage/v1` JSON; `accountDir` is stripped). | WeChat data directory (file stats) |
| `wechat.bonds` | Relationship temperature: who is cooling / heating up / WeChat-only (local, no network, no model). | Decrypted WeChat database |
| `wechat.promises` | Promise ledger: what the user said they would do and later evidence (rule-based, local). | Decrypted WeChat database |
| `wechat.leads` | Lead radar: quote/procurement/partnership signals with source quotes (rule-based, local). | Decrypted WeChat database |
| `wechat.get_new_messages` | New messages across conversations for a time window (`since` = `30m/1h/24h/7d` or `YYYY-MM-DD`, optional `contact`, `limit`); returns a resumable `cursor { since, boundary }` (pass it back to avoid duplicates/holes; the cursor is mode-specific — don't mix cross-conversation and `contact`-scoped cursors). Local only; contact names are display names and group-message bodies strip/redact sender wxid tokens (wxid-like values become `[redacted]`). Empty windows leave the cursor unchanged (no advance to now), so late-visible messages are not lost. A read failure aborts the whole round and keeps the input cursor instead of delivering a partial page; `boundary` is never silently truncated (same-second overflow returns an explicit failure so the client can narrow the window or `contact`). | Decrypted WeChat database |
| `wechat.annual_report` | Structured stats for a year (default current): active/streak days, night-owl ratio, peak day/hour/weekday/month, monthly/hourly/heatmap, message types, top emojis, reply latency (null when the self sender id is unknown), top chats/groups, skipped shards. Local only, no AI, no files. | Decrypted WeChat database / `biz-daily` |
| `wechat.list_sessions` | List recent chat sessions with last-message snippets. | Decrypted WeChat database |
| `wechat.get_messages` | Read recent messages with one contact. | Decrypted WeChat database |
| `wechat.search_favorites` | Search WeChat favorites (official-account articles, notes, links). | Decrypted WeChat database |
| `wechat.read_favorite` | Fetch and read the body of a favorited article. | Decrypted WeChat database, network access |
| `wechat.get_daily_report` | Filter daily reports by topic/keyword with AI summaries. | `output/biz-daily/` |
| `wechat.read_article` | Read the full text of one daily-report article by its source id (`YYYY-MM-DD-title`), i.e. a name from a concept page's “sources” list. | `output/biz-daily/` |
| `wechat.trace_concepts` | How two concepts are connected: shortest path along the concept pages' "related concepts" links. | `output/wechat-vault/` |
| `wechat.concept_bridges` | Concepts that are common neighbours of two concepts (what they share), with each side's hop distance. | `output/wechat-vault/` |
| `wechat.get_sns` | Moments: timeline, statistics, top posters, one post's comments/likes, or one post's media summary (counts and durations — **no local paths**). | Decrypted WeChat database |
| `wechat.get_weread` | Read WeRead shelf, notebooks, or search books. | `wereadApiKey` config |
| `wechat.get_todos` | List todos extracted from chat history. | `scripts/extract_todos.py`, Python |
| `wechat.search_knowledge` | Fuzzy-search concept pages in the knowledge base. Searches **one of the two lines by default** (the article one); pass `line: "chat"` or `"all"` for the conversation line. When nothing matches locally and a `dashscopeApiKey` is configured, it falls back to a cloud semantic search - the query word leaves the machine (no confirm gate). | Vault Wiki output, optional dashscope network |
| `wechat.search_memory` | Search long-term assistant memory. | `~/.weflow-cli/assistant_memory.json` |
| `wechat.search_messages` | Keyword search across **all** local chat history, with optional date range and conversation type; returns the conversation, time and matched snippet. Local only - nothing leaves the machine. | Decrypted WeChat FTS index |
| `wechat.search_chats` | Find which conversation discussed something (literal words). | Decrypted WeChat database, **words leave the machine - `confirm: true` required** |
| `wechat.search_semantic` | Find chat messages by meaning, not literal words. Defaults to the article line; pass `line: "chat"` or `"all"`. Pass `with_text: true` when the **content** is wanted rather than titles: each hit then carries up to ~1500 characters of the local article body (from the daily markdown, or the shared fetch cache) instead of an 80-character snippet. | `dashscopeApiKey` config, network - **query and hits leave the machine, `confirm: true` required** |
| `wechat.who_owes_reply` | Rank the conversations waiting on a reply. | Decrypted WeChat database, **text leaves the machine - `confirm: true` required** |
| `wechat.draft_reply` | Draft candidate replies. | Decrypted WeChat database, **text leaves the machine - `confirm: true` required** |
| `wechat.export_chat` | Export one conversation to HTML, txt, json or excel. | Decrypted WeChat database, **writes under `output/exports/`** |
| `wechat.export_messages` | Return a conversation's local messages as `weflow-message/v1` JSON plus optional `meta` shard coverage (and redacted `failure` on read failure). Read-only; returns no database path, key or configuration. | Decrypted WeChat database |
| `wechat.get_reading_stats` | Which sources push most and what the daily processes. | `output/biz-daily/` |
| `wechat.list_skills` | List skill packages installed on this machine (`SKILL.md` bundles). | Skill directories (`skillDirs` config) |
| `wechat.read_skill` | Read one skill's `SKILL.md` body. Read-only; only files under the configured skill directories, never arbitrary paths. | Skill directories (`skillDirs` config) |
| `wechat.check_skills` | Report skill problems: unreadable frontmatter, cross-directory collisions, non-conforming ids, disabled skills. | Skill directories (`skillDirs` config) |
| `wechat.list_contacts` | List contact names from the local address book. **Names only** - no `wxid`, alias or other local identifiers. | Decrypted WeChat database |
| `wechat.lint_wiki` | Knowledge-base health check: broken links, orphan pages, empty pages, duplicate titles. Read-only; changes nothing. | Vault Wiki output |
| `wechat.list_topics` | List topic spaces (one thing the user is working on) with status, item count and unread count. | `<output_root>/topics/` |
| `wechat.topic_scan` | Incrementally associate new chat / official-account / favourite / todo items with a topic (or all active topics). Local only; writes the topic file under `<output_root>/topics/`. | Decrypted WeChat FTS index, `output/biz-daily/`, favourites DB, `~/.weflow-cli/todos.json` |
| `wechat.get_topic` | Read a topic's items: source, time, title, snippet, and why it was matched. Read-only; does not change read state. | `<output_root>/topics/` |

This table lists the tools shipped today; `weflow-cli mcp-config` prints the authoritative list for the
installed version. **`wechat.look_at_image` is deliberately not on it**: that tool works by handing the image to
the assistant's own model through a side channel, and MCP returns only the tool's *text* - the image would go
nowhere while the reply still said "you can see it now". A tool that cannot do its job on a transport is not
offered on it (the same rule `unavailableToolReason` applies elsewhere). The chat-data tools share service code with the optional `weflow-cli assistant` WeChat bot, but access is still controlled by the MCP client's permissions and local configuration. The bot and MCP transport are not interchangeable message channels.

## Plugin tools (`plugin.*`)

Tools whose name starts with `plugin.` are **not shipped by this project**. They come from third-party MCP servers
you registered yourself, re-exported as `plugin.<id>.<tool>` so they cannot collide with the `wechat.*` surface
([PLUGIN.md](PLUGIN.md), D-137). With no plugins registered this section does not apply and the table above is the
complete surface.

What the host guarantees for them:

- The plugin runs **out of process** with a rebuilt environment whitelist, so it never receives this server's
  configuration, database path, or API keys.
- An untrusted plugin's tool returns a **preview** unless the call passes `confirm: true`; `confirm` is not forwarded.
  `plugin trust <id>` opts out for one plugin and is a human decision, not an assessment.
- `plugin disable <id>` removes its tools entirely. A plugin that fails to start or never completes the handshake
  only loses its own tools; the rest of the surface keeps working.

What it does **not** guarantee: the manifest's `permissions` are displayed by `plugin doctor`, not enforced. A plugin
is still an ordinary process running as you — review the code before trusting it.

## Safety boundary

- The server inherits the permissions of the MCP client. Only add it to a client you trust.
- Article and knowledge-base tools read files under the current project directory. Keep `cwd` scoped to your intended weflow-cli checkout.
- Chat-data tools (`list_sessions`, `get_messages`, `search_favorites`, `get_sns`, `get_todos`, `list_contacts`) read your locally decrypted WeChat database. Only run this MCP server on machines where that is acceptable, and never expose the stdio server over a network.
- `read_favorite`, `fetch_article`, and `search_public` make network requests; `read_favorite` rejects private/loopback URLs.
- The MCP surface is **derived from the assistant's tool table minus the excluded tools** (`save_memory`, `look_at_image`, `set_todo_status`), not a hand-written read-only list - so it is *not* read-only, and this line used to claim it was. What it actually contains, declared in `capabilities --json` under `safety.mcpSurface`: two tools that write local files (`export_chat`, new directories under `output/exports/`; `topic_scan`, local topic files) and four that send user data to cloud models (`who_owes_reply` and `search_chats` send chat text to the decision model, `search_semantic` sends the query for embedding and the hits for reranking, `draft_reply` sends a conversation to two models - and **all four** require `confirm: true`, not just `draft_reply`; that is what `safety.mcpSurface.requiresConfirm` lists, and it is now checked against the source rather than restated). Publishing, sending messages, mutating todos, changing configuration and writing assistant memory stay out.
- **Four tools on this surface send user data to cloud models, and each of them requires an explicit
  confirmation from the machine caller.** They are `who_owes_reply` (every conversation's text, one request
  each), `search_chats` (your question plus words extracted from the chats - not the message bodies),
  `search_semantic` (the query for embedding, then the hits for reranking) and `draft_reply` (a whole
  conversation). An MCP call that does not pass `confirm: true` returns a **preview only** - what would be
  sent and to whom, with character counts where the script can produce them cheaply - and nothing leaves the
  machine. `capabilities --json` lists them under `safety.mcpSurface.requiresConfirm`, and the tool
  descriptions say so, because a calling model that does not know cannot ask its user. The CLI keeps its own
  equivalent boundary for the same work (`--dry-run` / `--yes`), and none of these tools ever sends a message.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Server fails to start | Run `npm install` in the configured `cwd`, then run `npx tsx mcp-server/index.ts`. |
| HTTP mode refuses to start | The message says why: no token (`--token=` / `WEFLOW_MCP_TOKEN`), a token under 24 characters, or a bind address that is not loopback. |
| HTTP client gets 401 | The `Authorization: Bearer <token>` header is missing or wrong - it must be the token the server was started with. |
| HTTP client cannot connect from another machine | Working as intended: the bind is loopback. Tunnel to it (`ssh -L 8790:127.0.0.1:8790 <host>`) rather than opening the port. |
| No articles found | Generate a daily collection first, then confirm `output/biz-daily/` exists under `cwd`. |
| Client cannot find `npx` | Configure an absolute Node.js command path or install Node.js 22.13+. |
