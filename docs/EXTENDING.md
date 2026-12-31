# Extending weflow-cli

**Status: this is a checklist, not a plugin system.** There is no plugin loader, no third-party import surface,
and no `exports` field in `package.json` (`bin` is the only entry point). So "extending" this project today means
one of two things, and they are not equivalent:

1. **In-repo** - add the capability to this source tree (fork + PR). Every recipe below is about this path, and each
   one lists the places you must touch **and the test that will catch you if you miss one**.
2. **Out-of-process** - call the project from a program you keep elsewhere, through **MCP** (`mcp-server/`, **47 tools served**: 35 derived from the assistant's 43-tool table minus the 8 in `MCP_EXCLUDED`, plus twelve hand-written `wechat.*` ones - the table in `docs/MCP.md` is the list, and `test/tool-registry.test.ts` fails if it drifts)
   or the CLI's `--json` surface. This is the only boundary that exists for code that does not live in this repository.

> **Counts below are dated snapshots.** Numbers marked "as of 2026-10-xx" are measurements taken then, not current
> claims. For the **current** tool / command / script / test counts, see `ARCHITECTURE.md` — those are pinned by
> `test/architecture-counts.test.ts` and `test/readme-counts.test.ts`, so they cannot drift silently.

## Why there is no plugin loader

A plugin that runs inside this process would get, by construction, the same reach as the code it joins: the decrypted
database path, the config (including every API key), the filesystem, and the message channel. The project's standing
constraint is that **sending, assistant, MCP and cloud AI all keep an explicit permission boundary** - so the boundary
that must be crossed to extend this thing is a process boundary, not a function call. MCP is that boundary: it is
enumerable (`capabilities --json` lists what is exposed), scoped (per-tool confirmation for anything that leaves the
machine), and can be turned off without touching this repository.

A plugin/adapter mechanism is on the roadmap on purpose, with its constraint written down: third-party extensions must
not read configuration, databases or arbitrary files directly, and must be disableable individually
(`docs/ROADMAP.md`, "插件/适配器机制"). It is not implemented.

**What does exist (2026-10-29, D-137/D-138): out-of-process plugins of two kinds.** A third party can add *tools*
without touching this repository, because the tool is not loaded into this process — it lives in its own MCP server
that weflow-cli spawns and re-exports as `plugin.<id>.<tool>`. A third party can also add a *knowledge source*: a
command that receives a job on stdin, writes cards into one directory the host creates, and exits; `plugin run`
validates those cards with the real consumer (`scripts/plugin_card_lint.py` calls `compile_wiki`'s own parsers) so
the "card without a wikilink is skipped silently" trap is reported instead of discovered later. All of this
satisfies the roadmap's three criteria by construction rather than by declaration: no config/database/arbitrary-file
access (the only channels are stdio MCP and one output directory), a rebuilt environment whitelist instead of
`process.env`, and `plugin disable <id>` for one entry. See [PLUGIN.md](PLUGIN.md) for the contract and
`examples/plugins/` for two runnable skeletons. **This does not reopen D-048**: there is still no in-process
loader, no `exports` field, and no way for a plugin to gain a capability the host does not hand it over.

## Recipe A - a new assistant tool

The most common extension. The tool surface is split by responsibility (2026-12 refactor): the **declaration table
`TOOL_DEFS` lives in `src/services/assistantToolDefs.ts`**; `executeTool` and availability logic are in
`src/services/assistantTools.ts`; grouped implementations sit in `assistantToolText.ts` / `assistantToolWiki.ts` /
`assistantToolSkills.ts` / `assistantToolBoundary.ts` (coverage/boundary notes + daily source gaps) (and argument helpers in `assistantToolArgs.ts`). `test/tool-registry.test.ts` pins names,
not file layout, so the split does not relax it — but add the declaration and the case in the right file below.

| Step | Where | If you skip it |
| --- | --- | --- |
| 1. Declare it | `TOOL_DEFS` in `assistantToolDefs.ts` | The model never sees it - dead code. A test fails. |
| 2. Implement it | `executeTool` in `assistantTools.ts`, one `case '<name>':` (or route to a grouped handler) | The model sees it, calls it, and gets `(未知工具: <name>)`. A test fails. |
| 3. Config prerequisite (only if it cannot run without a key) | `TOOL_REQUIREMENTS` - one entry, `{ key, why }` | The tool is offered on machines where it cannot work. That is the failure this project already measured once: a model tried both search tools, both errored, and the answer said "both search tools are broken". |
| 4. Cloud egress (only if user data leaves the machine) | In the handler: `if (ctx.requiresConfirm && args.confirm !== true) return confirmPreview(...)`; then claim it in `bin/weflow-cli.ts` under `safety.mcpSurface.callsCloudModels` **and** `requiresConfirm` | An external MCP caller sends the user's data with no preview. Tests fail - the assertion counts `ctx.requiresConfirm` occurrences in the source, so it cannot drift from the field. |
| 5. Keep it off MCP (only if it cannot do its job over that transport) | `MCP_EXCLUDED` - one entry whose **value is the reason** | It is advertised on a transport where it silently cannot work (`look_at_image` is the worked example). |
| 6. Coverage note | The header of `test/assistant-tools-branches.test.ts` states how many tools are executed; update it | The coverage claim becomes false while still reading as true. |

Notes that are easy to get wrong:

- **The description is the interface.** The model decides whether to call the tool from the description alone - keep it
  a sentence about *when* to use it, not a restatement of the name.
- **`parameters` must be a JSON-schema `object`.** An empty `properties` is fine for a no-argument tool.
- **Failures are `(...)`**, successes are not. `producedContent()` in the same file reads that convention, and the
  trace uses it. A success message that starts with a bracket has to be added to `PAREN_SUCCESS_PREFIXES` or it will be
  reported as "no content".
- **MCP needs no change.** The MCP surface is *derived* from `TOOL_DEFS` (`MCP_TOOL_DEFS`) - adding a tool adds it to
  both paths at once. That is deliberate, and it is also why the surface is not read-only: see `docs/MCP.md`.

## Recipe B - a new config key

A key must appear in **five** places, and each one fails differently:

| Where | Failure if missing |
| --- | --- |
| `src/services/configService.ts` - the `CliConfig` interface | Type errors elsewhere; the compiler catches this one. |
| same file - the default literal | - |
| same file - the `load()` mapping | The value silently disappears on the next start. The user sees "I set that already". |
| same file - the `clear()` reset | `config reset` **loses** the old value and `getAll()` then reports it as never set. |
| `bin/weflow-cli.ts` - `configurableKeys` | `config set` refuses the key outright. This one happened: `dashscopeApiKey`. |

`test/config-keys.test.ts` reads all five and fails if a key is missing from any of them. It is a static text
assertion, so changing the *format* of those literals turns it red - which is the intent, not a nuisance.

Keys that hold secrets belong in `ENCRYPTED_KEYS` in the same file (they are stored encrypted at rest; reading the raw
file shows ciphertext, not the value).

## Recipe C - a new CLI command

Commands are split by domain (2026-12 refactor): most live in `bin/commands/<域>.ts`, each exporting
`registerXxxCommands(program)`; `bin/weflow-cli.ts` mounts them and keeps the interactive menu. Shared parameter
validation and the Python-call entry are in `bin/cliHelpers.ts` / `bin/cliShared.ts`. So a new command goes in the
matching domain file (or a new one, registered from the main file), **not** scattered into the main file. If it should
appear in the interactive menu, also add it to `showInteractiveMenu()` plus the `switch (action)` that maps a menu
choice back to the command.

`test/cli-menu.test.ts` keeps those in sync: menu entries and `switch` cases must match **in both directions**, and
every `runCmd('x')` / `runSubCmd('p','c')` the menu calls must name a command that actually exists (that test asks the
CLI's own `--help`, because the source cannot tell top-level commands from subcommands - 114 `.command('...')` call sites
as of 2026-10-07, against however many real commands `--help` reports). This matters because both failure modes are silent: a menu entry with no `case` does nothing
when picked, and `runCmd` is written as `if (cmd) await ...`, so a renamed command makes the entry do nothing too.

Two conventions that hold across the command surface: every command that a script or an AI might drive has a `--json`
mode, and anything destructive is two-phase (`--dry-run` preview, then `--yes`).

## Recipe D - a new hand-written MCP tool

Four places: the `ListTools` table in `mcp-server/index.ts`, a `case` in its `CallTool` switch, the table in
`docs/MCP.md`, and an entry in `mcp-server/toolAnnotations.ts` (read-only / open-world / local-write hints;
`test/mcp-protocol.test.ts` fails when a served tool has none). `test/tool-registry.test.ts` compares the doc table
against the actually-served set (hand-written + derived) and fails on a missing row, an extra row, or a duplicate -
all three have happened or nearly happened. Resources / prompts live in `mcp-server/resources.ts` and
`mcp-server/prompts.ts`; the server's initialize instructions are in `mcp-server/instructions.ts`.

Prefer a **derived** tool (Recipe A) unless it needs something the assistant layer cannot provide. The hand-written
list exists for tools with no assistant counterpart (article fetching, the versioned `weflow-message/v1` export).

## Recipe E - a new Python workflow

Scripts live in `scripts/` and are invoked through `src/services/pythonBridge.ts` (`runPythonJson` when the script
prints JSON). Three rules that this project has been bitten by:

> **领域子包与转发壳（WP4 / D-285）**：新脚本默认放 `scripts/` 顶层；若某个工作流长成重型脚本并迁入 `scripts/{db,export,daily,wiki,search,eval}/<name>.py`，**原路径必须留薄转发壳**（照抄任一现有壳：`runpy.run_path(impl, run_name='__main__')` 负责直接执行、`sys.modules[__name__] = _mod` 负责 `import` 返回实现模块，首行注释 `# weflow-shim: <rel>`），CLI/文档/外部脚本继续引用原路径；实现里的 `__file__` 相对路径要按新层级修正。所有扫 `scripts/` 源码的守卫已递归，新增/迁移壳由 `test/script_shims_test.py` 钉住集合；`scripts/project_graph.py` 会让同名实现接管壳的节点。

- **Encoding: the bridge handles it, your hand-run does not.** Every script spawned through the bridge gets
  `PYTHONIOENCODING=utf-8` (`src/utils/pythonProcessEnv.ts`), so stdout is UTF-8 there and `json.dumps(...,
  ensure_ascii=False)` - what the scripts use - round-trips correctly. Running the same script by hand on this machine
  gives a **GBK** stdout: Chinese comes out as GBK bytes (mojibake if you were expecting UTF-8) and a character
  outside GBK (`✓`, an emoji) raises `UnicodeEncodeError` and kills the run. 34 of the 55 scripts call
  `sys.stdout.reconfigure(encoding='utf-8', errors='replace')` in `main()` so both paths behave the same; if you add a
  script you intend to run by hand, do the same - and note this is no longer advice: `test/script_stdout_encoding_test.py`
  fails any script that prints a character GBK cannot encode without calling it (40 of the 60 scripts call it as of
  2026-10-07; the rest print nothing that GBK cannot encode). A probe that forgets to set that env var will show you a decoding bug
  that does not exist in the real path. **The same variable also hides a real one**: because this environment (and the
  bridge) export `PYTHONIOENCODING=utf-8`, a by-hand `python scripts/x.py > out.txt` never crashes *here* - but a
  user's own shell has stdout at the locale encoding (measured with `python -E`: `gbk`, locale cp936), where the first
  character GBK cannot encode (`✓`, `⚠️`, `⇒`) raises `UnicodeEncodeError` and kills the run. So a
  "spawn it and see if it crashes" test is a false negative on this machine; `test/script_stdout_encoding_test.py`
  inspects the sources statically instead, and requires `sys.stdout.reconfigure(encoding='utf-8', errors='replace')`
  in any script whose stdout literals contain a character GBK cannot encode. The same test covers the other half -
  **text-mode file I/O** - and requires `encoding='utf-8'` on every builtin `open()` (and `write_text`/`read_text`):
  without it a Chinese Windows box reads and writes those files as GBK while everything downstream decodes UTF-8.
  (`Image.open()`, `tarfile.open()` and friends are exempt by construction - they are binary decoders, which is why
  the check matches the *builtin* `open` only.)
- **Fail loudly.** Exit non-zero, or return a JSON object whose `success` is false with an `error` string. "No JSON on
  stdout" must never be read as "no results" - that conflation is why `get_todos` distinguishes "no pending todos" from
  "extraction has never been run".
- **State goes in over stdin, not argv.** Command lines are visible in the process list; the drafting tool passes the
  conversation over stdin for exactly that reason, and `semantic_search.py` takes the query through the environment.
- **A generator whose output must open without a server has to carry its own libraries.** `scripts/graph_3d.py`
  inlines three.js and six d3 modules into the page, because a `file://` page cannot `fetch` its data (CORS) and a CDN
  reference would make a local-first feature need the network. Those files live in `resources/js/graph3d/` (shipped
  via the `resources/` entry in package.json's `files`), the Node layout helper that loads **the same** UMDs sits
  beside them, and `NOTICE.txt` there records versions and licences. Rename or upgrade one and you must change the
  list in **two** places - `graph_3d.py`'s `LIB_D3` and `layout.mjs`'s `LIBS` - which is why
  `test/graph-3d-cli.test.ts` asserts the two agree and that the emitted page contains no external reference at all.
  That script is also the one to copy if your generator's cache is big: `--cache` exists so tests can point it at a
  temporary directory instead of overwriting the real one (the first version of the test did exactly that, on top of a
  background run).

Tests for Python live in `test/*_test.py` and run on the same filesystem as everything else (`npm test` covers
TypeScript; `python -m unittest discover -s test -p '*_test.py'` covers these).

## Recipe F - a new knowledge source

The knowledge base is fed by "material that carries `[[wikilinks]]`": `compile_wiki` scans a source directory
(`--source`, already a flag - no code change needed to add a source), aggregates every wikilink into concepts, and
writes concept pages into the Vault. There are four producers today, all writing the same card shape into
`output/*-notes/`: `article_notes.py` (concepts extracted from the Vault's article notes - it exists because
those notes, measured over the whole corpus, carry **no** concept links), `chat_notes.py` (conversation cards),
`fav_notes.py` (WeChat favourites, whose article bodies come from the daily line's cached fetcher rather than a
second downloader) and `user_notes.py` (the user's own hand-written notes, read-only, whose summaries are marked
as the model's reading). Adding a fifth means writing one producer that satisfies the table below; the
aggregator, the lint and the assistant-facing search do not change - the lint finds card directories with an
`output/*-notes` glob for exactly that reason.

To add another, the producer must satisfy the consumer's contract exactly:

| The consumer (`scan_articles`) needs | Notes |
| --- | --- |
| `*.md` under the source dir, with frontmatter | `title`, `source`, `topic`, `tags` are read; `README.md` is skipped |
| A `## AI 摘要` (or `## 深度解析`) section | the paragraph after it becomes the note's summary |
| `[[name]] — description` lines | anywhere in the body; the description is what gets fed to page generation, so keep it clean (no trailing labels) |

**Two rules that are not obvious from that table.** Links should be rendered by your code, not written by a model -
the consumer collects *every* wikilink in a body and cannot tell who wrote it, so a stray one invents a concept
(this is why `chat_notes.plain()` strips `[[...]]` from model-authored free text). And a wikilink whose description
is polluted - a trailing `（话题）`, a stray marker - silently degrades every concept page it feeds, because that
description is the material for the page.

**A new source also has to pick a line.** Since 2026-09-27 the concept pages live in two directories -
`Wiki/Concepts` for the article line, `Chat/Concepts` for the conversation line - so a source that writes into a
directory nobody reads is invisible, and `compile_wiki` writes whichever line you point `--output` at (one line per
run, by design). If your source belongs to an existing line, you are done; if it deserves its own, it goes into
`_utils.KNOWLEDGE_LINES` (**as of 2026-10-10 each entry is a line id plus its own root plus the concepts directory
inside it**, so a new line is a new tuple, not a new path string) and into every other declaration that
`test/concept-dirs-agreement.test.ts` pins (that test counts the sites itself rather than trusting a number written
here) - that test fails until every reader of concept pages knows about the new directory, which is the point.

Two things come for free and one does not. For free: graph node ids become line-qualified (`concept_key`), link
disambiguation follows automatically (`_utils.LinkNamer` reads the other lines' names and only qualifies names that
more than one line has), and `wiki lint` starts reporting the new line's overlap with the others under
`crossLineSameName`. Not for free: a
**display name** - add it to `_utils.LINE_LABELS` and to `assistantTools.VAULT_LINE_LABELS`, which the same test
pins against each other. Without them the line shows up in reports as a raw directory name, which is not a crash
and therefore easy to miss.

The guard to copy: `test/chat_notes_test.py` writes a card and then runs the **real consumer**
(`compile_wiki.scan_articles`) over it, asserting the links and descriptions come back. That is the shape of every
producer/consumer pair in this project - do not assert on the markdown text, assert that the other side reads it.

## Recipe G: a new panel face or frame asset

The floating ball's artwork lives in `resources/panel/` and is served from there at runtime (the daemon's static
whitelist, not `dist/`). Adding one is four wiring points plus a contract, and **three of the four fail silently**:

1. `resources/panel/<file>.png` - 256x256, 8-bit RGBA, non-interlaced. The repo's only PNG decoder lives in
   `test/panel-tray-pixels.test.ts` and rejects anything else; a frame returned as RGB means the generation is bad, not
   that a background needs removing.
2. `PANEL_FILES` in `test/panel-packaging.test.ts` - the directory is reconciled against that hand-written list, so a new
   file fails the suite until it is registered.
3. `STATIC_FILES` in `src/panel/server.ts` - this is not packaging: the page fetches through this whitelist, and a missing
   name 404s at runtime. The symptom is the ball flashing empty for one frame, with `PANEL_ASSET_MISSING` visible only in
   the HTTP response body, where the page cannot show it.
4. `panel.css` - a `body.<class> #ball .face { background-image: url('/panel/<file>.png') }` rule, plus the prefetch list
   in `renderer.js` if the face can appear on press. A face fetched on demand costs about 15 ms - one 60 Hz frame - so the
   first press after opening would show an empty ball.

**If the asset is a frame of an animation, the contract applies:** everything inside the inscribed circle (0 solid pixels
past r=128, farthest solid distance under 0.98 x 128 measured **from the canvas centre** with solid = alpha >= 128), the
apex anchored to the resting frame, and the scale taken from **the character's own bounding box** rather than the canvas,
which also carries the speech bubble and any markings. `scripts/panel_frames.py --check` enforces it, `--normalize` applies
it, and `--check-raw` compares a raw generation's silhouette against the resting frame before you accept it. Frames that form an ordered animation go in `SCALES` (the contract also asserts the shrink is monotonic); a family of poses that share one size goes in `TICKLE` - `all_frames()` is what the generator, the normalizer and the gates iterate. Re-run all
three after any regeneration: a frame that is no longer the same character passes every other assertion in the suite, which
is exactly what happened with the first attempt.

## Maintaining an existing module: check impact first

Before changing a module, query the project's own dependency graph (`weflow-cli project-graph`,
read-only source scan of imports — it does not run project code or touch the network):

- `project-graph --impact <module>` — the **transitive dependents**: every module that directly or
  indirectly imports it, grouped by directory. This is the blast radius of your change. A module
  with a large impact count (a hub) needs more care and a wider test run.
- `project-graph --deps <module>` — its direct `dependsOn` / `dependedBy`.
- `project-graph --summary` — a one-paragraph overview: module/edge counts, groups, the top hubs
  (most depended-on) and god-files (largest by line count).
- `project-graph --json` — the full graph (nodes/edges/stats) for programmatic use.

`<module>` matches by full path, file name, or substring; an ambiguous match returns
`MODULE_AMBIGUOUS` with the candidate list rather than guessing. The interactive HTML
(`project-graph --open`) is a human-facing by-product — **for maintenance, agents should use the
machine-readable `--impact` / `--deps` / `--summary` output.** Hubs like `scripts/_utils.py` and
`src/services/configService.ts` have wide blast radii; god-files like `bin/weflow-cli.ts` and
`src/core/wcdbCore.ts` are the ones to split carefully (the "only shrinks" guards pin their size).

## What will catch you

| Invariant | Test |
| --- | --- |
| Declaration table and `executeTool` cases match, **both directions**, names unique, every declaration usable | `test/tool-registry.test.ts` |
| Availability rules and the MCP exclusion table name real tools | `test/tool-registry.test.ts` |
| `docs/MCP.md`'s table equals the served MCP surface, no duplicates | `test/tool-registry.test.ts` |
| Every inbound-egress tool carries the `confirm` gate, and `capabilities --json` agrees | `test/assistant-tools.test.ts` |
| A config key exists in all five places | `test/config-keys.test.ts` |
| The MCP subset contains no write/send/publish tool | `test/assistant-tools.test.ts` |
| Panel IPC surface is exactly the declared method list | `test/panel-packaging.test.ts` |
| A panel asset is registered, whitelisted, served, and still the same character | `test/panel-packaging.test.ts`, `test/panel-lift-frames.test.ts` |
| Interactive-menu entries match `switch` cases, and the commands they call exist | `test/cli-menu.test.ts` |
| Every flag declared on a Python-backed command is **actually forwarded** to the script (the declaration is TS, the parsing is Python, the step between is hand-written - a dropped flag silently runs the command in its default mode) | `test/contact-schema-cli.test.ts` |
| The row above, **upside down**: a flag forwarded in the argument list but never declared. Then the machine form is the only output, asking for it by name is `unknown option`, and the script's human mode is unreachable - nothing is dropped, so nothing looks wrong (found on `vault search` on 2026-10-11) | `test/vault-search-cli.test.ts` |
| ...and that check is **per command, not repo-wide, on purpose.** A hand sweep of all 26 python-backed commands on 2026-10-11 found no further instances; the five it flagged are by design, and generalizations of the check hit all five: conversation identifiers travel through the environment rather than argv, `--engine` / `--interest` / `--date` are values **the CLI computes** (not flags a user types), `--pick` / `--rate-max` / `--rate-window` are enforced in TS (`outboundSend`), and `chat`'s `--interactive` is derived from "no question was given". So a blanket rule would need an allowlist entry for each, and an allowlist that long stops being read. When adding a python-backed command, copy the two-direction check from `test/vault-search-cli.test.ts` | (see the two rows above) |
| Every **leaf** command (one with an `.action`) declares `--json` - the convention two rows up, finally enforced. Measured 2026-10-11: 113 leaves, 111 declared, 2 allowlisted in the test **with their reason** (their action is a convenience table; the machine path is the `list` subcommand). The allowlist is itself checked for staleness, so a fixed exception cannot rot | `test/json-surface.test.ts` |
| ...and when a `--json` command rejects an argument, the error is JSON too, not colored prose on stdout. Use `requireCliChoice` / `parseCliInteger` / `requireCliDate` rather than writing the branch by hand - the four hand-written copies of the `--line` check are why three of them had lost the `--json` half. The **argument-validation family is audited and guarded**: 80 sites in three spellings (helpers, `includes`/`Set.has`, regex `.test`), 0 defects (2026-10-11), and every helper call in a `--json` command must pass `opts.json` (its default is `json = false`, so forgetting is silent). Define that family by *behaviour*, not by one spelling: the first pass counted 74 and missed a `Set.has` check and five regex fields. **The ~100 runtime error sites are NOT audited** ("not configured", "no WeChat process", permission denied) - whether each is reachable under `--json` depends on that command's interactive gate, so each needs reading. The one family found and fixed this way (2026-10-12) was `weread`'s nine `!res.ok` one-liners. Two blind spots of the filter that nearly hid them, both worth remembering: it treated a line as handled when an **unrelated** `opts.json` sat within five lines (a `parseCliInteger` call), and it missed sites whose variable is `!infoRes.ok` because the pattern named `res`. A window around a line cannot tell "mentions `opts.json`" from "is governed by `opts.json`" | `test/json-error-surface.test.ts` |
| A knowledge source's output is readable by the wiki aggregator, links and descriptions intact | `test/chat_notes_test.py`, `test/compile_wiki_test.py` |
| Every declaration of the concept directories agrees, and nothing that imports the constant stops iterating it | `test/concept-dirs-agreement.test.ts` |

## Red lines

These hold for any extension, and the full statements live in `AGENTS.md` and `CLAUDE.md`:

- Local data is the user's. Never put database paths, keys, tokens, account identifiers, chat content, exports or real
  local paths into source, docs, fixtures, issues, commits or command output.
- **Sending is structurally unreachable from a model-driven path.** No extension may add a path that sends a message,
  fills an input box, or drives another application's UI on the model's behalf.
- Anything that leaves the machine goes through `privacyGate`. Redaction, not discretion.
- Do not widen an assertion or a test to make a number look better. A static check that has to be relaxed is usually
  reporting a real change.
- Do not record a guess as a verified fact. When something has not been measured, say so where the claim is made.

## Skills are content, not an extension point

A skill is a directory containing `SKILL.md` (`name`/`description` frontmatter, optionally `version`, `triggers`,
`enabled`), scanned from `skillDirs` (default `~/.claude/skills`, `~/.weflow-cli/skills`). **It does not follow any
recipe above.** Nothing here is code that joins the process:

- **It adds no tool.** The model sees a catalogue in the system prompt and can call `read_skill` to read one body. The
  tool table is unchanged, so installing a skill cannot widen what the assistant is able to do.
- **Its content is never executed.** No scripts, no dependencies, no installation step - the "installer" is the user
  putting a directory where the scanner looks.
- **It cannot read anything.** `read_skill` only ever returns a file named `SKILL.md` that the directory scan already
  produced; an id shaped like a path is not a path. That is the P4 acceptance criterion (extensions must not read
  configuration, databases or arbitrary files) satisfied by construction rather than by a check.
- **It is disableable alone** (`config set skillDisabled <id>` or `enabled: false` in the file itself).
- Bodies enter the prompt through `frameLocalData`, exactly like memory and scene text, because a `SKILL.md` is
  local material that can contain a closing frame tag.

The rules that *are* worth knowing when authoring one: read only the leading `---` block (bodies contain lines that look
like frontmatter), block scalars are supported (`description: >-` with indented lines), and ids should stay
lowercase-with-hyphens if the skill is meant to travel to another agent - this project keeps and warns about
non-conforming ids (`clz_docx_to_mp` is in use here) rather than refusing them. `weflow-cli skill check` reports
unreadable frontmatter, cross-root collisions, non-conforming ids and disabled skills.

## A trap: `cryptography` is unusable in the full-test process

Writing a test that needs real AES (`cryptography`) has a failure mode that looks like success:

```
ImportError: PyO3 modules compiled for CPython 3.8 or older may only be
initialized once per interpreter process
```

In a full `python -m unittest discover -s test` run, that is what **the first** attempt to import
`cryptography` raises — so any module doing `try: import cryptography ... except ImportError: _HAVE_CRYPTO = False`
at import time ends up with `_HAVE_CRYPTO = False` for the whole process. The same ImportError is why
`_utils.decrypt_lock` prints a WARN about `typesafeApiKey` being undecryptable in those runs.

The trap: if the test then does `self.skipTest('no cryptography')`, **those tests never run and the report
says OK** (measured 2026-10-28: 13 silent skips). A green that skipped the assertions is worse than a red.

What works: put the AES-requiring scenario in a **subprocess** (`sys.executable -c ...`), which is clean —
and is also how these scripts actually run in production. `test/wechat_emoticon_test.py` is the worked
example (`CryptoScenarioTests`): it hands the child a precomputed ciphertext via env, asserts on one JSON
line, and additionally asserts `child['haveCrypto']` so the test cannot pass by verifying nothing.

Two rules that follow:

- **Fixtures should be precomputed constants, not built at runtime with the same library under test.**
  Otherwise the fixture and the code share one implementation and can be wrong together.
- **Assert the capability, not the absence of an error.** "No exception" is satisfied by a skip.

## What does not exist yet

Named here so that the gaps are not mistaken for omissions:

- **A plugin loader / adapter interface.** Roadmap, not implemented (see above). Skills exist and are deliberately
  *not* it: they are prompt-time material with no code path into this process.
- **A public import surface.** No `exports`, `main` or `types`; the published package is a CLI, and `src/` is shipped
  without a stability promise.
- **A versioned extension contract.** The versioned contracts that exist are data contracts (`weflow-message/v1`,
  `weflow-sync/v1`, `weflow-scenes/v1`), not code contracts.
- **A skill installer.** There is no install/update/uninstall path and no per-agent deployment; the roots are read,
  never written.
