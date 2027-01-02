# Data Contract

This document defines the stable, local export boundary for downstream tools such as `she-love-me`.

## First Integration

The first downstream consumer is `she-love-me`. It should continue to invoke the existing command:

```powershell
weflow-cli export "<contact>" json --output "<local-output>"
```

The command remains a local, user-authorized export. It does not upload messages or grant another application direct access to the WeChat database.

## JSON Contract

The JSON output is a message array. A downstream consumer must tolerate both a top-level array and an object containing a `messages` array.

For new integrations, request the versioned envelope:

```powershell
weflow-cli export "<contact>" json --contract weflow-v1 --output "<local-output>"
```

The envelope contains `schema: "weflow-message/v1"`, `source`, `generatedAt`, and `messages`. Versioned exports also include optional `coverage` metadata: `requestedFrom`, `requestedTo`, `requestedLimit`, `returned`, `mayHaveMore`, and the oldest/newest returned `createTime`. `mayHaveMore` is deliberately conservative: it is true when the result reaches the requested positive limit, and false only when it does not. The default `raw` contract remains unchanged for existing consumers. MCP `wechat.export_messages` returns the same envelope with an optional sibling `meta` (`coverage: complete|unverified|partial`, aggregate `shards {scanned,opened,failed}`, category `warnings`, `next`) and, on a failed read, a redacted `failure {code,message,next}` (never `detail`/paths); both are additive and contain no shard names, chat content or identities. Shard coverage here is separate from search-index coverage and cannot be inferred from it.

The currently supported message fields are:

| Field | Meaning | Consumer guidance |
| --- | --- | --- |
| `localId` | Local database message identifier | Display or trace only; it is not globally unique. |
| `isSend` | Whether the message was sent by the local account | Prefer this field for `me`/`them` mapping when present. |
| `createTime` | Unix timestamp in seconds | Normalize and validate before analysis. |
| `localType` | WeChat message type code | Map unknown values to `other`; do not discard the message. |
| `messageType` | Stable type name in `weflow-v1` | One of `text`, `image`, `voice`, `card`, `video`, `emoji`, `location`, `link`, `call`, `system`, `quote`, or `other`. |
| `senderUsername` | Sender identifier when available | Treat as sensitive and do not expose in public reports. |
| `parsedContent` | Parsed, human-readable content | Prefer over `rawContent` for analysis. |
| `rawContent` | Original or fallback content | Preserve locally for traceability; do not assume it is display-safe. |
| `transcript` / `voiceTranscript` | Optional voice transcription | Treat as user content and keep local. |

Downstream tools must not assume that local IDs are unique across conversations or database shards. Ordering should use `createTime` and a stable local tie-breaker.

## Incremental Reads Before A Cursor Exists

Until a stable cursor is available, a downstream reader can use an overlapping time window:

1. Export with `--contract weflow-v1` and record `coverage.newestCreateTime` locally.
2. On the next run, use `--from` at or slightly before that timestamp so messages sharing a second are not missed.
3. Deduplicate within the downstream store using the conversation identifier plus `localId` and `serverId` when present.

This is a best-effort synchronization recipe. It must not treat a timestamp as a globally unique message identifier, and it must retain the previous checkpoint if the export fails.

## JSONL Export and Resume (P0-5)

`weflow-cli export <talker> jsonl` writes `<talker>_messages.jsonl` — one message object per line
(the same element shape as `raw` JSON — with optional `media`, `mediaKind`, `mediaName` when the
media manifest exists; `--media` runs the extractor first, `--retry-media` fills missing media
fields in already-written lines from `<talker>_assets/manifest.json`). `--retry-media` on its own
only updates existing lines — it never appends fetched messages and never creates a missing file.

Incremental mode keeps a checkpoint at `<output>/.checkpoints/<talker>_messages.jsonl.json`:

```json
{
  "schema": "weflow-export-jsonl/v1",
  "talker": "wxid_example",
  "from": 1700000000,
  "to": 1700086400,
  "lastCreateTime": 1700050000,
  "boundary": ["weflow-export-jsonl|wxid_example|s:12345"],
  "count": 200,
  "fileSha256": "..."
}
```

- `--incremental`: first run writes the `.jsonl` and the checkpoint. If the target already exists it
  refuses; continue with `--resume` (or use another output dir / remove the old file).
- `--resume`: requires the checkpoint and file; verifies `talker`, `from`/`to` and the file's sha256;
  fetches from `lastCreateTime` and de-duplicates messages on that boundary by `messageIdentity`
  (`syncService.ts`), then appends and atomically rewrites the checkpoint.
