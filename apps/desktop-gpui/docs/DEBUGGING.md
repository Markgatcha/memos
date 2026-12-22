# Debugging MemOS Desktop

[User guide](USER-GUIDE.md) · [Developer setup](../README.md) · [Architecture](../DESIGN.md) · [Performance measurements](../../../docs/desktop-perf.md)

## Pick the shortest check

| What happened | Start here | What to look for |
| --- | --- | --- |
| The window never opened | [Test a clean launch](#test-a-clean-launch) | Does the headless test pass? Does the sample paint? |
| Search feels slow | [Measure one action](#measure-one-action) | Compare the search mode and the median read time. |
| Results look too broad | [Check the search](#check-the-search) | Check chips and **Matching any term**. |
| Scrolling skips rows | [Test a long list](#test-a-long-list) | Verify the range and the first visible row as the window moves. |
| A graph takes time to settle | [Measure one action](#measure-one-action) | Separate snapshot time from layout and drawing. |
| A bug needs a report | [Share a small reproduction](#share-a-small-reproduction) | Include only the steps and the reviewed report needed to reproduce them. |

## Test a clean launch

From the Windows folder containing the executable, run one command at a time.
On macOS or Linux substitute the path to the app executable. The sample
creates a disposable store and disables external integrations.

```powershell
.\memos-desktop.exe --sample --self-test
.\memos-desktop.exe --sample --no-fun
.\memos-desktop.exe --sample --support-report
```

- **Self-test fails.** Look for the first failed check. Save the name and exit code. This test exercises the read path without drawing a window.
- **Self-test passes, sample fails.** Check the OS, graphics driver, display session and package. A passing self-test cannot verify GPU rendering.
- **Sample works, normal launch fails.** Try `--safe-mode` for one launch without saved preferences or integrations. It can lead to onboarding. To test a specific store, add `--db` and a path to a disposable copy. Keep the original and its journal files together. Use the app's backup feature for a live store.
- **A desktop backup needs inspection.** Use `--open-backup <path>` beside the corresponding manifest. This verifies and opens a backup without restoring it. Use only one of sample, backup and safe mode per launch.

### Windows startup log

On the tested Windows system, GPUI 2.3.0 occasionally logs
`RefCell already borrowed` during the first frame request. It happened on
both the control and the updated build. Check whether a later
`phase=first_frame` and `database loaded read-only` appear, then confirm
that you can select a sample row. In the tested runs those checks passed.
If the messages recur after launch, the window stays blank or input stops
working, record the last completed startup phase and the display session.
A first-frame warning alone cannot diagnose a store problem.

## Measure one action

![The Performance panel with example startup, search and inspector measurements](images/performance.jpg)

1. Open **Performance** from the bottom bar, or search for it in `Ctrl/Cmd+K`. Select **Reset reads**, then Esc.
2. Repeat just the problem action at least three times, letting each result finish. For a search, alternate two queries with a similar number of results. For an inspector test, open different rows.
3. Reopen **Performance** and compare the latest read with its median. Each row retains up to 24 completions. Bars use one scale across operations. **Runs** includes failures. The median includes successful reads only.
4. If the last read failed, the row shows a short category. Check the store path for **Store not found**, verify the database format for **Missing nodes table**, or inspect the local log for **Open failed** or **Query failed**.

**First frame** and **First list ready** both start at process launch. They overlap.
A list ready at 80 ms and a first frame at 120 ms mean both milestones have
occurred by 120 ms. Adding them would count the same time twice.

Search timing begins after the typing delay. In List, a query of at least two
characters waits 55 ms if the store has FTS5 or at most 2,000 memories.
Other typed searches wait 120 ms. Clearing the field, applying a scope and
pressing Enter skip the delay. These intervals are scheduling choices, not
measurements of input-to-screen latency.

Inspector time includes related reads when requested. **Graph data** measures
the snapshot only. If graph data arrives quickly while drawing feels slow,
compare the layout and paint timings in the
[frame benchmark](../README.md#measured-performance-release-windows).

## Check the search

- In the sample, `ns:Atlas type:decision install` should return two decisions. Confirm the namespace and type chips before inspecting the results.
- In full-text mode, `pnpm bridge` in Atlas has no all-term hit. **Matching any term** allows notes matching just one term, still within Atlas. Remove a scope by clicking ×.
- **Substring** means the full-text table is absent. Try part of a continuous phrase. Optimizing the recency indexes does not enable full-text search.
- **Unknown** means the schema information is unavailable. Allow the initial overview to finish. If it stays unknown, verify that the store opened.
- A result preview may show a summary. Open the row to check the body for the matching text.

## Check a context pack

Run `memos-desktop --sample --self-test` and look for `SELF_TEST_OK`.
An error labeled `[check:sample_context_pack]` points to the read path,
exclusion of both sides of the sample conflict, or restoration.
For a visual check, [review a context pack](USER-GUIDE.md#review-a-context-pack).
Use the unfiltered **Current view**: a selection or pins change the starting
count. If the two install instructions look identical in citations, use JSON
to distinguish the full IDs. Exclusions use those IDs, not the short citation.

If **Over budget** changes after a format switch, check the formatted text:
JSON includes metadata and Citations is a digest. To isolate fitting from
SQLite or rendering, run `cargo test --locked --lib context_pack` from
`apps/desktop-gpui`.

## Test a long list

Run the following from `apps/desktop-gpui` in a new PowerShell session.
Use an empty scratch directory. The fixture exporter writes two named
database files in it. `MEMOS_DESKTOP_HOME` isolates settings and logs.
Always provide `--sample` or an explicit synthetic `--db` as well.

```powershell
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("memos-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $scratch | Out-Null
$env:MEMOS_DESKTOP_HOME = Join-Path $scratch "profile"
$env:MEMOS_BENCH_EXPORT_DIR = $scratch
cargo test --locked --release --test smoke_bench -- --nocapture --test-threads=1
cargo build --locked --release --bin memos-desktop
$app = ".\target\release\memos-desktop.exe"
$db = Join-Path $scratch "smoke-50k.db"
& $app --db $db --startup-report "$scratch\startup.json" --smoke-exit-after-first-frame
Get-Content "$scratch\startup.json" -Raw | ConvertFrom-Json |
    Select-Object first_frame_ms, first_list_page_ms, total_ms
& $app --db $db
```

If you use a custom Cargo target directory, adjust `$app`. On a fresh
profile, finish onboarding with the synthetic file. The 10k fixture has
FTS5. The 50k fixture exercises substring search. In List, press End and
wait for the next page. The initial 500 rows should grow by 250. After the
5,000-row limit, the header should advance to **251–5,250** and the visible
row should stay in place. **Back to first** preserves your filters and sort.
A stationary viewport should not keep fetching new pages.

For a local debug log, set `$env:RUST_LOG = "memos_desktop=debug,warn"`
before launching the app. Look in `$env:MEMOS_DESKTOP_HOME\logs` or choose
**Open logs folder** from the palette. Search for `filtered query complete`
and `queried memory list page`. Keep logs local. Close this PowerShell
session to discard its environment overrides.

## Compare two builds

The check below measures database and graph operations on fresh synthetic
fixtures. It runs the test programs directly. Use the same benchmark source,
Rust version and machine for both builds. Save the first executable outside
the target directory before rebuilding. The command below discovers the test
program from Cargo's output even if its hashed directory changes.

```powershell
function Save-MemOSReadBenchmark([string]$Destination) {
    $events = cargo test --locked --release --test smoke_bench --no-run --message-format=json
    if ($LASTEXITCODE -ne 0) { throw "Benchmark build failed" }
    $artifact = $events | ForEach-Object { $_ | ConvertFrom-Json } |
        Where-Object { $_.target.name -eq "smoke_bench" -and $_.executable } |
        Select-Object -Last 1
    if (-not $artifact) { throw "No smoke_bench executable" }
    Copy-Item -LiteralPath $artifact.executable -Destination $Destination
}
Save-MemOSReadBenchmark "$scratch\before.exe"
# Apply the code change and keep the same test fixture.
Save-MemOSReadBenchmark "$scratch\after.exe"
python -I scripts/compare_reads.py "$scratch\before.exe" "$scratch\after.exe" --pairs 9
```

Use Python 3.10 or later. Append `--json` for raw runs and medians. Each
program warms up once. The order alternates between pairs. Negative changes
mean less time or memory. `page_us` is in microseconds. Each scroll sample
is the median of 11 page requests at a fixed cursor. The test checks the
length and both ends of each page. The memory figures cover the test process.
Use [the startup script](../scripts/bench_startup.py) for GUI measurements.

## Trace a bug to the code

| Concern | First place to inspect | Focused test or signal |
| --- | --- | --- |
| Search timing and stale results | [app.rs](../src/ui/app.rs), `schedule_filtered_query` | `typing_delay_keeps_expensive_searches_coalesced` |
| Cursor and index usage | [db.rs](../src/core/db.rs), `build_cursor_where` | `deep_recency_page_seeks_to_the_cursor` |
| Paging ties and OR fallback | [db.rs](../src/core/db.rs), `query_nodes_page` | `keyset_pagination_has_no_gaps_or_duplicates_across_sorts_and_search` |
| Wrong visible row | [list.rs](../src/ui/views/list.rs), `append_window` | `evicting_a_page_preserves_the_visible_row_and_pending_keyboard_target` |
| Health on older stores | [db.rs](../src/core/db.rs), `load_health_raw_stats` | `health_accepts_optional_time_columns_and_mixed_case_provenance` |
| Timing data or copied output | [performance.rs](../src/ui/performance.rs) and [panel](../src/ui/app/performance_ui.rs) | `cargo test --locked --lib ui::performance` |

Run a named test with `cargo test --locked --lib <test_name>`. For a quicker
database-only iteration, use `cargo test --locked --no-default-features --lib deep_recency`.
Compare release builds when measuring latency.

## Share a small reproduction

Choose **Copy timings** for a speed issue. The report contains app and
SQLite versions, OS and architecture, startup times, the search mode and
per-operation summaries. **Copy diagnostics** or `--support-report` provides
build and session details. Both are designed for review before sharing.
`--diagnostics` includes local paths and an installation ID. Keep that output,
logs, dumps, databases, screenshots of private data and query text local.

```text
Version, platform and package
Sample or synthetic fixture size and search mode
Steps using fictional content
Expected result and actual result
Reproduction frequency
Reviewed timing or support report
```

[Open a bug report](https://github.com/Markgatcha/memos/issues/new?template=bug_report.md) once the example is safe to share.
