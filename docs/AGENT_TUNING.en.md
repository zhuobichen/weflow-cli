# Agent Self-Test and Tuning Guide

This guide is for **anyone who wants to verify and improve the assistant's reliability** —
maintainers, contributors, or people porting this method to their own agent.
If you only want to export chats or read the daily digest, the "Quick Start in Three Minutes"
section of [README.en.md](../README.en.md) is enough.

Full experiment data and methodology live in [AGENT_EXPERIMENTS.md](./AGENT_EXPERIMENTS.md)
(EXP-001 ~ EXP-006); the assistant's capabilities, tool inventory and permission boundaries
are in [AGENT.md](./AGENT.md).

## What this solves

The assistant is a locally running ReAct loop: the model picks a tool, executes it, reads the
result, and decides again until it answers. Whether it "didn't look when it should have",
"looked but invented", or "passed off a single day as a multi-day summary" cannot be judged by
feel — it needs a reproducible measurement. `weflow-cli assistant rsi` is that measurement
loop: it runs an evaluation, buckets failures by the judge's own wording, points each bucket
at a concrete harness mechanism, and reports tuned / holdout separately (split by a stable
hash of case ids).

## The three-step loop

**1. Measure**

```powershell
weflow-cli assistant rsi --temperature 0.4 --json
```

The output carries the overall score, tuned / holdout pass rates, failure buckets
(`no-tool` = should have queried, `answer-missing` = answer lacks content,
`answer-forbidden` = answer overstepped), and the mechanism plus advice for each bucket.
`--record` appends the run to the ledger; `--ledger 5` shows recent history.

**2. Change exactly one thing, named by the bucket**

Change only the mechanism the bucket points at (lexicon router / guard / tool description /
judge). Verify on a targeted case first instead of running the full suite:

```powershell
weflow-cli assistant rsi --case knowledge-chat-answer --repeats 3 --json
```

**3. Re-measure under identical conditions**

Same temperature, same repeats, same case set. **No improvement means no landing.**
This saved us in EXP-003 / EXP-004: a change that passed 5/5 on a single case showed no gain
at all under multi-case × repeats=3, and was withdrawn.

## Five rules (each learned the hard way)

1. **repeats ≥ 2, and read tuned / holdout separately.** At temperature 0.4 the same model
   can swing 7.55pp across two rounds (EXP-006: qwen-flash 86.79% → 94.34%). A single rsi
   run has enough variance to drown any change.
2. **Isolate variables to prove causation.** If you changed A and B together, run a 2×2
   (A on/off × B on/off). Otherwise "the change worked" may just mean the judge was loosened
   (see the 2×2 decomposition in EXP-003).
3. **Aggregate scores hide per-case splits.** Always produce a per-case table. In EXP-002 a
   +2.8pp average concealed "concept lookup 0→3" and "chat lookup 3→0" going opposite ways.
4. **Do not game the score with best-of-N or a wider word list.** Sampling N candidates with
   a perfect verifier can push 40% to near 100%, but that is an ensemble score, not model
   capability (verified in EXP-005). Any judge change must ship with **negative examples**
   proving a genuinely fabricated answer is still rejected — otherwise it is grade inflation.
5. **Base judges on deterministic facts, not regex over natural-language phrasing.**
   The three judges that shipped all read the tool trace: `answerForbidsWhenEmpty` (tools
   produced nothing yet the answer cites specifics = fabrication), `answerForbidsUnlessCrossPeriod`
   (a genuine cross-period lookup may say "the last N days"), and `SUGGESTS_NOT_FOUND` /
   `SUGGESTS_TOOL_EMPTY` (a shared regex covering the word-order variants of "not found" and
   "nothing returned"). Every changed judge ships with a **negative example**
   (`test/assistant-eval.test.ts`). `node scripts/exp_judge_diagnosis.mjs` is still useful as
   a pure-function probe.

## Known limits today

- **Measure with `eval --repeats N`.** One run (or 3 repeats) shows direction only — the same
  configuration produced 0/3, 1/3 and 2/3 in three different rounds; judge effects need
  **≥10 repeats** (EXP-014 / EXP-017).
- On qwen-flash, temperature 0.4, 56 cases, `--repeats 3`: **96.23%–98.18%** with
  **0 stable failures**; what remains rotates randomly (EXP-014 / EXP-016).
- Levers **verified not to reach 100%**: temperature 0 (+1.9pp), all guards on (+1.9pp),
  switching to qwen-plus (two rounds reversed; +0.94pp average is inside the noise),
  richer tool descriptions (not reproduced), red-line guards decoupled from the switch
  (−2.8 to −3.8pp, reverted).
- **Route B is implemented** (EXP-008 / 010 / 013): making `answerMatches` deterministic moved
  92.45% → 96.23% over two consistent rounds. The judge layer has no stable defect left.
- **A real defect remains**: when the user asserts a false premise ("you said last time…"),
  the model accepts it about half the time (EXP-016 / 017: a prompt section moved it 20% → 50%,
  and a first-turn injection added nothing). Going further needs a different model or architecture.

## Prerequisites

- rsi **calls the model for real** and consumes tokens; an LLM key must be configured
  (environment variables take precedence, nothing is written to disk).
- For model comparisons, override the engine temporarily with `WEFLOW_AI_BASE_URL` +
  `WEFLOW_AI_MODEL`; only use models already recorded in the project docs, never probe
  arbitrary ids.
- Experiment scripts live under `scripts/` in the source repository
  (`exp_tooldesc.mjs`, `exp_judge_diagnosis.mjs`). By design `.mjs` validation tools are
  excluded from the npm package, so reproducing from an npm install requires the source tree.
- After every experiment, confirm no temporary changes were left behind (restore any
  temporarily overridden dist / config).
