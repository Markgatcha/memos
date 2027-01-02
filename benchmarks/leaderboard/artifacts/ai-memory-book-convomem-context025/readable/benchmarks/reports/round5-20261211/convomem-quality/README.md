# Round 5 ConvoMem development and historical regression

## Decision before full evaluation

One fixed development experiment selected `context_mix=0.25, protected=5`.
All other settings remain frozen at `dense_candidates=40, fusion_weight=0,
neighbor_penalty=0`. This is now **ConvoMem-specific development selection**.
All 525 public examples were exposed in earlier rounds. Neither the development
partition nor the remaining 420 examples is an unseen holdout; any full run is
historical regression, not an independent test or an accepted leaderboard rank.
No full regression result exists at this source-closure publication point.

## Development selection

Before new inference or scoring, `plan.json` fixed exactly six alternatives and
one control. `split.json` groups the canonical complete sessions bytes by SHA-256,
sorts group hashes and selects the first 105 whole groups. There are 525 unique
groups, giving 105 development inputs / 420 historical-check inputs. No labels or
categories were used in this split. The development population contains all its
4,822 original messages and all 105 inputs, including 29 empty-gold examples;
the unchanged official scorer gives a recall denominator of 76.

| Policy | Hit@10 | Evidence recall@10 | All-evidence recall@10 | Gate |
|---|---:|---:|---:|---|
| Control: mix .75, protect 5 | 96.052632% | 94.736842% | 93.421053% | Reference |
| Mix .25, protect 5 | 96.052632% | 95.394737% | 94.736842% | Selected |
| Mix .50, protect 5 | 96.052632% | 94.736842% | 93.421053% | Reject: no strict gain |
| Mix 1.00, protect 5 | 94.736842% | 92.763158% | 90.789474% | Reject: regression |
| Mix .50, protect 3 | 96.052632% | 94.736842% | 93.421053% | Reject: no strict gain |
| Mix .75, protect 3 | 96.052632% | 94.736842% | 93.421053% | Reject: no strict gain |
| Mix .75, protect 8 | 96.052632% | 94.736842% | 93.421053% | Reject: no strict gain |

The selected policy has one evidence/all-evidence win and no losses against the
fresh control; all 76 hit outcomes tie. This small development gain alone does
not establish generalization. The control's complete ordered results exactly
match the same 105 examples from the preserved Round 4 trial 1.

`collect_features.py` performs exactly one original `HybridDialogue` feature
pass per development question, with a fresh complete source store, unchanged
embedding/reranking batches, model files, token windows and context construction.
All seven selectors reuse only these source-derived features. Gold/source IDs are
first read by the separate scorer. Original message coordinates are mapped to
original source IDs only there. The output cap is `min(10,max(0,N-1))`.

Measured shared feature execution: **131.003424 seconds**, plus **3.386151
seconds** for model construction. These are shared development costs, not seven
independent candidate latencies. No per-candidate model latency was measured;
zero defaults emitted by the official scorer are explicitly labeled unmeasured.
All seven complete scored outputs, raw features, ranking receipts, source/model/
runtime pins and failures remain in this directory. One initial selector CLI
invocation incorrectly supplied the feature directory instead of its file and
stopped before output; the corrected invocation reused the completed features,
with no inference or scoring repeated.

The independent development audit is the sibling
`../convomem-quality-independent-audit.json`; it replays all 735 selections and
independently recomputes all seven complete official score objects. Its fixed
SHA and every development evidence file are bound by `full-freeze.json`.

## Full regression protocol

`full_worker.py` directly calls preserved Round 4 `transfer_worker.query_once`
and `load_models`. It does **not** read development features. Each trial is a new
process and loads models afresh. Every one of 525 questions creates a new source
store, retains all original messages and computes the original complete embedding
and reranking features before applying the selected policy. Native source,
semantic source, stored text, coordinate, output uniqueness and cap audits remain
unchanged. The original full population is 24,696 messages, 387 scoreable
questions and 138 empty-gold questions.

`full_audit_and_score.mjs` imports the exact preserved official
`bench-metrics.ts`, verifies source-ID bijections for all 525 inputs and compares
with preserved native, prior hybrid and published reference scores. The first
full run must have all three primary recall metrics at least as high as the prior
frozen hybrid and at least one strictly higher. Only 1e-12 floating-point tolerance
is allowed. A failure stops after one full run; a pass permits exactly two further
fresh runs of the identical policy and freeze. Later trials bind the first gate to
its exact raw receipt hash, complete population, published commit and freeze.

Timing from concurrently executed repeat trials is retained as observed timing
under shared CPU contention and must not be used for standalone speed claims.
No performance improvement is claimed by this quality experiment. The two separate
Round 5 performance proposals were rejected at their original screening gates.

The worker requires `--source-commit` to equal checked-out HEAD and verifies every
source/core pin plus the full-freeze file against that Git commit. The full
freeze records the actual `e62b3014f606049ecd03352148d3f3440e8bfcf8` development
source base. Publication of a later immutable closure does not rewrite this base
or any Round 4 receipt. `publication-closure.json` lists the complete existing
source/evidence file closure and hashes for publication review.

## Commands after immutable publication

Run commands from a working directory supported by the execution environment;
all data/model locations below are the session's already verified caches. Replace
`PUBLISHED_COMMIT` with the exact remote closure commit. Do not run trial 2 or 3
unless trial 1's `hybridImprovementGate` is true.

```sh
/workspace/scratch/16a01906cc3e/r5-env/bin/python /workspace/scratch/16a01906cc3e/AI-Memory-Book/benchmarks/reports/round5-20261211/convomem-quality/full_worker.py --source-input /workspace/scratch/16a01906cc3e/r5-convomem-inputs/source-only.json --freeze /workspace/scratch/16a01906cc3e/AI-Memory-Book/benchmarks/reports/round5-20261211/convomem-quality/full-freeze.json --model-root /workspace/scratch/16a01906cc3e/r5-models --source-commit PUBLISHED_COMMIT --trial 1 --out /workspace/scratch/16a01906cc3e/AI-Memory-Book/benchmarks/reports/round5-20261211/convomem-quality/full-regression/trial-1
node /workspace/scratch/16a01906cc3e/AI-Memory-Book/benchmarks/reports/round5-20261211/convomem-quality/full_audit_and_score.mjs /workspace/scratch/16a01906cc3e/r5-convomem-inputs 1
```

For authorized repeats, change both trial labels consistently to 2 and 3, and
score each with the same final numeric argument. After the prescribed one or
three complete runs, aggregate with:

```sh
node /workspace/scratch/16a01906cc3e/AI-Memory-Book/benchmarks/reports/round5-20261211/convomem-quality/full_audit_and_score.mjs /workspace/scratch/16a01906cc3e/r5-convomem-inputs summary
```
