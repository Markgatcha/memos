# Publication recommendation

Checked against MemOS main commit
`aa01c7e9efddf81a2b0ab75747315ca7431a7ebc` on 2026-12-10.

The [submission rules](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/benchmark-leaderboard.md)
say one JSON file per system per track. They show a single configuration's
metrics in each manifest, require mean and standard deviation over at least
three runs, require public per-question results, and require a reproduction
command that works from a clean clone. They do not explicitly define how
multiple configurations of one system should get separate formal rows.

The table displays Hit first and all-evidence second, but the written rules
do not explicitly establish a universal sort key or a single overall
winner. The proposed JSON schema is still absent at this pinned commit;
[issue83](https://github.com/Markgatcha/memos/issues/83) remains open and tracks
its implementation. Consequently, acceptance of multiple variant rows is
an upstream review decision, not a property of a currently available schema.

## Recommended presentation

Use **AI-Memory-Book native session retrieval** as the proposed headline
configuration for this LongMemEval-S measurement, reporting all of its own
metrics together: 99.8% Hit, 97.97% evidence recall, and 95.6% all-evidence.
Describe it accurately as the unchanged baseline measured alongside the
candidate. It was not selected by first80 development and is not a newly
tuned held-out improvement.

Publish **AI-Memory-Book optional lexical session retrieval** as a separately
labeled configuration in the same artifact package and comparison table,
with its complete results: 99.6% Hit, 98.2667% evidence recall, and 96.6%
all-evidence. This was the first80 dev-selected, then frozen candidate.
Preserve both sets of per-question receipts and exact source code.

If maintainers permit two formal variant rows, use unambiguous configuration
labels and separate manifests. If they accept only one row per system and
track, keep the native result as the proposed entry and the optional ranker
as a documented secondary experiment. Do not silently overwrite an existing
LoCoMo submission with a LongMemEval-S result; the datasets and protocols
must remain separately labeled even though both are Track A.

Never present native Hit99.8% and lexical all-evidence96.6% as though a single
configuration achieved both. Do not claim every metric beats the reference:
the lexical macro evidence recall is0.03 percentage points below the
published98.2967%, and native all-evidence is0.8 points below the published
96.4%. These are local measurements awaiting upstream acceptance, not an
official first-place ranking.

## Disclosure checklist for the concrete manifest

- Track `retrieval`, dataset `longmemeval-s`, split `full-500`, K20.
- Pinned original data SHA from `dataset.json`; include all500, including30
  abstention examples. Minimum distinct session corpus39 exceeds20.
- Three fresh runs, measured mean/std; all ranking hashes are recorded.
- `embedder`, `reader_model`, `judge_model`, `judge_prompt_sha256`: null.
- Ingestion is original role/content with one page per original session;
  constant title and task title; no LLM ingestion or generated summaries.
- Native source `856775d4e0d7fde81fb7ccc922b9922dff2cdd7f`, version0.13.0,
  `MEMORY_BOOK_TEXT_BACKEND=native`; frozen ranker and evaluator hashes.
- Native configuration discloses up to50 native page candidates followed
  by ordered deduplication and top20 distinct source sessions. Lexical
  configuration discloses its four exact score components and weights.
- `post_processing` should state ordered ID mapping/deduplication/top20,
  with no score editing. This is part of the frozen harness, not a later
  adjustment to outputs.
- Record measured hardware and runtime; set unmeasured cost/token fields
  to null. Shared-host time is not a cross-system performance comparison.
- Note first80 selection, its two-type composition, the remaining420
  frozen evaluation, and full500's inclusion of the80 development examples.
- Publish small source/receipts/measurement artifacts and a clean-clone
  command. Fetch the77.9 MB original gzip via the pinned verified downloader
  rather than checking the dataset into the submission.

No remote repository, issue, comment, review, PR, or leaderboard was changed
by this evaluation task.
