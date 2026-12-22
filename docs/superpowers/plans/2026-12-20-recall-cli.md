# CLI and Recall Implementation Plan

**Goal:** Make memory retrieval more reliable before the desktop release, without changing the default search order.

**Architecture:** Reuse the SDK's visibility and scope checks for fidelity recall. Share the native SQLite selection logic between CLI search and count. Measure the read-only CLI against the previous executable on the same store.

**Tech stack:** TypeScript, Jest, Rust, SQLite/FTS5, Cargo.

**Spec:** `src/types.ts` (`SearchFilter`), `apps/desktop-gpui/DESIGN.md`, and the release request.

## Checks

- [x] Exercise `MemOS.recall` with past, future, quarantined and scoped facts; check explicit historical and review reads.
- [x] Test unsupported weak matches and correct exact hits through the relevance gate. Compare the synthetic local-hash quality run.
- [x] Exercise punctuation, strict matching, partial-match disclosure, and indexed conflict flags through `memos-read` on sample and synthetic stores.
- [x] Check Recall Lab against lookalike words and out-of-window rows. Test defaults and historical queries.
- [x] Build, benchmark, document and verify portable Windows packages. No publishing.

## Local evidence, 2026-12-20

Windows x64, `dev` at `983dee9` plus local changes. These are local comparisons,
not published benchmarks or a clean-checkout CI run.

| Native command (JSON, includes startup) | Previous CLI | Candidate |
| --- | ---: | ---: |
| `list -n 20`, indexed graph | 36.36 ms | 28.30 ms |
| `search falcon -n 10`, indexed graph | 31.66 ms | 20.51 ms |
| `search postgres absenthawk -n 10`, indexed graph | 42.78 ms | 32.65 ms |
| `list -n 20`, smoke fixture | 19.62 ms | 20.47 ms |
| `search Milestone -n 20`, smoke fixture | 20.31 ms | 20.86 ms |

Each pair used the same 50,000-row database. Medians of 15 launches per
binary after one warm-up, alternating order. Compared complete `items`
arrays for equality. The graph had 150,000 edges, indexes on both endpoints
and every 41st edge marked `contradicts`; `falcon` occurred in 140 notes.
The smoke fixture had no measurable gain. Avoid a universal speed claim.

For `scoreLevelCorpus`, the old and new scorers returned identical scores
on seven queries over 20,000 synthetic notes. Median of seven timed calls
after two warm-ups: `postgres pool size 40` went from 79.7 to 50.0 ms and
`postgresql db` from 77.8 to 51.0 ms. This excludes SDK startup and I/O.

The local-hash quality harness uses 30 notes and 19 queries. Across four
paired runs the median for both versions was 100% recall@5 and 0.939 MRR.
Individual runs varied; one other candidate run had 0.930 MRR. The accuracy
evidence is the corrected visibility and false-match cases, not an increase
in aggregate benchmark scores.

The isolated SDK build and lint passed; 113 Jest suites / 1,614 tests passed.
Rust: formatting, Clippy, 183 release library tests, 113 CLI-only library
tests, 5 CLI integration tests, 8 crash tests, 2 smoke tests and the opt-in
MCP writer check passed. The extracted ZIP passed the 14-check self-test,
first frame, native CLI checks and SDK handoff. Verified 12 ZIP entries,
the MSI version and executable size, and both package checksums.

Unsigned RC2 is in `apps/desktop-gpui/target/release-candidate-0.1.1/rc2/`.
The SDK is separate, not bundled. Check untracked release inputs before
committing. Actual Windows install/upgrade/removal, macOS and Linux checks,
and clean-ref CI remain open. Do not tag or publish this rehearsal.
