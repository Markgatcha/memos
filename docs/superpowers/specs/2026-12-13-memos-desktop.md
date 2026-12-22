# MemOS Desktop: first public Rust release

Decision brief, 2026-12-13 | [Implementation guide](../plans/2026-12-13-memos-desktop.md) | [Flatpak runbook](../plans/2026-12-13-flatpak-runbook.md)

**Make it possible to answer "Why does my assistant still recommend npm?" within a minute of opening MemOS, offline, without installing Node or risking a real store.** That is a better first impression than a large graph with no obvious starting point.

This is a proposal, not a list of shipped features. It targets the GPUI desktop binary, not a replacement for the SDK or the separate Rust CLI.

## Release checklist

Each item links to its implementation steps and proof. P0 blocks a public stable release. P1 is the signature feature to prototype early and ship as a preview if it passes. Do not hold fixes to installation or data safety for 3D.

- [ ] **P0 [1. Freeze the candidate](../plans/2026-12-13-memos-desktop.md#1-freeze-the-candidate).** Resolve version, tag and CI conflicts. Produce a rehearsal from a known commit without publishing.
- [ ] **P0 [2. Make failures diagnosable](../plans/2026-12-13-memos-desktop.md#2-make-failures-diagnosable).** Copy a safe report, start in recovery mode and trace a packaged crash to a source line.
- [ ] **P0 [3. Finish first run](../plans/2026-12-13-memos-desktop.md#3-finish-first-run).** Open, create or explore a sample. Always know the active store, where it came from and whether anything can write.
- [ ] **P0 [4. Prove recovery](../plans/2026-12-13-memos-desktop.md#4-prove-recovery).** Reopen a verified backup as a separate read-only copy, including the latest committed WAL changes.
- [ ] **P0 [5. Prove native installs](../plans/2026-12-13-memos-desktop.md#5-prove-native-installs).** Check the installed Windows, macOS and Linux builds, not just archives or CI binaries.
- [ ] **P0 [6. Ship a Flatpak](../plans/2026-12-13-memos-desktop.md#6-ship-a-flatpak).** Test the downloadable bundle without broad host access. Flathub review is a separate, post-tag milestone.
- [ ] **P1 [7. Prototype Memory Atlas](../plans/2026-12-13-memos-desktop.md#7-prototype-memory-atlas).** Separate real relationships from layout links and project creation time into depth.
- [ ] **P1 [8. Qualify the 3D preview](../plans/2026-12-13-memos-desktop.md#8-qualify-the-3d-preview).** Make selection, labels, keyboard access, reduced motion and 2D fallback pass on real hardware.
- [ ] **P0 [9. Rehearse, release and recover](../plans/2026-12-13-memos-desktop.md#9-rehearse-release-and-recover).** Complete the matrix, test the download page, review the draft, publish deliberately and practice a bad-release response.

**Start here:** pair a packaging rehearsal (1, 5, 6) with a small, synthetic 3D experiment (7). Start signing arrangements immediately. Then finish the offline user journey (2-4), decide whether 8 earns a place and run 9. If working solo, follow the numbered order after checking signing access. Do not start a second renderer or another package format before the first rehearsal.

## What is actually on dev

Baseline: [remote dev at 983dee9](https://github.com/Markgatcha/memos/commit/983dee97f2fa3111a9c0ec3dcd0fdc94b3952bcd) plus the **uncommitted** `memos-dev` checkout on the research date. File references are relative to the repo. These are source observations, not claims that the builds passed.

| Evidence | Decision |
| --- | --- |
| `apps/desktop-gpui` already has onboarding, store creation, search and saved views, Today, Review, compare, backup/export, Recall X-Ray, time travel, What-If, crash scrubbing and five graph groupings. | Connect these into one useful journey. Do not spend the release rebuilding them. Review overlap with [#111](https://github.com/Markgatcha/memos/pull/111), [#113](https://github.com/Markgatcha/memos/pull/113) and [#94](https://github.com/Markgatcha/memos/pull/94) before porting work. |
| Committed crate `0.1.0`; local edits set `0.0.1`; local tag `desktop-v0.1.0` points at `cceb261`. No matching remote desktop tag was returned. [PR #127](https://github.com/Markgatcha/memos/pull/127) proposes `0.1.1`. The app changelog already contains both `0.0.1` and `0.1.0` headings. | Respect `0.0.1` as the local candidate, not a release decision. If anyone received `0.1.0`, use a higher unused version (e.g. `0.1.1` if still free). Otherwise explicitly label historical internal builds and document the first public version. Never move a tag. |
| `.github/workflows/desktop-gpui.yml` covers three OSes on relevant PRs but pushes only to `main`. [Latest dev CI](https://github.com/Markgatcha/memos/actions/runs/47594847155) failed formatting, Python lint and TS tests; it is not a desktop test result. Neither desktop workflow was in remote `main` when checked. | Get real candidate evidence before announcing binaries. GitHub [manual dispatch needs a workflow on the default branch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch). |
| `.github/workflows/desktop-release.yml` intends seven native artifacts, optional signing, checksums and a draft. No `apps/desktop-gpui/wix/main.wxs` was found. Flatpak assets exist outside that matrix; offline sources and final metadata are missing. | Fix and exercise the existing workflow, not a second release system. A missing artifact must fail its job. |
| `src/telemetry.rs` in the crate emits full DB/log paths and an install ID in diagnostics. That is different from the crash scrubber. The release profile strips symbols and aborts on panic. | Separate local troubleshooting from shareable output and keep matching private symbols. Do not depend on catching panics. |
| `website/app/desktop/page.tsx` says about **18.8 MB** for the GUI; `docs/desktop-perf.md` records a different Windows build at **12,999,680 bytes (12.4 MiB)**. Neither establishes the candidate size or full GUI memory use. | Remeasure the actual release per target. Separate installer, installed executable, process RSS and headless test numbers. Do not publish old figures as current. |

## What users may need

Evidence is uneven. These are **signals, not votes**. MemOS issues [#71](https://github.com/Markgatcha/memos/issues/71) and [#79](https://github.com/Markgatcha/memos/issues/79) ask for easier **CLI** installs, [#74](https://github.com/Markgatcha/memos/issues/74) for an offline demo and [#82](https://github.com/Markgatcha/memos/issues/82) for retrieval regression checks. The 3D direction comes from the product brief, not measured public demand.

I recounted the existing local `research/2026-12-release/issue-sample.csv`: 800 unique issue URLs, 100 per project across eight other tools. Overlapping labels include search/recall (90), setup/connectivity (76), latency/cost (63), continuity (62), freshness/cleanup (58), portability/sync (53) and isolation (46). The file is untracked here; these are counts of preassigned labels, not independently classified user requests or a representative survey. Direct examples worth designing against:

| Friction | Product response | Priority |
| --- | --- | --- |
| [A backup missed committed WAL data](https://github.com/thedotmack/claude-mem/issues/6731) | Prove a backup can be reopened before telling users it is recoverable. | First release |
| [An IPC failure was hard to explain](https://github.com/thedotmack/claude-mem/issues/3957) | Show the failing operation, safe error code and next action, even when the writer is unavailable. | First release |
| [Conflicting facts after a merge](https://github.com/getzep/graphiti/issues/934) | Highlight both sources in Atlas and compare them without changing either. | Preview |
| [A skipped write looks like success](https://github.com/mem0ai/mem0/issues/7865) | Show a receipt: stored, awaiting review, duplicate, failed or unknown. Only assert a status the writer actually returns; never automatically replay an uncertain write. | Next patch |

**Next bets, in order:** (1) the write receipt; (2) a project switcher with per-store pins and recent searches, after reconciling #111; (3) save a Recall Lab example as an expected/forbidden ID check and show a before/after diff. Promote a bet if two of five testers hit that problem independently, or immediately for data loss or cross-store disclosure. Defer cloud sync, automatic conflict resolution, a bundled Node runtime, extra graph engines and additional stores until there is evidence.

## The first minute

Keep the warm, restrained workbench, existing theme palette, native shortcut labels and inspector. The committed `website/public/desktop/desktop-{today,graph}.png` captures are older visual references, not proof of the current build. Their small graph labels and multiple unexplained counts are good regression cases.

| Time | The user does this | What MemOS should show |
| --- | --- | --- |
| 0-10 s | Opens the installed app with no store, CLI or network. | **Open store**, **Create store**, **Explore sample**. If a valid store is detected, lead with its name and count. No account, terminal or crash-consent wall. |
| 10-25 s | Chooses the sample and searches `install dependencies`. | A clearly marked **Sample / Read-only** workspace. Two dated results: an older `npm install` note and a newer `pnpm install` decision. A source and timestamp explain each. |
| 25-45 s | Opens the conflict in Graph, optionally switches to **3D**, then selects the newer decision. | Both endpoints stay selected or highlighted, the stored relationship is named, and the inspector shows the actual evidence. It is possible to do the same task from the list. |
| 45-60 s | Opens Recall Lab and mutes the old note, then exits the sample. | A clearly labeled simulation, not a claim about a recorded agent run. No writes, no leaked history and a direct return to the original store or picker. |

Professional polish here means no guessing: **Review** always counts the queue it opens, not the health heuristic. Show active store and write state in one consistent spot. Keep search focus and scroll position on back. Differentiate no store, empty store, no matches, busy, incompatible schema, access denied and missing writer. Each message gets one recovery action. For example: "This store is in use. Your data hasn't changed." with **Retry**. Make the path available locally on demand, not as the default window title.

## Memory Atlas: time you can inspect

**One question:** which decision changed, when, and what is connected to it? Add `2D | 3D Preview` inside Graph, not a sixth grouping or a new app. Default to 2D. Keep the current search, inspector, selection and five groupings. Start with Namespace and Contradictions in the prototype; enable a grouping only once its labels and picking pass.

```text
Graph   [Namespace] Tag Entity Temporal Contradictions       2D | 3D Preview
Project Atlas                 [Focus links] [Fit] [Reset]    | Decision
                                                             | Use pnpm install
  Older    o npm install  ------------.                      | Source: team notes
                                       \ contradicts         | Created: May 18
  Newer          o lockfile ------------O pnpm install       | Compare both
                                                             | Open in Recall Lab
Creation time: older at back / newer at front    3 visible    | Back to results
```

Keep the existing layout as the map. Give the oldest and newest dated memories two ends of a shallow depth range, with visible dates. Use an oblique initial camera and a subtle floor grid, not a star field. Selecting a memory isolates its one-hop neighborhood; every other node recedes. A contradiction gets a patterned line and text, not just red. Clusters show counts, not fictitious memories. Farther away does **not** mean weaker, less trustworthy or no longer true. Unknown dates get their own label. Distinguish creation time from the validity intervals in Recall Lab.

[Obsidian's local graph](https://obsidian.md/help/plugins/graph) is a useful precedent for depth-limited focus and filters. [Ware and Franck](https://vislab-ccom.unh.edu/pdfs/TOGGraph_Net.pdf) studied motion and stereo cues, not this desktop workflow. That motivates a user-controlled orbit experiment, not a claim that 3D is faster. Try real XYZ coordinates, camera projection and depth-aware selection through [GPUI canvas](https://docs.rs/gpui-unofficial/latest/src/gpui/elements/canvas.rs.html) before adding another graphics stack.

**Proposed preview gates, not measurements:** five developers, two comparable synthetic conflicts each, alternate which view is first. At least four find and explain the correct newer source without hints in 60 seconds from sample entry; measure time and mistakes separately for 2D and 3D. Keep 3D experimental if it causes more wrong-source answers. Require no continuous idle redraw, a keyboard/list alternative and p95 frame time at most 33.3 ms while orbiting 500 visible nodes on each reference machine. Keep 2D if those gates fail.

## Distribution promise

| Channel | First public target | Honest limit |
| --- | --- | --- |
| Windows x64 | Signed MSI, portable ZIP | Install the GUI, never shadow the SDK's `memos` command. |
| macOS arm64 | Developer ID signed, notarized and stapled DMG | No Intel or universal claim until independently built and tested. |
| Linux x86_64 | Direct `.flatpak` first, then Flathub; tested DEB and RPM for native integration | Flatpak is the portable **reader** by default. Native builds retain opt-in MCP writing. Raw archives are not universal installers. |

Do not promise "works on all Linux distros." Publish the actual session, GPU, distribution and architecture matrix in the guide. Keep the website honest about signing, prerequisites and which features work in the sandbox. After stable URLs and hashes exist, consider [WinGet](https://learn.microsoft.com/en-us/windows/package-manager/package/repository) and a [Homebrew GUI cask](https://docs.brew.sh/Cask-Cookbook), separately from the CLI formula.
