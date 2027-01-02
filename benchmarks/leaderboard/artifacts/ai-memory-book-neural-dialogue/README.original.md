# Frozen AI-Memory-Book dialogue retrieval replay

The local neural route is the selected quality candidate. Across all three fresh
CI trials on 1,986 LoCoMo questions, its mean is **88.0928% Hit@10, 82.8773%
evidence recall, 78.2375% all-evidence recall, and 26.2411% multi-hop
all-evidence recall**. Sample standard deviations are respectively 0, 0.0180,
0.0291, and 0 percentage points. All three completed trials contribute to the
headline, including the run with different rankings. The original MemOS scorer
excludes four questions with empty evidence lists from recall metrics, so the
reported recall denominator is 1,982. See `REPORT.md` and `route-comparison.json`
for controls, held-out results, runtime costs, and repeat evidence.

## One command from a clean clone

From a MemOS clone containing this artifact:

```bash
bash benchmarks/leaderboard/artifacts/ai-memory-book-neural-dialogue/reproduce.sh
```

From this directory directly, run `bash reproduce.sh`.

Prerequisites are Python 3.12, Node.js 24 or newer, Git, and a C compiler.
`PYTHON312` may name a Python 3.12 executable. The compiler defaults to `cc`;
an explicitly supplied `CC` is preserved.

The command creates a private work directory, sparsely checks out the pinned
native core and MemOS inputs, creates a Python 3.12 virtual environment, forces
a native extension build, installs the pinned ONNX runtime, fetches model assets
from an immutable revision, verifies their hashes, and performs **three fresh
complete inference trials**. It then runs the unchanged independent audit and
reports observed means and sample standard deviations from the actual trials.

Model weights and full dataset text are fetched during reproduction and are not
committed here. No paid API or model-service credentials are required. Read
`NOTICE.md` for the LoCoMo CC BY-NC 4.0 attribution and model provenance.

Useful options:

```bash
bash reproduce.sh --work-dir /absolute/path/to/work --output /absolute/path/to/new-results
bash reproduce.sh --trials 1
bash reproduce.sh --verify-only
bash reproduce.sh --route lexical --trials 3
```

A complete neural run took 17–32 minutes on the observed CPU environments;
median query latency ranged from 0.5 to 1.0 seconds. Three serial runs require
correspondingly longer. Output directories must be
fresh. Existing pinned checkouts can be reused only while their tracked files
remain unchanged. A different revision or modified checkout is rejected.

For an already prepared runtime, the portable internal helper accepts explicit
paths and avoids setup or downloads:

```bash
/path/to/venv/bin/python reproduce.py \
  --memos /path/to/pinned/memos \
  --output /path/to/new-results \
  --route neural --trials 3
```

Use `--core /path/to/already-built/core` only for a native source checkout.
When the pinned core is installed in the selected interpreter, omit `--core`.

## Frozen routes

`baseline.py` is the previous context adapter. `dialogue.py` is the separately
frozen lexical experiment: it improves overall retrieval but reduces multi-hop
all-evidence recall. Its complete three-trial comparison remains in
`full-lexical-repeat3/` and is not presented as an unqualified improvement.

`neural_dialogue.py` generates its own fixed forty-candidate pool and combines
raw-utterance and neighboring-context model logits with lexical scores. It does
not wrap `dialogue.py`. Each returned slot resolves to exactly one unchanged
source utterance; neighboring text influences ranking only.

Retrieval receives raw speaker/text sessions and question strings. Dates,
image captions, generated summaries, answers, evidence IDs, category labels,
and query identifiers remain outside the retrieval process. The scorer checks
at most ten unique original utterances per question.

## Development record and integrity

Only conversations 0–1 were used for development, before the selected source
hashes were frozen. `iteration-scores.jsonl` preserves all 213 evaluation
entries, including negative trials; `candidate.py`, the configuration grids,
and the cached development-only model features preserve the experimental work.
No raw conversation or question text is included in those feature caches.

`lexical-freeze.json` and `neural-freeze.json` predate the full test.
`neural-execution-proof.json` records observed fresh execution checkpoints.
Neither selected retrieval source was retuned after held-out results were read.

The development model features were produced in eighty-candidate batches and
then restricted to forty candidates for budget selection. Actual fresh
forty-candidate inference changed five development rank orders, while aggregate
Hit, recall, all-evidence, and MRR stayed identical. All full reports and repeat
comparisons use fresh inference, not those cached development logits.

`compare_repeats.py` requires at least three complete, distinct per-question
records with matching source hashes. It retains all supplied trials and
explicitly reports ranking or metric differences; it does not infer zero
variance from successful jobs or average only passing subsets.

`core-wrapper.sh.in` is an optional core-repository wrapper template. The parent
maintainer must replace `__MEMOS_COMMIT__` with the reviewed artifact commit.

## Repeat evidence and packaging validation

`neural-three-ci-verification.json` is the headline summary. The separate
`neural-all-four-verification.json` includes the earlier local full run as well.
`neural-rank-differences.json` records each CI comparison with that local run.
Two CI runs match the local ranking hash exactly; the third changes 1,107
ordered top-ten lists and six retrieved-evidence counts. Different CPU models
were observed, but this comparison does not identify the cause. Reproduction
checks input/source integrity and recomputes scores; it does not require a
new neural run to match a single preferred ranking hash.

`bootstrap-validation.json` records a successful fresh pinned checkout and native
build with locally cached model/dependency assets. This was a packaging preflight,
not an extra full inference trial. `packaging-guard-checks.json` records rejection
of reference-directory writes, incomplete or duplicated repeat inputs, existing
aggregate outputs, and an unfilled core-wrapper pin, including checks under
`PYTHONOPTIMIZE=1`. A hosted clean bootstrap preflight is tracked separately.

The portable wrapper invokes the unchanged historical replay once per trial,
then independently audits each explicit run directory and aggregates all
requested runs. This retains its frozen bytes while avoiding the historical
multi-trial rank-equality assertion. An orchestration fixture test supplied the
three saved CI receipts only at that subprocess boundary; the real input/hash
checks, independent audits, and variable-score aggregation passed. It performed
no new inference and contributes no new quality measurement.
