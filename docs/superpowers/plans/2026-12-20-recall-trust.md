# Recall trust implementation plan

**Goal:** Explain and measure which evidence reaches a prompt, prioritizing explicit corrections.

**Architecture:** The native read-only store owns revision metadata, explanation and evaluation. Recall Lab and `memos-read` use the same decisions. The writable SDK owns index maintenance.

**Tech stack:** Rust, GPUI, SQLite FTS5, TypeScript, Jest.

**Spec:** [Desktop design](../../../apps/desktop-gpui/DESIGN.md) and [research](2026-12-20-phrase-current.md).

## Constraints

Keep native v0.0.1 read-only. Never infer corrections from conflicts or
merges, traverse into other scopes, or disclose held bodies in diagnostics.
Dashboard scores need user labels or named sample cases. Never treat
coverage as a calibrated probability. Do not rebuild or delete a live index.

## Public checks in priority order

- [x] SDK `recall` and native `pack`: follow explicit scoped supersessions;
  test multi-hop, blocked, old-time and unrelated cases.
- [x] `recall-lab --why`: distinguish visibility, scope, exclusion, matching,
  candidate limit, budget and prompt slots without leaking hidden text.
- [x] `accuracy` and Recall Lab: run labeled queries through actual simulation;
  score expected hits, unwanted evidence and abstention, inspect failures.
- [x] Coverage floor for prompt export and recall: withhold insufficient
  evidence and show the reason. Compare to unchanged permissive behavior.
- [x] `history` and Recall Lab: show recorded time, validity, expiry and
  correction order. Bound ambiguous or cyclic history.
- [x] SQLite SDK: idle, bounded optional index work with lifecycle tests.
- [x] Test the native UI, SDK, CLI, release metadata and extracted preview.

## Results and limitations

The Windows sample produced 4/5 passes at default coverage: `pnpm install`
also retrieved the older `atlas-npm`. With 100% term coverage, the same
five cases passed. This demonstrates a precision trade-off, not a general
accuracy improvement. A paraphrase may lose valid evidence at 100%.
The separate local-hash SDK benchmark returned 100% recall@5 and @10,
0.939 MRR. The staged SDK build passed 115 suites / 1,617 tests; the
modified source files and new tests matched the development tree.

Checked a disposable database written with two SDK `supersede` calls,
including a competing writer: maintenance skipped contention and resumed
afterward. The native timeline found all three revisions. Native prompt
selection and a reopened SDK both returned the newest note for a term
unique to the oldest one. No stale body was present in the prompt.

Correction following is for SDK fidelity recall and native Recall Lab
prompts, not a rewrite of every search or context-builder path. The
dashboard checks the native simulation against ID labels; it does not
grade an LLM. Scheduled maintenance is in-process work, not a worker
thread. Keep it off for short-lived or latency-critical readers.

Verified 183 desktop and 113 CLI library tests, 14 CLI integration tests,
8 crash tests, 2 smoke tests and the opt-in writer integration. Formatting,
Clippy, SDK build and repository-config lint passed. Exercised the sample
dashboard, replay, decision and history in Windows. Verified all 12 ZIP
entries, 14 self-checks, first frame, CLI behavior, MSI version and both
SHA256 sums under `apps/desktop-gpui/target/preview-0.0.1-trust/final/`.
Unsigned local preview only. The existing 0.1.0 release floor, Windows
install/upgrade testing, other platforms and clean CI remain unresolved.
