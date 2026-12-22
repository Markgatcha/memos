# Context Pack Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let someone spot and leave stale instructions out of an agent handoff without editing their store.

**Architecture:** Prepare formatted segments once per source or format. Refit those segments locally on budget and selection changes. Use the same payload for preview and copy.

**Tech Stack:** Rust, GPUI, SQLite, Windows release tooling.

**Spec:** [First public Rust release](../specs/2026-12-13-memos-desktop.md) and the [desktop design](../../../apps/desktop-gpui/DESIGN.md).

## Global Constraints

Keep pins session-only, reads local, and memories whole. Do not resolve conflicts automatically or publish artifacts. Paths below are relative to `apps/desktop-gpui`.

## Review Focus

- Same short citation, different full IDs: excluding one must not exclude the other.
- All excluded: no fallback and no copy.
- A smaller later memory fits: preserve source order and distinguish skipped items.
- Format or budget changes must not restore excluded content.
- Stale exclusions must not carry into a new pack.

### Task 1: Build and review a pack

- [x] In `src/core/context_pack.rs`, test `PackDraft::build` through the returned JSON, IDs and counts. Run `cargo test --locked --lib context_pack`.
- [x] Add the draft, reuse it from `build_context_pack`, and test empty, oversize, refit and reset cases. Re-run the same checks.
- [x] In `src/ui/app/pack_ui.rs` and `src/ui/app.rs`, expose Context pack, a live meter, conflict exclusion, per-row controls and exact preview. Check a fresh `--sample` session, including reopening, pins and compact widths.
- [x] Document the workflow in `docs/USER-GUIDE.md`, `README.md` and `CHANGELOG.md`.

### Task 2: Rehearse 0.1.1 locally

- [x] Align `Cargo.toml`, Cargo's generated lock version and `packaging/macos/Info.plist` with PR #127. From the repository root run `python -B scripts/check_desktop_release.py --tag desktop-v0.1.1 --highest 0.1.0`.
- [x] Run the Windows build, lint and test checks locally, including the CLI-only build, release self-test, smoke tests and Windows portable build. Record unverified targets separately from passing checks.

### Local rehearsal, 2026-12-20

Windows 11 Home Insider Preview, build 26320 x64. Local `dev` at `983dee9`
plus uncommitted changes, not a reproducible release ref.

- Formatting and release/CLI Clippy passed with warnings denied. Release library:
  182 passed including the normally ignored inspector benchmark. Crash scrubber:
  8 passed. Smoke: 2 passed. CLI-only: 112 library and 3 integration tests passed.
  The opt-in MCP writer test passed against the SDK built from this checkout
  with local hash embeddings and a temporary store.
- The extracted ZIP passed all 14 self-checks, rendered the sample and returned
  16 memories via `memos-read`. Verified the GUI and CLI hashes against the
  release builds, offline screenshots, ZIP integrity and SHA256SUMS. The MSI
  reports 0.1.1 and contains only the GUI executable. WiX ICE91 describes the
  intentional per-user install scope.
- Before publishing: review and include untracked sources, guides, scripts and
  packaging inputs. Run CI (including cargo-deny), test actual Windows installs,
  upgrades and removal, and complete the macOS/Linux matrix in
  [the release checklist](../../releasing.md). Neither package was signed.
