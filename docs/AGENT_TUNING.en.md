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
5. **Base judges on deterministic facts, not regex over natural-language phrasing.** The
   current `answerMatches` checks whether the answer contains certain words, so it both
   rejects honest answers phrased differently and accepts fabrications that happen to use
   those words. `node scripts/exp_judge_diagnosis.mjs` is a pure-function probe for this
   defect (it feeds constructed answers to `judge()` without changing the judge).

## Known limits today

- On qwen-flash, temperature 0.4, 53 cases, the score is roughly **90%–94%**, and the
  failing set changes every run.
- Levers **verified not to reach 100%**: temperature 0 (+1.9pp), all guards on (+1.9pp),
  switching to qwen-plus (two rounds reversed; +0.94pp average is inside the noise),
  richer tool descriptions (not reproduced under the wider case set).
- The root cause is **judge design**, not model capability: both EXP-005's pure-function
  probe and EXP-006's "2 models × 2 rounds, 4/4 honest answers all rejected" point there.
- **Route B (replacing the `answerMatches` regex with a trajectory-based deterministic
  judge) is not implemented.** It changes the evaluation judge, so it needs a maintainer's
  decision plus negative-example verification. Until then, do not treat the absolute rsi
  score as a verdict on model capability.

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
