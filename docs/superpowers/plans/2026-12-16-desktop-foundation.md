# Desktop sample and Recall Lab implementation plan

**Goal:** Explain the sample's npm/pnpm conflict offline and show how the simulated prompt changes without touching the store.

**Architecture:** Exercise the same read-only store as the shipped binary. Keep only the current inspector's prepared text and a session-local prompt baseline. Use the existing GPUI kit and background task generation checks.

**Tech stack:** Rust, GPUI, rusqlite, Cargo.

**Spec:** [First public Rust release](../specs/2026-12-13-memos-desktop.md), especially "The first minute".

## Global constraints

Keep `0.0.1` local. No schema migration, provider, writer, network, tag or publication. Keep the Windows, macOS and Linux builds on the same code path. Paths below are relative to `apps/desktop-gpui`.

## Review focus

- Sample FTS and unfiltered recall both need working conflict labels.
- Legacy, closed or absent contradictions must not break browsing.
- Unchanged inspector refreshes must not rebuild long Markdown or metadata.
- Excluded memories and reordered slots must not count as new prompt members.
- Failed, pending or closed simulations must not expose a stale prompt.

## 1. Recall compatibility

- [x] Exercise `ReadOnlyStore::simulate_recall` in `src/core/recall_lab.rs` against `SampleStore`, expecting both Atlas decisions for `install dependencies`. Reproduce the failure with `cargo test --lib sample_recall`.
- [x] Use schema-aware conflict membership, cover the legacy flag and optional columns, then include the sample check in `src/ui/self_test.rs` so the existing platform matrix runs it.

## 2. Inspector work

- [x] In `src/ui/views/detail.rs`, test refreshes for unchanged, metadata, text, tag, entity, identity and empty transitions. Benchmark identical inputs and forced rebuilds in release mode.
- [x] Invalidate only affected fields; keep query highlighting and selection resets independent. Verify `cargo test --lib ui::views::detail`.

## 3. Guided comparison

- [x] Test prompt membership and token changes through `RecallSimulation` with mute, reorder and empty results in `src/core/recall_lab.rs`.
- [x] In `src/ui/app.rs` and `src/ui/app/recall_lab_ui.rs`, offer the sample conflict and a session-only baseline, clear stale results and verify keyboard and mouse paths in the Windows preview.
- [x] Update `docs/USER-GUIDE.md`, `CHANGELOG.md` and the release runbook. Run formatting, Clippy, GUI and CLI tests, release smoke benchmarks, binary self-test and the no-tag version check. Distinguish local evidence from platform CI still required.

Windows results: 171 release library tests, 8 crash checks, 2 smoke benchmarks,
107 CLI-feature library tests and 13 binary self-checks passed. The optional
real writer test was not run. See [measurements](../../desktop-perf.md) and
[remaining release checks](../../releasing.md). macOS and Linux still need
native runs; the tag gate requires a version newer than `0.1.0`.
