# Platform × WeChat Version × Verified Capabilities

This page is a **summary of what was actually exercised** with this package, not a compatibility or
account-safety guarantee. The single source of the verified WeChat baseline is
`src/services/wechatCompat.ts::WECHAT_VERIFIED`; every CHANGELOG version section records the same
value in its `验证过的微信` line. If those disagree, the code and CHANGELOG win over this table.

## Verified baseline

| WeChat version | Verified | Platform | What was exercised | Evidence |
| --- | --- | --- | --- | --- |
| **4.2.1.11** | 2026-12-03 | Windows | Key scan 26/26 databases; read-only open; real `sessions` / `messages` reads | `WECHAT_VERIFIED.verifiedHow`; CHANGELOG 1.27.3 |
| 4.2.1 | 2026-12-05 | macOS | `dbkey --scan-macos` 20/21 databases; real reads | `docs/PROJECT_STATE.md` macOS section; CHANGELOG |
| 4.1.13.29 | 2026-12 | Linux | Real login + 20/20 databases pass first-page HMAC; `sessions` / `messages` real reads | CHANGELOG verified lines |
| 4.1.13.26 | 2026-12 | Linux | Sessions/messages/daily real run | CHANGELOG verified lines |
| 4.1.15.56 | 2026-10-26 / 2026-12-02 | Windows | Earlier baseline (keys reused on upgrade to 4.2.1.11); key capture + DB reads, export, daily, favorites, Moments, MCP exercised for real | `WECHAT_VERIFIED.verifiedHow`; CHANGELOG / README "Tested" notes |

## Capability matrix

Legend: **✓** = documented as verified on real data for that platform in the sources above;
**~** = supported by the code/docs but not called out as real-data verified in those sources;
**—** = not applicable on that platform.

| Capability | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Read message/contact databases | ✓ | ✓ | ✓ |
| Read favorite/Moments databases | ✓ | ~ | ~ |
| Key setup entry points | ✓ (see `docs/NT_DATABASES.md` / `docs/MACOS.md` / `docs/LINUX.md`) | ✓ | ✓ |
| Chat export (`json`/`txt`/`html`/`md`/`excel`/`csv`/`jsonl`) | ✓ | ~ | ~ |
| Official-account daily report / daily server | ✓ | ~ | ✓ (4.1.13.26 run) |
| Favorites / Moments | ✓ | ~ | ~ |
| MCP server (stdio + `--http`) | ✓ | ~ | ~ |
| Local HTTP API + SSE (`weflow-cli serve`) | ~ | ~ | ~ |
| Local daemon + read_image media-index cache | ~ | ~ | ~ |
| Key-provider layer (`keyProviders`: optional user-configured local commands; default off) | ~ | ~ | ~ |

Rows marked **~** mean the feature is implemented and covered by synthetic tests, but this page has
no recorded real-data verification on that platform/version. Do not upgrade a **~** into a ✓ without
recording the version/date in `WECHAT_VERIFIED` (or CHANGELOG/PROJECT_STATE) per the repository rules.

## Risk matrix

This is the same boundary recorded in `SECURITY.md`; it is a summary, not legal advice.

| Area | Risk / sensitivity | What the package does | Where to look |
| --- | --- | --- | --- |
| Key acquisition / providers | High: touches local account credentials | Built-in paths stay local; `keyProviders` is **off by default** and only runs user-configured local commands on explicit request/fallback; keys are validated, encrypted into config, never echoed in errors/logs; provider `args` are plaintext config, so do not put secrets in them | `docs/NT_DATABASES.md`; `SECURITY.md` |
| Process / key instrumentation details | High: not for public expansion | Not documented in detail; `check --report` stays redacted (no paths/wxid/keys) | `SECURITY.md`; `docs/FAQ.md` |
| Plaintext local caches | Medium: local plaintext (search index, media/report caches; optional DB cache) | Kept under the user profile (`~/.weflow-cli/` / output dirs) with best-effort permissions; do not sync/share them; optional `WEFLOW_CACHE_ENABLED=1` cache is opt-in plaintext | `README.md`; `SECURITY.md`; `docs/COMMANDS.md` |
| Cloud AI / network MCP tools | Medium-high: selected content can leave the machine | Off unless configured; tools that send user text require `confirm: true` (including `search_knowledge`'s conditional DashScope semantic fallback over MCP); previews state what would be sent; `search_knowledge` may call DashScope embeddings when configured (annotated open-world) | `docs/MCP.md`; `docs/AGENT.md`; `SECURITY.md` |
| Local HTTP API / MCP HTTP / daemon | Medium: local listeners and a background process | Loopback only, token required (≥24 chars), Host/Origin allow-list, read-only GET; SSE accepts `?token=` (documented); daemon executes only allow-listed read-only scripts and stores no plaintext DB | `docs/HTTP_API.md`; `docs/MCP.md`; `docs/PROJECT_STATE.md` |
| Write / send actions (export, cleanup, assistant send, listen) | Medium: files and potentially messages | Export/cleanup are local and explicit; cleanup is preview-first with reversible quarantine; assistant send/listen require whitelist + confirmation; none are exposed by the default MCP read surface | `docs/MCP.md`; `docs/COMMANDS.md`; `SECURITY.md` |
| Platform / WeChat version changes | Medium: schema/key quirks across versions | `check --json` reports `wechatClient.compatibility.verdict` and per-DB coverage; this page only claims what was exercised | this page; `CHANGELOG.md` |

## Checking your own machine

- `weflow-cli check --json` → `wechatClient.compatibility.verdict` (this client vs this package's
  verified version) and `coverage` (per-database `ready` / `missing_key` / `stale_key` /
  `incomplete_header` / `no_databases`).
- `weflow-cli capabilities --json` → package capabilities, `agentVersion`, `WECHAT_VERIFIED`, and
  exit-code/contract declarations.
- Platform notes: `docs/MACOS.md`, `docs/LINUX.md`, `docs/SETUP.md`; key/provider mechanics:
  `docs/NT_DATABASES.md`.

## Known limits

- Newer WeChat versions may change database schemas or obfuscation; "newer than verified" is a
  warning in `check --json`, not a promise of failure or success.
- Some workflows (daily report, Moments, favorites, MCP) are platform-independent in code but have
  not each been re-verified on every platform/version combination listed above.
- No legal, account-safety, or platform-compatibility guarantee is implied; follow `SECURITY.md`.
