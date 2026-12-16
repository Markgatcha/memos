# Original LongMemEval-S: AI-Memory-Book retrieval measurement

This is a local, reproducible evaluation of the original 500-question
LongMemEval-S using MemOS's unchanged `evaluateQueryAtK` at **20 distinct
original session IDs**. It is not an official leaderboard position.

All three fresh runs completed for both methods. Their ranked session IDs
are identical across runs, and every reported quality metric has standard
deviation zero. The complete run times were 109.50, 116.38, and 120.21 seconds
for ingestion plus both retrieval methods, parsing, and scoring on this host.

## Frozen full-set result

| Method | Hit@20 | Evidence recall@20 | All-evidence recall@20 | MRR@20 |
|---|---:|---:|---:|---:|
| AI-Memory-Book native session retrieval | **99.8% (499/500)** | 97.9700% | 95.6% (478/500) | 92.0897% |
| AI-Memory-Book frozen optional lexical ranker | **99.6% (498/500)** | 98.2667% | **96.6% (483/500)** | 93.1669% |
| MemOS published reference | 99.4% (497/500) | **98.2967%** | 96.4% (482/500) | See reference artifact |

The optional ranker exceeds the published reference by one question on Hit
and one on all-evidence recall, while its mean evidence recall is **0.03
percentage points lower**. The native baseline retrieves at least one
evidence session for two more questions than the published reference, but
has lower complete-evidence retrieval. These are separate methods; their
best columns must not be combined into a single result.

Comparator source: [MemOS pinned original-S artifact](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/artifacts/longmemeval-s-full-500-retrieval.json).
This work did not independently rerun the comparator. Its published
embedding-assisted retrieval setup differs from this lexical setup.

## Dataset and scoring contract

- Original `xiaowu0162/longmemeval` revision
  `2ec2a557f339b6c0369619b1ed5793734cc87533`, file `longmemeval_s`.
- Uncompressed size: **278,025,796 bytes**.
- Uncompressed SHA-256:
  `08d8dad4be43ee2049a22ff5674eb86725d0ce5ff434cde2627e5e8e7e117894`.
- Downloaded directly into gzip: **77,871,488 bytes**. There is no
  uncompressed dataset file on disk.
- All 500 questions, including **30 `_abs` abstention examples**, contribute
  to retrieval metrics. Every question has nonempty evidence IDs.
- There are 39–66 distinct source sessions per question, so K=20 is always
  less than the corpus size.
- The scorer is a byte-identical copy of MemOS
  `scripts/lib/bench-metrics.ts` at commit
  `aa01c7e9efddf81a2b0ab75747315ca7431a7ebc`, SHA-256
  `b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8`.
- Deduplication preserves the first ranked occurrence of each original
  session ID. The top 20 distinct IDs are compared directly with the
  complete gold evidence set. No fuzzy matching or answer adjudication is
  used. Some queries return fewer than 20 matching sessions, without padding.

This is **retrieval only**. Embedding, reader, reranker model, and judge
model are all null. A high retrieval score does not demonstrate answer
accuracy or correct abstention behavior.

## Development and held-out evaluation

Before the first full run, development was limited to the first 80 examples
in the dataset's original order. Only these examples' labels were used to
compare 11 general configurations in `dev-configs.json`.

All 11 lexical configurations scored 100% on Hit, evidence recall, and
all-evidence recall in that prefix. The `personal` configuration was chosen
because it had the highest MRR: 94.4792%. The native baseline had 100% Hit,
99.6875% evidence recall, and 98.75% all-evidence recall.

`freeze.json` records the selected weights, source pins, and original code
hashes **before** the remaining 420 questions were read. Its bytes remain
unchanged. The current packaging verifies the immutable retrieval and
official scorer directly, and the original runner/scorer wrappers through
byte-identical copies in `historical-harness/`. `packaging-provenance.json`
separately hashes the current I/O and audit wrappers. The ranker and selected
weights were not changed after full-set results.

The prefix contains only `single-session-user` and `multi-session` types.
This is an important selection limitation; it is not a representative
random development sample. The full 500 result includes the 80 development
examples and is reported to match the published full-set protocol. On the
420 examples unseen until freeze:

