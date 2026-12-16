# ConvoMem: completed untuned native transfer

The existing, unchanged `Dialogue(variant="native")` completed three fresh runs
over the public MemOS 525-question ConvoMem sample. Its mean Hit@10 is
**88.8889%**, below the published MemOS reference **90.9561%**. This is a
reproducible additional benchmark baseline, not a claimed improvement, accepted
submission, or leaderboard rank. No ConvoMem parameter search was performed.

## Results

All three trials produced exactly the same ordered source rankings and scores.
The table reports all 387 scoreable questions, retaining all 525 per-question
receipts. The 138 empty-gold questions are retrieved and retained, and the
unchanged official scorer excludes them from recall aggregates.

| Metric at 10 | Native mean | Sample SD | Published reference | Difference |
|---|---:|---:|---:|---:|
| Hit | 88.8889% | 0.0000 pp | 90.9561% | −2.0672 pp |
| Evidence recall | 87.3385% | 0.0000 pp | 89.4057% | −2.0672 pp |
| All-evidence recall | 85.7881% | 0.0000 pp | 87.8553% | −2.0672 pp |

Against the reference, each trial has 14 Hit wins and 22 losses, 16 all-evidence
wins and 24 losses, and 18 evidence-recall wins and 25 losses. The mean is not a
best-of-three selection. The comparison is descriptive; there is no hidden test
set or statistical superiority claim.

| Fresh execution | Full execution | Ingest plus source audit | Mean search latency |
|---|---:|---:|---:|
| 1 | 3.185 s | 2.467 s | 1.007 ms |
| 2 | 3.404 s | 2.616 s | 1.077 ms |
| 3 | 3.670 s | 2.774 s | 1.257 ms |

Times are measured locally on Python 3.12 with the native extension. Full
execution starts after imports and input validation and includes all 525 fresh
stores, searches, source audits, and receipt writes. It excludes downloads and
offline scoring. These measurements are not a speed comparison against the
reference's different model, host, and implementation.

## Source and budget contract

The source unit is one original `speaker: text` message, preserving every
conversation boundary and message order. Each question creates a fresh
in-memory store. The worker receives only the query and ordered speaker/text
messages; original IDs, gold evidence, answers, categories, person IDs, scenario
descriptions, and evidence flags stay outside the retriever. Source coordinates
are mapped to official IDs only during offline evaluation.

Every question uses the predeclared returned cap `min(10, max(0, N - 1))`, where
`N` is its original source-message count. No dummy documents, dropped small
corpora, text deduplication, or evidence-dependent budget is used. The corpus
contains 24,696 source messages; all original messages are stored and audited
against the worker input on every trial. Every returned coordinate must be
unique, in the current question's original source set, and within its cap.

There are 29 cases with `N <= 10`, including 14 scoreable cases. The published
reference requests ten outputs and has 24 rows above our stricter cap. This is
a disclosed protocol difference; the headline comparison is not equal-budget.

The requested post-result source-count diagnostic shows the shortfall is in
the larger corpora, rather than being caused by losses on the small cases:

| Source-count group | Inputs / scoreable | Native Hit / evidence / all-evidence | Reference Hit / evidence / all-evidence |
|---|---:|---:|---:|
| `N > 10` | 496 / 373 | 88.4718 / 86.8633 / 85.2547% | 90.6166 / 89.0080 / 87.3995% |
| `N <= 10` | 29 / 14 | 100 / 100 / 100% | 100 / 100 / 100% |

These source-count groups were computed after the full result for diagnosis;
they do not replace the headline or change the reference. The larger group's
three recall-family gaps are each −2.1448 percentage points. No tuning followed
this native result.

## Frozen inputs and historical limits

All six raw files are pinned to Salesforce/ConvoMem revision
`e3e9b39115b02346824c70d349350de738f8be41`. Their combined download is 5,860,261
bytes. Their exact SHA-256 values, original paths, immutable URLs, selection
metadata, and all six official-format selected-file hashes are recorded in
`source-manifest.json` and `input-preflight.json`.

