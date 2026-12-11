# ConvoMem: three completed frozen hybrid transfer trials

The unchanged LoCoMo hybrid improves the preserved native ConvoMem baseline on
all three declared recall metrics. All three fresh trials completed, passed
source audits, and produced **identical ordered rankings**. The result remains
below the published MemOS reference on these metrics. It is the better tested
variant from this transfer, not an accepted leaderboard rank or a first-place
claim.

## Final results

| Metric at 10 | Native, three runs | Hybrid, three runs | Hybrid gain | Published reference | Hybrid gap to reference |
|---|---:|---:|---:|---:|---:|
| Hit | 88.8889% | **89.6641%** | +0.7752 pp | 90.9561% | −1.2920 pp |
| Evidence recall | 87.3385% | **87.9845%** | +0.6460 pp | 89.4057% | −1.4212 pp |
| All-evidence recall | 85.7881% | **86.3049%** | +0.5168 pp | 87.8553% | −1.5504 pp |
| MRR | 0.611883 | **0.717096** | +0.105213 | 0.653564 | +0.063532 |
| nDCG | 0.670976 | **0.743546** | +0.072570 | 0.704865 | +0.038681 |

The scoreable denominator is **387** in every run. All **525** original queries,
including **138 empty-gold queries**, remain in the raw and scored artifacts;
the unchanged official scorer excludes empty gold from recall aggregates.
Every trial ingests all **24,696 original messages** into fresh per-question
stores. There is no answer generation or judge evaluation.

The three primary score values are identical across executions, so the
displayed sample standard deviation is **0.0000 percentage points**. The frozen
JavaScript averaging formula leaves approximately `1.36e-16` roundoff in the
raw evidence-recall SD and a one-ULP mean difference. Those exact raw fields are
preserved in `summary.json`; they were not edited to make the display cleaner.
Repeatability on this host does not establish statistical significance or
cross-host generalization.

Against native, each run has 15 Hit wins / 12 losses / 360 ties, 21 evidence
recall wins / 18 losses / 348 ties, and 20 all-evidence wins / 18 losses / 349
ties. Against the reference, the corresponding wins/losses are 11/16, 17/21,
and 15/21. Every loss is retained in the full per-question result.

### Category regressions remain visible

These are descriptive results from the complete sample. No category label
reaches the retriever, and no category-specific configuration was selected.

| Category | Scoreable | Native Hit / evidence / all-evidence | Hybrid Hit / evidence / all-evidence |
|---|---:|---:|---:|
| Abstention evidence | 64 | 98.4375 / 98.4375 / 98.4375% | 100 / 100 / 100% |
| Assistant facts | 87 | 98.8506 / 98.8506 / 98.8506% | 100 / 100 / 100% |
| Changing evidence | 77 | 93.5065 / 86.3636 / 79.2208% | 97.4026 / 89.6104 / 81.8182% |
| Implicit connection | 18 | 55.5556 / 52.7778 / 50.0000% | 55.5556 / 52.7778 / 50.0000% |
| Preference evidence | 83 | 67.4699 / 67.4699 / 67.4699% | **63.8554 / 63.8554 / 63.8554%** |
| User evidence | 58 | 98.2759 / 98.2759 / 98.2759% | 100 / 100 / 100% |

The preference category regresses by 3.6145 percentage points against native.
Global non-regression does not mean every category improves.

## Exact transfer and source contract

This is one untuned transfer of the already frozen LoCoMo selection:
`dense_candidates=40`, `context_mix=0.75`, `fusion_weight=0`, `protected=5`,
`neighbor_penalty=0`. Its source, model bytes, inference settings and ranking
code are unchanged. The candidate uses the union of forty lexical and forty
semantic candidates, preserves the frozen baseline's first five, and fills
the remainder with the same context mixture. One result remains one original
message; neighboring messages influence relevance only.

The inference payload contains only the question and ordered speaker/text
sessions. It excludes answers, gold evidence, source IDs, categories, person
IDs, scenarios and evidence flags. Each question creates a new native store
and semantic-vector state. Only immutable model objects are reused inside
each process. Exact stored source text, original coordinate coverage, fresh
scope, uniqueness and returned budget are audited for every question.

The returned cap is the predeclared `min(10,max(0,N-1))`, based solely on the
original source-message count `N`. There are no dummy sources, dropped cases,
source-text deduplication, or gold-dependent budgets. All 29 cases with
`N <= 10`, including 14 scoreable cases, are retained. The published reference
has 24 rows above this stricter cap, so the comparison is not equal-budget.

| Source-count group | Inputs / scoreable | Native Hit / evidence / all-evidence | Hybrid Hit / evidence / all-evidence | Reference Hit / evidence / all-evidence |
|---|---:|---:|---:|---:|
| `N > 10` | 496 / 373 | 88.4718 / 86.8633 / 85.2547% | 89.2761 / 87.5335 / 85.7909% | 90.6166 / 89.0080 / 87.3995% |
| `N <= 10` | 29 / 14 | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% |

The reference shortfall persists in `N > 10`. The stricter cap is a protocol
difference to disclose, not an explanation for the observed gap.

## Freeze and exposure history

The transfer freeze was written at **2026-12-11 04:58:05 UTC**, before any
ConvoMem hybrid query. Its SHA-256 is
`7e26fd7ab6c30a689a1ed0f6d1911ca319a4dc18734f3610ae2134065f0f9597`.
It binds 19 source/protocol files, all 32 core sources, five exact model files,
runtime identity, source-only input, evaluator input and seven preserved
reference files.

