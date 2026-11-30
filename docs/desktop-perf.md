# Desktop app size and startup performance (Windows)

Measured work on `apps/desktop-gpui` (crate `memos-desktop`, GPUI on Windows,
x86_64-pc-windows-msvc, rustc 1.100.0), 2026-11-30. Every change below was
measured against a baseline. Changes that did not measurably help were
reverted; the one kept trade-off (app crate at `opt-level = "s"`, slightly
slower graph view) is called out with its numbers.

## Results

| Metric | Baseline | Final | Change |
|---|---|---|---|
| Release exe size | 23,611,392 B (22.5 MiB) | 12,999,680 B (12.4 MiB) | −10.6 MB (−44.9%) |
| Warm launch: first frame (n=20, interleaved) | 162.2 ms | 164.0 ms | +1.8 ms (frame now includes the rows) |
| Warm launch: first list page ready | 177.0 ms | 156.1 ms | −20.9 ms (−11.8%) |
| Warm launch: rows on screen (later of the two) | 177.0 ms + 1 frame | 164.0 ms | ≥ −13 ms (−7%) |
| Cold store file: rows on screen (n=10) | 201.1 ms | 165.2 ms | −35.9 ms (−17.9%) |
| First launch of a new exe path (wall, n=6) | 1,325 ms median | 1,438 ms median | no trend: 1.0-2.3 s spread for every build |
| Idle memory after 8 s: working set / private (n=4) | 95.7 / 87.6 MB | 95.3 / 87.6 MB | unchanged |
| 50k store: open + fast meta + first page (smoke bench) | 5.60 ms | 6.10 ms | +0.5 ms (opt-level `s`) |
| 50k store: full overview | 24.66 ms | 24.52 ms | unchanged |
| 10k store: search p50 / p95 | 2.41 / 3.58 ms | 2.41 / 3.56 ms | unchanged |
| List view draw time p50 (`Window::draw`) | 1.92 ms | 1.98 ms | within noise |
| Graph view draw time p50 | 5.94 ms | 6.39 ms | +7.7% (opt-level `s`, see trade-offs) |
| Graph layout, 10k store, namespace mode | 19.40 ms | 20.59 ms | +6.1% (opt-level `s`) |
| 50k store resident memory (smoke bench) | 29.3 MB | 28.3 MB | unchanged |

Draw-time rows come from `frame-bench` builds with fat LTO (app opt 3 vs
`s`, otherwise identical); the shipped profile uses thin LTO. Startup rows
come from one interleaved run of both executables in the same session (see
Method); absolute startup numbers move a lot between sessions on
this machine (a local console vs a remote session roughly triples GPUI's
platform init), so only same-run comparisons are meaningful.

## Changes and their measured effect

Sizes are the stripped release exe. The size steps were measured in sequence
on the code as it was before the startup change; the final row is the
current tree.

| Step | Exe bytes | Effect |
|---|---|---|
| Baseline: `lto = "thin"`, `codegen-units = 1`, `strip`, unwind | 23,611,392 | |
| `panic = "abort"` | 16,280,064 | −7.33 MB (−31.0%) |
| `opt-level = "s"` for the `memos-desktop` package only | 14,001,152 | −2.28 MB (−14.0%) |
| sentry over native TLS (SChannel) on Windows | 12,993,024 | −1.01 MB (−7.2%) |
| Final tree (adds the startup prefetch) | 12,999,680 | |

Re-checked on the final tree: the current code built with the original profile (unwind, app opt 3) is 22,376,960 B; with `panic = "abort"` 15,238,656 B (−31.9%); adding app `opt-level = "s"` gives the final 12,999,680 B (−14.7% more). The remaining gap to the baseline is the TLS change.

### 1. `panic = "abort"` in the release profile

Unwind tables and landing pads across GPUI's heavily generic code were almost
a third of the binary. It is sound for this app:

- No `catch_unwind` in this crate; GPUI uses it only in its own tests.
- A panic on GPUI's main thread already aborts, because it cannot unwind
  through GPUI's `extern "system"` Win32 callbacks.