Before any real retrieval, preparation executed the exact pinned official
evidence-ID helper with only TypeScript annotations stripped. It proved all
525 published question IDs and order, every exact original gold-ID array, every
published retrieved ID's membership in the corresponding original source set,
the 24,696-message count, and the 387/138 scored/empty-gold split. The historical
`user_evidence.json` SHA-256 also matches byte-for-byte.

The historical artifact hashes only that one selected file. It does not record
raw-text hashes for the other five, so historical text-byte equality for those
five cannot be independently established from the artifact alone. This replay
pins all six files explicitly and retains that limitation. The current pinned
official harness skips empty-gold rows; the older published artifact contains
all 525 rows and reports all 24,696 messages. This replay follows the published
artifact's retained scope, with the unchanged current official metric module.

Primary sources:

- [Salesforce dataset and license](https://huggingface.co/datasets/Salesforce/ConvoMem/blob/e3e9b39115b02346824c70d349350de738f8be41/README.md)
- [Pinned official sample downloader](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/scripts/download-convomem.ts)
- [Pinned source-ID and benchmark protocol](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/scripts/bench-convomem.ts)
- [Unchanged official scorer](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/scripts/lib/bench-metrics.ts)
- [Published reference artifact](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/artifacts/convomem-525-retrieval.json)

The dataset is **CC-BY-NC-4.0**; copyright and attribution remain with its
authors. The official MemOS scorer is MIT licensed. Raw copyrighted source
files are downloaded into a task-owned external cache, not vendored into this
report. Evaluation receipts contain source IDs and measurements, not the raw
conversations or questions.

## Freeze, tests, and replay

`freeze.json` was written at **2026-12-11 04:49:23 UTC**, before the first real
query. Its SHA-256 is
`894e94fde21b36823db8fcc7fd1b1695e8492d686990675dbf3002cb01e7ee32`.
It binds the unchanged native dialogue adapter, six preparation/runner/protocol
files, all 32 core sources at commit
`856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`, the actual native binary and runtime,
input hashes, and the predeclared three-trial protocol.

Eight meaningful synthetic tests passed under Python `-O` before the freeze:
annotation rejection, source-only budgets, retained empty/singleton cases,
empty-conversation coordinate mapping, distinct duplicate messages, distinct
same-position messages across sessions, fresh query isolation, and exact
Unicode/whitespace source preservation. `synthetic-tests.txt` retains the run.

To prepare pinned inputs and audit the archived results from a repository root:

```sh
python benchmarks/reports/round4-20261211/convomem/prepare_inputs.py \
  --cache /absolute/path/to/convomem-inputs \
  --memos /absolute/path/to/memos-checkout-containing-aa01c7e
node benchmarks/reports/round4-20261211/convomem/score_runs.mjs \
  /absolute/path/to/convomem-inputs \
  benchmarks/reports/round4-20261211/convomem
node benchmarks/reports/round4-20261211/convomem/diagnostic_source_counts.mjs \
  /absolute/path/to/convomem-inputs
```

`native_worker.py` can produce a fresh trial in a new output directory using
`--source-input`, `--freeze`, `--trial 1|2|3`, and `--out`. It refuses to replace
an existing trial. This local execution freeze requires the recorded native
binary; a different build needs its own explicit runtime provenance rather
than being relabeled as one of these archived executions. Offline audit of
the existing receipts does not load a native binary or neural models.

`trial-1`, `trial-2`, and `trial-3` retain distinct execution IDs, timestamps,
raw coordinate receipts, completion records, and complete officially scored
gzip artifacts. `summary.json` records all trial and aggregate scores;
`source-count-diagnostic.json` is separate. Every attempted real run completed;
there are no discarded candidates, failed benchmark attempts, or selected
best-run headlines in this native transfer.

A subsequent explicitly authorized frozen hybrid transfer, if performed,
belongs in `hybrid-transfer/`. It must disclose that these native outcomes are
already known and retain its own pre-query freeze and all results.