The [public source closure at commit 7f0c51499cdb6cac509150d5272edbd6a1effa75](https://github.com/Afloat16/AI-Memory-Book/tree/7f0c51499cdb6cac509150d5272edbd6a1effa75/benchmarks/reports/round4-20261211/convomem)
was published before the first complete hybrid score. Core 0.13.0 is separately
pinned at `856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`.

The native ConvoMem results and source-count diagnostic were already known
when this transfer was authorized. This public sample is a **known regression
set**, not a hidden holdout. No ConvoMem tuning or model/configuration search
was performed. Trial 1 had to meet native Hit, evidence recall and all-evidence
recall before the two unchanged repeats were allowed. It passed, and both
remaining trials were retained regardless of their outcomes. There are no
discarded real attempts or best-run selection.

All six raw files are pinned to Salesforce/ConvoMem revision
`e3e9b39115b02346824c70d349350de738f8be41`. Preparation proved all 525 question
IDs/order and exact gold-ID arrays against the published artifact, source-ID
membership, the full message count and denominator, and byte equality of the
historically hashed `user_evidence.json` file. The historical artifact contains
no text hashes for the other five files, so their historical text-byte equality
cannot be independently established from that artifact. This limitation is
preserved. The current official harness skips empty-gold rows, whereas the
older published artifact retains all 525 rows; this replay follows the older
artifact's retained scope with the unchanged pinned metric module.

The original [dataset and CC-BY-NC-4.0 license](https://huggingface.co/datasets/Salesforce/ConvoMem/blob/e3e9b39115b02346824c70d349350de738f8be41/README.md),
[official scorer](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/scripts/lib/bench-metrics.ts)
and [published reference](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/artifacts/convomem-525-retrieval.json)
remain the primary sources. Raw source conversations are downloaded into an
external cache, not vendored into this report. The MemOS scorer is MIT licensed.

## Measured cost

| Trial | Full execution | Ingest, embedding index and source audit | Query p50 | Query mean | Model initialization |
|---|---:|---:|---:|---:|---:|
| 1 | 676.09 s | 335.39 s | 681.21 ms | 647.78 ms | 2.92 s |
| 2 | 729.13 s | 357.07 s | 745.19 ms | 707.80 ms | 1.51 s |
| 3 | 724.54 s | 360.77 s | 738.56 ms | 692.03 ms | 1.51 s |

The proposed manifest's latency is the **mean of the three full-trial p50
values: 721.6513 ms**, not a pooled p50. Its index cost is the **mean of the
three per-trial indexing/audit sums: 351.0747 seconds**. Each sum includes all
525 fresh per-question stores and embedding indices. Model initialization,
downloads, setup and offline scoring are excluded from these two cost fields.

Trials 2 and 3 ran concurrently after trial 1 passed, with serial queries
inside each process. Cross-encoder inference used two threads and embeddings
one thread, as originally frozen. The two repeats reflect shared-host resource
contention. The five local model assets total **151,448,294 bytes**. No paid
model API, answer reader or judge was called. The native runs remain preserved
at 3.19–3.67 seconds for the same 525-query scope; the hybrid's modest recall
gain has a substantial local CPU cost. Neither this timing comparison nor the
historical reference's timing establishes a cross-host speed advantage.

## Audits and retained evidence

Seven synthetic transfer contracts passed under Python `-O` before the freeze,
covering small/empty corpora, original coordinate mapping, duplicate source
messages, fresh question scope, annotation rejection and serial API behavior.
An independent internal read-only review verified all 19 source pins and seven
reference pins before the final results.

After all three executions, eleven model-free evidence controls passed under
`-O`: actual complete replay, corrupted and partial receipts, duplicate and
cross-scope coordinates, false source audit, forged cap, wrong source count,
changed query order, changed frozen algorithm source and copied execution
identity. Only disposable copies were tampered; original evidence and input
data remained unchanged. This internal validation is not upstream acceptance.

Each `trial-N/` contains raw coordinate JSONL, started/completion records,
complete officially scored gzip output and audit JSON. `summary.json` contains
every trial, mean, raw sample SD, paired comparisons and source-count groups.
`evidence-guard-tests.json` preserves the eleven offline controls. Execution
logs are retained. The original native baseline and public reference are not
replaced by this result.

To rescore these archived receipts, with the pinned input cache already
prepared using the parent directory's `prepare_inputs.py`:

```sh
node benchmarks/reports/round4-20261211/convomem/hybrid-transfer/audit_and_score.mjs \
  /absolute/path/to/convomem-inputs summary
python -O benchmarks/reports/round4-20261211/convomem/test_evidence_guards.py \
  --cache /absolute/path/to/convomem-inputs --variant hybrid \
  --report /absolute/path/to/a/new-offline-test-report.json
```

Fresh inference uses `transfer_worker.py --source-input ... --freeze ...
--model-root ... --trial 1|2|3 --out NEW_DIRECTORY`. The frozen local binary
identity is checked before any query. A portable rebuild must create a
separate, explicitly labeled local runtime binding while preserving original
scientific source/model/input/reference fields and original archive freezes.
It must never relabel the recorded executions or overwrite these artifacts.
