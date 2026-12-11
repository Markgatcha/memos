# AI-Memory-Book: ConvoMem context .25

The selected policy reproduced **91.731266% Hit@10, 90.697674% evidence recall@10,
and 89.664083% all-evidence recall@10** in three complete fresh executions.
Every ordered result list matched across those three executions. This directory
preserves the full experiment, every development candidate and the rejected
performance experiments. It does not establish an accepted leaderboard rank.

**Validation status:** all three original frozen trials and their independent
audit pass. A separate newly built runtime has completed all 525 inputs; its
fixed validator and independent audit confirm every ordered output and every
official quality field equals each original trial. This new run is recorded
separately and is not included in the three-trial mean. The previous manifests
and all older artifact directories remain preserved in immutable history.

## Result and scope

| Preserved result | Hit@10 | Evidence recall@10 | All-evidence recall@10 |
|---|---:|---:|---:|
| Native reference | 88.888889% | 87.338501% | 85.788114% |
| Previous frozen hybrid | 89.664083% | 87.984496% | 86.304910% |
| Published reference snapshot | 90.956072% | 89.405685% | 87.855297% |
| Context .25, three complete trials | **91.731266%** | **90.697674%** | **89.664083%** |
| Sample standard deviation across the three trials | 0.000000 pp | 0.000000 pp | 0.000000 pp |

The gains over the previous hybrid are 2.067183, 2.713178 and 3.359173 percentage
points respectively. Against the preserved published snapshot, the differences
are 0.775194, 1.291990 and 1.808786 points. Deterministic repeats establish observed
execution repeatability; they are not independent datasets or evidence of zero
generalization uncertainty.

All **525 inputs and 24,696 original source messages** remain. Recall uses the
unchanged official convention of **387 scoreable questions and 138 empty-gold
questions**. The cap remains `min(10,max(0,N-1))` for each question. The preserved
published reference contains 24 rows exceeding that stricter cap. The reference
is a historical snapshot, not a newly verified current leaderboard position.
Historical text hashes are absent for five of its six files, so complete
historical source-byte identity cannot be established.
The complete original score objects, all categories, rank-sensitive metrics,
latencies and every per-question result are in the lossless evidence package.

Only context mixing changed, from .75 to .25. For candidates beyond the protected
prefix, this means .75 weight for the original message logit and .25 for its
adjacent-turn context. Dense candidates remain 40, the protected prefix remains
5, and fusion and neighbor penalties remain zero. Original source text, model
files, token windows, inference batches and the scorer remain fixed.

Selection used one shared feature pass over 105 predeclared development inputs
and seven fixed policies (control plus six alternatives). Every regression, tie
and selected result is retained. All 525 inputs had been publicly exposed in
earlier rounds; the remaining 420 examples are historical regression diagnostics,
not an unseen test set. One multi-evidence question loses an evidence unit against
the prior hybrid; all losses remain in the complete audit. Implicit-connection
complete recall remains 50%, and some category rank-sensitive metrics decline.
All 525 first-five output prefixes and the complete at-five metric objects match
the previous hybrid in every trial. Trial 2 and trial 3
overlap on the same host, so their timings do not support a controlled speed claim.
The two rejected performance proposals remain archived with plans, code and raw
screening results.

See the byte-identical [full scientific report](readable/benchmarks/reports/round5-20261211/convomem-quality/FULL-RESULTS.md)
and [predeclared experiment](readable/benchmarks/reports/round5-20261211/convomem-quality/plan.json).

## Separate immutable identities

