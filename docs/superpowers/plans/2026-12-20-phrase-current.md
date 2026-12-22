# Desktop v0.0.1 Search Implementation Plan

**Goal:** Respect the requested native version and prevent accidental broadening of memory searches.

**Architecture:** Reuse the read-only store selection for search, list and count. Share the eligibility predicate with Recall Lab. Keep SDK versioning independent.

**Tech Stack:** Rust, rusqlite, SQLite FTS5, Cargo, WiX.

**Spec:** [Desktop design](../../../apps/desktop-gpui/DESIGN.md) and [release rules](../../releasing.md).

## Constraints and review

Keep normal inspector history, session pins and the existing SDK unchanged.
Do not retag, publish, bypass the upgrade floor or overwrite earlier packages.
Check legacy stores, missing values, literal quotes, timestamp units and
agreement between list sizes and counts.

## Steps

- [x] Restore `apps/desktop-gpui/Cargo.toml` and `packaging/macos/Info.plist`
  to `0.0.1`. Refresh the crate version in Cargo's lockfile. Check CLI version
  and the existing release script with and without the historical floor.
- [x] Exercise `memos-read` in `tests/cli_smoke.rs` on the sample and a
  disposable old schema. Reject blank scope and exclusion values in `src/cli.rs`;
  do not return unscoped rows for a missing namespace column in `src/core/db.rs`.
- [x] Add `--phrase` to `search` and `count`. Verify adjacency, quotes, no
  prefix expansion and no fallback through the executable.
- [x] Add `--current` to `list`, `search` and `count`. Share time and hold
  checks in `src/core/db.rs` and `src/core/recall_lab.rs`. Verify against
  mixed seconds/milliseconds, supersession, future and held notes.
- [x] Run formatting, Clippy and native tests. Verify the portable payload,
  version, checksum, self-test and MSI metadata. Document release limits.

## Local verification

On Windows x64, formatting and both Clippy configurations passed. Tests:
183 desktop library, 113 CLI-only library, 9 CLI integration, 8 crash,
2 smoke, 1 real writer on a disposable store and 4 release-script tests.
The extracted ZIP matched all 12 source files, passed 14 self-checks and
rendered its first frame. Both archive checksums verified. The unsigned
MSI reports 0.0.1; installation, upgrades and removal were not tested.

The version-only check for `desktop-v0.0.1` passes. With `--highest 0.1.0`
the existing publish guard rejects the downgrade. A local `desktop-v0.1.0`
tag exists; no remote desktop tags matched at verification time. That does
not establish whether previous builds reached testers. No tag was changed.

## Research and follow-ups

- [SQLite FTS5 phrases and quoting](https://www.sqlite.org/fts5.html#fts5_phrases)
  distinguish an ordered phrase from all terms occurring anywhere. In the
  Atlas sample, `dependencies install` matched both decisions under `--strict`,
  but neither under `--phrase`. `dependencies with pnpm` matched only the
  newer instruction. Stemming still applies.
- [Mem0 search](https://docs.mem0.ai/api-reference/memory/search-memories)
  distinguishes current evidence from history. MemOS keeps inspection
  inclusive and offers an explicit current-only mode. A future addition
  could follow a documented replacement link to the newer note, never
  infer a winner from a contradiction link alone.
- [CLI Guidelines](https://clig.dev/) recommend explaining bad input rather
  than guessing. Before this change, `pack install --exclude=` and
  `pack install --namespace=` silently returned both notes. They now exit
  nonzero with an explanation on stderr and no prompt on stdout.
- [Zep time filtering](https://help.getzep.com/v4/searching-the-graph.md)
  separates when a fact was recorded from when it was true. A useful next
  step is an optional per-ID eligibility explanation distinguishing these
  timestamps, expiry and quarantine without printing hidden text.
- [LongMemEval](https://xiaowu0162.github.io/long-mem-eval/) separates
  knowledge updates and abstention from retrieval. Add an offline release
  scorecard for stale-answer rate and false hits on unanswerable questions
  alongside recall@k. The local fixtures here are not a LongMemEval run.
- [Windows Installer ProductVersion](https://learn.microsoft.com/en-us/windows/win32/msi/productversion)
  compares the first three fields. A preview filename cannot make 0.0.1
  newer than 0.1.0. Preserve the repository's downgrade guard.
