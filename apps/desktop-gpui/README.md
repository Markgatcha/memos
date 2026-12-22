# MemOS Desktop (`apps/desktop-gpui`)

Native desktop memory explorer and interactive graph viewer for the [MemOS](../../README.md) SQLite store, built with Rust and [GPUI](https://crates.io/crates/gpui-unofficial).

**[Start with the sample](docs/USER-GUIDE.md#try-it-in-two-minutes)** · **[Find a slowdown](docs/DEBUGGING.md)** · **[How the app works](DESIGN.md)** · **[Benchmark results](../../docs/desktop-perf.md)**

![MemOS Desktop with the disposable sample, namespace shortcuts and Store health](docs/images/sample-workspace.jpg)

## Try it locally

Run these commands from the repository root with the [build prerequisites](#prerequisites) installed.

```sh
cd apps/desktop-gpui
cargo run --locked -- --sample
```

1. Choose **Atlas** under **Namespaces**. Six sample memories should appear.
2. Open **pnpm install - current** and choose **Compare** to see the older decision.
3. Close the comparison and choose **Performance** in the bottom bar to see how long those reads took.

The sample is disposable. For a personal store, pass `--db <path>` in place of `--sample`. Browsing uses a read-only SQLite connection. **Create memory store** creates a database and **Optimize store** adds indexes on request. Approving edits requires the optional [MCP writer](DESIGN.md#1-strict-read-only-sqlite-boundary--opt-in-mcp-writer).

## Prerequisites

- **Rust**: stable toolchain pinned via [`rust-toolchain.toml`](./rust-toolchain.toml) (`edition = "2024"`).
- **Windows**: MSVC build tools (defaults to Win32 + DirectWrite).
- **macOS**: Xcode Command Line Tools.
- **Linux**: `pkg-config`, `libxkbcommon-dev`, `libxkbcommon-x11-dev`, `libwayland-dev`, `libfontconfig1-dev`, `libxcb1-dev`, `libxcb-xfixes0-dev`, `libxcb-render0-dev`, `libxcb-shape0-dev`, `libvulkan1`, `libasound2-dev`.

## Build and run

From `apps/desktop-gpui`:

```bash
# Development check, lint, and tests (GUI default + lightweight CLI feature build)
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo clippy --no-default-features --features cli --all-targets -- -D warnings
cargo test
cargo test --no-default-features --features cli

# Run locally (Windows: keep target artifacts outside synced folders if needed)
cargo run --locked -- --sample

# Build resource-light read-only CLI (`memos`) without GPUI
cargo build --release --no-default-features --features cli --bin memos

# Release build (LTO thin, stripped, single codegen unit) and release smoke benchmarks
cargo build --release --all-targets
cargo test --release --test smoke_bench -- --nocapture
```

Per-platform notes:

- **Windows (PowerShell)**: `$env:CARGO_TARGET_DIR="C:\path\to\target"` before `cargo` commands; MSVC build tools required (`gpui` defaults to Win32 + DirectWrite).
- **macOS**: Xcode Command Line Tools (`cargo build --release`).
- **Linux**: install the X11/Wayland/Vulkan/Fontconfig dev packages listed under Prerequisites (`cargo build --release`).

### Portable CLI

The native desktop and CLI version on `dev` is **v0.0.1**. Test this local
preview from its own extracted folder, not as an upgrade over `0.1.x`.
The SDK has an independent version.

#### Check a prompt against known answers

```powershell
.\memos-read.exe --sample accuracy
.\memos-read.exe --sample accuracy --min-coverage 100
.\memos-read.exe --sample recall-lab "pnpm install" --why atlas-npm --min-coverage 100
.\memos-read.exe --sample history atlas-pnpm
```

The sample deliberately contains two conflicting instructions. With the
default broad recall, one of five labeled checks reports unwanted evidence.
At 100% term coverage only the pnpm decision matches both terms. This is a
small local example, not a general measure of model accuracy. Open **Recall
Lab > Accuracy** to inspect the actual prompt, or see the
[guide](docs/USER-GUIDE.md#check-recall-accuracy) for your own labels.

Use `--min-coverage 0..100` on `pack`, `recall-lab` or `accuracy`. This is
word overlap, not probability. The default is 0. A filtered empty prompt
prints no memory text; check `abstained` and `withheld_count` in JSON.
Use `--why` with a full ID rather than a citation prefix. `history` shows
revision IDs and times without bodies. Supersessions require explicit SDK
links; conflicts and duplicate merges do not imply a replacement.

The portable archives built here include `memos-read` (`memos-read.exe`
on Windows). This name avoids shadowing the SDK's `memos` on PATH. Cargo's
binary is still `memos`; build it with `cargo build --locked --release
--no-default-features --features cli --bin memos`.

```sh
./memos-read --sample count
./memos-read --sample --json count "install dependencies" --namespace Atlas
./memos-read --sample search "pnpm bridge" --namespace Atlas --strict
./memos-read --sample search "dependencies with pnpm" --phrase --current
./memos-read --sample recall-lab "install dependencies" --exclude atlas-npm
./memos-read --sample pack "install dependencies" --exclude atlas-npm --format markdown
./memos-read --help
```

Native commands: `list`, `count`, `search`, `show`, `graph`, `health`,
`harness`, `doctor`, `reminders`, `backup`, `export`, `recall-lab`, `pack`, `help`
and `version`. Use `--db <file>` instead of `--sample` for your store.
Backup and export create files; they do not update the source. Output can
contain private data. Review **Copy timings** or the desktop's `--support-report` before sharing.

`search` and `count` normally try all FTS terms first, then any term if
nothing matched. `--strict` disables this fallback, not prefix matching.
`--phrase` instead matches adjacent tokens in order, retaining words such
as "with" and never expanding prefixes or falling back to any term. It
requires a full-text index. The store's tokenizer still controls punctuation,
case and stemming; this is not a byte-for-byte comparison.

`list` and `search` JSON include `has_more` and `match_mode` (`list`, `all`,
`any`, `phrase`, `citation`, or `substring` on older stores). `total_memories` is the
store size, not the number of matches. Use `count` for the latter.

Use `--current` with `list`, `search` or `count` to skip quarantined,
expired, future and superseded rows before paging. Without it, these
commands still inspect history. Conflicting but active notes remain visible.
On legacy schemas without a namespace column, rows belong to `default`.

`pack` needs a query and prints just the Recall Lab prompt. Use `--budget`
(default 2000 estimated tokens), `--namespace`, `--as-of`, `--linear` or
`--exclude` with comma-separated full IDs. `--format` accepts `plain` or
`markdown`. `--json` wraps the prompt with counts. No matching or fitting
memory means empty text. This is a local simulation, not SDK vector search.

The [SDK command reference](https://github.com/Markgatcha/memos/blob/dev/docs/reference/cli.md)
covers provider retrieval, writes, restore, indexing, sync, evaluations and
integrations. To use **any** SDK command with this executable, install Node,
build the SDK separately, and set `MEMOS_SDK_CLI` to the absolute path of
its trusted `dist/cli.js`. From the repository root use
`export MEMOS_SDK_CLI="$PWD/dist/cli.js"` or
`$env:MEMOS_SDK_CLI = (Resolve-Path .\dist\cli.js).Path` in PowerShell.
Run `memos-read sdk help`. `sdk` **must be first**. Everything after it goes
to Node, including DB options. SDK commands can write or use the network
independently of desktop settings. Nothing installs or forwards automatically.

### CLI Flags & Environment Overrides

`cargo run --release -- --self-test` selects `memos-desktop` by default.
For the separate read-only CLI, specify `--features cli --bin memos`.

| Flag / Env | Description |
| --- | --- |
| `--db <path>` | Override the SQLite database path (also `--db=<path>`). |
| `--sample` | Launch a separate read-only store of 16 synthetic notes, with no account, writer, or saved preferences. |
| `--safe-mode` | Ignore saved settings for this launch, disable integrations and motion, and return to the picker. |
| `--open-backup PATH` | Check the SQLite snapshot and its adjacent desktop manifest before opening it read-only. |
| `--support-report` | Print a shareable report with versions and session state, without identifiers, paths, queries or content. |
| `--diagnostics` | Local only: includes the installation ID, DB and log paths, row counts and harness detection. Do not post this output. |
| `--startup-report <path>` | Write the JSON startup phase timeline (`process_start`, `settings`, `telemetry_init`, `gpui_app_init`, `window_open`, `first_render`, `first_frame`, `db_open`, `overview`, `first_list_page`) to `<path>` (`--startup-report=<path>` also supported). |
| `--smoke-exit-after-first-frame` | Exit cleanly after rendering the first frame and completing initial DB load; used for repeatable startup timing runs. |
| `--self-test` | Check sample recall, onboarding, core views, DB resolution and harness discovery without interactive input. Exits `0` on success. |
| `--crash-test` | *(Debug builds only)* Verifies the telemetry scrubber removes a synthetic secret string and triggers a local crash report panic test. |
| `MEMOS_DESKTOP_HOME` | Override the platform settings/log directory for isolated testing (e.g. forcing first-run onboarding). |

## First-Run Onboarding

Select **Explore sample** to try MemOS without setting up a database.
Choose **Compare notes** to see the two conflicting install instructions.
In **Try Recall Lab**, choose **Set baseline**, mute the old npm note and
choose **Show changes**. The comparison is local and lasts only until
you clear it or close the lab.

To explore the same decision in the graph, search
for `install dependencies`, then switch to **Graph**. In Namespace or
Contradictions choose **3D Preview** (`D`). The initial view places newer
notes closer; creation time does not imply trust. Drag to orbit, Shift-drag
to pan, scroll to zoom, or use `[` and `]` to turn. Select a node and press
`F` to focus on its real links. `0` resets the camera, `D` restores the flat
view, and **Exit sample** returns to the original window. This preview uses
the same GPUI canvas and store snapshot as 2D.

When `settings.onboarding_completed` is `false`, MemOS Desktop launches directly into a native 2-step GPUI onboarding flow (`1100×720`, minimum `900×600`, keyboard-navigable with `Tab`/`Shift-Tab`, `Enter`/`Space`, and `Esc` to step backward):

1. **Database (`1/2`)** — Auto-detects `MEMOS_DB` / `~/.memos/memos.db`. Displays the path and node/edge counts when found. When it is missing, **Create memory store** writes the canonical SDK schema at that path (no Node or CLI required) and re-probes; the `memos init` command remains available as a secondary copy action, alongside **Browse…** and **Retry**. Selected files are validated asynchronously off the UI thread (read-only SQLite + `nodes` table check, guarded by a generation counter) with inline errors if invalid.
2. **Ready (`2/2`)** — Live **System** / **Light** / **Dark** theme, **List** / **Graph** default view, and the opt-in crash-reporting toggle (**OFF** by default), finishing into the main window.

Settings persist atomically (temporary file write + rename) to `settings.json` inside the platform config dir or `$MEMOS_DESKTOP_HOME`. If the chosen database opens with `0` memories, the main window displays an empty state with exact `memos store` and `memos mcp` copyable commands. **Optimize store** in Settings adds any missing read-path indexes (recency, provenance, …) to an existing store; it is a non-destructive, idempotent DDL action and the only SQLite write besides creating a new store. **Back up…**, **Export JSON…** and **Export Markdown…** sit next to it. They read through the read-only connection and write only to the location you pick. Backups use SQLite's online backup API (WAL commits included) and write the `<backup>.manifest.json` that `memos restore` reads.

## Surfaces

After onboarding, an optional sidebar checklist walks through connecting a
tool, submitting a search and copying a context pack. **Text scale** changes
reading text independently of row density. Open a row with `Enter` for its
actions, including **Similar memories** (read-only cosine scan, five live
peers in the same namespace, using the selected embedding's model and
dimensions). No encoder is started. Namespace-only saved views appear as
**Projects**, each with a **Project context pack** action. Graph discloses
truncated projections in the UI, Mermaid comments and CLI JSON.

- **Today / Brief (`Today`).** Under the date, one line of counts (`N quarantined`, `N to approve`, `N conflicts`, `N expiring this week`) links to where each is handled. Below it, a pure-SQLite daily digest lists `Quarantined` (with plain-language reasons), `Contradictions`, `Worth a look`, `New`, `Changed`, and `Expiring` entries (rows carry the same state markers as the list) with live sidebar badge counts, `View all →` section filters, keyboard navigation, and an empty state (`"Nothing changed in the last 24 hours"`). The `New` and `Changed` sections cover the last 24 hours; contradiction and attention sections are standing issues. A **Reminders** card (`memos reminders`) lists scheduled events that are due or fire within 7 days. Due ones lead the page.
- **Review (`Review`).** Two queues: **Needs approval** (candidates an agent stored with review on) and **Quarantined** (memories the write gate held as possible prompt injection or data theft, with the reason in plain words). Both list straight from SQLite in read-only mode (no writer process). Check rows (`Space` toggles the highlighted one, or **Select all**) to approve, reject, release or forget several at once; each runs as one writer call with `Approving 2 of 5…` progress, failures stay selected, and Reject/Forget ask for a second click. Actions are gated on **Write mode (MCP)**; read-only Review says so and never starts the writer. If the configured writer exposes fewer tools (e.g. a `24`-tool build missing `memos_review`), write-mode Review shows a clear capability card with **Settings** and **Retry** actions instead of a raw RPC error or false empty state.
- **Opt-in MCP writing, capability preflight & Ingest.** Disabled by default so the app opens strictly read-only. Turning on **Write mode (MCP)** in Settings runs a schema preflight (`WriterSchemaPreflight`) and connects via `server/discover` + `_meta` (`MCP 2026-07-28`, falling back to legacy `initialize` `2025-11-25` only if unsupported). Settings auto-detects local CLIs (`memos` on `PATH` -> repo `dist/cli.js mcp` -> `npx -y @mem-os/sdk mcp`) with a **Use local CLI** button, **Test connection** summary (`Connected · MCP 2026-07-28 · 42 tools · review ✓`), and footer state (`Read-only` / `Write mode enabled (MCP ...)`). Older stores missing required write columns/tables keep write mode off cleanly with human migration guidance; compatible stores unlock header **Ingest** (gated on `memos_ingest`; modal with native folder picker, `documents`/`default` presets, extensions, chunk size, recursive toggle, and `Added`/`Updated`/`Unchanged`/`Removed`/`Skipped`/`Errors`/`Chunks` summary) and **New memory** CTAs, multiline composer modal, **Edit** (`memos_store` + `memos_supersede`), **Forget** confirmation modal, **Review** approvals, palette write commands, and automatic store reload. Errors map raw SQLite/MCP strings into short actionable messages inside a non-blocking banner with **Retry** and **Settings**.
- **Search.** Try `ns:Atlas type:decision install` in the sample. Press Space after a scope to turn it into a removable chip. The header distinguishes full-text, substring and citation searches. **Matching any term** means no memory matched all the terms in the current scope. Stemming and matches outside the preview can return a row without a visible highlight.
- **Navigation.** Open **Store health** to review the score and actionable issues. Select a namespace to narrow the current search. Select it again to remove that filter. The sidebar arrows page through groups of four namespaces. The list, graph, inspector and performance panel follow your light or dark theme.
- **Performance.** Choose **Performance** in the status bar or command palette. Inspect first frame, first list, search, pagination, inspector and graph read times. **Copy timings** includes aggregate timings and failure categories. The [debugging guide](docs/DEBUGGING.md) explains how to interpret them.
- **Row density & unified icons.** **Comfortable (`64 px`)** rows pair each memory type with a colored icon. **Compact (`48 px`)** rows keep a small dot and a text label. Change density in Settings or search for `compact` in Commands. Semantic UI icons render via Windows `Segoe Fluent Icons` / `Segoe MDL2 Assets` (`UiIcon`, centered at `14/16/20 px`) with cross-platform symbol fallbacks on macOS, Linux, and headless runs.
- **Command palette (`Ctrl/Cmd+K`).** Choose **Commands** beside search to jump to a loaded memory or run an action. Use the arrow keys to preview results, Enter to select and Esc to close. You can switch views, change sorting or density, open diagnostics and access editing commands when write mode is enabled.
- **[Context pack builder](docs/USER-GUIDE.md#review-a-context-pack).** Pin rows with **+** or `P`. Open **Context pack** (`C`) to review the selection, current view or pins. Exclude individual memories or both sides of a conflict without editing the store. The meter updates as you change format or budget. **Preview** shows the exact Plain, Markdown, Citations or JSON text that **Copy pack** puts on the clipboard.
- **Quick capture.** `Ctrl/Cmd+N` opens one field where `#tag`, `ns:` and `type:` become structured fields. `Ctrl/Cmd+Enter` queues a session-only draft in Review, as does the full new-memory composer. Only approval in write mode calls the MCP writer. Closing the app discards undecided local drafts. **Global capture** (`Cmd+Option+Shift+M` on macOS, `Ctrl+Alt+Shift+M` elsewhere) is off by default. Requires OS shortcut support (X11 on Linux).
- **Compare.** `X`, the inspector's conflict rows and Today's contradiction cards open a side-by-side comparison with differing facts called out. Forgetting either side appears only in write mode.
- **Sticky detail & Time block.** Scrolling `>= 56 px` inside Detail reveals a compact `40 px` bar with type badge, monospace short ID, copy content/citation, and click-to-top. Under **Details**, a **Time** block displays `Created`, `Updated`, `Last read` (relative + absolute, or `"Never recalled"` when unset), `Reads`, plus `Expires`, `Valid from`, and `Valid to` when set.
- **Graph & linked hover.** Clicking a node shows a compact card (type, group, age, links, importance, conflicts) with **Open** and **Focus**; zoom controls sit bottom-right. Five modes (`Namespace`, `Tag`, `Entity`, `Temporal`, `Contradictions`) with `0.40` zoom floor on ambient top-10 importance labels, collision culling, viewport bounds clamping, `1 px` text halos, `35%`/`70%` edge opacities, soft radial halo behind the `2 px` selected ring, and bi-directional List ↔ Graph hover highlighting.
- **Saved views and search syntax.** Save the current filter (including search-scope chips) and sort as a named sidebar view; rename it, point it at the current filters, or delete it from **Edit** / right-click or the palette. **Syntax** (`Ctrl/Cmd+/`) lists every scope with one-click completions from the store and your recent searches.
- **Versions, revert & quarantine release.** The inspector lists earlier and newer versions (`memos history`). In write mode, **Revert…** restores the earlier version through `memos_revert` (`memos revert`), and **Release** frees a quarantined memory through `memos_quarantine_release` (`memos quarantine release`). **Link…** picks a target by search and creates a typed edge through `memos_link` (`memos link`). **Forget source…** (shown when the memory's metadata names a `sourcePath`, `sourceId`, `url` or `source`) counts every memory from that source with a `memos_forget_source` dry run, then deletes them on confirm with a proof-of-forgetting certificate each (`memos forget --source`).
- **Copy graph as Mermaid.** Palette → **Copy graph as Mermaid** (`memos graph --mermaid`) copies the current graph view, without the layout-only chains.
- **Back up & export.** Settings → Database and the palette: **Back up…** (`memos backup`), **Export JSON…** and **Export Markdown…** (`memos export --format json|markdown`). The read-only `memos` CLI has matching `backup` and `export` commands.
- **Export HTML snapshot** (desktop only) writes an offline, text-only document of current, non-quarantined memories across namespaces. It applies local identifier/path scrubbing and escapes markup. Review the text before sharing; this is not anonymization or a restorable backup.
- **Store health.** A 0–100 score and an action center: issues grouped by urgency (*Needs attention*, *Worth a review*, *Good to know*), each explained in plain words with a button that opens the exact memories, Today or Review.
- **Dream diff.** A read-only timeline of promotions, merges, decays, contradictions, and updates derived from the tamper log.
- **Live memory strip.** New writes detected by the WAL watcher appear without replacing the active selection, with **Jump to newest** and **Refresh**.
- **Receipts and provenance.** Trust, importance, read count, origin, causal lineage, and tamper-log entries with chain hashes.
- **Keyboard and accessibility.** `j`/`k` and arrows move across List, Today, Review and Graph (Graph: arrows step through nodes, `Home`/`End` jump, `Enter` opens Detail, `F` focuses the neighborhood, `+`/`-`/`0` zoom), `Ctrl/Cmd+1–4` switch List / Graph / Today / Review, `I` toggles the inspector, `C`/`P`/`X` drive context packs and comparison, `Esc` closes modals/popovers, `?` opens the shortcut sheet. Rows, sidebar views, palette rows, tabs, and modal buttons expose AccessKit roles and labels. Closing the command palette restores the focus you had before opening it.

## Database Path Resolution

MemOS Desktop resolves the target database path in strict order:

1. `--db <path>` CLI argument
2. `MEMOS_DB` environment variable
3. `~/.memos/memos.db` (`%USERPROFILE%\.memos\memos.db` on Windows)

If the database file does not exist yet, the UI displays an explicit empty state with the resolved path and a **Create memory store** button that writes the canonical schema in place; it also offers Retry and the `memos init` command as a secondary path.

All SQLite connections enforce:

- `SQLITE_OPEN_READ_ONLY`
- `PRAGMA query_only = ON`
- `PRAGMA busy_timeout = 5000`
- Runtime schema introspection via `PRAGMA table_info(...)` so older or newer MemOS schemas (missing optional tables or columns) open cleanly.

## Measured performance (release, Windows)

To measure GUI draw times rather than harness RSS, set `MEMOS_DESKTOP_HOME`
and `MEMOS_BENCH_EXPORT_DIR` to an isolated temporary directory, run the
release smoke bench, then `cargo build --release --features frame-bench`.
Run `memos-desktop --db <temp>/smoke-50k.db --bench-frames 180 --startup-report <temp>/startup.json`.
For A/B measurements use `python -I scripts/bench_frames.py <before.exe> <after.exe> <temp>/smoke-50k.db 180 3`.
It interleaves binaries on the same machine and reports medians of GPUI
`Window::draw` p50/p95 for List and Graph, not end-to-end frame presentation.

Local Windows x86_64 check, December 2026: **five** interleaved repetitions
of 180 frames per view and binary on the same synthetic 50k store (use `180 5`
above). Each cell is draw p50 / p95 in microseconds. Compare **within** a
row only: the two experiments ran at different times on different app snapshots.

| Change | View | Before | After |
|---|---|---:|---:|
| Cache graph labels and skip visited repulsion pairs, GPUI 1.29.2 | Graph | 8,856 / 11,067 | 8,413 / 10,510 |
| Same change, control view | List | 4,256 / 5,808 | 4,235 / 5,771 |
| Separate GPUI 1.29.2 → 2.3.0 trial, matched app code except window opening | Graph | 4,370 / 8,462 | 2,114 / 4,153 |
| Same GPUI trial | List | 1,905 / 3,899 | 1,019 / 2,035 |

The trial above predates the GPUI 2.3.0 preview upgrade. See the
[matched Windows runs](../../docs/desktop-perf.md) for the current build.
They do not establish performance on other platforms. Startup reports include overlapping phases; do not
sum them or infer a cold-start improvement from one launch.

Measured on Windows x86_64 against synthetic 10k/50k stores (`cargo test --release --test smoke_bench -- --nocapture --test-threads=1`). The 0.1.0 smoke bench was re-run on 2026-11-16; the CLI wall-time and first-frame rows are from the earlier preview pass and were not re-run:

| Metric | Measured | Budget |
| --- | ---: | ---: |
| GUI release binary (`memos-desktop.exe`) | `18.86 MB` (`19,780,096 B`) | `< 80 MB` |
| CLI release binary (`memos.exe`, `--no-default-features --features cli`) | `2.69 MB` (`2,816,000 B`) | `< 6 MB` |
| CLI `memos list --limit 20` warm wall time (0.1.0 pass) | `19.31–19.82 ms` | `< 30 ms` |
| First frame, warm (0.1.0 pass, 5 runs) | `147.13–163.26 ms` | `< 400 ms` |
| DB startup (open + overview + 500-row page), 10k store | `49.87 ms` | — |
| First list page, 50k store, two-phase startup (2026-11-20) | `93–96 ms` list; `~257 ms` for facets/health in phase two | `< 200 ms` list |
| FTS5 search p50 / p95 (warm) & cold-cache p95, 10k store | `5.40 ms` / `10.89 ms` (`9.59 ms` cold) | `< 30 ms` warm / `< 60 ms` cold |
| RSS, 50k store, GUI window (`500 + 250` paginated rows = `750` loaded) | `98.4 MB` working set / `88.7 MB` private (measured 2026-11-20, maximized window). The earlier `32.14 MB` figure was the headless smoke harness, which opens no window. | `< 200 MB` |
| Graph query + layout (1,941 visible + 8,064 clustered): Namespace | `29.28 ms` query + `23.76 ms` layout | `< 250 ms` layout |
| Graph query + layout: Tag / Entity / Temporal | `18.68–30.39 ms` query + `0.52–18.76 ms` layout | `< 250 ms` layout |
| Graph query + layout: Contradictions (`60` nodes, `35` edges) | `2.79 ms` query + `0.31 ms` layout | `< 250 ms` layout |

Warm startup phase breakdown (`median` / `p95` duration across 10 warm runs):

- `settings`: `2.26 ms` / `2.68 ms`
- `telemetry_init`: `1.13 ms` / `1.29 ms`
- `gpui_app_init`: `111.32 ms` / `115.09 ms`
- `window_open`: `30.61 ms` / `35.39 ms`
- `first_render`: `0.07 ms` / `0.14 ms`
- `first_frame` paint: `4.17 ms` / `6.00 ms`
- `db_open`: `3.43 ms` / `4.79 ms`
- `overview`: `0.80 ms` / `1.60 ms`
- `first_list_page`: `1.79 ms` / `6.78 ms`

Notes:

- Startup and graph timings are sensitive to GPU power state and background
  load. A 2026-11-15 re-run with several desktop apps open measured first frame
  `0.51–0.60 s` and graph queries `59–67 ms` (layout `2.5–108 ms`). The table
  above is the idle, foreground measurement; both are reproducible with the
  commands in this section.
- Warm runs follow a single warmup launch; cold-cache starts after OS reboot or GPU/shader cache eviction were not isolated separately in this measurement pass.
- The first page loads 500 memories. Each continuation requests 250 more. The list keeps a sliding window of 5,000 rows. The header shows the retained range after older pages leave memory. **Back to first** reloads the beginning without clearing the query, filters or sort.
- `BENCH_SCROLL` times the next 250 rows after 500, 5,000 and 45,000 rows in a 50k store. See [Compare two builds](docs/DEBUGGING.md#compare-two-builds) for the interleaved benchmark.
- `BENCH_BROAD_SEARCH` times a query that matches every row in each synthetic store. `list_and_count_ms` covers the first page and total count. `graph_query_ms` covers the namespace snapshot, including grouped overflow, before layout or drawing. The 10k fixture uses FTS5 and the 50k fixture exercises the fallback for stores without FTS5.
- Performance assertions in `tests/smoke_bench.rs` gate release builds only;
  debug builds print the numbers without failing.

## Privacy & Crash Reporting

- **Sensitive text protection**: Memory content, summaries, tags, and search queries are never written to tracing logs, analytics, error alerts, or crash reports. Logs record only counts, durations, IDs, and versions.
- **Opt-in telemetry (OFF by default)**: On first launch, a dialog lets you opt in or keep crash reporting disabled.
- **Scrubber (`before_send`)**: Sentry events and local crash reports strip tracked memory strings, search queries, full filesystem paths, usernames, and hostnames while preserving app version, OS/arch, GPUI version (`2.3.0`), error kind, and a random `install_id`.
- **Offline crash recovery & logs**:
  - Rotating file logs (`5 × 2 MB`) are stored in the platform data log directory (accessible via Command Palette → **Open logs folder** or `--diagnostics`).
  - Unhandled panics always write a scrubbed local crash report and open a recovery window with **Copy diagnostics** and **Open logs** buttons — even with network telemetry disabled.
  - Provide `MEMOS_DESKTOP_SENTRY_DSN` at build or runtime to enable remote scrubbed crash uploads after opt-in; without a DSN, telemetry remains local-only.

## Tools Matrix & Phase 3 Seams (`src/core/harness/`)

`HarnessAdapter` and its 16 targets in [`src/core/harness/`](./src/core/harness/mod.rs) match all 15 `memos connect` targets plus Continue:

- **Configurable targets:** Claude Code (`~/.claude`), Codex (`~/.codex`), Cursor (`~/.cursor`), Windsurf (`~/.codeium/windsurf`), OpenCode (`~/.config/opencode` — 2.x nested `mcp.servers.memos`), OpenCode 1.x (legacy flat `mcp.memos`), Gemini CLI (`~/.gemini`), Kilo (`~/.config/kilo`), Pi (`~/.pi/agent`), and Continue (`~/.continue`).
- **Print-only targets** (flagged in the Tools UI and `memos harness` output; snippets are previewed/copied without overwriting existing config files): Cline, Hermes Agent, `.dsh` (`$DSH_HOME` / `~/.dsh` targeting dedicated `memos.patch.yml`, never touching `cordis.patch.yml`), OpenClaw, Zed, and Goose.

Current guarantees and Tools modal capabilities:

- **Fast, read-only detection**: probes all 16 adapters over fixed config paths and cached directory binary lookups with mtime/version cache invalidation (`2` fake-home & read-only unit tests cover both `0/16` and `16/16`).
- **Non-mutating install plans**: `plan_memos_install()` generates MCP snippets (`stdio`: `npx -y @mem-os/sdk mcp` and `HTTP`: `http://localhost:7400/mcp`), backup destination paths, and config diffs (`applied = false`) without ever modifying external tool configurations.
- **Usable v1 actions**: **Connect** spawns supported harnesses with `MEMOS_DB` set and a generated temporary MCP config passed on the command line (never editing global configs), alongside **Open terminal**, **Copy MCP snippet**, and **Reveal**.
- **Phase 3 PTY seam**: `HarnessAdapter::launch()` opens the tool in an external terminal in v1; in Phase 3, an embedded PTY (`PtySession`) + GPUI terminal pane will plug into the same adapter registry.

## CI Workflow (`.github/workflows/desktop-gpui.yml`)

- **`check`** (`ubuntu-latest`): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, debug `cargo build`.
- **`test`** (`[ubuntu-latest, windows-latest, macos-15]`): `cargo test -- --nocapture` with isolated `MEMOS_DESKTOP_HOME`.
- **`release`** (`[ubuntu-latest, windows-latest, macos-15]`): `cargo build --release`, Linux `cargo test --release --test smoke_bench -- --nocapture`, `--diagnostics` & `--self-test` smoke verification, and release binary upload.

## User guide

- **[User guide](docs/USER-GUIDE.md)** — surfaces tour, search syntax, the full shortcut table, settings explained, store health & Optimize store, and troubleshooting.
- Design tokens and component rules live in [DESIGN.md](DESIGN.md). A Devin-ready improvement prompt (responsiveness, UI/UX, features backlog with gates) lives in [ASTRA_PROMPT.md](ASTRA_PROMPT.md).
