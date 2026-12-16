# Independent audit of all three frozen ConvoMem hybrid trials

**PASS.** The unchanged frozen scorer was rerun in a new external directory.
Its seven regenerated outputs—three scored gzip files, three audit JSON files
and the combined summary—are byte-for-byte identical to the original evidence.
[Machine-readable verification](independent-three-trial-verification.json)
records every hash, command, receipt check and exact metric.

No model inference, parameter change or original-result rewrite occurred.
This audit supports the completeness and consistency of the local transfer
results; external review and leaderboard acceptance remain separate.

## Verified result

| Trial | Hit@10 | Macro evidence recall@10 | All-evidence recall@10 | Native non-regression gate |
|---|---:|---:|---:|---|
| 1 | 89.66408269% | 87.98449612% | 86.30490956% | Pass |
| 2 | 89.66408269% | 87.98449612% | 86.30490956% | Pass |
| 3 | 89.66408269% | 87.98449612% | 86.30490956% | Pass |

Every trial retains **525 inputs**, including **138 empty-gold cases**, with
**387 scoreable questions** and **24,696 original messages**. Independent
rational arithmetic gives 347 hit questions, 334 complete-evidence questions,
and a summed per-question evidence recall of 340.5. The respective native
counts are 344, 332 and 338; the published-reference counts are 352, 340 and
346. Thus the hybrid improves all three native metrics, while remaining
below the unchanged published reference.

All 525 ordered retrieval lists are identical across the three runs.
The frozen summary preserves its original floating-point calculation:
macro recall mean `0.8798449612403102` and sample-SD residual
`1.3597399555105182e-16`. Individual trial recall is
`0.8798449612403101`. This is rounding noise, with zero observed
between-trial ranking or quality variation. The original fields were not
normalized.

## Evidence checks

The independent audit verified:

- All **19 pinned harness/retriever files**, **7 reference files**,
  **32 actual loaded core source files**, the native binary, numerical
  runtime versions, and **5 exact model files**.
- All six raw immutable HF files, six selected files, official scorer and
  reference files, source/evaluator input hashes, and the source-only schema.
- All **1,575 raw query receipts** against the correct original question,
  category, gold IDs and source-coordinate map. Counts and coordinates must
  be actual integers, result IDs must be unique and in scope, and no row
  may exceed `min(10,max(0,N-1))`.
- Exactly **5,208 returned source IDs per trial**, with at most ten for any
  question and no cap violations. All 29 small-corpus inputs remain present;
  14 are scoreable.
- Separate execution UUIDs and PIDs, matching start/completion identity,
  source/freeze/raw hashes, measured positive retrieval latency, complete
  original rows, per-question relevance counts, and the continuation gate.
- Both repeat trials start after trial 1 completes; trials 2 and 3 overlap
  on the shared host as permitted by the predeclared protocol.

The actual loaded core is this repository's `src/memory_book` through
the existing editable environment. Its native binary SHA-256 is
`e31e3bbed69978328b80b1f2dc27589b3833153dcdf3c31388d4ee231b2ca243`,
matching the freeze. The separate `core-pinned` checkout has its own
compiled binary and was not the inference import path.

The offline replay used Node `v24.24.0`, the original source cache and
an external minimal mirror containing the pinned sources/references and
raw trial receipts. It did not copy the seven derived outputs before
running `audit_and_score.mjs CACHE summary`.

## Cost and interpretation

| Trial | Search p50 | Mean search | Summed indexing time | Trial wall time |
|---|---:|---:|---:|---:|
| 1 | 681.21 ms | 647.78 ms | 335.39 s | 676.09 s |
| 2 | 745.19 ms | 707.80 ms | 357.07 s | 729.13 s |
| 3 | 738.56 ms | 692.03 ms | 360.77 s | 724.54 s |

Concurrent repeat timings reflect shared-host contention. These are not a
hardware-normalized speed comparison. Temporary stores were audited during
actual worker execution; this verification checks the frozen implementation
and recorded source evidence without re-ingesting or rerunning the models.

This is an untuned transfer of the frozen LoCoMo policy to previously exposed
public ConvoMem data. Historical source-text hashes in the published
reference exist only for `user_evidence`; exact question/gold-ID parity
holds for all six currently pinned files. The result is not an unseen
holdout, a significance claim or an accepted first-place ranking.
