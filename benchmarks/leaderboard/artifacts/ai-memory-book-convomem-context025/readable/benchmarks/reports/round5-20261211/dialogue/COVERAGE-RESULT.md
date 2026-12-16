# Complete lexical coverage: rejected at the fixed resource screening gate

**Decision: retain as an unpromoted experiment; do not run full inference.**
The optional shortcut is logically valid when its source/configuration guards
hold, but the input-only screen did not meet the predeclared 10% omitted-source-
window threshold. The threshold was not reduced after observing the result.

| Source-only screening quantity | Result |
|---|---:|
| Original questions | 525 |
| Original messages / embedding windows | 24,696 / 24,709 |
| Eligible questions | 58 |
| Eligible source messages / windows | 1,169 / 1,169 |
| Source windows that could be omitted | **4.7311%**, below 10% |
| More than forty original sources | 353 questions |
| Incomplete lexical candidate coverage | 85 questions |
| Output cap below ten | 29 questions |
| Screen elapsed time, excluding model initialization | 6.04 seconds |

The [complete screen](coverage-screen.json.gz) retains the source-only input hash,
all 525 decisions/counts, original model/runtime identities and the hashes of
the [predeclared plan](COVERAGE-PLAN.md), implementation and screening program.
It reads no gold, answers, categories or reference rankings and executes zero
model inference calls. It creates the real fresh native source stores and
uses the original lexical candidate method plus the exact pinned tokenizer.

The [eleven synthetic controls](coverage-controls.log) pass under Python `-O`.
They compare complete original/candidate own/context calls, logits and ranks
on covered sources, and force the unchanged semantic fallback for nonzero
fusion, a missing source, more than forty sources, empty data and small/zero
caps. Duplicate messages retain separate coordinates, new sessions invalidate
eligibility, and an existing semantic index is never reported as uncomputed.

This check is not a measured speedup or a real-model quality equivalence run.
Since the prerequisite gate failed, no eligible real-model probe or complete
paired inference was performed. No current source budget, model, scorer,
retriever or leaderboard manifest was changed. Both this result and the prior
failed exact-batch cache screen remain preserved.

The archived screen uses deterministic gzip to keep repetitive per-case rows
compact. Decompression reproduces every original JSON byte; raw and packed
hashes are recorded in [screen-packaging.json](screen-packaging.json). The
unchanged screening program still emits its original plain JSON output.
