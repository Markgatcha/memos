# Complete AI-Memory-Book evidence, losslessly packed

The submission's previous layout repeated large JSON/JSONL receipts across
complete runs, shards, validation and preserved history. At source commit
`6be63f38383aa838123ed2aa58f30be96070b1bc`, its PR contained 402 changed files
and 122,748 added lines. The public Devin status reported that review was
skipped because the diff exceeded its size limit. This packaging change keeps
the evidence inside the required `benchmarks/leaderboard/artifacts/` tree and
reduces repeated text in the review. It does not alter review-tool settings,
scores, scientific source, selection, frozen protocols or old Git commits.

## What is preserved

All **399 original artifact files / 21,613,631 bytes** are covered by the
[readable identity summary](evidence-index.json) and [complete full inventory](evidence-index.full.json.gz).
The full inventory retains its exact original JSON bytes and every original
path, Git blob, SHA-256, byte count, mode and storage location. The readable
[restore.py](restore.py) pins the summary and validates the compressed size/hash,
then bounded decompressed size/hash, before parsing that unchanged full index.
Summary metadata must also exactly match the full inventory.

To print the complete inventory from this directory without restoring files:

```sh
python3 -c 'import gzip,pathlib; print(gzip.decompress(pathlib.Path("evidence-index.full.json.gz").read_bytes()).decode())'
```

The five `.tar.gz` payloads contain 254 originals: 236 result, diagnostic and
log files plus 18 byte-identical copies of one trial freeze. Every original file byte is retained, including all question rows,
native baselines, selected and rejected experiments, earlier submissions,
independent audits, actual runtimes and losses. No row or result is summarized
away. Existing scored gzip files and original hosted ZIPs remain directly
available in their original folders.

Scientific Python/JavaScript/TypeScript, every distinct freeze/protocol/model/
source manifest, licenses and reports remain readable in the checkout. The 18
trial/shard copies of `hybrid-freeze.json` are identical in bytes and mode to the
readable [canonical freeze](../ai-memory-book-hybrid-dialogue/hybrid-freeze.json).
Each index row names that `identical_readable_copy`; restoration puts every copy
back at its exact original path. The builder requires equality before packing.
There are 67 directly readable scientific-source/protocol/freeze records after
removing those 18 repeated displays. The [equivalence receipt](validation/canonical-copy-equivalence.json)
retains every duplicate path, hash, byte count and mode. Each original
launcher is retained as `reproduce.original.sh`; original top-level READMEs are
retained as `README.original.md`. Restoration puts those exact bytes back at
their original names, so the original package inventories and frozen checks
continue to apply without amendments.

The three active leaderboard score manifests are unchanged by this packaging
operation. Their historical immutable artifact URLs continue to resolve.
Packaging verification and decompression are not new benchmark runs, ranking
improvements or external acceptance. The separately selected ConvoMem context
calibration has its [own immutable evidence and entrypoint](../ai-memory-book-convomem-context025/README.md);
this representation repair changes none of its published scientific results.

## Restore and inspect every original byte

Python 3.10 or later is sufficient for restoration; individual original
reproduction routes retain their documented Python 3.12 / Node 24 requirements.
No network, native module, neural model or benchmark query is needed to restore.

Run from a checkout containing this directory and all five AI-Memory-Book
artifact directories:

```sh
python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py \
  --verify-only

python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py \
  --destination /absolute/existing-parent/new-evidence-directory

python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py \
  --check-restored /absolute/existing-parent/new-evidence-directory
```

The destination must be new and outside the source checkout; its parent must
already exist. All retained files and every declared archive member are
validated **before** output creation. The restorer accepts only exact regular
members with canonical relative paths. It rejects links, traversal, duplicate
or missing members, content/size/mode mismatches, source aliases and existing
destinations. It uses exclusive file creation and never calls tar extraction
APIs. A source problem fails before output is created. An I/O failure after
creation may leave a new incomplete destination for inspection; no existing
destination or reference archive is replaced. A successful restore writes its
receipt only after all 399 restored files pass byte/mode/population checks.

