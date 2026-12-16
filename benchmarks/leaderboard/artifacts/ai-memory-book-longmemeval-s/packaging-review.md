# LongMemEval-S packaging review, 2026-12-10

This change addresses reproducibility and audit defects identified in
[MemOS PR129](https://github.com/Markgatcha/memos/pull/129). Each finding was
checked against the actual submitted code. It does not optimize retrieval,
change selected weights, change the official evaluator, or replace a
historical score. The reported native99.8% Hit/95.6% all-evidence and lexical
99.6% Hit/96.6% all-evidence remain separate complete configurations.

## Verified findings and corrections

| Finding | Correction | Targeted evidence |
|---|---|---|
| `replay.sh` wrote over reference receipts and measurement | Require a fresh directory outside the artifact tree; resolve code separately from outputs; compare the completed replay against immutable references | Existing/source/alias output paths are rejected; test snapshot checks no artifact bytes or files changed |
| `verify.py` and `check_replay.py` used removable Python assertions | Replace assertions with explicit exceptions; validate full source/ranking receipts as well as metrics | Optimized Python still verifies valid receipts and rejects metric/source mismatches |
| README commands depended on a private workspace layout | Provide commands relative to a clean MemOS checkout; bootstrap creates its own pinned environment | Shell syntax checks and independent CLI guard tests |
| Downloader used a shared `.part` path | Use a unique temporary gzip per attempt, streamed original SHA/size verification, and atomic no-clobber publication | Interrupted and wrong-hash downloads publish nothing; two simultaneous synthetic downloads safely share one verified cache |
| Runner truncated prior output before success | Reject prior outputs; stage each run; validate count and complete scoring before publishing; raw receipt is published last | Prior receipt remains byte-identical; short input and scoring failure leave no published results; complete synthetic transaction succeeds |
| Scorer could derive its output as its own input | Require `.jsonl.gz`, reject realpath/inode input aliases and existing destinations, publish JSON atomically | Wrong suffix and direct/hardlink aliases fail without changing the source |
| Summarizer included every stale `full-N` file | Take only explicit distinct completed run files, require consistent sources and500 unique questions/30 abstention examples | An invalid unrequested `full-4` is ignored; historical three-run metrics remain identical |
| Empty returned depth produced non-finite pooled precision | Explicit zero-denominator convention returns0, matching the upstream per-query evaluator | Synthetic zero-depth and empty-subset aggregation tests; serialized results remain finite |
| README claimed per-stem query deduplication | Describe the actual frozen surface-token deduplication followed by Porter matching | Retrieval module hash remains exactly the pre-evaluation value; no algorithm change |

The review discussions include
[reference writes](https://github.com/Markgatcha/memos/pull/129#discussion_r4869913602),
[optimization-mode replay validation](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948171),
[shared download temporary file](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948184),
[workspace-only commands](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948200),
[early run truncation](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948217),
[scorer aliasing](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948226),
[query deduplication wording](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948234),
[stale run inclusion](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948245),
[empty pooled precision](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948254),
and [optimization-mode source verification](https://github.com/Markgatcha/memos/pull/129#discussion_r4869948265).

## Provenance and preserved evidence

`freeze.json` remains byte-identical. Its historical runner and scorer-wrapper
hashes are fulfilled by exact archived source copies in `historical-harness/`.
`packaging-provenance.json` separately identifies the new packaging code.
It also hashes unchanged metadata and all historical result receipts.

The immutable retrieval module is
`cca3dbea71e7d9ff41d195d65cb04d3221640dbf98b2c73106bfe9714dec2f70`.
The unchanged official `bench-metrics.ts` is
`b057679e1e1b1376605f3ee3dd01b4881f134869fc70c4534469680546581dd8`.
The original freeze is
`3425e7d3206af46a7bf3e536356a66e9e584b5ecab082ec74a532c268ae36628`.
The historical measurement remains
`ab30e32a308268825039faafd26d6f1f3fd0da0b9d5b7e1f49ac294fd2213e8e`.

The native call requests at most50 returned pages. Neutral ordinals are
mapped to original IDs, deduplicated in rank order, and truncated to20
final distinct sessions.50 is not a bound on the core engine's internal
retrieval pools. There is exactly one indexed page per nonempty original
session occurrence, including distinct occurrences that share an original
ID; that ID is deduplicated only after retrieval.

The previously completed fresh network/install bootstrap remains documented
by `bootstrap-verification.json` and its failed/successful logs at the exact
published source commit used then. This review adds packaging tests and
rescoring equivalence; it does not re-label those checks as another fresh
full benchmark, another held-out sample, or a new best score.

## Re-running the packaging checks

With the pinned native environment and Node24 available, from a clean MemOS
checkout containing these artifacts:

```bash
PYTHONDONTWRITEBYTECODE=1 MEMORY_BOOK_TEXT_BACKEND=native /absolute/path/to/venv/bin/python benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/packaging_tests.py --work-dir longmemeval-packaging-checks --report longmemeval-packaging-checks/result.json
```

This suite uses synthetic failure/concurrency fixtures and rescores the
three committed receipt files. It performs no network download, no new
benchmark inference, and no configuration selection. The report path must
be new. `packaging-validation.json` records the observed results.

## Observed checks

All28 targeted cases passed:9 transaction/cache/historical-rescore checks and
19 independent synthetic CLI cases, with27 independent CLI invocations.
Valid controls accompanied the rejection cases. Normal Python, `-O`, and
`PYTHONOPTIMIZE=2` accepted valid source/ranking receipts and rejected modified
ones. The independent source snapshot covered19 unchanged production files.

The independent review initially omitted historical receipt placeholders
from its isolated fixture copy; the new verifier correctly rejected that
incomplete fixture. The fixture was completed with explicitly identified
synthetic hashes and all19 cases passed without a production-code change.
The initial failed attempt is preserved in the independent report and log.

`packaging-audit/` contains complete test receipts, the independent command
log, and its exact source archived as `independent-review.py.txt`. To reuse
that independent script, copy it outside the artifact directory and supply
its `--artifact`, `--python`, `--output`, and `--log` arguments as described by
`--help`. Its temporary synthetic copy is created beside the copied script.
These tests do not access original benchmark question rows. The separate
transaction/rescore suite does read the three already-published receipts
only to prove identical official metric output.