- The crash hook (`telemetry::install_panic_hook`) runs before the abort: it
  writes the local crash report, spawns the `--crash-dialog` process, and the
  chained Sentry panic handler flushes synchronously. Checked with a dev
  build using `panic = "abort"`: `--crash-test` exits with 0xC0000409
  (abort via `__fastfail`), the crash report lands in the logs directory,
  and the "MemOS — Crash report" dialog window opens.
- What changes: a panic on a background thread now ends the process instead
  of just that thread. The crash dialog already treated every panic as a
  crash, so the app no longer keeps running in an unknown state behind it.

Cost: test targets ignore `panic` and keep unwinding, so a `cargo test
--release` followed by `cargo build --release` compiles the dependency graph
twice (once per panic strategy). CI does exactly that, so its release jobs
take longer.

Startup and idle memory: no measurable change (interleaved, n=20).

### 2. `opt-level = "s"` for the app crate only

cargo-bloat put the app crate at 4.9 MiB of `.text`, mostly `Render::render`
bodies where GPUI's builder generics were inlined (`MemOSApp::render`
360 KiB, `SidebarView::render` 271 KiB, `DetailView::render` 243 KiB, the
settings modal 238 KiB). Size-optimizing just this package keeps GPUI,
taffy, sqlite and the other dependencies at `opt-level = 3`.

Runtime, smoke bench (release, alternating, n=8 medians per side, opt 3 vs
`s`): search p50 2.41 vs 2.41 ms, p95 3.58 vs 3.56 ms; 50k overview 24.66 vs
24.52 ms; 50k open + first page 5.60 vs 6.10 ms; graph layout 19.40 vs
20.59 ms (namespace), 15.37 vs 16.30 ms (entity), 15.97 vs 16.75 ms (tag).

Trade-off kept on purpose: graph layout is ~6% slower per load and graph-view
draw time is about 7.7% higher
(p50 5.94 vs 6.39 ms, p95 +3.7%, interleaved, 7 runs x 300 frames, reproduced
in reversed order). With LTO the whole program is optimized at the final
crate's level, so some GPUI paint code inlined into the graph canvas is
affected too. The graph's ambient drift is capped at ~30 fps (33 ms), so this
is about +1.4% of one core while the graph is visible; list view, startup and
search are unaffected. Reverting is one line in `Cargo.toml`.

### 3. sentry over the OS TLS stack on Windows

Crash uploads (opt-in, DSN-gated) used ureq + rustls, which pulled rustls,
ring and the bundled webpki root store into the binary (about 1.4 MiB of
`.text` and data together). On Windows, sentry's `native-tls` feature now uses
SChannel instead; Linux and macOS keep rustls, so no OpenSSL dependency
appears there (verified per target with `cargo tree --target`). HTTPS through
ureq 3.5.2 + native-tls was checked against sentry.io and rust-lang.org from a
scratch binary (HTTP 200 for both).

### 4. Load the first list page during GPUI init

GPUI's platform init (OLE, DirectWrite, DirectX device, the first window)
takes 126 ms on a local console and ~450 ms in a remote session before the
app's first background task can run. The store's first open and page query
do not depend on it. `main` now starts them on a thread
(`core::startup_prefetch`); `MemOSApp` adopts the prefetch's `SharedStore`
(one connection open, not two) and applies a finished page in its
constructor, so the first frame already shows rows rather than a loading
state. A prefetch still running is awaited instead of repeated; a different
path, onboarding, or an error fall back to the existing load path.

Measured on the 50k store, interleaved A/B, same build profile:

- Store not in the OS file cache (`xcopy /J` copy per launch, n=10): time
  to content 580.7 -> 555.6 ms (−25 ms). The page is ready at 547 ms, before
  the first frame.
- Warm cache (n=25): first page ready 551 -> 541 ms; the first frame is about
  14 ms later because it now draws the rows, so visible rows go from about
  565 ms (second frame) to 549 ms (first frame).

Final vs baseline exe in one session (the table above): rows on screen 201.1 -> 165.2 ms with a cold store file and 177.0 -> 164.0 ms warm.

## Tried and dropped

