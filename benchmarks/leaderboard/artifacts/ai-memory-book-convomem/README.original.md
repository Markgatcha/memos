# AI-Memory-Book: ConvoMem retrieval replay

This bundle preserves **three native trials and three untuned hybrid transfer
trials** on the complete public ConvoMem 525-question sample. The hybrid is the
better tested variant here: **89.6641% Hit@10, 87.9845% macro evidence recall@10,
86.3049% all-evidence recall@10**. It remains below the published reference
**90.9561% / 89.4057% / 87.8553%**. This is a reproducible submission, with no
claim of an accepted leaderboard rank or first place.

The artifact bundle is published before the manifest update. The active JSON
manifest identifies the selected result and immutable artifact revision. Both
native and hybrid histories remain in this bundle; no previous dataset entry
or older LoCoMo artifact is replaced by these files.

## Results and cost

| Metric at 10 | Native: mean of three | Hybrid: mean of three | Hybrid gain over native | Published reference |
|---|---:|---:|---:|---:|
| Hit | 88.8889% | **89.6641%** | +0.7752 pp | 90.9561% |
| Macro evidence recall | 87.3385% | **87.9845%** | +0.6460 pp | 89.4057% |
| All-evidence recall | 85.7881% | **86.3049%** | +0.5168 pp | 87.8553% |

All three hybrid runs have identical ordered results and individual quality
scores. Sample standard deviations use `n-1`. The original JavaScript summary
retains a one-ULP mean difference and `1.3597399555105182e-16` macro-recall SD
roundoff; those fields are preserved, not normalized. This is repeatability on
one host, not independent data or a significance claim.

The improvement is modest: **347 versus 344 hit questions**, with 15 wins and
12 losses per run. Complete-evidence successes increase from 332 to 334.
Preference evidence regresses from 67.4699% to 63.8554%. Every loss and all six
full runs remain in the archive.

Hybrid full execution took **676.09 / 729.13 / 724.54 seconds**, compared with
3.19–3.67 seconds for native. Mean of the three hybrid full-trial query p50s is
**721.6513 ms**; mean of the three summed ingestion, embedding-index and source
audit durations is **351.0747 seconds**. The p50 is not a pooled percentile.
Trials 2 and 3 overlapped on the shared host, so these measurements do not
support a hardware-normalized speed comparison. Five local model assets total
151,448,294 bytes. Setup, downloads, model loading and offline scoring are
excluded from those two manifest cost fields. No paid model API, answer
generation or judge was used.

See [REPORT.md](REPORT.md), the unchanged
[hybrid experiment report](archived/hybrid/README.md),
[native report](archived/native/README.md) and
[independent audit](archived/hybrid/INDEPENDENT-AUDIT.md) for the complete
metrics, category regressions, cost breakdown and qualifications.

## Source, data and evaluation contract

| Component | Immutable identity |
|---|---|
| Scientific source, published before the first complete hybrid score | `Afloat16/AI-Memory-Book@7f0c51499cdb6cac509150d5272edbd6a1effa75` |
| Native core 0.13.0 | `856775d4e0d7fde81fb7ccc922b9922dff2cdd7f` |
| MemOS official scorer and historical reference | `Markgatcha/memos@aa01c7e9efddf81a2b0ab75747315ca7431a7ebc` |
| Salesforce/ConvoMem six source files | `e3e9b39115b02346824c70d349350de738f8be41` |
| Native original freeze SHA-256 | `894e94fde21b36823db8fcc7fd1b1695e8492d686990675dbf3002cb01e7ee32` |
| Hybrid original freeze SHA-256 | `7e26fd7ab6c30a689a1ed0f6d1911ca319a4dc18734f3610ae2134065f0f9597` |

All **525 inputs**, **138 empty-gold queries** and **24,696 original messages**
are retained. The unchanged official scorer excludes empty-gold queries from
recall aggregates, giving **387 scoreable questions**. A fresh store and fresh
semantic state are created per question, with a new process for each trial.
The worker receives only the question and ordered sessions of speaker/text
messages. Gold, answers, source IDs, categories, person IDs, scenarios and
evidence flags stay outside the inference input.

One returned item maps to one original message. The predeclared budget is
`min(10,max(0,N-1))`, where `N` is the original source-message count. No padding,
source deduplication or case removal is used. The 29 small-corpus inputs remain
present; 14 are scoreable. The published reference exceeds this cap on 24 rows,
so the comparison is not equal-budget. All systems reach 100% on the 14
scoreable small cases; the remaining reference gap is in `N > 10`.

All 525 published question IDs/order and gold-ID arrays match. Historical
`user_evidence` source bytes also match. The historical artifact lacks text
hashes for the other five files, so historical text-byte equality for them
cannot be established from that artifact. All six current raw files are pinned
by size and SHA-256. The old published artifact retained 525 inputs while the
current pinned harness skips empty-gold ingestion; this replay preserves the
published artifact's scope and uses its unchanged metric module.

This public sample was already exposed through native results before the
hybrid transfer. It is a known regression set. There was **no ConvoMem tuning**:
the exact frozen LoCoMo selection uses 40 lexical plus 40 semantic candidates,
`context_mix=0.75`, `fusion_weight=0`, `protected=5`, `neighbor_penalty=0`.
The first hybrid trial had to meet all three native recall values before two
unchanged repeats were permitted. It passed, and both repeats are retained.

