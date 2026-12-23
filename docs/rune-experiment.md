# Experiment: replacing GPUI with Rune in MemOS Desktop

- **Date:** 2026-11-29
- **Branch:** `experiment/rune-gpui-switch`, based on `origin/dev`
- **Rune version tested:** `dev` rev `596e51e77b30`, committed 2026-11-30 02:59 UTC
- **Spike code:** [`apps/desktop-rune-spike`](../apps/desktop-rune-spike/README.md)
- **App under study:** `apps/desktop-gpui` (crate `memos-desktop`). It was not modified.

## Verdict

**Switching is technically feasible, but don't do it now.**

Rune is a real, native, GPU-rendered Rust UI framework. It already covers almost every capability the desktop app gets from GPUI or adds on top of it:

- typing in other languages (IME);
- screen-reader support;
- long lists that only draw visible rows;
- vector paths for the graph;
- the Windows Mica background;
- native file dialogs;
- the clipboard;
- multiple windows;
- headless tests.

The spike ported the crash-report window. It compiled on the first `cargo check`. Its 9 tests pass. It renders headless through Direct3D 12 and opens a real window on Windows.

The blockers are maturity and the first Windows measurements, not missing capabilities:

- **Rune is five weeks old.** Its GitHub repository was created on 2026-10-22.
- **It has no releases.** It is pre-release and can only be used as a pinned git dependency.
- **It changes very fast:** about 3,800 commits so far, and about 1,160 in the last week.
- **Windows is never built or tested in its CI.** Open issue [#2756](https://github.com/anomalyco/rune/issues/2756), filed 2026-11-28.
- **The first Windows numbers are worse than GPUI's.** The release spike took about 0.7 s warm to show one small window, and its binary is 25.3 MB, more than the entire GPUI app (18.86 MB). It did sit at 0 % CPU when idle. See §4.
- **A full switch is a rewrite of the UI layer, not a port.** That is about 29.6k lines and an estimated 12–17 engineer-weeks.

Revisit when the conditions in [Recommendation](#8-recommendation) are met.

## 1. What "Rune" is (research)

Several Rust projects are called Rune. The one meant here is **[anomalyco/rune](https://github.com/anomalyco/rune)**, described as "Rune: Native UI framework". It comes from Anomaly, the company behind opencode. The others are not UI frameworks:

- `rune-rs/rune` is an embeddable scripting language;
- `rune` is also the name of an Emacs core written in Rust;
- Runebender is a font editor.

The earlier read-only pass for this experiment concluded that no Rune UI framework exists and suggested iced as a stand-in. That was outdated knowledge, not a research result. Rune appeared after that knowledge was current, so **no substitution was needed.**

| Property | Finding (2026-11-29) |
|---|---|
| What it is | A native Rust UI framework with its own GPU renderer, text engine, Taffy-based layout and spring animation. Every app can also run headless: render to PNG, dump the element tree, and drive it with scripted input. |
| Platforms | macOS (its own Metal backend by default), Windows (wgpu on Direct3D 12, with a software fallback), Linux (Vulkan; X11 and Wayland), iOS, Android, and web (WebGPU or WebGL2, experimental). |
| Maturity | **Pre-release.** No tagged releases and nothing on crates.io: `cargo search rune-ui` finds nothing, although the README describes planned `rune-ui` dev snapshots. Apps must pin a git rev of `dev`, which is never rewritten. |
| Supply chain | Apps must repeat **8 `[patch.crates-io]` entries** for Rune's patched copies of `winit`, `sctk-adwaita`, `parley_engine`, `wgpu-hal`, `naga`, `accesskit_windows`, `accesskit_macos` and `accesskit_atspi_common`, all at the same rev. Cargo doesn't inherit patches from a dependency. |
| Activity | About 8.8k stars, 398 forks and 14 contributors. About 3,800 commits since 2026-10-22, roughly 100 per day. 116 open issues and pull requests. |
| Contribution model | "We don't take pull requests. Have your agent open an issue … our agents usually turn it around fast." Development is largely agent-driven. |
| CI coverage | Linux: `cargo check` only. macOS: test suites on a schedule. **Windows: not compiled in CI at all** ([#2756](https://github.com/anomalyco/rune/issues/2756)). A downstream app (Retone) filed that issue while planning its Windows port. |
| License and toolchain | MIT. Rune pins Rust 1.99.1; the spike built on stable 1.100. |
| Known users | The README demos a coding-agent app built with Rune (`demo/opencode/`). Retone, a macOS app, is planning Windows and Linux ports (from #2756). |

## 2. Rune's model compared with GPUI's

GPUI and Rune feel alike on the surface: both use builder chains, flexbox layout (both on Taffy) and GPU-instanced drawing. Underneath, they organise an app differently.

| Concern | GPUI (what memos-desktop uses) | Rune |
|---|---|---|
| State | One `Entity<T>` per view, mutated through `Context<T>`, redrawn after `cx.notify()` | **One app state `S`**. `fn view(&S, &mut Cx<S>) -> El` runs again after handlers. A diff retargets animated properties. |
| Talking between components | `cx.emit`, `subscribe` and `observe` (106 call sites in `ui/`) | None needed: handlers get `&mut S` and call methods directly |
| Async work | `cx.spawn`, `background_executor()`, `WeakEntity::update` (79 spawns) | `rune::task::spawn` or `Latest<T>` plus a `Waker`. Results land in `poll(&mut S, …)` on the UI thread. |
| Elements | `div()` with `Styled` and `InteractiveElement` (Tailwind-like) | `el()`, `row()`, `col()`, `text()`: `.fill`, `.radius`, `.border`, `.on_press_tx` |
| Keyboard | `actions!`, `KeyBinding` and `key_context` (38 bindings) | DOM-style `on_key_preview` / `on_key` / window `on_key`. **There is no action or keymap layer, so we would build one.** |
| Text input | Hand-written `TextInput` (`EntityInputHandler` plus a custom `Element`) | Built-in `TextEdit` / `text_input` with IME (Windows IME shell included), undo, spellcheck and rich clipboard |
| Long lists | `uniform_list` | `.virtual_rows(..)` |
| Custom drawing | `canvas` with `paint_quad` / `paint_path`, plus `lyon` | `canvas(Shape)` and `Path` (quadratic and cubic curves, SVG path data), `Area` triangulation with hit-testing, or a custom `Compositor` pass |
| Accessibility | `.role` and `aria_*` (278 calls) | `.role`, `.label`, `.checked` and others, through AccessKit. On Windows that is UI Automation, with headings and landmarks patched in. |
| Mica background | Hand-written `DwmSetWindowAttribute` FFI in `app.rs` | Built in: `WindowBackdrop::{Mica, MicaAlt, Acrylic, Blur}` |
| Folder picker | `cx.prompt_for_paths` | The `native-file-dialog` feature (rfd on Windows and macOS, the XDG portal on Linux) |
| Motion | Hand-rolled (`ui/motion.rs`) | Springs, presence transitions and shared-element motion on every property |
| Tests | `#[gpui::test]` | A headless `Runtime`: `find(key)`, `pointer_down/up`, `take_path_requests`, an in-memory clipboard, PNG snapshots and tree dumps |
| Passing launch data | `open_window(.., move \|..\| View::new(captured))` | `AppSpec::init` is a plain **`fn() -> S`**, so captures are impossible and launch data goes through a static (`OnceLock` in the spike) |

**What the model change means.** GPUI encourages a tree of stateful entities wired with events. Rune wants one state tree plus pure view functions. That is arguably simpler, and it is easier to test. But `MemOSApp` (`ui/app.rs`, 9.1k lines) is mostly code that coordinates child entities, and almost none of it carries over. Its 106 subscriptions, 79 spawns and 38 key bindings have to be redesigned, not translated.

## 3. How deeply GPUI is embedded

These numbers were re-measured on this branch with `rg`. They match the earlier read-only pass to within regex differences.

| Area | Size | Uses GPUI? | Reusable by another UI? |
|---|---|---|---|
| `src/core/*`: database, model, settings, harness, write bridge, health, captures, packs | 14.6k lines, 63 tests (with `cli.rs`) | **No.** The word "gpui" appears only in test strings. | **Yes, today.** The spike depends on `memos-desktop` with `default-features = false` and builds without GPUI. |
| `cli.rs`, `bin/memos.rs`, `ui/request.rs` | About 1.4k lines | No | Yes |
| `main.rs` | 138 lines | Only through 3 entry functions | Yes |
| `telemetry.rs`: crash scrubber, diagnostics, log folder, startup timeline | 1.2k lines | Only `GPUI_VERSION`. It needs `sentry` and `tracing`. | **No, as wired.** It compiles only under `gui`, which also turns on `gpui`. The spike had to **copy** `log_dir` and `build_diagnostics_text`. |
| Theme palette (`ui/views/mod.rs`) and `ui/motion.rs` | Part of 1.9k lines, and 129 lines | Values stored as `gpui::Hsla` | The values are plain data, but they live in GPUI-only files. The spike re-typed them as hex. |
| Graph layout, viewport-fit and hit-testing maths (`ui/views/graph.rs` lines 1628–2345) | About 700 of 3.4k lines | No | Plain maths, but stuck in a GPUI-only file |
| The rest of `ui/` | **About 29.6k lines in 25 files, 45 tests** | Throughout: 14 `Render`/`Element` impls, about 350 `Entity`/`Context`/`Window` references, 106 event wiring calls, 79 spawns, about 200 focus and keyboard references, 278 accessibility calls | Has to be rewritten |

The hardest pieces:

1. **The `MemOSApp` coordinator** (9.1k lines plus 2.8k in `ui/app/*`).
2. **The graph:** custom painting, `lyon` curves, pan and zoom, hit-testing and labels.
3. **Keyboard handling:** actions, key contexts and focus.

The custom text input is no longer a hard piece. Rune's built-in editor would *replace* it, so that part of a port deletes code.

`DESIGN.md` says strings are stored as GPUI's `SharedString` type. The core actually uses plain `Arc<str>`, so that line is out of date.

## 4. Proof of concept: the crash-report window

**Why this window:** `ui/crash_dialog.rs` (246 lines) is a complete window that exercises the usual seams:

- an async file read;
- three buttons;
- a background job that writes to the clipboard;
- opening a folder in the file manager;
- quitting;
- themed styling;
- a scrollable body.

**What was built** (`apps/desktop-rune-spike`, a standalone workspace):

| File | Lines | What it is |
|---|---|---|
| `src/model.rs` | 143 (50 are tests) | A framework-neutral screen model. `CrashDialog` state, `Intent` (the buttons) and `Effect` (open folder, build diagnostics, copy, quit). GPUI or Rune could sit on top of it. |
| `src/main.rs` | 286 (about 90 are tests, about 25 write a sample report) | The Rune window. `Latest<io::Result<String>>` reads the report, `Latest<String>` builds the diagnostics, `poll` lands both, and `Tx::copy`, `Tx::open_path` and `Tx::quit` do the rest. |
| `src/theme.rs` | 71 | The palette slice as hex. `hsla(..)` entries were converted by hand. |
| `src/diagnostics.rs` | 82 | **A copy** of telemetry's GPUI-free functions (see §3) |

**How it went:**

- The view code maps almost line for line:

  | GPUI | Rune |
  |---|---|
  | `div().flex().flex_col()` | `col()` |
  | `.bg` | `.fill` |
  | `.rounded` | `.radius` |
  | `.border_1().border_color(c)` | `.border(1.0, c)` |
  | `.on_click(cx.listener(..))` | `.on_press_tx(\|s, tx\| ..)` |
  | `.when(copied, ..)` | `.children(copied.then(..))` |

- `cargo check` passed **on the first attempt with zero warnings**, after about 30 minutes reading Rune's README and source.
- The only two snags were in the tests:
  1. Writing to `rt.state` directly doesn't re-run the view; you have to use `Runtime::update`. That is the same rule as GPUI's `cx.notify()`.
  2. Asserting `Latest::is_pending()` raced the worker thread, so the test was rewritten to check deterministic state.
- **Tests:** 9 pass, 3 runs in a row:
  - 5 model and theme unit tests;
  - 4 headless Rune tests: everything is laid out, Open logs sends the right path request, Copy starts only one build, and the full copy flow puts text on an in-memory clipboard and shows the badge.
- **Headless render:** `cargo run -- --snap crash.png --scene copied` drew the window through wgpu and Direct3D 12 on an Intel UHD iGPU. The layout matched the GPUI window: header, report path, scrolling report and three buttons. The font is different: Rune ships Inter by default.
- **Real window:** the debug executable opened a native window titled "MemOS — Crash report" and was still responsive 4 s later.

**Build cost on this machine** (Windows 11, from a clean target directory):

| Step | Rune spike | GPUI crate (for comparison) |
|---|---|---|
| Crates in `Cargo.lock` | **484** (including memos core) | 745 |
| `cargo fetch` | 66 s. The Rune git repository is about 190 MB. | – |
| `cargo check` from scratch | 1 min 44 s, 538 MB target | 2 min 02 s (`--all-targets`), 578 MB target |
| `cargo test` build (debug codegen) | 3 min 07 s, 1.7 GB target | not run |
| Release build (`lto = "thin"`, `codegen-units = 1`, strip) | 8 min 57 s | not run |
| Release binary | **25.3 MB** (25,325,056 B) for one window, with Rune's default features | 18.86 MB for the **whole** app (`DESIGN.md`, 2026-11-16) |

**Runtime numbers.** All on one Windows 11 laptop with an Intel UHD iGPU. The release rows are 3 launches each.

| Measurement | Value |
|---|---|
| Headless GPU setup (debug build) | 1,367 ms on the first-ever run (cold shader and driver caches); 149 ms on the second run |
| First frame (debug build) | 118–127 ms (unoptimized; about 1,330 glyphs, 13 layout nodes) |
| Release: time until Windows reports the window (`MainWindowHandle`, polled from PowerShell) | **2.1 s cold, then 0.69–0.74 s warm** |
| Release: memory 3 s after the window appeared | 77–90 MB working set, about 65 MB private |
| Release: idle CPU, 5 s at rest | **0 %**: nothing is drawn while the window is at rest |

These can't be fairly compared with GPUI's 147–163 ms first frame for the full app. The spike draws one small window, the GPUI number comes from the app's own internal timeline, and only the GPU setup row measures the same thing. Even so, about 0.7 s before a single small window appears is a warning sign.

- Rune's start-up claims are for macOS: "about 300 ms after `open` on Apple silicon", 0.13 ms mean CPU per frame and about 11 ms GPU setup.
- Rune's GPU prewarm (`prewarm_gpu`) works on macOS only. Its docs say "Elsewhere it does nothing".
- `RUNE_GPU_LOG=1` names the adapter (D3D12 on the Intel UHD) but gives no timing breakdown, so where the 0.7 s goes was not investigated within the timebox.

The binary size is also unexpected for one dialog. The spike uses Rune's default features (media and audio, Hunspell, SVG, the bundled Inter font, AccessKit). Turning features off might shrink it, but that was not tried.

## 5. Effort estimate for a full port

Assumptions: one engineer who knows the codebase, feature parity, and the same tests.

| Work | Estimate |
|---|---|
| Redesign state and orchestration: `MemOSApp` (9.1k lines) and `ui/app/*` (2.8k lines) into one state tree, with `Latest`/`poll` replacing 79 spawns and direct calls replacing 106 subscriptions | 3–4 weeks |
| A keymap and actions layer on top of `on_key` (38 bindings, focus contexts, command palette wiring) | 0.5–1 week |
| Views: list (virtualized to 50k), sidebar, detail, brief, review, palette, onboarding, momo and kit (about 11.3k lines) | 3–4 weeks |
| Graph (3.4k lines): `canvas` + `lyon` to Rune `Shape`/`Path`/`Area`, pan and zoom, hit-testing, label culling. **This is the main performance risk.** | 1.5–2.5 weeks |
| Text input: delete the custom `TextInput` and use Rune's `TextEdit` | About 0.5 week (removes code) |
| Platform work: Mica, folder picker, Segoe Fluent Icons lookup, crash dialog, window chrome | 0.5–1 week |
| Untangle telemetry and theme from GPUI (§8 step 1) | About 0.5 week |
| Port 45 UI tests and `self_test.rs` (761 lines) to Rune's headless runtime | 1–1.5 weeks |
| Windows hardening and checks: performance gates against `DESIGN.md`, Narrator/NVDA, high DPI, IME. Rune's CI doesn't do this for us. | 1.5–2 weeks |
| **Total** | **About 12–17 engineer-weeks.** Confidence: low to medium. |

After the port there is also an ongoing cost. Every Rune bump moves 9 git pins in lockstep, against an upstream that makes about 100 commits a day and promises no API stability yet. Agent-assisted porting would shorten the mechanical view work. It would not shorten the redesign, the graph or the Windows verification, which are most of the estimate.

## 6. Performance and UX implications compared with GPUI

**Likely gains:**

- **Motion:** springs and presence animations on every property, with no view re-runs while animating.
- **Built-in pieces we currently hand-write:** text editing with IME and spellcheck, Mica, tooltips and folder dialogs.
- **Fewer dependencies:** 484 crates against 745.
- **Headless testing:** PNG snapshots, element-tree dumps and scripted input make visual regression tests cheap. GPUI's test context does not include PNG snapshot tooling.
- **Accessibility:** AccessKit with Windows patches for headings and landmarks is likely at least as good as what we have now.

**Neutral or unknown:**

- **Rendering:** both are GPU-instanced and Taffy-based. Rune draws through wgpu on Direct3D 12 on Windows; GPUI uses its own DirectX renderer.
- **Frame cost and the 2k-node graph:** unmeasured on Windows. Rune's Windows performance claims are untested by its own CI.

**Likely regressions or changes:**

- **Font:** text renders in Inter by default, not the system UI font, unless `AppSpec::families` is set.
- **Windows platform behaviour:** expect papercuts until Rune tests Windows. Rune's commit log shows Windows fixes still landing, for example `fix(win32): drive animations and timers during modal size-move loops` on the pinned day.
- **Start-up on Windows:** about 0.7 s warm (2.1 s cold) before the spike's single window appears, with no GPU prewarm on Windows. That sits poorly with the app's own "cold start under 400 ms" design goal and needs a proper breakdown before any switch.
- **Binary size:** 25.3 MB for one window on default features, against 18.86 MB for the entire GPUI app.
- **Idle cost (a gain):** 0 % CPU at rest in the spike. This matches Rune's claim that a resting window draws nothing.

## 7. Risks

1. **Maturity and churn.** Rune is five weeks old and pre-release, with no versioning and about 100 commits a day. The README warns: "Rune is pre-release. Pin a rev of `dev`." Every bump is a manual migration with no semantic-versioning signal.
2. **Windows is second-class.** MemOS's release gates are measured on Windows, and the app relies on Mica, DirectWrite fonts and Windows IME. Rune's CI never builds Windows, so regressions land green and we would be the ones finding them.
3. **Supply chain.** We would carry 8 vendored forks of core ecosystem crates through `[patch.crates-io]`, kept in lockstep. Rune can only be consumed from git.
4. **Governance.** Rune is one company's project, run by agents, and it doesn't accept pull requests, so our fixes would depend on its maintainers. Bus-factor and long-term commitment are unknown.
5. **Rewrite, not port.** The entity, event and action model doesn't translate, so we would have a long period with two UIs or a big-bang cut-over.
6. **Our own coupling.** Telemetry and theme are behind the `gui` feature, so any second front-end must copy code (as the spike did) until that is fixed.

**Staying on GPUI has risks too.** The app pins `gpui-unofficial = "=1.29.2"`, a community republish of Zed's GPUI, and 1.30.2 has since been published. Zed now publishes an official [`gpui`](https://docs.rs/crate/gpui/latest) crate (0.2.x) on crates.io. Moving to the official crate addresses the unofficial-republish risk at a fraction of a Rune port's cost.

## 8. Recommendation

**Don't proceed with a switch now.** Revisit when all of these are true:

- **(a)** Rune builds and tests Windows in CI ([#2756](https://github.com/anomalyco/rune/issues/2756) closed, with Windows tests green).
- **(b)** Rune publishes versioned releases (the planned `rune-ui` crates.io snapshots or tags) with a stated policy for breaking changes.
- **(c)** Rune has about 3 months of history after (a) and (b), with the commit rate settling.
- **(d)** A release build of a Rune window on Windows fits the app's own budgets: "cold start under 400 ms" (`DESIGN.md`) and a binary no larger than today's 18.86 MB. In the spike it took about 0.7 s and 25.3 MB.

Revisit sooner if GPUI becomes a blocker: `gpui-unofficial` stalls, or the official crate diverges in a way we can't follow.

**Do now, whatever we decide later** (cheap, and these make any future UI switch smaller):

1. Give `telemetry` its own feature or module, split so that scrubbing, diagnostics and `log_dir` don't need `gpui`. That deletes the spike's copied `diagnostics.rs`.
2. Move the theme palette (as hex), the motion constants and the graph layout maths into `core`, or into a UI-neutral module.
3. Write new screens in the spike's model/intent/effect shape: pure state transitions with a thin view. This works today under GPUI and makes a later port mostly mechanical.
4. Run a separate, small spike to move from `gpui-unofficial` to Zed's official `gpui` crate.

## Reproducing

```sh
cd apps/desktop-rune-spike
cargo test                                       # 9 tests: model + headless Rune
cargo run -- --snap target/crash.png --scene copied
cargo run                                        # native window, sample report
```

## Checks run (2026-11-29, Windows 11, Rust 1.100 stable)

| Check | Result |
|---|---|
| `apps/desktop-rune-spike`: `cargo check --tests` | Pass, 0 warnings |
| `apps/desktop-rune-spike`: `cargo test`, run 3 times | 9 passed, 0 failed each time |
| `apps/desktop-rune-spike`: `cargo run -- --snap … --scene loaded` and `--scene copied` | PNGs rendered through wgpu on Direct3D 12 |
| `apps/desktop-rune-spike`: debug and release executables launched | Native window opened; numbers in §4 |
| `apps/desktop-gpui` (untouched): `cargo check --all-targets` | Pass, 0 warnings |
| `apps/desktop-gpui`: `cargo test --no-default-features --features cli` | 63 passed |
| `apps/desktop-gpui`: `cargo test`, the full suite linking GPUI | Pass: 108 lib unit tests (including the UI tests), 4 `crash_scrubber`, 2 `smoke_bench` |
| `git diff origin/dev -- apps/desktop-gpui` | Empty: the GPUI crate and its lockfile are unchanged |

Sources:

- the Rune repository and README ([anomalyco/rune](https://github.com/anomalyco/rune)), and `ARCHITECTURE.md` and `crates/rune/README.md` at rev `596e51e77b30`;
- Rune issue [#2756](https://github.com/anomalyco/rune/issues/2756);
- secondary write-ups at [zeli.app](https://zeli.app/story/50394569) and [braindetox.kr](https://braindetox.kr/en/posts/rune_rust_native_gpu_ui_framework.html);
- [docs.rs: gpui](https://docs.rs/crate/gpui/latest) and [docs.rs: gpui-unofficial](https://docs.rs/crate/gpui-unofficial/1.2.7/features).
