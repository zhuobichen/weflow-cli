# Agent Maintenance Guide

Read this file and [docs/PROJECT_STATE.md](docs/PROJECT_STATE.md) before changing the project. Read [docs/DECISIONS.md](docs/DECISIONS.md) before revisiting an established design choice.

## Working Rules

- Treat local WeChat databases, exports, wxid values, API keys, tokens, paths, logs, screenshots, and assistant memory as sensitive. Never put them in source code, documentation, fixtures, issues, commits, or public command output.
- Keep work scoped and preserve existing user changes. Do not reset, discard, or overwrite unrelated files.
- Use placeholders in examples: `联系人A`, `示例群`, `YOUR_API_KEY`, and `YYYY-MM-DD`.
- Do not present local processing as a legal, account-safety, or platform-compatibility guarantee. Follow [SECURITY.md](SECURITY.md).
- Do not expand process-memory, key-extraction, or platform-automation details in public documentation without a security review.
- For architecture-diagram visual assets, prefer a **maintainable code-generated source** (the owner currently uses the design-workbench styles, e.g. Archify / Cocoon, rendered from a script) so the diagram stays editable and reproducible; GPT-image-2 is acceptable for purely visual assets. Either way, check text, dimensions, and repository references after generation.
- **`npm publish` needs no confirmation step.** A `409 ... previously staged version`
  response is not a failure and does not mean the user must approve anything: the release
  lands on its own a few minutes later. Wait, then check `registry.npmjs.org/weflow-cli/<version>`
  and `dist-tags`. Do not ask the user for an OTP or to click an email. See docs/NPM-PUBLISH.md.
- **Push only after the user says so, and squash first.** Local commits may be numerous while a change is in progress; before pushing, fold them into one or a few meaningful commits. Do not rewrite already-published history unless the user explicitly asks - and then tag a backup (`backup-before-rebase`) and use `--force-with-lease`, never `--force`.
- **Present deliverable files by default.** When a task produces a final artifact the user will open or inspect (an image, Office document, report, etc.), call `present` on it once it is final - do not just mention the path in prose. Source files edited in place are not deliverables.

## Project Map

- `bin/weflow-cli.ts`: CLI entry point, mounts command domains and the interactive menu. Domain commands live in `bin/commands/<域>.ts` (each exports `registerXxxCommands`); shared validation / Python-call helpers in `bin/cliHelpers.ts` and `bin/cliShared.ts`.
- `src/core/`: database, key, native-library, and WeChat-client integrations.
- `src/services/`: configuration, chat access, exports, assistant, privacy, whitelist, and message workflows. The assistant/MCP tool surface is split: `assistantToolDefs.ts` (declaration table), `assistantTools.ts` (`executeTool` + availability), `assistantTool{Text,Wiki,Skills,Args,Boundary}.ts` (grouped implementations; `Boundary` = coverage/boundary notes + daily source gaps).
- `scripts/`: Python workflows for NT databases, daily reading, HTML generation, knowledge processing, and reports.
- `mcp-server/`: stdio MCP server.
- `test/`: Node built-in regression tests for pure utilities and privacy boundaries.

**维护前先查依赖影响面（给 Agent）**：本项目自带模块依赖图谱 `weflow-cli project-graph`（只读源码扫 import）。
改一个模块前，先跑 `project-graph --impact <模块>` 看哪些模块直接/间接依赖它（波及面），
`--deps <模块>` 看它依赖谁、被谁依赖，`--summary` 看全局结构（核心枢纽与 god-file）。
枢纽（如 `scripts/_utils.py`、`src/services/configService.ts`）改动波及大，god-file（如 `bin/weflow-cli.ts`、
`src/core/wcdbCore.ts`）拆分需谨慎。`--json` 给完整图数据。交互 HTML（`--open`）是给人看的副产品，
**Agent 维护用 `--impact`/`--deps`/`--summary` 的机器可读输出**。详见 docs/EXTENDING.md。
- Evidence packages and legal notes stay local; never commit real evidence or personal data.

## Verification

During iteration use `npm run test:plan` to inspect scope and `npm run test:changed` for local edits. Use `npm run test:focus -- reader mail` or another documented group for an intentional subset on a busy worktree. Include committed changes with `-- --base <ref>`. Never report a clean tree, a subset or skipped cases as a full pass. Build TypeScript before handoff. Run `npm run test:full` once on the final code for cross-cutting changes or before merging or releasing, not after each edit. An unchanged final revision already verified in full need not be tested twice locally. CI remains independent. See [docs/TESTING.md](docs/TESTING.md). Before handoff, run `git diff --check` and inspect the staged diff for sensitive information.

