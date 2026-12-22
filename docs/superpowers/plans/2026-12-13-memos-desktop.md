# MemOS Desktop First Public Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship an installable, offline-first memory inspector on Windows, macOS and Linux, with a recoverable store workflow and a measured 3D preview.

**Architecture:** Keep Rust/GPUI, direct read-only SQLite browsing and explicit MCP writes. One store session owns the active database and its asynchronous work. Both graph views consume the same filtered snapshot; first project a 3D scene onto the existing GPUI canvas.

**Tech Stack:** Rust 2024, `gpui-unofficial` 1.29.2, `rusqlite`, SQLite FTS5, existing telemetry and GitHub Actions, WiX, Developer ID, DEB/RPM and Flatpak.

**Spec:** [Research, decisions and release checklist](../specs/2026-12-13-memos-desktop.md) | [Flatpak operator guide](2026-12-13-flatpak-runbook.md)

## Global Constraints

- Target `dev`. Work from a reviewed candidate SHA, not whatever happens to be in a dirty checkout. No SDK version bump or tag reuse.
- Windows x64, macOS arm64 and Linux x86_64 first. Use the existing `memos-desktop` binary and Linux ID `io.github.markgatcha.memos`. Never install the Rust `memos` binary over the SDK CLI.
- No Node, network, account, real store or telemetry consent required to explore. Existing stores remain read-only for browsing. Preserve explicit create/optimize exceptions; user memory mutations still require the opted-in writer.
- Keep GPUI work on the UI thread small. Do database access, layout and backup on workers. No content, queries, paths or stable user identifiers in shared diagnostics.
- `A/` below means `apps/desktop-gpui/`; other paths are repo-relative. Run `cargo` from `A/` unless stated otherwise. Proposed names are not existing commands until their task lands.
- For each numbered change, capture the failing check first, implement, rerun, then commit only the named changes for review. Do not bundle unrelated local edits. Publishing and Flathub submission are separate human decisions.

## Review Focus

1. A lower local version can strand earlier testers or trigger an installer downgrade (1, 5).
2. An unexpected path or writer error can identify someone in a public report (2).
3. Delayed DB, watcher or writer results can put the previous store's data in the new window (3).
4. A valid-looking SQLite file can omit the most recent commits if the WAL is inaccessible (4, 6).
5. Overlapping, synthetic or clustered graph nodes can imply the wrong relationship or open the wrong memory (7, 8).

---

## 1. Freeze the candidate

**Execution status:** See the [Windows rehearsal and remaining gates](2026-12-14-desktop-rehearsal.md).
The local version is for testing only. A feature demonstrated in the rehearsal
does not satisfy a full cross-platform acceptance step.

**Files:** `A/Cargo.toml`, `A/Cargo.lock`, `A/CHANGELOG.md`, `A/packaging/macos/Info.plist`, `A/src/core/update_check.rs`, `docs/releasing.md`, `.github/workflows/desktop-{gpui,release}.yml`. Add `scripts/check-desktop-release.py` and `scripts/test_check_desktop_release.py`.