| Method | Hit@20 | Evidence recall@20 | All-evidence recall@20 |
|---|---:|---:|---:|
| Native | 99.7619% (419/420) | 97.6429% | 95.0000% (399/420) |
| Optional lexical ranker | 99.5238% (418/420) | 97.9365% | 95.9524% (403/420) |

## What the engine receives

For each question, the harness creates a fresh in-memory MemoryBook and
passes only original session role/content messages, original session
dates, and the question text. Original benchmark session IDs are replaced
by neutral ordinal IDs before ingestion. Question IDs, question types,
answers, and evidence labels are not engine inputs. The harness maps
ordinal outputs back to original IDs afterward, outside retrieval.

Empty source sessions remain part of the corpus accounting but have no
indexable evidence and are not ingested. There is one MemoryBook page per
nonempty original session, with original source references. Titles and
task titles are the constant `Conversation`. No generated summaries,
answer hints, session ID semantics, or annotation-derived text are added.

### Native baseline

The baseline uses unchanged AI-Memory-Book 0.13.0, source commit
`856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`, with its native text backend:

```python
MemoryBook(':memory:', segmentation='session', cache_size=0)
book.recall(question, project='memory', use_cache=False,
            budget_chars=100000, limit=50,
            temporal='relevance', strategy='book')
```

The `recall` call returns up to 50 pages; these are mapped to original
session IDs and only the first 20 distinct IDs count. The value50 limits
returned pages, not the core engine's internal retrieval pools. No cache is reused across questions
or runs. Dates are stored as source metadata, with relevance ordering.

### Optional lexical ranker

`session_retrieval.py` is an opt-in module; the core source was not modified.
It uses MemoryBook's original session pages and Porter-stemmed FTS index,
plus an in-memory FTS table of the original individual messages.

General English stop words are removed from the query, then exact surface
tokens are deduplicated. Each remaining token is matched through SQLite
Porter stemming. Inflected forms with the same stem can therefore make
separate contributions when both surface forms occur in the query; this
method does not deduplicate by stem. For each query token, session inverse
document frequency is
`log(1 + (N - df + 0.5) / (df + 0.5))`. Four scores are computed for each
session:

1. Sum of the rarity weights of query terms found anywhere in the session.
2. Maximum concentration of rarity weights in a message and its neighbors.
   A term contributes its strongest nearby occurrence only, with weights
   1.0 at the message, 0.75 one message away, and 0.35 two messages away.
3. Sum of the rarity weights of terms found in original user messages.
4. SQLite BM25 over the full original session body.

Each component is normalized by its maximum across the current question's
corpus. The frozen combination weights are **0.25, 0.35, 0.20, and 0.20**.
Equal scores break by source ordinal. Sessions with zero combined score
are not returned. No category-specific templates or benchmark-specific
entity rules are used. The lexical candidate does not use dates to alter
ranking and does not train a model.

## Artifacts and reproduction

`ai-memory-book-longmemeval-s-retrieval.json` is the proposed native manifest
draft. Its artifact URL and command assume the dataset-specific directory
`benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s` on the existing
submission branch. It is not a record of an accepted or published row.

`measurement.json` contains all complete runs, category breakdowns,
held-out metrics, abstention-example retrieval, timing, ranking hashes,
and across-run standard deviations. `full-N.jsonl.gz` contains every
question's evidence IDs and ranked returned IDs for both methods.
`dev-1-features.jsonl.gz` preserves the numerical development features.
`source-hashes.json` records the actual installed Python/native source and
runtime environment.

From a clean MemOS checkout containing this artifact directory, install
`bash`, `git`, `uv`, Python3, a C compiler, and Node24 or later, then run:

```bash
bash benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/reproduce.sh longmemeval-replay-output
```

This creates a fresh external directory, fetches the pinned public core
commit, creates its own Python3.12 environment, builds the native extension,
verifies portable source and packaging hashes, downloads the exact pinned
dataset, runs three repetitions, and compares every complete source/ranking
receipt and metric slice to the committed reference. It uses no model API or
credentials. It preserves an explicit `CC` and uses `cc` when `CC` is unset.
Python3 is required for the initial path guard; `LME_BOOTSTRAP_PYTHON` can
select that interpreter. The newly created environment runs the benchmark.

If a native environment at the exact pinned core source is already installed:

```bash
LME_PYTHON=/absolute/path/to/venv/bin/python bash benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/replay.sh longmemeval-replay-output
```