| Attempt | Measured | Why dropped |
|---|---|---|
| `opt-level = "z"` for the app crate | −0.85 MB more than `s` | Graph layout 37-43 ms vs 24-26 ms (+45-70%), list page and open also slower |
| `lto = "fat"` | −354 KB (−2.7%) more; startup unchanged | Every app-crate change re-runs whole-program LTO: app-only rebuilds took 9m31s-10m03s vs 1m22s-2m00s with thin LTO (different sessions, the slow one at most ~2x slower overall). Not worth 2.7% |
| Graph paint: feed `PathBuilder` directly instead of via a `lyon::path::Path`; partial selection instead of a full sort for the top-6 labels | Graph draw p50 6,394 -> 6,361 µs, p95 7,111 -> 7,045 µs | Within noise; reverted under the keep-only-measured-wins rule |
| `opt-level = "s"` for dependencies | not built | GPUI, taffy and sqlite are the hot code; the remaining candidates (image decoders, usvg, regex, serde) would need a frame-time regression check for at most ~0.5-1 MB |
| Removing image decoders, regex, chrono | n/a | All pulled in by GPUI itself (`image` with explicit formats, `regex`, `chrono`); features are additive, so they cannot be turned off from this crate |
| `/OPT:REF`, `/OPT:ICF` link args | n/a | rustc already passes `/OPT:REF,ICF` for optimized MSVC links |
| Static CRT (`+crt-static`) | n/a | Grows the exe; removes one DLL load at best |

Not changed but noted: warm startup is dominated by GPUI's own platform init
and first window (`gpui_app_init` + `window_open` ≈ 190 ms of the ~230 ms to
first frame on a local console). Binary size did not move warm startup
measurably (all size variants within ±5%, interleaved). A first launch of a
new exe path costs 1.5-2.2 s here, consistent with a first-execution
antivirus scan.

## Method

- Binary composition: `cargo bloat --release --crates` and `-n 30` (0.12.1)
  on the baseline.
- Startup: `scripts/bench_startup.py <exe>... <db> [runs]` launches each exe
  with `--smoke-exit-after-first-frame --startup-report`, which records
  `first_frame_ms` and `first_list_page_ms` from process start (`main`), plus
  wall time. Several exes are interleaved launch by launch so background load
  hits them equally. "First launch" copies the exe to a fresh path; "warm" is
  the median after one untimed launch. Idle memory is the working set and
  private bytes 8 s after a normal launch. `MEMOS_DESKTOP_HOME` is a
  throwaway directory.
- Cold store file: `scripts/bench_cold_db.py` copies the store with
  `xcopy /J` (unbuffered) before each launch, so its pages are not cached.
  A full cold start (empty standby list) needs admin rights and was not
  measured.
- Runtime: `tests/smoke_bench.rs` in release (`MEMOS_BENCH_EXPORT_DIR` keeps
  the synthetic 10k/50k stores for the app benches);
  `scripts/bench_smoke_median.py` repeats it and prints medians.
- Frame time: build with `--features frame-bench` (turns on GPUI's profiler)
  and run `memos-desktop --bench-frames N`; `scripts/bench_frames.py`
  interleaves builds in list and graph view and reports `Window::draw`
  p50/p95.

## References

- Rust Performance Book, "Build Configuration" (opt-level `s`/`z`, LTO,
  codegen units, `panic = "abort"`, strip; benchmark every change):
  https://nnethercote.github.io/perf-book/build-configuration.html
- min-sized-rust (profile flags; `panic = "abort"` is unsafe only with
  `catch_unwind`; build-std and `panic=immediate-abort` still nightly):
  https://github.com/johnthagen/min-sized-rust
- Rust project goals 2026, binary size reduction (build-std and
  polymorphization still in progress, so no new stable size flags to adopt):
  https://rust-lang.github.io/goals/2026/roadmap-binary-size-reduction.html
- Cargo profiles, `panic` (tests, benches, build scripts and proc macros
  ignore it): https://doc.rust-lang.org/cargo/reference/profiles.html#panic
- MSVC `/OPT` (REF and ICF are on by default unless `/DEBUG`):
  https://learn.microsoft.com/cpp/build/reference/opt-optimizations
- Zed development docs (release profile uses limited debug info and strips
  symbols for size): https://zed.dev/docs/development.html
- sentry-rust 0.49.6 `src/transports/ureq.rs` (selects
  `TlsProvider::NativeTls` when the `native-tls` feature is on).