- [ ] From the root, run `git status -sb`, `git rev-parse HEAD`, `git tag -l 'desktop-v*'`, `git ls-remote --tags origin 'desktop-v*'`, `gh release list --limit 100` and `gh pr view 127`. Check privately distributed installers, not only GitHub. Record the highest distributed desktop version, proposed version and candidate commit. Follow the [version decision](../specs/2026-12-13-memos-desktop.md#what-is-actually-on-dev).
- [ ] Test the proposed `validate_version(crate: str, tag: str | None, highest: str | None) -> list[str]`: `("0.0.1","desktop-v0.0.1","0.1.0")` fails, `("0.1.1","desktop-v0.1.0",None)` fails, `("0.1.10","desktop-v0.1.10","0.1.9")` passes. Run `python -m unittest discover -s scripts -p test_check_desktop_release.py` before and after adding the check. Compare integer triples, not strings. Allow a no-tag rehearsal, never a downgrade for a new release.
- [ ] Set the accepted version once in Cargo, refresh the lock via Cargo, then check the crate, plist versions, changelog, Flatpak release metadata, runbook, website and updater fixtures agree. Have the checker fail on inconsistent versions. Test updater inputs with mixed SDK, draft, prerelease, older and newer desktop tags; choose the highest stable desktop version, not GitHub Latest.
- [ ] Review the CI-only changes from #127 separately. Resolve the [failed dev checks](https://github.com/Markgatcha/memos/actions/runs/47594847155) before promotion. Add `dev` to desktop push coverage and packaging paths to PR checks. Run the same locked build on all three OSes. Time a cold build before deciding whether the current ten-minute timeout is sufficient.
- [ ] Add a PR **package-only** route with read-only permissions, no signing credentials and no release job, including on a tag-like branch name. Until the workflow lands on `main`, use that route, not manual dispatch. Once available, run `gh workflow run desktop-release.yml --ref dev` **with no tag input** for staging. Record successful job URLs and artifact inventory; no GitHub release should appear.

**Exit:** the version decision is documented, wrong versions fail before building and a clean checkout reproduces candidate artifacts. Keep this gate open while fixing 5-6 if packaging fails.

## 2. Make failures diagnosable

**Files:** `A/src/{main.rs,telemetry.rs}`, `A/src/ui/{app.rs,crash_dialog.rs,self_test.rs}`, `A/tests/crash_scrubber.rs`, `A/Cargo.toml`, `.github/workflows/desktop-release.yml`, `.github/ISSUE_TEMPLATE/bug_report.md`.

- [ ] Add `shared_report_excludes_identifiers` and `recovery_never_enables_integrations`. Seed known fake paths for all OSes, an install ID, custom content, a tag, query and nested writer error; assert none occurs in serialized output. Seed settings with every opt-in enabled. Run `cargo test --locked --release --test crash_scrubber` and `cargo test --locked --release --lib recovery_`; confirm the tests exercise the unsafe path before changing it.
- [ ] Keep `build_diagnostics_text` local and label `--diagnostics` **local only**. Add `build_support_report(facts: &SupportFacts) -> String` in telemetry. Allowlist schema `memos.desktop-support.v1`, package version, commit, OS/arch, distribution channel, GPUI/SQLite versions, display backend if known, view, safe mode, store state, writer state, step timings and fixed error codes. Use `unknown` for unavailable facts. No generic log attachments or raw error strings. Keep it distinct from the SDK's `src/support-bundle.ts` format.
- [ ] Route **Copy diagnostics**, the crash dialog and new `--support-report` through the same report. Preview the exact text before copying; leave upload off. For `DB_BUSY`, `STORE_ACCESS`, `WRITER_UNAVAILABLE` and `GRAPH_UNAVAILABLE`, show Retry, Choose folder, Writer settings and Open in 2D respectively. Add version, package, display session, reproduction steps and this safe output to the issue form.
- [ ] Parse `--safe-mode` before loading a saved store or starting integrations. Launch at the picker in List with default bounds, no ambient motion, writer, scanning, automatic update check or crash upload. Ignore broken preferences **without overwriting them**. Run `--support-report` without creating a window, including when GPUI cannot initialize. Repeat the tests and verify normal settings return after a safe-mode launch.
- [ ] In packaging CI, build once with debug information and stripping disabled, split out the matching PDB, dSYM or ELF debug file, then strip as appropriate **before** signing. Keep symbols private by version, target, build ID and SHA. See [Cargo profiles](https://doc.rust-lang.org/cargo/reference/profiles.html). Resolve one known fixture frame per platform to its Rust file and line; a mismatched artifact must be rejected. The existing `--crash-test` is debug-only: use a controlled CI fixture, not a deliberate crash in an end-user build.

**Exit:** a tester can file an actionable issue offline without sending their DB, and the maintainer can identify the exact binary and source line.

## 3. Finish first run

**Files:** `A/src/ui/views/{onboarding.rs,sidebar.rs,mod.rs,palette.rs}`, `A/src/ui/{app.rs,db_watch.rs}`, `A/src/ui/app/{search_ui.rs,shortcuts.rs,recall_lab_ui.rs}`, `A/src/core/{settings.rs,store_cache.rs,write_bridge.rs}`, `A/build.rs`, `A/Cargo.toml`. Add `A/fixtures/atlas.sql`, `A/src/ui/app/store_session.rs` and `A/tests/desktop_session.rs`.

- [ ] Add `sample_never_replaces_saved_store` and `late_results_cannot_cross_stores`: start a slow A query, enter sample B, finish A, exit B. Assert no A content in B, no B history in A, no writer subprocess, unchanged original settings and unchanged logical store contents. Use two temporary homes and synthetic stores only. Gate the test target on `gui`, as for `crash_scrubber`. Run `cargo test --locked --release --test desktop_session`.
- [ ] Build a small offline fixture with fixed IDs, dates, sources, a real contradiction, an unrelated project and a linked lockfile note. Use build-time SQLite with FTS5 to turn `fixtures/atlas.sql` into a fresh file in `OUT_DIR` for GUI builds only. Embed the result. Materialize it in a private disposable directory, close it before cleanup and never run fixture SQL against a selected path. No runtime downloads or writes to a user's DB.
- [ ] Add `StoreKind::{Personal,Sample,Backup}` and `StoreSession::open(path: PathBuf, kind: StoreKind) -> Result<StoreSession, DbError>`. Probe the candidate before switching. Wait for any in-flight mutation to finish or report an uncertain outcome; never silently replay it. On success stop the previous watcher and writer, invalidate `SharedStore`, clear selection, caches, undo, graph, queries and pending actions, then install the new session. Reject stale callbacks with `StoreSession::accepts(epoch: u64) -> bool` using monotonically increasing epochs, including A -> B -> A. On failure leave the previous store usable.
- [ ] Extend `OnboardingEvent` with `ExploreSample` and reuse the session transition for Open, Create and Exit sample. For a personal store, show path origin in the order `--db`, `MEMOS_DB`, saved preference, default. Use in-memory view state for sample/backup; disable mutations, optimize and persisted recents there. Explicitly revalidate the writer before re-enabling it on a personal store.
- [ ] Implement the [first minute](../specs/2026-12-13-memos-desktop.md#the-first-minute). Keep one store/status label, use `ThemePalette` and `primary_shortcut_label`, and restore focus to the opener on dismissal. Make the Review badge and its destination share a count. Add a no-results reset, an empty-store next step and a schema-specific help action. Don't require the writer for browsing. Describe What-If as simulation.
- [ ] Repeat the session tests. Verify keyboard-only, IME input, paste, tab order, visible focus, light/dark, 900x600, 200% scaling and long paths. Check labels with Narrator, VoiceOver and Orca; record actual gaps rather than promising full screen-reader support. Test a missing, incompatible, empty, busy and disconnected store and a native install with Node absent.

**Exit:** a first-time user can finish the sample and return to their store with networking off. If switching is not safe, keep the sample isolated in its own launch rather than share state.

## 4. Prove recovery

**Files:** `A/src/core/export.rs`, `A/src/ui/app/{export_ui.rs,store_session.rs}`, `A/tests/desktop_session.rs`, `docs/desktop-app.md`.

- [ ] Add `backup_sees_uncheckpointed_commit`: keep the writer connection open on a temporary WAL fixture, disable automatic checkpoints, commit a unique last note and call existing `backup_store(db_path: &Path, target: &Path)`. The reopened backup must contain that ID. Test truncated files, wrong manifests, a full destination and cancellation. Run `cargo test --locked --release --test desktop_session backup_`.
- [ ] Reuse [SQLite online backup](https://www.sqlite.org/backup.html) and existing `BackupReport`. Add `verify_backup(report: &BackupReport) -> Result<(), ExportError>` to recheck the newly written snapshot, manifest and counts against each other, not a changing live store. Reject a target aliasing the source. Only show success after both files are complete and verification passes.
- [ ] Add **Open backup read-only** using `StoreKind::Backup`. No in-place replacement, writer activation or saved-default changes. If verification fails keep the original open, mark the failed output unusable and offer a different destination. Repeat the tests; on a clean account open the verified copy, find the final note and return to the original.

**Exit:** the user has proof that their backup opens. Destructive restore is not part of this release.

## 5. Prove native installs

**Files:** `.github/workflows/desktop-release.yml`, `A/Cargo.toml`, `A/packaging/macos/{Info.plist,build-dmg.sh}`, `packaging/flatpak/io.github.markgatcha.memos.{desktop,metainfo.xml}`. Add `A/wix/main.wxs` and `scripts/check-desktop-artifacts.py`.

- [ ] Start with an incomplete artifact directory. `python scripts/check-desktop-artifacts.py dist` from the root must reject a missing, empty, duplicate or wrong-architecture artifact and a GUI package containing `memos.exe`. Require the seven native staging outputs (MSI/ZIP, DMG/macOS tar, DEB/RPM/Linux tar) plus the Flatpak after 6. Verify binary architecture, file lists and internal versions on the native runners. In a no-tag rehearsal expect the workflow's `-dev.<sha>` suffix on staging names, not in the three-field MSI product version.
- [ ] **Windows:** install pinned compatible WiX and cargo-wix tooling. From `A/`, run `cargo build --release --locked --bin memos-desktop`, then once `cargo wix init --binary target/release/memos-desktop.exe`. Review and commit the GUI-only source with the original upgrade GUID, icon, Start menu entry and no CLI PATH change. [WiX defaults include all binaries](https://docs.rs/cargo-wix/latest/wix/initialize/struct.Builder.html); see also [#93](https://github.com/Markgatcha/memos/pull/93). CI runs `cargo wix --no-build --nocapture`; fail if the MSI is missing. Sign the EXE before packaging and the MSI after, with [SHA-256 timestamping](https://learn.microsoft.com/en-us/windows/win32/seccrypto/time-stamping-authenticode-signatures). Require `Get-AuthenticodeSignature` status `Valid` for both.
- [ ] **Windows upgrade drill:** install a disposable lower-version MSI, launch, set a preference, upgrade, verify one installed entry and the same store, then uninstall. Confirm a pre-existing `memos` command still resolves identically. [MSI compares three version fields](https://learn.microsoft.com/en-us/windows/win32/msi/productversion); a `-dev` filename is not an upgrade test.
- [ ] **macOS:** verify `arm64` with `file`, provision a Developer ID identity in the protected signing job, build the app bundle, sign with hardened runtime, package the DMG and use [notarytool and stapling](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). Require `xcrun stapler validate "$DMG"`, `codesign --verify --strict --verbose=2 "$APP"` and `spctl --assess --type execute --verbose "$APP"` on the downloaded, mounted app. Drag to Applications and open from Finder on a clean Mac. A raw macOS tarball is not a signed app bundle; label it developer-only or withhold it.
- [ ] **Linux native:** build on the oldest supported glibc baseline for each family, not a moving `ubuntu-latest` assumption. Inspect `dpkg-deb -I`, `dpkg-deb -c`, `rpm -qpR` and `rpm -qpl` on the outputs. Resolve actual runtime library dependencies on minimum-target clean images. Test `sudo apt install ./<file>.deb` and `sudo dnf install ./<file>.rpm` with actual filenames. Launch from the desktop menu and check icons, app grouping, file chooser and native opt-in writer. Remove any unverified distro claim.
- [ ] Re-run the inventory test from a merged staging directory. Review privileged signing separately from untrusted PRs. If certificates or notarization are unavailable, label that platform a preview, not a trusted stable install. Do not instruct users to bypass OS protections.

**Exit:** each promised installer has an install/upgrade/uninstall record on an actual target, including an offline launch without development tools.

## 6. Ship a Flatpak

**Files:** `packaging/flatpak/`, `A/src/core/{write_bridge.rs,update_check.rs}`, `A/src/ui/app.rs`, `.github/workflows/desktop-release.yml`, `scripts/check-desktop-artifacts.py`.

- [ ] Follow the [Flatpak runbook](2026-12-13-flatpak-runbook.md) through the pre-tag bundle test. Capture the first failure on a clean Linux builder. The source at the candidate SHA, not a nonexistent future release tag, is the rehearsal input.
- [ ] Add `flatpak_never_launches_host_writer` with a fake launch counter. Gate actual writer activation, not just its button. Test stored write-mode preferences, custom commands, file ingest and agent setup. In this distribution offer native builds for host integration; never silently run host commands or silently broaden access.
- [ ] Include a separate Flatpak job in the existing artifact workflow. Have the draft depend on it, include its checksum and select only the public bundle, not the builder repo or private debug files. Verify the eight-output staging inventory. Run both X11 and Wayland smoke tests.
- [ ] After a public tag, a human maintainer completes the Flathub steps. Do not advertise the Flathub command until a fresh account can install from that remote.

**Exit:** the bundle installs and explores the sample on a second machine. Native builds retain existing opt-in MCP behavior. Flathub acceptance is not a launch dependency.

## 7. Prototype Memory Atlas

**Files:** `A/src/core/{db.rs,model.rs}`, `A/src/ui/views/graph.rs`. Add `A/src/ui/views/graph/atlas.rs` with unit tests. No new database or renderer dependency.

- [ ] Start with `atlas_layout_links_are_not_evidence`, `atlas_equal_dates_are_finite`, `atlas_pick_prefers_front` and `atlas_cluster_is_not_memory`. Use a three-note fixture with one real edge, one contradiction and a generated neighbor link. Run `cargo test --locked --release --lib atlas_`. Assert zero generated neighbors under **Focus links**, a single front hit for coincident points and no memory ID for a cluster.
- [ ] Preserve `GraphMode` as grouping. Add `Projection::{Flat,Depth}` to `GraphView`. Use the current `spawn_graph_load` -> `ReadOnlyStore::load_graph_snapshot` -> `compute_graph_layout` path, not another SQL query per frame. Start with Namespace and Contradictions. Preserve the existing 2,000-node cap and disclose aggregation and the 50,000-row scan ceiling rather than implying unlimited totals.
- [ ] Keep stored links and contradiction evidence distinct from synthetic chains and cluster connectors. `is_layout_relation` does not cover `"cluster"`. Record origin at construction if stored relation names collide; never manufacture evidence from a string or proximity. The current snapshot deduplicates endpoint pairs. For **Compare both**, consult real detail data before claiming direction, multiplicity or provenance.
- [ ] Implement `AtlasScene::from_layout(layout: &ComputedLayout) -> Self` off the UI thread. Retain original indices and stable keys. Normalize XY by the larger layout extent (minimum 1). For positive creation timestamps use `z = 0.6 * ((t - oldest) / span - 0.5)` in floating point. Use `z = 0` for equal dates, unknown dates and aggregate hubs; label unknowns and hubs separately. Store adjacency for real one-hop focus.
- [ ] Implement `AtlasScene::project(&self, camera: Camera, size: [f32; 2]) -> ProjectedFrame` and `ProjectedFrame::pick(&self, point: [f32; 2]) -> Option<usize>`. Use logical pixels, yaw/pitch around the selected pivot, bounded zoom and perspective with a positive near plane. Reject non-finite or clipped points. Sort far-to-near with key ties, pick front-to-back using the same visible radii. Test zero-size resizes, near-plane crossings, shuffled inputs, singletons and exact ties. Re-run `atlas_`.

**Exit:** a deterministic synthetic scene can be rotated and picked correctly, and disabling depth returns the original 2D layout. No per-frame DB work or schema migration.

## 8. Qualify the 3D preview

**Files:** `A/src/ui/views/{graph.rs,graph/atlas.rs,palette.rs}`, `A/src/ui/app/{shortcuts.rs,recall_lab_ui.rs}`, `A/src/ui/app.rs`, `A/scripts/bench_frames.py`, `A/tests/smoke_bench.rs`, `docs/desktop-perf.md`.

- [ ] Add `atlas_filter_change_drops_old_pick` and `atlas_idle_does_not_schedule_frames`. Switch filters mid-drag, remove the selected ID and enter/leave preview. Assert no old inspector content or stale hit target, retained 2D viewport on return, and no background animation requests.
- [ ] Reuse `paint_graph_canvas`, label collision handling and `GraphEvent::{Inspect,SelectMemory}`. Show a labeled `2D | 3D Preview` switch, **Focus links**, **Fit**, **Reset** and a dated legend. Draw thin subdued links first, then depth-sorted nodes and selected/readable labels. Prioritize the selected note, direct neighbors and cluster names. Mark contradictions with text and a distinct pattern. Do not draw layout links as evidence or export them.
- [ ] Drag empty space to orbit, Shift-drag to pan, wheel/pinch to zoom, click to inspect, Enter to open, Esc to leave focus. Provide named keyboard controls and a synchronized related-memory list. A cluster offers **Filter group**, never a fake inspector. Keep search/selection between views, clear stale snapshots, and explain unsupported modes with **Use 2D**. Turn off existing constellation drift in depth mode; honor `--no-fun` and reduced motion without disabling navigation.
- [ ] Extend the frame harness to replay the same 300-frame orbit five times for 96, 500 and 2,000 visible nodes plus a clustered 50k store, with 2D as control. Record p50/p95, peak process RSS, time to first scene, GPU, OS and idle redraws after settling. Time actual frames, not just the projection. Build with `cargo build --locked --release --features frame-bench --bin memos-desktop`; run `python scripts/bench_frames.py "$EXE" "$DB" 300 5` per fixture with absolute executable and synthetic DB paths. The current harness only drives List/Graph; require a distinct orbit result.
- [ ] Re-run `cargo test --locked --release --test smoke_bench -- --nocapture` and `cargo test --locked --release --lib atlas_`. On a reference host enforce the existing 10k warm/cold FTS p95 budgets (under 30/60 ms), 2k layout under 250 ms and 50k headless RSS under 200 MB where measured. Never substitute these for GUI frame times or GUI RSS.
- [ ] Apply the [preview gates](../specs/2026-12-13-memos-desktop.md#memory-atlas-time-you-can-inspect). On dense scenes cull offscreen labels and nonessential edges before reducing detail. If still slow, default to focused neighborhoods or keep the preview internal. If projection fails, reset to 2D with the selection intact. A GPUI window initialization failure is different: offer the headless report, not a promise of software rendering.

**Exit:** testers can explain the conflict, and no one needs 3D to use the app. Only evaluate an offscreen GPU renderer if measured projection/paint cost justifies it.

## 9. Rehearse, release and recover

**Files:** `docs/{releasing.md,desktop-app.md,desktop-perf.md}`, `A/{README.md,CHANGELOG.md}`, `website/app/desktop/page.tsx`, `.github/workflows/desktop-release.yml`. Record the evidence in the release review, not in user data or committed build output.

- [ ] In a clean candidate checkout, run the commands below on all three OSes in Bash with an isolated test profile. Require success, nonzero test counts, no unexpected skips, and review the smoke metrics. Run the ignored `writer_e2e` test separately against a pinned local SDK writer on a disposable native profile; explicitly set `MEMOS_WRITER_E2E` to its command and confirm the writer actually ran.

```bash
set -euo pipefail
cd apps/desktop-gpui
MEMOS_DESKTOP_HOME="$(mktemp -d)"
export MEMOS_DESKTOP_HOME
export MEMOS_DB="$MEMOS_DESKTOP_HOME/fixture.db"
cargo fmt --all -- --check
cargo clippy --locked --release --all-targets -- -D warnings
cargo test --locked --release --lib
cargo test --locked --release --test crash_scrubber
cargo test --locked --release --test desktop_session
cargo test --locked --release --test smoke_bench -- --nocapture
cargo test --locked --no-default-features --features cli
cargo build --locked --release --bin memos-desktop
./target/release/memos-desktop --self-test
./target/release/memos-desktop --support-report
```

- [ ] Run `cargo test --locked --release --test writer_e2e -- --ignored --nocapture` only after the writer setup above. Require a real store/supersede/revert result, not the missing-environment early return. Run `cargo deny check` and the existing workflow lint. Verify the actual packaged app separately.
- [ ] Fill the matrix with `SHA | artifact hash | OS/version | GPU/session | install | first run | search | backup | 2D/3D | report | upgrade | uninstall | tester`. Below are **targets**, not passed results. A headless container cannot sign off a GUI.

| Required lane | Package and specific check |
| --- | --- |
| Windows 11 x64, 100% and 150% | MSI + ZIP; installed shortcut, non-ASCII path, no console flash, SDK unaffected |
| macOS arm64, current and previous supported OS | Downloaded DMG; Gatekeeper, Cmd shortcuts, close/reopen, external display |
| Ubuntu 24.04 LTS GNOME Wayland and Debian stable X11 | Flatpak; DEB only where verified, older glibc and portal behavior |
| Fedora stable GNOME Wayland | Flatpak + RPM, SELinux defaults, live WAL refresh |
| Arch or openSUSE Tumbleweed KDE Plasma Wayland | Flatpak, fractional scaling, file/folder portal and launcher ID |
| Mint Cinnamon X11 or equivalent additional X11 host | Flatpak, fallback socket and older integrated graphics |

- [ ] Test one integrated GPU and one discrete GPU across the Linux lanes. Verify actual graphics requirements; [Zed's Linux notes](https://zed.dev/docs/linux) describe upstream Vulkan issues, not proof of this fork's hardware support. Record driver and startup failure separately from 3D performance. Add Windows ARM, Intel Mac and Linux ARM only with binaries and tests.
- [ ] On the website, lead with one verified download per OS plus **All downloads**, checksum, architecture, signing state, read/write differences and uninstall options. Before editing any website code follow `website/AGENTS.md`. Record a 45-second offline walkthrough using the sample only. Remove stale performance claims; publish measured values and fixture/method with the build SHA.
- [ ] Before tagging, refuse upload to an already published release instead of the current unconditional `--clobber`. Require a reviewed SHA, an unused `desktop-vX.Y.Z` and explicit maintainer approval. Have the maintainer tag that commit. Verify the resulting draft remains `--latest=false`, the SDK pipelines did not publish and `sha256sum -c SHA256SUMS.txt` passes on the **downloaded** assets. Repeat installed smoke checks on the exact signed draft; manually approve publication.
- [ ] After publication, test public links without a maintainer session. Check install reports at 24 hours and seven days. For data risk, stop recommendations and update prompts for the affected build, mark it withdrawn and document a safe version or read-only workaround. Preserve user files and all tags; fix forward with a higher version. Rehearse this with a simulated bad package before launch.

**Exit:** the checklist links to evidence, not just green compilation. The app can be installed, understood, diagnosed and safely left without a cloud account or a CLI.
