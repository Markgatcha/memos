# Lossless evidence packaging report

Date: 11 December 2026. Evidence source: [6be63f38383aa838123ed2aa58f30be96070b1bc](https://github.com/Markgatcha/memos/tree/6be63f38383aa838123ed2aa58f30be96070b1bc/benchmarks/leaderboard/artifacts).

## Outcome and scope

This change preserves all 399 original artifact files, their 21,613,631 bytes, original names and file modes. The five archives now contain 254 files; 145 originals stay directly readable or directly available in their original binary form. All 67 retained scientific-source, protocol and freeze records remain readable, including historical source snapshots with a .txt suffix. Eighteen identical per-trial/shard freeze copies are archived, with their unchanged complete canonical freeze directly readable and an explicit index mapping. Every distinct scientific-source/protocol/freeze content remains available for review. No active score manifest, frozen scientific source, experiment selection, question, failed attempt or historical record was changed or discarded.

The new package keeps all evidence in the official artifacts directory, which the [submission guide](https://github.com/Markgatcha/memos/blob/aa01c7e9efddf81a2b0ab75747315ca7431a7ebc/docs/benchmark-leaderboard.md) requires. The original immutable commit and historical URLs remain valid. The [public Devin status](https://app.devin.ai/review/markgatcha/memos/pull/129) previously reported that the diff exceeded its size limit. This change reduces repeated text while retaining reviewable code and scientific decisions. No review tool was disabled, reconfigured or pinged. Actual analysis resumed at `a59516c`; the resulting compatibility findings and their fixes are recorded below. Packaging success does not establish official leaderboard acceptance.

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

## Earlier entrypoint-repair review size

The following table preserves the earlier entrypoint-repair checkpoint at `612079c` against upstream `aa01c7e9efddf81a2b0ab75747315ca7431a7ebc`. Its original [size receipt](validation/pre-canonical-review-size.json.gz) remains unchanged inside a lossless gzip snapshot. The selected ConvoMem result was added later, then the representation repair below reduced repeated protocol display.

| Measurement | Original 6be63f3 | Proposed compact tree |
| --- | ---: | ---: |
| Changed files | 402 | 195 |
| Added text lines | 122748 | 25246 |
| Deleted text lines | 0 | 0 |
| Binary files | 32 | 38 |

At that earlier checkpoint, added review text decreased by 79.43%, and 18,551,980 bytes of repetitive payloads occupied 2,987,939 compressed bytes. The current 254 packed originals total 18,886,456 bytes and occupy 3,051,608 compressed bytes. Every payload is lossless; no semantic summary replaces an original record. The [current size receipt](validation/review-size.json) and [complete SHA inventory](evidence-index.json) record the updated layout.

## Canonical freeze copies after the selected ConvoMem submission

The selected ConvoMem artifact was published at `084c25a`, then only its active
manifest changed at `96e32e1`. That full PR had 251 files / 35,157 added lines.
Devin skipped the review because the diff exceeded its size limit, and CodeRabbit
skipped because 200 counted files exceeded its 100-file limit. No review setting
was changed or bot pinged.

Eighteen displayed LoCoMo `trials/**/hybrid-freeze.json` files repeated exactly
the same 18,582 bytes, mode `100644`, Git blob `9a19ee1eb77ca9e0177669e9de9adcb4612a6d50`,
and SHA-256 `4507d22393a20ce7401e81186c464161d34bdebb0213c0cf2be8c37b1593b16a`.
The complete root [canonical freeze](../ai-memory-book-hybrid-dialogue/hybrid-freeze.json)
stays readable. The builder checks byte/mode equality before putting every copy
into the original hybrid payload; index rows record `identical_readable_copy`.
Restoration recreates all 18 original paths exactly. This removes 7,848 repeated
review lines without omitting any distinct code or protocol. The other four old
payloads remain byte-identical.

The selected ConvoMem inventory is now one complete file identity per line,
reducing its display from 1,785 to 185 lines. Its parsed JSON object, all 160
original identities, all 38 directly readable scientific files and complete
940,011-byte evidence archive remain unchanged. Both readable loaders bind their
new index hashes. The already published immutable artifact and all three active
score manifests, including ConvoMem SHA-256 `970ae942437896773dc568212a3cbc4ba3e99d7c0c1e83a86a4235ba630c9309`,
remain unchanged by this repair.

All 33 legacy packaging controls and all 18 selected-bundle controls pass again,
including full restoration of 399 and 160 originals with exact bytes, Git blobs
and modes. An independent reader separately decodes all archives and verifies
both complete populations. No model queries or score changes occur. Previous
validation snapshots remain losslessly archived with `pre-canonical-` and
`pre-compact-` filenames. Current [representation equivalence](validation/canonical-copy-equivalence.json)
and [static scope](validation/static-and-readable-scope.json) record the checks.

## Complete inventory encoding after measuring actual diff bytes

Reducing displayed lines at `82d7c2e` was insufficient: Devin still skipped the
review. Against the same upstream base, its complete text diff was 1,594,435
bytes, while the earlier successfully reviewed `612079c` diff was 1,395,233
bytes. These are measured checkpoints, not a claimed tool-specific hard limit.
The next representation reduces machine-generated inventory text while keeping
all distinct source, plans and freezes directly readable.

Both full inventories retain their exact preceding raw JSON bytes in
`evidence-index.full.json.gz`. Their small readable summaries preserve source
identities, population, archive identities, compressed/raw byte lengths and
SHA-256 hashes. The loaders authenticate the pinned summary, check compressed
bytes and length before decoding, bound and authenticate the raw result, then
require the summary metadata to equal the full index metadata. The 399-file raw
inventory remains 136,832 bytes with SHA-256 `815fe5a77e10e4ac92cbc2d388bc934194d59c398944eee79cc5a21e355de1e5`;
the 160-file raw inventory remains 87,724 bytes with SHA-256
`f5f7ec755bf428a61dcd8322fed30d0a6bfc0acef8e2070e4b3467633cbc78af`.

The complete 33-control result is also retained as
[full JSON gzip](validation/packaging-verification.full.json.gz), with its exact
size/hash bound in the [readable 33-item summary](validation/packaging-verification.json).
The preceding `82d7c2e` result remains separately archived, since the current
33-control execution uses the new inventory encoding. Both existing full
restoration suites pass again (33 legacy controls and 18 selected-bundle controls),
and [14 encoding controls](validation/index-payload-verification.json) reject
summary/payload tampering, truncation, raw-size/hash mismatch and unexpected
payload paths before any restoration output. The [encoding proof](validation/index-encoding-verification.json)
records the exact compressed/raw identities. No model inference is repeated.

## Compatibility findings from the resumed review

At `a59516c`, Devin completed analysis in 2m 44s and
[reported two findings](https://github.com/Markgatcha/memos/pull/129#pullrequestreview-6296754227).
Its success status did not mean zero findings. CodeRabbit skipped 187 files
against its 100-file limit.

The ConvoMem verifier now checks regular checkout files using Git's owner
executable-bit semantics. Exact bytes and archive/restored modes remain required.
[Actual Git controls](../ai-memory-book-convomem-context025/validation/checkout-mode-verification.json)
under `0002` and `0077` reproduce the prior rejection, restore all 160 originals,
complete zero-query prepared preflight, and reject incorrect executable bits.

Both inventory builders and the bootstrap fix JSON gzip at level 9, mtime 0 and
OS byte 3, preserving every compressed payload and summary/loader pin. Existing
tar headers remain unchanged. [Cross-runtime results](validation/gzip-inventory-compatibility.json)
retain actual Python/zlib versions and exact-byte comparisons in a complete
compressed receipt. All frozen science and three active manifests stay unchanged.

## Validation performed

- The final readable restorer passed all 33 packaging controls under Python -O -B. All 399 restored files were independently compared byte-for-byte with their original committed Git blobs, then checked for exact modes and population. Existing targets, source aliases, traversal, links, duplicate/missing/corrupt members and corrupt real payloads were rejected. Direct and symlinked wrapper calls preserved arguments containing spaces, the caller working directory, and all five sibling bundles. An actual original ConvoMem bootstrap --help call loaded the original pinned sibling helpers without a benchmark query. [Complete control receipt](validation/packaging-verification.json).
- A second independent packaging build produced exactly the same SHA inventory and all five compressed payloads. USTAR members and gzip metadata are deterministic. [Rebuild receipt](validation/deterministic-rebuild.json).
- The unchanged original offline ConvoMem audit was run from the final restored layout against AI-Memory-Book source 7f0c51499cdb6cac509150d5272edbd6a1effa75 and the original frozen input cache. All three native and three hybrid scored files matched both compressed bytes and uncompressed score contents. The original reference freezes stayed unchanged. This was rescoring archived retrievals, with zero fresh inference. [Concise score receipt](validation/convomem-offline-summary.json) and [complete compressed audit receipt](validation/convomem-archived-verification.json.gz).
- The earlier repair kept all three active manifests byte-identical to `6be63f3`, passed shell/Ruff checks and retained that exact [historical static receipt](validation/pre-canonical-static-and-readable-scope.json.gz). The current representation repair keeps all three manifests byte-identical to `96e32e1`, including the separately improved ConvoMem entry. All six public launchers remain byte-identical; the [current static receipt](validation/static-and-readable-scope.json) records exact source/protocol retention and manifest hashes.

The full offline audit receipt has SHA-256 a575eade365a7e0e37751aed933bdb04e16953b84c3bcf062970854ee5b7bf5f. An initial audit setup attempt stopped before creating output because a sparse source checkout omitted the original tests directory; restoring that pinned directory corrected the setup. No scientific bytes were modified to make the audit pass. Fresh neural inference was not rerun for this packaging-only change. During entrypoint-test setup, resolving the supplied virtual-environment Python symlink bypassed its installed packages; the test now preserves the supplied absolute interpreter path. That initial setup failure and its traceback are retained in the historical static-receipt gzip snapshot. The production launcher already forwarded LME_PYTHON unchanged.

## Reproduction and compatibility

The preserved original reproduction commands retain their existing paths. Each short wrapper restores every original bundle into a new external directory, verifies every original byte, and launches the original script with its original argv and caller working directory. Prepared LongMemEval-S replay uses the same path, and default snapshot placement falls back from an unwritable checkout parent to a safe temporary root. Keeping all five bundles as siblings preserves ConvoMem's pinned helper dependency. The wrapper delegates the original experiment, including its existing runtime and input requirements, without substituting a score replay for fresh inference.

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