- `--append`: append fetched lines to an existing file without using a checkpoint (no de-dupe; repeating the same range duplicates rows).
- `--retry-media`: without `--append` / `--incremental` / `--resume` it only fills `media` fields in
  existing lines (no rows appended, no file created, and a no-op run does not rewrite the file). If
  a checkpoint exists for this export, the file must still match its sha256 before the rewrite; after
  a successful rewrite only `fileSha256` is updated (`count` / `boundary` / `lastCreateTime` stay),
  so `--resume` can continue.
- `--incremental` / `--resume` refuse `--limit > 0` (the fetch returns newest-first; a limit would skip messages between the checkpoint and the newest page and leave a permanent hole).
- `--contract` is only meaningful for `json`; `jsonl` always writes raw message objects (CLI rejects `--contract` on jsonl).
- The checkpoint file name/field carries the talker (usually the wxid); it lives under `<output>/.checkpoints/` — do not share that directory publicly.
- De-duplication uses `messageIdentity` (`serverId`, falling back to `localId+createTime`); a cross-shard collision needs the same localId and the same second without a serverId (rare, same limitation as sync).
- No guarantee is implied that the export is complete (`limit`, unreadable shards and missing media
  are still possible); the checkpoint only captures what was written.

## New Messages Cursor (P1-4)

`weflow-cli new-messages` and MCP `wechat.get_new_messages` return `cursor { since, boundary }`
(`since` is a seconds timestamp, inclusive). Pass the cursor back verbatim to continue without
duplicates or holes:

- Messages at `since` whose `messageIdentity` is in `boundary` are skipped; `boundary` is the set of
  emitted identities at the last delivered timestamp. When `limit` cuts the result, the cursor only
  advances to the last **delivered** message and `coverage.limitReached` is set.
- An empty window keeps the cursor unchanged (it does **not** advance to `now`), so a message that
  becomes visible later with an earlier `createTime` is still returned next time.
- Cross-conversation mode scans the latest `--sessions` (default 200) sessions from `listSessions`,
  skips sessions whose `lastTimestamp < since` (assumption: the session table timestamp is current),
  and reports `coverage.sessionsLimitReached` when the session list may be truncated.
- **Missing shards / early truncation stop the round**: if a detailed read reports an unreadable
  shard, `truncatedEarly`, or a shard report that is not complete, the call fails
  (`code: READ_INCOMPLETE`; CLI JSON code `NEW_MESSAGES_INCOMPLETE`, non-zero exit) and delivers
  **no** messages, so the caller keeps its original cursor and retries after the shard recovers.
  Backends that cannot report shards at all keep working and are annotated:
  `coverage.shardReport: "unavailable"` + `coverage.warnings: ["SHARD_REPORT_UNAVAILABLE"]`
  (a complete report is `coverage.shardReport: "complete"`).
- The cursor is **mode-specific**: do not reuse a cursor from cross-conversation mode with a
  `contact`-scoped call (boundary identities include the talker).
- Deduplication uses `messageIdentity` (`serverId`, falling back to `localId+createTime`; the same
  cross-shard collision caveat as sync). Message bodies strip the group sender wxid/room prefix and
  redact embedded wxid-like tokens; contact labels never expose wxid values.

## Versioning and Deprecation

Rules downstream can rely on (the same rules are stated for integrators in
[DOWNSTREAM.md](./DOWNSTREAM.md) §5):

- A **minor** release never changes the meaning of an existing field; it only adds fields.
- A field that will be removed or re-typed is first marked `deprecated` in the CHANGELOG and the
  docs, and stays for **at least one minor**; removal happens only in a major release.
- Pinning by version and requesting `--contract weflow-v1` are both supported strategies: the
  contract mode is the one that promises "fields are only added".

## Compatibility Rules

