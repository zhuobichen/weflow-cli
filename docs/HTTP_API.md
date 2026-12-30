# Local HTTP API + SSE

`weflow-cli serve` exposes the local read-only queries over HTTP for scripts, dashboards and
long-running clients. It is **separate from the MCP server** (`weflow-cli mcp` / `weflow-mcp`):
MCP is for tool-calling editors and stays on stdio or `/mcp`; this API is a small, fixed set of
read-only JSON endpoints plus an SSE stream of new messages.

## Boundaries (same rules as the MCP HTTP transport)

- **Shared local-HTTP baseline (D-274)**: `weflow-cli serve`, the assistant panel
  (`src/panel/server.ts`) and MCP HTTP (`mcp-server/http.ts`) all import
  `src/core/localHttp.ts` for the Host/Origin check (`checkLocalRequest`), loopback-only
  listener with readable `EADDRINUSE` errors (`listenOnLoopback`), unified JSON response
  headers (`writeJson`), health payload (`healthPayload`), bounded shutdown of connections
  (`closeHttpServer`, so keep-alive/SSE connections cannot hang exit) and one-shot SIGINT/SIGTERM
  handling (`installGracefulShutdown`; repeated signals can force exit). Each service keeps its own trust model: this API
  still requires a Bearer token on every route; the panel keeps its one-time pair code,
  HttpOnly cookie and POST-JSON gate.
- **Token required**: a Bearer token of at least 24 characters, passed via `--token` or
  `WEFLOW_API_TOKEN`. Missing/short tokens are rejected before the server starts.
- **Loopback only**: `--host` must be `127.0.0.1`, `localhost` or `::1`. Remote access is via an
  SSH tunnel, not by binding a public interface.
- **Host / Origin allow-list**: requests whose `Host` header is not the bound loopback address, or
  whose `Origin` is not the local origin, are rejected with `403` and
  `code: "BAD_HOST"` / `"BAD_ORIGIN"` before token or route checks (DNS-rebinding protection).
  Requests without an `Origin` header (curl, non-browser clients) are allowed; a missing or
  wrong `Host` is always rejected. `badHost`/`badOrigin` checks run before auth, so a foreign
  Host never learns whether a route exists or whether a token was accepted.
- **Read-only GET**: other methods return `405`. All JSON responses recursively redact
  wxid-like strings (`wxid_*`, `*@chatroom`, `*@openim`) to `[redacted]`; conversation names are
  display names (or `[redacted]` when none exists).
- **SSE token**: `GET /api/v1/events` additionally accepts `?token=<token>` because browser
  `EventSource` cannot set an `Authorization` header. Prefer the header where possible and do not
  paste the URL into logs or screenshots. Tokens are never returned in responses.
- **No local paths, keys, or config contents** are returned; errors are short (`code` + message), while detailed
  script/exception output goes only to the local server log.
- **Read failures are not empty success**: `/sessions` and `/messages` use the detailed read path; a real read
  failure returns `502` with `{success:false, code:"READ_FAILED", error}` instead of an empty list/envelope.
  `/search` returns `200` only for a non-empty successful payload; a failed script, empty payload, or
  `success:false` payload returns `502` with `code:"SEARCH_FAILED"`. Invalid parameters stay `400`.
  An SSE poll failure emits the existing `event: error` (`code:"EVENT_POLL_FAILED"`, safe short message),
  never a blank/fake message frame; the server-side cursor is not advanced by the failed round.
- **Redaction is token-level**: whole wxid-like values/strings are replaced with `[redacted]`. Message bodies in
  `/api/v1/messages` are the stored/parsed content (the export contract); the `new-messages` / SSE item shape
  additionally strips group sender prefixes and embedded wxid tokens. `/sessions` summaries are raw stored summaries.

## Start

```bash
export WEFLOW_API_TOKEN="$(openssl rand -hex 16)"
weflow-cli serve
weflow-cli serve --port 8791 --host 127.0.0.1 --token YOUR_24_PLUS_CHAR_API_TOKEN
weflow-cli serve --dry-run --token YOUR_24_PLUS_CHAR_API_TOKEN --json
```

The server prints its URL (without the token) and the route table. Stop it with `Ctrl+C`.
`--interval <seconds>` (1–300, default 5) controls how often the SSE endpoint polls for new
messages.

## Endpoints

All routes require `Authorization: Bearer <token>` (SSE also accepts `?token=`).

| Route | Query | Returns |
| --- | --- | --- |
| `GET /api/v1/health` | — | `{ ok: true, success: true, service: "weflow-cli-api", version, routes }` (`ok` is the shared health field; existing fields are unchanged) |
| `GET /api/v1/sessions` | `limit` (1–200, default 30), `keyword` | `{ success, sessions: [{ name, summary, lastTimestamp, unreadCount, type }], count, truncated }`; read failure `502 { success:false, code:"READ_FAILED", error }` |
| `GET /api/v1/messages` | `contact` (required), `limit` (1–1000, default 50), `from`, `to` | `weflow-message/v1` envelope (`createWeFlowEnvelope`): `{ schema/contract, generatedAt, coverage, messages }`, with wxid-like strings redacted; read failure `502 { success:false, code:"READ_FAILED", error }` |
| `GET /api/v1/search` | `query` (required), `limit` (1–50, default 20), `since`, `until`, `scope` (`all\|chatroom\|private\|official`), `all=1`, `with_text=1` | The `search_messages.py --json` payload (`hits`, `coverage`, …) with wxid-like strings redacted |
| `GET /api/v1/events` | `since` (`1h` / `24h` / `7d` / `YYYY-MM-DD`, default `1h`), `contact` | `text/event-stream`: first `event: ready`, then `event: message` per new message (same item shape as `weflow-cli new-messages --json`), `: ping` heartbeats, `event: error` (`EVENT_POLL_FAILED`, safe short message; no cursor advance) on a failed poll |

`contact` accepts an exact session ID (`wxid_…`, `…@chatroom`, `…@openim`) or a unique session
display name. Dates are `YYYY-MM-DD` (local day; `to` includes the whole day) or epoch seconds.
`since` in `/search` uses the same relative forms as the CLI (`30d`, `12h`, `2w`, `YYYY-MM-DD`). Numeric `from`/`to`
values are **Unix seconds** (up to 12 digits), not milliseconds.

### Examples

```bash
curl -s -H "Authorization: Bearer $WEFLOW_API_TOKEN" http://127.0.0.1:8791/api/v1/health
curl -s -H "Authorization: Bearer $WEFLOW_API_TOKEN" "http://127.0.0.1:8791/api/v1/sessions?limit=10"
curl -s -H "Authorization: Bearer $WEFLOW_API_TOKEN" "http://127.0.0.1:8791/api/v1/messages?contact=联系人A&limit=20"
curl -s -H "Authorization: Bearer $WEFLOW_API_TOKEN" "http://127.0.0.1:8791/api/v1/search?query=文件&limit=10"
curl -N -H "Authorization: Bearer $WEFLOW_API_TOKEN" "http://127.0.0.1:8791/api/v1/events?since=1h"
```

The SSE stream keeps one server-side cursor (starting from `since`) and advances it per delivered
message, so a connected client receives each new message once; reconnect with a new `since` (for
example the last received message's `time`) to resume. As with `new-messages`, an empty window does
not advance the cursor to `now`, so messages that become visible late are still emitted.
