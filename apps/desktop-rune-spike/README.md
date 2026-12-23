# desktop-rune-spike (throwaway)

This is an experiment. It ports the MemOS crash-report window from GPUI to Rune ([anomalyco/rune](https://github.com/anomalyco/rune)) to see whether a framework switch is feasible. The GPUI original is `apps/desktop-gpui/src/ui/crash_dialog.rs`. Findings and the recommendation are in [`docs/rune-experiment.md`](../../docs/rune-experiment.md).

It is a separate Cargo workspace, so `apps/desktop-gpui` and its `Cargo.lock` stay untouched. It depends on `memos-desktop` with `default-features = false`, which gives it the framework-neutral `core` without GPUI.

| File | What it is |
|---|---|
| `src/model.rs` | Framework-neutral screen model: state, intents and effects, with unit tests |
| `src/theme.rs` | The crash window's palette slice as plain hex |
| `src/diagnostics.rs` | A **copy** of the GPUI-free parts of `telemetry.rs`. Telemetry is behind the `gui` feature, which also links GPUI. |
| `src/main.rs` | The Rune window, plus headless Rune runtime tests |

```sh
cargo test                                     # model + headless Rune tests
cargo run                                      # opens the window on a sample report
MEMOS_CRASH_REPORT=path/to/report.txt cargo run
cargo run -- --snap crash.png --scene loaded   # headless PNG (debug builds)
```

Rune is pinned to `dev` rev `596e51e77b30`. Every `[patch.crates-io]` entry must use that same rev.
