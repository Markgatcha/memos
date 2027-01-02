# ConvoMem submission result and interpretation

The three complete frozen hybrid transfer trials improve the native baseline
on the three declared retrieval metrics, while all remain below the published
reference. The artifact bundle precedes the manifest update; the active
manifest identifies the selected result and immutable artifact revision.
The complete original native history remains preserved.

The result is an untuned transfer of the already frozen LoCoMo hybrid. No
ConvoMem model, category policy or configuration search was performed. The
native result and source-count diagnostic were known before transfer, so this
is an exposed public regression set rather than an unseen holdout.

## Six complete runs

| Variant and trial | Hit@10 | Macro evidence recall@10 | All-evidence recall@10 |
|---|---:|---:|---:|
| Native 1 | 88.88888889% | 87.33850129% | 85.78811370% |
| Native 2 | 88.88888889% | 87.33850129% | 85.78811370% |
| Native 3 | 88.88888889% | 87.33850129% | 85.78811370% |
| Hybrid 1 | 89.66408269% | 87.98449612% | 86.30490956% |
| Hybrid 2 | 89.66408269% | 87.98449612% | 86.30490956% |
| Hybrid 3 | 89.66408269% | 87.98449612% | 86.30490956% |

The official summaries retain full precision and sample SD with denominator
`n-1`. Each variant's ordered rankings are identical across its three runs.
The hybrid macro-recall mean is `0.8798449612403102`, with sample-SD residual
`1.3597399555105182e-16`, although each individual value is
`0.8798449612403101`. This is the archived JavaScript floating-point formula,
not observed between-trial quality variation. No summary fields were edited.

Against native, the hybrid has **15/12/360 Hit wins/losses/ties**,
**21/18/348 macro-recall wins/losses/ties**, and
**20/18/349 complete-evidence wins/losses/ties**. These yield only three net
additional hit questions and two net additional complete-evidence questions.
Preference evidence declines by 3.6145 percentage points. The frozen global
continuation gate passing does not imply every category improves.

The published reference is ahead by **1.2920 / 1.4212 / 1.5504 percentage
points**, respectively. The native and hybrid strict cap differs from the
reference on 24 rows, but all three systems already achieve 100% on the 14
scoreable small-corpus cases. The deficit remains on `N > 10`; budget
differences do not explain away the shortfall.

## Scope, isolation and unchanged scoring

Every run retains 525 questions, including 138 empty-gold rows, and ingests all
24,696 original messages. The unchanged official scorer yields 387 scoreable
rows. Source-only workers receive question text and speaker/text sessions.
All evaluation metadata remains outside that boundary. Each question uses a
fresh native store and semantic state; source IDs are reconstructed only by
the separate evaluator using original coordinates.

The returned limit is `min(10,max(0,N-1))` based only on source count. All 29
small-corpus inputs remain; there are no dummy sources, deleted difficult
queries, source deduplication or gold-dependent caps. All returned IDs are
unique, original and in the correct question scope.

The complete question/gold order matches the historical reference. Six raw
files are pinned at one immutable Salesforce/ConvoMem revision. The historical
reference contains raw-text hashes only for `user_evidence`; the other five
files' historical text-byte equality cannot be proven from it. The current
pinned harness skips empty-gold ingestion, while the older published result
retains all 525; this replay follows the published scope with the unchanged
official metric module.

## Cost and validation limits

| Hybrid trial | Execution seconds | Indexing and source audit seconds | Query p50 ms | Query mean ms |
|---|---:|---:|---:|---:|
| 1 | 676.09 | 335.39 | 681.21 | 647.78 |
| 2 | 729.13 | 357.07 | 745.19 | 707.80 |
| 3 | 724.54 | 360.77 | 738.56 | 692.03 |

The manifest reports mean-of-trial p50 **721.6512743331501 ms** and mean
per-trial summed index/audit time **351.07469559599923 seconds**. It does not
report a pooled p50. The two repeats overlapped after trial 1 passed; their
timings include shared-host contention. Setup, downloads, model loading and
offline scoring are outside those two fields. Native full executions took
3.19–3.67 seconds, so the modest hybrid recall gain comes at substantial CPU
cost. There is no hardware-normalized speed claim.

All original results were independently rescored, source-audited and checked
against their unchanged freeze. The independent hybrid audit regenerated all
three scored gzip files, three audit JSON files and the combined summary
byte-for-byte. This package's second offline replay verified all six native
and hybrid runs through the unchanged scoring paths in separate mirrors.
Eleven model-free hybrid evidence controls and separate portable binding/alias
controls are retained. No original evidence was modified for these tests.

Fresh package setup creates explicitly separate local execution freezes after
verifying all 32 loaded core source hashes and the actual native binary. It
preserves model, selection, data, evaluator and original native reference pins.
The original six receipts continue to bind the original freezes and binary.

Packaging validation ran zero new benchmark queries. It includes a clean
native-only sparse setup and binary-binding preflight, a prepared native and
hybrid runtime preflight, and offline rescoring/controls. A new full default
local inference sequence was not run end to end for packaging. This limit is
explicit; the six actual archived trials remain the measured evidence.

## Primary evidence

- [Original hybrid final report](archived/hybrid/README.md),
  [summary](archived/hybrid/summary.json), and
  [independent verification](archived/hybrid/independent-three-trial-verification.json).
- [Original native report](archived/native/README.md),
  [summary](archived/native/summary.json), and
  [source-count diagnostic](archived/native/source-count-diagnostic.json).
- [Pre-result frozen source](https://github.com/Afloat16/AI-Memory-Book/tree/7f0c51499cdb6cac509150d5272edbd6a1effa75/benchmarks/reports/round4-20261211/convomem).
- [Unchanged official metrics](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/scripts/lib/bench-metrics.ts)
  and [published reference](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/artifacts/convomem-525-retrieval.json).
- [Pinned dataset and license](https://huggingface.co/datasets/Salesforce/ConvoMem/blob/e3e9b39115b02346824c70d349350de738f8be41/README.md).

The final reports and receipt bytes are included in this bundle and hashed by
its inventory. Their availability does not depend on a later AI-Memory-Book
report commit. External review and leaderboard acceptance are separate from
these internal validation results.
