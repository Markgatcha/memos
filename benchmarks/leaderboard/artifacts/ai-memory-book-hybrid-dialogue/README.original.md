# Frozen hybrid dialogue retrieval replay

Across all three fresh hosted trials, the frozen hybrid averages **88.7319%
Hit@10, 83.3361% macro evidence recall and 78.3216% all-evidence recall**.
Sample standard deviations are 0.0771, 0.0715 and 0.0771 percentage points.
Every trial passes the frozen full-corpus non-regression rule; the first trial
ties its baseline on all-evidence recall. See [REPORT.md](REPORT.md) and
[three-trial-verification.json](three-trial-verification.json) for all values.

**The exposed conversations 2–9 lose all-evidence recall in all three trials.**
Adversarial and single-hop all-evidence scores also decline. The full result
includes the development subset. These qualifications accompany the higher
full-corpus means; this is not a hidden-holdout or accepted-rank claim.

The artifact bundle is published before the manifest update. The active
LoCoMo JSON manifest identifies the selected result and immutable artifact
revision; `previous-valid-manifest.json` and the old neural bundle preserve
the preceding 88.0928% Hit@10 result.

## One command from a clean clone

From a MemOS checkout containing this directory:

```bash
bash benchmarks/leaderboard/artifacts/ai-memory-book-hybrid-dialogue/reproduce.sh
```

Prerequisites are Python 3.12, Node.js 24, Git, a C compiler, and access to
GitHub, PyPI and Hugging Face. `PYTHON312` may name a Python 3.12 executable,
including one whose path contains spaces. `CC` may select the compiler; the
default prefers `gcc`, then `cc`.

The command sparsely checks out the immutable experiment, native core and
MemOS inputs; installs the pinned numerical runtime in an isolated virtual
environment; downloads both models into a generated work directory; verifies
their bytes and every frozen runtime source file; and performs **three fresh
complete inference trials**. It then independently rescores every raw row with
the unchanged MemOS scorer and reports means and sample standard deviations.

This package contains no model weights or full dataset text. No model API or
paid credential is required. Setup downloads and compilation are not included
in recorded search latency. All model files remain in `WORK/model-cache/`.

```bash
# Change generated locations; the result directory must not exist.
bash benchmarks/leaderboard/artifacts/ai-memory-book-hybrid-dialogue/reproduce.sh \
  --work-dir /absolute/path/to/hybrid-work \
  --output /absolute/path/to/new-results

# Prepare/check the runtime and model hashes, without model inference.
bash benchmarks/leaderboard/artifacts/ai-memory-book-hybrid-dialogue/reproduce.sh \
  --work-dir /absolute/path/to/hybrid-work --verify-only
```

`--trials N` accepts at least three and retains every requested trial. Reused
work directories must carry this bootstrap's ownership record and matching
pins. Source or model mismatches fail without replacing those files. A lock
prevents concurrent use of one work directory. Output, input and reference
artifact aliases are rejected. A failed replay leaves its partial output for
diagnosis; choose a fresh output path on the next attempt.

## Offline verification of archived results

Offline verification makes no model calls and does not need ONNX, NumPy,
tokenizers, the native extension or model weights. It needs Python 3.12,
Node.js 24, and already available pinned experiment and MemOS checkouts.

```bash
python3.12 benchmarks/leaderboard/artifacts/ai-memory-book-hybrid-dialogue/compare_repeats.py \
  --source /absolute/path/to/experiment-at-653dce2 \
  --memos /absolute/path/to/memos-at-aa01c7e \
  --output /absolute/path/to/fresh-verification \
  /absolute/path/to/trial-1 \
  /absolute/path/to/trial-2 \
  /absolute/path/to/trial-3
```

A trial directory contains `source-receipts.json` and `results/measurement.json`
plus the complete `baseline-questions.jsonl` and `hybrid-questions.jsonl` under
`results/`. An enclosing directory with those files under `complete/` is also
accepted. Original shard receipts may be retained alongside `complete/`.

The verifier reconstructs the original shard rows from the complete files,
requires their hashes to match every original shard, runs the **unchanged
frozen aggregator**, and checks the recorded scores against its result.
It requires 1,986 unique questions, 1,982 scoreable questions, all ten
conversations, source membership, unchanged gold/category fields, distinct
top-ten IDs, consistent models and source pins, and distinct execution IDs.
Every requested sequential trial must be supplied; partial or duplicated
trials are rejected. Baseline scores and rankings may vary across hardware.

The final `three-trial-verification.json` includes all measured values,
sample standard deviations (`n-1`), paired gains/losses, category and subset
results, ranking differences, and the frozen non-regression gate. Successful
verification establishes receipt consistency; it does not automatically
promote a candidate or claim an accepted leaderboard rank.

## Frozen scientific inputs

| Component | Immutable revision |
| --- | --- |
| Experiment and full replay | `653dce2fc023fadbf422fb77e62c09f6017edc17` |
| AI-Memory-Book 0.13.0 native core | `856775d4e0d7fde81fb7ccc922b9922dff2cdd7f` |
| MemOS dataset and scorer | `aa01c7e9efddf81a2b0ab75747315ca7431a7ebc` |
| Hybrid freeze SHA-256 | `4507d22393a20ce7401e81186c464161d34bdebb0213c0cf2be8c37b1593b16a` |

`hybrid-freeze.json` binds eight ranking/harness files, 32 core source files,
the data and scorer hashes, both models, and the complete development artifact
inventory. The experiment is fetched with its original path layout intact.
No frozen scientific file is rewritten by this package.

The model runtime is ONNX Runtime 1.24.3, tokenizers 0.22.2 and NumPy 2.4.3.
The frozen cross-encoder uses two inference threads; the semantic encoder uses
one. The candidate unions at most forty lexical and forty semantic source
turns, preserves the baseline's first five results, and fills the remaining
slots using the frozen cross-encoder mixture. Returned slots remain individual
original utterances. Answers, evidence IDs, categories and question IDs do not
enter the retrieval worker.

The full development history, including rejected candidates and compressed
fresh features, is retained at the immutable experiment commit and referenced
by `development-ledger.json`. This round selected on conversations 0–1 after
all public conversations had been exposed in earlier rounds. Conversations
2–9 are a regression subset, not a new hidden holdout.

## Timing and promotion

The shared-quality replay measures the candidate search and reconstructs the
baseline ranking from its separately preserved first-forty model batches.
**Baseline latency is unmeasured and remains null.** These receipts cannot
establish a comparative baseline speed claim.

Five hosted conversation-pair shards constitute one complete trial; fifteen
shards across the three runs constitute three trials. Hosted shards may use
different CPU models. Complete-trial p50 latency is computed from all 1,986
candidate search timings; the cost summary averages the three trial p50s,
not the shard medians. Indexing seconds are summed across a trial's workers;
model loading is reported separately. A serial local reproduction records its
own costs rather than impersonating the hosted hardware.

Promotion requires review of all three complete audited trials against the
frozen non-regression rule, losses, category/subset changes and added cost.
An equality is reported as an equality. The existing valid submission remains
available throughout. See `REPORT.md` for the publication checklist and
`NOTICE.md` for attribution.

## What was actually validated

A real clean sparse `--verify-only` bootstrap and both CPU model-session
initializations passed, without queries. The strict offline CLI independently
rescored all three actual hosted trials byte-identically. Sixteen packaging
checks passed, including a serial-local receipt-shape fixture. Those checks
are not additional inference trials. The default command performing three
fresh **local** inference trials has not been run end to end. All measured
quality values above come from the three archived hosted executions.