Both commands require a new output directory outside the committed artifact
package. Existing outputs are refused, including symlink aliases. Source
verification and result generation never write into the reference directory.
The output contains `full-1.jsonl.gz` through `full-3.jsonl.gz`, their scores,
a runtime receipt, and a new `measurement.json`. The summarizer receives those
three explicit filenames; other files are not implicitly included.

Optionally set `LME_DATA_FILE=/absolute/path/to/longmemeval_s.json.gz` to reuse
a cached gzip. Every run verifies its uncompressed byte count and SHA-256.
Without that variable the downloader streams into a unique temporary gzip,
validates it, and publishes it atomically without replacing an existing file.
Completed run files are also staged and published without overwrite only
after question-count validation and official scoring succeed. A failed run
has no newly published raw receipt.

The current packaging changes are separately recorded in
`packaging-provenance.json` and tested in `packaging-validation.json`.
`historical-harness/run.py.txt` and `historical-harness/score.mjs.txt` retain
the exact pre-evaluation wrapper bytes named in the original freeze. These
archived wrappers document provenance; use the current commands above for
safe reproduction. No historical receipt or measurement was rewritten.

The December 11 CLI correction also supports replay through a symlinked
checkout. The summarizer compares canonical entry paths so Node's module
resolution cannot silently skip summary generation. The regression check
uses three copied historical receipts and checks exact metric/ranking
agreement, normal and symlinked paths, invalid arguments, and import behavior:

```bash
python3 -B benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/summarize_cli_tests.py \
  --work-dir /absolute/path/to/external-test-scratch
```

All four checks pass; `packaging-audit/symlink-cli-20261211.json` retains the
two reproduced failures before the fix and the passing result after it. This
is packaging regression evidence, with no new retrieval or model inference.

### Completed fresh bootstrap verification

The pinned wrapper was executed against MemOS artifact commit
`d3912fd6196e42157b0f36a51a897d841d2c40ed`, fetching and building the original
core and downloading the pinned original dataset again. Three additional
full runs completed in **119.70, 110.96, and 107.85 seconds**, with a total
successful bootstrap duration of **388.411 seconds**. Every source/label
field and both ranked ID lists matched the published artifacts for all
1,500 query records; all quality metrics and ranking hashes matched.

The initial attempt stopped before evaluation because this host's Python
configuration requested an unavailable `clang`. That failed attempt is
preserved in `bootstrap-initial-failure.log`. A fresh retry with
`CC=/usr/bin/gcc` succeeded; `bootstrap-success.log` and
`bootstrap-verification.json` preserve its checks and provenance. The
installed native binary identifies GCC14.2.0. On this host, `cc` and `gcc`
resolve to the same compiler binary, so the subsequent default-compiler
packaging fix does not change the tested compiler or frozen algorithm.

The verified environment used Python3.12.16, SQLite3.53.1, Node24.22.3,
uv0.13.13, and setuptools84.2.1. This is **source-pinned reproduction with a
recorded runtime**, rather than a fully locked dependency environment:
Python patch/distribution, uv, and isolated build tooling can vary on
another host. The bootstrap verifies the frozen source and exact returned
rankings on that host. No ranker, scorer, selected weights, or source/data
freeze was changed by the compiler-default update.

`verify.py` uses explicit exceptions, so source and native-backend checks
remain active under `python -O` or `PYTHONOPTIMIZE`. It checks the32 portable
Python/C source files and the separate original/frozen/packaging hashes. It
only creates a runtime receipt when given a new explicit `--output` path;
platform-specific compiled binaries are recorded rather than required to
match a different host's binary hash.

The successful bootstrap above used the historical packaging at its stated
commit. The later packaging safety fixes are covered by targeted regression
checks and rescoring of the unchanged historical receipts; they are not
claimed as another independent dataset or another fresh full bootstrap.

Fresh repeat runs verify deterministic rankings and numerical
repeatability. They do not create additional unseen examples or provide
independent statistical evidence. Local wall times are measured on a
shared host and should not be presented as cross-system speed benchmarks.

The downloaded 77.9 MB dataset is deliberately excluded from Git artifacts.
`download.py` fetches the pinned original and verifies its uncompressed
SHA-256. Keep raw source data separate from a public submission; publish
the scripts, freeze, small receipts, and measurement report.
