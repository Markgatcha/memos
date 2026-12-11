# Lossless evidence packaging report

Date: 11 December 2026. Evidence source: [6be63f38383aa838123ed2aa58f30be96070b1bc](https://github.com/Markgatcha/memos/tree/6be63f38383aa838123ed2aa58f30be96070b1bc/benchmarks/leaderboard/artifacts).

## Outcome and scope

This change preserves all 399 original artifact files, their 21,613,631 bytes, original names and file modes. The five result archives contain 236 files; 163 originals stay directly readable or directly available in their original binary form. All 85 scientific-source, protocol and freeze records remain readable, including historical source snapshots with a .txt suffix. No active score manifest, frozen scientific source, experiment selection, question, failed attempt or historical record was changed or discarded.

The new package keeps all evidence in the official artifacts directory, which the [submission guide](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/benchmark-leaderboard.md) requires. The original immutable commit and historical URLs remain valid. The [public Devin status](https://app.devin.ai/review/markgatcha/memos/pull/129) previously reported that the diff exceeded its size limit. This change reduces repeated text while retaining reviewable code and scientific decisions. No review tool was disabled, reconfigured or pinged. Whether automated review resumes must be observed after publication; packaging success does not establish official leaderboard acceptance.

## Entry-point repairs after automated review

The first compact head allowed Devin to finish analysis and report three
reproduction defects. This follow-up addresses those exact entry points while
retaining every original source, protocol, result and score manifest:

- [Prepared LongMemEval-S replay](https://github.com/Markgatcha/memos/pull/129#discussion_r4885084936)
  now passes through restoration before invoking the exact original replay.sh.
  The original script is retained as replay.original.sh. Its frozen harness,
  native source and reference checks therefore use the complete original layout.
  Its restoration interpreter follows AI_MEMORY_BOOK_RESTORE_PYTHON, then
  LME_PYTHON, PYTHON312 and python3, preserving the prepared-runtime convention.
- [Read-only checkout parents](https://github.com/Markgatcha/memos/pull/129#discussion_r4885085111)
  now use a safe writable temporary parent when the default checkout parent
  cannot accept a snapshot. Explicit overrides stay authoritative; all candidate
  destinations retain source, argument, symlink and existing-path checks.
- [Executable launcher modes](https://github.com/Markgatcha/memos/pull/129#discussion_r4885085257)
  are inherited from the original Git entries when wrappers are generated.
  The neural launcher again keeps its original executable bit.

The targeted contracts pass: the actual prepared entrypoint verifies its frozen
harness and all 32 installed portable native-core source files, then stops before
retrieval on a deliberately absent input. A checkout beneath a read-only parent
restores into a writable external temporary directory while preserving the
requested output argument. A fallback inside the source checkout is rejected,
an explicit unwritable parent fails without substitution, and direct execution
of the neural wrapper reaches restoration. Two additional real invocation
contracts remove the system python3 command from PATH: LME_PYTHON alone runs
restoration, while an explicit restoration interpreter takes precedence when
both are supplied. The other five reproduce wrappers remain byte-identical.
These checks run no benchmark queries.

Devin marked the three findings above resolved at the 9f3f994 head, then identified
[one remaining original-checkout output boundary](https://github.com/Markgatcha/memos/pull/129#discussion_r4885297863).
Relocating launchers had moved their original directory checks to the restored
copy. The common entrypoint now resolves explicitly supplied output/work paths
against the caller cwd before restoration and rejects overlap with the original
artifacts tree, including symlink aliases. This covers positional outputs and
known --output/--work-dir forms (including original argparse abbreviations).
Reading source/cache/model arguments remains allowed; the original launchers
still enforce their restored-copy checks. Default workspaces remain in the
restored copy. Contracts confirm zero snapshots and zero new outputs for the
forbidden original-directory cases, and successful forwarding for external
write paths with read-only checkout inputs.

## Measured review size

The scope is the complete proposed PR against upstream aa01c7e9efddf81a2b0ab75747315ca7431a7ebc. A temporary Git index includes the new files and leaves the real working-tree index alone. Measurements include this report and all validation receipts.

| Measurement | Original 6be63f3 | Proposed compact tree |
| --- | ---: | ---: |
| Changed files | 402 | 195 |
| Added text lines | 122748 | 25246 |
| Deleted text lines | 0 | 0 |
| Binary files | 32 | 38 |

Added review text decreased by 79.43%. The 18,551,980 bytes of repetitive payloads occupy 2,987,939 compressed bytes. Every payload is lossless; no semantic summarization replaces any original record. See the exact [size receipt](validation/review-size.json) and the per-file [SHA inventory](evidence-index.json).

## Validation performed

- The final readable restorer passed all 33 packaging controls under Python -O -B. All 399 restored files were independently compared byte-for-byte with their original committed Git blobs, then checked for exact modes and population. Existing targets, source aliases, traversal, links, duplicate/missing/corrupt members and corrupt real payloads were rejected. Direct and symlinked wrapper calls preserved arguments containing spaces, the caller working directory, and all five sibling bundles. An actual original ConvoMem bootstrap --help call loaded the original pinned sibling helpers without a benchmark query. [Complete control receipt](validation/packaging-verification.json).
- A second independent packaging build produced exactly the same SHA inventory and all five compressed payloads. USTAR members and gzip metadata are deterministic. [Rebuild receipt](validation/deterministic-rebuild.json).
- The unchanged original offline ConvoMem audit was run from the final restored layout against AI-Memory-Book source 7f0c51499cdb6cac509150d5272edbd6a1effa75 and the original frozen input cache. All three native and three hybrid scored files matched both compressed bytes and uncompressed score contents. The original reference freezes stayed unchanged. This was rescoring archived retrievals, with zero fresh inference. [Concise score receipt](validation/convomem-offline-summary.json) and [complete compressed audit receipt](validation/convomem-archived-verification.json.gz).
- All three active leaderboard manifest files remained byte-identical to 6be63f3. All six public launchers passed bash -n. The three new Python helpers passed the repository's Ruff checks and formatting. Git diff --check passed. The source/protocol retention scope and exact SHA values are recorded in the [static receipt](validation/static-and-readable-scope.json).

The full offline audit receipt has SHA-256 a575eade365a7e0e37751aed933bdb04e16953b84c3bcf062970854ee5b7bf5f. An initial audit setup attempt stopped before creating output because a sparse source checkout omitted the original tests directory; restoring that pinned directory corrected the setup. No scientific bytes were modified to make the audit pass. Fresh neural inference was not rerun for this packaging-only change. During entrypoint-test setup, resolving the supplied virtual-environment Python symlink bypassed its installed packages; the test now preserves the supplied absolute interpreter path. That initial setup failure and its traceback are retained in the static receipt. The production launcher already forwarded LME_PYTHON unchanged.

## Reproduction and compatibility

The unchanged commands in all three active manifests still refer to their existing reproduce.sh paths. Each new short wrapper restores every original bundle into a new external directory, verifies every original byte, and launches the original script with its original argv and caller working directory. Prepared LongMemEval-S replay uses the same path, and default snapshot placement falls back from an unwritable checkout parent to a safe temporary root. Keeping all five bundles as siblings preserves ConvoMem's pinned helper dependency. The wrapper delegates the original experiment, including its existing runtime and input requirements, without substituting a score replay for fresh inference.

A restore target must be absent, outside the source checkout and caller input/output paths, and under an existing non-symlink parent. Source integrity failures are rejected before output creation. A later I/O failure can leave only a newly created incomplete destination; it cannot overwrite an existing target or archive. No tar extraction API is used. The full readable code is in [restore.py](restore.py), [pack.py](pack.py) and [check_packaging.py](check_packaging.py).

Run these commands with a complete artifacts checkout. The fresh output directories must not already exist:

~~~sh
python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py --verify-only
python3 benchmarks/leaderboard/artifacts/ai-memory-book-evidence/restore.py \
  --destination /absolute/existing-parent/new-restored-evidence
python3 -O -B benchmarks/leaderboard/artifacts/ai-memory-book-evidence/check_packaging.py \
  --original-checkout /absolute/path/to/original-6be63f3-checkout \
  --work-dir /absolute/existing-parent/new-packaging-checks \
  --lme-python /absolute/path/to/pinned-native-python
python3.12 -B /absolute/existing-parent/new-restored-evidence/ai-memory-book-convomem/audit_archived.py \
  --source /absolute/path/to/pinned-7f0c514-source \
  --cache /absolute/path/to/original-frozen-convomem-inputs \
  --output /absolute/existing-parent/new-convomem-offline-audit
~~~

The original full READMEs and launchers remain available as README.original.md and reproduce.original.sh, and restoration puts their unchanged bytes back at the original names. The [shared guide](README.md) explains the sparse-checkout update, environment variables and original-inference limits. Packaging validation does not claim an additional scored run, a higher rank, or an external accepted result.
