# Desktop app size and startup performance (Windows)

Measured work on `apps/desktop-gpui` (crate `memos-desktop`, GPUI on Windows,
x86_64-pc-windows-msvc, rustc 1.100.0), 2026-11-30. Every change below was
measured against a baseline. Changes that did not measurably help were
reverted; the one kept trade-off (app crate at `opt-level = "s"`, slightly
slower graph view) is called out with its numbers.

## Recency paging and read diagnostics, 2026-12-19

Windows x64, Rust 1.100.0, GPUI 2.3.0, Desktop 0.0.1. The control was
the existing local `dev` source at `983dee9`, including its uncommitted
changes. Both executables used the same locked dependencies, fixtures
and scroll probe. Numbers below are medians of 11 alternating pairs
after one warm-up each. Each cursor probe fetches 250 rows 11 times and
checks the count and both endpoints. These are database times, separate
from the user interface. [Reproduction steps](../apps/desktop-gpui/docs/DEBUGGING.md#compare-two-builds)
and [comparison script](../apps/desktop-gpui/scripts/compare_reads.py).

| Synthetic workload | Before | After | Change |
| --- | ---: | ---: | ---: |
| 50k, next page at 500 | 0.540 ms | 0.383 ms | −29.1% |
| 50k, next page at 5,000 | 0.687 ms | 0.384 ms | −44.1% |
| 50k, next page at 45,000 | 2.154 ms | 0.372 ms | −82.7% |
| 50k, first 500 rows, query only | 1.34 ms | 1.05 ms | −21.6% |
| 50k, open + fast metadata + first page | 7.06 ms | 6.33 ms | −10.3% |
| 50k, broad substring list and count | 16.77 ms | 16.98 ms | +1.3% |
| 50k, broad substring graph query | 37.31 ms | 37.65 ms | +0.9% |
| 10k, warm FTS5 search median | 1.76 ms | 1.65 ms | −6.2% |
| 10k, warm FTS5 search p95 | 2.75 ms | 2.78 ms | +1.1% |
| 10k, broad FTS5 list and count | 3.01 ms | 3.11 ms | +3.3% |
| 10k, namespace graph snapshot | 10.45 ms | 9.35 ms | −10.5% |

A separate nine-pair run measured 2.610 → 0.372 ms at 45,000, but open
through first page changed from 9.62 to 9.65 ms. Deep paging improved
consistently. Startup, broad search and graph results varied with host load.
Seven alternating warm GUI launches per build on the same 50k store yielded
124.0 → 124.8 ms to first frame and 111.2 → 111.8 ms to first list. One
eight-second working-set sample per build measured 100.5 → 101.7 MiB.
The GUI measurements predate the final change to mouse activation.

The native CLI's `--json health` command took 153.83 → 123.12 ms at 50k,
including process launch, overview and output parsing up to receipt of
stdout. Eleven pairs returned identical health data. Another 66 comparisons
verified complete list/search JSON for three sort orders, tag, type and
namespace filters, mixed terms and citation prefixes. Both fixture hashes
were unchanged. The 10k store has FTS5 and the 50k store uses substring
search. Neither fixture represents a particular person's data.

### What made the difference

- **Cursor seek.** The old disjunction bound the same timestamp twice.
  On a 5k test table its selector stepped over 4,004 rows for an eight-row
  page. An explicit upper bound on the indexed expression lets SQLite seek
  before comparing equal timestamps by ID. The test now checks the
  [full-scan counter](https://sqlite.org/c3ref/c_stmtstatus_counter.html)
  rather than relying on the format of [EXPLAIN QUERY PLAN](https://www.sqlite.org/eqp.html).
  The plain recency path also avoids a second join and sort. SQLite's
  [expression index rules](https://www.sqlite.org/expridx.html) explain why
  the ordering expression must stay aligned with the existing index.
- **Health.** The query uses [short-circuit CASE evaluation](https://sqlite.org/lang_expr.html#the_case_expression)
  to avoid repeating the drift check for unquarantined rows. It binds only
  time limits used by the available columns. Duplicate detection trims each
  candidate once and excludes empty keys.
- **Interpreting a search.** The header distinguishes all-term, any-term,
  citation and substring searches. The design follows the useful precedent
  of [Obsidian's search explanations](https://obsidian.md/help/plugins/search).
  The read history stays in the window. The opt-in copy action reports a
  small set of measurements. It complements the log-based workflow described
  in [Zed's troubleshooting guide](https://zed.dev/docs/troubleshooting).

## GPUI 2.3.0 preview, 2026-12-16

Windows x64, Rust 1.100.1, `0.0.1`, release profile. The before executable
is the local GPUI 1.29.2 preview archived earlier the same day. The after
build updates GPUI, SQLite and the locked dependency set together. This is
a comparison of two builds, not an estimate of GPUI's contribution alone.

| Same synthetic 50k store | Before | After |
| --- | ---: | ---: |
| Warm first frame, internal median | 152.7 ms | 102.1 ms |
| Warm process launch through smoke exit, median | 348.9 ms | 295.9 ms |
| First frame at a fresh executable path, one run | 187.8 ms | 141.8 ms |
| Working set after 8 seconds | 104.5 MB | 84.4 MB |
| Executable size | 16,020,992 bytes | 17,662,464 bytes |

From `apps/desktop-gpui` on Windows, preserve both executables and use the
same local fixture for both. The startup script alternates seven warm runs
per binary. A fresh path isn't a cold filesystem cache. Don't compare an
individual launch to the earlier rehearsal as if system conditions matched.

```sh
python scripts/bench_startup.py before.exe target/release/memos-desktop.exe smoke-50k.db 7
cargo test --locked --release --test smoke_bench -- --nocapture
```

The separate smoke tests measured **2.64 ms** p95 search at 10k rows
(1.72 ms median) and **6.42 ms** to open the store, read fast metadata and
fetch the first page at 50k. These are database timings, excluding UI
debounce, rendering and model inference. Results aren't platform guarantees.

## Earlier local dev rehearsal, 2026-12-16

Windows x64, Rust 1.100.0, `dev` plus local changes. These numbers describe
the unsigned `0.0.1` preview, not the older release measured below.

- A release `smoke_bench` run on synthetic stores measured **4.45 ms p95**
  search at 10k rows and **9.96 ms** for the first list page at 50k. This
  last number covers database work, not application launch. The smoke
  process's RSS is not the GUI working set.
- With the 50k store, `scripts/bench_startup.py` interleaved seven warm
  launches each of the previous local executable and the new build. Median
  first frame was 233.8 and **235.6 ms** respectively, measured from inside
  the app. Startup was effectively unchanged. The new measurement is higher
  than the historical 147.13-163.26 ms README range; that range is not a
  current guarantee. First launch at a fresh executable path was 288.9 ms
  internally and 1.92 s wall time through smoke-process exit. The new GUI
  used **93.5 MB working set** after eight seconds. Binary: 16,020,992 bytes.
- `cargo test --locked --release --lib bench_inspector_refresh -- --ignored --nocapture`
  compares 201 selections of alternating IDs with 201 refreshes of one ID,
  using the same long Markdown body and JSON metadata. Median refresh work
  was **68.1 us** rebuilding and **1.2 us** reusing the prepared fields
  (p95 97.4 and 1.6 us). This measures inspector preparation, not SQLite,
  input latency or frame time.

Reproduce from `apps/desktop-gpui`: set `MEMOS_BENCH_EXPORT_DIR` to an
empty scratch directory and run `cargo test --locked --release --test
smoke_bench -- --nocapture --test-threads=1`. Use the emitted `smoke-50k.db`
with `python -I scripts/bench_startup.py <previous.exe> <current.exe>
<scratch>/smoke-50k.db 7` on Windows.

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