| Role | Immutable identity |
|---|---|
| Scientific source used for the three original trials | [`33b2dd402067dbedc42658830634a81fb6a18f99`](https://github.com/Afloat16/AI-Memory-Book/tree/33b2dd402067dbedc42658830634a81fb6a18f99) |
| Earlier development source base | `e62b3014f606049ecd03352148d3f3440e8bfcf8` |
| Separate portable harness and all three archived references | [`8916d41abbe2022cbfa9bc631e580a66fbb230b9`](https://github.com/Afloat16/AI-Memory-Book/tree/8916d41abbe2022cbfa9bc631e580a66fbb230b9) |
| Original full-freeze SHA-256 | `5bb2a941570d6f6a914fc8b663205eebd62b43c501c1069d8350282bb201384c` |
| Separate portable-freeze SHA-256 | `39b2c2309188dc437617f9ea34c637e6674ed1b69d98240e22ee37ca16672f6e` |
| Three-trial independent audit SHA-256 | `b983f2962dc16f8382c17333ffa3dd3d85c72d9fc3d92b47106c61f175129c6e` |
| Full original aggregate SHA-256 | `d9065898e189fac37a02987b1f984e4f08e4c0ec683b1190a6f869e525beb51e` |
| Common ordered-ranking SHA-256 | `5a22f479477008e1964a825de96a154f515ed71f64e26c902f4274672054db27` |
| Independent portable-result audit SHA-256 | `b2908b168269da2983381468db5866bd2234159e5637f25c1000a32e53f31379` |

The new bootstrap calls the published portable runner and validator unchanged.
It never replaces runtime values in the original full freeze. A newly built
native extension may differ from the original binary. Actual Python, native,
installed package, CPU, ONNX and environment fingerprints are recorded separately,
including explicit differences from the original runtime. The new run is never
a fourth original frozen trial. Matching every ranking and official quality
field establishes observed parity on these public inputs; it does not prove
identical logits, behavior on unseen inputs, execution on another host, or a
controlled speed improvement.

The actual separate replay takes **707.145 seconds**, with one fresh environment
and a rebuilt native binary on the same host and Python build. The independent
audit rehashes all **1,300 installed files (120,165,761 bytes)**, all 32 core
source files and all five model files. It checks the original 87-file closure,
five portable helpers and all 16 original trial-reference files; then independently
reconstructs the entire scored result and validator audit with the original
metric module. All 525 ordered source-ID lists and all quality fields match
each of the three originals. The original freezes remain unchanged.

The [portable validation report](readable/benchmarks/reports/round5-20261211/convomem-quality/portable-validation/README.md)
explains the actual execution and limits. Runtime fingerprints, full raw output,
scored output, independent audit scripts, and retained audit/setup failures are
all reconstructed by the evidence index. There was no extra model inference in
the packaging, bootstrap preflight or independent offline audit. The new packaged
bootstrap has passed real prepared-mode source/model/runtime preflight with zero
queries; its full cold download/install/inference entrypoint has not separately
been executed end to end. The measured complete run uses the same pinned
portable runner and validator that the bootstrap invokes.

## Verify and inspect all evidence without model inference

The [readable index summary](evidence-index.json) binds the [complete inventory](evidence-index.full.json.gz),
which records every original path, byte length, SHA-256, Git blob, Git mode and
immutable per-file source URL. New scientific
and portable source files, unique freezes, plans and reports are also present
under `readable/`. Repeated result data and the complete original 87-file source
closure are preserved in `evidence.tar.gz`. The full inventory keeps one complete original-file identity per line, with
exactly the same raw JSON bytes as the preceding representation. The summary
has separate compressed and decompressed length/hash pins. The readable
[verifier](evidence.py) authenticates that summary, validates the compressed
payload before decoding, bounds the decoded length, verifies its raw hash, and
compares summary metadata with the complete unchanged index. No archived file is removed from the reconstruction.
Byte-identical reports retain their original source-relative links. Restore the
complete tree, or use each immutable source URL in the index, to follow links
to result files stored inside the archive.

From this directory:

```sh
python3.12 -B evidence.py --verify-only
python3.12 -B evidence.py --destination /absolute/existing-parent/new-context025-evidence
```

The destination must be new, outside the MemOS checkout, with an existing writable
parent. Restoration verifies all stored bytes before creating the destination,
accepts only indexed regular archive members, rejects aliases and traversal,
and refuses to overwrite existing paths. It restores the exact source-relative
layout and original modes. Readable Git checkout files are checked for their
owner executable bit, which is the mode distinction Git records; local umask
permissions do not change their identity. Archive members and restored copies
still require their exact indexed modes. The restored tree contains three full runs, all seven
development results, all independent audits, the earlier performance failures,
and the complete scientific closure. This tree is evidence; the runtime uses a
separate Git checkout with the pinned source closure, as required by the
original source verification.

The final package contains **160 original files (2,923,021 bytes)**. Its 38
source/protocol/report files remain readable; 122 data files are losslessly
stored in a 940,011-byte deterministic archive. The independent reconstruction
checks every original Git blob, SHA-256 and mode, and a second build produces
identical bytes for all 42 generated package files. All 18 bootstrap/restoration
contracts pass under Python optimization, including protected output paths,
read-only model/data mismatches and exact restoration. The earlier setup and
test-fixture failures remain in `validation/` alongside the final passing records.

The complete raw inventory can be printed with `python3 -c 'import gzip,pathlib; print(gzip.decompress(pathlib.Path("evidence-index.full.json.gz").read_bytes()).decode())'`
from this directory. The 14 additional index controls cover summary/payload
tampering, compressed truncation, raw size/hash mismatches and unexpected
payload paths; both complete restoration suites still pass. No source/protocol
content or scientific outcome is removed.

The [checkout-mode controls](validation/checkout-mode-verification.json) reproduce
the previous rejection under actual Git umasks `0002` and `0077`, then verify and
restore all 160 originals and complete zero-query prepared preflight. Incorrect
executable bits still fail before writes. Complete machine records are preserved.

The package is rebuilt deterministically with the readable `pack.py` from
scientific commit `33b2dd4`, harness commit `8916d41`, and final portable-evidence
commit [`b05c472e8bdfc3f58ad2df292a298e2596345bbc`](https://github.com/Afloat16/AI-Memory-Book/commit/b05c472e8bdfc3f58ad2df292a298e2596345bbc).
Previously frozen bytes are unchanged. The [packaging verification](validation/package-verification.json)
and [bootstrap controls](validation/bootstrap-controls.json) retain the checks.

## Reproduce from a clean clone

Requirements are Python 3.12, Node.js 24, Git, a C build toolchain and access to
the pinned public GitHub/Hugging Face assets and Python packages. The bootstrap
creates a private environment, installs the exact scientific source with native
support, and pins NumPy 2.4.3, ONNX Runtime 1.24.3, tokenizers 0.22.2 and tiktoken
0.12.0. Source and harness are separate Git checkouts at the two commits above.
Sparse paths materialize every frozen scientific file, the full core source and
package build inputs, plus the complete portable helper and all three references.
Unrelated historical report trees are omitted from these runtime checkouts.
Model and input caches supplied by the caller are read-only.

```sh
PYTHON312=python3.12 bash reproduce.sh \
  --work-dir /absolute/existing-parent/new-context025-work \
  --output /absolute/existing-parent/new-context025-run
```

With no explicit workspace, a fresh directory is created under the writable system
temporary directory. Explicit output/work paths are checked against the original
artifacts checkout, source/harness, input/model caches and runtime paths before
any preparation or query. Symlink aliases and existing targets are rejected.

The command executes exactly one separately labeled portable run over all 525
inputs, then imports the unchanged official metric module and compares every
ordered source-ID list and every official quality field against **each** of the
three archived trials. Both parity and differences are retained. There is no
candidate search, automatic repeat selection or modification of the original
evaluation denominator.

To prepare and verify without model loading or queries, add `--verify-only`.
It writes `bootstrap-preflight.json` and the complete installed-file fingerprint
in the fresh work directory. A later execution can reuse those prepared paths
with a **new** preparation workspace:

```sh
PYTHON312=python3.12 bash reproduce.sh --prepared \
  --source /absolute/prepared-work/source \
  --harness /absolute/prepared-work/harness \
  --python /absolute/prepared-work/venv/bin/python \
  --input-cache /absolute/prepared-work/inputs \
  --model-root /absolute/prepared-work/models \
  --work-dir /absolute/existing-parent/new-replay-work \
  --output /absolute/existing-parent/new-replay-results
```

Prepared mode requires all five explicit source/harness/runtime/input/model
arguments and performs no downloads or installation. Existing cache contents are
verified, never repaired or replaced. `--artifact /path/to/built-wheel.whl` may be
repeated to record available build artifacts; actual installed-file verification
always runs. The Python executable path keeps its virtual-environment semantics.
Failures retain the fresh workspace and any partial output/logs. Retry only with
fresh output/work paths; never delete an unfavorable run to replace it.

### Data and model pins

ConvoMem revision is `e3e9b39115b02346824c70d349350de738f8be41`. The source-only
input SHA-256 is `1a4292d7e4a419d84c4b3f3a5c120f7320e5efe5889024b1d2f70410cbfc31c8`;
the original source-manifest SHA-256 is
`95652a12670bbf16e3f5518981406529d7ad0327d58fde4efba693156f3f1ec6`.
The unchanged official input selection/scorer comes from MemOS commit
`aa01c7e9efddf81a2b0ab75747315ca7431a7ebc`.

The reranker is `cross-encoder/ms-marco-MiniLM-L6-v2` revision
`233902d25c440f23af6f7d6e94d2946bac0bee0a`; the embedding model is
`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` revision
`e8f8c211226b894fcb81acc59f3b34ba3efd5f42`. The original five file lengths/hashes
and settings are in the readable [full freeze](readable/benchmarks/reports/round5-20261211/convomem-quality/full-freeze.json).
Missing or mismatched assets fail validation; no model or data substitution occurs.

Dataset use remains subject to ConvoMem's CC-BY-NC-4.0 terms. Model and upstream
source notices remain in the [previous complete ConvoMem artifact](../ai-memory-book-convomem/NOTICE.md).
This bundle contains source and derived evidence, not model weights or the raw
benchmark dataset. Original AI-Memory-Book source retains its
[license](readable/LICENSE).