- Keep the existing `export <contact> json` command working.
- Use `--from` and `--to` for bounded exports when available; dates are interpreted in local time for date-only values.
- `--date YYYY-MM-DD` applies the same local calendar-day bound to JSON, TXT, HTML, Markdown, and Excel exports (HTML/Markdown pass the date to the Python exporter). It cannot be combined with `--from` or `--to`.
- Add `--json` for a machine-readable operation result containing the output path and exported message count; this flag does not change the file format selected by the positional `format` argument.
- Use `--limit 0` for a complete export. With date filters, a positive limit applies to matching messages after the time range is evaluated.
- Preserve unknown fields so new media and message metadata can be adopted without breaking consumers.
- Treat `coverage` as query metadata, not proof that the underlying database is complete; database shards and concurrent writes can affect observed bounds.
- Treat missing sender identity as `unknown`; never infer identity from a display name alone.
- **Missing fields are unknown, not defaults (WF27-24 / D-297)**: missing/non-numeric `createTime` must stay unknown (`null`, never 0/now/neighbor guess); missing `parsedContent` and `rawContent` means content unknown (not empty string, and not "no message"); if only `rawContent` exists, record that it came from `rawContent` rather than pretending it is `parsedContent`; missing `localType`/`messageType` or an unknown `localType` maps the type to `other` while keeping the original value and marking the type unknown (do not discard the message or guess `text`).
- **Read completeness is evidence, not a vibe**: consumers should distinguish `complete` / `partial` / `unverified`. `partial` when `meta.coverage` is `partial`, a severe warning (`READ_FAILED`, `RANGE_TRUNCATED_EARLY`, `SHARD_READ_FAILED`, `SHARD_UNREADABLE`), `meta.shards.failed > 0`, a `failure` receipt, or `mayHaveMore` is true; `unverified` when there is no `meta` (including legacy raw arrays and JSONL, which have no envelope/coverage); `complete` only when `meta.coverage` is `complete` and none of those gaps exist. `coverage.mayHaveMore: false` alone never proves database completeness.
- **Offline samples and independent consumers** live in `examples/downstream/samples/{format-read,coverage-gap}/` and `examples/downstream/consume_export.{py,mjs}`; `scripts/export/readback.py` reports the same `completeness`/`gaps`/`fieldGaps` summary for offline files. Samples are synthetic (`wxid_example_*` placeholders); never commit real exports.
- Keep conversion to a downstream application's internal schema in that application. `weflow-cli` remains a general data foundation.

## Privacy Boundary

- Data is read only from a user's own device or data they are authorized to access.
- Export files, database paths, account identifiers, keys, logs, and raw message content stay local by default.
- `she-love-me` should write its normalized bundle under its own local data directory and should not send raw exports to a model without explicit user consent and privacy filtering.
- AI analysis is not part of the export contract. An export must work without an API key or model call.

## Future Direction

The existing CLI export is the compatibility layer for the first integration. The same contract is available through the versioned, read-only MCP tool `wechat.export_messages` (the tool itself is read-only; the MCP surface as a whole is not — see [MCP.md](./MCP.md) for the permission matrix). It accepts `contact` and optional `limit`, `from`, and `to` values, returns JSON directly, and never returns database paths or keys. It preserves the same authorization, local-only default, field semantics, and privacy rules rather than bypassing the CLI boundary.

## QQ Imports (qchat-cli)

A second upstream now feeds this contract's vocabulary: `weflow-cli import qchat <file-or-dir>`
reads a `qchat-cli` JSON export (`qce export --format json`) and lands it in a local private
store `output/imports/qq/sessions/` (schema `weflow-import/qq-v1`, D-129). The store itself is
not a stable contract; what is stable is the **field semantics**, which are exactly
`weflow-message/v1`'s:

| qchat-cli field | imported as | Notes |
| --- | --- | --- |
| `messageId` | `serverId` | Server-side globally unique (OneBot) - dedup/merge keys on it, no overlapping-window dance needed. |
| `timestamp` | `createTime` | Unix seconds. |
| `sender.id` | `senderUsername` | A QQ number; treat as sensitive, same level as a wxid. |
| `sender.card` / `sender.name` | `senderName` | Group card first, then nickname. |
| `content` / `rawMessage` | `parsedContent` / `rawContent` | Same guidance as the table above. |
| (derived from `segments`) | `messageType` | OneBot segment types map onto the same stable names (`record→voice`, `reply→quote`, `json/xml→card`, …). |
| — | `isSend` | Only present when the import ran with `--own-id`; absent means unknown, not false. |

Consumers wired today (both opt-in, defaults unchanged): `chat-notes --source qq|all` produces
QQ knowledge cards (names prefixed `QQ-`, same card shape and same downstream wiki consumer as
WeChat conversations), and `search-index --include-imports` adds QQ sessions to the semantic
index (record ids carry a `chat:qq:` segment, so a record's origin is always readable from the
id; the phrase index derives from the semantic index and follows). Querying QQ sessions through
`sessions` / `messages` is deliberately not part of this round (D-129).
