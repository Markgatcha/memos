# Original LongMemEval-S: AI-Memory-Book retrieval measurement

## Lossless evidence packaging — 11 December 2026

The [original complete report and reproduction guide](README.original.md)
remain readable and byte-identical. Scientific code, canonical protocols,
freezes, licenses and existing binary archives remain in this directory.
Large JSON/JSONL results and logs are stored losslessly in checksum-pinned
payloads under [ai-memory-book-evidence](../ai-memory-book-evidence/README.md).
No score, question, source, failed attempt or historical result was removed.

Use the current `reproduce.sh` with the original arguments. It restores all
five original bundles as siblings into a fresh external directory, verifies
all 399 original files, then launches the exact original script with the same
arguments and original working directory. `reproduce.original.sh` exposes
that original launcher for review. These packaging steps run no benchmark
queries themselves.

For sparse checkouts, retain **the complete artifacts tree**, including the
shared restorer and all five bundles:

```sh
git sparse-checkout set benchmarks/leaderboard/artifacts
python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py \
  --destination /absolute/existing-parent/new-evidence-directory
```

Run direct offline audit commands and inspect relative data links in the
restored original layout. The original guide's older sparse-checkout examples
describe that original layout, not this compact storage layout. See the
[shared restoration guide](../ai-memory-book-evidence/README.md) for complete
commands, immutable provenance and actual packaging verification.


### Prepared LongMemEval-S replay

The current `replay.sh` also restores the exact original evidence first.
It preserves `LME_PYTHON`, `LME_DATA_FILE`, the output argument and caller cwd:

```sh
LME_PYTHON=/absolute/path/to/pinned-native-python \
  bash benchmarks/leaderboard/artifacts/ai-memory-book-longmemeval-s/replay.sh \
  /absolute/path/to/new-replay-output
```

`replay.original.sh` exposes the unchanged archived launcher for inspection.
The original harness and reference checks are performed in the restored layout.