## Clean reproduction

Use Linux, Python **3.12**, Node **24**, Git and a working C compiler. Hybrid
setup installs ONNX Runtime `1.24.3`, tokenizers `0.22.2` and NumPy `2.4.3`.
The bootstrap uses sparse partial checkouts, verifies all source/model/input
hashes and builds the pinned native core. It downloads raw data and models to
the external work directory; it does not modify reference artifacts.

Start from the **immutable artifact revision** in the submission's
`artifacts_url`. Both this directory and its byte-pinned sibling setup helpers
are required. A sparse checkout can contain just these two directories:

```sh
git sparse-checkout set \
  benchmarks/leaderboard/artifacts/ai-memory-book-convomem \
  benchmarks/leaderboard/artifacts/ai-memory-book-hybrid-dialogue

bash benchmarks/leaderboard/artifacts/ai-memory-book-convomem/reproduce.sh \
  --work-dir /absolute/path/to/convomem-work \
  --output /absolute/path/to/new-convomem-results
```

The default `--route all` runs native three times, then hybrid trial 1 and,
only if the frozen native gate passes, two unchanged hybrid repeats. Local
repeats are sequential. `--route native` or `--route hybrid` selects a single
protocol. A failed hybrid gate produces a one-trial summary and stops; partial
or failed attempts retain their logs and files and cannot be represented as a
completed three-trial result. An existing output directory is rejected.

For setup and provenance verification with **zero queries**, add `--verify-only`:

```sh
bash benchmarks/leaderboard/artifacts/ai-memory-book-convomem/reproduce.sh \
  --work-dir /absolute/path/to/convomem-work \
  --output /absolute/path/to/new-preflight \
  --verify-only
```

The first command with native and hybrid inference was **not** rerun end to end
for packaging. Actual validation consists of a clean native-only setup and
zero-query preflight, a prepared native/hybrid runtime preflight, all six
archived trials rescored through the unchanged scorers, and the offline guards.
The original six measured trials remain the quality evidence.

### Rebuilt binary identity

The original freezes bind the original compiled native binary. Rebuilding
from identical source may produce different binary bytes. The bootstrap
therefore retains both original freezes and creates separate local execution
freezes before any query. Only binary identity and permitted full interpreter
version metadata change; all scientific source, model, input, selection,
thread, evaluator and reference fields remain unchanged.

Generated `execution-provenance.json` records the actual local runtime and
both original/local freeze hashes. Fresh worker `started.json` and
`completion.json` records identify the new executions. Original archived
receipts are never rebound to a local freeze.

Each route has a separate repository-layout mirror containing byte-identical
frozen workers and scorers. The hybrid mirror preserves the original native
freeze and reference results. Its continuation gate still compares against
that preserved native baseline, even when a fresh native replay is also run.
This prevents a runtime adaptation from silently changing the experiment's
declared comparison.

### Offline verification

After setup, the work directory contains the pinned source checkout and input
cache. No native module, neural packages or models are needed to rescore the
archive; Python 3.12 and Node 24 suffice:

```sh
python3.12 benchmarks/leaderboard/artifacts/ai-memory-book-convomem/audit_archived.py \
  --source /absolute/path/to/convomem-work/source \
  --cache /absolute/path/to/convomem-work/inputs \
  --output /absolute/path/to/new-offline-verification
```

The auditor creates original-freeze mirrors, validates complete populations,
input/source/raw-receipt hashes and execution identities, runs the unchanged
official scoring path, and compares complete scored content and summaries.
It also records whether compressed bytes are identical; compression-library
differences may alter gzip bytes, but never the required decompressed scores.
Our six archive rescoring outputs were byte-identical.

To reuse verified existing resources without writes to them, supply
`--prepared --source SOURCE --memos MEMOS --python PYTHON --input-cache CACHE`;
hybrid additionally requires `--model-root MODELS`. The source checkout must
be at the exact scientific commit. The model cache must already contain the
original two model families and manifest. A work directory inside any supplied
read-only source/cache/model path, output aliases and managed symlinks are
rejected before writes.

## Evidence map and licenses

| Path | Contents |
|---|---|
| `freezes/`, `protocols/` | Both original immutable experiments and continuation rules |
| `source-manifest.json`, `input-preflight.json` | Six-file provenance, exact input split and published question/gold parity |
| `archived/native/` | Three full native raw/scored runs, original summary, report and controls |
| `archived/hybrid/` | All three full hybrid runs, original scores/audits/logs, final report and independent verification |
| `validation/` | Actual packaging preflights, local binding examples, all-six offline rescore and guard controls; zero new inference |
| `reproduction-pins.json` | Exact source/core/data/setup dependency identities |
| `package-files.json` | File inventory with byte counts and SHA-256 values, excluding only the inventory itself |

Frozen scientific code is fetched from its immutable source commit; the final
reports and all raw/derived receipts are vendored here. No later root report
commit is required to reproduce or verify these artifacts. The two setup
helper files are hash-pinned from the sibling bundle published at
`Afloat16/memos@3a6d21097fe7303fe6506f910199a19c5eddb61a`.

See [NOTICE.md](NOTICE.md) for attribution. ConvoMem is CC-BY-NC-4.0; raw
conversations and model weights are downloaded rather than vendored. AI-Memory-
Book and MemOS code are MIT licensed, and both pinned model families identify
Apache-2.0 licenses.