Two rules for *claims*, learned from mistakes that shipped:

- **A negative claim needs a positive control, and the control belongs in the script.** Before writing down "0 hits", "no overlap", "never happens", run the same query against something known to match - and put that control *inside* the script so an empty control reports the comparison as void instead of reporting zero. The trap that has cost this project time three times: a `bytes` value read from one database compared against a `str` from another, where the intersection is empty by construction and "no overlap" looks like a finding.
- **An "A equals B" claim is only as strong as its off-diagonals.** Report both, not just the agreeing cell: `bit3 == (username in biz_info)` is worth writing down because the two *disagreeing* cells are zero, whereas a one-directional correlation says much less. And when reporting how many *kinds* of something there are, say what was counted (lengths, values, or rows) - they differ. **Put the degenerate-match screens inside the check function, not in the caller**: "A is constant", "B is constant", "A is nearly unique" and "both are zero" all make a relation look true, and the fifth time this bit us the screen existed - but lived in the previous script, so the next one forgot it.
- **Searching a short value in a large corpus needs a word-boundary requirement.** A five-to-nineteen-letter English word is *guaranteed* to appear somewhere inside a 192 MB binary or a chat log; measured here, 42 of 51 blob labels "matched" the client binary only as substrings of longer identifiers, and the two that stood alone were the honest ones. So when the claim is "this value comes from the client", require it to stand alone (no alphanumeric/underscore on either side), and say which corpus you searched - a negative in the obfuscated string pool says nothing about the plaintext string area.
- **When you discover an app/platform "rule" from local evidence, check the web before writing it down as fact.** WeChat especially has an active research community: a 2026-11 finding that "Linux re-login does not sync history" was confirmed by external projects (WeChat Vault README) and community threads, which also supplied workarounds (shared data dir, phone import, copy data dir). A one-machine observation can be a client version quirk, a config choice, or a genuine platform limitation - the web tells you which, and often gives the standard fix. Cite the sources in the doc when you add the limitation.

## Documentation Protocol

- Update `docs/PROJECT_STATE.md` when a feature, supported platform, known limitation, active issue, or verification status changes.
- Add an entry to `docs/DECISIONS.md` when a decision affects security, data flow, compatibility, public API, or future implementation direction.
- Update `CHANGELOG.md` only for user-visible release notes; do not use it as an engineering diary.
- Every CHANGELOG version section records the WeChat version it was verified against (single source: `WECHAT_VERIFIED` in `src/services/wechatCompat.ts`; see D-130). Changing that constant requires a real-data verification, not just a running process.
- Keep architecture and operations documentation aligned when a behavior changes their stated contracts.
- **Keep `README.md` and `README.en.md` in sync.** When a change affects user-facing content in the Chinese README (features, privacy defaults, tool/agent description, architecture), update the corresponding English section in the same change - do not leave the English version stale for a later pass. Check the section headings on both sides before declaring done.
- **Record a directory-structure version for every large layout change.** `docs/PROJECT_LAYOUT.md` holds one snapshot per `layout-vN`. Before moving/renaming top-level dirs, changing the module split, or cleaning up the root, append the **old** structure as a dated snapshot, bump `layout-vN`, and put the version in the commit message. Adding/editing ordinary files inside an existing dir is not a layout change and does not bump the version. Keep all old snapshots - they are the rollback map and the answer to "why is this file here".
- **Bump the Agent version for every Agent behavior change.** Agent has its own version (`src/services/agentVersion.ts`, single source; query it with `weflow-cli capabilities --json` → `agentVersion`), decoupled from the npm package version because Agent iterates far faster than releases. Any change to prompts / guards / tools / memory / retrieval / config defaults bumps it: minor for new capability or behavior-semantics change, patch for fixes/wording/tuning. In the same change, add a row to the version table in `docs/AGENT_ITERATIONS.md` and put `agent-vX.Y.Z` in the commit message. This is what makes a user's "which Agent version is this?" answerable.
- When a change **fixes** something a document lists as a known/unfixed limitation (a "已知未修" table, a "limitations" or "does not exist yet" section), update that list in the same change. Nothing fails if you skip it - which is exactly why it happens: the code side grows a test (`test/config_keys_declared_test.py` is one), and the prose next to it drifts. A stale row there costs a reader a workaround they no longer need.