The restored directory contains all five original artifact folders as siblings.
This includes the exact LoCoMo helper bytes required by ConvoMem. Existing
offline scorers can be run from those folders without modifying any archived
freeze. The original `package-files.json`, `bundle-manifest.json` and SHA lists
describe this restored original layout.

## Existing reproduction commands keep working

The preserved original routes still invoke `reproduce.sh`. Each small
wrapper restores all original evidence into a uniquely named external directory
and then calls its exact original launcher with the same arguments and original
working directory. The default first tries the checkout's parent and falls back
to the system temporary directory when that parent cannot safely accept a
snapshot. Every candidate receives the same source/input/output isolation checks. It does not reinterpret the experiment's
arguments or count unpacking as inference.

```sh
bash benchmarks/leaderboard/artifacts/ai-memory-book-hybrid-dialogue/reproduce.sh \
  --work-dir /absolute/path/to/new-work --output /absolute/path/to/new-results

bash benchmarks/leaderboard/artifacts/ai-memory-book-convomem/reproduce.sh \
  --route all --work-dir /absolute/path/to/new-work --output /absolute/path/to/new-results

CC=gcc bash benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/reproduce.sh \
  /absolute/path/to/new-longmemeval-replay
```

The prepared LongMemEval-S `replay.sh` entrypoint performs the same restoration,
then invokes the byte-identical original `replay.sh`, preserving `LME_PYTHON`,
`LME_DATA_FILE`, the output argument and caller cwd. `replay.original.sh` keeps
that original launcher readable. All public wrappers inherit their original Git
file modes, including the directly executable neural launcher.

```sh
LME_PYTHON=/absolute/path/to/pinned-native-python bash \
  benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/replay.sh \
  /absolute/path/to/new-prepared-replay-output
```

`AI_MEMORY_BOOK_RESTORE_PARENT` can select an existing writable parent for the
unique restored snapshot. An explicit parent is never silently replaced; an
invalid or unwritable override fails before snapshot creation. Restoration rejects overlap with the source clone
and caller-supplied source, input cache, model, runtime, work and output paths.
The new wrappers use `AI_MEMORY_BOOK_RESTORE_PYTHON`, falling back to
`PYTHON312` and then `python3`. Prepared LongMemEval-S replay inserts
`LME_PYTHON` between the explicit restoration override and `PYTHON312`, so an
existing prepared runtime can also perform restoration without a system
`python3` command. The original launchers retain their environment-variable
behavior.

Before any snapshot is created, explicit positional output arguments and
`--output` / `--work-dir` values are separately resolved against the caller cwd
and rejected if they overlap the original checkout's artifacts tree, including
symlink aliases. The original launcher continues to protect its restored copy.
Read-only `--source`, `--input-cache` and `--model-root` arguments are not treated
as writes. Leave work/output unspecified to use the original defaults in the
restored copy, or provide external directories.

For a zero-query packaging check of a wrapper, set
`AI_MEMORY_BOOK_RESTORE_ONLY=1`. It restores and verifies the real evidence,
prints the exact command/working directory that would be launched, and stops
before invoking the original bootstrap. This mode is explicitly labeled in
the returned receipt and is not an evaluation result.

Fresh inference requirements and previously disclosed end-to-end validation
limits remain those of the original reports. The new packaging has not rerun
neural experiments merely to produce a smaller diff.

## Rebuild these exact payloads

[pack.py](pack.py) accepts a separate checkout pinned to the original `6be63f3`
commit. It verifies each source file against its original Git blob and writes
only a new output tree. It uses sorted original Git paths, USTAR regular-file
members, zero owner/time fields and gzip with an empty filename and `mtime=0`.

```sh
python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/pack.py \
  --source-checkout /absolute/path/to/original-6be63f3-checkout \
  --output /absolute/new-stage/benchmarks/leaderboard/artifacts
```

The compact checkout is deliberately not an original input for this command;
use the immutable original revision. No network action is performed by the
packer itself. See the [validation report](REPORT.md) for actual restored-byte checks,
boundary controls, offline score replays and measured review-size reduction.
